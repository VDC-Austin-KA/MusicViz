/**
 * Per-frame spectral feature extraction (pure). Runs inside the AudioWorklet and in tests.
 */

export const FRAME = {
  SUB: 0,
  BASS: 1,
  MID: 2,
  HIGH: 3,
  RMS: 4,
  PEAK: 5,
  FLUX: 6,
  BASS_FLUX: 7,
  HIGH_FLUX: 8,
  CENTROID: 9,
  PITCH_HZ: 10,
  PITCH_CONF: 11,
  CHROMA: 12, // 12 values
  SPECTRUM: 24, // 64 values
  LENGTH: 88,
} as const

export const SPECTRUM_BINS = 64
export const BAND_EDGES = { sub: [20, 60], bass: [60, 250], mid: [250, 2000], high: [2000, 16000] } as const

export interface FeatureContext {
  sampleRate: number
  fftSize: number
  prevMag: Float32Array
  /** Log-spaced spectrum bin edges in FFT bin indices (length SPECTRUM_BINS+1) */
  specEdges: Uint16Array
  /** Pitch class of each FFT bin (-1 if outside chroma range) */
  binPitchClass: Int8Array
  hps: Float32Array
}

export function createFeatureContext(sampleRate: number, fftSize: number): FeatureContext {
  const half = fftSize / 2
  const binHz = sampleRate / fftSize
  const specEdges = new Uint16Array(SPECTRUM_BINS + 1)
  const fLo = 25
  const fHi = Math.min(16000, sampleRate / 2 - binHz)
  for (let i = 0; i <= SPECTRUM_BINS; i++) {
    const f = fLo * Math.pow(fHi / fLo, i / SPECTRUM_BINS)
    specEdges[i] = Math.max(1, Math.min(half - 1, Math.round(f / binHz)))
  }
  // ensure strictly increasing so every bin covers ≥1 FFT bin
  for (let i = 1; i <= SPECTRUM_BINS; i++) if (specEdges[i] <= specEdges[i - 1]) specEdges[i] = Math.min(half - 1, specEdges[i - 1] + 1)
  const binPitchClass = new Int8Array(half).fill(-1)
  for (let i = 1; i < half; i++) {
    const f = i * binHz
    if (f < 60 || f > 5000) continue
    const midi = 69 + 12 * Math.log2(f / 440)
    binPitchClass[i] = ((Math.round(midi) % 12) + 12) % 12
  }
  return { sampleRate, fftSize, prevMag: new Float32Array(half), specEdges, binPitchClass, hps: new Float32Array(half) }
}

function bandRms(mag: Float32Array, binHz: number, lo: number, hi: number): number {
  const a = Math.max(1, Math.floor(lo / binHz))
  const b = Math.min(mag.length - 1, Math.ceil(hi / binHz))
  let s = 0
  for (let i = a; i <= b; i++) s += mag[i] * mag[i]
  return Math.sqrt(s / Math.max(1, b - a + 1)) * Math.sqrt(b - a + 1) // energy-preserving sum
}

/**
 * Harmonic Product Spectrum pitch estimate between 70 Hz and 1400 Hz with parabolic refinement.
 * Returns [hz, confidence].
 */
export function hpsPitch(mag: Float32Array, sampleRate: number, fftSize: number, scratch: Float32Array): [number, number] {
  const binHz = sampleRate / fftSize
  const lo = Math.max(2, Math.floor(70 / binHz))
  const hi = Math.min(Math.floor(mag.length / 4) - 1, Math.ceil(1400 / binHz))
  let best = -1
  let bestV = 0
  let total = 0
  for (let i = lo; i <= hi; i++) {
    const v = mag[i] * mag[i * 2] * mag[i * 3] * (0.5 + mag[i * 4])
    scratch[i] = v
    total += v
    if (v > bestV) { bestV = v; best = i }
  }
  if (best < 0 || bestV <= 1e-12) return [0, 0]
  // Octave-error guard: prefer the sub-octave if it is nearly as strong.
  const half = Math.round(best / 2)
  if (half >= lo && scratch[half] > bestV * 0.35) best = half
  const y0 = scratch[best - 1] ?? 0
  const y1 = scratch[best]
  const y2 = scratch[best + 1] ?? 0
  const denom = y0 - 2 * y1 + y2
  const delta = denom !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom)) : 0
  const hz = (best + delta) * binHz
  const mean = total / (hi - lo + 1)
  const conf = Math.max(0, Math.min(1, (y1 / (mean + 1e-12) - 3) / 30))
  return [hz, conf]
}

