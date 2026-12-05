/**
 * Anticipation: knowing a big moment is coming *before* it lands.
 *
 * Two complementary predictors feed one `AnticipationState` (bus.anticip):
 *
 * 1. **Look-ahead (certain).** When audio that has not been heard yet is available — the hub's
 *    analysis runs seconds ahead of the phone's playback, and a local file is analyzed whole —
 *    `detectEvents` scans the upcoming loudness/bass/brightness contour and finds the next drop,
 *    breakdown ("fall"), lift or sudden stop with its exact arrival time.
 * 2. **Live inference (probable).** Without future audio (tab capture), `Anticipator` reads the
 *    classic build-up signatures from the signal as it plays: rising spectral brightness (filter
 *    sweeps / risers), accelerating snare rolls, bass pulled out under sustained energy, and the
 *    pre-drop "gap". The drop is then expected on the next phrase boundary (4/8 bars), the way
 *    producers place it.
 *
 * Pure TypeScript (no DOM / WebAudio), covered by tests/anticipation.test.ts.
 */
import type { LiveState } from '../../core/bus'
import { FRAME } from './features'

export type MomentKind = 'drop' | 'fall' | 'lift' | 'stop'

/** A predicted structural moment at an absolute time on the source's clock (seconds). */
export interface SongEvent {
  at: number
  kind: MomentKind
  /** 0..1 how big the change is */
  strength: number
  /** drops only: seconds of near-silence just before the hit (the pre-drop gap), 0 if none */
  gap?: number
}

/** One contour sample (dB values are relative; only differences are used). */
export interface ContourPoint {
  t: number
  /** overall loudness, dBFS */
  loud: number
  /** sub + bass level, dB */
  low: number
  /** high band level, dB */
  high: number
}

export interface AnticipationState {
  /** Build-up likelihood from the live signal 0..1 */
  build: number
  /** Riser / filter-sweep brightness climb 0..1 */
  riser: number
  /** Snare-roll acceleration 0..1 */
  roll: number
  /** Bass pulled out under sustained energy 0..1 */
  bassOut: number
  /** Pre-drop gap: energy suddenly sucked out while tension is high 0..1 */
  gap: number
  /** Kind of the next expected moment */
  kind: MomentKind | 'none'
  /** Seconds until it lands (Infinity = unknown) */
  eta: number
  /** 0..1 strength of the expected moment */
  strength: number
  /** Seconds of pre-drop gap before the expected drop (look-ahead only) */
  gapLead: number
  /** 0..1 how sure we are of `eta` (1 = seen in look-ahead audio) */
  confidence: number
  source: 'lookahead' | 'live' | 'none'
  /** Seconds of not-yet-heard audio available (0 = live only) */
  horizon: number
}

export function createAnticipation(): AnticipationState {
  return { build: 0, riser: 0, roll: 0, bassOut: 0, gap: 0, kind: 'none', eta: Infinity, strength: 0, gapLead: 0, confidence: 0, source: 'none', horizon: 0 }
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const k = (dt: number, tau: number) => (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau))
const toDb = (v: number) => 20 * Math.log10(v + 1e-9)

/** Contour point from a raw analysis frame (worklet / hub layout). */
export function contourFromFrame(frame: Float32Array, t: number): ContourPoint {
  return {
    t,
    loud: toDb(frame[FRAME.RMS]),
    low: toDb(Math.hypot(frame[FRAME.SUB], frame[FRAME.BASS])),
    high: toDb(frame[FRAME.HIGH]),
  }
}

/**
 * Downsamples a stream of frame contours to a fixed rate (default 10 Hz) by averaging in the
 * power domain. Keeps the scan cheap: ~10 points per second of audio.
 */
export class ContourDecimator {
  private n = 0
  private loud = 0
  private low = 0
  private high = 0
  private t0 = 0
  private boundary = 0
  constructor(private period = 0.1) {}
  push(p: ContourPoint, out: ContourPoint[]): void {
    // fixed time grid: a bin closes when a frame crosses the next boundary
    if (this.n > 0 && p.t >= this.boundary) {
      out.push({ t: this.t0 + this.period / 2, loud: 10 * Math.log10(this.loud / this.n + 1e-18), low: 10 * Math.log10(this.low / this.n + 1e-18), high: 10 * Math.log10(this.high / this.n + 1e-18) })
      this.n = 0
      this.loud = this.low = this.high = 0
    }
    if (this.n === 0) {
      this.t0 = Math.floor(p.t / this.period) * this.period
      this.boundary = this.t0 + this.period
    }
    this.loud += 10 ** (p.loud / 10)
    this.low += 10 ** (p.low / 10)
    this.high += 10 ** (p.high / 10)
    this.n++
  }
  reset(): void {
    this.n = 0
    this.loud = this.low = this.high = 0
  }
}

