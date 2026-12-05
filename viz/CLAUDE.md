# CLAUDE.md — viz.ackerworks.com visualizer

Full-screen, music-reactive WebGPU visualizer for Spotify (via a home hub or the Spotify embed),
local files and tab audio. This folder (`viz/`) is the
project root. Read this before changing anything.

## Non-negotiable guardrails

1. **Zero React re-renders in the hot loop.** The render loop (`renderer.setAnimationLoop`) and the
   DSP pipeline never touch React state. Live values flow through the mutable singleton in
   `src/core/bus.ts` (`bus.live`, `bus.tuners`, `bus.scene`). React components only *write* tuners
   (via the Zustand store, which mirrors into `bus.tuners`) and read low-frequency UI state
   (track metadata, auth, HUD visibility). Never call `set()` on a Zustand store from inside
   `setAnimationLoop` or the worklet message handler. Throttled UI meters (≤10 Hz) read `bus.live`
   with `requestAnimationFrame` + direct DOM writes, not state.
2. **WebGPU `three` r183+ API only.** Import from `three/webgpu` and `three/tsl`. Use
   `await renderer.init()` then `renderer.setAnimationLoop(fn)`. Use `renderer.compute(node)` and
   `renderer.render(...)` — never `renderAsync`, `computeAsync`, or the legacy `PostProcessing`
   class (use `RenderPipeline`). Materials are TSL node materials (`*NodeMaterial`). WebGL2 fallback
   is automatic via `WebGPURenderer`; code must work on both backends.
