import { describe, expect, it } from 'vitest'
import { bus, type LiveState } from '../src/core/bus'
import { DEFAULT_MOD_DEPTHS, FOLD_STEPS, Modulator, sanitizeModDepths } from '../src/core/modulation'
import { ArcTracker } from '../src/audio/dsp/processor'

const live = (): LiveState => ({ ...structuredClone(bus.live), active: true })
const dt = 1 / 60

describe('Modulator (music → geometry)', () => {
  it('a kick spawns a shockwave and punches the camera', () => {
    const m = new Modulator(() => 0.5)
    const L = live()
    m.update(L, DEFAULT_MOD_DEPTHS, dt)
    L.kickCount++
    L.kick = 1
    L.bass = 0.8
    const s = m.update(L, DEFAULT_MOD_DEPTHS, dt)
    expect(s.shocks.length).toBe(1)
    let peak = 1
    for (let i = 0; i < 10; i++) peak = Math.max(peak, m.update(L, DEFAULT_MOD_DEPTHS, dt).punchZoom)
    expect(peak).toBeGreaterThan(1.02)
    expect(s.amp).toBeGreaterThan(1.3)
  })

  it('a drop explodes: giant ring, max symmetry, speed burst', () => {
    const m = new Modulator()
    const L = live()
    L.energy = 0.5
    for (let i = 0; i < 300; i++) m.update(L, DEFAULT_MOD_DEPTHS, dt)
    const calmSpeed = m.state.speed
    L.dropCount++
    const s = m.update(L, DEFAULT_MOD_DEPTHS, dt)
    expect(s.explode).toBe(1)
    expect(s.folds).toBe(FOLD_STEPS[FOLD_STEPS.length - 1])
    expect(Math.max(...s.shocks.map((x) => x.strength))).toBeGreaterThan(1.5)
    for (let i = 0; i < 20; i++) m.update(L, DEFAULT_MOD_DEPTHS, dt)
    expect(m.state.speed).toBeGreaterThan(calmSpeed)
  })

  it('silence freezes everything instantly and bursts on return', () => {
    const m = new Modulator()
    const L = live()
    m.update(L, DEFAULT_MOD_DEPTHS, dt)
    L.silenceGate = 1
    const s = m.update(L, DEFAULT_MOD_DEPTHS, dt)
    expect(s.freeze).toBe(1)
    expect(s.speed).toBe(0)
    L.silenceGate = 0
    const r = m.update(L, DEFAULT_MOD_DEPTHS, dt)
    expect(r.freeze).toBe(0)
    expect(r.shocks.some((x) => x.strength > 1)).toBe(true)
  })

  it('rising melody twists one way, falling the other', () => {
    const up = new Modulator()
    const down = new Modulator()
    const Lu = live()
    const Ld = live()
    Lu.pitchSlope = 0.8
    Ld.pitchSlope = -0.8
    for (let i = 0; i < 60; i++) {
      up.update(Lu, DEFAULT_MOD_DEPTHS, dt)
      down.update(Ld, DEFAULT_MOD_DEPTHS, dt)
    }
    expect(up.state.twist).toBeGreaterThan(0.3)
    expect(down.state.twist).toBeLessThan(-0.3)
  })

  it('depth 0 disables a modifier', () => {
    const depths = { ...DEFAULT_MOD_DEPTHS, shock: 0, count: 0, amp: 0 }
    const m = new Modulator()
    const L = live()
    m.update(L, depths, dt)
    L.dropCount++
    L.kickCount++
    L.kick = 1
    const s = m.update(L, depths, dt)
    expect(s.shocks.length).toBe(0)
    expect(s.folds).toBe(1)
    expect(s.amp).toBe(1)
  })

  it('sanitizes stored depths', () => {
    expect(sanitizeModDepths({ amp: 9, twist: -1, bogus: 3, hue: 'x' })).toEqual({ ...DEFAULT_MOD_DEPTHS, amp: 2, twist: 0 })
  })
})

describe('ArcTracker (song arc over 10–60 s)', () => {
  const run = (a: ArcTracker, L: LiveState, e: number, sec: number, kps = 2) => {
    for (let t = 0; t < sec; t += dt) a.push(e, kps, false, dt, L)
  }
  it('tracks calm, tension in a build, release after a drop, and sections', () => {
    const a = new ArcTracker()
    const L = live()
    run(a, L, 0.12, 20, 0)
    expect(L.calm).toBeGreaterThan(0.6)
    expect(L.tension).toBeLessThan(0.1)
    // build: energy ramps 0.15 → 0.6 over 12 s
    for (let t = 0; t < 12; t += dt) a.push(0.15 + (0.45 * t) / 12, 1 + t / 6, false, dt, L)
    expect(L.tension).toBeGreaterThan(0.4)
    expect(L.calm).toBeLessThan(0.4)
    const sec = L.section
    L.energyState = 3
    a.push(0.85, 3, true, dt, L)
    expect(L.release).toBe(1)
    expect(L.section).toBe(sec + 1)
    run(a, L, 0.85, 12, 3)
    expect(L.release).toBeLessThan(0.4)
    expect(L.arcEnergy).toBeGreaterThan(0.5)
  })
})
