/** Scene registry — order = hotkeys (1–9,0 → 1–10; Shift+1–0 → 11–20). */
import { VIDEO_SCENES } from './video'
import { MESH_SCENES as M } from './mesh'
import { FIELD_SCENES as F } from './fields'
import type { SceneDef } from './types'

export const SCENES: SceneDef[] = [
  ...VIDEO_SCENES, // 1–7: one per uploaded reference video
  M.ferrofluid, // 8
  M.particles, // 9
  M.cymatic, // 10
  F.mirrorBloom, // 11
  F.vortexDusk, // 12
  F.nebulaDrift, // 13
  F.irisWatercolor, // 14
  F.fractalBloom, // 15
  M.lattice, // 16
  F.neonTubes, // 17
  F.chromaticStarburst, // 18
  F.glassRosette, // 19
  F.marbledOil, // 20
]

export type { SceneDef } from './types'
