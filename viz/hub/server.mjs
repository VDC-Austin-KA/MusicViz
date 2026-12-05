#!/usr/bin/env node
/**
 * Ackerworks Viz hub — a headless Spotify Connect speaker that streams its real decoded audio.
 *
 *   go-librespot (Spotify Connect receiver, pipe backend, raw s16le 44.1 kHz stereo PCM)
 *     → this server: real-time pacer → ffmpeg MP3 encoder → live HTTP stream (/stream.mp3)
 *     → viz.ackerworks.com plays the stream and analyzes that exact signal for the visuals.
 *
 * Also exposes a small control API (play/pause/skip/seek/volume, your playlists, search) that
 * proxies go-librespot's local API, plus Server-Sent Events for now-playing metadata.
 * Runs in Docker on a home computer. Zero npm dependencies (Node ≥ 22).
 */
import http from 'node:http'
import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { accessKeyFetcher, verifyAccessJwt } from './access.mjs'
import { DelayLine, HubAnalyzer, Mp3Clock, RECORD_BYTES } from './analysis.mjs'

const env = process.env
const PORT = Number(env.PORT || 8080)
const DATA = env.HUB_DATA || '/data'
const TOKEN = env.HUB_TOKEN || ''
const FIFO = env.HUB_FIFO || '/tmp/viz-hub.pcm'
const GL_BIN = env.HUB_LIBRESPOT_BIN || 'go-librespot'
const GL_PORT = Number(env.HUB_LIBRESPOT_PORT || 3678)
const GL = `http://127.0.0.1:${GL_PORT}`
const DEVICE_NAME = env.HUB_DEVICE_NAME || 'Ackerworks Viz'
const MP3_KBPS = Number(env.HUB_MP3_KBPS || 256)
const ZEROCONF = env.HUB_ZEROCONF === '1'
/** Test/dev only: loop a raw s16le 44.1 kHz stereo file instead of running go-librespot. */
const PCM_FILE = env.HUB_PCM_FILE || ''
/**
 * External PCM source instead of go-librespot: listen on this TCP port for raw s16le 44.1 kHz stereo
 * pushed in real time (e.g. hub/capture on Windows grabbing the official Spotify app's output).
 */
