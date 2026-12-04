# Visual Style Guide — viz.ackerworks.com

Distilled from the 13 project reference stills (`IMG_0237`–`IMG_0249`) and all 30 items on the
Cosmos board [cosmos.so/keith77/viz](https://www.cosmos.so/keith77/viz) (26 videos watched start to
end via 10-frame full-length contact sheets, 3 animated loops, 1 still). Contact sheets live in the
project files at `style/board-sheets/`; item metadata in `style/board-items.json`.

## 1. The big idea: two worlds and the drop between them

The references split cleanly into two moods. The product should live in both and travel between
them with the music.

| | **World A: Ethereal / Cosmic** (project stills) | **World B: Psychedelic / Kaleidoscopic** (Cosmos board) |
|---|---|---|
| Feel | Weightless, emotional, deep space, liquid, slow breath | Ecstatic, hypnotic, ornamental, peak-time rave |
| Form | Fluid sims, ink in water, nebula volumes, soap film, watercolor petals | N-fold mirror symmetry, fractal zooms, tunnels, op-art rings, neon line work |
| Colour | Two or three analogous hues on near-black | Full spectral rainbow, cycling; primaries and neon |
| Edges | Soft, feathered, volumetric | Hard, glowing, outlined, chromatic-fringed |
| Motion | Drift, curl, slow fly-through | Infinite zoom, rotation, radial bursts, strobing |

**Rule:** quiet or low-energy passages sit in World A. Rising energy adds symmetry, saturation and
edge glow. A detected drop "cracks reality open" into World B, then it eases back. Board item C14
shows this exactly: a calm rainy street (the same frame as `IMG_0243`) bursts into a psychedelic
explosion of bubbles, coral and eyes, then returns to calm.

## 2. Palettes

Hexes were measured by median-cut quantising each reference (UI overlays masked out). Every palette
sits on a near-black base, so keep `#000`–`#0a0612` as the floor in almost every scene.

| Name | Source | Swatches |
|---|---|---|
| **Iridescent Film** | IMG_0237 | `#06041c` base · `#01b7e0` cyan · `#0484c3` deep cyan · `#6562ad` violet · magenta `#e040c8` · thin-film lime fringe `#9cff6a` |
| **Thermal** | IMG_0238 | `#502dbb` indigo · `#7734cb` violet · `#af3cb2` orchid · `#d14aa0` magenta · `#ed5885` coral · `#f38c7e` peach · `#fff4e0` hotspot |
| **Marbled Oil** | IMG_0239 | `#331c2f` · `#462123` oxblood · `#5d3b33` umber · ochre `#c8902a` · foil accents `#7cff6b` `#b070ff` |
| **Whiteout Mirror** | IMG_0240 | `#e2fbfd` ice white · `#b5d1c6` · `#3c4442` void · fringe `#1e6bff` / `#ff9a2e` |
| **Emerald Burst** | IMG_0241 | `#021801` · `#0a2d03` · `#296724` · `#7ab750` lime · `#f6ff9a` core · `#4fd6ff` edge |
| **Plasma Orb** | IMG_0242 | `#000000` · `#3a3279` · `#7368cc` · `#9b94e5` lavender · rim `#ff8a5c` |
| **Rain Noir** | IMG_0243 | `#04202b` · `#0b323a` · `#0e595f` teal · sodium `#ff9a3c` · brake red `#ff2a3a` |
| **Vortex Dusk** | IMG_0244 | `#452545` · `#693268` · `#7f457b` · `#c07fa7` · `#ece8d7` cream light |
| **Smoke Ink** | IMG_0245 | `#000000` · `#040016` · `#223a70` navy · `#8592c6` periwinkle · `#f2d6f0` pink-white |
| **Iris Watercolor** | IMG_0246 | `#4f346c` plum · `#a95798` · `#bc8ac8` orchid · `#9f415f` rose · `#ff7a3a` glow |
| **Violet Nebula** | IMG_0247 | `#09020f` · `#241038` · `#482051` · `#693d72` · `#a478a2` · ember `#ff9a6a` |
| **Rose Nebula** | IMG_0248 | `#250e19` · `#3c1928` · `#72374c` · `#9b5368` · `#d58498` · star `#fff2d8` |
| **Teal-Amber Nebula** | IMG_0249 | `#150a0e` · `#1d1e28` · `#545756` · `#738d7b` · amber `#ff9a40` |
| **Spectral** (World B) | Cosmos C1–C28 | cosine palette `0.5 + 0.5*cos(2π(t + [0, .33, .67]))`, hue-cycled; neon accents `#ff2bd6` `#00e5ff` `#fff200` `#39ff14` `#ff3b30` `#3a2bff` |
| **Pastel Candy** | C8, C16, C21 | `#f6c6ff` · `#b9f3ff` · `#fff3a8` · `#c4b5ff` · `#ffd1e8`, glossy white specular |