/** Tunable thresholds for `detectEvents` (dB). */
export const EVENT_RULES = {
  /** seconds compared before / after a candidate */
  before: 3,
  after: 1.0,
  /** drop: bass returns by ≥ this and loudness rises */
  dropLow: 6,
  dropLoud: 1.5,
  /** drop must land near the loudest the song has been (dB below the window's peak) */
  dropNearPeak: 7,
  /** fall (breakdown): loudness falls by ≥ this, or bass falls by ≥ fallLow */
  fallLoud: 5,
  fallLow: 9,
  /** lift: loudness rises by ≥ this without a bass return */
  liftLoud: 4,
  /** stop: true silence after loud audio */
  stopDb: -55,
  stopHold: 0.4,
  /** silence shorter than this followed by sound is a pre-drop gap, not a stop */
  gapMax: 1.6,
  /** minimum spacing between moments (s) */
  spacing: 4,
}

/**
 * Finds structural moments in a contour (sorted by time, evenly spaced). Each candidate time
 * compares the `after` seconds that follow with the `before` seconds that precede it; the
 * strongest candidate in each neighbourhood wins (non-max suppression), placed on the sharpest
 * rise/fall so the visual hit lands on the audible change.
 */
export function detectEvents(pts: ContourPoint[], from = -Infinity, to = Infinity): SongEvent[] {
  const n = pts.length
  if (n < 8) return []
  const R = EVENT_RULES
  const step = Math.max(1e-3, (pts[n - 1].t - pts[0].t) / (n - 1))
  const nb = Math.max(2, Math.round(R.before / step))
  const na = Math.max(2, Math.round(R.after / step))
  const nStop = Math.max(2, Math.round(R.stopHold / step))
  // prefix sums for O(1) window means
  const sL = new Float64Array(n + 1)
  const sB = new Float64Array(n + 1)
  let peak = -Infinity
  for (let i = 0; i < n; i++) {
    sL[i + 1] = sL[i] + pts[i].loud
    sB[i + 1] = sB[i] + pts[i].low
    if (pts[i].loud > peak) peak = pts[i].loud
  }
  const mean = (s: Float64Array, a: number, b: number) => (s[b] - s[a]) / Math.max(1, b - a)
  const cands: { i: number; kind: MomentKind; score: number }[] = []
  for (let i = nb; i <= n - na; i++) {
    const t = pts[i].t
    if (t < from || t > to) continue
    const lb = mean(sL, i - nb, i)
    const la = mean(sL, i, i + na)
    const bb = mean(sB, i - nb, i)
    const ba = mean(sB, i, i + na)
    const dL = la - lb
    const dB = ba - bb
    // stop: loud before, true silence right after (held)
    if (lb > R.stopDb + 20 && i + nStop <= n) {
      let silent = true
      for (let j = i; j < i + nStop; j++) if (pts[j].loud > R.stopDb) { silent = false; break }
      // a short gap that the music bursts back out of is the inhale before a drop, not a stop
      let returns = false
      for (let j = i + nStop, e = Math.min(n, i + Math.round(R.gapMax / step)); j < e; j++) if (pts[j].loud > lb - 6) { returns = true; break }
      if (silent && !returns && pts[i - 1].loud > R.stopDb) {
        cands.push({ i, kind: 'stop', score: 2 + clamp01((lb - R.stopDb) / 40) })
        continue
      }
    }
    if (dB >= R.dropLow && dL >= R.dropLoud && la >= peak - R.dropNearPeak) {
      cands.push({ i, kind: 'drop', score: 1 + clamp01((dB - R.dropLow) / 12 + (dL - R.dropLoud) / 10) })
    } else if (dL <= -R.fallLoud || (dB <= -R.fallLow && dL < 0)) {
      cands.push({ i, kind: 'fall', score: 0.5 + clamp01((-dL - R.fallLoud) / 12 + (-dB - R.fallLow) / 20) * 0.5 })
    } else if (dL >= R.liftLoud) {
      cands.push({ i, kind: 'lift', score: 0.4 + clamp01((dL - R.liftLoud) / 10) * 0.4 })
    }
  }
  // non-max suppression across `spacing` seconds; refine each winner to the sharpest edge
  cands.sort((a, b) => b.score - a.score)
  const taken: SongEvent[] = []
  const spacing = R.spacing
  for (const c of cands) {
    const t = pts[c.i].t
    if (taken.some((e) => Math.abs(e.at - t) < spacing)) continue
    let best = c.i
    let bestD = -Infinity
    const lo = Math.max(1, c.i - na)
    const hi = Math.min(n - 1, c.i + na)
    for (let j = lo; j <= hi; j++) {
      const d = pts[j].loud - pts[j - 1].loud + (c.kind === 'drop' ? pts[j].low - pts[j - 1].low : 0)
      const v = c.kind === 'fall' || c.kind === 'stop' ? -d : d
      if (v > bestD) { bestD = v; best = j }
    }
    const at = c.kind === 'stop' ? pts[c.i].t : pts[best].t - step / 2
    const strength = c.kind === 'drop' ? clamp01(0.55 + (c.score - 1) * 0.45) : c.kind === 'stop' ? 1 : clamp01(c.score)
    const ev: SongEvent = { at, kind: c.kind, strength }
    if (c.kind === 'drop') {
      // measure the breath before the drop: how long the audio fell well below what follows
      const after = mean(sL, best, Math.min(n, best + na))
      let j = best - 1
      const stopAt = Math.max(0, best - Math.round(R.gapMax / step))
      while (j >= stopAt && pts[j].loud < after - 18) j--
      ev.gap = (best - 1 - j) * step
    }
    taken.push(ev)
  }
  return taken.sort((a, b) => a.at - b.at)
}

