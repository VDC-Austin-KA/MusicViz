/**
 * Modulation matrix: turns music data and the song's emotional arc into GEOMETRY modifiers —
 * displacement amplitude, symmetry/object count, curve shape, motion speed, melodic twist,
 * spatial spread, transient shatter, harmonic hue, beat shockwaves and camera punch.
 *
 * Every modifier has one documented mapping (see docs/REACTIVITY.md) and a user depth
 * (0 = off, 1 = designed, 2 = exaggerated) stored in `tuners.mods`. Pure: no DOM / GPU.
 * The engine calls `Modulator.update` once per rendered frame and copies the result into
 * shader uniforms.
 */
import type { LiveState } from './bus'

export const MOD_KEYS = ['amp', 'count', 'curve', 'speed', 'twist', 'spread', 'jitter', 'hue', 'shock', 'punch'] as const
export type ModKey = (typeof MOD_KEYS)[number]

export interface ModInfo {
  label: string
  /** What it changes on screen */
  shapes: string
  /** Which musical data drives it */
  drivers: string
}

export const MOD_INFO: Record<ModKey, ModInfo> = {
  amp: { label: 'Displacement amplitude', shapes: 'how far surfaces, waves and fluids are pushed', drivers: 'kick impulse + bass level + section energy' },
  count: { label: 'Symmetry & object count', shapes: 'mirror folds, petals, points, particle emission', drivers: 'section energy + build tension, snaps on bars, maxes on drops' },
  curve: { label: 'Curve shape', shapes: 'bends space: round & soft ↔ sharp & spiky', drivers: 'melody pitch height + brightness (centroid)' },
  speed: { label: 'Motion speed', shapes: 'how fast every flow, orbit and tunnel moves', drivers: 'tempo × energy, accelerated by tension, slowed by calm, frozen by silence' },
  twist: { label: 'Melodic twist', shapes: 'spiral swirl of the whole field', drivers: 'melodic contour: rising notes twist one way, falling the other' },
  spread: { label: 'Spatial spread', shapes: 'scale/range of forms: intimate ↔ vast', drivers: 'section energy over ~20 s + sub breathing, blooms open after drops' },
  jitter: { label: 'Transient shatter', shapes: 'block-shard displacement on hits', drivers: 'snares / hi-hats (high-band transients)' },
  hue: { label: 'Harmonic hue', shapes: 'colour follows the key centre', drivers: 'strongest pitch class on the circle of fifths' },
  shock: { label: 'Beat shockwaves', shapes: 'expanding lens rings that bend the image', drivers: 'each kick; giant rings on drops and after silence' },
  punch: { label: 'Camera punch', shapes: 'zoom kicks and shake', drivers: 'kick impulses + snare shake, zoom-out blast on drops' },
}

export type ModDepths = Record<ModKey, number>
export const DEFAULT_MOD_DEPTHS: ModDepths = {
  amp: 1, count: 0.8, curve: 1, speed: 1, twist: 1, spread: 1, jitter: 0.8, hue: 0.7, shock: 1, punch: 1,
}
export const MOD_DEPTH_RANGE = { min: 0, max: 2, step: 0.01 }

/** Fold counts the symmetry modifier steps through (1 = no mirroring). */
export const FOLD_STEPS = [1, 2, 3, 4, 6, 8] as const
export const MAX_SHOCKS = 4

export interface Shock {
  /** ring radius in screen heights (grows with age) */
  radius: number
  /** strength 0..~3 (decays) */
  strength: number
}

export interface ModState {
  /** Displacement multiplier (1 = nominal) */
  amp: number
  /** Continuous object-count multiplier 0.5..2 */
  countMul: number
  /** Quantized mirror-fold count from FOLD_STEPS (changes on bars, instantly on drops) */
  folds: number
  /** Radial curve exponent (1 = straight; <1 rounder/inflated, >1 sharper/pinched) */
  curveExp: number
  /** Speed multiplier for all music clocks (0 while frozen) */
  speed: number
  /** Swirl in radians per unit radius */
  twist: number
  /** Space scale (>1 = forms spread larger) */
  spread: number
  /** Shard displacement 0..1 */
  jitter: number
  /** Hue offset (radians) from the harmonic centre */
  hueShift: number
  shocks: Shock[]
  /** Camera zoom multiplier (>1 = punched in) */
  punchZoom: number
  shakeX: number
  shakeY: number
  /** 1 on the frame a drop lands, decays over ~1.5 s */
  explode: number
  /** 1 = image held exactly (silence) */
  freeze: number
  /** Normalized 0..1 live level of each modifier for the UI indicators */
  level: Record<ModKey, number>
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const k = (dt: number, tau: number) => (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau))
const blend = (depth: number, raw: number, neutral: number) => neutral + depth * (raw - neutral)

export function createModState(): ModState {
  return {
    amp: 1, countMul: 1, folds: 1, curveExp: 1, speed: 1, twist: 0, spread: 1, jitter: 0, hueShift: 0,
    shocks: [], punchZoom: 1, shakeX: 0, shakeY: 0, explode: 0, freeze: 0,
    level: { amp: 0, count: 0, curve: 0.5, speed: 0, twist: 0.5, spread: 0.5, jitter: 0, hue: 0, shock: 0, punch: 0 },
  }
}

