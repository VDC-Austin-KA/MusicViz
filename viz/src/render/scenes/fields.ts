/**
 * Fullscreen procedural scenes 11–15 and 17–20 (STYLE.md families). See docs/VIDEO_ANALYSIS.md
 * "Scenes 8–20" for the lever table each one implements.
 */
import {
  Loop, abs, atan, int, cos, exp, float, floor, fract, length, max, min, mix, pow, sin, smoothstep, step, vec2, vec3, PI, TWO_PI,
} from 'three/tsl'
import { bus } from '../../core/bus'
import { U } from '../uniforms'
import { fbm, hash21, noise, pal, rainbow, rot2, type N } from '../lib'
import { Edges, beatClock, eased, fsScene, musicClock } from './common'
import type { SceneDef, SceneInstance } from './types'

// 11 · Mirror Bloom (IMG_0240, C11, C20)
function mirrorBloom(): SceneInstance {
  const t = musicClock((L) => 0.15 + 0.5 * L.energy)
  const field = (p: N, tt: N) => {
    const q = vec2(abs(p.x), p.y)
    const w = vec2(fbm(vec3(q.mul(1.4), tt.mul(0.2)), 4), fbm(vec3(q.mul(1.4).add(3.3), tt.mul(0.2)), 4))
    return fbm(vec3(q.add(w.mul(float(0.8).add(U.mid.mul(1.2).mul(U.warp)))).mul(1.6), tt.mul(0.15)), 5).mul(0.5).add(0.5)
  }
  return fsScene(
    (p) => {
      const tt = t.u
      const fringe = float(0.006).add(U.high.mul(0.02))
      const fr = field(p.add(vec2(fringe, 0)), tt)
      const fg = field(p, tt)
      const fb = field(p.sub(vec2(fringe, 0)), tt)
      const voidT = float(0.36).add(U.sub.mul(0.12)).sub(U.glow.mul(0.04))
      const glowF = (f: N) => smoothstep(voidT, voidT.add(0.25), f)
      const base = vec3(glowF(fr), glowF(fg), glowF(fb))
      const white = mix(U.palA, U.palD, base).mul(0.55).add(base.mul(base).mul(0.3))
      const contour = smoothstep(0.02, 0.0, abs(fract(fg.mul(9)).sub(0.5)).sub(0.46)).mul(mix(vec3(1, 0.8, 0.4), U.palB, U.centroid))
      const fringeCol = vec3(fr.sub(fg).abs(), 0, fb.sub(fg).abs()).mul(8).mul(mix(U.palB, U.palC, 0.5))
      return white.add(contour.mul(0.4)).add(fringeCol.mul(0.5)).mul(float(0.5).add(U.glow.mul(0.3)))
    },
    (dt) => t.step(dt),
  )
}

// 12 · Vortex Dusk (IMG_0244, C26, C28)
function vortexDusk(): SceneInstance {
  const fly = musicClock((L) => 0.3 + 1.6 * L.energy)
  const twist = eased(0.3, 0.6)
  const bands = beatClock(() => 0.25)
  return fsScene(
    (p) => {
      const r = length(p).add(0.02)
      const a = atan(p.y, p.x)
      const u = float(1).div(r).add(fly.u)
      const v = a.div(TWO_PI).add(u.mul(twist.u.mul(0.15)))
      const stretch = float(2.5).sub(U.bass.mul(1.8)).max(0.3)
      const streak = pow(noise(vec3(v.mul(60), u.mul(stretch), 0.0)).mul(0.5).add(0.5), float(3))
      const streak2 = pow(noise(vec3(v.mul(140), u.mul(stretch.mul(2)), 7.0)).mul(0.5).add(0.5), float(6))
      const band = smoothstep(0.4, 0.5, fract(u.mul(0.5).sub(bands.u))).mul(0.25)
      const light = exp(length(p.sub(vec2(0.35, -0.25))).mul(-2.5)).mul(float(1.2).add(U.glow))
      const c = pal(streak.mul(0.6).add(u.mul(0.02)).add(band)).mul(streak.add(streak2.mul(U.high.mul(2).add(0.3))))
      const sparkle = step(0.997, hash21(floor(vec2(v.mul(300), u.mul(20))))).mul(U.high).mul(3)
      return c.mul(smoothstep(0.0, 0.35, r)).add(U.palD.mul(light).mul(streak.add(0.2))).add(vec3(sparkle))
    },
    (dt) => {
      fly.step(dt)
      twist.step(dt)
      bands.step(dt)
      twist.set(0.2 + bus.live.mid * 1.5 + bus.live.pitchSlope * 0.6)
    },
  )
}

