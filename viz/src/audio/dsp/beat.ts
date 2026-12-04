/**
 * Live tempo + beat-phase tracker (pure).
 * - Onset strength history is autocorrelated every ~0.5 s over 70–180 BPM lags with a log-normal
 *   prior around 120 BPM to pick the tempo.
 * - A phase-locked loop advances beat phase continuously and nudges it toward detected onsets.
 */
export class BeatTracker {
  readonly frameRate: number
  private readonly hist: Float32Array
  private head = 0
  private filled = 0
  private sinceEstimate = 0
  bpm = 120
  phase = 0
  beatCount = 0
  confidence = 0
  /** Set true on the frame a beat boundary is crossed */
  beat = false

  constructor(frameRate: number, seconds = 8) {
    this.frameRate = frameRate
    this.hist = new Float32Array(Math.round(frameRate * seconds))
  }

  reset(bpm = 120): void {
    this.hist.fill(0)
    this.head = 0
    this.filled = 0
    this.bpm = bpm
    this.phase = 0
    this.confidence = 0
  }

  /** Seed the tempo (e.g. from offline file analysis). */
  seed(bpm: number, confidence = 0.8): void {
    if (bpm > 40 && bpm < 240) {
      this.bpm = bpm
      this.confidence = confidence
    }
  }

  /**
   * Push one onset-strength value. `dt` seconds since the previous push.
   * `onset` = true if the onset detector fired this frame.
   */
  push(strength: number, onset: boolean, dt: number): void {
    const n = this.hist.length
    this.hist[this.head] = strength
    this.head = (this.head + 1) % n
    this.filled = Math.min(n, this.filled + 1)
    this.sinceEstimate += dt
    if (this.sinceEstimate > 0.5 && this.filled > this.frameRate * 3) {
      this.sinceEstimate = 0
      this.estimate()
    }
    // PLL
    this.beat = false
    this.phase += (dt * this.bpm) / 60
    if (onset && strength > 0) {
      // error in [-0.5, 0.5): positive → onset arrived late relative to phase 0
      let err = this.phase - Math.round(this.phase)
      if (Math.abs(err) < 0.25) {
        const gain = 0.12 + 0.18 * (1 - this.confidence)
        this.phase -= err * gain
      }
      err = 0
    }
    while (this.phase >= 1) {
      this.phase -= 1
      this.beatCount++
      this.beat = true
    }
    if (this.phase < 0) this.phase += 1
  }

  private value(lagBack: number): number {
    const n = this.hist.length
    return this.hist[(this.head - 1 - lagBack + n * 2) % n]
  }

  private estimate(): void {
    const fr = this.frameRate
    const minLag = Math.floor((60 / 180) * fr)
    const maxLag = Math.ceil((60 / 70) * fr)
    const len = this.filled - maxLag
    if (len < fr) return
    let mean = 0
    for (let i = 0; i < this.filled; i++) mean += this.value(i)
    mean /= this.filled
    let bestLag = 0
    let bestScore = -Infinity
    let sum = 0
    let count = 0
    const scores: number[] = []
    for (let lag = minLag; lag <= maxLag; lag++) {
      let acc = 0
      for (let i = 0; i < len; i++) acc += (this.value(i) - mean) * (this.value(i + lag) - mean)
      acc /= len
      const bpm = (60 * fr) / lag
      const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2))
      const score = acc * prior
      scores.push(score)
      sum += Math.max(0, score)
      count++
      if (score > bestScore) { bestScore = score; bestLag = lag }
    }
    if (bestLag === 0 || bestScore <= 0) return
    // parabolic refine
    const idx = bestLag - minLag
    const y0 = scores[idx - 1] ?? bestScore
    const y2 = scores[idx + 1] ?? bestScore
    const d = y0 - 2 * bestScore + y2
    const delta = d !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / d)) : 0
    const bpm = (60 * fr) / (bestLag + delta)
    const conf = Math.max(0, Math.min(1, bestScore / (sum / count + 1e-9) / 6))
    // Smooth toward new estimate; snap if far off and confident
    const ratio = bpm / this.bpm
    if (Math.abs(ratio - 1) > 0.08 && conf > 0.35) this.bpm = bpm
    else this.bpm += (bpm - this.bpm) * 0.25
    this.confidence += (conf - this.confidence) * 0.3
  }
}

/** Offline onset/tempo analysis over a full decoded buffer (used for file lookahead). Pure. */
export function estimateTempoFromEnvelope(env: Float32Array, frameRate: number): number {
  const t = new BeatTracker(frameRate, Math.min(30, env.length / frameRate))
  for (let i = 0; i < env.length; i++) t.push(env[i], false, 1 / frameRate)
  return t.bpm
}
