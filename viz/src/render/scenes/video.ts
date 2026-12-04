/**
 * Scenes 1–7: one per uploaded reference video (see docs/VIDEO_ANALYSIS.md). Each keeps an
 * autonomous base clock and exposes levers driven by the live music signals.
 */
import {
  AdditiveBlending, HalfFloatType, LinearFilter, Mesh, MeshBasicNodeMaterial, PlaneGeometry, QuadMesh, RenderTarget, Vector2,
} from 'three/webgpu'
import {
  Fn, abs, atan, clamp, cos, exp, float, floor, fract, length, max, min, mix, mod, positionGeometry, pow, screenUV,
  sin, smoothstep, step, texture, uniform, uv, vec2, vec3, vec4, PI, TWO_PI,
} from 'three/tsl'
import { bus } from '../../core/bus'
import { U } from '../uniforms'
import { fbm, hash21, kaleido, noise, pal, rainbow, rot2, type N } from '../lib'
import { Edges, beatClock, eased, fsScene, musicClock } from './common'
import type { SceneDef, SceneInstance } from './types'

const grain = (uvN: N, amt: N) => hash21(uvN.mul(vec2(1931.7, 1213.3)).add(fract(U.time.mul(13.1)))).sub(0.5).mul(amt)

// ---------------------------------------------------------------------------------------------
// 1 · Thermal Void (V1) — ping-pong RGBA16F heat field, voids torn open by sub-bass
// ---------------------------------------------------------------------------------------------
function thermalVoid(): SceneInstance {
  const W = 960
  const H = 540
  const opts = { type: HalfFloatType, depthBuffer: false, magFilter: LinearFilter, minFilter: LinearFilter }
  const rts = [new RenderTarget(W, H, opts), new RenderTarget(W, H, opts)]
  let idx = 0
  const prev = texture(rts[1].texture)
  const flow = musicClock((L) => 0.25 + 0.9 * L.energy)
  const splat = uniform(0)
  const splatPos = uniform(new Vector2(0, 0))
  const voidR = eased(0, 0.25)
  const edges = new Edges()

  const simMat = new MeshBasicNodeMaterial()
  simMat.colorNode = Fn(() => {
    const st = uv()
    const p = st.sub(0.5).mul(vec2(W / H, 1)).mul(2)
    const t = flow.u
    // curl of an fbm stream function (finite differences)
    const e = float(0.01)
    const sp = (q: N) => fbm(vec3(q.mul(1.6), t.mul(0.15)), 3)
    const dx = sp(p.add(vec2(e, 0))).sub(sp(p.sub(vec2(e, 0))))
    const dy = sp(p.add(vec2(0, e))).sub(sp(p.sub(vec2(0, e))))
    const curlV = vec2(dy, dx.negate()).div(e.mul(2))
    const swirl = rot2(p, float(0.5)).mul(0.04) // slow CW curl measured in V1
    const bias = vec2(U.pitchSlope.mul(U.pitchBend), U.pitch.sub(0.5)).mul(0.25)
    const vel = curlV.mul(float(0.05).add(U.mid.mul(0.22).mul(U.curl))).add(swirl.mul(0.3)).add(bias.mul(0.15))
    const back = st.sub(vel.mul(U.dt).mul(vec2(H / W, 1)).mul(0.6))
    const old = prev.sample(back).r
    // autonomous thermal base field keeps the V1 look when quiet
    const base = fbm(vec3(p.mul(1.2), t.mul(0.08)), 4).mul(0.5).add(0.5)
    let heat = mix(old, base, float(0.012).add(U.silence.oneMinus().mul(0.008)))
    // kick → hot dye splat at an orbiting hotspot
    const d = length(p.sub(splatPos))
    heat = heat.add(exp(d.mul(d).negate().div(0.04)).mul(splat).mul(0.9))
    // highs → small white hotspots sparkle
    const hs = step(0.985, hash21(floor(p.mul(30)).add(floor(t.mul(6))))).mul(U.high).mul(0.6)
    heat = heat.add(hs)
    // sub → a black void tears open from the centre and swallows the heat (V1's voids)
    const vd = length(p.add(vec2(fbm(vec3(p.mul(2), t.mul(0.3)), 2).mul(0.35), fbm(vec3(p.mul(2).add(7), t.mul(0.3)), 2).mul(0.35))))
    const voidMask = smoothstep(voidR.u, voidR.u.sub(0.12), vd)
    heat = heat.mul(voidMask.oneMinus())
    return vec4(clamp(heat.mul(0.9985), 0, 4), voidMask, 0, 1)
  })()
  const quad = new QuadMesh(simMat)

  const dispTex = { node: null as N }
  const { mesh, fade, material } = (() => {
    const fadeU = uniform(0)
    const mat = new MeshBasicNodeMaterial({ depthTest: false, depthWrite: false, transparent: true, blending: AdditiveBlending })
    mat.vertexNode = vec4(positionGeometry.xy, 0, 1)
    const tex = texture(rts[0].texture)
    dispTex.node = tex
    mat.colorNode = Fn(() => {
      const s = tex.sample(screenUV)
      const heat = s.r
      const thermal = pal(heat.mul(0.95).add(0.02))
      const hot = smoothstep(0.85, 1.4, heat).mul(float(1).add(U.high))
      const col = thermal.mul(float(0.55).add(heat.mul(0.9))).mul(s.g.oneMinus()).add(vec3(1, 0.95, 0.85).mul(hot).mul(1.5))
      const g = grain(screenUV, float(0.1).add(U.high.mul(0.12)))
      return vec4(col.add(g).max(0).mul(fadeU), 1)
    })()
    const m = new Mesh(new PlaneGeometry(2, 2), mat)
    m.frustumCulled = false
    return { mesh: m, fade: fadeU, material: mat }
  })()

  let orbit = 0
  return {
    root: mesh,
    fade,
    update(dt) {
      flow.step(dt)
      voidR.step(dt)
      const L = bus.live
      voidR.set(L.silenceGate > 0.5 ? 0.9 : Math.min(1.1, L.sub * 0.75 + L.bass * 0.15))
      orbit += dt * (0.3 + L.energy)
      if (edges.kick(0.6)) {
        const a = orbit + Math.random() * 2
        splatPos.value.x = Math.cos(a) * (0.5 + Math.random() * 0.6)
        splatPos.value.y = Math.sin(a) * 0.55
        splat.value = Math.min(1.4, L.kick)
      }
      splat.value *= Math.exp(-dt / 0.08)
    },
    compute(renderer) {
      const write = rts[idx]
      prev.value = rts[1 - idx].texture
      renderer.setRenderTarget(write)
      quad.render(renderer)
      renderer.setRenderTarget(null)
      dispTex.node.value = write.texture
      idx = 1 - idx
    },
    dispose() {
      rts.forEach((r) => r.dispose())
      simMat.dispose()
      material.dispose()
      mesh.geometry.dispose()
    },
  }
}