3. **HDR precision.** Every render target, ping-pong buffer and trail buffer uses
   `HalfFloatType` (RGBA16F). Tone mapping happens once, at the end (`ACESFilmicToneMapping`
   via the pipeline's output transform). Never clamp HDR values before bloom.
4. **Decoupled audio/visual state.** Audio analysis runs in an `AudioWorklet`
   (`src/audio/worklet/analyzer.worklet.ts`, 4096-pt FFT, 512-sample hop). The main-thread
   `FeatureProcessor` turns raw frames into envelopes, beats, song state and silence arrest and
   writes `bus.live`. Renderer reads `bus.live` once per frame and copies into TSL uniforms
   (`src/render/uniforms.ts`). Audio never imports render code and vice versa.
5. **Music drives the clock.** Scenes advance `bus.live.simTime`, not wall time. Silence arrest
   (`uSilenceGate`) must freeze motion within 1–2 frames; it bypasses release envelopes.
6. **Pure, tested DSP + rules.** `src/audio/dsp/*` and `src/rules/*` are pure TypeScript with no
   DOM/WebAudio dependency, covered by `vitest` (`npm test`).
7. **No secrets in the repo.** The app uses no Spotify Web API and no client ID. Hub credentials
   live only in Cloudflare (Pages secrets, Access) and on the home computer (Docker volume).
8. **Real signal only — never a microphone.** Owner's hard rule: every audio path analyzes the
   actual media signal (hub stream, tab capture, local file). Do not add or suggest mic input.

## Layout

- `src/core/` bus (mutable live state), Zustand stores, palettes, presets
- `src/audio/` AudioEngine (hub stream / tab capture / file, output-latency sync), worklet, `dsp/` (FFT, features, beat
  tracker, song state), FeatureProcessor
- `src/render/` Engine (renderer, adaptive resolution, RenderPipeline), uniforms, `scenes/`
  (20 scenes, each `SceneDef`), `post/` (kaleido fold, trails, arrest grading)
- `src/spotify/` Spotify Embed iFrame API wrapper, link parsing, oEmbed metadata, album-art palette
- `src/hub/` client for the home hub (status, SSE now-playing, controls, playlists, search)
- `hub/` the home hub itself: `server.mjs` (go-librespot pipe → paced PCM → ffmpeg MP3 live stream +
  control API), `access.mjs` (Access JWT check), Dockerfile, compose template, setup scripts;
  `npm run hub:kit` builds the self-contained kit in `hub/kit/`
- `functions/hub/[[path]].ts` Pages Function: verifies the visitor's Cloudflare Access JWT, then
  proxies an allow-list of `/hub/*` routes to `HUB_ORIGIN` with the Access service token
- `src/rules/` Reactive Rule Chain engine + preset import/export
- `src/ui/` React HUD (glass panels, library drawer, tuners, rules editor)

## Scenes

20 scenes, crossfaded by per-scene `uFade` uniforms. Hotkeys `1–9,0` → scenes 1–10,
`Shift+1–0` → 11–20, `[` / `]` prev/next. Adding a scene = add a file in `src/render/scenes/`
and register it in `src/render/scenes/index.ts`.

## Frequency → mechanism contract (keep it legible)

| Band | Uniform | Visual mechanism |
| --- | --- | --- |
| Sub 20–60 Hz | `uSub` | macro warp, focal breathing, core mass |
| Bass 60–250 Hz | `uBass`, `uKick` | shockwave impulse, radial displacement |
| Mid 250 Hz–2 kHz | `uMid` | mesh morph, curl turbulence, mid-ground waves |
| High 2–16 kHz | `uHigh` | particle emission, filament luminance, CA glints, shimmer |
| Pitch / centroid | `uPitch`, `uPitchSlope`, `uCentroid` | flow direction, torque, hue rotation |
| Flux / beat | `uFlux`, `uBeatPhase` | onsets, beat-locked motion |
| State | `uEnergyState` 0..3 | ambient / groove / build / drop physics |
| Silence | `uSilenceGate`, `mFreeze` | instant freeze (feedback holds the frame) |
| Song arc + events | `m*` uniforms from `core/modulation.ts` | geometry modifiers (see docs/REACTIVITY.md); brightness is a minor channel |
| Anticipation | `bus.anticip` → `bus.choreo` (`audio/dsp/anticipation.ts`, `core/choreography.ts`) | approach / inhale / break / afterglow / settle arcs applied to the modifiers and post; hub analyzes `HUB_LOOKAHEAD_SEC` ahead (docs/REACTIVITY.md) |

## Commands

- `npm run dev` — dev server on `http://127.0.0.1:5173` 
- `npm run check` — `tsc --noEmit` (strict)
- `npm test` — vitest
- `npm run build` — type-check + production build to `dist/`
- `npm run smoke` — headless Chromium boot + screenshot of every scene
- `npm run hub:kit` — regenerate `hub/kit/` (docker-compose.yml with the hub inlined + setup scripts)
- `npm run hub:test` — run the hub locally with a test signal (needs ffmpeg and /tmp/test-track.raw)

## Spotify (no Web API)

KA asked for no Spotify Web API. Two media paths:
- **Home hub (primary, phones/car):** go-librespot on KA's home computer is a Spotify Connect
  speaker ("Ackerworks Viz", Premium required, paired via device auth). It writes PCM to a FIFO;
  `hub/server.mjs` paces it in real time, encodes MP3 and serves `/stream.mp3`. The browser plays
  that stream; the hub also analyzes the same PCM and streams sample-stamped frames (`/features`,
  `/api/stream-info?sid=`) that iPhone/Safari replay against `audio.currentTime` (see docs/REACTIVITY.md).
  Other browsers analyze locally, so visuals are locked to what is heard; `AudioEngine`
  delays frames by `outputLatency` (+ user offset) for Bluetooth/CarPlay. Reached through a
  Cloudflare Tunnel (`hub.ackerworks.com`, Access service-auth) via the `/hub/*` Pages Function.
  The site and the hub stream are public by KA's decision (2026-12-04); hub.ackerworks.com itself only
  accepts the Function's Access service token. Setting ACCESS_TEAM_DOMAIN + ACCESS_AUD re-gates /hub.
- **Embed + tab capture (desktop fallback):** Spotify Embed iFrame API (full tracks if signed in,
  else 30 s previews) and `getDisplayMedia` tab audio.

Dev: `npm run hub:test` serves a test signal on :8080; `npm run dev`/`preview` proxy `/hub` to it.