const PCM_TCP = Number(env.HUB_PCM_TCP || 0)
const SOURCE_NAME = env.HUB_SOURCE_NAME || 'Spotify app (home PC)'
const EXTERNAL = !!(PCM_FILE || PCM_TCP)
/** Optional local playback as well, e.g. "aplay -q -f S16_LE -r 44100 -c 2" for a home stereo. */
const LOCAL_OUT = env.HUB_LOCAL_OUTPUT || ''
/** Cloudflare Access: the tunnel hostname is protected by Access; we verify its JWT here too. */
const ACCESS_TEAM = (env.HUB_ACCESS_TEAM || '').replace(/^https?:\/\//, '').replace(/\/$/, '')
const ACCESS_AUD = env.HUB_ACCESS_AUD || ''
const INSECURE = env.HUB_INSECURE === '1'

const RATE = 44100
const BYTES_PER_FRAME = 4 // s16le stereo
const BYTES_PER_SEC = RATE * BYTES_PER_FRAME
// go-librespot: keep ≤0.5 s queued so pause/skip feel immediate. A live capture (PCM_TCP) arrives in
// jittery packets on its own clock, so it gets a real jitter buffer (~0.5 s) and trims only on big drift.
const frames = (sec) => Math.round(sec * RATE) * BYTES_PER_FRAME
const MAX_QUEUE = PCM_TCP ? frames(2) : frames(0.5)
const PREBUFFER = PCM_TCP ? frames(0.5) : frames(0.12)
const TRIM_TO = frames(0.6)
const TICK_MS = 20
const BACKLOG_SEC = 1.5
/**
 * Anticipation window: the hub analyzes audio this many seconds before listeners hear it, so the
 * visualizer can see drops/breakdowns coming and choreograph toward them. Costs the same delay on
 * Spotify play/pause/skip. 0 disables.
 */
const LOOKAHEAD_SEC = Math.max(0, Math.min(10, Number(env.HUB_LOOKAHEAD_SEC ?? 3) || 0))

const log = (...a) => console.log(new Date().toISOString(), '[hub]', ...a)

// ---------------------------------------------------------------------------------------------
// Persisted Spotify credentials (Cloudflare Containers have ephemeral disks; the Worker keeps a
// copy in Durable Object storage and hands it back through HUB_STATE_B64 on every cold start).
fs.mkdirSync(DATA, { recursive: true })
const STATE_FILE = path.join(DATA, 'state.json')
if (env.HUB_STATE_B64 && !fs.existsSync(STATE_FILE)) {
  try {
    fs.writeFileSync(STATE_FILE, Buffer.from(env.HUB_STATE_B64, 'base64'))
    log('restored saved Spotify session')
  } catch (e) {
    log('could not restore state', e.message)
  }
}

function writeConfig() {
  const yml = [
    `device_name: ${JSON.stringify(DEVICE_NAME)}`,
    'device_type: speaker',
    'audio_backend: pipe',
    `audio_output_pipe: ${JSON.stringify(FIFO)}`,
    'audio_output_pipe_format: s16le',
    'audio_output_pipe_wait_for_reader: true',
    'bitrate: 320',
    'initial_volume: 100',
    `zeroconf_enabled: ${ZEROCONF}`,
    'credentials:',
    `  type: ${ZEROCONF ? 'zeroconf' : 'device_auth'}`,
    ...(ZEROCONF ? ['  zeroconf:', '    persist_credentials: true'] : []),
    'server:',
    '  enabled: true',
    '  address: 127.0.0.1',
    `  port: ${GL_PORT}`,
    "  image_size: 'large'",
    'metadata:',
    '  enabled: true',
    'search:',
    '  enabled: true',
    '',
  ].join('\n')
  fs.writeFileSync(path.join(DATA, 'config.yml'), yml)
}

// ---------------------------------------------------------------------------------------------
// PCM queue + real-time pacer. go-librespot decodes faster than real time and blocks on the FIFO
// when we stop reading, so a small queue with backpressure keeps us within ~0.5 s of "live".
let queue = []
let queued = 0
let flowing = false
let pcmStream = null
let lastAudioAt = 0

function enqueue(buf) {
  queue.push(buf)
  queued += buf.length
  lastAudioAt = Date.now()
  // A live source can't be paused; drop the oldest audio instead so clock drift never adds latency.
  if (PCM_TCP && queued > MAX_QUEUE) {
    dequeue(queued - TRIM_TO)
    stats.trims++
  }
  else if (queued > MAX_QUEUE && pcmStream && !pcmStream.isPaused()) pcmStream.pause()
}

function dequeue(n) {
  const out = Buffer.alloc(n) // zero-filled = silence for any shortfall
  let off = 0
  while (off < n && queue.length) {
    const head = queue[0]
    const take = Math.min(head.length, n - off)
    head.copy(out, off, 0, take)
    off += take
    if (take === head.length) queue.shift()
    else queue[0] = head.subarray(take)
  }
  queued -= off
  if (pcmStream && pcmStream.isPaused() && queued < MAX_QUEUE / 2) pcmStream.resume()
  return { buf: out, real: off }
}

function openTcp() {
  net
    .createServer((sock) => {
      log('pcm source connected', sock.remoteAddress)
      pcmStream?.destroy?.() // one source at a time
      pcmStream = sock
      sock.on('data', frameReader())
      sock.on('error', () => undefined)
      sock.on('close', () => {
        if (pcmStream === sock) pcmStream = null
        log('pcm source disconnected')
      })
    })
    .listen(PCM_TCP, '0.0.0.0', () => log(`pcm input on tcp :${PCM_TCP}`))
  // Control link (port + 1): the helper sends now-playing JSON lines, we send transport commands.
  net
    .createServer((sock) => {
      control?.destroy()
      control = sock
      // Heartbeat: Docker's port proxy keeps the helper's sockets open across hub restarts, so the
      // helper treats a silent control link as dead and reconnects both links.
      const ping = setInterval(() => sock.write('{"cmd":"ping"}\n'), 3000)
      sock.on('close', () => clearInterval(ping))
      let buf = ''
      sock.setEncoding('utf8')
      sock.on('data', (d) => {
        buf += d
        let i
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i)
          buf = buf.slice(i + 1)
          try {
            onMedia(JSON.parse(line))
          } catch {
            /* ignore malformed */
          }
        }
      })
      sock.on('error', () => undefined)
      sock.on('close', () => {
        if (control === sock) control = null
      })
    })
    .listen(PCM_TCP + 1, '0.0.0.0')
}

