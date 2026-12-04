# Video analysis → scene bible

KA's seven uploaded videos are the foundation for scenes 1–7. They are **look targets, not literal
references, and none of them react to music** (confirmed below: their soundtracks do not drive the
picture). This document measures what each video *does*, then defines our own method for making
that look move with music. Scenes 8–20 follow the same method, grounded in `STYLE.md` (§3 scene
families, §6 reactivity).

## Method

`scripts/analyze_video.py` (numpy + ffmpeg only) decodes every frame at 20 fps / 128 px wide and
measures, across the **full length** of each clip:

- **Frame delta** — mean absolute luminance change per frame (0–255). STYLE.md's motion budget uses
  the same unit (quiet 2–15, groove 20–45, peak 50–90).
- **Optical flow** — vectorised 8 px block matching (±4 px search), decomposed into **radial**
  (+ = expanding out of the centre / flying forward), **tangential** (+ = clockwise) and mean
  direction, reported in source pixels per second.
- **Colour** — 6-colour k-means palette with shares, saturation, dark/highlight fractions, hue
  histogram and **hue drift** (°/s of the saturation-weighted mean hue).
- **Symmetry** — left/right and top/bottom mirror scores and rotational n-fold scores (2–12) from a
  polar resample (1.0 = perfect).
- **Cuts and loops** — hard cuts (frame delta > 4× median) and loop period from frame
  self-similarity.
- **Audio coupling** (the 4 clips with soundtracks) — cross-correlation of sub-bass / low-mid / mid /
  high / RMS / flux envelopes against brightness, motion, flow speed and radial flow at ±600 ms.

Raw results: `docs/video-analysis/V*.json`; 8-frame strips across each full clip:
`docs/video-analysis/V*-strip.jpg`. Note: these are measurements of frames; the clips were not
watched as video.

## Findings at a glance

| # | Look | Frame Δ | Flow (px/s) | Radial / tangential | Hue drift | Symmetry | Dark | Sat |
|---|---|---|---|---|---|---|---|---|
| V1 | Thermal fluid eaten by black voids | **5.6** (quiet) | 49 (p90 106) | ±25 / +6 (slow CW curl) | 2°/s | none | 9% | 0.71 |
| V2 | Neon 8-point star, nested chevrons | **58.5** (peak) | 353 | **+249 out** / 0 | **284°/s** | mirror 0.96, 4-fold 0.94 | 27% | 0.75 |
| V3 | Rainbow checker / spoke tunnel | **73.5** (peak) | 694 | **+399 out** / ±70 oscillating | **356°/s** | 2-fold 0.98, 6-fold 0.86 | 33% | 0.88 |
| V4 | Iridescent hex-cell lattice vortex | 15.1 (groove-low) | 90 | +3 / +1 (undulation, no travel) | 73°/s | none | 23% | 0.47 |
| V5 | Rain street → psychedelic burst | 10.7 | 109 | **+85 out** (dolly) / −16 (CCW roll) | 30°/s | none | 18% | 0.65 |
| V6 | Bead / dot mandala | **54.6** (peak) | 265 | +64 out / ±8 | 183°/s | mirror 0.94, 6-fold 0.76 | **45%** | 0.72 |
| V7 | Iridescent soap-film fluid | **5.8** (quiet) | 74 | +8 / −3, drift left 11 px/s | 18°/s | radial veining (12-fold 0.65) | 12% | 0.62 |

Measured palettes (k-means, by share):

- V1 `#5028b6` `#de4974` `#a836a6` `#752562` `#230b26` `#ed9074`
- V2 `#130e0a` `#5c3d1b` `#2e9598` `#c2a228` `#dcd5d5` `#bf1f59` (plus rapid full-spectrum cycling)
- V3 `#06030e` `#072dd8` `#f20c42` `#1fd960` `#deae3e` `#7d1a2d` (pure RGB primaries on black)
- V4 `#110d0f` `#37221c` `#313748` `#645344` `#5a7085` `#a1a596` (metallic; iridescence in highlights)
- V5 `#141417` `#062e3d` `#452725` `#095570` `#544052` `#a55a5d` (teal noir; bursts add magenta/orange)
- V6 `#060705` `#361c0e` `#7a4424` `#1d4230` `#c7ac56` `#4c868c` (gold / teal / rust dots on black)
- V7 `#dba3e6` `#209fc3` `#0f0c2e` `#1b498c` `#83b9c9` `#8766bf` (lilac, cyan, navy)

