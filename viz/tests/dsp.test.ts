import { describe, expect, it } from 'vitest'
import { FFT } from '../src/audio/dsp/fft'
import { FRAME, analyzeFrame, createFeatureContext } from '../src/audio/dsp/features'
import { BeatTracker } from '../src/audio/dsp/beat'
import { FeatureProcessor } from '../src/audio/dsp/processor'
import { bus } from '../src/core/bus'
import { DEFAULT_TUNERS, cloneTuners } from '../src/core/tuners'

const SR = 48000
const N = 4096

function sine(freq: number, amp = 0.5): Float32Array {
  const x = new Float32Array(N)
  for (let i = 0; i < N; i++) x[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR)
  return x
}

function frameOf(time: Float32Array): Float32Array {
  const fft = new FFT(N)
  const re = new Float32Array(N)
  const im = new Float32Array(N)
  const mag = new Float32Array(N / 2)
  fft.magnitudes(time, re, im, mag)
  return analyzeFrame(time, mag, createFeatureContext(SR, N), new Float32Array(FRAME.LENGTH))
}

describe('FFT', () => {
  it('puts a sine peak in the right bin', () => {
    const fft = new FFT(N)
    const re = new Float32Array(N)
    const im = new Float32Array(N)
    const mag = new Float32Array(N / 2)
    fft.magnitudes(sine(1000), re, im, mag)
    let peak = 0
    for (let i = 1; i < mag.length; i++) if (mag[i] > mag[peak]) peak = i
    expect(Math.abs(peak * (SR / N) - 1000)).toBeLessThan(SR / N)
  })
  it('rejects non power-of-two sizes', () => {
    expect(() => new FFT(1000)).toThrow()
  })
})

describe('band isolation', () => {
  it('routes a 40 Hz tone to sub and a 5 kHz tone to high', () => {
    const low = frameOf(sine(40))
    expect(low[FRAME.SUB]).toBeGreaterThan(low[FRAME.BASS] * 3)
    const high = frameOf(sine(5000))
    expect(high[FRAME.HIGH]).toBeGreaterThan(high[FRAME.MID] * 3)
    expect(high[FRAME.HIGH]).toBeGreaterThan(high[FRAME.SUB] * 3)
  })
})

describe('BeatTracker', () => {
  it('locks onto a 128 BPM onset train', () => {
    const rate = SR / 512
    const bt = new BeatTracker(rate)
    const period = 60 / 128
    let t = 0
    let next = 0
    for (let i = 0; i < rate * 12; i++) {
      const onset = t >= next
      if (onset) next += period
      bt.push(onset ? 1 : 0.02, onset, 1 / rate)
      t += 1 / rate
    }
    expect(Math.abs(bt.bpm - 128)).toBeLessThan(3)
  })
})

describe('silence arrest', () => {
  it('drops the visuals within 2 frames of sudden silence', () => {
    const dt = 512 / SR
    const p = new FeatureProcessor(SR / 512)
    const live = structuredClone(bus.live)
    const tuners = cloneTuners(DEFAULT_TUNERS)
    const loud = frameOf(sine(80, 0.8))
    const quiet = frameOf(new Float32Array(N))
    for (let i = 0; i < 300; i++) p.process(loud.slice(), dt, tuners, live)
    expect(live.silenceGate).toBeLessThan(0.5)
    p.process(quiet.slice(), dt, tuners, live)
    p.process(quiet.slice(), dt, tuners, live)
    expect(live.silenceGate).toBeGreaterThan(0.5)
  })
})
