/**
 * Geometry and GPU-compute scenes: 8 Ferrofluid Core, 9 Particle Nebula (262k compute particles),
 * 10 Cymatic Membrane, 16 Light Lattice.
 */
import { isMobile } from '../../core/device'
import {
  AdditiveBlending, Group, IcosahedronGeometry, Mesh, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, PlaneGeometry,
  PMREMGenerator, Sprite, SpriteNodeMaterial, type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn, If, abs, cos, cross, exp, float, fract, hash, instanceIndex, instancedArray, length, max, mix, mx_noise_vec3,
  mx_worley_noise_float, normalView, normalize, positionGeometry, positionLocal, pow, sin, smoothstep, transformNormalToView,
  uniform, varying, vec2, vec3, vec4, PI, TWO_PI,
} from 'three/tsl'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { bus } from '../../core/bus'
import { U } from '../uniforms'
import { fbm, noise, pal, rainbow, type N } from '../lib'
import { Edges, eased, musicClock } from './common'
import type { SceneCtx, SceneDef, SceneInstance } from './types'

// -------------------------------------------------------------------------------------------
// 8 · Ferrofluid Core
// -------------------------------------------------------------------------------------------
function ferrofluid(ctx: SceneCtx): SceneInstance {
  const t = musicClock((L) => 0.25 + 0.9 * L.energy)
  const shock = uniform(0)
  const edges = new Edges()
  const fade = uniform(0)
  const pmrem = new PMREMGenerator(ctx.renderer)
  const env = pmrem.fromScene(new RoomEnvironment(), 0.03).texture

  const radius = (n: N) => {
    const tt = t.u
    const breathing = U.sub.mul(0.22) // sub → core mass expansion
    const morph = fbm(n.mul(1.4).add(vec3(0, tt.mul(0.25), 0)), 3).mul(float(0.08).add(U.mid.mul(0.22)).mul(U.warp))
    // count modifier → spike density; curve modifier → spike sharpness; amp → spike height
    const cell = mx_worley_noise_float(n.mul(float(4.2).mul(U.mCount)).add(vec3(tt.mul(0.15))))
    const spikes = pow(float(1).sub(cell).max(0), float(5).mul(U.mCurve)).mul(float(0.12).add(U.bass.mul(0.75)).add(U.kick.mul(0.35)).mul(U.mAmp))
    const ring = exp(abs(n.y.sub(shock.mul(2).sub(1))).mul(-10)).mul(shock.oneMinus()).mul(0.15) // shockwave band
    const shimmer = noise(n.mul(22).add(tt.mul(3))).mul(0.012).mul(U.high)
    return float(1).add(breathing).add(morph).add(spikes).add(ring).add(shimmer)
  }
  const displaced = Fn(() => {
    const n = normalize(positionGeometry)
    return n.mul(radius(n))
  })
  const newNormal = Fn(() => {
    const n = normalize(positionGeometry)
    const up = mix(vec3(0, 1, 0), vec3(1, 0, 0), smoothstep(0.9, 0.99, abs(n.y)))
    const t1 = normalize(cross(n, up))
    const t2 = cross(n, t1)
    const e = float(0.01)
    const p0 = n.mul(radius(n))
    const n1 = normalize(n.add(t1.mul(e)))
    const n2 = normalize(n.add(t2.mul(e)))
    const p1 = n1.mul(radius(n1))
    const p2 = n2.mul(radius(n2))
    return normalize(cross(p1.sub(p0), p2.sub(p0)))
  })
  const mat = new MeshPhysicalNodeMaterial({ metalness: 1, roughness: 0.12, iridescence: 1, iridescenceIOR: 1.45, transparent: true })
  mat.envMap = env
  mat.positionNode = displaced()
  mat.normalNode = transformNormalToView(varying(newNormal()))
  mat.colorNode = mix(U.palB, U.palC, fract(U.hueRot.mul(0.05))).mul(0.9).add(0.1)
  mat.iridescenceThicknessNode = float(250).add(U.centroid.mul(500)).add(U.bass.mul(200))
  mat.emissiveNode = Fn(() => {
    const fres = pow(float(1).sub(abs(normalView.z)).max(0), float(3))
    return pal(fres.add(0.3)).mul(fres.mul(float(0.4).add(U.glow.mul(1.2))))
  })()
  mat.opacityNode = fade
  const geo = new IcosahedronGeometry(1, ctx.webgpu ? 96 : 56)
  const mesh = new Mesh(geo, mat)
  const group = new Group()
  group.add(mesh)
  let spin = 0
  return {
    root: group,
    fade,
    update(dt) {
      t.step(dt)
      const L = bus.live
      spin += dt * (0.12 + L.pitchSlope * L.energy * 1.2 * bus.tuners.pitchBend) * (1 - L.silenceGate)
      mesh.rotation.y = spin
      mesh.rotation.x = Math.sin(spin * 0.4) * 0.3
      if (edges.kick(0.75)) shock.value = 0.001
      if (shock.value > 0) shock.value = Math.min(1, shock.value + dt * 1.6)
      if (shock.value >= 1) shock.value = 0
    },
    camera(cam) {
      cam.position.set(0, 0, 3.6)
      cam.lookAt(0, 0, 0)
    },
    dispose() {
      geo.dispose()
      mat.dispose()
      env.dispose()
      pmrem.dispose()
    },
  }
}

