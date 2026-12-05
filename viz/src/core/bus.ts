/**
 * The zero-React-overhead data bus. A plain mutable singleton read directly inside
 * `renderer.setAnimationLoop` and written by the DSP pipeline. Never put this in React state.
 */
import { DEFAULT_TUNERS, cloneTuners, type ScalarTunerKey, type Tuners } from './tuners'
import { PALETTES, type RGB } from './palettes'
import { createModState } from './modulation'
import { createAnticipation } from '../audio/dsp/anticipation'
import { createChoreo } from './choreography'

export const SONG_STATES = ['Ambient', 'Groove', 'Build-Up', 'Drop'] as const
export type SongState = 0 | 1 | 2 | 3

export interface LiveState {
  /** Enveloped, gated, normalized band levels 0..~1.5 */
  sub: number
  bass: number
  mid: number
  high: number
  /** Bass transient impulse 0..1 (decays) */
  kick: number
  /** High-band transient impulse 0..1 */
  snap: number
  /** Spectral flux, normalized 0..1 */
  flux: number
  /** Overall energy 0..1 */
  energy: number
  /** Dominant pitch normalized over C2..C7 (0..1) */
  pitch: number
  /** Melodic contour slope -1..1 (rising > 0) */
  pitchSlope: number
  /** Pitch confidence 0..1 */
  pitchConf: number
  /** Spectral centroid normalized 0..1 (log) */
  centroid: number
  /** 12-bin chroma (normalized) */
  chroma: Float32Array
  /** 64 log-spaced spectrum bins 0..1 */
  spectrum: Float32Array
  /** Strongest pitch class 0..11 */
  chromaPeak: number
  bpm: number
  /** Beat phase 0..1 */
  beatPhase: number
  beatCount: number
  bar: number
  energyState: SongState
  /** 1 = instant visual arrest (sudden silence) */
  silenceGate: number
  /** Bass-driven brightness/bloom envelope, trailing audio by ~50–250 ms (STYLE.md §6) */
  glow: number
  /** World A (0, ethereal) ↔ World B (1, psychedelic) blend; drops push toward 1 */
  world: number
  /** 0 = fast/fluid, 1 = thick, slow, hypnotic */
  viscosity: number
  /** Music-driven simulation clock (seconds) */
  simTime: number
  /** Accumulated hue rotation (radians) */
  hueRot: number
  /** Raw RMS in dBFS (for meters) */
  rmsDb: number
  /** True while an audio source feeds the analyzer */
  active: boolean
  // ---- events & song arc (10–60 s) ----
  /** Total kicks / snaps detected (monotonic; scenes detect new ones by comparing) */
  kickCount: number
  snapCount: number
  /** Number of drops so far (monotonic) */
  dropCount: number
  /** Section-level energy, ~20 s memory, 0..1 */
  arcEnergy: number
  /** Build-up pressure 0..1: energy rising over 4–16 s, kick density climbing */
  tension: number
  /** Post-climax release 0..1: jumps to 1 on a drop, decays over ~10 s */
  release: number
  /** Calm 0..1: low, steady energy sustained over many seconds */
  calm: number
  /** Section index, increments on a structural change (new verse/chorus/break/drop) */
  section: number
  /** Seconds since the current section started */
  sectionAge: number
}

export interface PlaybackClock {
  source: 'none' | 'spotify' | 'file' | 'tab' | 'hub'
  trackId: string | null
  positionMs: number
  durationMs: number
  paused: boolean
  /** performance.now() at which positionMs was sampled */
  stamp: number
}

export interface Override {
  value: number
  until: number
}

export const bus = {
  live: {
    sub: 0, bass: 0, mid: 0, high: 0, kick: 0, snap: 0, flux: 0, energy: 0,
    pitch: 0.5, pitchSlope: 0, pitchConf: 0, centroid: 0.4,
    chroma: new Float32Array(12), spectrum: new Float32Array(64), chromaPeak: 0,
    bpm: 120, beatPhase: 0, beatCount: 0, bar: 0, energyState: 0 as SongState,
    silenceGate: 0, glow: 0, world: 0, viscosity: 0.6, simTime: 0, hueRot: 0, rmsDb: -120, active: false,
    kickCount: 0, snapCount: 0, dropCount: 0, arcEnergy: 0, tension: 0, release: 0, calm: 1, section: 0, sectionAge: 0,
  } as LiveState,
  tuners: cloneTuners(DEFAULT_TUNERS) as Tuners,
  /** Temporary rule-chain overrides keyed by scalar tuner (expire at `until`, performance.now()) */
  overrides: new Map<ScalarTunerKey, Override>(),
  scene: {
    /** Index the engine should show */
    target: 0,
    /** Bumped every time a scene request is made (lets engine detect repeated requests) */
    serial: 0,
  },
  palette: {
    stops: PALETTES[0].stops.map((s) => [...s]) as [RGB, RGB, RGB, RGB],
    album: null as [RGB, RGB, RGB, RGB] | null,
    /** 1 when the hue-cycled cosine (World B) palette is active */
    spectral: 0,
    /** Name of the palette currently shown (for HUD) */
    name: PALETTES[0].name,
  },
  playback: {
    source: 'none', trackId: null, positionMs: 0, durationMs: 0, paused: true, stamp: 0,
  } as PlaybackClock,
  stats: { fps: 0, pixelRatio: 1, backend: 'pending' as string },
  /** Extra visual delay (ms) for Bluetooth / car audio, on top of the measured output latency */
  audioSync: { offsetMs: 0 },
  /** Geometry modifiers computed each frame from music data + song arc (core/modulation.ts) */
  mod: createModState(),
  /** What the music is about to do (audio/dsp/anticipation.ts) — drops, breakdowns, stops ahead */
  anticip: createAnticipation(),
  /** The choreographed approach / break / afterglow arc built from `anticip` (core/choreography.ts) */
  choreo: createChoreo(),
  /** Where the analysis comes from right now (debug meter) */
  analysis: { path: 'none' as 'none' | 'local' | 'hub', lagMs: 0, framesPerSec: 0 },
}

/** Effective scalar tuner value including any live override. */
export function tuner(key: ScalarTunerKey, now = performance.now()): number {
  const o = bus.overrides.get(key)
  if (o) {
    if (now < o.until) return o.value
    bus.overrides.delete(key)
  }
  return bus.tuners[key] as number
}

export function requestScene(index: number): void {
  bus.scene.target = index
  bus.scene.serial++
}

/** Interpolated playback position in ms for the active source. */
export function playbackPositionMs(now = performance.now()): number {
  const p = bus.playback
  if (p.paused) return p.positionMs
  return Math.min(p.durationMs || Infinity, p.positionMs + (now - p.stamp))
}
