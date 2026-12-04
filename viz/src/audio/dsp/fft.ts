/** In-place iterative radix-2 complex FFT with precomputed twiddles and bit reversal. Pure. */
export class FFT {
  readonly size: number
  private readonly cos: Float32Array
  private readonly sin: Float32Array
  private readonly rev: Uint32Array
  readonly window: Float32Array

  constructor(size: number) {
    if ((size & (size - 1)) !== 0 || size < 2) throw new Error('FFT size must be a power of two')
    this.size = size
    this.cos = new Float32Array(size / 2)
    this.sin = new Float32Array(size / 2)
    for (let i = 0; i < size / 2; i++) {
      this.cos[i] = Math.cos((-2 * Math.PI * i) / size)
      this.sin[i] = Math.sin((-2 * Math.PI * i) / size)
    }
    this.rev = new Uint32Array(size)
    const bits = Math.log2(size)
    for (let i = 0; i < size; i++) {
      let r = 0
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b)
      this.rev[i] = r
    }
    this.window = new Float32Array(size)
    for (let i = 0; i < size; i++) this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1))
  }

  /** Transform (re, im) in place. */
  transform(re: Float32Array, im: Float32Array): void {
    const n = this.size
    for (let i = 0; i < n; i++) {
      const j = this.rev[i]
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t
        t = im[i]; im[i] = im[j]; im[j] = t
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1
      const step = n / len
      for (let i = 0; i < n; i += len) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const wr = this.cos[k]
          const wi = this.sin[k]
          const a = i + j
          const b = a + half
          const xr = re[b] * wr - im[b] * wi
          const xi = re[b] * wi + im[b] * wr
          re[b] = re[a] - xr
          im[b] = im[a] - xi
          re[a] += xr
          im[a] += xi
        }
      }
    }
  }

  /**
   * Windowed magnitude spectrum of a real signal. `out` must have length size/2.
   * Magnitudes are normalized so a full-scale sine reads ≈1.
   */
  magnitudes(signal: Float32Array, re: Float32Array, im: Float32Array, out: Float32Array): void {
    const n = this.size
    for (let i = 0; i < n; i++) {
      re[i] = signal[i] * this.window[i]
      im[i] = 0
    }
    this.transform(re, im)
    const scale = 4 / n // 2/N for one-sided, ×2 for Hann coherent gain
    for (let i = 0; i < n / 2; i++) out[i] = Math.hypot(re[i], im[i]) * scale
  }
}