// -------------------------------------------------------------------------------------------
// 9 · Particle Nebula — GPU compute particles through curl noise + pitch flow
// -------------------------------------------------------------------------------------------
function particleNebula(ctx: SceneCtx): SceneInstance {
  const COUNT = ctx.webgpu ? (isMobile ? 131072 : 262144) : isMobile ? 32768 : 65536
  const pos = instancedArray(COUNT, 'vec3')
  const vel = instancedArray(COUNT, 'vec3')
  const life = instancedArray(COUNT, 'float')
  const fade = uniform(0)
  const shock = uniform(0)
  const edges = new Edges()

  const init = Fn(() => {
    const i = instanceIndex
    const h1 = hash(i)
    const h2 = hash(i.add(7919))
    const h3 = hash(i.add(104729))
    const th = h1.mul(TWO_PI)
    const ph = h2.mul(2).sub(1).acos()
    const r = h3.pow(0.33).mul(2.2)
    pos.element(i).assign(vec3(sin(ph).mul(cos(th)), cos(ph), sin(ph).mul(sin(th))).mul(r))
    vel.element(i).assign(vec3(0))
    life.element(i).assign(hash(i.add(31)))
  })().compute(COUNT)

  const curl = (p: N) => {
    const e = float(0.08)
    const n0 = mx_noise_vec3(p)
    const nx = mx_noise_vec3(p.add(vec3(e, 0, 0)))
    const ny = mx_noise_vec3(p.add(vec3(0, e, 0)))
    const nz = mx_noise_vec3(p.add(vec3(0, 0, e)))
    const dx = nx.sub(n0).div(e)
    const dy = ny.sub(n0).div(e)
    const dz = nz.sub(n0).div(e)
    return vec3(dy.z.sub(dz.y), dz.x.sub(dx.z), dx.y.sub(dy.x))
  }

  const update = Fn(() => {
    const i = instanceIndex
    const p = pos.element(i)
    const v = vel.element(i)
    const l = life.element(i)
    const dt = U.dt.mul(U.silence.oneMinus()).mul(float(0.5).add(U.energy.mul(1.2)))
    const q = p.mul(0.55).add(vec3(0, U.simTime.mul(0.08), 0))
    const turb = curl(q).mul(float(0.35).add(U.mid.mul(2.2)).mul(U.curl))
    const r = length(p).max(0.05)
    const dir = p.div(r)
    const pull = dir.mul(float(-0.15).sub(U.sub.mul(1.6))).mul(r.mul(0.4)) // sub → gravitational breathing
    const kick = dir.mul(shock.mul(5).div(r.add(0.5))) // bass shockwave impulse
    const pa = U.pitch.mul(TWO_PI.mul(2))
    const flow = vec3(cos(pa), U.pitchSlope.mul(1.5), sin(pa)).mul(U.pitchBend.mul(0.35)) // melody → flow vector
    const damp = float(1).sub(dt.mul(float(0.5).add(U.viscosity.mul(2.5)))).max(0)
    v.assign(v.mul(damp).add(turb.add(pull).add(kick).add(flow).mul(dt)))
    p.addAssign(v.mul(dt))
    l.subAssign(dt.mul(U.spawn).div(U.life).mul(float(1).add(U.high.mul(2))))
    If(l.lessThan(0), () => {
      const fi = float(i)
      const h1 = hash(fi.add(U.simTime.mul(1000).floor()))
      const h2 = hash(fi.mul(3).add(U.simTime.mul(777).floor()))
      const h3 = hash(i.mul(7).add(13))
      const th = h1.mul(TWO_PI)
      const ph = h2.mul(2).sub(1).acos()
      const d = vec3(sin(ph).mul(cos(th)), cos(ph), sin(ph).mul(sin(th)))
      p.assign(d.mul(h3.mul(0.35)))
      // highs → high-velocity emissions
      v.assign(d.mul(float(0.4).add(U.high.mul(5)).add(U.snap.mul(3))))
      l.assign(float(1))
    })
  })().compute(COUNT)

  const mat = new SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending })
  mat.positionNode = pos.toAttribute()
  const speed = length(vel.toAttribute())
  const lf = life.toAttribute()
  mat.scaleNode = float(0.012).add(U.high.mul(0.006)).mul(smoothstep(0, 0.15, lf))
  mat.colorNode = Fn(() => {
    const c = mix(pal(speed.mul(0.25).add(0.25)), rainbow(speed.mul(0.15).add(lf.mul(0.3))), U.world.mul(0.7))
    const b = float(0.35).add(speed.mul(0.25)).add(U.glow.mul(0.5)).mul(lf.mul(0.7).add(0.3))
    return vec4(c.mul(b).mul(fade).mul(ctx.webgpu ? 0.6 : 1.2), 1)
  })()
  const sprite = new Sprite(mat)
  sprite.count = COUNT
  sprite.frustumCulled = false
  let initialized = false
  let orbit = 0
  return {
    root: sprite,
    fade,
    update(dt) {
      const L = bus.live
      orbit += dt * (0.05 + 0.2 * L.energy + L.pitchSlope * 0.2) * (1 - L.silenceGate)
      if (edges.kick(0.7)) shock.value = Math.min(1.5, L.kick)
      shock.value *= Math.exp(-dt / 0.12)
    },
    compute(renderer: WebGPURenderer) {
      if (!initialized) {
        renderer.compute(init)
        initialized = true
      }
      renderer.compute(update)
    },
    camera(cam) {
      const d = 5.2 - bus.live.glow * 0.4
      cam.position.set(Math.sin(orbit) * d, Math.sin(orbit * 0.6) * 1.2, Math.cos(orbit) * d)
      cam.lookAt(0, 0, 0)
    },
    dispose() {
      mat.dispose()
    },
  }
}