/** Analyze one frame. `time` is the most recent fftSize samples; `mag` is its magnitude spectrum. */
export function analyzeFrame(time: Float32Array, mag: Float32Array, ctx: FeatureContext, out: Float32Array): Float32Array {
  const binHz = ctx.sampleRate / ctx.fftSize
  out[FRAME.SUB] = bandRms(mag, binHz, BAND_EDGES.sub[0], BAND_EDGES.sub[1])
  out[FRAME.BASS] = bandRms(mag, binHz, BAND_EDGES.bass[0], BAND_EDGES.bass[1])
  out[FRAME.MID] = bandRms(mag, binHz, BAND_EDGES.mid[0], BAND_EDGES.mid[1])
  out[FRAME.HIGH] = bandRms(mag, binHz, BAND_EDGES.high[0], BAND_EDGES.high[1])

  // RMS / peak over the most recent hop-sized tail (low latency for silence detection)
  const tail = Math.min(time.length, 1024)
  let s = 0
  let pk = 0
  for (let i = time.length - tail; i < time.length; i++) {
    const v = time[i]
    s += v * v
    const a = v < 0 ? -v : v
    if (a > pk) pk = a
  }
  out[FRAME.RMS] = Math.sqrt(s / tail)
  out[FRAME.PEAK] = pk

  // Spectral flux (half-wave rectified, log-compressed), plus band-limited flux
  const prev = ctx.prevMag
  let flux = 0
  let bassFlux = 0
  let highFlux = 0
  let num = 0
  let den = 0
  const bassHi = Math.ceil(250 / binHz)
  const highLo = Math.floor(2000 / binHz)
  for (let i = 1; i < mag.length; i++) {
    const m = Math.log1p(mag[i] * 100)
    const d = m - prev[i]
    if (d > 0) {
      flux += d
      if (i <= bassHi) bassFlux += d
      else if (i >= highLo) highFlux += d
    }
    prev[i] = m
    num += i * binHz * mag[i]
    den += mag[i]
  }
  out[FRAME.FLUX] = flux / mag.length
  out[FRAME.BASS_FLUX] = bassFlux / Math.max(1, bassHi)
  out[FRAME.HIGH_FLUX] = highFlux / Math.max(1, mag.length - highLo)
  out[FRAME.CENTROID] = den > 1e-9 ? num / den : 0

  const [hz, conf] = hpsPitch(mag, ctx.sampleRate, ctx.fftSize, ctx.hps)
  out[FRAME.PITCH_HZ] = hz
  out[FRAME.PITCH_CONF] = conf

  // Chroma
  for (let c = 0; c < 12; c++) out[FRAME.CHROMA + c] = 0
  for (let i = 1; i < mag.length; i++) {
    const pc = ctx.binPitchClass[i]
    if (pc >= 0) out[FRAME.CHROMA + pc] += mag[i] * mag[i]
  }
  let cmax = 1e-12
  for (let c = 0; c < 12; c++) cmax = Math.max(cmax, out[FRAME.CHROMA + c])
  for (let c = 0; c < 12; c++) out[FRAME.CHROMA + c] /= cmax

  // 64 log-spaced spectrum bins (dB-scaled to 0..1)
  for (let b = 0; b < SPECTRUM_BINS; b++) {
    const a = ctx.specEdges[b]
    const e = Math.max(a + 1, ctx.specEdges[b + 1])
    let m = 0
    for (let i = a; i < e; i++) if (mag[i] > m) m = mag[i]
    const db = 20 * Math.log10(m + 1e-9)
    out[FRAME.SPECTRUM + b] = Math.max(0, Math.min(1, (db + 80) / 70))
  }
  return out
}
