/**
 * FeatureProcessor — turns raw worklet frames into the musical control signals in `LiveState`:
 * adaptive per-band normalization, gate/gain/attack/release envelopes, kick/snap transients,
 * tempo + beat phase, melodic contour, song-state classification, World A↔B blend and
 * sudden-silence visual arrest. Pure: no DOM/WebAudio. Mutates the `live` object it is given.
 */
import type { LiveState, SongState } from '../../core/bus'
import type { BandName, Tuners } from '../../core/tuners'
import { BeatTracker } from './beat'
import { FRAME, SPECTRUM_BINS } from './features'

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
/** One-pole smoothing coefficient for time constant `tau` seconds. tau<=0 → 1 (no smoothing). */
export const coef = (dt: number, tau: number) => (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau))
const toDb = (v: number) => 20 * Math.log10(v + 1e-9)

/** Rolling floor/ceiling follower in dB (≈8–10 s memory). */
export class AdaptiveRange {
  floor = -70
  ceil = -20
  private primed = false
  norm(db: number, dt: number): number {
    if (!this.primed && db > -100) {
      this.floor = db - 18
      this.ceil = db + 3
      this.primed = true
    }
    // fast attack toward new extremes, slow (~9 s) relaxation inward
    this.ceil += (db > this.ceil ? coef(dt, 0.05) : coef(dt, 9)) * (db - this.ceil)
    this.floor += (db < this.floor ? coef(dt, 0.25) : coef(dt, 9)) * (db - this.floor)
    const span = Math.max(14, this.ceil - this.floor)
    const lo = this.ceil - span
    return clamp01((db - lo) / span)
  }
}

/** Adaptive onset detector over a positive novelty signal. */
export class OnsetDetector {
  private mean = 0
  private varc = 0
  private prev = 0
  private since = 1
  constructor(private k = 1.6, private refractory = 0.09, private tau = 0.8) {}
  push(x: number, dt: number): boolean {
    const a = coef(dt, this.tau)
    const thr = this.mean + this.k * Math.sqrt(this.varc) + 1e-4
    this.since += dt
    const fired = x > thr && x >= this.prev && this.since > this.refractory
    if (fired) this.since = 0
    const d = x - this.mean
    this.mean += a * d
    this.varc += a * (d * d - this.varc)
    this.prev = x
    return fired
  }
}

/**
 * Song-arc tracker: section-level energy and mood over 10–60 s. Turns the short-term energy
 * stream into the emotional journey the visuals follow — tension builds, releases after
 * drops, calm passages, and structural section changes.
 */
export class ArcTracker {
  private slow = 0 // ~20 s energy
  private fast = 0 // ~3 s energy
  private hist: number[] = [] // 4 Hz samples of `fast`, 64 s
  private acc = 0
  private lastChange = 0
  private clock = 0
  private primed = false
  private density = 0

  reset(live: LiveState): void {
    this.slow = this.fast = 0
    this.hist = []
    this.primed = false
    live.arcEnergy = live.tension = live.release = 0
    live.calm = 1
    live.sectionAge = 0
  }

  /**
   * @param e instantaneous energy 0..1 (already 0 while arrested)
   * @param kicksPerSec current kick density
   * @param dropped true on the frame a drop starts
   */
  push(e: number, kicksPerSec: number, dropped: boolean, dt: number, live: LiveState): void {
    this.clock += dt
    if (!this.primed && e > 0.05) {
      this.slow = this.fast = e
      this.primed = true
    }
    this.fast += (e - this.fast) * coef(dt, 3)
    this.slow += (e - this.slow) * coef(dt, 20)
    this.density += (kicksPerSec - this.density) * coef(dt, 6)
    live.arcEnergy = clamp01(this.slow)
    this.acc += dt
    if (this.acc >= 0.25) {
      this.acc = 0
      this.hist.push(this.fast)
      if (this.hist.length > 256) this.hist.shift()
    }
    const h = this.hist
    const at = (secAgo: number) => h[Math.max(0, h.length - 1 - Math.round(secAgo * 4))] ?? this.fast
    // Tension: sustained rise over 4–16 s (multi-scale slope) plus climbing kick density.
    const rise = 0.5 * (this.fast - at(4)) + 0.3 * (this.fast - at(8)) + 0.2 * (this.fast - at(16))
    const densRise = clamp01((kicksPerSec - this.density) / 1.5)
    let tensionT = clamp01(rise * 4 + densRise * 0.4 + (live.energyState === 2 ? 0.45 : 0))
    if (live.energyState === 3 || live.silenceGate > 0.5) tensionT = 0
    live.tension += (tensionT - live.tension) * coef(dt, tensionT > live.tension ? 1.5 : 0.6)
    // Release: a drop discharges the tension; decays over ~10 s.
    if (dropped) live.release = 1
    else live.release *= 1 - coef(dt, 10)
    // Calm: low section energy with little fluctuation, sustained.
    const calmT = clamp01((0.42 - this.slow) / 0.3) * clamp01(1 - Math.abs(this.fast - this.slow) * 4)
    live.calm += (calmT - live.calm) * coef(dt, 4)
    // Section change: the 3 s energy departs strongly from the 20 s mean, or a drop lands.
    live.sectionAge = this.clock - this.lastChange
    const novelty = Math.abs(this.fast - this.slow)
    if (dropped || (novelty > 0.18 && live.sectionAge > 8)) {
      live.section++
      this.lastChange = this.clock
      live.sectionAge = 0
      // re-centre the slow follower partway so the next section is measured against itself
      this.slow += (this.fast - this.slow) * 0.35
    }
  }
}