// ---------------------------------------------------------------------------------------------
// 2 · Neon Star (V2) — nested chevron 8-point star, one band per beat
// ---------------------------------------------------------------------------------------------
function neonStar(): SceneInstance {
  const scroll = beatClock((L) => 0.5 + 0.5 * L.energyState + 0.3 * L.energy)
  const points = eased(8, 0.6)
  const palStep = eased(0, 0.15)
  const twist = musicClock((L) => (L.mid - 0.3) * 0.6 + L.pitchSlope * 0.4)
  const edges = new Edges()
  const starField = (p: N, n: N) => {
    const r = length(p)
    const a = atan(p.y, p.x).add(twist.u.mul(0.15))
    const spike = abs(cos(a.mul(n).mul(0.5)))
    // star level-set: low along the spikes, high between them
    return r.mul(mix(float(1), spike.mul(0.85).add(0.15), 0.72).pow(-1).mul(0.35).add(0.65))
  }
  return fsScene(
    (p) => {
      const q = abs(p) // mirror symmetry (measured LR/TB ≈ 0.96)
      const f1 = starField(q, floor(points.u))
      const f2 = starField(q, floor(points.u).add(4))
      const f = mix(f1, f2, fract(points.u))
      const bands = f.mul(6).sub(scroll.u)
      const idx = floor(bands)
      const fr = fract(bands)
      // coloured chevron stripe with black separators (V2: 27% near-black)
      const stripe = smoothstep(0.06, 0.12, fr).mul(smoothstep(0.66, 0.58, fr))
      const c = rainbow(idx.mul(0.137).add(palStep.u.mul(0.25)).add(U.time.mul(0.02)))
      const dark = step(0.62, fract(idx.mul(0.37)))
      const edgeGlow = smoothstep(0.1, 0.0, abs(fr.sub(0.36)).sub(0.24)).mul(U.high.mul(0.5))
      const col = c.mul(stripe).mul(dark.oneMinus()).mul(0.55).add(c.mul(edgeGlow).mul(0.4))
      const core = exp(length(p).mul(-10)).mul(float(0.6).add(U.glow.mul(0.8)))
      return col.mul(float(0.7).add(U.glow.mul(0.4))).add(rainbow(scroll.u.mul(0.1)).mul(core))
    },
    (dt) => {
      scroll.step(dt)
      points.step(dt)
      palStep.step(dt)
      twist.step(dt)
      const L = bus.live
      if (edges.kick(0.7)) palStep.set(palStep.target + 1)
      // count modifier: arc energy/tension adds star points on bar lines; drops jump to max
      if (edges.bar() || bus.mod.explode > 0.95) points.set(Math.round((L.energyState >= 3 ? 12 : L.energyState >= 2 ? 10 : 8) * bus.mod.countMul / 4) * 4)
    },
  )
}

