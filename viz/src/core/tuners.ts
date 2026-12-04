/**
 * Tuner definitions: the single source of truth for every user-adjustable parameter.
 * Values live in `bus.tuners` (read by the render/DSP loops) and are mirrored by the Zustand
 * UI store for persistence and slider rendering.
 */

import { DEFAULT_MOD_DEPTHS, sanitizeModDepths, type ModDepths } from './modulation'

export type BandName = 'sub' | 'bass' | 'mid' | 'high'
export const BANDS: readonly BandName[] = ['sub', 'bass', 'mid', 'high'] as const

export interface BandTuner {
  /** Linear gain 0..4 */
  gain: number
  /** Noise gate threshold on the normalized level 0..1 */
  gate: number
  /** Attack time in ms */
  attack: number
  /** Release time in ms */
  release: number
}

export interface Tuners {
  bands: Record<BandName, BandTuner>
  /** Pitch → trajectory bend strength 0..2 */
  pitchBend: number
  /** Spectral-centroid hue shift speed 0..2 */
  hueSpeed: number
  /** Palette saturation 0..2 */
  saturation: number
  /** Palette contrast 0.5..2 */
  contrast: number
  /** Curl turbulence amplitude 0..2 */
  curl: number
  /** Spatial warp intensity 0..2 */
  warp: number
  /** Kaleidoscope fold count 1..12 */
  folds: number
  /** Particle spawn rate 0..2 */
  spawnRate: number
  /** Particle lifespan seconds 0.3..6 */
  lifespan: number
  /** Bloom intensity 0..3 */
  bloom: number
  /** Feedback persistence 0..0.98 */
  persistence: number
  /** Response feel 0 (razor transient lock) .. 1 (heavy liquid inertia) */
  response: number
  /** Master reactivity 0..2 */
  intensity: number
  /** Film grain 0..1 */
  grain: number
  /** Index into PALETTES; -2 = scene default (auto), -1 = album-art palette */
  palette: number
  /** Geometry modifier depths (see core/modulation.ts) */
  mods: ModDepths
}

export const DEFAULT_TUNERS: Tuners = {
  bands: {
    sub: { gain: 1.2, gate: 0.06, attack: 30, release: 340 },
    bass: { gain: 1.1, gate: 0.08, attack: 20, release: 260 },
    mid: { gain: 1.0, gate: 0.05, attack: 35, release: 300 },
    high: { gain: 1.25, gate: 0.07, attack: 8, release: 200 },
  },
  pitchBend: 1,
  hueSpeed: 0.6,
  saturation: 1.1,
  contrast: 1.05,
  curl: 1,
  warp: 1,
  folds: 1,
  spawnRate: 1,
  lifespan: 2.5,
  bloom: 1.1,
  persistence: 0.8,
  response: 0.35,
  intensity: 1,
  grain: 0.22,
  palette: -2,
  mods: { ...DEFAULT_MOD_DEPTHS },
}

export interface RangeSpec {
  min: number
  max: number
  step: number
  label: string
  unit?: string
}

/** Scalar (non-band) tuner ranges used by sliders, rule actions and validation. */
export const TUNER_RANGES: Record<Exclude<keyof Tuners, 'bands' | 'palette' | 'mods'>, RangeSpec> = {
  pitchBend: { min: 0, max: 2, step: 0.01, label: 'Pitch → trajectory bend' },
  hueSpeed: { min: 0, max: 2, step: 0.01, label: 'Centroid hue shift speed' },
  saturation: { min: 0, max: 2, step: 0.01, label: 'Palette saturation' },
  contrast: { min: 0.5, max: 2, step: 0.01, label: 'Palette contrast' },
  curl: { min: 0, max: 2, step: 0.01, label: 'Curl turbulence' },
  warp: { min: 0, max: 2, step: 0.01, label: 'Spatial warp' },
  folds: { min: 1, max: 12, step: 1, label: 'Kaleidoscope folds' },
  spawnRate: { min: 0, max: 2, step: 0.01, label: 'Particle spawn rate' },
  lifespan: { min: 0.3, max: 6, step: 0.1, label: 'Particle lifespan', unit: 's' },
  bloom: { min: 0, max: 3, step: 0.01, label: 'Bloom' },
  persistence: { min: 0, max: 0.98, step: 0.01, label: 'Feedback persistence' },
  response: { min: 0, max: 1, step: 0.01, label: 'Response feel (sharp → liquid)' },
  intensity: { min: 0, max: 2, step: 0.01, label: 'Master reactivity' },
  grain: { min: 0, max: 1, step: 0.01, label: 'Film grain' },
}

export const BAND_RANGES: Record<keyof BandTuner, RangeSpec> = {
  gain: { min: 0, max: 4, step: 0.01, label: 'Gain', unit: 'x' },
  gate: { min: 0, max: 0.6, step: 0.005, label: 'Gate' },
  attack: { min: 0, max: 500, step: 1, label: 'Attack', unit: 'ms' },
  release: { min: 0, max: 2000, step: 5, label: 'Release', unit: 'ms' },
}

export type ScalarTunerKey = keyof typeof TUNER_RANGES

export function clampTuner(key: ScalarTunerKey, v: number): number {
  const r = TUNER_RANGES[key]
  const c = Math.min(r.max, Math.max(r.min, v))
  return key === 'folds' ? Math.round(c) : c
}

export function cloneTuners(t: Tuners): Tuners {
  return {
    ...t,
    bands: {
      sub: { ...t.bands.sub },
      bass: { ...t.bands.bass },
      mid: { ...t.bands.mid },
      high: { ...t.bands.high },
    },
    mods: { ...t.mods },
  }
}

/** Deep-merge a partial (e.g. from an imported JSON file) onto defaults, validating ranges. */
export function sanitizeTuners(input: unknown, base: Tuners = DEFAULT_TUNERS): Tuners {
  const out = cloneTuners(base)
  if (!input || typeof input !== 'object') return out
  const src = input as Record<string, unknown>
  for (const key of Object.keys(TUNER_RANGES) as ScalarTunerKey[]) {
    const v = src[key]
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = clampTuner(key, v)
  }
  if (typeof src.palette === 'number' && Number.isInteger(src.palette)) out.palette = src.palette
  out.mods = sanitizeModDepths(src.mods, out.mods)
  const bands = src.bands as Record<string, unknown> | undefined
  if (bands && typeof bands === 'object') {
    for (const b of BANDS) {
      const bt = bands[b] as Record<string, unknown> | undefined
      if (!bt || typeof bt !== 'object') continue
      for (const k of Object.keys(BAND_RANGES) as (keyof BandTuner)[]) {
        const v = bt[k]
        const r = BAND_RANGES[k]
        if (typeof v === 'number' && Number.isFinite(v)) out.bands[b][k] = Math.min(r.max, Math.max(r.min, v))
      }
    }
  }
  return out
}