// 13 · Nebula Drift (IMG_0247–0249) — raymarched fbm volume, forward dolly
function nebulaDrift(): SceneInstance {
  const dolly = musicClock((L) => 0.2 + 1.1 * L.energy)
  return fsScene(
    (p) => {
      const ro = vec3(sin(dolly.u.mul(0.11)).mul(0.6), cos(dolly.u.mul(0.07)).mul(0.4), dolly.u)
      const rd = vec3(rot2(p, U.simTime.mul(0.02)).mul(0.65), 1).normalize()
      const acc = vec3(0).toVar()
      const trans = float(1).toVar()
      Loop(22, ({ i }: { i: N }) => {
        const tt = float(i).mul(0.22).add(0.2)
        const pos = ro.add(rd.mul(tt))
        const d = fbm(pos.mul(0.9), 4).mul(0.5).add(0.5)
        const dens = smoothstep(0.45, 0.85, d).mul(0.35)
        const col = pal(d.mul(0.9).add(tt.mul(0.05))).mul(float(0.6).add(U.glow.mul(1.2))).mul(float(1.6).sub(tt.mul(0.25)))
        acc.addAssign(col.mul(dens).mul(trans))
        trans.mulAssign(float(1).sub(dens))
      })
      const sp = p.mul(55).add(vec2(dolly.u.mul(3), 0))
      const sid = floor(sp)
      const star = smoothstep(0.12, 0.0, length(fract(sp).sub(0.5))).mul(step(0.985, hash21(sid)))
      const tw = sin(U.time.mul(6).add(hash21(sid).mul(40))).mul(0.5).add(0.5).mul(U.high.mul(1.5)).add(0.5)
      return acc.add(U.palD.mul(star).mul(tw).mul(trans.add(0.3)))
    },
    (dt) => dolly.step(dt),
  )
}

// 14 · Iris Watercolor (IMG_0246)
function irisWatercolor(): SceneInstance {
  const t = musicClock((L) => 0.1 + 0.35 * L.energy)
  const unfurl = eased(0.5, 0.8)
  const spin = musicClock((L) => 0.05 + L.pitchSlope * 0.3)
  return fsScene(
    (p) => {
      const col = vec3(0).toVar()
      const bg = mix(U.palA, U.palB, fbm(vec3(p.mul(0.8), t.u.mul(0.1)), 4).mul(0.3).add(0.25))
      col.assign(bg)
      for (let k = 0; k < 4; k++) {
        const q = rot2(p.sub(vec2(0.1 * k - 0.15, -0.1 * k)), spin.u.add(k * 1.3))
        const r = length(q)
        const a = atan(q.y, q.x)
        const edge = fbm(vec3(q.mul(3), t.u.mul(0.2).add(k)), 3).mul(0.12)
        const petalR = abs(cos(a.mul(U.mCount.mul(1.5 + k * 0.5)))).pow(U.mCurve).mul(unfurl.u.mul(0.5).add(0.35)).add(edge.mul(U.mAmp))
        const m = smoothstep(petalR, petalR.sub(0.12), r)
        const fibre = sin(a.mul(220).add(r.mul(40)).add(edge.mul(30))).mul(0.5).add(0.5).mul(U.high.mul(0.5).add(0.12))
        const c = pal(float(0.35 + 0.18 * k).add(r.mul(0.4))).mul(float(0.7).add(fibre)).mul(float(0.8).add(U.glow.mul(0.6)))
        col.assign(mix(col, c, m.mul(0.85)))
        const bleed = exp(abs(r.sub(petalR)).mul(-18)).mul(0.35).mul(float(0.5).add(U.bass))
        col.addAssign(U.palD.mul(bleed).mul(0.4))
      }
      return col
    },
    (dt) => {
      t.step(dt)
      spin.step(dt)
      unfurl.step(dt)
      unfurl.set(0.3 + bus.live.mid * 1.4)
    },
  )
}

