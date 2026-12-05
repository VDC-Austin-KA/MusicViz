/**
 * Choreography: turns "what the music is about to do" (bus.anticip) and "what it just did"
 * (drops, breakdowns, tempo changes in bus.live) into one continuous, hand-animated-feeling arc.
 *
 *   approach ── the space draws inward, a twist winds up like a spring, colour drains toward a
 *               single tone, the world holds back its psychedelia, motion accelerates with the riser
 *   inhale   ── the last beat before the hit: time slows, the frame tightens, light dims a touch
 *   break    ── the wound twist slingshots loose, the space blooms past its rest size, colour
 *               jumps to a new harmonic (per-song interval), motion bursts
 *   afterglow── everything eases home over 8–16 s on soft springs
 *   settle   ── fast→slow: speed glides down, trails thicken, forms round off (pre-empted when
 *               the breakdown is seen ahead)
 *   lift     ── slow→fast: gentle acceleration and opening
 *   tempo    ── a tempo change glides over ~a bar instead of jumping
 *
 * Every output passes through critically/under-damped springs or one-pole easing, so nothing
 * ever cuts. Each song gets its own signature (coil direction, colour interval, depth) from a hash
 * of the track id, and later drops in a song hit harder than the first.
 *
 * Pure: no DOM / GPU. Engine calls `update` once per rendered frame and applies the result.
 */
import type { LiveState } from './bus'
import type { AnticipationState } from '../audio/dsp/anticipation'

export interface ChoreoState {
  /** 0..1 approach pressure toward the next big moment */
  pull: number
  /** 0..1 held breath in the last beat before it */
  inhale: number
  /** space scale multiplier (<1 drawn in, >1 bloomed out) */
  contract: number
  /** wound twist, radians (springs loose on the break) */
  coil: number
  /** speed multiplier for every music clock */
  timeWarp: number
  /** 0..1 colour drained toward one tone */
  drain: number
  /** harmonic colour jump, radians */
  hueJump: number
  /** 0..1 after a break, decays over ~12 s */
  afterglow: number
  /** 0..1 fast→slow deceleration */
  settle: number
  /** 0..1 slow→fast acceleration */
  lift: number
  /** eased tempo (bpm) — tempo changes glide */
  tempo: number
  /** multiplier on World B (psychedelic) blend: held back while tension builds */
  worldHold: number
  /** short label for the debug meter */
  label: string
}

export function createChoreo(): ChoreoState {
  return { pull: 0, inhale: 0, contract: 1, coil: 0, timeWarp: 1, drain: 0, hueJump: 0, afterglow: 0, settle: 0, lift: 0, tempo: 120, worldHold: 1, label: '' }
}

/** Per-song signature: what this song's "designed" transitions look like. */
export interface SongSignature {
  coilDir: 1 | -1
  /** colour interval of the reality break (radians on the hue wheel) */
  interval: number
  /** how far the space draws in before a drop */
  depth: number
}

const INTERVALS = [Math.PI, (2 * Math.PI) / 3, -(2 * Math.PI) / 3, Math.PI * 0.75, -Math.PI * 0.6]

export function songSignature(id: string | null): SongSignature {
  let h = 2166136261
  for (const ch of id ?? 'live') h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  h >>>= 0
  return { coilDir: h & 1 ? 1 : -1, interval: INTERVALS[(h >>> 1) % INTERVALS.length], depth: 0.16 + ((h >>> 4) % 100) / 1000 }
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const ease = (dt: number, tau: number) => (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau))
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/** Second-order spring toward a target (semi-implicit Euler, sub-stepped for stability). */
class Spring {
  v = 0
  constructor(public x: number, public w: number, public z: number) {}
  step(target: number, dt: number): number {
    const n = Math.max(1, Math.ceil(dt / 0.008))
    const h = dt / n
    for (let i = 0; i < n; i++) {
      this.v += (-this.w * this.w * (this.x - target) - 2 * this.z * this.w * this.v) * h
      this.x += this.v * h
    }
    return this.x
  }
}

