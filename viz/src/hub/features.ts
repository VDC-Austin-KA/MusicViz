/**
 * Hub feature feed: analysis frames computed by the home hub on the exact PCM it encodes,
 * delivered over `/hub/features` and replayed in lock-step with the MP3 this browser is playing.
 *
 * Alignment: the hub tells us which input sample our MP3 stream starts at
 * (`/hub/api/stream-info?sid=`). The sample currently being heard is
 *   startSample + (audio.currentTime − outputDelay) × rate
 * so every record (stamped with the sample index at the end of its analysis window) is applied
 * exactly when that audio is audible — the same moment the local worklet would have produced it.
 * `currentTime` is the element's own playback clock, so network jitter, buffering stalls and
 * clock drift between the hub and the phone cannot accumulate.
 */
import { FRAME, SPECTRUM_BINS } from '../audio/dsp/features'
import { ContourDecimator, contourFromFrame, detectEvents, nextEvent, type ContourPoint, type LookaheadSource, type SongEvent } from '../audio/dsp/anticipation'
import { HUB_BASE } from './client'

export const HEAD_FLOATS = FRAME.SPECTRUM
export const RECORD_BYTES = 8 + HEAD_FLOATS * 4 + SPECTRUM_BINS

/**
 * A record describes the 4096-sample window ending at its stamp; a fresh onset inside it reaches
 * detection strength about two hops before the window end. Applying records this many samples
 * early lands kick/silence reactions on the audible onset instead of ~25 ms after it
 * (measured on a click/kick test track).
 */
export const ANALYSIS_LEAD_SAMPLES = 1024

export interface FeatureRecord {
  sample: number
  frame: Float32Array
}

/** Decode as many whole records as `buf` holds starting at `offset`. Returns bytes consumed. */
export function decodeRecords(buf: Uint8Array, out: FeatureRecord[], offset = 0): number {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let o = offset
  while (buf.byteLength - o >= RECORD_BYTES) {
    const frame = new Float32Array(FRAME.LENGTH)
    const sample = view.getFloat64(o, true)
    for (let i = 0; i < HEAD_FLOATS; i++) frame[i] = view.getFloat32(o + 8 + i * 4, true)
    const so = o + 8 + HEAD_FLOATS * 4
    for (let i = 0; i < SPECTRUM_BINS; i++) frame[FRAME.SPECTRUM + i] = buf[so + i] / 255
    out.push({ sample, frame })
    o += RECORD_BYTES
  }
  return o - offset
}

/** Index of the first record whose sample is > playSample (records sorted ascending). */
export function dueCount(queue: FeatureRecord[], playSample: number): number {
  let n = 0
  while (n < queue.length && queue[n].sample <= playSample) n++
  return n
}

export interface StreamInfo {
  startSample: number
  rate: number
  nowSample: number
}

export class HubFeatureFeed implements LookaheadSource {
  private queue: FeatureRecord[] = []
  /** 10 Hz loudness/bass/brightness contour: ~8 s already heard + everything not yet heard */
  private contour: ContourPoint[] = []
  private decimator = new ContourDecimator(0.1)
  private events: SongEvent[] = []
  private scanAt = 0
  private playSec = 0
  private abort: AbortController | null = null
  private info: StreamInfo | null = null
  private timer = 0
  private closed = false
  /** Frames delivered per second (debug) */
  fps = 0
  private count = 0
  private countAt = 0
  /** How far the received analysis runs ahead of what is heard, ms (debug) */
  leadMs = 0

  constructor(
    private sid: string,
    private el: HTMLAudioElement,
    private delaySec: () => number,
    private onFrame: (frame: Float32Array, dt: number) => void,
    /** false = look-ahead only (this browser analyzes the audio itself; we only read the future) */
    private apply = true,
  ) {}

  /** Next structural moment in the not-yet-heard audio. */
  peek(): { event: SongEvent; eta: number } | null {
    if (!this.info) return null
    const e = nextEvent(this.events, this.playSec)
    return e ? { event: e, eta: e.at - this.playSec } : null
  }