// 15 · Fractal Bloom (C0, C2, C8) — Julia set with orbit-trap colour, breathing zoom
function fractalBloom(): SceneInstance {
  const zoom = musicClock((L) => 0.05 + 0.35 * L.energy)
  const cDrift = musicClock((L) => 0.04 + 0.3 * L.mid)
  const spiral = beatClock(() => 0.03)
  return fsScene(
    (p) => {
      const breath = float(1).add(U.sub.mul(0.06)).add(U.bass.mul(0.04))
      const sc = exp(sin(zoom.u.mul(0.4)).mul(1.1).sub(0.4)).mul(breath)
      const z = rot2(p.mul(0.75).div(sc), spiral.u.mul(TWO_PI)).toVar()
      const c = vec2(cos(cDrift.u).mul(0.38).sub(0.4), sin(cDrift.u.mul(1.3)).mul(0.25).add(0.58))
      const trap = float(10).toVar()
      const it = float(0).toVar()
      Loop(56, () => {
        const zx = z.x.mul(z.x).sub(z.y.mul(z.y)).add(c.x)
        const zy = z.x.mul(z.y).mul(2).add(c.y)
        z.assign(vec2(zx, zy))
        trap.assign(min(trap, abs(length(z).sub(0.5))))
        it.addAssign(step(length(z), 4))
      })
      const n = it.div(56)
      const glow = exp(trap.mul(-6)).mul(float(1).add(U.glow.mul(1.5)))
      const col = rainbow(n.mul(1.5).add(trap.mul(2))).mul(glow).add(pal(n).mul(n.mul(0.6)))
      return col.mul(step(n, 0.999).mul(0.8).add(0.2))
    },
    (dt) => {
      zoom.step(dt)
      cDrift.step(dt)
      spiral.step(dt)
    },
  )
}

// 17 · Neon Tubes (C6) — glowing striped tubes, bands travel on the beat
function neonTubes(): SceneInstance {
  const travel = beatClock((L) => 0.5 + 0.5 * L.energyState)
  const t = musicClock((L) => 0.2 + 0.6 * L.energy)
  return fsScene(
    (p) => {
      const col = vec3(0).toVar()
      for (let k = 0; k < 5; k++) {
        const q = rot2(p, float(k * 0.63).add(t.u.mul(0.05 * (k % 2 === 0 ? 1 : -1))))
        const amp = float(0.35 + k * 0.04).add(U.mid.mul(0.15))
        const y = sin(q.x.mul(2.2 + k * 0.4).add(t.u.mul(0.6 + k * 0.1))).mul(amp)
        const d = abs(q.y.sub(y))
        const thick = float(0.045).add(U.bass.mul(0.05))
        const body = smoothstep(thick, thick.mul(0.3), d)
        const stripes = smoothstep(0.3, 0.5, fract(q.x.mul(6).sub(travel.u.mul(1)).add(k * 0.2)))
        const c = rainbow(float(k * 0.2).add(q.x.mul(0.1)).add(stripes.mul(0.15)))
        const glare = exp(d.mul(-14)).mul(float(0.4).add(U.high.mul(1.2)))
        col.addAssign(c.mul(body.mul(stripes.mul(0.7).add(0.5)).add(glare.mul(0.6))))
      }
      return col.mul(float(0.75).add(U.glow.mul(0.6)))
    },
    (dt) => {
      travel.step(dt)
      t.step(dt)
    },
  )
}

