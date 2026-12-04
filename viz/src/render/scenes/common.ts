/** Helpers shared by scenes: CPU-side music clocks and the fullscreen scene factory. */
import { uniform } from 'three/tsl'
import { bus } from '../../core/bus'
import { fullscreen, type N } from '../lib'
import type { SceneInstance } from './types'

/**
 * A music-driven accumulator: advances by `rate(live)` per second, frozen by silence arrest.
 * Exposed as a uniform so shaders get smooth, continuous motion (never jumps).
 */
export function musicClock(rate: (L: typeof bus.live) => number) {
  const u = uniform(0)
  return {
    u,
    step(dt: number) {
      const L = bus.live
      // the speed modifier (tempo × energy × arc) scales every scene's own motion
      u.value += dt * rate(L) * (0.4 + 0.6 * bus.mod.speed) * (1 - L.silenceGate)
    },
  }
}

/** Eased uniform that chases a target with time constant `tau` seconds. */
export function eased(initial: number, tau: number) {
  const u = uniform(initial)
  let target = initial
  return {
    u,
    set(v: number) { target = v },
    get target() { return target },
    step(dt: number) { u.value += (target - u.value) * (1 - Math.exp(-dt / tau)) },
  }
}

/** Beat-locked clock: beats elapsed × rate, continuous across tempo changes. */
export function beatClock(rate: (L: typeof bus.live) => number) {
  return musicClock((L) => (L.bpm / 60) * rate(L))
}

/** Detects rising edges of kick / bar changes for one-shot scene events. */
export class Edges {
  private lastKick = 0
  private lastBar = -1
  private lastState = -1
  kick(threshold = 0.75): boolean {
    const k = bus.live.kick
    const hit = k > threshold && this.lastKick <= threshold
    this.lastKick = k
    return hit
  }
  bar(): boolean {
    const b = bus.live.bar
    const hit = b !== this.lastBar && this.lastBar !== -1
    this.lastBar = b
    return hit
  }
  state(): number | null {
    const s = bus.live.energyState
    const changed = s !== this.lastState
    this.lastState = s
    return changed ? s : null
  }
}

/** Build a fullscreen scene from a colour function plus per-frame CPU update. */
export function fsScene(colorFn: (p: N, uv: N) => N, update?: (dt: number) => void, extra?: Partial<SceneInstance>): SceneInstance {
  const { mesh, fade, material } = fullscreen(colorFn)
  return {
    root: mesh,
    fade,
    update,
    dispose() {
      mesh.geometry.dispose()
      material.dispose()
    },
    ...extra,
  }
}
