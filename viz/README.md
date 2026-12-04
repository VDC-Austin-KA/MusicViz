# Ackerworks Viz — viz.ackerworks.com

A full-screen, music-reactive visualizer: 20 WebGPU scenes (WebGL2 fallback) driven by real-time
analysis of the actual music signal, including bands, kicks, tempo, pitch, song state and silence.

## Ways to feed it music
| Where you are | How | What you need |
|---|---|---|
| Anywhere: phone, car, laptop | **Home hub**: Spotify plays on a Spotify Connect speaker in Docker at home, streams to the site, and the site plays it and reacts | Spotify Premium + an always-on home computer with Docker ([hub/README.md](hub/README.md)) |
| Desktop browser | Spotify mini player (embed) + **Link audio** (tab capture) | Chrome/Edge; sign in to Spotify in the browser for full tracks |
| Any device | Open or drop an audio file | — |

## Controls
`1`–`0` / `⇧1`–`⇧0` scenes 1–20 · `[` `]` prev/next · `Space` play/pause · `H` hide HUD ·
`F` fullscreen · `L` `S` `T` `R` drawers. On phones, swipe left/right to change scenes and tap
to show the HUD.

## Development
```bash
npm ci
npm run dev          # http://127.0.0.1:5173
npm run check        # strict type-check (app + Pages Functions)
npm test             # DSP, rules, links, Access JWT, hub server
npm run build        # dist/
npm run smoke -- --webgl=1 --track=/path/to/song.wav   # screenshots of every scene
npm run hub:test     # local hub with a test signal on :8080 (dev/preview proxy /hub to it)
npm run hub:kit      # rebuild hub/kit/ (what goes on the home computer)
```

## Deploy
Cloudflare Pages project `ackerworks-viz` builds `viz/` from `main` (see [docs/DEPLOY.md](docs/DEPLOY.md)).
The `/hub/*` Pages Function needs:
- vars `HUB_ORIGIN`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`
- secrets `HUB_ACCESS_CLIENT_ID`, `HUB_ACCESS_CLIENT_SECRET`
- Cloudflare Access on `hub.ackerworks.com` (service token only, so the hub is reachable only via the site)

The whole site is public, including the hub stream (KA's choice): any visitor can play the hub and
control what it plays. Optional `ACCESS_TEAM_DOMAIN` + `ACCESS_AUD` make `/hub/*` require an Access
login again. Without the hub settings the hub section shows as not connected and everything else works.