// 18 · Chromatic Starburst (C15, C25) — 64-bin spectrum drives prism rays
function chromaticStarburst(): SceneInstance {
  const burst = eased(0, 0.15)
  const spin = musicClock((L) => 0.04 + L.pitchSlope * 0.2)
  const edges = new Edges()
  const ray = (p: N, offset: N) => {
    const r = length(p)
    const a = atan(p.y, p.x).add(spin.u).add(offset)
    const m = abs(fract(a.div(TWO_PI).mul(2)).sub(0.5)).mul(2) // mirrored 0..1
    const bin: N = U.spectrumArr.element(int(m.mul(56).add(2)))
    const len = bin.mul(0.9).add(0.12).add(burst.u.mul(0.4))
    const feather = abs(sin(a.mul(64)))
    return float(1).sub(smoothstep(len.mul(0.2), len, r)).mul(feather.mul(0.6).add(0.4)).mul(bin.add(0.15))
  }
  return fsScene(
    (p) => {
      const disp = float(0.004).add(U.high.mul(0.02))
      const r = ray(p, disp)
      const g = ray(p, float(0))
      const b = ray(p, disp.negate())
      const core = exp(length(p).mul(-9)).mul(float(0.45).add(U.glow.mul(0.9)))
      return vec3(r as N, g as N, b as N).mul(mix(vec3(1), pal(length(p)), 0.5)).mul(1.1).add(U.palD.mul(core))
    },
    (dt) => {
      burst.step(dt)
      spin.step(dt)
      if (edges.kick(0.7)) burst.set(1)
      else burst.set(Math.max(0, burst.target - dt * 3))
    },
  )
}

// 19 · Glass Rosette (C10) — near-still phyllotaxis glass; bass breathes brightness
function glassRosette(): SceneInstance {
  const t = musicClock(() => 0.03)
  const spread = eased(0.5, 1.2)
  return fsScene(
    (p) => {
      const col = vec3(0).toVar()
      const golden = float(2.39996)
      for (let k = 0; k < 3; k++) {
        const n = [8, 13, 21][k]
        const q = rot2(p, golden.mul(k).add(t.u))
        const r = length(q)
        const a = atan(q.y, q.x)
        const petal = abs(cos(a.mul(floor(U.mCount.mul(n).clamp(5, 34)).mul(0.5)))).pow(float(0.5).mul(U.mCurve)).mul(spread.u.mul(0.4).add(0.45 - k * 0.1))
        const m = smoothstep(petal, petal.sub(0.04), r)
        const ndl = cos(a.mul(n)).mul(0.5).add(0.5)
        const glass = rainbow(r.mul(2).add(a.mul(0.2)).add(k * 0.3)).mul(0.5).add(pal(r.add(0.3)).mul(0.5))
        const spec = pow(ndl.mul(r.div(petal.add(0.001))), float(12)).mul(float(0.6).add(U.high.mul(2)))
        col.assign(mix(col, glass.mul(0.4 + 0.25 * k), m.mul(0.75)))
        col.addAssign(vec3(1).mul(spec).mul(m))
      }
      return col.mul(float(0.55).add(U.glow.mul(1.1)))
    },
    (dt) => {
      t.step(dt)
      spread.step(dt)
      spread.set(0.4 + bus.live.mid)
    },
  )
}