### What the numbers say

1. **Two speed classes.** V1, V7 (Δ≈6) and V4, V5 (Δ≈11–15) are slow, fluid, drifting. V2, V3, V6
   (Δ 55–74) are relentless radial expansion with extreme hue cycling (180–356°/s). They are the
   STYLE.md World A / World B split, measured.
2. **Radial expansion is the dominant move** of every fast clip (+64 to +399 px/s outward, near-zero
   net rotation). V3's tangential flow oscillates ±70 px/s: it twists back and forth rather than
   spinning.
3. **No hard cuts in any clip.** V3 morphs between a "spiky" and a "ringed" state on a ~7.5 s cycle;
   V5 floods from noir street to psychedelic burst and back (twice in 8.8 s); V4 loops on 4.95 s.
4. **Strict symmetry only in the kaleidoscopic clips** (V2 4/8-fold + mirror, V3 6-fold, V6 6-fold
   + mirror). The fluid clips have none: they read as organic.
5. **Darkness is structural.** 18–45% of pixels sit below 8% luminance in five of seven clips. The
   black is part of the design (voids, gaps between dots, tunnel core).
6. **Not music-reactive.** Across V3, V4, V5, V7 the strongest audio↔picture correlations are
   |r| ≤ 0.29 at inconsistent lags, except one V5 value (mid vs brightness r = −0.51), which lines up
   with its scripted bursts rather than with beats. Detected soundtrack periodicities (16–55 BPM)
   don't show up in the picture. So the reactivity has to be designed — which is the point of the
   rest of this document.

## Our reactivity method

Each scene keeps an **autonomous base clock** (so silence still looks like the reference) and
exposes 4–6 **levers**. The live DSP signals (CLAUDE.md band contract) drive levers through a
modulation matrix. Two rules make it legible:

- **Measured motion = the ceiling, not the default.** The measured speed of each video is what the
  scene reaches at *Drop*. Ambient plays at ~15–25% of it, Groove ~45%, Build ramps to ~75%. The
  music decides how close we get to the reference's motion.
- **Music drives the simulation clock.** `simTime` advances at
  `(0.35 + 1.4·energy·intensity)·(1 − 0.65·viscosity)·(1 − silence)` per second. Sparse passages
  raise viscosity (slow, hypnotic drift); drops lower it; sudden silence freezes the clock within
  1–2 frames and the image hangs, then implodes toward darkness.

Universal wiring for every scene (STYLE.md §6.2): bass → exposure/bloom (glow envelope, trailing
50–250 ms) and 2–6% scale breathing; kick → bloom flash + chromatic-aberration spike + shockwave
(flash rate capped at 3/s); high → grain, sparkle, edge glow; energy → base speed, saturation and
World A↔B; centroid → palette temperature / hue rotation; pitch contour → flow direction and torque;
drop → feedback-morph into World B; silence → arrest.

## Scenes 1–7 (one per video)