  horizon(): number {
    return this.info ? Math.max(0, this.leadMs / 1000) : 0
  }

  async start(): Promise<void> {
    this.closed = false
    void this.loadInfo()
    void this.read()
    this.timer = window.setInterval(() => this.pump(), 8)
  }

  stop(): void {
    this.closed = true
    clearInterval(this.timer)
    this.abort?.abort()
    this.abort = null
    this.queue.length = 0
    this.contour.length = 0
    this.events = []
    this.decimator.reset()
  }

  get ready(): boolean {
    return !!this.info
  }

  /** Stream start is recorded when the hub receives our MP3 request; retry briefly until it has. */
  private async loadInfo(): Promise<void> {
    for (let i = 0; i < 40 && !this.closed && !this.info; i++) {
      try {
        const r = await fetch(`${HUB_BASE}/api/stream-info?sid=${encodeURIComponent(this.sid)}`, { cache: 'no-store' })
        if (r.ok) {
          this.info = (await r.json()) as StreamInfo
          return
        }
        if (r.status !== 404) throw new Error(String(r.status))
      } catch {
        /* retry */
      }
      await new Promise((res) => setTimeout(res, 250 + i * 50))
    }
  }

  private async read(): Promise<void> {
    let backoff = 500
    while (!this.closed) {
      this.abort = new AbortController()
      try {
        const r = await fetch(`${HUB_BASE}/features`, { cache: 'no-store', signal: this.abort.signal })
        if (!r.ok || !r.body) throw new Error(`features ${r.status}`)
        backoff = 500
        const reader = r.body.getReader()
        let carry = new Uint8Array(0)
        for (;;) {
          const { value, done } = await reader.read()
          if (done || this.closed) break
          let buf = value
          if (carry.byteLength) {
            buf = new Uint8Array(carry.byteLength + value.byteLength)
            buf.set(carry, 0)
            buf.set(value, carry.byteLength)
          }
          const before = this.queue.length
          const used = decodeRecords(buf, this.queue)
          carry = buf.slice(used)
          for (let i = before; i < this.queue.length; i++) {
            const q = this.queue[i]
            this.decimator.push(contourFromFrame(q.frame, q.sample / (this.info?.rate ?? 44100)), this.contour)
          }
          // keep at most ~12 s of look-ahead
          if (this.queue.length > 1100) this.queue.splice(0, this.queue.length - 1100)
        }
      } catch {
        if (this.closed) return
      }
      await new Promise((res) => setTimeout(res, backoff))
      backoff = Math.min(8000, backoff * 2)
    }
  }

  private pump(): void {
    const info = this.info
    const el = this.el
    if (!info || el.paused || el.readyState < 2) return
    const playSample = info.startSample + (el.currentTime - this.delaySec()) * info.rate + ANALYSIS_LEAD_SAMPLES
    const n = dueCount(this.queue, playSample)
    const dt = 512 / info.rate
    // If we fell far behind (tab was hidden), skip ahead instead of fast-forwarding seconds of frames.
    const start = n > 40 ? n - 4 : 0
    if (this.apply) for (let i = start; i < n; i++) this.onFrame(this.queue[i].frame, dt)
    if (n) this.queue.splice(0, n)
    const now = performance.now()
    // look-ahead scan: what is coming in the audio we already hold but have not heard
    this.playSec = playSample / info.rate
    while (this.contour.length && this.contour[0].t < this.playSec - 8) this.contour.shift()
    if (now - this.scanAt > 200) {
      this.scanAt = now
      this.events = detectEvents(this.contour, this.playSec - 0.5)
    }
    this.count += n - start
    if (now - this.countAt > 1000) {
      this.fps = (this.count * 1000) / (now - this.countAt || 1)
      this.count = 0
      this.countAt = now
    }
    const last = this.queue[this.queue.length - 1]
    this.leadMs = last ? ((last.sample - playSample) / info.rate) * 1000 : 0
  }
}