let control = null
let media = null
/** Now-playing from the Spotify app (Windows media controls) → hub track shape + SSE events. */
function onMedia(m) {
  const prev = media
  media = m.present ? m : null
  const track = mediaTrack()
  if (track && (!prev || prev.title !== m.title || prev.artist !== m.artist)) broadcast({ type: 'metadata', data: track })
  if (!!prev?.playing !== !!media?.playing || (prev && !media)) broadcast({ type: media?.playing ? 'playing' : 'paused', data: {} })
  if (track && prev && prev.title === m.title && Math.abs((prev.position || 0) - (m.position || 0)) > 3000)
    broadcast({ type: 'seek', data: { position: track.position, duration: track.duration } })
}
function mediaTrack() {
  if (!media || !media.title) return null
  return { uri: '', name: media.title, artist_names: media.artist ? [media.artist] : [], album_name: media.album || '', album_cover_url: null, position: media.position || 0, duration: media.duration || 0 }
}
function sendControl(cmd, body) {
  if (!control) return false
  let uri
  try {
    uri = body?.length ? JSON.parse(body).uri : undefined
  } catch {
    /* no body */
  }
  control.write(JSON.stringify({ cmd, uri }) + '\n')
  return true
}

/** Returns a 'data' handler that enqueues whole s16le stereo frames. */
function frameReader() {
  let carry = null
  return (chunk) => {
    // keep whole sample frames
    if (carry) {
      chunk = Buffer.concat([carry, chunk])
      carry = null
    }
    const rem = chunk.length % BYTES_PER_FRAME
    if (rem) {
      carry = Buffer.from(chunk.subarray(chunk.length - rem))
      chunk = chunk.subarray(0, chunk.length - rem)
    }
    if (chunk.length) enqueue(Buffer.from(chunk))
  }
}

function openFifo() {
  if (PCM_FILE) return openTestFile()
  if (PCM_TCP) return openTcp()
  const s = fs.createReadStream(FIFO, { highWaterMark: 16384 })
  pcmStream = s
  s.on('data', frameReader())
  const reopen = () => {
    if (pcmStream !== s) return
    pcmStream = null
    setTimeout(openFifo, 100)
  }
  s.on('end', reopen)
  s.on('error', (e) => {
    log('fifo error', e.message)
    reopen()
  })
}

function openTestFile() {
  const data = fs.readFileSync(PCM_FILE)
  let pos = 0
  const s = { paused: false, isPaused() { return this.paused }, pause() { this.paused = true }, resume() { this.paused = false } }
  pcmStream = s
  setInterval(() => {
    while (!s.paused && queued < MAX_QUEUE) {
      const n = Math.min(16384, data.length - pos)
      enqueue(Buffer.from(data.subarray(pos, pos + n)))
      pos = (pos + n) % data.length
    }
  }, 10)
}

// ---------------------------------------------------------------------------------------------
// Encoder + listeners
const clients = new Set()
let backlog = []
let backlogBytes = 0
const BACKLOG_MAX = Math.round(((MP3_KBPS * 1000) / 8) * BACKLOG_SEC)
let encoder = null
let localOut = null
const analyzer = new HubAnalyzer(RATE, 4 + LOOKAHEAD_SEC + BACKLOG_SEC)
const lookahead = new DelayLine(LOOKAHEAD_SEC, RATE, BYTES_PER_FRAME)
const mp3Clock = new Mp3Clock(MP3_KBPS, RATE)
/** stream id → first input sample of that listener's MP3 (for browser-side feature alignment) */
const streamStarts = new Map()