// -------------------------------------------------------------------------------------------
// 10 · Cymatic Membrane — Chladni modes picked by the melody, moiré ridges
// -------------------------------------------------------------------------------------------
function cymaticMembrane(ctx: SceneCtx): SceneInstance {
  const fade = uniform(0)
  const n = eased(3, 0.6)
  const m = eased(5, 0.6)
  const ring = uniform(0)
  const edges = new Edges()
  const t = musicClock((L) => 0.3 + 0.8 * L.energy)
  const seg = ctx.webgpu ? 384 : 220
  const geo = new PlaneGeometry(4, 4, seg, seg)
  const chladni = (x: N, y: N) => {
    const a = sin(n.u.mul(PI).mul(x)).mul(sin(m.u.mul(PI).mul(y)))
    const b = sin(m.u.mul(PI).mul(x)).mul(sin(n.u.mul(PI).mul(y)))
    return a.add(b).mul(0.5)
  }
  const height = Fn(() => {
    const p = positionGeometry.xy.mul(0.5)
    const r = length(p)
    const h = chladni(p.x, p.y).mul(cos(t.u.mul(2)))
    const wave = sin(r.mul(18).sub(ring.mul(20))).mul(exp(abs(r.sub(ring)).mul(-6))).mul(0.25)
    return h.mul(float(0.08).add(U.bass.mul(0.45)).mul(U.mAmp)).add(wave.mul(U.kick.add(0.2)).mul(U.mAmp))
  })()
  const hVar = varying(height)
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, side: 2 })
  mat.positionNode = positionLocal.add(vec3(0, 0, height as N))
  mat.colorNode = Fn(() => {
    const p = positionGeometry.xy.mul(0.5)
    const r = length(p)
    const disc = smoothstep(1.0, 0.92, r)
    const ridgeF = float(30).add(U.high.mul(40))
    const ridges = smoothstep(0.35, 0.0, abs(fract(hVar.mul(ridgeF)).sub(0.5)))
    const rings = smoothstep(0.3, 0.0, abs(fract(r.mul(ridgeF.mul(0.5))).sub(0.5)))
    const moire = ridges.mul(rings.mul(0.6).add(0.4))
    const rim = exp(abs(r.sub(0.95)).mul(-30)).mul(0.8)
    const c = pal(float(0.45).add(hVar.mul(2))).mul(moire.mul(float(0.5).add(U.glow))).add(U.palD.mul(rim).mul(0.5))
    return vec4(c.mul(disc).mul(fade), 1)
  })()
  const mesh = new Mesh(geo, mat)
  mesh.rotation.x = -0.9
  return {
    root: mesh,
    fade,
    update(dt) {
      n.step(dt)
      m.step(dt)
      t.step(dt)
      const L = bus.live
      if (edges.bar() || edges.kick(0.95)) {
        n.set(2 + (L.chromaPeak % 5))
        m.set(3 + Math.floor(L.pitch * 6))
      }
      if (edges.kick(0.7)) ring.value = 0
      ring.value += dt * (0.5 + L.energy)
      mesh.rotation.z += dt * 0.05 * (1 - L.silenceGate)
    },
    camera(cam) {
      cam.position.set(0, 0.2, 3.4)
      cam.lookAt(0, -0.1, 0)
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}

// -------------------------------------------------------------------------------------------
// 16 · Light Lattice — luminous wireframe terrain flown over
// -------------------------------------------------------------------------------------------
function lightLattice(ctx: SceneCtx): SceneInstance {
  const fade = uniform(0)
  const fly = musicClock((L) => 0.6 + 3 * L.energy)
  const sx = ctx.webgpu ? 140 : 90
  const geo = new PlaneGeometry(24, 48, sx, sx * 2)
  geo.rotateX(-Math.PI / 2)
  const h = Fn(() => {
    const p = positionGeometry.xz
    const z = p.y.sub(fly.u)
    const terrain = fbm(vec3(p.x.mul(float(0.18).mul(U.mCount)), z.mul(0.18), 0.5), 4).mul(float(0.6).add(U.bass.mul(2.2)).mul(U.mAmp))
    const waves = sin(z.mul(0.9).add(U.simTime.mul(3))).mul(sin(p.x.mul(float(0.7).mul(U.mCount)))).mul(U.mid.mul(0.6).add(U.tension.mul(0.5)))
    const valley = smoothstep(0.0, 6.0, abs(p.x)).mul(1.2)
    return terrain.add(waves).mul(valley.add(0.25))
  })()
  const hv = varying(h)
  const mat = new MeshBasicNodeMaterial({ wireframe: true, transparent: true, depthWrite: false, blending: AdditiveBlending })
  mat.positionNode = positionLocal.add(vec3(0, h as N, 0))
  mat.colorNode = Fn(() => {
    const z = positionGeometry.z
    const dist = smoothstep(-24, 0, z).mul(smoothstep(-24, -10, z).mul(0.5).add(0.5))
    const c = pal(hv.mul(0.35).add(0.35)).mul(float(0.12).add(U.high.mul(0.25)).add(U.glow.mul(0.1)))
    return vec4(c.mul(dist).mul(fade), 1)
  })()
  const mesh = new Mesh(geo, mat)
  mesh.position.set(0, -1.6, -12)
  return {
    root: mesh,
    fade,
    update(dt) {
      fly.step(dt)
    },
    camera(cam) {
      const L = bus.live
      cam.position.set(Math.sin(L.simTime * 0.2) * 0.8, 0.4 + L.sub * 0.3, 6)
      cam.lookAt(0, -0.4, -10)
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}

export const MESH_SCENES: Record<string, SceneDef> = {
  ferrofluid: { id: 'ferrofluid-core', name: 'Ferrofluid Core', source: 'IMG_0237/0242 · liquid metal orb', world: 'A', palette: 0, levers: 'sub mass · bass/kick spikes & shockwave · mids morph · highs shimmer · melody torque', create: ferrofluid },
  particles: { id: 'particle-nebula', name: 'Particle Nebula', source: 'IMG_0248 · 262k GPU particles', world: 'A', palette: 11, levers: 'sub gravity · kick shockwave · mids curl · highs emission · melody flow', create: particleNebula },
  cymatic: { id: 'cymatic-membrane', name: 'Cymatic Membrane', source: 'IMG_0242 · cymatic orb', world: 'A', palette: 5, levers: 'melody picks Chladni mode · bass amplitude · highs moiré · kicks ring', create: cymaticMembrane },
  lattice: { id: 'light-lattice', name: 'Light Lattice', source: 'Board C17 · neon wireframe', world: 'B', palette: 14, levers: 'bass terrain height · mids waves · highs line glow · energy fly speed', create: lightLattice },
}

void [max, vec2]
