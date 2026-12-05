/**
 * Render engine: WebGPURenderer (WebGL2 fallback), scene manager with crossfades, HDR feedback
 * buffer, node-based RenderPipeline (kaleido fold → grade → mipmap bloom → transient chromatic
 * aberration → film grain → ACES), and adaptive resolution. Reads bus state once per frame.
 */
import { isMobile } from '../core/device'
import {
  ACESFilmicToneMapping, Color, HalfFloatType, LinearFilter, MeshBasicNodeMaterial, PerspectiveCamera,
  QuadMesh, RenderPipeline, RenderTarget, Scene, SRGBColorSpace, Vector2, WebGPURenderer,
} from 'three/webgpu'
import {
  Fn, abs, atan, cos, float, hue, length, max, mix, mod, pow, saturation, screenUV, sin, smoothstep, texture,
  uniform, uv, vec2, vec3, vec4, PI, TWO_PI, convertToTexture,
} from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js'
import { film } from 'three/addons/tsl/display/FilmNode.js'
import { bus, tuner } from '../core/bus'
import { Choreographer } from '../core/choreography'
import { MAX_SHOCKS, Modulator } from '../core/modulation'
import { PALETTES, PALETTE_ALBUM, PALETTE_AUTO, SPECTRAL_INDEX } from '../core/palettes'
import { U, syncUniforms } from './uniforms'
import { SCENES } from './scenes'
import type { SceneInstance } from './scenes/types'
import type { N } from './lib'

const FADE_SECONDS = 1.8

interface Slot {
  index: number
  inst: SceneInstance
  fade: number
  dir: 1 | -1
}

export class Engine {
  readonly renderer: WebGPURenderer
  readonly scene = new Scene()
  readonly camera = new PerspectiveCamera(55, 1, 0.05, 200)
  private pipeline!: RenderPipeline
  private sceneRT!: RenderTarget
  private fbRT: [RenderTarget, RenderTarget] = [null!, null!]
  private fbIndex = 0
  private fbQuad!: QuadMesh
  private fbPrevTex!: N
  private fbSceneTex!: N
  private outTex!: N
  private bloomNode!: N
  private caStrength = uniform(0.05)
  private grainAmt = uniform(0.2)
  private exposure = uniform(1)
  private saturationU = uniform(1)
  private contrastU = uniform(1)
  private persist = uniform(0.86)
  private fbZoom = uniform(1.004)
  private fbRot = uniform(0)
  private transition = uniform(0)
  private flash = uniform(0)
  private foldsU = uniform(1)
  private punchU = uniform(1)
  private shakeU = uniform(new Vector2(0, 0))
  private shockU = Array.from({ length: MAX_SHOCKS }, () => uniform(new Vector2(0, 0)))
  private modulator = new Modulator()
  private choreo = new Choreographer()
  /** choreography: harmonic colour jump of a reality break, vignette tightening on the inhale */
  private hueJumpU = uniform(0)
  private vigU = uniform(1)
  private instances = new Map<number, SceneInstance>()
  private slots: Slot[] = []
  private lastSerial = -1
  private last = 0
  private start = performance.now()
  private frameTimes: number[] = []
  private resCheck = 0
  private pixelRatio = 1
  private maxRatio = 1
  private flashTimes: number[] = []
  private size = new Vector2()
  webgpu = false
  onSceneChange?: (index: number) => void

  private constructor(private canvasHost: HTMLElement, forceWebGL: boolean) {
    this.renderer = new WebGPURenderer({ antialias: false, powerPreference: 'high-performance', alpha: false, forceWebGL })
  }

  static async create(host: HTMLElement): Promise<Engine> {
    // Use WebGPU only when an adapter is actually available; otherwise the WebGL2 backend.
    let forceWebGL = new URLSearchParams(location.search).has('webgl')
    if (!forceWebGL) {
      try {
        const gpu = (navigator as Navigator & { gpu?: { requestAdapter(o?: unknown): Promise<unknown> } }).gpu
        forceWebGL = !gpu || !(await gpu.requestAdapter({ powerPreference: 'high-performance' }))
      } catch {
        forceWebGL = true
      }
    }
    const e = new Engine(host, forceWebGL)
    await e.init()
    return e
  }