// ---------------------------------------------------------------------------------------------
// 3 · Checker Tunnel (V3) — log-polar rainbow checker rings + spokes, infinite outward zoom
// ---------------------------------------------------------------------------------------------
function checkerTunnel(): SceneInstance {
  const zoom = musicClock((L) => 0.12 + 0.9 * L.bass + 0.5 * L.energy)
  const mode = eased(0, 0.3)
  const edges = new Edges()
  const freq = eased(6, 0.5)
  const field = (p: N, shift: N) => {
    const r = length(p).add(1e-3)
    const a = atan(p.y, p.x)
    const twist = sin(U.simTime.mul(0.8)).mul(float(0.3).add(U.mid.mul(0.9)))
    const lr = r.log().mul(-1).add(zoom.u).add(shift)
    const spokes = float(6).mul(2) // 6-fold (measured 0.86)
    const spikeMod = sin(a.mul(spokes)).mul(0.25).mul(mode.u.oneMinus())
    const ringsCoord = lr.add(spikeMod).mul(freq.u)
    const chk = sin(ringsCoord.mul(PI)).mul(sin(a.add(twist.mul(lr.mul(0.3))).mul(spokes)))
    const cell = floor(ringsCoord)
    const c = rainbow(cell.mul(0.21).add(a.div(TWO_PI).mul(mode.u)))
    const on = smoothstep(-0.05, 0.05, chk)
    return c.mul(on).mul(smoothstep(0.0, 0.25, r))
  }
  return fsScene(
    (p) => {
      const split = float(0.015).add(U.snap.mul(0.05)).add(U.kick.mul(0.03))
      const r = field(p, split).x
      const g = field(p, float(0)).y
      const b = field(p, split.negate()).z
      const strobe = float(1).add(sin(U.beatPhase.mul(TWO_PI)).mul(U.energy).mul(0.18)) // ≤ 1 cycle/beat
      return vec3(r, g, b).mul(float(0.65).add(U.glow.mul(0.8))).mul(strobe)
    },
    (dt) => {
      zoom.step(dt)
      mode.step(dt)
      freq.step(dt)
      const L = bus.live
      if (edges.kick(0.8)) mode.set(mode.target > 0.5 ? 0 : 1)
      freq.set(4 + L.high * 6)
    },
  )
}