export class Modulator {
  readonly state = createModState()
  private lastKicks = -1
  private lastSnaps = -1
  private lastDrops = -1
  private lastSection = -1
  private lastBar = -1
  private wasFrozen = false
  private ampS = 1
  private countLvl = 0.2
  private curveS = 0
  private speedS = 1
  private twistAngle = 0
  private twistDir = 1
  private spreadS = 1
  private hueS = 0
  private zoomVel = 0
  private zoomPos = 0
  private shake = 0
  private rand: () => number

  constructor(rand: () => number = Math.random) {
    this.rand = rand
  }

  update(L: LiveState, depth: ModDepths, dt: number): ModState {
    const S = this.state
    const d = (key: ModKey) => clamp(depth[key] ?? 1, 0, 2)
    const first = this.lastKicks < 0
    const newKick = !first && L.kickCount !== this.lastKicks
    const newSnap = !first && L.snapCount !== this.lastSnaps
    const dropped = !first && L.dropCount !== this.lastDrops
    const newSection = !first && L.section !== this.lastSection
    const newBar = L.bar !== this.lastBar
    this.lastKicks = L.kickCount
    this.lastSnaps = L.snapCount
    this.lastDrops = L.dropCount
    this.lastSection = L.section
    this.lastBar = L.bar

    // ---- freeze (silence) & burst on return ----
    const frozen = L.active && L.silenceGate > 0.5
    S.freeze = frozen ? 1 : 0
    const returned = this.wasFrozen && !frozen
    this.wasFrozen = frozen
    if (frozen) {
      // hold every modifier exactly where it is: the image is suspended
      S.speed = 0
      S.jitter = 0
      for (const s of S.shocks) s.strength *= 1
      return S
    }

    // ---- drop explosion ----
    if (dropped) S.explode = 1
    else S.explode *= 1 - k(dt, 1.5)

    // ---- amp: kick impulse + bass + section energy (+ release afterglow) ----
    const ampRaw = 0.35 + 0.75 * L.bass + 0.25 * L.sub + 0.55 * L.arcEnergy + 0.35 * L.release + 0.9 * S.explode
    this.ampS += (ampRaw - this.ampS) * k(dt, ampRaw > this.ampS ? 0.04 : 0.35)
    S.amp = Math.max(0, blend(d('amp'), this.ampS + 0.8 * Math.min(1, L.kick), 1))
    S.level.amp = clamp((S.amp - 0.3) / 2, 0, 1)

    // ---- count: section energy + tension; snaps on bars, maxes on drops ----
    const lvlRaw = clamp(0.05 + 0.6 * L.arcEnergy + 0.4 * L.tension + 0.5 * L.release - 0.3 * L.calm, 0, 1)
    this.countLvl += (lvlRaw - this.countLvl) * k(dt, 2)
    const lvl = clamp(this.countLvl * d('count'), 0, 1)
    S.countMul = 0.6 + 1.2 * lvl + 0.4 * S.explode
    if (dropped && d('count') > 0) S.folds = FOLD_STEPS[FOLD_STEPS.length - 1]
    else if (newBar || newSection) {
      const target = FOLD_STEPS[Math.round(lvl * (FOLD_STEPS.length - 1))]
      // move at most one step per bar so symmetry evolves with the phrase, except on sections
      const cur = FOLD_STEPS.indexOf(S.folds as (typeof FOLD_STEPS)[number])
      const ti = FOLD_STEPS.indexOf(target)
      S.folds = newSection ? target : FOLD_STEPS[cur + Math.sign(ti - cur)] ?? target
    }
    if (d('count') === 0) S.folds = 1
    S.level.count = lvl

    // ---- curve: melody height + brightness → round ↔ sharp ----
    const conf = clamp(L.pitchConf * 2, 0, 1)
    const curveRaw = clamp((L.pitch - 0.45) * 2.2 * conf + (L.centroid - 0.42) * 1.6, -1, 1)
    this.curveS += (curveRaw - this.curveS) * k(dt, 0.35)
    S.curveExp = Math.pow(2, this.curveS * 0.55 * d('curve'))
    S.level.curve = (this.curveS + 1) / 2

    // ---- speed: tempo × energy, tension accelerates, calm slows ----
    const tempo = Math.sqrt(clamp(L.bpm, 60, 200) / 120)
    const speedRaw = (0.3 + 1.2 * L.energy) * tempo * (1 + 0.7 * L.tension) * (1 - 0.45 * L.calm) * (1 + 1.5 * S.explode)
    this.speedS += (speedRaw - this.speedS) * k(dt, 0.4)
    S.speed = Math.max(0.05, blend(d('speed'), this.speedS, 1))
    S.level.speed = clamp(this.speedS / 2.2, 0, 1)

    // ---- twist: melodic contour integrates into a swirl that springs home ----
    if (newSection) this.twistDir = -this.twistDir
    const twistVel = L.pitchSlope * 2.2 + (L.mid - 0.3) * 0.35 * this.twistDir
    this.twistAngle += twistVel * dt
    this.twistAngle -= this.twistAngle * k(dt, 3.5)
    this.twistAngle = clamp(this.twistAngle, -2.5, 2.5)
    S.twist = this.twistAngle * d('twist')
    S.level.twist = clamp(0.5 + this.twistAngle / 3, 0, 1)

    // ---- spread: section energy (wide) vs calm (intimate) + sub breathing ----
    const spreadRaw = 1 + 0.4 * (L.arcEnergy - 0.4) + 0.12 * L.sub + 0.35 * L.release - 0.15 * L.calm
    this.spreadS += (spreadRaw - this.spreadS) * k(dt, 0.8)
    S.spread = Math.max(0.4, blend(d('spread'), this.spreadS, 1))
    S.level.spread = clamp((this.spreadS - 0.7) / 0.9, 0, 1)

    // ---- jitter: high-band transients shatter, decays fast ----
    const jitRaw = Math.min(1, L.snap) * (0.6 + 0.4 * L.high) + 0.25 * L.flux * L.high
    S.jitter = Math.max(S.jitter * (1 - k(dt, 0.08)), jitRaw * d('jitter'))
    S.level.jitter = clamp(S.jitter, 0, 1)

    // ---- hue: chroma peak on the circle of fifths (shortest-path easing) ----
    const fifths = ((L.chromaPeak * 7) % 12) / 12
    const target = fifths * Math.PI * 2
    let diff = target - this.hueS
    diff = Math.atan2(Math.sin(diff), Math.cos(diff))
    this.hueS += diff * k(dt, 1.2) * (L.pitchConf > 0.15 || L.energy > 0.2 ? 1 : 0)
    S.hueShift = Math.sin(this.hueS) * 0.6 * d('hue')
    S.level.hue = fifths

    // ---- shockwaves ----
    const shockD = d('shock')
    if (shockD > 0) {
      if (dropped) this.spawnShock(2.6 * shockD)
      else if (returned) this.spawnShock(1.8 * shockD)
      else if (newKick && L.kick > 0.3) this.spawnShock(Math.min(1.4, L.kick) * (0.45 + 0.6 * L.arcEnergy + 0.4 * L.tension) * shockD)
    }
    for (const s of S.shocks) {
      s.radius += dt * (0.9 + 0.6 * s.strength)
      s.strength *= 1 - k(dt, 0.45)
    }
    S.shocks = S.shocks.filter((s) => s.strength > 0.02 && s.radius < 2.5)
    S.level.shock = clamp(S.shocks.reduce((a, s) => Math.max(a, s.strength), 0) / 1.5, 0, 1)

    // ---- punch: damped spring zoom + shake ----
    const punchD = d('punch')
    if (newKick && L.kick > 0.3) this.zoomVel += Math.min(1.4, L.kick) * 1.6 * punchD * (0.7 + 0.5 * L.arcEnergy)
    if (dropped) this.zoomVel -= 2.4 * punchD // blast outward
    if (newSnap) this.shake = Math.max(this.shake, Math.min(1, L.snap) * 0.5 * punchD)
    if (dropped) this.shake = Math.max(this.shake, punchD)
    // spring: ω≈14 rad/s, ζ≈0.45 → snappy overshoot
    const w = 14
    const acc = -w * w * this.zoomPos - 2 * 0.45 * w * this.zoomVel
    this.zoomVel += acc * Math.min(dt, 0.033)
    this.zoomPos += this.zoomVel * Math.min(dt, 0.033)
    this.zoomPos = clamp(this.zoomPos, -0.35, 0.35)
    S.punchZoom = 1 + this.zoomPos
    this.shake *= 1 - k(dt, 0.12)
    S.shakeX = (this.rand() - 0.5) * this.shake * 0.06
    S.shakeY = (this.rand() - 0.5) * this.shake * 0.06
    S.level.punch = clamp(Math.abs(this.zoomPos) * 6 + this.shake, 0, 1)
    return S
  }

  private spawnShock(strength: number): void {
    const S = this.state
    if (strength < 0.05) return
    S.shocks.push({ radius: 0.02, strength })
    if (S.shocks.length > MAX_SHOCKS) {
      // drop the weakest
      let wi = 0
      for (let i = 1; i < S.shocks.length; i++) if (S.shocks[i].strength < S.shocks[wi].strength) wi = i
      S.shocks.splice(wi, 1)
    }
  }
}

/** Validate a depth record from storage / imported presets. */
export function sanitizeModDepths(input: unknown, base: ModDepths = DEFAULT_MOD_DEPTHS): ModDepths {
  const out = { ...base }
  if (!input || typeof input !== 'object') return out
  const src = input as Record<string, unknown>
  for (const key of MOD_KEYS) {
    const v = src[key]
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = clamp(v, MOD_DEPTH_RANGE.min, MOD_DEPTH_RANGE.max)
  }
  return out
}
