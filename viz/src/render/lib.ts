/**
 * Shared TSL building blocks for scenes: palette lookup, rotation, noise, kaleidoscope folds,
 * and the fullscreen-quad helper.
 */
import { AdditiveBlending, Mesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu'
import {
  Fn, abs, atan, cos, float, fract, length, mix, mx_fractal_noise_float, mx_noise_float, positionGeometry,
  screenUV, sin, smoothstep, uniform, vec2, vec3, vec4, mod, floor, clamp, PI, TWO_PI,
} from 'three/tsl'
import { U } from './uniforms'

// TSL node graphs are dynamically typed; this alias keeps scene code readable under strict TS.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type N = any

/** 4-stop gradient of the active palette, blended toward a hue-cycled cosine palette (World B). */
export const pal = Fn(([tIn]: [N]) => {
  const t = fract(tIn)
  const a = mix(U.palA, U.palB, smoothstep(0, 0.38, t))
  const b = mix(a, U.palC, smoothstep(0.34, 0.7, t))
  const stops = mix(b, U.palD, smoothstep(0.68, 1, t))
  const ph = tIn.add(U.hueRot.mul(0.159))
  const cosine = vec3(0.5).add(vec3(0.5).mul(cos(vec3(ph, ph.add(0.33), ph.add(0.67)).mul(TWO_PI))))
  return mix(stops, cosine.mul(cosine), U.spectral)
})

/** Pure cosine rainbow (always spectral) used by World B scenes. */
export const rainbow = Fn(([tIn]: [N]) => {
  const ph = tIn.add(U.hueRot.mul(0.159))
  const c = vec3(0.5).add(vec3(0.5).mul(cos(vec3(ph, ph.add(0.33), ph.add(0.67)).mul(TWO_PI))))
  return c.mul(c)
})

export const rot2 = Fn(([p, a]: [N, N]) => {
  const c = cos(a)
  const s = sin(a)
  return vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)))
})

export const fbm = (p: N, oct = 4) => mx_fractal_noise_float(p, oct, 2.0, 0.5)
export const noise = (p: N) => mx_noise_float(p)

/** Polar kaleidoscope fold into n mirrored segments. */
export const kaleido = Fn(([p, n]: [N, N]) => {
  const r = length(p)
  const seg = TWO_PI.div(n)
  const a0 = atan(p.y, p.x).add(PI)
  const a = abs(mod(a0, seg).sub(seg.mul(0.5)))
  return vec2(cos(a), sin(a)).mul(r)
})

/** Hash 2D → 1D */
export const hash21 = Fn(([p]: [N]) => fract(sin(p.x.mul(127.1).add(p.y.mul(311.7))).mul(43758.5453)))

/** Centered, aspect-correct coordinates: y ∈ [-1, 1] (unmodulated). */
export const centeredRaw = () => screenUV.sub(0.5).mul(vec2(U.aspect, 1)).mul(2)

/**
 * Geometry modulation of the scene domain (core/modulation.ts): every fullscreen scene draws its
 * shapes in this bent space, so the music reshapes the forms themselves —
 * spread (scale/range), melodic twist (spiral swirl ∝ radius), curve exponent (round ↔ spiky)
 * and transient shatter (block shards on snares).
 */
export const modulateDomain = Fn(([pIn]: [N]) => {
  const p0 = pIn.div(U.mSpread)
  const r = length(p0).max(1e-4)
  const tw = U.mTwist.mul(r.mul(0.9).add(0.15))
  const c = cos(tw)
  const s = sin(tw)
  const p1 = vec2(p0.x.mul(c).sub(p0.y.mul(s)), p0.x.mul(s).add(p0.y.mul(c)))
  // radial curve: r' = r^e (normalised at r = 1 so the frame keeps its size)
  const p2 = p1.mul(r.pow(U.mCurve.sub(1)))
  // shards: blocky offset field re-rolled on each hit
  const cell = floor(p2.mul(vec2(7, 5))).add(floor(U.time.mul(18)))
  const shard = vec2(hash21(cell), hash21(cell.add(17.3))).sub(0.5)
  return p2.add(shard.mul(U.mJitter).mul(0.12))
})

/** Centered, aspect-correct, music-modulated coordinates: y ∈ [-1, 1] at rest. */
export const centered = () => modulateDomain(centeredRaw())

export { floor, clamp }

/**
 * Fullscreen additive quad whose colour is `colorFn(p, uv)` × fade. Draws in screen space,
 * independent of the camera.
 */
export function fullscreen(colorFn: (p: N, uv: N) => N, renderOrder = 0) {
  const fade = uniform(0)
  const mat = new MeshBasicNodeMaterial({ depthTest: false, depthWrite: false, transparent: true, blending: AdditiveBlending })
  mat.vertexNode = vec4(positionGeometry.xy, 0, 1)
  const col = Fn(() => colorFn(centered(), screenUV))()
  mat.colorNode = vec4(col.mul(fade).max(0), 1)
  const mesh = new Mesh(new PlaneGeometry(2, 2), mat)
  mesh.frustumCulled = false
  mesh.renderOrder = renderOrder
  return { mesh, fade, material: mat }
}

/** Soft glow falloff */
export const glowFall = (d: N, w: N) => float(w).div(d.abs().add(w))