  private async init(): Promise<void> {
    const r = this.renderer
    await r.init()
    this.webgpu = !!(r.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend
    bus.stats.backend = this.webgpu ? 'WebGPU' : 'WebGL2'
    r.toneMapping = ACESFilmicToneMapping
    r.toneMappingExposure = 1
    r.outputColorSpace = SRGBColorSpace
    this.maxRatio = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2)
    this.pixelRatio = this.maxRatio
    r.setPixelRatio(this.pixelRatio)
    this.canvasHost.appendChild(r.domElement)
    r.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block'
    this.scene.background = new Color(0x000000)
    this.camera.position.set(0, 0, 5)

    // HDR targets (RGBA16F)
    const opts = { type: HalfFloatType, depthBuffer: true, magFilter: LinearFilter, minFilter: LinearFilter }
    this.sceneRT = new RenderTarget(1, 1, opts)
    this.fbRT = [new RenderTarget(1, 1, { ...opts, depthBuffer: false }), new RenderTarget(1, 1, { ...opts, depthBuffer: false })]

    this.buildFeedback()
    this.buildPipeline()
    this.resize()
    window.addEventListener('resize', () => this.resize())
    r.setAnimationLoop(() => this.frame())
  }

  /**
   * Feedback pass: the scene is sampled through the structural layer — camera punch/shake,
   * beat shockwave lens rings and symmetry folds — then max-blended over the zoomed/rotated
   * previous frame. While frozen (silence) the previous frame is held exactly.
   */
  private buildFeedback(): void {
    this.fbSceneTex = texture(this.sceneRT.texture)
    this.fbPrevTex = texture(this.fbRT[1].texture)
    const mat = new MeshBasicNodeMaterial()
    const warped = Fn(() => {
      const st = uv()
      // aspect-correct centred space
      let p: N = st.sub(0.5).mul(vec2(U.aspect, 1))
      // camera punch (zoom spring) + shake
      p = p.div(this.punchU).add(this.shakeU)
      // shockwave lens rings: displace radially around each expanding ring
      const r = length(p).max(1e-4)
      let disp: N = float(0)
      for (const sh of this.shockU) {
        const d = r.sub(sh.x)
        disp = disp.add(sh.y.mul(d).mul(d.mul(d).div(0.006).negate().exp()))
      }
      p = p.mul(float(1).sub(disp.mul(1.6).div(r)))
      // symmetry folds: max(user folds, music folds)
      const n = max(U.folds, this.foldsU)
      const seg = TWO_PI.div(n)
      const a0 = atan(p.y, p.x).add(PI).add(U.simTime.mul(0.05))
      const a = abs(mod(a0, seg).sub(seg.mul(0.5)))
      const q = vec2(cos(a), sin(a)).mul(length(p))
      const pf = mix(p, q, smoothstep(1.2, 1.8, n))
      // mirror-repeat so zooming out never shows clamped edges
      const uvq = pf.div(vec2(U.aspect, 1)).add(0.5)
      return abs(mod(uvq.add(1), 2).sub(1))
    })()
    const prevUv = Fn(() => {
      const st = uv().sub(0.5)
      const c = cos(this.fbRot)
      const s = sin(this.fbRot)
      const rp = vec2(st.x.mul(c).sub(st.y.mul(s)), st.x.mul(s).add(st.y.mul(c)))
      return rp.div(this.fbZoom).add(0.5)
    })()
    const cur = this.fbSceneTex.sample(warped).rgb.mul(U.mFreeze.oneMinus())
    const prev = this.fbPrevTex.sample(prevUv)
    // persistence; transitions temporarily raise it so scene changes morph through the feedback
    const k = max(max(this.persist, this.transition.mul(0.94)), U.mFreeze)
    mat.colorNode = vec4(max(cur as N, prev.rgb.mul(k) as N) as N, 1)
    this.fbQuad = new QuadMesh(mat)
  }

