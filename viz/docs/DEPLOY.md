# Deploying viz.ackerworks.com

The app in `viz/` is a zero-backend Vite SPA hosted on **Cloudflare Pages**.

| Setting | Value |
| --- | --- |
| Pages project | `ackerworks-viz` (https://ackerworks-viz.pages.dev) |
| Source | GitHub `VDC-Austin-KA/MusicViz`, branch `main` |
| Root directory | `viz` |
| Build command | `npm ci && npm run build` |
| Output directory | `dist` |
| Build trigger | pushes to `main` that touch `viz/*` (preview builds off) |
| Custom domain | `viz.ackerworks.com` (CNAME `viz` -> `ackerworks-viz.pages.dev`, proxied) |
| Node | `NODE_VERSION=22` (Pages env var) |

SPA routing (so `/callback` works on refresh) comes from `public/_redirects`
(`/* /index.html 200`). Security and cache headers come from `public/_headers`.

## Spotify

The app plays Spotify through the public Spotify Embed iFrame API
(`open.spotify.com/embed`), so there is no Spotify Developer app, Client ID,
OAuth redirect URI or build-time env var to configure. `public/_headers`
deliberately sets no CSP; if one is added it must allow `frame-src`/`script-src`
`open.spotify.com` and `img-src i.scdn.co`, and keep `display-capture` and
`microphone` allowed for tab-audio capture and mic input.

## Access and the home hub

| Piece | Setting |
| --- | --- |
| Access team | `kacker.cloudflareaccess.com` |
| `viz.ackerworks.com` | Public (no Access), by owner choice |
| `hub.ackerworks.com` | Access app "hub" (AUD `46f5b4a9…9fe2`): service token "viz-pages-to-hub" (non_identity) + owner email |
| Pages secrets | `HUB_ACCESS_CLIENT_ID`, `HUB_ACCESS_CLIENT_SECRET` (that service token, expires after 1 year) |
| Pages vars | `HUB_ORIGIN`, `ACCESS_TEAM_DOMAIN` in `wrangler.jsonc` |

The site is public, so anyone using it can reach the hub through `/hub/*`; only direct requests to `hub.ackerworks.com` are blocked.

## Manual deploy (fallback)

```bash
cd viz
npm ci && npm run build
npx wrangler login            # once, in a browser
npx wrangler pages deploy     # uses wrangler.jsonc -> project ackerworks-viz
```
