/**
 * Applies the rule chain against live bus state ~30×/s, outside React's render cycle.
 * Reads rules from the store via getState() (no subscriptions, no re-renders).
 */
import { bus, playbackPositionMs } from '../core/bus'
import { PALETTES } from '../core/palettes'
import { clampTuner, TUNER_RANGES, type ScalarTunerKey } from '../core/tuners'
import { useUI } from '../core/store'
import { SCENES } from '../render/scenes'
import { evaluate, type Action } from './engine'

function apply(a: Action, now: number): void {
  const ui = useUI.getState()
  const current = bus.scene.target
  switch (a.kind) {
    case 'scene':
      ui.setScene(a.scene)
      break
    case 'nextScene':
      ui.setScene((current + 1) % SCENES.length)
      break
    case 'randomScene': {
      const pool = SCENES.map((s, i) => ({ s, i })).filter(({ s, i }) => i !== current && (!a.world || s.world === a.world))
      if (pool.length) ui.setScene(pool[Math.floor(Math.random() * pool.length)].i)
      break
    }
    case 'boost':
      bus.overrides.set(a.key, { value: clampTuner(a.key, a.value), until: now + a.durationMs })
      break
    case 'set':
      ui.setScalar(a.key, clampTuner(a.key, a.value))
      break
    case 'rotatePalette': {
      const p = bus.tuners.palette
      ui.setPalette(p < 0 ? 0 : (p + 1) % PALETTES.length)
      break
    }
    case 'stepFolds': {
      const f = bus.tuners.folds + a.by
      const max = TUNER_RANGES.folds.max
      ui.setScalar('folds', f > max ? 1 : f < 1 ? max : f)
      break
    }
    case 'snapshot':
      for (const [k, v] of Object.entries(a.tuners)) ui.setScalar(k as ScalarTunerKey, clampTuner(k as ScalarTunerKey, v as number))
      break
  }
}

export function startRuleRunner(): () => void {
  const lastFired = new Map<string, number>()
  let prevState = bus.live.energyState
  let prevBar = bus.live.bar
  let prevPos = playbackPositionMs()
  const id = window.setInterval(() => {
    const now = performance.now()
    const L = bus.live
    const pos = playbackPositionMs(now)
    const ui = useUI.getState()
    if (ui.rulesEnabled && L.active) {
      const actions = evaluate(ui.rules, { prevState, state: L.energyState, prevBar, bar: L.bar, prevPosMs: prevPos, posMs: pos, trackId: bus.playback.trackId, now }, lastFired)
      for (const a of actions) apply(a, now)
    }
    prevState = L.energyState
    prevBar = L.bar
    prevPos = pos
  }, 33)
  return () => window.clearInterval(id)
}

