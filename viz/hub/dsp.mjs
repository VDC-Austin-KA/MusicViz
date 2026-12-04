// src/audio/dsp/fft.ts
/** In-place iterative radix-2 complex FFT with precomputed twiddles and bit reversal. Pure. */
var FFT = class {
	size;
	cos;
	sin;
	rev;
	window;
	constructor(size) {
		if ((size & size - 1) !== 0 || size < 2) throw new Error("FFT size must be a power of two");
		this.size = size;
		this.cos = new Float32Array(size / 2);
		this.sin = new Float32Array(size / 2);
		for (let i = 0; i < size / 2; i++) {
			this.cos[i] = Math.cos(-2 * Math.PI * i / size);
			this.sin[i] = Math.sin(-2 * Math.PI * i / size);
		}
		this.rev = new Uint32Array(size);
		const bits = Math.log2(size);
		for (let i = 0; i < size; i++) {
			let r = 0;
			for (let b = 0; b < bits; b++) r |= (i >> b & 1) << bits - 1 - b;
			this.rev[i] = r;
		}
		this.window = new Float32Array(size);
		for (let i = 0; i < size; i++) this.window[i] = .5 - .5 * Math.cos(2 * Math.PI * i / (size - 1));
	}
	/** Transform (re, im) in place. */
	transform(re, im) {
		const n = this.size;
		for (let i = 0; i < n; i++) {
			const j = this.rev[i];
			if (j > i) {
				let t = re[i];
				re[i] = re[j];
				re[j] = t;
				t = im[i];
				im[i] = im[j];
				im[j] = t;
			}
		}
		for (let len = 2; len <= n; len <<= 1) {
			const half = len >> 1;
			const step = n / len;
			for (let i = 0; i < n; i += len) for (let j = 0, k = 0; j < half; j++, k += step) {
				const wr = this.cos[k];
				const wi = this.sin[k];
				const a = i + j;
				const b = a + half;
				const xr = re[b] * wr - im[b] * wi;
				const xi = re[b] * wi + im[b] * wr;
				re[b] = re[a] - xr;
				im[b] = im[a] - xi;
				re[a] += xr;
				im[a] += xi;
			}
		}
	}
	/**
	* Windowed magnitude spectrum of a real signal. `out` must have length size/2.
	* Magnitudes are normalized so a full-scale sine reads ≈1.
	*/
	magnitudes(signal, re, im, out) {
		const n = this.size;
		for (let i = 0; i < n; i++) {
			re[i] = signal[i] * this.window[i];
			im[i] = 0;
		}
		this.transform(re, im);
		const scale = 4 / n;
		for (let i = 0; i < n / 2; i++) out[i] = Math.hypot(re[i], im[i]) * scale;
	}
};
// src/audio/dsp/features.ts
/**
* Per-frame spectral feature extraction (pure). Runs inside the AudioWorklet and in tests.
*/
const FRAME = {
	SUB: 0,
	BASS: 1,
	MID: 2,
	HIGH: 3,
	RMS: 4,
	PEAK: 5,
	FLUX: 6,
	BASS_FLUX: 7,
	HIGH_FLUX: 8,
	CENTROID: 9,
	PITCH_HZ: 10,
	PITCH_CONF: 11,
	CHROMA: 12,
	SPECTRUM: 24,
	LENGTH: 88
};
const SPECTRUM_BINS = 64;
const BAND_EDGES = {
	sub: [20, 60],
	bass: [60, 250],
	mid: [250, 2e3],
	high: [2e3, 16e3]
};
function createFeatureContext(sampleRate, fftSize) {
	const half = fftSize / 2;
	const binHz = sampleRate / fftSize;
	const specEdges = /* @__PURE__ */ new Uint16Array(65);
	const fLo = 25;
	const fHi = Math.min(16e3, sampleRate / 2 - binHz);
	for (let i = 0; i <= 64; i++) {
		const f = fLo * Math.pow(fHi / fLo, i / 64);
		specEdges[i] = Math.max(1, Math.min(half - 1, Math.round(f / binHz)));
	}
	for (let i = 1; i <= 64; i++) if (specEdges[i] <= specEdges[i - 1]) specEdges[i] = Math.min(half - 1, specEdges[i - 1] + 1);
	const binPitchClass = new Int8Array(half).fill(-1);
	for (let i = 1; i < half; i++) {
		const f = i * binHz;
		if (f < 60 || f > 5e3) continue;
		const midi = 69 + 12 * Math.log2(f / 440);
		binPitchClass[i] = (Math.round(midi) % 12 + 12) % 12;
	}
	return {
		sampleRate,
		fftSize,
		prevMag: new Float32Array(half),
		specEdges,
		binPitchClass,
		hps: new Float32Array(half)
	};
}
function bandRms(mag, binHz, lo, hi) {
	const a = Math.max(1, Math.floor(lo / binHz));
	const b = Math.min(mag.length - 1, Math.ceil(hi / binHz));
	let s = 0;
	for (let i = a; i <= b; i++) s += mag[i] * mag[i];
	return Math.sqrt(s / Math.max(1, b - a + 1)) * Math.sqrt(b - a + 1);
}
/**
* Harmonic Product Spectrum pitch estimate between 70 Hz and 1400 Hz with parabolic refinement.
* Returns [hz, confidence].
*/
function hpsPitch(mag, sampleRate, fftSize, scratch) {
	const binHz = sampleRate / fftSize;
	const lo = Math.max(2, Math.floor(70 / binHz));
	const hi = Math.min(Math.floor(mag.length / 4) - 1, Math.ceil(1400 / binHz));
	let best = -1;
	let bestV = 0;
	let total = 0;
	for (let i = lo; i <= hi; i++) {
		const v = mag[i] * mag[i * 2] * mag[i * 3] * (.5 + mag[i * 4]);
		scratch[i] = v;
		total += v;
		if (v > bestV) {
			bestV = v;
			best = i;
		}
	}
	if (best < 0 || bestV <= 1e-12) return [0, 0];
	const half = Math.round(best / 2);
	if (half >= lo && scratch[half] > bestV * .35) best = half;
	const y0 = scratch[best - 1] ?? 0;
	const y1 = scratch[best];
	const y2 = scratch[best + 1] ?? 0;
	const denom = y0 - 2 * y1 + y2;
	const delta = denom !== 0 ? Math.max(-.5, Math.min(.5, .5 * (y0 - y2) / denom)) : 0;
	const hz = (best + delta) * binHz;
	const mean = total / (hi - lo + 1);
	return [hz, Math.max(0, Math.min(1, (y1 / (mean + 1e-12) - 3) / 30))];
}
/** Analyze one frame. `time` is the most recent fftSize samples; `mag` is its magnitude spectrum. */
function analyzeFrame(time, mag, ctx, out) {
	const binHz = ctx.sampleRate / ctx.fftSize;
	out[FRAME.SUB] = bandRms(mag, binHz, BAND_EDGES.sub[0], BAND_EDGES.sub[1]);
	out[FRAME.BASS] = bandRms(mag, binHz, BAND_EDGES.bass[0], BAND_EDGES.bass[1]);
	out[FRAME.MID] = bandRms(mag, binHz, BAND_EDGES.mid[0], BAND_EDGES.mid[1]);
	out[FRAME.HIGH] = bandRms(mag, binHz, BAND_EDGES.high[0], BAND_EDGES.high[1]);
	const tail = Math.min(time.length, 1024);
	let s = 0;
	let pk = 0;
	for (let i = time.length - tail; i < time.length; i++) {
		const v = time[i];
		s += v * v;
		const a = v < 0 ? -v : v;
		if (a > pk) pk = a;
	}
	out[FRAME.RMS] = Math.sqrt(s / tail);
	out[FRAME.PEAK] = pk;
	const prev = ctx.prevMag;
	let flux = 0;
	let bassFlux = 0;
	let highFlux = 0;
	let num = 0;
	let den = 0;
	const bassHi = Math.ceil(250 / binHz);
	const highLo = Math.floor(2e3 / binHz);
	for (let i = 1; i < mag.length; i++) {
		const m = Math.log1p(mag[i] * 100);
		const d = m - prev[i];
		if (d > 0) {
			flux += d;
			if (i <= bassHi) bassFlux += d;
			else if (i >= highLo) highFlux += d;
		}
		prev[i] = m;
		num += i * binHz * mag[i];
		den += mag[i];
	}
	out[FRAME.FLUX] = flux / mag.length;
	out[FRAME.BASS_FLUX] = bassFlux / Math.max(1, bassHi);
	out[FRAME.HIGH_FLUX] = highFlux / Math.max(1, mag.length - highLo);
	out[FRAME.CENTROID] = den > 1e-9 ? num / den : 0;
	const [hz, conf] = hpsPitch(mag, ctx.sampleRate, ctx.fftSize, ctx.hps);
	out[FRAME.PITCH_HZ] = hz;
	out[FRAME.PITCH_CONF] = conf;
	for (let c = 0; c < 12; c++) out[FRAME.CHROMA + c] = 0;
	for (let i = 1; i < mag.length; i++) {
		const pc = ctx.binPitchClass[i];
		if (pc >= 0) out[FRAME.CHROMA + pc] += mag[i] * mag[i];
	}
	let cmax = 1e-12;
	for (let c = 0; c < 12; c++) cmax = Math.max(cmax, out[FRAME.CHROMA + c]);
	for (let c = 0; c < 12; c++) out[FRAME.CHROMA + c] /= cmax;
	for (let b = 0; b < 64; b++) {
		const a = ctx.specEdges[b];
		const e = Math.max(a + 1, ctx.specEdges[b + 1]);
		let m = 0;
		for (let i = a; i < e; i++) if (mag[i] > m) m = mag[i];
		const db = 20 * Math.log10(m + 1e-9);
		out[FRAME.SPECTRUM + b] = Math.max(0, Math.min(1, (db + 80) / 70));
	}
	return out;
}
export { FFT, FRAME, SPECTRUM_BINS, analyzeFrame, createFeatureContext };
