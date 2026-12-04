/**
 * Shared TSL uniforms. `syncUniforms` copies bus.live/bus.tuners into these once per frame —
 * the only bridge between DSP state and the GPU.
 */
import { Color, DataTexture, FloatType, NearestFilter, RedFormat, Vector2 } from 'three/webgpu'
import { texture, uniform, uniformArray } from 'three/tsl'
import { bus, tuner } from '../core/bus'
import { srgbToLinear } from '../core/palettes'

const spectrumData = new Float32Array(64)
export const spectrumTexture = new DataTexture(spectrumData, 64, 1, RedFormat, FloatType)
spectrumTexture.magFilter = NearestFilter
spectrumTexture.minFilter = NearestFilter
spectrumTexture.needsUpdate = true

export const U = {
  time: uniform(0),
  simTime: uniform(0),
  dt: uniform(1 / 60),
  res: uniform(new Vector2(1, 1)),
  aspect: uniform(1),
  sub: uniform(0),
  bass: uniform(0),
  mid: uniform(0),
  high: uniform(0),
  kick: uniform(0),
  snap: uniform(0),
  flux: uniform(0),
  energy: uniform(0),
  pitch: uniform(0.5),
  pitchSlope: uniform(0),
  centroid: uniform(0.4),
  beatPhase: uniform(0),
  bar: uniform(0),
  energyState: uniform(0),
  silence: uniform(0),
  glow: uniform(0),
  world: uniform(0),
  viscosity: uniform(0.6),
  hueRot: uniform(0),
  chromaPeak: uniform(0),
  // tuners
  curl: uniform(1),
  warp: uniform(1),
  folds: uniform(1),
  spawn: uniform(1),
  life: uniform(2.5),
  intensity: uniform(1),
  pitchBend: uniform(1),
  // palette
  palA: uniform(new Color(0x05030f)),
  palB: uniform(new Color(0x19b8f0)),
  palC: uniform(new Color(0xff4fd8)),
  palD: uniform(new Color(0xc8fff4)),
  spectral: uniform(0),
  spectrum: texture(spectrumTexture),
  /** 64-bin spectrum as a uniform array (portable across WebGPU/WebGL2) */
  spectrumArr: uniformArray(Array.from({ length: 64 }, () => 0), 'float'),
}

const tmp = [new Color(), new Color(), new Color(), new Color()]
const palTargets = [U.palA, U.palB, U.palC, U.palD]

/** Copy bus state into uniforms. `dt` is the render frame delta (s). */
export function syncUniforms(dt: number, time: number): void {
  const L = bus.live
  U.time.value = time
  U.dt.value = dt
  U.simTime.value = L.simTime
  U.sub.value = L.sub
  U.bass.value = L.bass
  U.mid.value = L.mid
  U.high.value = L.high
  U.kick.value = L.kick
  U.snap.value = L.snap
  U.flux.value = L.flux
  U.energy.value = L.energy
  U.pitch.value = L.pitch
  U.pitchSlope.value = L.pitchSlope
  U.centroid.value = L.centroid
  U.beatPhase.value = L.beatPhase
  U.bar.value = L.bar
  U.energyState.value = L.energyState
  U.silence.value = L.silenceGate
  U.glow.value = L.glow
  U.world.value = L.world
  U.viscosity.value = L.viscosity
  U.hueRot.value = L.hueRot
  U.chromaPeak.value = L.chromaPeak
  U.curl.value = tuner('curl')
  U.warp.value = tuner('warp')
  U.folds.value = tuner('folds')
  U.spawn.value = tuner('spawnRate')
  U.life.value = tuner('lifespan')
  U.intensity.value = tuner('intensity')
  U.pitchBend.value = tuner('pitchBend')
  spectrumData.set(L.spectrum)
  const arr = U.spectrumArr.array as number[]
  for (let i = 0; i < 64; i++) arr[i] = L.spectrum[i]
  spectrumTexture.needsUpdate = true
  // palette: ease toward bus.palette (smooth palette morphs, never a cut)
  const k = 1 - Math.exp(-dt / 0.8)
  const stops = bus.palette.stops
  for (let i = 0; i < 4; i++) {
    const s = stops[i]
    tmp[i].setRGB(srgbToLinear(s[0]), srgbToLinear(s[1]), srgbToLinear(s[2]))
    palTargets[i].value.lerp(tmp[i], k)
  }
  U.spectral.value += (bus.palette.spectral - U.spectral.value) * k
}
