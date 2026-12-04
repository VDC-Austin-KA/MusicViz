#!/usr/bin/env node
/**
 * Builds the home-hub kit (hub/kit/): a self-contained docker-compose.yml with the hub's
 * Dockerfile and source inlined (so the home computer needs only Docker + these 3 files),
 * plus the setup scripts. Run: npm run hub:kit
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const hub = path.join(root, 'hub')
const out = path.join(hub, 'kit')
const ACCESS_TEAM = process.env.HUB_ACCESS_TEAM || 'kacker.cloudflareaccess.com'
const ACCESS_AUD = process.env.HUB_ACCESS_AUD || '46f5b4a91f5497f25fb4c7ffa46a7b132cf68efb6eb16c5481c10d6d1d3a9fe2'

const read = (f) => fs.readFileSync(path.join(hub, f), 'utf8').replace(/\r\n/g, '\n') // CRLF checkouts on Windows
const heredoc = (file, tag) => [`COPY <<'${tag}' /app/${file}`, read(file).replace(/\n$/, ''), tag].join('\n')

const dockerfile = [
  '# syntax=docker/dockerfile:1',
  'FROM ghcr.io/devgianlu/go-librespot:latest',
  'RUN apk add --no-cache nodejs ffmpeg tini alsa-utils',
  'WORKDIR /app',
  heredoc('server.mjs', 'HUB_SERVER_EOF'),
  heredoc('access.mjs', 'HUB_ACCESS_EOF'),
  heredoc('analysis.mjs', 'HUB_ANALYSIS_EOF'),
  heredoc('dsp.mjs', 'HUB_DSP_EOF'),
  'ENV HUB_DATA=/data PORT=8080',
  'VOLUME /data',
  'EXPOSE 8080',
  'ENTRYPOINT ["/sbin/tini", "--"]',
  'CMD ["node", "/app/server.mjs"]',
].join('\n')

// Compose interpolates ${...} everywhere, so escape every $ inside the inline Dockerfile.
const inline = dockerfile
  .replace(/\$/g, '$$$$')
  .split('\n')
  .map((l) => (l.length ? `        ${l}` : ''))
  .join('\n')

const compose = read('compose.template.yml')
  .replace('__DOCKERFILE__', () => inline)
  .replace('__ACCESS_TEAM__', ACCESS_TEAM)
  .replace('__ACCESS_AUD__', ACCESS_AUD)

fs.mkdirSync(out, { recursive: true })
fs.writeFileSync(path.join(out, 'docker-compose.yml'), compose)
for (const f of ['setup.sh', 'setup.ps1', 'README.md']) fs.copyFileSync(path.join(hub, f), path.join(out, f))
fs.chmodSync(path.join(out, 'setup.sh'), 0o755)
console.log(`hub kit written to ${path.relative(root, out)} (access team ${ACCESS_TEAM}, aud ${ACCESS_AUD || 'unset'})`)
