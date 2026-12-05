import { describe, expect, it } from 'vitest'
import { Anticipator, ContourDecimator, detectEvents, nextEvent, type ContourPoint, type LookaheadSource, type SongEvent } from '../src/audio/dsp/anticipation'
import { Choreographer, songSignature } from '../src/core/choreography'
import { bus, type LiveState } from '../src/core/bus'
import { analyzeOffline } from '../src/audio/dsp/offline'
// @ts-expect-error plain JS module
import { DelayLine } from '../hub/analysis.mjs'

/** 10 Hz contour from a list of [seconds, loud dB, low dB] segments. */
function contour(segs: [number, number, number][], jitter = 0.6): ContourPoint[] {
  const out: ContourPoint[] = []
  let t = 0
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * jitter
  for (const [dur, loud, low] of segs) {
    for (let i = 0; i < dur * 10; i++) {
      out.push({ t, loud: loud + rnd(), low: low + rnd(), high: loud - 10 + rnd() })
      t += 0.1
    }
  }
  return out
}

describe('detectEvents (look-ahead moments)', () => {
  // groove 20 s → build 10 s (bass pulled, loudness held) → drop → breakdown at 50 s → stop at 70 s
  const pts = contour([
    [20, -18, -22],
    [10, -17, -36],
    [20, -12, -14],
    [20, -28, -34],
    [3, -90, -100],
  ])
  const ev = detectEvents(pts)

  it('finds the drop on the audible change', () => {
    const drop = ev.find((e) => e.kind === 'drop')
    expect(drop).toBeDefined()
    expect(Math.abs(drop!.at - 30)).toBeLessThan(0.35)
    expect(drop!.strength).toBeGreaterThan(0.5)
  })

  it('finds the breakdown and the sudden stop', () => {
    const fall = ev.find((e) => e.kind === 'fall')
    expect(fall && Math.abs(fall.at - 50)).toBeLessThan(0.5)
    const stop = ev.find((e) => e.kind === 'stop')
    expect(stop && Math.abs(stop.at - 70)).toBeLessThan(0.3)
  })

  it('does not invent moments in a steady groove', () => {
    expect(detectEvents(contour([[40, -18, -22]], 1.5))).toEqual([])
  })

  it('nextEvent returns the first moment after a time', () => {
    const es: SongEvent[] = [{ at: 5, kind: 'drop', strength: 1 }, { at: 9, kind: 'fall', strength: 1 }]
    expect(nextEvent(es, 5)?.at).toBe(9)
    expect(nextEvent(es, 10)).toBeNull()
  })

  it('decimates frame contours to 10 Hz in the power domain', () => {
    const d = new ContourDecimator(0.1)
    const out: ContourPoint[] = []
    for (let i = 0; i < 87; i++) d.push({ t: i * (512 / 44100), loud: -20, low: -30, high: -40 }, out)
    expect(out.length).toBeGreaterThanOrEqual(9)
    expect(out[0].loud).toBeCloseTo(-20, 3)
  })
})

describe('offline song score', () => {
  it('locates a drop in synthesized audio', () => {
    const sr = 22050
    const secs = 24
    const mono = new Float32Array(sr * secs)
    for (let i = 0; i < mono.length; i++) {
      const t = i / sr
      const hat = Math.sin(2 * Math.PI * 6000 * t) * 0.05
      // first 12 s: hats only; then a heavy 55 Hz bass + kick pattern
      const bass = t >= 12 ? Math.sin(2 * Math.PI * 55 * t) * 0.6 * (0.6 + 0.4 * Math.exp(-((t * 2) % 1) * 8)) : 0
      mono[i] = hat + bass
    }
    const res = analyzeOffline(mono, sr)
    const drop = res.events.find((e) => e.kind === 'drop')
    expect(drop).toBeDefined()
    expect(Math.abs(drop!.at - 12)).toBeLessThan(0.5)
  })
})

function liveCopy(): LiveState {
  return { ...bus.live, chroma: new Float32Array(12), spectrum: new Float32Array(64), active: true, bpm: 128 }
}