| Scene | Base motion (from measurements) | Levers ← signals |
|---|---|---|
| **1 · Thermal Void** (V1) | Thermal gradient-mapped fluid, curl drift ≤ 50 px/s at 1080p, slow CW curl, heavy grain, no symmetry. Ping-pong RGBA16F dye sim. | **sub** → black void radius tears open from centre and swallows heat (the V1 voids); **kick** → hot dye splats at orbiting hotspots; **mid** → curl turbulence amplitude; **high** → grain and white hotspot count; **pitch slope** → advection flow direction |
| **2 · Neon Star** (V2) | 8-point star of nested chevron stripes expanding outward, mirror + 4-fold, hue cycling | **beatPhase** → one chevron band emitted per beat (scroll locked to tempo; peak speed = measured 0.35 widths/s); **kick** → palette phase step; **mid** → star twist; **energy/bar** → point count 8 → 12 → 16 on bar lines; **high** → stripe edge glow |
| **3 · Checker Tunnel** (V3) | Rainbow checker rings + spokes zooming outward, 6-fold, oscillating twist ±, spiky ↔ ringed morph | **bass** → zoom speed surge (ceiling = measured 0.37 widths/s); **kick** → ring/spoke mode flip + RGB-split spike; **high** → checker frequency; **mid** → twist oscillation depth; **energy** → strobe depth (≤ 3 flashes/s) |
| **4 · Hex Lattice** (V4) | 3D hex-cell surface undulating in place (no net travel), metallic with iridescent glints, 4.95 s undulation period | **bass** → wave height; **mid** → vortex twist; **high** → per-cell glint; **kick** → ripple ring travelling across cells; **centroid** → iridescence hue |
| **5 · Reality Break** (V5) | Teal noir street: forward dolly (+85 px/s), slow CCW roll (−16 px/s), wet reflections, sodium/brake lights | **energy + drop** → psychedelic layer (orbs, rainbow streaks, blooms) floods in through a displacement crack and recedes; **bass** → reflection streak length; **high** → rain sparkle; **kick** → orb bursts during the break |
| **6 · Bead Mandala** (V6) | 6-fold + mirror dot lattice flowing outward (+64 px/s), gold/teal/rust on 45% black | **mid** → petal count; **bass** → dot size and glow; **beatPhase** → rotation step per beat; **high** → dot colour scatter; **energy** → outward flow speed |
| **7 · Iridescent Film** (V7) | Soap-film fluid, slowest scene (Δ≈6), lateral drift, thin-film hue from thickness, dark eyes | **bass** → film thickness swing (hue bands slide); **kick** → dark-eye splat; **mid** → vorticity; **high** → fine vein detail; **pitch slope** → drift direction |

## Scenes 8–20 (STYLE.md families, same method)

| Scene | Family / refs | Levers ← signals |
|---|---|---|
| 8 · Ferrofluid Core | Cymatic orb + liquid metal (IMG_0237/0242) | **sub** → core mass expansion; **bass/kick** → spike field height + shockwave; **mid** → surface morph; **high** → specular shimmer; **pitch** → rotation torque |
| 9 · Particle Nebula | Nebula fly-through, 262k GPU compute particles | **sub** → gravitational pull/breathing; **kick** → radial shockwave impulse; **mid** → curl turbulence; **high** → emission bursts; **pitch slope** → flow vector |
| 10 · Cymatic Membrane | Cymatic orb (IMG_0242) | **chroma/pitch** → Chladni mode (n, m); **bass** → displacement amplitude; **high** → moiré ridge density; **kick** → ring wave |
| 11 · Mirror Bloom | Rorschach whiteout (IMG_0240) | **sub** → void breathing; **mid** → domain-warp; **high** → fringe width; **kick** → bloom flash; **centroid** → gold contour tint |
| 12 · Vortex Dusk | Streak tunnel (IMG_0244) | **energy** → fly speed; **bass** → streak length; **mid** → twist; **high** → slit sparkle; **beatPhase** → band scroll |
| 13 · Nebula Drift | Volumetric fbm clouds (IMG_0247–0249) | **energy** → dolly speed; **bass** → cloud glow; **high** → star twinkle; **centroid** → warm/cool |
| 14 · Iris Watercolor | Petal ink (IMG_0246) | **mid** → petal unfurl; **bass** → bleed glow; **high** → fibre detail; **pitch** → petal rotation |
| 15 · Fractal Bloom | Fractal zoom (C0, C2, C8) | **energy** → zoom speed; **bass** → orbit-trap glow; **mid** → Julia c drift; **beatPhase** → spiral step |
| 16 · Light Lattice | Neon line maze / wireframe terrain (C17) | **bass** → terrain height; **mid** → wave propagation; **high** → line luminance; **energy** → fly speed |
| 17 · Neon Tubes | Neon tubes (C6) | **beatPhase** → band travel along tubes; **bass** → tube thickness; **high** → glare; **mid** → spiral pitch |
| 18 · Chromatic Starburst | Radial prism streaks (C15, C25) | **spectrum (64 bins)** → ray lengths; **kick** → burst expansion; **high** → dispersion |
| 19 · Glass Rosette | Phyllotaxis glass (C10) | **bass** → brightness breathing (near-still base, Δ≈2); **mid** → petal spread; **high** → specular glints |
| 20 · Marbled Oil | IMG_0239 | **mid** → marbling turbulence; **bass** → foil glow; **high** → foil sparkle; **pitch slope** → swirl direction |