Colour rules:
- World A scenes use **one palette** at a time and drift hue by at most ±20° within it.
- World B scenes rotate the cosine palette continuously; on a beat they may step the phase.
- Never use mid-grey. Shadows go to the palette's darkest tone, never neutral.
- Highlights blow out to near-white with a tint (overexposure is part of the look; see IMG_0240, C7).

## 3. Scene families (every reference mapped)

| Family | References | Technique notes |
|---|---|---|
| **Iridescent fluid** | IMG_0237, IMG_0239, C16 | GPU stable-fluids or curl-noise advection; colour by thin-film interference (`hue = f(thickness)`), radial veins, dark "eye" holes |
| **Thermal noise field** | IMG_0238 | fbm noise → palette gradient map (Thermal); heavy per-pixel grain; white hotspots on peaks |
| **Mirror bloom (Rorschach)** | IMG_0240, C11, C20 | Mirror on the vertical (or horizontal) axis; domain-warped noise; organic black voids; blown highlights; contour outlines in gold (C20) |
| **Kaleidoscope burst** | IMG_0241, C1, C3, C9, C13, C21, C22 | Polar fold into N segments (6/8/12); light rays from the centre; gem and crystal facets with neon outlines (C1, C3); stained glass (C13) |
| **Cymatic orb** | IMG_0242 | Sphere or disc with interference ripple bands (moiré of two radial sines); lavender on pure black; rim light |
| **Reality break** | IMG_0243, C14 | Moody graded "real" layer that gets displaced and flooded with psychedelic content on the drop |
| **Vortex tunnel** | IMG_0244, C12, C17, C26, C28 | Polar-coordinate tunnel with extruded streaks or slit-scan bars; constant forward speed; rectangular Droste (C12); neon line maze (C17) |
| **Smoke and ink** | IMG_0245, IMG_0246 | Volumetric wisps (raymarched fbm or dye advection with high dissipation); watercolor petals with fine fibre lines and soft bleed |
| **Nebula fly-through** | IMG_0247, IMG_0248, IMG_0249 | Layered fbm volumes, camera dolly forward, starfield + bokeh sprites, dust particles |
| **Fractal zoom** | C0, C2, C5, C8 | Continuous Mandelbrot/Julia spiral zoom; orbit-trap colour; filament fans (C5); glossy candy blobs (C8) |
| **Op-art hypnosis** | C7, C18, C24, C27 | Concentric rings + radial spokes, rainbow bands, eye motifs, checker rings; scale breathing |
| **Dot and bead fields** | C4, C23, C11 | Halftone or bead lattices flowing outward from a mirror axis; each dot is a glowing sphere |
| **Neon tubes** | C6 | Glowing striped tubes spiralling; glare and light leaks; RGB light bands along the tube |
| **Chromatic starburst** | C15, C25 | Radial prism streaks that expand and contract with the music; feather spikes like a radial spectrum |
| **Cosmic portrait** | C19 | Out of scope for generation (figurative), but borrow its red/blue split, star glints and marbled swirl |
| **Glass rosette** | C10 | Phyllotaxis petals in glossy rainbow glass; almost no motion; brightness breathes with bass |
| **HUD overlay** | C29 | Equalizer vocabulary for a thin overlay layer: radial spectrum ring, mirrored waveform, glowing bars; neon pink/violet/cyan on black |

## 4. Motion language (measured)

Frame-difference analysis of the 26 videos (10 fps, 48×84 px):
- **Zero hard cuts in any reference.** Everything morphs. Scene changes must be continuous: feedback
  zoom, dissolve through bloom, or a domain-warp morph. Never a jump cut.
- Motion spans a wide range: median frame delta from **1.6** (C10, near-still) to **90** (C27, strobing).
  Use that range as the energy budget: quiet ≈ 2–15, groove ≈ 20–45, peak ≈ 50–90.
- Dominant moves: **forward infinite zoom / fly-through** (C0, C2, C8, C12, C17, C26, C28,
  IMG_0244, IMG_0248), **slow rotation** of symmetric forms, **breathing scale** (C15, C24),
  **radial expansion** from the centre (C4, C25).
- Symmetry: 6- and 8-fold radial, plus bilateral mirror. Centre-weighted compositions (portrait 9:16
  references); the app must also look right in landscape, so keep the focal point centred.
- Base motion is **autonomous**. Music modulates speed, scale and brightness on top; it does not
  replace the motion.

## 5. Texture and post-processing stack

Apply in this order:
1. **Feedback buffer**: previous frame, zoomed 1.002–1.02 and rotated slightly, mixed at 0.85–0.97.
   This creates the trails, smears and tunnel continuity seen in C2, C12, C16 and C26.
