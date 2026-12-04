import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
// @ts-expect-error plain ESM module without types
import { verifyAccessJwt } from '../hub/access.mjs'
import { verifyAccess } from '../functions/_lib/access'

function makeJwt(privateKey: crypto.KeyObject, claims: Record<string, unknown>, kid = 'k1'): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const head = enc({ alg: 'RS256', kid, typ: 'JWT' })
  const body = enc(claims)
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')
  return `${head}.${body}.${sig}`
}

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const now = Math.floor(Date.now() / 1000)
const good = makeJwt(privateKey, { aud: ['aud-1'], exp: now + 600, email: 'me@example.com' })

describe('Cloudflare Access JWT (hub, node crypto)', () => {
  const keyFor = async (kid: string) => (kid === 'k1' ? publicKey : undefined)
  it('accepts a valid token for the right audience', async () => {
    expect(await verifyAccessJwt(good, 'aud-1', keyFor)).toBe(true)
  })
  it('rejects wrong audience, expiry, bad signature and garbage', async () => {
    expect(await verifyAccessJwt(good, 'aud-2', keyFor)).toBe(false)
    expect(await verifyAccessJwt(makeJwt(privateKey, { aud: 'aud-1', exp: now - 10 }), 'aud-1', keyFor)).toBe(false)
    expect(await verifyAccessJwt(makeJwt(other.privateKey, { aud: 'aud-1', exp: now + 600 }), 'aud-1', keyFor)).toBe(false)
    expect(await verifyAccessJwt('a.b.c', 'aud-1', keyFor)).toBe(false)
    expect(await verifyAccessJwt('', 'aud-1', keyFor)).toBe(false)
  })
})

describe('Cloudflare Access JWT (Pages Function, WebCrypto)', () => {
  const jwk = { ...(publicKey.export({ format: 'jwk' }) as JsonWebKey), kid: 'k1' }
  const fakeFetch = (async () => new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'content-type': 'application/json' } })) as typeof fetch
  it('verifies and fails closed', async () => {
    expect(await verifyAccess(good, 'team-a.cloudflareaccess.com', 'aud-1', fakeFetch)).toBe(true)
    expect(await verifyAccess(good, 'team-a.cloudflareaccess.com', 'aud-x', fakeFetch)).toBe(false)
    expect(await verifyAccess(null, 'team-a.cloudflareaccess.com', 'aud-1', fakeFetch)).toBe(false)
    expect(await verifyAccess(good, '', 'aud-1', fakeFetch)).toBe(false)
  })
})

describe('hub server (test signal mode)', () => {
  const port = 18080 + Math.floor(Math.random() * 1000)
  const base = `http://127.0.0.1:${port}`
  let proc: ChildProcess
  let dir: string

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hubtest-'))
    // 2 s of a 100 Hz tone as raw s16le stereo
    const frames = 44100 * 2
    const buf = Buffer.alloc(frames * 4)
    for (let i = 0; i < frames; i++) {
      const v = Math.round(Math.sin((2 * Math.PI * 100 * i) / 44100) * 12000)
      buf.writeInt16LE(v, i * 4)
      buf.writeInt16LE(v, i * 4 + 2)
    }
    fs.writeFileSync(path.join(dir, 'tone.raw'), buf)
    proc = spawn(process.execPath, ['hub/server.mjs'], {
      env: { ...process.env, PORT: String(port), HUB_PCM_FILE: path.join(dir, 'tone.raw'), HUB_DATA: dir, HUB_TOKEN: 'secret-token' },
      stdio: 'ignore',
    })
    for (let i = 0; i < 50; i++) {
      try {
        if ((await fetch(`${base}/healthz`)).ok) return
      } catch {
        /* not up yet */
      }
      await new Promise((r) => setTimeout(r, 100))
    }
    throw new Error('hub did not start')
  }, 15000)

  afterAll(() => {
    proc?.kill('SIGTERM')
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const auth = { authorization: 'Bearer secret-token' }

  it('refuses requests without credentials', async () => {
    expect((await fetch(`${base}/api/status`)).status).toBe(401)
    expect((await fetch(`${base}/stream.mp3`)).status).toBe(401)
  })

  it('reports status', async () => {
    const s = await (await fetch(`${base}/api/status`, { headers: auth })).json()
    expect(s.ok).toBe(true)
    expect(s.ready).toBe(true)
    expect(s.device).toBe('Ackerworks Viz')
  })

  it('streams real-time MP3', async () => {
    const ctrl = new AbortController()
    const r = await fetch(`${base}/stream.mp3`, { headers: auth, signal: ctrl.signal })
    expect(r.headers.get('content-type')).toBe('audio/mpeg')
    const reader = r.body!.getReader()
    let bytes = 0
    const chunks: Uint8Array[] = []
    const t0 = Date.now()
    while (Date.now() - t0 < 2000) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.length
      chunks.push(value)
    }
    ctrl.abort()
    const all = Buffer.concat(chunks)
    // MP3 frame sync (11 set bits) must appear
    let sync = false
    for (let i = 0; i < all.length - 1; i++) if (all[i] === 0xff && (all[i + 1] & 0xe0) === 0xe0) { sync = true; break }
    expect(sync).toBe(true)
    // ~256 kbps for ~2 s (plus up to 1.5 s backlog): 40–140 kB means paced, not bursting
    expect(bytes).toBeGreaterThan(40_000)
    expect(bytes).toBeLessThan(140_000)
  }, 10000)

  it('aligns each listener stream to the analysis feed', async () => {
    const ctrl = new AbortController()
    const r = await fetch(`${base}/stream.mp3?sid=test1`, { headers: auth, signal: ctrl.signal })
    await r.body!.getReader().read()
    const info = await (await fetch(`${base}/api/stream-info?sid=test1`, { headers: auth })).json()
    ctrl.abort()
    expect(info.rate).toBe(44100)
    expect(info.recordBytes).toBe(168)
    expect(info.startSample).toBeLessThanOrEqual(info.nowSample)
    expect((await fetch(`${base}/api/stream-info?sid=nope`, { headers: auth })).status).toBe(404)
    const f = new AbortController()
    const fr = await fetch(`${base}/features`, { headers: auth, signal: f.signal })
    expect(fr.headers.get('x-record-bytes')).toBe('168')
    const { value } = await fr.body!.getReader().read()
    f.abort()
    expect(value!.length).toBeGreaterThanOrEqual(168)
    const buf = Buffer.from(value!)
    expect(buf.readDoubleLE(0) % 512).toBe(0)
  }, 10000)

  it('blocks unknown routes and exposes state only with credentials', async () => {
    expect((await fetch(`${base}/api/nope`, { headers: auth })).status).toBe(404)
    expect((await fetch(`${base}/internal/state`)).status).toBe(401)
  })
})
