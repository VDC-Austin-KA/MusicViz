/**
 * Reactive Rule Chain engine (pure). Rules map musical triggers (song-state changes, bar counts,
 * track timestamps) to actions (scene switches, temporary modifier boosts, palette/fold steps,
 * snapshots). `evaluate` is side-effect free; the runner applies the returned actions.
 */
import { TUNER_RANGES, type ScalarTunerKey } from '../core/tuners'

export type Trigger =
  | { kind: 'drop' }
  | { kind: 'breakdown' }
  | { kind: 'buildup' }
  | { kind: 'groove' }
  | { kind: 'everyBars'; bars: number }
  | { kind: 'timestamp'; atMs: number; trackId?: string | null }

export type Action =
  | { kind: 'scene'; scene: number }
  | { kind: 'nextScene' }
  | { kind: 'randomScene'; world?: 'A' | 'B' }
  | { kind: 'boost'; key: ScalarTunerKey; value: number; durationMs: number }
  | { kind: 'set'; key: ScalarTunerKey; value: number }
  | { kind: 'rotatePalette' }
  | { kind: 'stepFolds'; by: number }
  | { kind: 'snapshot'; tuners: Partial<Record<ScalarTunerKey, number>> }

export interface Rule {
  id: string
  name: string
  enabled: boolean
  trigger: Trigger
  action: Action
  /** Minimum ms between firings (default 4000; bar/timestamp rules default 0) */
  cooldownMs?: number
}

export interface RuleContext {
  prevState: number
  state: number
  prevBar: number
  bar: number
  prevPosMs: number
  posMs: number
  trackId: string | null
  now: number
}

const STATE_FOR: Record<string, number> = { breakdown: 0, groove: 1, buildup: 2, drop: 3 }

export function triggerFires(t: Trigger, c: RuleContext): boolean {
  switch (t.kind) {
    case 'drop':
    case 'breakdown':
    case 'buildup':
    case 'groove':
      return c.state !== c.prevState && c.state === STATE_FOR[t.kind]
    case 'everyBars': {
      const n = Math.max(1, Math.round(t.bars))
      return c.bar !== c.prevBar && c.bar > 0 && c.bar % n === 0
    }
    case 'timestamp': {
      if (t.trackId && t.trackId !== c.trackId) return false
      const delta = c.posMs - c.prevPosMs
      // crossed forward during normal playback (ignore seeks/jumps)
      return delta > 0 && delta < 1500 && c.prevPosMs < t.atMs && c.posMs >= t.atMs
    }
  }
}

/** Returns the actions that fire for this tick and records firing times in `lastFired`. */
export function evaluate(rules: readonly Rule[], c: RuleContext, lastFired: Map<string, number>): Action[] {
  const out: Action[] = []
  for (const r of rules) {
    if (!r.enabled) continue
    if (!triggerFires(r.trigger, c)) continue
    const def = r.trigger.kind === 'everyBars' || r.trigger.kind === 'timestamp' ? 0 : 4000
    const cd = r.cooldownMs ?? def
    const last = lastFired.get(r.id)
    if (last !== undefined && c.now - last < cd) continue
    lastFired.set(r.id, c.now)
    out.push(r.action)
  }
  return out
}

let idCounter = 0
export const newRuleId = () => `r${Date.now().toString(36)}${(idCounter++).toString(36)}`

export const DEFAULT_RULES: Rule[] = [
  { id: 'auto-drop', name: 'Drop → psychedelic scene', enabled: true, trigger: { kind: 'drop' }, action: { kind: 'randomScene', world: 'B' } },
  { id: 'auto-drop-bloom', name: 'Drop → bloom surge', enabled: true, trigger: { kind: 'drop' }, action: { kind: 'boost', key: 'bloom', value: 2.2, durationMs: 6000 }, cooldownMs: 0 },
  { id: 'auto-breakdown', name: 'Breakdown → ethereal scene', enabled: true, trigger: { kind: 'breakdown' }, action: { kind: 'randomScene', world: 'A' } },
  { id: 'auto-viscous', name: 'Breakdown → viscous drift', enabled: true, trigger: { kind: 'breakdown' }, action: { kind: 'boost', key: 'persistence', value: 0.95, durationMs: 12000 }, cooldownMs: 0 },
  { id: 'auto-32', name: 'Every 32 bars → next scene', enabled: true, trigger: { kind: 'everyBars', bars: 32 }, action: { kind: 'nextScene' } },
  { id: 'auto-16-folds', name: 'Every 16 bars → fold symmetry', enabled: false, trigger: { kind: 'everyBars', bars: 16 }, action: { kind: 'stepFolds', by: 2 } },
  { id: 'auto-8-palette', name: 'Every 8 bars → rotate palette', enabled: false, trigger: { kind: 'everyBars', bars: 8 }, action: { kind: 'rotatePalette' } },
]