/** First event strictly after `t` (events sorted). */
export function nextEvent(events: SongEvent[], t: number): SongEvent | null {
  for (const e of events) if (e.at > t) return e
  return null
}

/** Something that can see audio that has not been heard yet. */
export interface LookaheadSource {
  /** Next moment after what is audible now, with seconds until it lands; null = nothing in view. */
  peek(): { event: SongEvent; eta: number } | null
  /** Seconds of future audio in view */
  horizon(): number
}

/**
 * Live predictor + fusion with an optional look-ahead source. Call `push` once per analysis frame
 * after FeatureProcessor has updated `live`.
 */
export class Anticipator {
  readonly state = createAnticipation()
  private hist: { e: number; c: number; low: number; snaps: number }[] = [] // 10 Hz, 16 s
  private acc = 0
  private lastSnaps = 0
  private snapWin: number[] = []
  private clock = 0
  private buildStartBeat = -1
  private eFast = 0
  private eSlow = 0
  /** set by the source when a look-ahead drop lands so the processor fires the drop on time */
  onPredictedDrop: (() => void) | null = null
  private firedAt = -Infinity
  private lastEta = Infinity
  private lastKind: AnticipationState['kind'] = 'none'
  private lastSource: 'lookahead' | 'live' = 'live'
  /** Seconds since a look-ahead drop or lift landed */
  sinceMoment = 1e9

  reset(): void {
    this.hist = []
    this.snapWin = []
    this.acc = 0
    this.buildStartBeat = -1
    this.eFast = this.eSlow = 0
    Object.assign(this.state, createAnticipation())
  }

