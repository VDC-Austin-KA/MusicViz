/**
 * AudioWorklet analyzer: mono-mixes input into a 4096-sample ring, and every 512 samples
 * (≈94 frames/s at 48 kHz) runs a Hann-windowed FFT + feature extraction, posting a
 * Float32Array frame (layout `FRAME`) to the main thread. Runs on the audio rendering thread.
 */
import { FFT } from '../dsp/fft'
import { FRAME, analyzeFrame, createFeatureContext } from '../dsp/features'

declare const sampleRate: number
declare function registerProcessor(name: string, ctor: unknown): void
declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor(options?: unknown)
}

const FFT_SIZE = 4096
const HOP = 512

class AnalyzerProcessor extends AudioWorkletProcessor {
  private ring = new Float32Array(FFT_SIZE)
  private write = 0
  private sinceHop = 0
  private linear = new Float32Array(FFT_SIZE)
  private re = new Float32Array(FFT_SIZE)
  private im = new Float32Array(FFT_SIZE)
  private mag = new Float32Array(FFT_SIZE / 2)
  private fft = new FFT(FFT_SIZE)
  private ctx = createFeatureContext(sampleRate, FFT_SIZE)
  private pool: Float32Array[] = []

  constructor() {
    super()
    this.port.onmessage = (e: MessageEvent) => {
      // main thread returns frames for reuse (zero-allocation steady state)
      if (e.data instanceof Float32Array && e.data.length === FRAME.LENGTH) this.pool.push(e.data)
    }
  }

  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0]
    if (!input || input.length === 0 || !input[0]) return true
    const n = input[0].length
    const chs = input.length
    for (let i = 0; i < n; i++) {
      let s = 0
      for (let c = 0; c < chs; c++) s += input[c][i]
      this.ring[this.write] = s / chs
      this.write = (this.write + 1) % FFT_SIZE
    }
    this.sinceHop += n
    if (this.sinceHop >= HOP) {
      this.sinceHop -= HOP
      // unroll ring into chronological order
      const w = this.write
      this.linear.set(this.ring.subarray(w), 0)
      this.linear.set(this.ring.subarray(0, w), FFT_SIZE - w)
      this.fft.magnitudes(this.linear, this.re, this.im, this.mag)
      const out = this.pool.pop() ?? new Float32Array(FRAME.LENGTH)
      analyzeFrame(this.linear, this.mag, this.ctx, out)
      this.port.postMessage(out, [out.buffer])
    }
    return true
  }
}

registerProcessor('viz-analyzer', AnalyzerProcessor)