// ---------- validation for imported JSON ----------
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isKey = (v: unknown): v is ScalarTunerKey => typeof v === 'string' && v in TUNER_RANGES

export function sanitizeTrigger(t: unknown): Trigger | null {
  if (!t || typeof t !== 'object') return null
  const o = t as Record<string, unknown>
  switch (o.kind) {
    case 'drop':
    case 'breakdown':
    case 'buildup':
    case 'groove':
      return { kind: o.kind }
    case 'everyBars':
      return isNum(o.bars) && o.bars >= 1 && o.bars <= 1024 ? { kind: 'everyBars', bars: Math.round(o.bars) } : null
    case 'timestamp':
      return isNum(o.atMs) && o.atMs >= 0 ? { kind: 'timestamp', atMs: o.atMs, trackId: typeof o.trackId === 'string' ? o.trackId : null } : null
  }
  return null
}

export function sanitizeAction(a: unknown, sceneCount: number): Action | null {
  if (!a || typeof a !== 'object') return null
  const o = a as Record<string, unknown>
  switch (o.kind) {
    case 'scene':
      return isNum(o.scene) && o.scene >= 0 && o.scene < sceneCount ? { kind: 'scene', scene: Math.floor(o.scene) } : null
    case 'nextScene':
      return { kind: 'nextScene' }
    case 'randomScene':
      return { kind: 'randomScene', world: o.world === 'A' || o.world === 'B' ? o.world : undefined }
    case 'boost':
      return isKey(o.key) && isNum(o.value) && isNum(o.durationMs) ? { kind: 'boost', key: o.key, value: o.value, durationMs: Math.max(0, o.durationMs) } : null
    case 'set':
      return isKey(o.key) && isNum(o.value) ? { kind: 'set', key: o.key, value: o.value } : null
    case 'rotatePalette':
      return { kind: 'rotatePalette' }
    case 'stepFolds':
      return isNum(o.by) ? { kind: 'stepFolds', by: Math.round(o.by) } : null
    case 'snapshot': {
      if (!o.tuners || typeof o.tuners !== 'object') return null
      const tuners: Partial<Record<ScalarTunerKey, number>> = {}
      for (const [k, v] of Object.entries(o.tuners as Record<string, unknown>)) if (isKey(k) && isNum(v)) tuners[k] = v
      return { kind: 'snapshot', tuners }
    }
  }
  return null
}

export function sanitizeRules(input: unknown, sceneCount: number): Rule[] {
  if (!Array.isArray(input)) return []
  const out: Rule[] = []
  for (const r of input) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    const trigger = sanitizeTrigger(o.trigger)
    const action = sanitizeAction(o.action, sceneCount)
    if (!trigger || !action) continue
    out.push({
      id: typeof o.id === 'string' && o.id ? o.id : newRuleId(),
      name: typeof o.name === 'string' ? o.name.slice(0, 80) : 'Rule',
      enabled: o.enabled !== false,
      trigger,
      action,
      cooldownMs: isNum(o.cooldownMs) ? Math.max(0, o.cooldownMs) : undefined,
    })
  }
  return out
}

export function describeTrigger(t: Trigger): string {
  switch (t.kind) {
    case 'drop': return 'On drop / climax'
    case 'breakdown': return 'On breakdown / low energy'
    case 'buildup': return 'On build-up'
    case 'groove': return 'On groove / verse'
    case 'everyBars': return `Every ${t.bars} bars`
    case 'timestamp': {
      const s = Math.floor(t.atMs / 1000)
      return `At ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}${t.trackId ? ' (this track)' : ''}`
    }
  }
}
