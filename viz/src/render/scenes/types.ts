import type { Object3D, PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu'
import type { N } from '../lib'

export interface SceneCtx {
  renderer: WebGPURenderer
  scene: Scene
  camera: PerspectiveCamera
  /** true when running on the native WebGPU backend (compute-heavy scenes scale up) */
  webgpu: boolean
}

export interface SceneInstance {
  root: Object3D
  /** 0..1 crossfade uniform owned by the scene */
  fade: N
  /** Per-frame CPU update (dt = render delta, s) */
  update?(dt: number): void
  /** GPU work before the main render (compute dispatch, ping-pong passes) */
  compute?(renderer: WebGPURenderer): void
  /** Camera pose for this scene (called while the scene is the incoming/active one) */
  camera?(cam: PerspectiveCamera, simTime: number): void
  dispose(): void
}

export interface SceneDef {
  id: string
  name: string
  /** Look target / inspiration */
  source: string
  /** 'A' ethereal, 'B' psychedelic (World B scenes use the spectral palette) */
  world: 'A' | 'B'
  /** Default palette index into PALETTES */
  palette: number
  /** Multiplier on feedback persistence (hard-edged World B scenes use < 1) */
  feedback?: number
  /** One-line summary of what the music controls */
  levers: string
  create(ctx: SceneCtx): SceneInstance
}