describe('Anticipator', () => {
  it('reports a look-ahead drop with a counting-down ETA and fires it on time', () => {
    const a = new Anticipator()
    let fired = 0
    a.onPredictedDrop = () => fired++
    let now = 0
    const look: LookaheadSource = {
      peek: () => (now < 8 ? { event: { at: 8, kind: 'drop', strength: 0.9 }, eta: 8 - now } : null),
      horizon: () => 3,
    }
    const L = liveCopy()
    const dt = 512 / 44100
    let etaAt5 = 0
    for (; now < 10; now += dt) {
      a.push(L, dt, look)
      if (Math.abs(now - 5) < dt / 2) etaAt5 = a.state.eta
    }
    expect(etaAt5).toBeCloseTo(3, 1)
    expect(fired).toBe(1)
  })

  it('infers a build from rising brightness, snare rolls and a stripped bass', () => {
    const a = new Anticipator()
    const L = liveCopy()
    L.energy = 0.6
    const dt = 512 / 44100
    for (let t = 0; t < 16; t += dt) {
      const p = Math.max(0, (t - 6) / 10)
      L.centroid = 0.35 + 0.4 * p
      L.bass = L.sub = 0.7 * (1 - p)
      L.tension = p
      L.beatCount = Math.floor(t * (128 / 60))
      L.beatPhase = (t * (128 / 60)) % 1
      if (t > 8 && Math.floor(t * (2 + 10 * p)) !== Math.floor((t - dt) * (2 + 10 * p))) L.snapCount++
      a.push(L, dt, null)
    }
    expect(a.state.build).toBeGreaterThan(0.5)
    expect(a.state.kind).toBe('drop')
    expect(a.state.source).toBe('live')
    expect(Number.isFinite(a.state.eta)).toBe(true)
  })
})

describe('Choreographer', () => {
  const dt = 1 / 60
  function run(etaFrom: number, dropAt: number, until: number) {
    const c = new Choreographer()
    const L = liveCopy()
    const A = { ...bus.anticip }
    const samples: { t: number; pull: number; inhale: number; contract: number; coil: number; warp: number; hue: number }[] = []
    for (let t = 0; t < until; t += dt) {
      A.kind = t < dropAt ? 'drop' : 'none'
      A.eta = t < dropAt ? Math.max(0, etaFrom - t) : Infinity
      A.confidence = 1
      A.strength = 0.9
      if (t >= dropAt && L.dropCount === 0) {
        L.dropCount = 1
        L.energyState = 3
      }
      const C = c.update(L, A, dt, 'spotify:track:test')
      samples.push({ t, pull: C.pull, inhale: C.inhale, contract: C.contract, coil: C.coil, warp: C.timeWarp, hue: C.hueJump })
    }
    return samples
  }

  it('builds pressure toward the drop, holds its breath, then breaks and eases home', () => {
    const s = run(12, 12, 40)
    const at = (t: number) => s[Math.round(t / dt)]
    expect(at(6).pull).toBeGreaterThan(at(2).pull)
    expect(at(11.8).pull).toBeGreaterThan(0.5)
    expect(at(11.8).contract).toBeLessThan(0.92) // drawn inward
    expect(Math.abs(at(11.8).coil)).toBeGreaterThan(1) // wound up
    expect(at(11.9).inhale).toBeGreaterThan(0.5) // held breath in the last beat
    expect(at(11.9).warp).toBeLessThan(at(10).warp) // time slows
    expect(at(12.6).contract).toBeGreaterThan(1.05) // blooms out past rest
    expect(Math.abs(at(13).hue)).toBeGreaterThan(0.5) // harmonic colour jump
    expect(Math.abs(at(39).contract - 1)).toBeLessThan(0.08) // eased home
    expect(Math.abs(at(39).hue)).toBeLessThan(Math.abs(at(13).hue))
  })

  it('never cuts: per-frame changes stay small', () => {
    const s = run(12, 12, 40)
    for (let i = 1; i < s.length; i++) {
      expect(Math.abs(s[i].contract - s[i - 1].contract)).toBeLessThan(0.05)
      expect(Math.abs(s[i].coil - s[i - 1].coil)).toBeLessThan(0.35)
      expect(Math.abs(s[i].hue - s[i - 1].hue)).toBeLessThan(0.12)
      expect(Math.abs(s[i].warp - s[i - 1].warp)).toBeLessThan(0.25)
    }
  })

  it('dissolves tension gently when a guessed drop never comes', () => {
    const c = new Choreographer()
    const L = liveCopy()
    const A = { ...bus.anticip, kind: 'drop' as const, eta: 2, confidence: 0.6, strength: 0.8, build: 0.8 }
    for (let t = 0; t < 8; t += dt) c.update(L, A, dt, null)
    const peak = c.state.pull
    A.kind = 'none' as never
    A.eta = Infinity
    A.build = 0
    c.update(L, A, dt, null)
    expect(peak - c.state.pull).toBeLessThan(0.03)
    for (let t = 0; t < 8; t += dt) c.update(L, A, dt, null)
    expect(c.state.pull).toBeLessThan(0.05)
  })

  it('gives each song its own signature', () => {
    const sigs = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => JSON.stringify(songSignature(`spotify:track:${id}`))))
    expect(sigs.size).toBeGreaterThan(3)
  })
})

