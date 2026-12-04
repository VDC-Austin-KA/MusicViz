/**
 * Palettes distilled from the keith77/viz reference board. Each palette is four HDR-friendly
 * linear-ish sRGB stops: [deep shadow, primary, secondary, highlight].
 */
export type RGB = [number, number, number]
export interface Palette {
  name: string
  stops: [RGB, RGB, RGB, RGB]
}

const hex = (h: string): RGB => {
  const n = parseInt(h.replace('#', ''), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export const PALETTES: Palette[] = [
  // Measured palettes from docs/STYLE.md §2 — [near-black floor, primary, secondary, tinted highlight]
  { name: 'Iridescent Film', stops: [hex('#06041c'), hex('#01b7e0'), hex('#e040c8'), hex('#c8fff0')] },
  { name: 'Thermal', stops: [hex('#1a0a50'), hex('#7734cb'), hex('#ed5885'), hex('#fff4e0')] },
  { name: 'Marbled Oil', stops: [hex('#140a10'), hex('#5d3b33'), hex('#c8902a'), hex('#b070ff')] },
  { name: 'Whiteout Mirror', stops: [hex('#0a0e0e'), hex('#1e6bff'), hex('#ff9a2e'), hex('#e2fbfd')] },
  { name: 'Emerald Burst', stops: [hex('#021801'), hex('#296724'), hex('#7ab750'), hex('#f6ff9a')] },
  { name: 'Plasma Orb', stops: [hex('#000000'), hex('#3a3279'), hex('#7368cc'), hex('#ffb08a')] },
  { name: 'Rain Noir', stops: [hex('#020c10'), hex('#0e595f'), hex('#ff9a3c'), hex('#ff2a3a')] },
  { name: 'Vortex Dusk', stops: [hex('#1a0c1a'), hex('#693268'), hex('#c07fa7'), hex('#ece8d7')] },
  { name: 'Smoke Ink', stops: [hex('#000000'), hex('#223a70'), hex('#8592c6'), hex('#f2d6f0')] },
  { name: 'Iris Watercolor', stops: [hex('#140a20'), hex('#4f346c'), hex('#a95798'), hex('#ff7a3a')] },
  { name: 'Violet Nebula', stops: [hex('#09020f'), hex('#482051'), hex('#a478a2'), hex('#ff9a6a')] },
  { name: 'Rose Nebula', stops: [hex('#0a040a'), hex('#72374c'), hex('#d58498'), hex('#fff2d8')] },
  { name: 'Teal-Amber Nebula', stops: [hex('#07050a'), hex('#1d3a3a'), hex('#738d7b'), hex('#ff9a40')] },
  { name: 'Pastel Candy', stops: [hex('#140f1c'), hex('#c4b5ff'), hex('#f6c6ff'), hex('#fff3a8')] },
  // World B: stops are neon anchors; shaders switch to a hue-cycled cosine palette when SPECTRAL.
  { name: 'Spectral', stops: [hex('#05020a'), hex('#00e5ff'), hex('#ff2bd6'), hex('#fff200')] },
]

export const SPECTRAL_INDEX = PALETTES.length - 1
export const PALETTE_AUTO = -2
export const PALETTE_ALBUM = -1

/** Convert sRGB stop to linear for shader use. */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

/**
 * Extract a 4-stop palette from RGBA pixel data using a small k-means, weighting saturated
 * pixels more so album art yields vivid stops. Pure — used for album-art palettes.
 */
export function extractPalette(rgba: Uint8ClampedArray, k = 4, iterations = 8): [RGB, RGB, RGB, RGB] {
  const pts: { c: RGB; w: number }[] = []
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue
    const c: RGB = [rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255]
    const mx = Math.max(...c)
    const mn = Math.min(...c)
    const sat = mx === 0 ? 0 : (mx - mn) / mx
    pts.push({ c, w: 0.25 + sat * 1.5 + mx * 0.25 })
  }
  if (pts.length === 0) return PALETTES[0].stops
  // init centroids by luminance quantiles for determinism
  const lum = (c: RGB) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
  const sorted = [...pts].sort((a, b) => lum(a.c) - lum(b.c))
  let cents: RGB[] = Array.from({ length: k }, (_, i) => [...sorted[Math.floor(((i + 0.5) / k) * (sorted.length - 1))].c] as RGB)
  for (let it = 0; it < iterations; it++) {
    const acc = cents.map(() => [0, 0, 0, 0])
    for (const p of pts) {
      let best = 0
      let bd = Infinity
      for (let j = 0; j < k; j++) {
        const d = (p.c[0] - cents[j][0]) ** 2 + (p.c[1] - cents[j][1]) ** 2 + (p.c[2] - cents[j][2]) ** 2
        if (d < bd) { bd = d; best = j }
      }
      const a = acc[best]
      a[0] += p.c[0] * p.w; a[1] += p.c[1] * p.w; a[2] += p.c[2] * p.w; a[3] += p.w
    }
    cents = cents.map((c, j) => (acc[j][3] > 0 ? [acc[j][0] / acc[j][3], acc[j][1] / acc[j][3], acc[j][2] / acc[j][3]] : c)) as RGB[]
  }
  cents.sort((a, b) => lum(a) - lum(b))
  // Deepen the shadow stop and lift the highlight so scenes keep contrast.
  const [d, p, s, h] = cents
  const shadow: RGB = [d[0] * 0.25, d[1] * 0.25, d[2] * 0.25]
  const high: RGB = [Math.min(1, h[0] * 1.15 + 0.05), Math.min(1, h[1] * 1.15 + 0.05), Math.min(1, h[2] * 1.15 + 0.05)]
  return [shadow, p, s, high]
}