const BAND_INDEX: Record<BandName, number> = { sub: FRAME.SUB, bass: FRAME.BASS, mid: FRAME.MID, high: FRAME.HIGH }
const BAND_LIST: BandName[] = ['sub', 'bass', 'mid', 'high']

export class FeatureProcessor {
  readonly beat: BeatTracker
  private ranges: Record<BandName, AdaptiveRange> = { sub: new AdaptiveRange(), bass: new AdaptiveRange(), mid: new AdaptiveRange(), high: new AdaptiveRange() }
  private fluxRange = new AdaptiveRange()
  private kickDet = new OnsetDetector(1.5, 0.11)
  private snapDet = new OnsetDetector(1.7, 0.07)
  private onsetDet = new OnsetDetector(1.4, 0.1)
  private eShort = 0
  private eMid = 0
  private eLong = 0
  private loudDb = -120
  private silentFor = 0
  private soundFor = 0
  private pitchSemis = 30
  private prevPitchSemis = 30
  private stateTimer = 0
  private candidate: SongState = 0
  private candidateTime = 0
  private buildTime = 0
  private dropHold = 0
  private eHist: number[] = []
  private eHistAcc = 0
  /** Externally provided upcoming-onset hint (file lookahead), consumed once. */
  private lookaheadKick = false
  /** Count of kicks in the last ~2 s for density */
  private kickTimes: number[] = []
  private clock = 0
  readonly arc = new ArcTracker()

  constructor(frameRate: number) {
    this.beat = new BeatTracker(frameRate)
  }

  /** Drop seen in look-ahead audio is landing now: fire the drop on this frame, not after detection lag. */
  private predictedDrop = false
  triggerPredictedDrop(): void {
    this.predictedDrop = true
  }
  /**
   * Set every frame from look-ahead: a drop is known to land within a few seconds, so loud
   * build-ups must not be mistaken for it — the real one fires on time via triggerPredictedDrop.
   */
  dropSoon = false
  /** Seconds since the last drop fired (a new one needs a real section in between) */
  private sinceDrop = 1e9
  private activeFor = 0

  /** Called by file mode when a precomputed onset is due (latency-compensated). */
  triggerLookaheadKick(): void {
    this.lookaheadKick = true
  }

  reset(live: LiveState): void {
    this.beat.reset()
    live.sub = live.bass = live.mid = live.high = live.kick = live.snap = live.flux = live.energy = 0
    live.silenceGate = 0
    this.eShort = this.eMid = this.eLong = 0
    this.eHist = []
    this.activeFor = 0
    this.sinceDrop = 1e9
    live.energyState = 0
    this.arc.reset(live)
  }