// ---------------------------------------------------------------------------------------------
// 4 · Hex Lattice (V4) — iridescent hex cells undulating on a vortex, ripple rings on kicks
// ---------------------------------------------------------------------------------------------
function hexLattice(): SceneInstance {
  const ripple = uniform(10)
  const twist = eased(0.2, 0.8)
  const edges = new Edges()
  const hexDist = (p: N) => {
    const q: N = abs(p)
    return max(q.x.mul(0.866).add(q.y.mul(0.5)), q.y)
  }
  return fsScene(
    (p) => {
      const r = length(p)
      // vortex: mids twist the lattice toward the centre
      const vp = rot2(p, twist.u.div(r.add(0.35)).add(U.simTime.mul(0.05)))
      const persp = vp.mul(float(1).add(r.mul(0.6))) // surface curving away (V4 bowl)
      const sc = float(9)
      const g = persp.mul(sc)
      const s = vec2(1, 1.732)
      const h = s.mul(0.5)
      const a = mod(g, s).sub(h)
      const b = mod(g.sub(h), s).sub(h)
      const useA = step(length(a), length(b))
      const local = mix(b, a, useA)
      const id = g.sub(local)
      const cellR = length(id).div(sc)
      // undulation (4.95 s base period), bass → wave height, kick → ripple ring
      const wave = sin(id.x.mul(0.35).add(U.simTime.mul(1.27))).mul(sin(id.y.mul(0.31).sub(U.simTime.mul(0.9))))
      const rip = exp(abs(cellR.sub(ripple)).mul(-14)).mul(1.2)
      const height = wave.mul(float(0.25).add(U.bass.mul(0.9))).add(rip)
      const edge = hexDist(local)
      const bevel = smoothstep(0.5, 0.38, edge)
      const facet = local.x.mul(0.8).add(local.y.mul(0.6)).add(height).mul(2)
      const irid = rainbow(facet.mul(0.5).add(U.centroid).add(hash21(id).mul(0.2)))
      const metal = pal(float(0.2).add(height.mul(0.25)).add(hash21(id).mul(0.3)))
      const glint = step(0.965, hash21(id.add(floor(U.simTime.mul(3))))).mul(U.high).mul(3)
      const spec = pow(max(facet.sin(), 0), float(6))
      const col = mix(metal, irid, float(0.35).add(height.mul(0.3)).clamp(0, 1)).mul(bevel).mul(float(0.5).add(spec.mul(0.9)))
      const lit = col.add(vec3(1).mul(glint).mul(bevel)).mul(float(0.7).add(height.mul(0.6)).max(0.05))
      return lit.mul(smoothstep(0.05, 0.4, r)).mul(float(1.5).add(U.glow.mul(0.8)))
    },
    (dt) => {
      twist.step(dt)
      const L = bus.live
      twist.set(0.15 + L.mid * 1.2)
      ripple.value += dt * (0.6 + L.energy)
      if (edges.kick(0.7)) ripple.value = 0
    },
  )
}