  private buildPipeline(): void {
    const r = this.renderer
    this.outTex = texture(this.fbRT[0].texture)
    const graded = Fn(() => {
      const c0 = this.outTex.sample(screenUV).rgb.mul(this.exposure)
      const c1 = saturation(c0, this.saturationU)
      // filmic contrast around mid-grey in log space
      const c2 = pow(c1.max(0.0), vec3(this.contrastU))
      // arrest: suspended frame collapses to high-contrast darkness
      const lum = c2.dot(vec3(0.2126, 0.7152, 0.0722))
      const arrested = c2.mul(smoothstep(0.15, 0.9, lum)).mul(0.55)
      const c3 = mix(c2, arrested, U.silence.mul(0.3))
      const vig = float(1).sub(screenUV.sub(0.5).length().mul(1.1).pow(2.2).mul(0.85).mul(this.vigU)).max(0)
      const flashed = c3.add(c3.mul(this.flash).mul(0.18))
      // World A: hue drifts at most ±20° (STYLE.md §2); World B palettes cycle themselves
      // + harmonic hue: the key centre (circle of fifths) steers colour
      return vec4(hue(flashed.mul(vig), sin(U.hueRot.mul(0.5)).mul(0.35).mul(U.world.oneMinus()).add(U.mHue).add(this.hueJumpU)), 1)
    })()
    const gradedTex = convertToTexture(graded)
    this.bloomNode = bloom(gradedTex, 1, 0.55, 0.45)
    const combined = gradedTex.add(this.bloomNode)
    const ca = chromaticAberration(combined, this.caStrength, vec2(0.5, 0.5), float(1.1))
    const out = film(ca, this.grainAmt)
    this.pipeline = new RenderPipeline(r, out)
    this.pipeline.outputColorTransform = true
  }

  private resize(): void {
    const w = this.canvasHost.clientWidth || window.innerWidth
    const h = this.canvasHost.clientHeight || window.innerHeight
    this.renderer.setPixelRatio(this.pixelRatio)
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.getDrawingBufferSize(this.size)
    const W = Math.max(1, Math.floor(this.size.x))
    const H = Math.max(1, Math.floor(this.size.y))
    this.sceneRT.setSize(W, H)
    this.fbRT[0].setSize(W, H)
    this.fbRT[1].setSize(W, H)
    U.res.value.set(W, H)
    U.aspect.value = w / h
    bus.stats.pixelRatio = this.pixelRatio
  }

  private getInstance(index: number): SceneInstance {
    const existing = this.instances.get(index)
    if (existing) return existing
    const inst = SCENES[index].create({ renderer: this.renderer, scene: this.scene, camera: this.camera, webgpu: this.webgpu })
    inst.root.visible = false
    this.scene.add(inst.root)
    this.instances.set(index, inst)
    return inst
  }

  get activeIndex(): number {
    const s = this.slots.find((x) => x.dir === 1)
    return s ? s.index : 0
  }

  private applyPalette(index: number): void {
    const p = bus.tuners.palette
    const def = SCENES[index]
    let stops = PALETTES[def.palette].stops
    let name = PALETTES[def.palette].name
    let spectral = def.world === 'B' || def.palette === SPECTRAL_INDEX ? 1 : 0
    if (p === PALETTE_ALBUM && bus.palette.album) {
      stops = bus.palette.album
      name = 'Album art'
      spectral = 0
    } else if (p >= 0 && p < PALETTES.length) {
      stops = PALETTES[p].stops
      name = PALETTES[p].name
      spectral = p === SPECTRAL_INDEX ? 1 : 0
    } else if (p !== PALETTE_AUTO && p !== PALETTE_ALBUM) {
      // unknown → auto
    }
    bus.palette.stops = stops.map((s) => [...s]) as typeof bus.palette.stops
    bus.palette.spectral = spectral
    bus.palette.name = name
  }

  private paletteKey = ''

  private manageScenes(dt: number): void {
    if (bus.scene.serial !== this.lastSerial) {
      this.lastSerial = bus.scene.serial
      const target = ((bus.scene.target % SCENES.length) + SCENES.length) % SCENES.length
      const current = this.slots.find((s) => s.dir === 1)
      if (!current || current.index !== target) {
        for (const s of this.slots) s.dir = -1
        const existing = this.slots.find((s) => s.index === target)
        if (existing) existing.dir = 1
        else {
          const inst = this.getInstance(target)
          inst.root.visible = true
          this.slots.push({ index: target, inst, fade: this.slots.length === 0 ? 1 : 0, dir: 1 })
        }
        this.onSceneChange?.(target)
      }
    }
    const key = `${this.activeIndex}|${bus.tuners.palette}|${bus.palette.album ? 1 : 0}`
    if (key !== this.paletteKey) {
      this.paletteKey = key
      this.applyPalette(this.activeIndex)
    }
    let transitioning = 0
    for (const s of this.slots) {
      s.fade = Math.min(1, Math.max(0, s.fade + (s.dir * dt) / FADE_SECONDS))
      // smootherstep so neither scene pops
      const f = s.fade
      s.inst.fade.value = f * f * f * (f * (f * 6 - 15) + 10)
      if (s.fade > 0 && s.fade < 1) transitioning = 1
    }
    for (let i = this.slots.length - 1; i >= 0; i--) {
      const s = this.slots[i]
      if (s.dir === -1 && s.fade <= 0) {
        s.inst.root.visible = false
        this.slots.splice(i, 1)
      }
    }
    this.transition.value += (transitioning - this.transition.value) * (1 - Math.exp(-dt / 0.25))
  }

