# Visual Style Guide — viz.ackerworks.com

Distilled from KA's 7 uploaded videos (U1–U7), the 13 project reference stills
(`IMG_0237`–`IMG_0249`) and all 30 items on the Cosmos board
[cosmos.so/keith77/viz](https://www.cosmos.so/keith77/viz) (every video watched start to end via
10-frame full-length contact sheets).

**How to use the references:** they show the *visual output* to aim for, not material to copy.
None of them react to music. The method for making each look music-reactive is in §6.

Contact sheets live in the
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
| **Hex lattice vortex** | U4 | 3D surface of hexagonal cells with iridescent glints (reds, silvers, rainbow foil), undulating and twisting into a vortex |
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

## 6. Making it music-reactive (our method)

The references are **pre-rendered loops with no music sync**. Treat them only as the look to
hit. Reactivity is ours to design. The method: every scene is a procedural shader whose look
comes from a small set of **levers** (named parameters). The audio engine produces a few smoothed
**signals**, and a modulation matrix wires signals to levers with a depth and a curve. When the
music is silent, each scene still runs on its own clock and looks like the reference.

### 6.1 Signals (from live audio, AudioWorklet FFT)

| Signal | How it's computed | Character |
|---|---|---|
| `bass` | 20–150 Hz energy, adaptive-normalised (rolling 8–10 s min/max), attack 20–40 ms, release 200–350 ms | Body, pressure |
| `lowMid` | 150–500 Hz, same envelope | Warmth, swell |
| `mid` | 500 Hz–2 kHz | Melody, vocals |
| `high` | 2–16 kHz, faster release (~120 ms) | Air, shimmer |
| `beat` | Low-band spectral-flux onset with tempo tracking; a 0→1 impulse decaying over ~250 ms | Hits |
| `beatPhase` | 0–1 ramp across each beat, plus `bar` counter | Lets motion lock to tempo |
| `energy` | RMS smoothed over 2–8 s | Section intensity |
| `centroid` | Spectral centroid, normalised | Brightness of the sound |
| `drop` | Fires when `energy` jumps sharply after a build (≥ 4 bars of rising energy, then a bass return) | Big moments |
| `silence` | `energy` below threshold for > 1 s | Breakdowns |

### 6.2 Universal wiring (applies to every scene)

| Signal | Lever | Depth / curve |
|---|---|---|
| `bass` | exposure + bloom strength | +0 to +60%, ease-out curve |
| `bass` | scale breathing (camera zoom pulse) | 2–6% |
| `beat` | bloom flash, chromatic-aberration spike, radial shockwave ring | CA 1 px → 6–10 px, then decay |
| `beatPhase` | rotation and zoom speed lock | Zoom/rotate in whole-beat increments so motion feels on tempo |
| `high` | grain amount, sparkle particles, edge-glow width | grain 3% → 8% |
| `energy` | base motion speed (the motion budget in §4), saturation, World A↔B blend | Quiet 2–15 · groove 20–45 · peak 50–90 frame-delta |
| `centroid` | palette temperature | Warm/dark for low, cool/bright for high |
| `drop` | "reality break" transition to World B or to the next scene, via feedback morph | 1–2 bars |
| `silence` | settle: drift slows, saturation drops, grain rises | Over 2–4 s |

### 6.3 Scene levers (KA's seven uploaded videos as the first seven scenes)