// ---------------------------------------------------------------------------------------------
// 5 · Reality Break (V5) — rain-noir street; music floods a psychedelic layer through a crack
// ---------------------------------------------------------------------------------------------
function realityBreak(): SceneInstance {
  const dolly = musicClock((L) => 0.25 + 0.6 * L.energy)
  const brk = eased(0, 0.5)
  const burst = uniform(0)
  const edges = new Edges()
  return fsScene(
    (p) => {
      const t = dolly.u
      const roll = rot2(p, sin(U.simTime.mul(0.1)).mul(0.03).sub(U.simTime.mul(0.004))) // slow CCW roll
      const horizon = float(-0.05)
      const y = roll.y.sub(horizon)
      // sky: low teal clouds
      const cloud = fbm(vec3(roll.x.mul(1.5).add(t.mul(0.05)), roll.y.mul(3), t.mul(0.05)), 5)
      const sky = mix(vec3(0.004, 0.02, 0.03), vec3(0.03, 0.16, 0.2), cloud.mul(0.5).add(0.5)).mul(smoothstep(-0.02, 0.4, y))
      // street lights along the horizon (sodium + brake red)
      const lx = roll.x.mul(7)
      const lid = floor(lx)
      const ld = length(vec2(fract(lx).sub(0.5), y.mul(7).sub(hash21(vec2(lid, 3)).mul(0.6))))
      const lightCol = mix(vec3(1.0, 0.55, 0.15), vec3(1.0, 0.1, 0.15), step(0.7, hash21(vec2(lid, 1))))
      const lights = lightCol.mul(exp(ld.mul(-9))).mul(step(0.35, hash21(vec2(lid, 2)))).mul(1.4)
      // wet road: perspective, forward dolly, mirrored reflections stretched by bass
      const z = float(0.35).div(abs(y).add(0.02))
      const road = fbm(vec3(roll.x.mul(z).mul(2), z.add(t.mul(3)), 1), 3).mul(0.5).add(0.5)
      const stretch = float(5).add(U.bass.mul(14))
      const rlx = roll.x.mul(7)
      const rd = length(vec2(fract(rlx).sub(0.5), y.mul(7).div(stretch)))
      const refl = lightCol.mul(exp(rd.mul(-7))).mul(step(0.35, hash21(vec2(floor(rlx), 2)))).mul(0.9)
      const ground = vec3(0.01, 0.04, 0.05).mul(road).add(refl.mul(road.add(0.3))).mul(step(y, 0))
      const rain = step(0.996, hash21(floor(vec2(roll.x.mul(160), roll.y.mul(18).add(U.time.mul(14)))))).mul(float(0.3).add(U.high.mul(1.5)))
      const noir = sky.add(lights.mul(step(-0.01, y).mul(0.6).add(0.4))).add(ground).add(vec3(0.6, 0.8, 0.9).mul(rain))
      // psychedelic layer
      const pr = length(p)
      const pa = atan(p.y, p.x)
      const swirl = rainbow(pr.mul(1.5).sub(t.mul(0.8)).add(sin(pa.mul(5).add(t)).mul(0.2)))
      const streaks = pow(abs(sin(pa.mul(18).add(fbm(vec3(p.mul(2), t), 2).mul(3)))), float(18)).mul(1.4)
      const orbP = p.mul(3).add(vec2(0, t.mul(0.6)))
      const oid = floor(orbP)
      const ol = fract(orbP).sub(0.5)
      const od = length(ol)
      const orb = smoothstep(0.32, 0.28, od).mul(smoothstep(0.18, 0.3, od)).mul(step(0.55, hash21(oid)))
      const orbCol = rainbow(hash21(oid).add(od.mul(2)).add(t.mul(0.2))).mul(orb).mul(float(1.2).add(burst.mul(2)))
      const petals = smoothstep(0.6, 0.0, length(p.sub(vec2(-0.6, -0.4))).mul(float(2).add(cos(atan(p.y.add(0.4), p.x.add(0.6)).mul(7)).mul(0.6))))
      const psych = swirl.mul(0.55).add(swirl.mul(streaks)).add(orbCol).add(vec3(1, 0.25, 0.55).mul(petals))
      // crack: the break floods in along a displaced noise front
      const front = fbm(vec3(p.mul(2.2), t.mul(0.4)), 3).mul(0.5).add(0.5)
      const mask = smoothstep(brk.u.sub(0.12), brk.u.add(0.02), front.oneMinus())
      const crackGlow = exp(abs(front.oneMinus().sub(brk.u)).mul(-40)).mul(brk.u.mul(1.5))
      return mix(noir, psych, mask).add(vec3(1, 0.9, 1).mul(crackGlow)).mul(float(0.85).add(U.glow.mul(0.5)))
    },
    (dt) => {
      dolly.step(dt)
      brk.step(dt)
      const L = bus.live
      const target = L.energyState === 3 ? 0.95 : Math.max(0, (L.energy - 0.45) * 0.9) + L.world * 0.4
      brk.set(Math.min(1, target))
      if (edges.kick(0.75) && brk.u.value > 0.2) burst.value = 1
      burst.value *= Math.exp(-dt / 0.2)
    },
  )
}

