/**
 * Zustand UI store — low-frequency state only (tuners for sliders, rules, saved Spotify links,
 * HUD/drawer state). Tuner writes are mirrored into `bus.tuners` for the hot loops.
 * Never call `set` from the render loop or the audio worklet handler.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { bus, requestScene } from './bus'
import { DEFAULT_TUNERS, cloneTuners, sanitizeTuners, type BandName, type BandTuner, type ScalarTunerKey, type Tuners } from './tuners'
import type { ModKey } from './modulation'
import { DEFAULT_RULES, type Rule } from '../rules/engine'

export type Drawer = 'none' | 'library' | 'tuners' | 'rules' | 'scenes'

export interface SavedSource {
  uri: string
  url: string
  type: string
  title: string
  thumb?: string
  addedAt: number
}

export interface Toast {
  id: number
  text: string
  tone: 'info' | 'error'
}

interface UIState {
  tuners: Tuners
  rules: Rule[]
  rulesEnabled: boolean
  scene: number
  drawer: Drawer
  hudPinned: boolean
  /** Extra visual delay (ms) for Bluetooth / car audio, on top of the measured output latency */
  syncOffsetMs: number
  setSyncOffset(ms: number): void
  sources: SavedSource[]
  currentUri: string | null
  toasts: Toast[]
  setScalar(key: ScalarTunerKey, v: number): void
  setBand(band: BandName, key: keyof BandTuner, v: number): void
  setMod(key: ModKey, v: number): void
  setPalette(index: number): void
  replaceTuners(t: Tuners): void
  resetTuners(): void
  setRules(r: Rule[]): void
  setRulesEnabled(v: boolean): void
  setScene(i: number): void
  /** Called by the engine when it changes scene itself (rules) */
  syncScene(i: number): void
  setDrawer(d: Drawer): void
  toggleDrawer(d: Drawer): void
  setHudPinned(v: boolean): void
  addSource(s: SavedSource): void
  removeSource(uri: string): void
  setCurrentUri(uri: string | null): void
  toast(text: string, tone?: Toast['tone']): void
  dismissToast(id: number): void
}

let toastId = 1

export const useUI = create<UIState>()(
  persist(
    (set, get) => ({
      tuners: cloneTuners(DEFAULT_TUNERS),
      rules: DEFAULT_RULES,
      rulesEnabled: true,
      scene: 0,
      drawer: 'none',
      hudPinned: false,
      syncOffsetMs: 0,
      setSyncOffset(ms) {
        const v = Math.max(-200, Math.min(500, Math.round(ms)))
        bus.audioSync.offsetMs = v
        set({ syncOffsetMs: v })
      },
      sources: [],
      currentUri: null,
      toasts: [],
      setScalar(key, v) {
        const tuners = { ...get().tuners, [key]: v }
        bus.tuners[key] = v as never
        set({ tuners })
      },
      setBand(band, key, v) {
        const t = get().tuners
        const tuners = { ...t, bands: { ...t.bands, [band]: { ...t.bands[band], [key]: v } } }
        bus.tuners.bands[band][key] = v
        set({ tuners })
      },
      setMod(key, v) {
        const t = get().tuners
        bus.tuners.mods[key] = v
        set({ tuners: { ...t, mods: { ...t.mods, [key]: v } } })
      },
      setPalette(index) {
        bus.tuners.palette = index
        set({ tuners: { ...get().tuners, palette: index } })
      },
      replaceTuners(t) {
        const clean = sanitizeTuners(t)
        bus.tuners = cloneTuners(clean)
        set({ tuners: clean })
      },
      resetTuners() {
        bus.tuners = cloneTuners(DEFAULT_TUNERS)
        bus.overrides.clear()
        set({ tuners: cloneTuners(DEFAULT_TUNERS) })
      },
      setRules(rules) {
        set({ rules })
      },
      setRulesEnabled(v) {
        set({ rulesEnabled: v })
      },
      setScene(i) {
        requestScene(i)
        set({ scene: i })
      },
      syncScene(i) {
        if (get().scene !== i) set({ scene: i })
      },
      setDrawer(d) {
        set({ drawer: d })
      },
      toggleDrawer(d) {
        set({ drawer: get().drawer === d ? 'none' : d })
      },
      setHudPinned(v) {
        set({ hudPinned: v })
      },
      addSource(s) {
        const rest = get().sources.filter((x) => x.uri !== s.uri)
        set({ sources: [s, ...rest].slice(0, 60) })
      },
      removeSource(uri) {
        set({ sources: get().sources.filter((x) => x.uri !== uri) })
      },
      setCurrentUri(uri) {
        set({ currentUri: uri })
      },
      toast(text, tone = 'info') {
        const id = toastId++
        set({ toasts: [...get().toasts, { id, text, tone }].slice(-4) })
        setTimeout(() => get().dismissToast(id), tone === 'error' ? 7000 : 4000)
      },
      dismissToast(id) {
        set({ toasts: get().toasts.filter((t) => t.id !== id) })
      },
    }),
    {
      name: 'ackerworks-viz',
      version: 1,
      partialize: (s) => ({ tuners: s.tuners, rules: s.rules, rulesEnabled: s.rulesEnabled, scene: s.scene, sources: s.sources, currentUri: s.currentUri, syncOffsetMs: s.syncOffsetMs }),
      onRehydrateStorage: () => (state) => {
        if (!state) return
        state.tuners = sanitizeTuners(state.tuners)
        bus.tuners = cloneTuners(state.tuners)
        requestScene(state.scene ?? 0)
        bus.audioSync.offsetMs = Number(state.syncOffsetMs) || 0
      },
    },
  ),
)