  private adaptResolution(frameMs: number): void {
    this.frameTimes.push(frameMs)
    if (this.frameTimes.length > 90) this.frameTimes.shift()
    this.resCheck += frameMs
    if (this.resCheck < 1500 || this.frameTimes.length < 60) return
    this.resCheck = 0
    const sorted = [...this.frameTimes].sort((a, b) => a - b)
    const avg = sorted[Math.floor(sorted.length * 0.5)]
    const best = sorted[Math.floor(sorted.length * 0.1)]
    // refresh budget: 120 Hz displays deliver ~8.3 ms frames when we keep up
    const budget = best < 10 ? 8.4 : 16.8
    let next = this.pixelRatio
    if (avg > budget * 1.18) next = Math.max(0.5, this.pixelRatio - 0.15)
    else if (avg < budget * 0.8) next = Math.min(this.maxRatio, this.pixelRatio + 0.1)
    if (Math.abs(next - this.pixelRatio) > 0.01) {
      this.pixelRatio = next
      this.resize()
    }
    bus.stats.fps = Math.round(1000 / avg)
  }

  private frame(): void {
    const now = performance.now()
    const frameMs = this.last ? now - this.last : 16.7
    this.last = now
    const dt = Math.min(0.1, frameMs / 1000)
    this.adaptResolution(frameMs)
    const L = bus.live

    // ---- music-driven simulation clock ----
    const intensity = tuner('intensity')
    // ---- geometry modifiers from music data + song arc ----
    const M = this.modulator.update(L, bus.tuners.mods, dt)
    bus.mod = M
    // ---- choreography: anticipation → approach / inhale / break / afterglow arcs ----
    const C = this.choreo.update(L, bus.anticip, dt, bus.playback.trackId)
    bus.choreo = C
    if (M.freeze < 0.5) {
      // tempo changes glide: scale toward the eased tempo instead of the instantly-detected one
      const tempoGlide = Math.sqrt(Math.min(200, Math.max(60, C.tempo)) / Math.min(200, Math.max(60, L.bpm)))
      M.speed *= C.timeWarp * tempoGlide
      M.spread *= C.contract
      M.twist += C.coil * 0.35
      M.curveExp *= Math.pow(2, 0.35 * C.pull - 0.25 * C.settle)
      M.countMul *= 1 + 0.3 * C.pull
    }
    let speed: number
    if (L.active) speed = (0.35 + 1.0 * L.energy * intensity) * (0.4 + 0.6 * M.speed) * (1 - 0.5 * L.viscosity) * (1 - L.silenceGate)
    else {
      speed = 0.3 // idle ambient drift (no audio linked yet)
      L.viscosity += (0.8 - L.viscosity) * dt
      L.glow *= 0.98
    }
    L.simTime += dt * speed
    if (!L.active) {
      L.hueRot += dt * 0.02
      // idle beat so beat-locked scenes keep breathing before audio is linked
      L.beatPhase += dt * speed * 1.4
      if (L.beatPhase >= 1) {
        L.beatPhase -= 1
        L.beatCount++
        L.bar = Math.floor(L.beatCount / 4)
      }
    }

    this.manageScenes(dt)
    syncUniforms(dt, (now - this.start) / 1000)

    // ---- post parameters ----
    const fbScale = SCENES[this.activeIndex]?.feedback ?? 1
    const persistence = tuner('persistence') * fbScale
    const frozen = M.freeze > 0.5
    // drops: trails stretch and burst outward for the explosion
    this.persist.value = Math.min(0.97, persistence + 0.2 * M.explode + 0.08 * L.tension + 0.1 * C.pull + 0.1 * C.settle)
    // approach: trails are sucked inward toward the centre; the break flings them outward
    this.fbZoom.value = frozen ? 1 : 1.002 + 0.008 * (M.amp - 0.5) * tuner('warp') + 0.03 * M.explode + 0.006 * L.tension - 0.012 * C.pull - 0.006 * C.inhale
    this.fbRot.value = frozen ? 0 : (L.pitchSlope * tuner('pitchBend') * 0.006 + M.twist * 0.004 + C.coil * 0.0015)
    this.foldsU.value = M.folds
    this.punchU.value = M.punchZoom
    this.shakeU.value.set(M.shakeX, M.shakeY)
    for (let i = 0; i < MAX_SHOCKS; i++) {
      const sh = M.shocks[i]
      this.shockU[i].value.set(sh ? sh.radius : 0, sh ? sh.strength * 0.06 : 0)
    }
    // brightness is a minor channel: geometry carries the music
    this.exposure.value = (0.92 + L.glow * 0.08) * (1 - 0.12 * C.inhale)
    this.saturationU.value = tuner('saturation') * (0.75 + 0.35 * L.world * C.worldHold + 0.2 * L.energy) * (1 - 0.35 * L.silenceGate) * (1 - 0.6 * C.drain)
    this.hueJumpU.value = C.hueJump
    this.vigU.value = 1 + 0.5 * C.inhale + 0.25 * C.pull
    this.contrastU.value = tuner('contrast') * (1 + 0.25 * L.silenceGate)
    // flash limiter: ≤3 large flashes per second (photosensitivity)
    while (this.flashTimes.length && now - this.flashTimes[0] > 1000) this.flashTimes.shift()
    if ((L.kick > 0.95 || M.explode > 0.98) && this.flash.value < 0.2 && this.flashTimes.length < 3) {
      this.flash.value = Math.min(1, L.kick)
      this.flashTimes.push(now)
    }
    this.flash.value *= Math.exp(-dt / 0.12)
    const bloomBase = tuner('bloom')
    this.bloomNode.strength.value = bloomBase * (0.35 + 0.1 * L.glow + 0.4 * this.transition.value + 0.15 * this.flash.value + 0.3 * M.explode)
    this.bloomNode.threshold.value = 0.8 - 0.2 * L.world
    this.bloomNode.radius.value = 0.35 + 0.25 * L.world
    this.caStrength.value = 0.04 + 0.3 * L.snap + 0.25 * this.flash.value + 0.08 * L.high
    this.grainAmt.value = tuner('grain') * (0.6 + 0.6 * L.high + 0.5 * L.silenceGate)

    // ---- scenes ----
    const active = this.slots.find((s) => s.dir === 1)
    if (active?.inst.camera) {
      active.inst.camera(this.camera, L.simTime)
      // 3D scenes: melodic twist rolls the camera, spread pulls it back / in
      this.camera.rotateZ(M.twist * 0.25)
      this.camera.position.multiplyScalar(1 / Math.max(0.5, M.spread))
    }
    for (const s of this.slots) {
      s.inst.update?.(dt)
      if (s.fade > 0) s.inst.compute?.(this.renderer)
    }

    // ---- render: scene → feedback → pipeline ----
    const r = this.renderer
    r.setRenderTarget(this.sceneRT)
    r.render(this.scene, this.camera)
    const write = this.fbRT[this.fbIndex]
    const read = this.fbRT[1 - this.fbIndex]
    this.fbPrevTex.value = read.texture
    r.setRenderTarget(write)
    this.fbQuad.render(r)
    r.setRenderTarget(null)
    this.outTex.value = write.texture
    this.fbIndex = 1 - this.fbIndex
    this.pipeline.render()
  }

  /** Compile a scene ahead of time (idle precompile) without showing it. */
  async warm(index: number): Promise<void> {
    const inst = this.getInstance(index)
    inst.root.visible = true
    try {
      await this.renderer.compileAsync(inst.root, this.camera, this.scene)
    } catch {
      /* compile on first show instead */
    }
    if (!this.slots.some((s) => s.index === index)) inst.root.visible = false
  }
}
