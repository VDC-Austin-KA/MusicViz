/** Preset (tuners + scene + rule chain) JSON export/import. Pure. */
import { sanitizeTuners, type Tuners } from '../core/tuners'
import { sanitizeRules, type Rule } from './engine'

export const PRESET_FORMAT = 'ackerworks-viz-preset'
export const PRESET_VERSION = 1

export interface Preset {
  format: typeof PRESET_FORMAT
  version: number
  name: string
  createdAt: string
  scene: number
  tuners: Tuners
  rules: Rule[]
}

export function buildPreset(name: string, scene: number, tuners: Tuners, rules: Rule[]): Preset {
  return { format: PRESET_FORMAT, version: PRESET_VERSION, name, createdAt: new Date().toISOString(), scene, tuners, rules }
}

export function parsePreset(text: string, sceneCount: number): Preset {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('Not a valid JSON file.')
  }
  if (!raw || typeof raw !== 'object') throw new Error('Preset must be a JSON object.')
  const o = raw as Record<string, unknown>
  if (o.format !== PRESET_FORMAT) throw new Error('This file is not an Ackerworks Viz preset.')
  const scene = typeof o.scene === 'number' && o.scene >= 0 && o.scene < sceneCount ? Math.floor(o.scene) : 0
  return {
    format: PRESET_FORMAT,
    version: typeof o.version === 'number' ? o.version : PRESET_VERSION,
    name: typeof o.name === 'string' ? o.name.slice(0, 80) : 'Imported preset',
    createdAt: typeof o.createdAt === 'string' ? o.createdAt : new Date().toISOString(),
    scene,
    tuners: sanitizeTuners(o.tuners),
    rules: sanitizeRules(o.rules, sceneCount),
  }
}