2. **Bloom**: strong, wide radius; threshold low in World B and higher in World A.
3. **Chromatic aberration**: radial RGB split, 0.5–1.5 px at rest, up to 6–10 px on hits (IMG_0240, C3, C15, C27).
4. **Film grain**: animated, 3–6% in World A; 10–18% for the Thermal family (IMG_0238).
5. **Vignette**: soft, to pull focus to the centre.
6. **Tone map** with filmic or ACES curve; allow highlight clipping to tinted white.
7. Optional: light leaks and lens glare (C6, C19), sparkle star glints (C19, nebulae).

Avoid flat vector fills, hard UI-looking shapes in the main canvas, and neutral grey.

## 6. Audio → visual mapping

What the references teach: most board clips are loops with music laid on top, but the few that
are truly reactive (C1, C10, C26) all do the same thing: **bass drives brightness and glow**, with
the visual response trailing the audio by **50–250 ms** (correlation up to +0.57). Geometry stays
smooth. So use smoothed envelopes, not raw jitter.

Envelope defaults: attack 20–40 ms, release 200–350 ms; adaptive normalisation per band
(rolling 8–10 s min/max).

| Audio feature | Band / detector | Drives |
|---|---|---|
| **Sub + bass** | 20–150 Hz | Global brightness and bloom strength; scale breathing (2–6% zoom pulse); fluid splat force; orb displacement amplitude; feedback zoom amount |
| **Beat / kick onset** | Spectral flux in the low band, with tempo tracking | One-shot hit: bloom flash, chromatic-aberration spike, radial shockwave ring, palette phase step (World B); kaleidoscope segment count may step on downbeats every 4 or 8 bars |
| **Low mids** | 150–500 Hz | Fluid vorticity, domain-warp amplitude, marbling turbulence, smoke billow |
| **Mids** | 500 Hz–2 kHz | Symmetry twist, petal and segment detail, hue drift speed, tunnel wall pattern speed |
| **Highs** | 2–16 kHz | Sparkle and star particles, grain amount, edge glow width, thin line shimmer, HUD overlay detail |
| **Energy** | RMS smoothed over 2–8 s | World A ↔ B blend; saturation; base motion speed (the motion budget in §4); camera fly speed |
| **Spectral centroid** | Brightness of the sound | Palette temperature: dark and warm for low centroid, bright and cool for high |
| **Drop / section change** | Energy jump over about 4 bars, or a long build followed by a bass return | The "reality break" transition into World B; scene family change via feedback morph |
| **Silence / breakdown** | Energy below threshold | Settle into World A: slow drift, grain up, saturation down, fewer particles |

Track-level hints from Spotify (genre, tempo, or user mood choice) can pick the starting palette
and family. Note that since 27 Nov 2024 Spotify no longer gives new apps access to the Audio
Features, Audio Analysis or Recommendations endpoints
([Spotify blog](https://developer.spotify.com/blog/2024-11-27-changes-to-the-web-api)), so all
reactivity above has to come from live analysis (an analyser node on the playing audio, or tab or
system capture), not from Spotify metadata.

## 7. Do and don't

Do:
- Keep a near-black floor and let colour glow out of it.
- Use symmetry and centre focus; let the eye fall into the middle.
- Morph everything; trails and feedback are the glue.
- Let bass make the whole image breathe and bloom.

Don't:
- Jump-cut between scenes.
- Shake geometry on every transient.
- Use more than one World A palette at once, or rainbow cycling in quiet passages.
- Copy figurative content (faces, portraits) from the references; borrow only colour and treatment.

## 8. Reference index

Project stills: 0237 iridescent fluid · 0238 thermal noise · 0239 marbled oil · 0240 mirror whiteout ·
0241 emerald kaleidoscope · 0242 cymatic orb · 0243 rain noir · 0244 vortex dusk · 0245 smoke ink ·
0246 iris watercolor · 0247 violet nebula · 0248 rose nebula · 0249 teal-amber nebula.

Cosmos board (C0–C29, board order): C0 magenta fractal spiral · C1 jewel kaleidoscope (reactive) ·
C2 rainbow fractal swirl · C3 prism crystal tunnel · C4 mirrored bead fields · C5 filament fractal ·
C6 neon tubes · C7 rainbow mirror rings · C8 pastel fractal zoom · C9 photo mandala · C10 glass rosette
(reactive) · C11 mirrored bead face · C12 rectangular Droste tunnel · C13 neon stained glass ·
C14 rain-street reality break · C15 chromatic starburst · C16 liquid rainbow marble · C17 neon maze
tunnel · C18 op-art eyes · C19 cosmic portrait · C20 lilac/gold mirror contours · C21 pastel hex
kaleidoscope · C22 8-point star loop · C23 dash-dot flower · C24 hypnotic eye · C25 feather burst ·
C26 warp-speed spiral (reactive) · C27 strobing checker kaleidoscope · C28 RGB stripe tunnel ·
C29 HUD equalizer pack.