// ---------------------------------------------------------------------------------------------
// 6 · Bead Mandala (V6) — 6-fold mirrored log-polar dot lattice flowing outward
// ---------------------------------------------------------------------------------------------
function beadMandala(): SceneInstance {
  const flow = musicClock((L) => 0.12 + 0.7 * L.energy)
  const spin = eased(0, 0.25)
  const petals = eased(6, 1)
  const edges = new Edges()
  return fsScene(
    (p) => {
      const q = kaleido(rot2(p, spin.u), floor(float(6).mul(U.mCount).clamp(3, 14)))
      const r = length(q).add(1e-3)
      const a = atan(q.y, q.x)
      const u = r.log().mul(6).sub(flow.u.mul(3))
      const v = a.mul(24).div(PI)
      const cell = vec2(u, v)
      const id = floor(cell)
      const local = fract(cell).sub(0.5)
      const petal = abs(cos(a.mul(petals.u).add(r.mul(2)))).pow(0.6)
      const dotR = float(0.16).add(U.bass.mul(0.16)).add(petal.mul(0.08))
      const d = length(local.mul(vec2(1.6, 1)))
      const dotMask = smoothstep(dotR, dotR.sub(0.05), d)
      const pick = hash21(id.add(floor(petal.mul(3))))
      const c = mix(pal(pick.mul(0.8).add(0.2)), rainbow(pick.add(U.time.mul(0.05))), U.high.mul(0.7).add(U.world.mul(0.3)).clamp(0, 1))
      const halo = smoothstep(dotR.mul(1.8), dotR, d).mul(0.25).mul(U.glow)
      return c.mul(dotMask.add(halo)).mul(float(0.75).add(petal.mul(0.5))).mul(smoothstep(0.02, 0.12, r))
    },
    (dt) => {
      flow.step(dt)
      spin.step(dt)
      petals.step(dt)
      const L = bus.live
      // rotation steps 1/12 turn on every bar line (beat-locked motion)
      if (edges.bar()) spin.set(spin.target + Math.PI / 6)
      petals.set(Math.round((4 + L.mid * 8) * bus.mod.countMul))
    },
  )
}

