/**
 * Headless smoke test: serves dist/, boots the app in Chromium, feeds an audio file through the
 * real AudioWorklet pipeline, screenshots every scene and fails on console/page errors.
 * Usage: npm run build && npm run smoke [-- --track=/path/to.wav --scenes=1,5,9]
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
// Playwright is pre-installed globally in CI/sandbox images; fall back to a local install.
const { chromium } = require('playwright')
import { spawn } from 'node:child_process'
import { mkdirSync, existsSync } from 'node:fs'

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')))
const track = args.track
const only = args.scenes ? args.scenes.split(',').map((n) => parseInt(n, 10)) : null
const outDir = args.out || 'smoke-shots'
mkdirSync(outDir, { recursive: true })

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', '4179', '--strictPort'], { stdio: 'pipe' })
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('preview server timeout')), 20000)
  server.stdout.on('data', (d) => {
    if (String(d).includes('4179')) {
      clearTimeout(t)
      res()
    }
  })
})

const errors = []
const browser = await chromium.launch({
  args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-webgpu', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`)
    if (process.env.VERBOSE) console.log(`[${m.type()}] ${m.text()}`)
  })
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  await page.goto(`http://127.0.0.1:4179/?demo${args.webgl ? '&webgl' : ''}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__viz?.engine, null, { timeout: 30000 })
  // keep the rule chain from switching scenes under the screenshot loop
  await page.evaluate(() => window.__viz.ui.getState().setRulesEnabled(false))
  const backend = await page.evaluate(() => window.__viz.bus.stats.backend)
  console.log('backend:', backend)
  if (track && existsSync(track)) {
    await page.setInputFiles('#file-input', track)
    await page.waitForFunction(() => window.__viz.bus.live.active, null, { timeout: 15000 })
    await page.waitForTimeout(2500)
    const live = await page.evaluate(() => {
      const L = window.__viz.bus.live
      return { bass: L.bass, kick: L.kick, energy: L.energy, bpm: L.bpm, state: L.energyState, rmsDb: L.rmsDb }
    })
    console.log('live after 2.5s:', JSON.stringify(live))
  }
  const total = await page.evaluate(() => document.querySelectorAll('button').length)
  console.log('buttons rendered:', total)
  const scenes = only ?? Array.from({ length: 20 }, (_, i) => i + 1)
  for (const n of scenes) {
    await page.evaluate((i) => {
      window.__viz.bus.scene.target = i - 1
      window.__viz.bus.scene.serial++
    }, n)
    await page.waitForTimeout(Number(args.wait || 2600))
    await page.screenshot({ path: `${outDir}/scene-${String(n).padStart(2, '0')}.png` })
    const fps = await page.evaluate(() => window.__viz.bus.stats.fps)
    console.log(`scene ${n} captured (fps ~${fps})`)
  }
  if (args.silence) {
    // check arrest: sample silenceGate around the 8 s dead-air gap of the test track
    const samples = []
    for (let i = 0; i < 30; i++) {
      samples.push(await page.evaluate(() => [window.__viz.bus.playback.positionMs | 0, +window.__viz.bus.live.silenceGate.toFixed(2)]))
      await page.waitForTimeout(100)
    }
    console.log('silence samples', JSON.stringify(samples))
  }
} finally {
  await browser.close()
  server.kill()
}
if (errors.length) {
  console.error('ERRORS:\n' + errors.join('\n'))
  process.exit(1)
}
console.log('smoke OK')