// 20 · Marbled Oil (IMG_0239)
function marbledOil(): SceneInstance {
  const t = musicClock((L) => 0.08 + 0.4 * L.energy)
  const swirl = musicClock((L) => L.pitchSlope * 0.5)
  return fsScene(
    (p) => {
      const q = rot2(p, swirl.u.mul(0.3))
      const turb = float(0.7).add(U.mid.mul(1.5).mul(U.warp))
      const w = vec2(fbm(vec3(q.mul(1.2), t.u.mul(0.2)), 5), fbm(vec3(q.mul(1.2).add(4.1), t.u.mul(0.2)), 5))
      const m = q.x.mul(3).add(w.x.mul(turb.mul(3))).add(w.y.mul(2))
      const bands = sin(m.mul(PI)).mul(0.5).add(0.5)
      const base = pal(bands.mul(0.7).add(w.y.mul(0.3)).add(0.1))
      const grad = abs(sin(m.mul(PI).add(0.3)).sub(sin(m.mul(PI))))
      const foil = rainbow(m.mul(0.2).add(w.x)).mul(smoothstep(0.05, 0.2, grad)).mul(float(0.25).add(U.bass.mul(0.8)))
      const sparkle = step(0.993, hash21(floor(p.mul(120)).add(floor(U.time.mul(8))))).mul(U.high).mul(2)
      return base.mul(float(0.25).add(bands.mul(0.4)).mul(bands.mul(bands))).add(foil.mul(0.5)).add(vec3(sparkle)).mul(float(0.75).add(U.glow.mul(0.35)))
    },
    (dt) => {
      t.step(dt)
      swirl.step(dt)
    },
  )
}

export const FIELD_SCENES: Record<string, SceneDef> = {
  mirrorBloom: { id: 'mirror-bloom', name: 'Mirror Bloom', source: 'IMG_0240 · Rorschach whiteout', world: 'A', palette: 3, levers: 'sub breathes voids · mids warp · highs fringe · centroid tints contours', create: mirrorBloom },
  vortexDusk: { id: 'vortex-dusk', name: 'Vortex Dusk', source: 'IMG_0244 · streak tunnel', world: 'A', palette: 7, levers: 'energy fly speed · bass streak length · mids twist · beat bands', create: vortexDusk },
  nebulaDrift: { id: 'nebula-drift', name: 'Nebula Drift', source: 'IMG_0247–0249 · nebula fly-through', world: 'A', palette: 11, levers: 'energy dolly · bass cloud glow · highs star twinkle', create: nebulaDrift },
  irisWatercolor: { id: 'iris-watercolor', name: 'Iris Watercolor', source: 'IMG_0246 · watercolor petals', world: 'A', palette: 9, levers: 'mids unfurl · bass bleed · highs fibres · melody rotation', create: irisWatercolor },
  fractalBloom: { id: 'fractal-bloom', name: 'Fractal Bloom', source: 'Board C0/C2/C8 · fractal zoom', world: 'B', palette: 14, levers: 'energy zoom · sub breathing · mids Julia drift · beat spiral', create: fractalBloom },
  neonTubes: { id: 'neon-tubes', name: 'Neon Tubes', source: 'Board C6 · neon tubes', world: 'B', palette: 14, levers: 'beat band travel · bass thickness · mids spiral · highs glare', create: neonTubes },
  chromaticStarburst: { id: 'chromatic-starburst', name: 'Chromatic Starburst', source: 'Board C15/C25 · prism rays', world: 'B', palette: 14, levers: 'full spectrum → ray lengths · kicks burst · highs dispersion', create: chromaticStarburst },
  glassRosette: { id: 'glass-rosette', name: 'Glass Rosette', source: 'Board C10 · glass rosette', world: 'A', palette: 13, levers: 'bass breathes brightness · mids spread · highs glints', create: glassRosette },
  marbledOil: { id: 'marbled-oil', name: 'Marbled Oil', source: 'IMG_0239 · marbled oil', world: 'A', palette: 2, levers: 'mids turbulence · bass foil glow · highs sparkle · melody swirl', create: marbledOil },
}

void [max, cos]
