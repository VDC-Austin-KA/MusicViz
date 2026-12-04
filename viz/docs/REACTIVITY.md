# Reactivity: how the music shapes the picture

The visuals answer the music with **geometry first**. Brightness is a minor channel.
Every modifier has one documented mapping. Its depth (0 = off, 1 = designed, 2 = exaggerated)
lives in `tuners.mods`, is saved in presets, and appears in **Tuners → Geometry modifiers**.
That panel has a live bar per modifier that shows what the music is doing to it right now.
Press **D** (or tap **D** in the top bar) for the live data meter.

## Three time scales

| Scale | Source | What it drives |
| --- | --- | --- |
| Hit (ms) | kick / snare onsets (`kick`, `snap`, `kickCount`, `snapCount`) | shockwave rings, camera punch, shake, shards, amplitude spikes |
| Phrase (beats, bars) | `bpm`, `beatPhase`, `bar`, melody (`pitch`, `pitchSlope`), `chroma` | symmetry steps on bar lines, melodic twist, curve shape, harmonic hue, speed |
| Arc (10–60 s) | `ArcTracker` → `arcEnergy` (~20 s), `tension`, `release`, `calm`, `section`, `dropCount` | how many objects and folds, how wide the space is, how fast it moves, how hard hits land |

## Modifier matrix (`src/core/modulation.ts`)

| Modifier | Driven by | Changes |
| --- | --- | --- |
| Displacement amplitude | kick impulse + bass + sub + section energy + release afterglow | wave/terrain height, ferrofluid spikes, Chladni amplitude, curl and warp strength in every scene |
| Symmetry & object count | section energy + build tension − calm. Steps one fold per bar, jumps on a section change, maxes on a drop | mirror folds (1→2→3→4→6→8), star points, mandala petals, rosette petals, particle emission, spike density |
| Curve shape | melody pitch height (confidence-weighted) + spectral brightness | radial exponent of the scene space (round and soft ↔ sharp and pinched), petal and spike sharpness |
| Motion speed | √(tempo/120) × energy, × (1 + tension), × (1 − calm), burst on drops, 0 in silence | every scene's music clocks and the global sim clock |
| Melodic twist | integrated melodic contour (rising notes one way, falling the other), mid drift whose direction flips each section | spiral swirl ∝ radius, feedback rotation, camera roll in 3D scenes |
| Spatial spread | section energy (~20 s) + sub breathing + post-drop bloom − calm | scale/range of forms, camera distance in 3D scenes |
| Transient shatter | snares / hats (high-band onsets) | block-shard displacement of the scene space |
| Harmonic hue | strongest pitch class on the circle of fifths, eased the short way round | colour rotation follows the key centre |
| Beat shockwaves | each kick, scaled by section energy and tension. Giant ring on a drop and when sound returns after silence | expanding lens rings that bend the whole image |
| Camera punch | kick impulses (damped spring) + snare shake. Zoom-out blast on drops | zoom kicks and shake |

## Moments

- **Silence:** the image freezes at once. The feedback buffer holds the last frame exactly, all
  clocks stop, and the image dims slightly. When sound returns, a burst ring fires.
- **Build-up:** tension rises. Symmetry climbs a fold per bar, motion accelerates, shocks grow,
  and trails lengthen.
- **Drop:** an explosion. Maximum symmetry, a giant shockwave, a zoom-out blast, a speed burst,
  a feedback zoom burst and a bloom surge. Release then decays over ~10 s.
- **Calm passages:** the space draws in, motion slows, folds fall back to 1 and forms round off.

## Sync (hub stream)

The hub analyzes the exact PCM it encodes and stamps each 512-sample frame with its sample
index (`/hub/features`). It also records where each listener's MP3 starts (`/hub/api/stream-info?sid=`).
The phone applies frame *s* when `startSample + (audio.currentTime − outputDelay) × 44100 + 1024 ≥ s`.

This uses the element's own playback clock, so network jitter, buffering and clock drift cannot
build up. Measured on a kick/click test track:
- decoded MP3 vs. hub analysis: within ~2 ms;
- kick reaction vs. audible onset: median ~+28 ms before the 1024-sample lead;
- silence freeze: within 40–60 ms.

iPhone/iPad play the stream directly and always use hub analysis. Other browsers analyze locally
and switch to hub analysis only if their analyser hears digital silence while the stream plays.
Bluetooth/CarPlay delay: Library → Home hub → sync slider.