function startEncoder() {
  encoder = spawn('ffmpeg', [
    '-hide_banner', '-loglevel', 'error',
    '-f', 's16le', '-ar', String(RATE), '-ac', '2', '-i', 'pipe:0',
    '-c:a', 'libmp3lame', '-b:a', `${MP3_KBPS}k`, '-write_xing', '0', '-flush_packets', '1',
    '-f', 'mp3', 'pipe:1',
  ], { stdio: ['pipe', 'pipe', 'inherit'] })
  // encoder input sample k is analyzer sample k − lookahead (the delay line sits between them)
  mp3Clock.reset(analyzer.samples - lookahead.frames)
  backlog = []
  backlogBytes = 0
  encoder.stdout.on('data', (chunk) => {
    mp3Clock.add(chunk.length)
    backlog.push(chunk)
    backlogBytes += chunk.length
    while (backlogBytes > BACKLOG_MAX && backlog.length > 1) backlogBytes -= backlog.shift().length
    for (const res of clients) {
      if (res.writableLength > 1_000_000) {
        res.destroy() // listener can't keep up; it will reconnect
        clients.delete(res)
        continue
      }
      res.write(chunk)
    }
  })
  encoder.stdin.on('error', () => undefined)
  encoder.on('exit', (code) => {
    log('encoder exited', code, '— restarting')
    setTimeout(startEncoder, 500)
  })
}

function startLocalOut() {
  if (!LOCAL_OUT) return
  const [cmd, ...args] = LOCAL_OUT.split(/\s+/)
  localOut = spawn(cmd, args, { stdio: ['pipe', 'ignore', 'inherit'] })
  localOut.stdin.on('error', () => undefined)
  localOut.on('exit', () => {
    localOut = null
    setTimeout(startLocalOut, 2000)
  })
}

let sentFrames = 0
const stats = { underruns: 0, trims: 0 }
if (PCM_TCP)
  setInterval(() => {
    if (stats.underruns || stats.trims) log(`buffer: ${stats.underruns} underruns, ${stats.trims} trims in 60 s, queued ${(queued / BYTES_PER_SEC).toFixed(2)} s`)
    stats.underruns = stats.trims = 0
  }, 60000)
let t0 = performance.now()
setInterval(() => {
  const now = performance.now()
  let due = Math.floor(((now - t0) / 1000) * RATE) - sentFrames
  if (due > RATE) {
    // event loop stalled for > 1 s; resync rather than burst
    t0 = now
    sentFrames = 0
    due = Math.floor((TICK_MS / 1000) * RATE)
  }
  if (due <= 0) return
  if (!flowing && queued >= PREBUFFER) flowing = true
  const n = due * BYTES_PER_FRAME
  let chunk
  if (flowing) {
    const { buf, real } = dequeue(n)
    chunk = buf
    if (real < n) {
      flowing = false // underrun: go back to silence until prebuffered again
      stats.underruns++
    }
  } else {
    chunk = Buffer.alloc(n)
  }
  sentFrames += due
  analyzer.push(chunk)
  const heard = lookahead.process(chunk)
  if (encoder?.stdin.writable) encoder.stdin.write(heard)
  if (localOut?.stdin.writable) localOut.stdin.write(heard)
}, TICK_MS)

// ---------------------------------------------------------------------------------------------
// go-librespot process + event stream
let gl = null
let glRestarts = 0
const sse = new Set()
let lastMeta = null
let lastPlayState = null

function startLibrespot() {
  if (EXTERNAL) return
  writeConfig()
  gl = spawn(GL_BIN, ['--config_dir', DATA], { stdio: ['ignore', 'inherit', 'inherit'] })
  gl.on('exit', (code) => {
    gl = null
    const wait = Math.min(30000, 1000 * 2 ** Math.min(5, glRestarts++))
    log(`go-librespot exited (${code}); restarting in ${wait} ms`)
    setTimeout(startLibrespot, wait)
  })
  setTimeout(() => (glRestarts = 0), 60000)
}

