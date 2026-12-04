import { defineConfig, loadEnv, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'HUB_')
  // Local stand-in for the /hub/* Pages Function: forward to a hub running on this machine
  // (docker compose, or `HUB_PCM_FILE=… HUB_INSECURE=1 node hub/server.mjs` for a test signal).
  const hubProxy: Record<string, ProxyOptions> = {
    '/hub': {
      target: env.HUB_DEV_ORIGIN || 'http://127.0.0.1:8080',
      changeOrigin: true,
      rewrite: (p) => p.replace(/^\/hub/, ''),
      headers: env.HUB_DEV_TOKEN ? { authorization: `Bearer ${env.HUB_DEV_TOKEN}` } : {},
    },
  }
  return {
    plugins: [react(), tailwindcss()],
    server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: hubProxy },
    preview: { host: '127.0.0.1', port: 4173, proxy: hubProxy },
    build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 2500 },
    worker: { format: 'es' },
  }
})
