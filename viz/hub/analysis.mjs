/**
 * Hub-side music analysis. Runs the same FFT + feature extraction as the browser worklet on the
 * exact PCM that goes into the MP3 encoder, and streams compact feature frames stamped with
 * their sample index. Browsers align them to the MP3 they are playing (via the stream's start
 * sample), so visuals stay locked to the sound on every device — including iPhone Safari, which
 * never passes live streams into Web Audio analysers.
 *
 * Wire format (/features), little-endian, RECORD_BYTES per frame:
 *   f64 sampleIndex (end of the 4096-sample window) · f32 × 24 (FRAME[0..23]) · u8 × 64 spectrum
 */
import { FFT, FRAME, SPECTRUM_BINS, analyzeFrame, createFeatureContext } from './dsp.mjs'

export const FFT_SIZE = 4096
export const HOP = 512
export const HEAD_FLOATS = FRAME.SPECTRUM // 24
export const RECORD_BYTES = 8 + HEAD_FLOATS * 4 + SPECTRUM_BINS

export class HubAnalyzer {
  constructor(rate = 44100, backlogSec = 4) {
    this.rate = rate
    this.ring = new Float32Array(FFT_SIZE)
    this.linear = new Float32Array(FFT_SIZE)
    this.re = new Float32Array(FFT_SIZE)
    this.im = new Float32Array(FFT_SIZE)
    this.mag = new Float32Array(FFT_SIZE / 2)
    this.out = new Float32Array(FRAME.LENGTH)
    this.fft = new FFT(FFT_SIZE)
    this.ctx = createFeatureContext(rate, FFT_SIZE)
    this.write = 0
    this.sinceHop = 0
    /** total stereo sample frames analyzed (same counter the encoder input uses) */
    this.samples = 0
    this.backlog = []
    this.backlogMax = Math.ceil((backlogSec * rate) / HOP)
    this.listeners = new Set()
  }

  /** Feed s16le stereo PCM (exactly what the encoder receives). Returns encoded records. */
  push(buf) {
    const frames = buf.length >> 2
    const records = []
    for (let i = 0; i < frames; i++) {
      const l = buf.readInt16LE(i * 4)
      const r = buf.readInt16LE(i * 4 + 2)
      this.ring[this.write] = (l + r) / 65536
      this.write = (this.write + 1) & (FFT_SIZE - 1)
      this.samples++
      if (++this.sinceHop >= HOP) {
        this.sinceHop = 0
        const w = this.write
        this.linear.set(this.ring.subarray(w), 0)
        this.linear.set(this.ring.subarray(0, w), FFT_SIZE - w)
        this.fft.magnitudes(this.linear, this.re, this.im, this.mag)
        analyzeFrame(this.linear, this.mag, this.ctx, this.out)
        records.push(encodeRecord(this.samples, this.out))
      }
    }
    if (records.length) {
      for (const rec of records) this.backlog.push(rec)
      if (this.backlog.length > this.backlogMax) this.backlog.splice(0, this.backlog.length - this.backlogMax)
      const chunk = Buffer.concat(records)
      for (const fn of this.listeners) fn(chunk)
    }
    return records
  }

  subscribe(fn) {
    if (this.backlog.length) fn(Buffer.concat(this.backlog))
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
}

export function encodeRecord(sampleIndex, frame) {
  const b = Buffer.alloc(RECORD_BYTES)
  b.writeDoubleLE(sampleIndex, 0)
  for (let i = 0; i < HEAD_FLOATS; i++) b.writeFloatLE(frame[i], 8 + i * 4)
  const o = 8 + HEAD_FLOATS * 4
  for (let i = 0; i < SPECTRUM_BINS; i++) b[o + i] = Math.max(0, Math.min(255, Math.round(frame[FRAME.SPECTRUM + i] * 255)))
  return b
}

/**
 * Maps MP3 output bytes to encoder-input samples (CBR). LAME + decoder add ~1105 samples of delay;
 * a browser that starts mid-stream resyncs on the next frame header (≤ 1152 samples / 26 ms).
 */
export class Mp3Clock {
  constructor(kbps, rate = 44100) {
    this.bytesPerSec = (kbps * 1000) / 8
    this.rate = rate
    this.bytes = 0
    this.originSample = 0
  }
  /** encoder (re)started when `samples` PCM frames had already been produced */
  reset(samples) {
    this.bytes = 0
    this.originSample = samples
  }
  add(n) {
    this.bytes += n
  }
  sampleAtByte(byte) {
    return this.originSample + Math.round((byte / this.bytesPerSec) * this.rate) - 1105
  }
}

/**
 * Fixed delay between analysis and the audio listeners hear. The analyzer sees each sample
 * `seconds` before it reaches the MP3 encoder, so every listener's feature feed holds that much
 * not-yet-heard audio: browsers scan it to see drops, breakdowns and stops coming (anticipation).
 * Always returns exactly as many bytes as it is given, so real-time pacing is unchanged.
 */
export class DelayLine {
  constructor(seconds, rate = 44100, bytesPerFrame = 4) {
    this.frames = Math.max(0, Math.round(seconds * rate))
    this.bytes = this.frames * bytesPerFrame
    this.buf = Buffer.alloc(this.bytes) // primed with silence
    this.pos = 0
  }
  process(chunk) {
    if (!this.bytes) return chunk
    const out = Buffer.alloc(chunk.length)
    let done = 0
    while (done < chunk.length) {
      const n = Math.min(chunk.length - done, this.bytes - this.pos)
      this.buf.copy(out, done, this.pos, this.pos + n)
      chunk.copy(this.buf, this.pos, done, done + n)
      done += n
      this.pos = (this.pos + n) % this.bytes
    }
    return out
  }
}