// ---------------------------------------------------------------------------------------------
// 7 · Iridescent Film (V7) — thin-film soap fluid; bass slides interference bands, kicks punch eyes
// ---------------------------------------------------------------------------------------------
function iridescentFilm(): SceneInstance {
  const drift = musicClock((L) => 0.12 + 0.45 * L.energy)
  const thick = eased(0, 0.12)
  const eye = uniform(0)
  const eyePos = uniform(new Vector2(0.3, 0.1))
  const edges = new Edges()
  return fsScene(
    (p) => {
      const t = drift.u
      const dir = vec2(float(-0.11).add(U.pitchSlope.mul(U.pitchBend).mul(0.2)), U.pitch.sub(0.5).mul(0.08))
      const q = p.add(dir.mul(t))
      // vorticity (low-mid/mid) via domain warping
      const w1 = vec2(fbm(vec3(q.mul(1.3), t.mul(0.2)), 4), fbm(vec3(q.mul(1.3).add(5.2), t.mul(0.2)), 4))
      const vort = float(0.6).add(U.mid.mul(1.2).mul(U.curl))
      const w2 = vec2(fbm(vec3(q.add(w1.mul(vort)).mul(1.7), t.mul(0.3)), 4), fbm(vec3(q.add(w1.mul(vort)).mul(1.7).add(9.1), t.mul(0.3)), 4))
      const thickness = fbm(vec3(q.add(w2.mul(vort.mul(1.2))).mul(1.1), t.mul(0.1)), 5).mul(0.5).add(0.5)
      // thin-film interference: hue from optical thickness, bass slides the bands
      const ph = thickness.mul(float(2.2).add(U.warp)).add(thick.u)
      const film = vec3(0.5).add(vec3(0.5).mul(cos(vec3(ph, ph.add(0.33), ph.add(0.67)).mul(TWO_PI)))).pow(1.4)
      const tint = mix(film, pal(thickness), 0.35)
      // fine veins (highs)
      const veins = smoothstep(0.03, 0.0, abs(fract(thickness.mul(float(14).add(U.high.mul(20)))).sub(0.5)).sub(0.47)).mul(U.high.mul(0.6).add(0.1))
      // dark eyes: one persistent, one punched by kicks
      const e1 = length(p.sub(vec2(sin(t.mul(0.3)).mul(0.5), cos(t.mul(0.23)).mul(0.3))).add(w2.mul(0.1)))
      const e2 = length(p.sub(eyePos).add(w1.mul(0.08)))
      const eyes = smoothstep(0.12, 0.05, e1).max(smoothstep(eye.mul(0.35), eye.mul(0.35).sub(0.08), e2))
      const rim = exp(abs(e2.sub(eye.mul(0.35))).mul(-30)).mul(eye).mul(1.5)
      const bright = float(0.75).add(thickness.mul(0.6))
      return tint.mul(bright).add(vec3(0.9, 0.95, 1).mul(veins)).mul(eyes.oneMinus()).add(vec3(1, 0.6, 1).mul(rim)).mul(float(0.85).add(U.glow.mul(0.5)))
    },
    (dt) => {
      drift.step(dt)
      thick.step(dt)
      const L = bus.live
      thick.set(L.bass * 0.6 + L.sub * 0.3)
      if (edges.kick(0.7)) {
        eye.value = Math.min(1.2, 0.6 + L.kick * 0.5)
        eyePos.value.x = (Math.random() - 0.5) * 1.6
        eyePos.value.y = (Math.random() - 0.5) * 0.9
      }
      eye.value *= Math.exp(-dt / 0.45)
    },
  )
}

export const VIDEO_SCENES: SceneDef[] = [
  { id: 'thermal-void', name: 'Thermal Void', source: 'Video 1 · thermal fluid eaten by voids', world: 'A', palette: 1, levers: 'sub tears voids · kicks splat heat · mids curl · highs grain & hotspots', create: thermalVoid },
  { id: 'neon-star', feedback: 0.55, name: 'Neon Star', source: 'Video 2 · 8-point chevron star', world: 'B', palette: 14, levers: 'one band per beat · kicks step colour · mids twist · energy adds points', create: neonStar },
  { id: 'checker-tunnel', feedback: 0.55, name: 'Checker Tunnel', source: 'Video 3 · rainbow checker tunnel', world: 'B', palette: 14, levers: 'bass zoom surge · kicks flip rings/spokes · highs checker freq · mids twist', create: checkerTunnel },
  { id: 'hex-lattice', name: 'Hex Lattice', source: 'Video 4 · iridescent hex vortex', world: 'A', palette: 3, levers: 'bass wave height · mids vortex · highs glints · kicks ripple', create: hexLattice },
  { id: 'reality-break', name: 'Reality Break', source: 'Video 5 · rain street → psychedelia', world: 'A', palette: 6, levers: 'energy/drops flood the break · bass reflection length · highs rain · kicks orbs', create: realityBreak },
  { id: 'bead-mandala', feedback: 0.55, name: 'Bead Mandala', source: 'Video 6 · dot mandala', world: 'B', palette: 4, levers: 'mids petal count · bass dot size · bars rotate · highs colour scatter', create: beadMandala },
  { id: 'iridescent-film', name: 'Iridescent Film', source: 'Video 7 · soap-film fluid', world: 'A', palette: 0, levers: 'bass slides film bands · kicks punch eyes · mids vorticity · highs veins', create: iridescentFilm },
]

// silence unused-import lint for helpers kept for symmetry with other scene files
void [min, noise, clamp]