  process(frame: Float32Array, dt: number, tuners: Tuners, live: LiveState): void {
    this.clock += dt
    const resp = tuners.response
    const tScale = resp * 3 // 0 → razor transient lock (no smoothing)

    // ---------- Silence arrest (bypasses envelopes) ----------
    const rmsDb = toDb(frame[FRAME.RMS])
    live.rmsDb = rmsDb
    const wasLoud = this.loudDb > -38
    let arrestNow = false
    if (rmsDb < -58 || rmsDb < this.loudDb - 32) {
      this.silentFor += dt
      this.soundFor = 0
      if (wasLoud && this.silentFor <= dt * 2.5) arrestNow = true
    } else {
      this.soundFor += dt
      this.silentFor = 0
    }
    this.loudDb += coef(dt, rmsDb > this.loudDb ? 0.05 : 0.6) * (rmsDb - this.loudDb)
    if (arrestNow) live.silenceGate = 1
    else if (this.soundFor > dt * 1.5) live.silenceGate += (0 - live.silenceGate) * coef(dt, 0.08)
    else if (this.silentFor > 2.5) live.silenceGate += (0.35 - live.silenceGate) * coef(dt, 1.5) // ease into ambient drift
    const arrested = live.silenceGate > 0.5

    // ---------- Bands ----------
    let normSum = 0
    for (const b of BAND_LIST) {
      const t = tuners.bands[b]
      const n = this.ranges[b].norm(toDb(frame[BAND_INDEX[b]]), dt)
      normSum += n
      const gated = n <= t.gate ? 0 : (n - t.gate) / (1 - t.gate)
      const target = gated * t.gain * tuners.intensity
      const cur = live[b]
      if (arrested) {
        live[b] = 0
      } else {
        const tau = (target > cur ? t.attack : t.release) / 1000
        live[b] = cur + (target - cur) * coef(dt, tau * tScale)
      }
    }

    // ---------- Transients ----------
    const kickHit = this.kickDet.push(frame[FRAME.BASS_FLUX], dt) || this.lookaheadKick
    this.lookaheadKick = false
    const snapHit = this.snapDet.push(frame[FRAME.HIGH_FLUX], dt)
    const kickGain = tuners.bands.bass.gain * tuners.intensity
    const snapGain = tuners.bands.high.gain * tuners.intensity
    if (arrested) {
      live.kick = 0
      live.snap = 0
    } else {
      if (kickHit && live.bass > 0.05) {
        live.kick = Math.min(1.5, Math.max(live.kick, 0.6 + 0.4 * live.bass) * Math.min(1.6, kickGain))
        this.kickTimes.push(this.clock)
        live.kickCount++
      }
      if (snapHit && live.high > 0.05) {
        live.snap = Math.min(1.5, Math.max(live.snap, 0.5 + 0.5 * live.high) * Math.min(1.6, snapGain))
        live.snapCount++
      }
      live.kick *= 1 - coef(dt, 0.09 + 0.25 * resp)
      live.snap *= 1 - coef(dt, 0.06 + 0.15 * resp)
    }
    while (this.kickTimes.length && this.clock - this.kickTimes[0] > 2) this.kickTimes.shift()

    // ---------- Flux + beat ----------
    const fluxN = this.fluxRange.norm(toDb(frame[FRAME.FLUX]), dt)
    live.flux += (fluxN - live.flux) * coef(dt, 0.03 * tScale)
    const onset = this.onsetDet.push(frame[FRAME.FLUX] + frame[FRAME.BASS_FLUX] * 0.5, dt) || kickHit
    if (!arrested) this.beat.push(frame[FRAME.FLUX] + frame[FRAME.BASS_FLUX] * 0.5, onset, dt)
    live.bpm = this.beat.bpm
    live.beatPhase = this.beat.phase
    live.beatCount = this.beat.beatCount
    live.bar = Math.floor(this.beat.beatCount / 4)

    // ---------- Pitch / melodic contour ----------
    const hz = frame[FRAME.PITCH_HZ]
    const conf = frame[FRAME.PITCH_CONF]
    live.pitchConf += (conf - live.pitchConf) * coef(dt, 0.1)
    if (conf > 0.2 && hz > 60) {
      const semis = 12 * Math.log2(hz / 65.41) // 0 at C2
      // ignore octave jumps for contour continuity
      let s = semis
      while (s - this.pitchSemis > 9) s -= 12
      while (this.pitchSemis - s > 9) s += 12
      this.pitchSemis += (s - this.pitchSemis) * coef(dt, 0.08 * Math.max(0.3, tScale))
    }
    const slope = (this.pitchSemis - this.prevPitchSemis) / Math.max(dt, 1e-3) // semitones / s
    this.prevPitchSemis = this.pitchSemis
    const slopeTarget = conf > 0.2 ? Math.tanh(slope / 10) : 0
    live.pitchSlope += (slopeTarget - live.pitchSlope) * coef(dt, 0.25)
    live.pitch = clamp01(this.pitchSemis / 60)

    // ---------- Centroid / chroma / spectrum ----------
    const c = frame[FRAME.CENTROID]
    const cn = c > 0 ? clamp01(Math.log2(c / 200) / Math.log2(8000 / 200)) : live.centroid
    live.centroid += (cn - live.centroid) * coef(dt, 0.2)
    let peak = 0
    let peakV = -1
    for (let i = 0; i < 12; i++) {
      live.chroma[i] += (frame[FRAME.CHROMA + i] - live.chroma[i]) * coef(dt, 0.15)
      if (live.chroma[i] > peakV) { peakV = live.chroma[i]; peak = i }
    }
    live.chromaPeak = peak
    for (let i = 0; i < SPECTRUM_BINS; i++) {
      const v = arrested ? 0 : frame[FRAME.SPECTRUM + i]
      const cur = live.spectrum[i]
      live.spectrum[i] = cur + (v - cur) * coef(dt, v > cur ? 0.01 : 0.12)
    }

    // ---------- Energy / song state ----------
    const absE = clamp01((rmsDb + 48) / 40)
    const e = arrested ? 0 : 0.55 * (normSum / 4) + 0.45 * absE
    this.eShort += (e - this.eShort) * coef(dt, 0.6)
    this.eMid += (e - this.eMid) * coef(dt, 2.5)
    this.eLong += (e - this.eLong) * coef(dt, 8)
    live.energy = clamp01(this.eShort)
    this.eHistAcc += dt
    if (this.eHistAcc >= 0.1) {
      this.eHistAcc = 0
      this.eHist.push(this.eMid)
      if (this.eHist.length > 60) this.eHist.shift()
    }
    const prevState = live.energyState
    live.energyState = this.classify(dt, live)
    const dropped = live.energyState === 3 && prevState !== 3
    if (dropped) live.dropCount++
    this.arc.push(e, this.kickTimes.length / 2, dropped, dt, live)

    // ---------- Glow (bass → brightness/bloom, trailing 50–250 ms) ----------
    const glowT = arrested ? 0 : Math.min(1, live.sub * 0.35 + live.bass * 0.5 + live.kick * 0.3)
    live.glow += (glowT - live.glow) * coef(dt, glowT > live.glow ? 0.07 : 0.28)

    // ---------- World A ↔ B and viscosity ----------
    let worldT = clamp01((this.eShort - 0.4) / 0.4)
    if (live.energyState === 3) worldT = 1
    else if (live.energyState === 0) worldT = Math.min(worldT, 0.1)
    live.world += (worldT - live.world) * coef(dt, worldT > live.world ? (live.energyState === 3 ? 0.35 : 1.6) : 3)
    const viscT = clamp01(1 - this.eShort * 1.3) * (live.energyState === 3 ? 0.4 : 1)
    live.viscosity += (viscT - live.viscosity) * coef(dt, 1.4)

    // ---------- Harmonic hue rotation ----------
    live.hueRot += dt * ((live.centroid - 0.35) * 0.8 + live.pitchSlope * tuners.pitchBend * 0.6) * tuners.hueSpeed * (arrested ? 0 : 1)
  }

