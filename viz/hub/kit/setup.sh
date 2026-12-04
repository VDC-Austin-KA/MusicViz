#!/usr/bin/env bash
# Ackerworks Viz home hub setup (macOS / Linux). Needs Docker (Docker Desktop on macOS).
# Safe to re-run: it reuses the existing tunnel and Spotify link.
set -euo pipefail
cd "$(dirname "$0")"

PUBLIC_HOST="${HUB_HOSTNAME:-hub.ackerworks.com}"
TUNNEL_NAME="${HUB_TUNNEL_NAME:-ackerworks-viz-hub}"

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  echo "Docker with 'docker compose' is required. Install Docker Desktop: https://www.docker.com/products/docker-desktop/"
  exit 1
fi

mkdir -p cloudflared
cf() { docker run --rm --user root -e HOME=/root -v "$PWD/cloudflared:/root/.cloudflared" cloudflare/cloudflared:latest "$@"; }

if [ ! -f cloudflared/cert.pem ]; then
  echo "== Step 1/4: connect this computer to your Cloudflare account"
  echo "   A link appears below. Open it, choose ackerworks.com, and press Authorize."
  cf tunnel login
fi

CRED="$(ls cloudflared/*.json 2>/dev/null | head -n1 || true)"
if [ -z "$CRED" ]; then
  echo "== Step 2/4: creating the private tunnel '$TUNNEL_NAME'"
  cf tunnel create "$TUNNEL_NAME"
  CRED="$(ls cloudflared/*.json | head -n1)"
fi
TUNNEL_ID="$(basename "$CRED" .json)"
cf tunnel route dns --overwrite-dns "$TUNNEL_ID" "$PUBLIC_HOST"

cat > cloudflared/config.yml <<CFG
tunnel: $TUNNEL_ID
credentials-file: /etc/cloudflared/$TUNNEL_ID.json
ingress:
  - hostname: $PUBLIC_HOST
    service: http://hub:8080
  - service: http_status:404
CFG

echo "== Step 3/4: building and starting the hub (first build takes a few minutes)"
docker compose up -d --build

echo "== Step 4/4: linking your Spotify account"
for _ in $(seq 1 90); do
  code="$(docker compose exec -T hub wget -qO- http://127.0.0.1:3678/auth/code 2>/dev/null || true)"
  if [ -n "$code" ]; then
    url="$(printf '%s' "$code" | sed -n 's/.*"url":"\([^"]*\)".*/\1/p')"
    echo
    echo "   Open this link on any device and approve 'Ackerworks Viz':"
    echo "   $url"
    echo "   (or go to spotify.com/pair and enter: $(printf '%s' "$code" | sed -n 's/.*"code":"\([^"]*\)".*/\1/p'))"
    echo "   You can also do this later from viz.ackerworks.com > Library."
    break
  fi
  status="$(docker compose exec -T hub wget -qO- http://127.0.0.1:3678/status 2>/dev/null || true)"
  if [ -n "$status" ]; then
    echo "   Spotify is already linked."
    break
  fi
  sleep 2
done

echo
echo "Done. The hub restarts by itself with Docker. Open https://viz.ackerworks.com on your phone."