function broadcast(ev) {
  const line = `data: ${JSON.stringify(ev)}\n\n`
  for (const res of sse) res.write(line)
}

function connectEvents() {
  if (EXTERNAL) return
  let ws
  try {
    ws = new WebSocket(`ws://127.0.0.1:${GL_PORT}/events`)
  } catch {
    setTimeout(connectEvents, 2000)
    return
  }
  ws.onmessage = (m) => {
    try {
      const ev = JSON.parse(String(m.data))
      if (ev.type === 'metadata') lastMeta = ev.data
      if (['playing', 'paused', 'not_playing', 'stopped', 'will_play', 'seek'].includes(ev.type)) lastPlayState = ev
      broadcast(ev)
    } catch {
      /* ignore malformed */
    }
  }
  ws.onclose = () => setTimeout(connectEvents, 2000)
  ws.onerror = () => undefined
}

async function gl_(p, init) {
  return fetch(GL + p, { ...init, signal: AbortSignal.timeout(8000) })
}

// ---------------------------------------------------------------------------------------------
// HTTP
const PLAYER_CMDS = new Set(['play', 'pause', 'resume', 'playpause', 'next', 'prev', 'seek', 'volume', 'shuffle_context', 'repeat_context', 'repeat_track', 'add_to_queue'])
const SEARCH_TYPES = new Set(['tracks', 'albums', 'artists', 'playlists', 'suggestions'])

const accessKey = ACCESS_TEAM ? accessKeyFetcher(ACCESS_TEAM) : null

async function authorized(req) {
  if (TOKEN && req.headers.authorization === `Bearer ${TOKEN}`) return true
  if (ACCESS_TEAM && ACCESS_AUD) {
    try {
      return await verifyAccessJwt(String(req.headers['cf-access-jwt-assertion'] || ''), ACCESS_AUD, accessKey)
    } catch {
      return false
    }
  }
  return !TOKEN && INSECURE
}