| Scene (look target) | Autonomous base motion | Levers and their signals |
|---|---|---|
| **Thermal void fluid** (U1, IMG_0238) | Domain-warped fbm drifts; Thermal palette gradient map; heavy grain | `bass` → a black void tears open in the centre and swallows the heat (void radius); `beat` → dye splats at hot spots; `lowMid` → warp turbulence; `high` → grain and white hotspot count |
| **Neon 8-point star** (U2, C22) | Hard-edge star stripes scroll outward, colours cycle | `beatPhase` → stripe scroll locked to tempo (one band per beat); `beat` → palette step; `mid` → star twist; `energy` → number of points (8 → 12 → 16 on bar lines) |
| **Op-art checker tunnel** (U3, C27) | Checker rings and spokes zoom inward | `bass` → zoom speed surge; `beat` → ring/spoke mode flip and RGB-split spike; `high` → checker frequency; `energy` → strobe intensity (capped for photosensitivity) |
| **Hex lattice vortex** (U4) | 3D hex-cell surface slowly undulating, iridescent cells | `bass` → wave height across the surface; `mid` → twist into vortex; `high` → per-cell glint; `beat` → ripple ring travelling across the cells |
| **Rain-street reality break** (U5, C14, IMG_0243) | Moody Rain Noir layer: slow parallax, wet reflections streak | `energy` and `drop` → psychedelic layer floods in through a displacement crack, then recedes; `bass` → reflection streak length; `high` → rain sparkle |
| **Bead mandala** (U6, C23) | Dash-dot flower rotates; dots flow outward | `mid` → petal count; `bass` → dot size and glow; `beatPhase` → rotation step per beat; `high` → dot colour scatter |
| **Iridescent film** (U7, IMG_0237) | Soap-film fluid swirls; thin-film hue from thickness | `bass` → film thickness swing (hue bands slide); `beat` → splat with a dark eye; `lowMid` → vorticity; `high` → fine vein detail |

The other scene families in §3 follow the same pattern: pick 4–6 levers that define the look, keep
a base clock running, and wire them with the universal table plus 2–3 scene-specific mappings.

### 6.4 Rules for good reactivity
- Envelopes, never raw FFT values. Nothing should flicker at frame rate.
- One strong mapping per signal per scene; stacking many weak ones reads as noise.
- Lock big motion to `beatPhase` so it lands on the beat, and keep small motion free-running.
- Reserve the largest changes (scene change, World B) for `drop`, so they stay special.
- Cap flash rate and luminance swing (≤ 3 large flashes per second) for photosensitive viewers.

Spotify note: since 27 Nov 2024 new apps cannot use Spotify's Audio Features, Audio Analysis or
Recommendations endpoints
([Spotify blog](https://developer.spotify.com/blog/2024-11-27-changes-to-the-web-api)), so every
signal above comes from live analysis of the playing audio.

## 7. Do and don't

Do:
- Keep a near-black floor and let colour glow out of it.
- Use symmetry and centre focus; let the eye fall into the middle.
- Morph everything; trails and feedback are the glue.
- Let bass make the whole image breathe and bloom.
- Keep every scene beautiful with no audio at all; music adds to it.

Don't:
- Jump-cut between scenes.
- Shake geometry on every transient.
- Use more than one World A palette at once, or rainbow cycling in quiet passages.
- Copy figurative content (faces, portraits) from the references; borrow only colour and treatment.

## 8. Reference index

Uploaded videos (project files `uploads/hearth/`): U1 `408c5595` thermal void fluid · U2 `42e78285`
neon 8-point star (= C22) · U3 `80589ea2` op-art checker tunnel (= C27) · U4 `97e48682` hex lattice
vortex · U5 `c761e9c7` rain-street reality break (= C14) · U6 `d0a82c6d` bead mandala (= C23) ·
U7 `fe9c22a7` iridescent film (source of IMG_0237).

Project stills: 0237 iridescent fluid · 0238 thermal noise · 0239 marbled oil · 0240 mirror whiteout ·
0241 emerald kaleidoscope · 0242 cymatic orb · 0243 rain noir · 0244 vortex dusk · 0245 smoke ink ·
0246 iris watercolor · 0247 violet nebula · 0248 rose nebula · 0249 teal-amber nebula.

Cosmos board (C0–C29, board order): C0 magenta fractal spiral · C1 jewel kaleidoscope ·
C2 rainbow fractal swirl · C3 prism crystal tunnel · C4 mirrored bead fields · C5 filament fractal ·
C6 neon tubes · C7 rainbow mirror rings · C8 pastel fractal zoom · C9 photo mandala · C10 glass rosette · C11 mirrored bead face · C12 rectangular Droste tunnel · C13 neon stained glass ·
C14 rain-street reality break · C15 chromatic starburst · C16 liquid rainbow marble · C17 neon maze
tunnel · C18 op-art eyes · C19 cosmic portrait · C20 lilac/gold mirror contours · C21 pastel hex
kaleidoscope · C22 8-point star loop · C23 dash-dot flower · C24 hypnotic eye · C25 feather burst ·
C26 warp-speed spiral · C27 strobing checker kaleidoscope · C28 RGB stripe tunnel ·
C29 HUD equalizer pack.