  private classify(dt: number, live: LiveState): SongState {
    const cur = live.energyState
    this.stateTimer += dt
    this.sinceDrop += dt
    this.activeFor = live.silenceGate > 0.5 ? this.activeFor : this.activeFor + dt
    const kickDensity = this.kickTimes.length / 2 // kicks per second
    const h = this.eHist
    const rise = h.length >= 40 ? h[h.length - 1] - h[h.length - 40] : 0 // over ~4 s
    let want: SongState
    if (this.dropHold > 0) {
      this.dropHold -= dt
      want = 3
    } else if (this.eShort < 0.28) want = 0
    else if (rise > 0.08 && this.eShort > 0.35) want = 2
    else want = 1
    // Drop: high energy jump after a build or a sudden bass return with dense kicks
    const jump = this.eShort - this.eLong
    // detector drops: not in the first seconds of audio (a song starting is not a drop), not
    // again within the same climax, and not when look-ahead already knows when the drop lands
    const detectorMayDrop = this.activeFor > 5 && this.sinceDrop > 12 && !this.dropSoon
    if (detectorMayDrop && this.eShort > 0.58 && kickDensity >= 1.2 && (cur === 2 || this.buildTime > 3 || jump > 0.16)) {
      want = 3
      if (cur !== 3) this.dropHold = 6
    }
    // look-ahead confirmed the drop lands now; energy envelopes lag the audible hit by ~0.5 s
    if (this.predictedDrop) {
      this.predictedDrop = false
      if (cur !== 3 && live.silenceGate < 0.5) {
        want = 3
        this.dropHold = 6
      }
    }
    if (want === 3 && cur !== 3) this.sinceDrop = 0
    if (cur === 2) this.buildTime += dt
    else if (cur !== 3) this.buildTime = Math.max(0, this.buildTime - dt * 0.5)
    if (want === cur) {
      this.candidate = cur
      this.candidateTime = 0
      return cur
    }
    if (want !== this.candidate) {
      this.candidate = want
      this.candidateTime = 0
    }
    this.candidateTime += dt
    const needed = want === 3 ? 0 : 0.8
    if (this.candidateTime >= needed && (this.stateTimer > 2 || want === 3)) {
      this.stateTimer = 0
      if (want !== 3 && cur === 3) this.buildTime = 0
      return want
    }
    return cur
  }
}
