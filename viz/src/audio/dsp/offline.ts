/**
 * Offline whole-track analysis for file mode "lookahead" transient detection (pure).
 * Produces latency-free kick times and a tempo seed from the decoded PCM.
 */
import { FFT } from './fft'
import { estimateTempoFromEnvelope } from './beat'
import { OnsetDetector } from './processor'
import { ContourDecimator, detectEvents, type ContourPoint, type SongEvent } from './anticipation'

export interface OfflineAnalysis {
  /** Kick (low-band onset) times in seconds, ascending */
  kicks: Float32Array
  bpm: number
  frameRate: number
  /** Structural moments of the whole song (drops, breakdowns, lifts, stops) — the song's "score" */
  events: SongEvent[]
}

export function analyzeOffline(mono: Float32Array, sampleRate: number, fftSize = 2048, hop = 512): OfflineAnalysis {
  const fft = new FFT(fftSize)
  const re = new Float32Array(fftSize)
  const im = new Float32Array(fftSize)
  const mag = new Float32Array(fftSize / 2)
  const prev = new Float32Array(fftSize / 2)
  const frame = new Float32Array(fftSize)
  const frames = Math.max(0, Math.floor((mono.length - fftSize) / hop))
  const env = new Float32Array(frames)
  const lowEnv = new Float32Array(frames)
  const binHz = sampleRate / fftSize
  const lowHi = Math.ceil(250 / binHz)
  const highLo = Math.floor(2000 / binHz)
  const contour: ContourPoint[] = []
  const dec = new ContourDecimator(0.1)
  const db = (v: number) => 10 * Math.log10(v + 1e-18)
  for (let f = 0; f < frames; f++) {
    frame.set(mono.subarray(f * hop, f * hop + fftSize))
    fft.magnitudes(frame, re, im, mag)
    let flux = 0
    let low = 0
    let ms = 0
    for (let i = f * hop, e = i + hop; i < e; i++) ms += mono[i] * mono[i]
    let lowP = 0
    let highP = 0
    for (let i = 1; i < mag.length; i++) {
      const p2 = mag[i] * mag[i]
      if (i <= lowHi) lowP += p2
      else if (i >= highLo) highP += p2
      const m = Math.log1p(mag[i] * 100)
      const d = m - prev[i]
      prev[i] = m
      if (d > 0) {
        flux += d
        if (i <= lowHi) low += d
      }
    }
    env[f] = flux / mag.length
    lowEnv[f] = low / lowHi
    dec.push({ t: (f * hop + fftSize / 2) / sampleRate, loud: db(ms / hop), low: db(lowP / fftSize), high: db(highP / fftSize) }, contour)
  }
  const frameRate = sampleRate / hop
  const det = new OnsetDetector(1.5, 0.11)
  const kicks: number[] = []
  // time of a frame = centre of its window
  const offset = fftSize / 2 / sampleRate
  for (let f = 0; f < frames; f++) {
    if (det.push(lowEnv[f], 1 / frameRate)) kicks.push(f / frameRate + offset)
  }
  return { kicks: Float32Array.from(kicks), bpm: env.length > frameRate * 4 ? estimateTempoFromEnvelope(env, frameRate) : 120, frameRate, events: detectEvents(contour) }
}

/** Index of the first kick at or after `t` (binary search). */
export function nextKickIndex(kicks: Float32Array, t: number): number {
  let lo = 0
  let hi = kicks.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (kicks[mid] < t) lo = mid + 1
    else hi = mid
  }
  return lo
}