export class Choreographer {
  readonly state = createChoreo()
  private sig = songSignature(null)
  private songId: string | null | undefined = undefined
  private lastDrops = -1
  private lastSection = -1
  private lastEnergyState = -1
  private dropsThisSong = 0
  private contractS = new Spring(1, 3, 0.85)
  private coilS = new Spring(0, 1.4, 1)
  private hueS = new Spring(0, 4, 0.9)
  private hueTarget = 0
  private winding = true
  private releaseT = 0
  private burst = 0
  private fallPulse = 0
  private liftPulse = 0
  private tempoS = 120
  private shiftKick = 0

  update(L: LiveState, A: AnticipationState, dt: number, trackId: string | null = null): ChoreoState {
    const C = this.state
    if (trackId !== this.songId) {
      this.songId = trackId
      this.sig = songSignature(trackId)
      this.dropsThisSong = 0
    }
    const frozen = L.active && L.silenceGate > 0.5
    if (frozen) return C // suspended with the image
    const first = this.lastDrops < 0
    const dropped = !first && L.dropCount !== this.lastDrops
    const newSection = !first && L.section !== this.lastSection
    const stateChanged = !first && L.energyState !== this.lastEnergyState
    const prevState = this.lastEnergyState
    this.lastDrops = L.dropCount
    this.lastSection = L.section
    this.lastEnergyState = L.energyState
    const spb = 60 / clamp(L.bpm || 120, 60, 200)

    // ---------- approach: how close is the next big moment? ----------
    let pullT = 0
    let inhaleT = 0
    let preSettle = 0
    if (A.kind === 'drop' && Number.isFinite(A.eta)) {
      // horizon: ~8 bars, 6..14 s. Pressure accelerates as the moment approaches (ease-in).
      const H = clamp(32 * spb, 6, 14)
      const prox = clamp(1 - A.eta / H, 0, 1)
      pullT = Math.pow(prox, 1.6) * (0.55 + 0.45 * A.strength) * (0.35 + 0.65 * A.confidence)
      // the held breath: the last beat (look-ahead) or the audible pre-drop gap (live)
      // (measured to the start of the pre-drop gap, if any — the gap itself freezes the image)
      inhaleT = A.confidence > 0.9 ? smoothstep(spb * 1.25, spb * 0.15, A.eta - A.gapLead) : 0
    } else if (A.kind === 'fall' && Number.isFinite(A.eta)) {
      preSettle = smoothstep(6, 0, A.eta) * 0.5 * A.strength
    } else if (A.kind === 'stop' && Number.isFinite(A.eta)) {
      // a sudden stop ahead: lean in slightly, so the freeze feels caught mid-motion
      inhaleT = smoothstep(spb, 0, A.eta) * 0.35
    }
    // with the future in view, the live build guess is only a minor voice
    pullT = Math.max(pullT, A.build * (A.source === 'lookahead' && A.horizon > 1 ? 0.3 : 0.7))
    inhaleT = Math.max(inhaleT, A.gap * 0.8)
    if (L.energyState === 3) pullT = inhaleT = 0
    // rise slowly (tension accumulates), dissolve gently if the drop never comes
    C.pull += (pullT - C.pull) * ease(dt, pullT > C.pull ? 0.9 : 1.6)
    C.inhale += (inhaleT - C.inhale) * ease(dt, inhaleT > C.inhale ? 0.12 : 0.08)

    // ---------- the break ----------
    if (dropped) {
      this.dropsThisSong++
      const esc = 1 + 0.12 * Math.min(4, this.dropsThisSong - 1)
      this.winding = false
      this.releaseT = 0
      // slingshot: the wound coil springs loose with overshoot, the space is flung outward
      this.coilS.w = 6
      this.coilS.z = 0.32
      this.contractS.v += 2.6 * esc
      this.hueTarget += this.sig.interval
      // hue is cyclic: keep the target near 0 so easing home never sweeps the whole wheel
      if (Math.abs(this.hueTarget) > Math.PI) {
        const wrap = Math.sign(this.hueTarget) * 2 * Math.PI
        this.hueTarget -= wrap
        this.hueS.x -= wrap
      }
      this.burst = Math.min(1.4, 1 * esc)
      C.afterglow = 1
      C.pull = 0
      C.inhale = 0
    }
    this.releaseT += dt
    if (!this.winding && this.releaseT > 2.5) {
      this.winding = true
      this.coilS.w = 1.4
      this.coilS.z = 1
    }
    C.afterglow *= 1 - ease(dt, 12)
    this.burst *= 1 - ease(dt, 1.4)

    // ---------- coil: winds while pulled, unwinds on release or when tension dissolves ----------
    const wind = this.winding ? this.sig.coilDir * (1.6 * C.pull * C.pull + 0.25 * C.inhale) * Math.PI : 0
    C.coil = clamp(this.coilS.step(wind, dt), -6, 6)

    // ---------- fast ↔ slow ----------
    if (stateChanged && L.energyState === 0 && prevState >= 1) this.fallPulse = 1
    if (A.kind === 'fall' && A.confidence > 0.9 && A.eta < 0.1) this.fallPulse = Math.max(this.fallPulse, 0.8)
    if (stateChanged && L.energyState >= 1 && prevState === 0) this.liftPulse = 1
    if (A.kind === 'lift' && A.confidence > 0.9 && A.eta < 0.1) this.liftPulse = Math.max(this.liftPulse, 0.8)
    if (newSection && L.energyState === 1) this.liftPulse = Math.max(this.liftPulse, 0.4)
    this.fallPulse *= 1 - ease(dt, 9)
    this.liftPulse *= 1 - ease(dt, 6)
    const settleT = clamp(Math.max(preSettle, this.fallPulse, L.calm * 0.55), 0, 1) * (1 - C.afterglow * 0.8)
    C.settle += (settleT - C.settle) * ease(dt, settleT > C.settle ? 1.8 : 2.5)
    C.lift += (this.liftPulse - C.lift) * ease(dt, 0.8)

    // ---------- tempo glides (a gear change, not a jump) ----------
    const bpm = clamp(L.bpm || 120, 50, 220)
    if (Math.abs(bpm - this.tempoS) / this.tempoS > 0.12) this.shiftKick = Math.sign(bpm - this.tempoS)
    this.tempoS += (bpm - this.tempoS) * ease(dt, clamp(4 * spb, 1.2, 3))
    C.tempo = this.tempoS
    this.shiftKick *= 1 - ease(dt, 1.5)

    // ---------- space ----------
    const contractT = 1 - this.sig.depth * C.pull - 0.08 * C.inhale + 0.22 * C.afterglow - 0.06 * C.settle + 0.05 * C.lift
    C.contract = clamp(this.contractS.step(contractT, dt), 0.6, 1.6)

    // ---------- time ----------
    const warpT =
      (1 + 0.55 * C.pull) * (1 - 0.7 * C.inhale) * (1 + 1.1 * this.burst) * (1 - 0.5 * C.settle) * (1 + 0.35 * C.lift) * (1 + 0.25 * Math.abs(this.shiftKick))
    C.timeWarp += (warpT - C.timeWarp) * ease(dt, warpT < C.timeWarp && C.inhale > 0.3 ? 0.08 : 0.3)

    // ---------- colour ----------
    const drainT = clamp(0.55 * C.pull + 0.3 * C.inhale + 0.25 * C.settle, 0, 0.85)
    C.drain += (drainT - C.drain) * ease(dt, drainT > C.drain ? 1.2 : 0.25)
    // the jump eases home over the afterglow ("reality break, then eases back")
    this.hueTarget *= 1 - ease(dt, 16)
    C.hueJump = this.hueS.step(this.hueTarget, dt)
    C.worldHold += (clamp(1 - 0.6 * C.pull - 0.3 * C.settle, 0.2, 1) - C.worldHold) * ease(dt, 0.2)

    C.label = this.describe(A, C)
    return C
  }

  private describe(A: AnticipationState, C: ChoreoState): string {
    if (C.afterglow > 0.6) return 'break'
    if (A.kind !== 'none' && Number.isFinite(A.eta) && A.eta < 20) {
      return `${A.kind} in ${A.eta.toFixed(1)}s${A.source === 'lookahead' ? '' : ' (guess)'}`
    }
    if (C.pull > 0.25) return 'building'
    if (C.settle > 0.4) return 'settling'
    if (C.lift > 0.4) return 'lifting'
    return ''
  }
}