function json(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readBody(req) {
  const parts = []
  for await (const c of req) parts.push(c)
  return Buffer.concat(parts)
}

async function passthrough(res, r) {
  const body = r.status === 204 ? '' : await r.text()
  res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' })
  res.end(body)
}

async function status() {
  const out = { ok: true, device: DEVICE_NAME, listeners: clients.size, test: !!PCM_FILE, ready: false, auth: null, player: null, meta: lastMeta, state: lastPlayState }
  if (PCM_FILE) {
    out.ready = true
    out.player = { device_name: DEVICE_NAME, paused: false, stopped: false, track: { name: 'Test signal', artist_names: ['Ackerworks hub'], album_name: '', album_cover_url: null, uri: 'spotify:track:test', position: 0, duration: 0 } }
    return out
  }
  if (PCM_TCP) {
    const live = Date.now() - lastAudioAt < 3000
    out.ready = true
    out.source = { name: SOURCE_NAME, connected: !!pcmStream, live }
    out.player = { device_name: SOURCE_NAME, paused: !media?.playing, stopped: !media, track: mediaTrack() }
    return out
  }
  try {
    const root = await gl_('/')
    if (root.ok) out.ready = !!(await root.json()).playback_ready
    const a = await gl_('/auth/code')
    if (a.status === 200) out.auth = await a.json()
    const s = await gl_('/status')
    if (s.status === 200) out.player = await s.json()
  } catch {
    out.starting = true
  }
  return out
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://hub')
  const p = url.pathname
  try {
    if (p === '/' || p === '/healthz' || p === '/ping') return json(res, 200, { ok: true })
    if (!(await authorized(req))) return json(res, 401, { error: 'unauthorized' })

    if (p === '/stream.mp3' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(200, {
        'content-type': 'audio/mpeg',
        'cache-control': 'no-store, no-transform',
        'x-accel-buffering': 'no',
        'icy-name': DEVICE_NAME,
      })
      if (req.method === 'HEAD') return res.end()
      const sid = (url.searchParams.get('sid') || '').slice(0, 64)
      if (sid) {
        streamStarts.set(sid, mp3Clock.sampleAtByte(mp3Clock.bytes - backlogBytes))
        if (streamStarts.size > 200) streamStarts.delete(streamStarts.keys().next().value)
      }
      for (const c of backlog) res.write(c)
      clients.add(res)
      req.on('close', () => clients.delete(res))
      return
    }
    if (p === '/api/status') return json(res, 200, await status())
    if (p === '/api/stream-info') {
      const start = streamStarts.get(url.searchParams.get('sid') || '')
      if (start === undefined) return json(res, 404, { error: 'unknown-stream' })
      return json(res, 200, { startSample: start, rate: RATE, nowSample: analyzer.samples, recordBytes: RECORD_BYTES })
    }
    if (p === '/features' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no', 'x-record-bytes': String(RECORD_BYTES) })
      const off = analyzer.subscribe((chunk) => {
        if (res.writableLength > 2_000_000) return res.destroy()
        res.write(chunk)
      })
      req.on('close', off)
      return
    }
    if (p === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' })
      res.write(`data: ${JSON.stringify({ type: 'hello', data: await status() })}\n\n`)
      sse.add(res)
      const ka = setInterval(() => res.write(': ka\n\n'), 15000)
      req.on('close', () => {
        clearInterval(ka)
        sse.delete(res)
      })
      return
    }
    const m = p.match(/^\/api\/player\/([a-z_]+)$/)
    if (m && req.method === 'POST' && PLAYER_CMDS.has(m[1])) {
      const body = await readBody(req)
      if (PCM_TCP) return sendControl(m[1], body) ? json(res, 200, { ok: true }) : json(res, 503, { error: 'spotify-app-offline' })
      if (EXTERNAL) return json(res, 200, { ok: true })
      return passthrough(res, await gl_(`/player/${m[1]}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body.length ? body : undefined }))
    }
    if (p === '/api/library/playlists' && req.method === 'GET') {
      if (EXTERNAL) return json(res, 200, { total: 0, offset: 0, limit: 50, items: [] })
      return passthrough(res, await gl_(`/library/playlists${url.search}`))
    }
    if (p === '/api/context/tracks' && req.method === 'GET') return passthrough(res, await gl_(`/context/tracks${url.search}`))
    const s = p.match(/^\/api\/search\/([a-z]+)$/)
    if (s && req.method === 'GET' && SEARCH_TYPES.has(s[1])) {
      if (EXTERNAL) return json(res, 200, { total: 0, offset: 0, limit: 20, items: [] })
      return passthrough(res, await gl_(`/search/${s[1]}${url.search}`))
    }
    if (p === '/internal/state' && req.method === 'GET') {
      if (!fs.existsSync(STATE_FILE)) return json(res, 204, {})
      res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
      return res.end(fs.readFileSync(STATE_FILE).toString('base64'))
    }
    json(res, 404, { error: 'not-found' })
  } catch (e) {
    json(res, 502, { error: 'hub-error', message: e.message })
  }
})

// ---------------------------------------------------------------------------------------------
if (!EXTERNAL) {
  try {
    if (fs.existsSync(FIFO)) fs.unlinkSync(FIFO)
  } catch {
    /* ignore */
  }
  const mk = spawnSync('mkfifo', [FIFO])
  if (mk.status !== 0) {
    log('mkfifo failed', String(mk.stderr))
    process.exit(1)
  }
}
startEncoder()
startLocalOut()
openFifo()
startLibrespot()
connectEvents()
server.listen(PORT, '0.0.0.0', () => log(`listening on :${PORT}${PCM_FILE ? ' (test signal)' : ''}${ACCESS_TEAM && ACCESS_AUD ? ' (Cloudflare Access enforced)' : TOKEN ? ' (token auth)' : INSECURE ? ' — WARNING: HUB_INSECURE=1, API is open' : ' — locked: set HUB_ACCESS_TEAM + HUB_ACCESS_AUD (or HUB_TOKEN)'}`))

const shutdown = () => {
  log('shutting down')
  gl?.kill('SIGTERM')
  encoder?.kill('SIGTERM')
  localOut?.kill('SIGTERM')
  server.close()
  setTimeout(() => process.exit(0), 500)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