describe('hub look-ahead delay line', () => {
  it('delays audio by exactly the look-ahead and keeps byte counts', () => {
    const d = new DelayLine(0.001, 1000, 4) // 1 frame = 4 bytes
    const a = d.process(Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]))
    expect([...a]).toEqual([0, 0, 0, 0, 1, 2, 3, 4])
    const b = d.process(Buffer.from([9, 9, 9, 9]))
    expect([...b]).toEqual([5, 6, 7, 8])
    expect(new DelayLine(0).process(Buffer.from([1]))[0]).toBe(1)
  })
})

describe('end to end: hub analysis frames → look-ahead contour', () => {
  it('sees a riser-then-drop coming from the frame stream', async () => {
    const { FFT } = await import('../src/audio/dsp/fft')
    const { analyzeFrame, createFeatureContext, FRAME } = await import('../src/audio/dsp/features')
    const { contourFromFrame } = await import('../src/audio/dsp/anticipation')
    const sr = 44100
    const N = 4096
    const hop = 512
    const secs = 22
    const sig = new Float32Array(sr * secs)
    for (let i = 0; i < sig.length; i++) {
      const t = i / sr
      const groove = t < 8 ? 0.35 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-((t * 2) % 1) * 6) : 0
      const riser = t >= 8 && t < 14 ? 0.12 * Math.sin(2 * Math.PI * (800 + 400 * (t - 8)) * t) : 0
      const drop = t >= 14 ? 0.6 * Math.sin(2 * Math.PI * 50 * t) * (0.5 + 0.5 * Math.exp(-((t * 2) % 1) * 5)) + 0.08 * Math.sin(2 * Math.PI * 3000 * t) : 0
      sig[i] = groove + riser + drop + 0.02 * Math.sin(2 * Math.PI * 5000 * t)
    }
    const fft = new FFT(N)
    const ctx = createFeatureContext(sr, N)
    const re = new Float32Array(N)
    const im = new Float32Array(N)
    const mag = new Float32Array(N / 2)
    const out = new Float32Array(FRAME.LENGTH)
    const dec = new ContourDecimator(0.1)
    const pts: ContourPoint[] = []
    for (let end = N; end <= sig.length; end += hop) {
      const win = sig.slice(end - N, end)
      fft.magnitudes(win, re, im, mag)
      analyzeFrame(win, mag, ctx, out)
      dec.push(contourFromFrame(out, end / sr), pts)
    }
    // the listener is at 11 s; the hub holds 3 s more than they have heard (+1.5 s stream backlog)
    const heard = 11
    const window = pts.filter((p) => p.t > heard - 8 && p.t < heard + 4.5)
    const ev = nextEvent(detectEvents(window, heard - 0.5), heard)
    expect(ev?.kind).toBe('drop')
    expect(Math.abs(ev!.at - 14)).toBeLessThan(0.35)
  })
})

describe('pre-drop gap', () => {
  it('treats a short silence before a drop as the breath, not a stop', () => {
    const pts = contour([
      [20, -18, -30],
      [0.5, -80, -90],
      [10, -12, -14],
    ])
    const ev = detectEvents(pts)
    expect(ev.some((e) => e.kind === 'stop')).toBe(false)
    const drop = ev.find((e) => e.kind === 'drop')
    expect(drop && Math.abs(drop.at - 20.5)).toBeLessThan(0.3)
    expect(drop!.gap).toBeGreaterThan(0.3)
  })
})
