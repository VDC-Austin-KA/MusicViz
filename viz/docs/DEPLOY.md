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

## Environment variables (Pages > ackerworks-viz > Settings > Variables, Production)

| Name | Value |
| --- | --- |
| `VITE_SPOTIFY_CLIENT_ID` | Client ID from your Spotify app (public, not a secret; PKCE, no client secret) |
| `VITE_SPOTIFY_REDIRECT_URI` | `https://viz.ackerworks.com/callback` (already set) |

Vite inlines these at build time, so redeploy after changing them
(Pages > Deployments > Retry, or push to `main`).

## Spotify Developer Dashboard

In https://developer.spotify.com/dashboard > your app > Settings > Redirect URIs, add both:

- `https://viz.ackerworks.com/callback` (production)
- `http://127.0.0.1:5173/callback` (local dev; Spotify rejects `localhost`, the loopback IP literal is required)

Tick **Web API** and **Web Playback SDK** under APIs used. While the app is in
Development mode, add each listener's Spotify email under **User Management**
(Web Playback needs Spotify Premium).

## Manual deploy (fallback)

```bash
cd viz
npm ci && npm run build
npx wrangler login            # once, in a browser
npx wrangler pages deploy     # uses wrangler.jsonc -> project ackerworks-viz
```