  push(live: LiveState, dt: number, look: LookaheadSource | null): AnticipationState {
    const A = this.state
    this.clock += dt
    const arrested = live.silenceGate > 0.5
    // ---- history (10 Hz) ----
    if (live.snapCount !== this.lastSnaps) {
      this.snapWin.push(this.clock)
      this.lastSnaps = live.snapCount
    }
    while (this.snapWin.length && this.clock - this.snapWin[0] > 8) this.snapWin.shift()
    this.eFast += (live.energy - this.eFast) * k(dt, 0.25)
    this.eSlow += (live.energy - this.eSlow) * k(dt, 3)
    this.acc += dt
    if (this.acc >= 0.1) {
      this.acc = 0
      this.hist.push({ e: live.energy, c: live.centroid, low: (live.sub + live.bass) / 2, snaps: this.snapWin.length })
      if (this.hist.length > 160) this.hist.shift()
    }
    const h = this.hist
    const ago = (sec: number) => h[Math.max(0, h.length - 1 - Math.round(sec * 10))]
    const now = h[h.length - 1]

    // ---- live build signatures ----
    let riserT = 0
    let rollT = 0
    let bassOutT = 0
    if (now && h.length > 40 && !arrested) {
      const c4 = ago(4)
      const c8 = ago(8)
      // filter sweep / riser: brightness climbing steadily over 4–8 s
      riserT = clamp01((now.c - c4.c) * 6 + (now.c - c8.c) * 3)
      // snare roll: hit rate in the last 2 s vs the 8 s average
      const recent = this.snapWin.filter((t) => this.clock - t < 2).length / 2
      const avg = this.snapWin.length / 8
      rollT = clamp01((recent - Math.max(1, avg) * 1.25) / 4)
      // bass pulled out under sustained energy (the classic pre-drop strip-down)
      bassOutT = clamp01((c8.low - now.low) * 2.5) * clamp01((now.e - 0.25) * 3)
    }
    A.riser += (riserT - A.riser) * k(dt, riserT > A.riser ? 0.6 : 1.2)
    A.roll += (rollT - A.roll) * k(dt, rollT > A.roll ? 0.3 : 1)
    A.bassOut += (bassOutT - A.bassOut) * k(dt, 0.8)
    let buildT = clamp01(0.4 * live.tension + 0.3 * A.riser + 0.25 * A.roll + 0.25 * A.bassOut + (live.energyState === 2 ? 0.25 : 0))
    if (live.energyState === 3 || arrested) buildT = 0
    A.build += (buildT - A.build) * k(dt, buildT > A.build ? 0.8 : 0.5)

    // pre-drop gap: energy collapses fast while the build is hot (not true silence)
    const gapT = A.build > 0.35 && this.eFast < this.eSlow - 0.18 && !arrested ? clamp01((this.eSlow - this.eFast - 0.18) * 4 + 0.4) : 0
    A.gap += (gapT - A.gap) * k(dt, gapT > A.gap ? 0.05 : 0.4)

    // phrase grid: a build started on some beat; drops land on 4/8-bar boundaries after it
    const beatNow = live.beatCount + live.beatPhase
    if (A.build > 0.3 && this.buildStartBeat < 0) this.buildStartBeat = Math.floor(live.beatCount / 4) * 4
    if (A.build < 0.12) this.buildStartBeat = -1
    let liveEta = Infinity
    if (this.buildStartBeat >= 0 && live.bpm > 40) {
      const spb = 60 / live.bpm
      const into = beatNow - this.buildStartBeat
      // builds are usually 8 bars; once past that, the next 4-bar line
      const target = into < 30 ? 32 : Math.ceil((into + 1) / 16) * 16
      liveEta = (target - into) * spb
      if (A.gap > 0.5) liveEta = Math.min(liveEta, spb * (1 - live.beatPhase) + (live.beatPhase > 0.5 ? spb : 0))
    }

    // ---- fuse with look-ahead ----
    const seen = look?.peek() ?? null
    A.horizon = look?.horizon() ?? 0
    if (seen) {
      A.kind = seen.event.kind
      A.eta = Math.max(0, seen.eta)
      A.strength = seen.event.strength
      A.gapLead = seen.event.gap ?? 0
      A.confidence = 1
      A.source = 'lookahead'
    } else if (A.build > 0.25 && Number.isFinite(liveEta) && liveEta > A.horizon - EVENT_RULES.after) {
      // (a guess is only allowed beyond what look-ahead can already see to be clear)
      A.kind = 'drop'
      A.eta = liveEta
      A.strength = clamp01(0.4 + A.build * 0.6)
      A.gapLead = 0
      A.confidence = clamp01(A.build * (A.gap > 0.5 ? 1 : 0.7))
      A.source = 'live'
    } else {
      A.kind = 'none'
      A.eta = Infinity
      A.strength = 0
      A.gapLead = 0
      A.confidence = 0
      A.source = A.horizon > 0 ? 'lookahead' : live.active ? 'live' : 'none'
    }
    this.sinceMoment += dt
    if (this.lastSource === 'lookahead' && (this.lastKind === 'drop' || this.lastKind === 'lift') && this.lastEta < 0.15 && (A.kind !== this.lastKind || A.eta > this.lastEta + 1)) this.sinceMoment = 0
    // a look-ahead drop arriving now: let the processor fire the drop on the exact frame
    if (this.lastSource === 'lookahead' && this.lastKind === 'drop' && this.lastEta < 0.15 && (A.kind !== 'drop' || A.eta > this.lastEta + 1)) {
      if (this.clock - this.firedAt > 2) {
        this.firedAt = this.clock
        this.onPredictedDrop?.()
      }
    }
    this.lastEta = A.eta
    this.lastKind = A.kind
    this.lastSource = seen ? 'lookahead' : 'live'
    return A
  }
}
