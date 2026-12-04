import { useEffect, useRef, useState } from 'react'
import { bus } from '../core/bus'
import { useUI } from '../core/store'
import { Engine } from '../render/Engine'
import { SCENES } from '../render/scenes'
import { startRuleRunner } from '../rules/runner'
import { audioEngine } from '../audio/AudioEngine'
import { spotifyEmbed } from '../spotify/embed'
import { findSpotifyLink } from '../spotify/links'
import { fetchMeta } from '../spotify/embed'
import { Meters } from './Meters'
import { DebugMeter } from './DebugMeter'
import { MiniPlayer, linkTabAudio, startHubStream, useAudioStatus, useHub } from './MiniPlayer'
import { hubClient } from '../hub/client'
import { canCaptureTab } from '../core/device'
import { LibraryDrawer, RulesDrawer, ScenesDrawer, TunersDrawer } from './Drawers'
import { IconFull, IconGrid, IconLibrary, IconRules, IconSliders } from './icons'

const AUDIO_EXT = /\.(mp3|wav|flac|ogg|oga|m4a|aac|opus|webm)$/i

async function playSpotifyText(text: string): Promise<boolean> {
  const ref = findSpotifyLink(text)
  if (!ref) return false
  const ui = useUI.getState()
  ui.setCurrentUri(ref.uri)
  try {
    const m = await fetchMeta(ref)
    ui.addSource({ uri: ref.uri, url: ref.url, type: ref.type, title: m.title, thumb: m.thumb, addedAt: Date.now() })
  } catch {
    ui.addSource({ uri: ref.uri, url: ref.url, type: ref.type, title: `Spotify ${ref.type}`, addedAt: Date.now() })
  }
  return true
}

async function openFile(f: File): Promise<void> {
  try {
    await audioEngine.openFile(f)
  } catch (e) {
    useUI.getState().toast(`Could not play ${f.name}: ${(e as Error).message}`, 'error')
  }
}

function useHudAutoHide(root: React.RefObject<HTMLDivElement | null>) {
  const forcedHidden = useRef(false)
  useEffect(() => {
    let timer = 0
    const el = root.current
    if (!el) return
    const show = () => {
      if (forcedHidden.current) return
      el.classList.remove('hud-hidden')
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const st = useUI.getState()
        if (!st.hudPinned && st.drawer === 'none') el.classList.add('hud-hidden')
      }, 3000)
    }
    show()
    window.addEventListener('pointermove', show)
    window.addEventListener('pointerdown', show)
    return () => {
      window.removeEventListener('pointermove', show)
      window.removeEventListener('pointerdown', show)
      window.clearTimeout(timer)
    }
  }, [root])
  return (hidden: boolean) => {
    forcedHidden.current = hidden
    root.current?.classList.toggle('hud-hidden', hidden)
  }
}

export function App() {
  const host = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const engineRef = useRef<Engine | null>(null)
  const [engineError, setEngineError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const scene = useUI((s) => s.scene)
  const drawer = useUI((s) => s.drawer)
  const toasts = useUI((s) => s.toasts)
  const currentUri = useUI((s) => s.currentUri)
  const audio = useAudioStatus()
  const hub = useHub()
  const setHudHidden = useHudAutoHide(root)
  const [welcome, setWelcome] = useState(true)
  const [debug, setDebug] = useState(() => new URLSearchParams(location.search).has("debug"))

  // Engine + rule runner (once)
  useEffect(() => {
    let disposed = false
    const params = new URLSearchParams(location.search)
    const forced = params.get('scene')
    if (forced) useUI.getState().setScene(Math.max(0, Math.min(SCENES.length - 1, parseInt(forced, 10) - 1)))
    if (params.has('demo')) setWelcome(false)
    Engine.create(host.current!)
      .then((e) => {
        if (disposed) return
        engineRef.current = e
        e.onSceneChange = (i) => useUI.getState().syncScene(i)
        bus.scene.serial++ // make sure the engine picks up the persisted scene
        ;(window as unknown as { __viz: unknown }).__viz = { engine: e, bus, ui: useUI, audio: audioEngine }
        // Precompile every scene in the background so switches never hitch on shader compiles
        const idle = (cb: () => void) => (typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(cb, { timeout: 1500 }) : globalThis.setTimeout(cb, 200))
        let i = 0
        const next = () => {
          if (disposed || i >= SCENES.length) return
          void e.warm(i++).finally(() => idle(next))
        }
        if (!new URLSearchParams(location.search).has('nowarm')) window.setTimeout(() => idle(next), 1500)
      })
      .catch((err) => {
        console.error(err)
        setEngineError((err as Error).message || 'Graphics initialisation failed')
      })
    const stop = startRuleRunner()
    hubClient.start()
    return () => {
      disposed = true
      stop()
    }
  }, [])

  // Keyboard shortcuts
  useEffect(() => {
    let hudHidden = false
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      const ui = useUI.getState()
      const digit = e.code.startsWith('Digit') ? parseInt(e.code.slice(5), 10) : NaN
      if (!Number.isNaN(digit)) {
        const base = digit === 0 ? 9 : digit - 1
        ui.setScene(e.shiftKey ? base + 10 : base)
        e.preventDefault()
        return
      }
      switch (e.key.toLowerCase()) {
        case ' ':
          e.preventDefault()
          if (audioEngine.status.source === 'file') audioEngine.toggleFile()
          else if (audioEngine.status.source === 'hub') void hubClient.playPause().catch(() => undefined)
          else if (hubClient.state.availability === 'online') void startHubStream()
          else spotifyEmbed.togglePlay()
          break
        case 'd':
          setDebug((v) => !v)
          break
        case 'h':
          hudHidden = !hudHidden
          setHudHidden(hudHidden)
          break
        case 'f':
          if (document.fullscreenElement) void document.exitFullscreen()
          else void document.documentElement.requestFullscreen().catch(() => undefined)
          break
        case '[':
          ui.setScene((bus.scene.target - 1 + SCENES.length) % SCENES.length)
          break
        case ']':
          ui.setScene((bus.scene.target + 1) % SCENES.length)
          break
        case 'l':
          ui.toggleDrawer('library')
          break
        case 't':
          ui.toggleDrawer('tuners')
          break
        case 'r':
          ui.toggleDrawer('rules')
          break
        case 's':
          ui.toggleDrawer('scenes')
          break
        case 'a':
          void linkTabAudio()
          break
        case 'escape':
          ui.setDrawer('none')
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setHudHidden])

  // Paste a Spotify link anywhere
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      const text = e.clipboardData?.getData('text') ?? ''
      void playSpotifyText(text).then((ok) => ok && setWelcome(false))
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('audio/') || AUDIO_EXT.test(f.name))
    if (file) {
      setWelcome(false)
      await openFile(file)
      return
    }
    const text = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')
    if (await playSpotifyText(text)) setWelcome(false)
    else useUI.getState().toast('Drop an audio file or a Spotify link.', 'error')
  }

  // Touch: horizontal swipe on the canvas changes scene (left = next, right = previous)
  const swipe = useRef<{ x: number; y: number; lx: number; ly: number; t: number } | null>(null)
  const onSwipeStart = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') return
    swipe.current = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now() }
  }
  const onSwipeMove = (e: React.PointerEvent) => {
    const s0 = swipe.current
    if (s0) {
      s0.lx = e.clientX
      s0.ly = e.clientY
    }
  }
  const onSwipeEnd = (e: React.PointerEvent) => {
    const s0 = swipe.current
    swipe.current = null
    if (!s0) return
    // Some browsers report the touch-start point on pointerup; use the last move as well.
    const ex = Math.abs(e.clientX - s0.x) > Math.abs(s0.lx - s0.x) ? e.clientX : s0.lx
    const ey = Math.abs(e.clientX - s0.x) > Math.abs(s0.lx - s0.x) ? e.clientY : s0.ly
    const dx = ex - s0.x
    const dy = ey - s0.y
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return
    const n = SCENES.length
    useUI.getState().setScene((bus.scene.target + (dx < 0 ? 1 : -1) + n) % n)
  }

  const def = SCENES[scene] ?? SCENES[0]
  const btn = 'rounded-full p-2.5 sm:p-2 text-white/70 transition hover:bg-white/10 hover:text-white'
  const ui = useUI.getState()

  return (
    <div
      ref={root}
      className="relative h-full w-full select-none overflow-hidden"
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => void onDrop(e)}
    >
      <div ref={host} className="absolute inset-0 touch-none" onPointerDown={onSwipeStart} onPointerMove={onSwipeMove} onPointerUp={onSwipeEnd} onPointerCancel={() => (swipe.current = null)} />

      {/* Top bar */}
      <div className="hud pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2 pt-[max(0.5rem,env(safe-area-inset-top))] sm:p-4">
        <div className="glass pointer-events-auto flex min-w-0 shrink items-center gap-3 rounded-2xl px-3 py-2 sm:px-4 sm:py-2.5">
          <div className="h-6 w-6 rounded-full bg-[radial-gradient(circle_at_35%_35%,#fff,#ff4fd8_35%,#01b7e0_70%,#06041c)] shadow-[0_0_18px_rgba(1,183,224,.6)]" />
          <div className="min-w-0">
            <div className="truncate text-[10px] font-semibold uppercase tracking-[0.32em] text-white/50">Ackerworks Viz</div>
            <div className="truncate text-sm font-medium">
              <span className="mr-1.5 font-mono text-white/40">{String(scene + 1).padStart(2, '0')}</span>
              {def.name}
            </div>
          </div>
          <div className="ml-2 hidden md:block">
            <Meters />
          </div>
        </div>
        <div className="glass pointer-events-auto flex shrink-0 items-center gap-0.5 rounded-2xl p-1 sm:gap-1 sm:p-1.5">
          <button className={btn} title="Library (L)" onClick={() => ui.toggleDrawer('library')}><IconLibrary /></button>
          <button className={btn} title="Scenes (S)" onClick={() => ui.toggleDrawer('scenes')}><IconGrid /></button>
          <button className={btn} title="Tuners (T)" onClick={() => ui.toggleDrawer('tuners')}><IconSliders /></button>
          <button className={btn} title="Rule chain (R)" onClick={() => ui.toggleDrawer('rules')}><IconRules /></button>
          <button className={`${btn} font-mono text-[11px]`} title="Live data (D)" aria-label="Live data" onClick={() => setDebug((v) => !v)}>D</button>
          <button className={`${btn} ${'requestFullscreen' in document.documentElement ? '' : 'hidden'}`} title="Fullscreen (F)" onClick={() => (document.fullscreenElement ? void document.exitFullscreen() : void document.documentElement.requestFullscreen().catch(() => undefined))}><IconFull /></button>
        </div>
      </div>

      {debug && <DebugMeter onClose={() => setDebug(false)} />}
      {drawer === 'library' && <LibraryDrawer />}
      {drawer === 'tuners' && <TunersDrawer />}
      {drawer === 'rules' && <RulesDrawer />}
      {drawer === 'scenes' && <ScenesDrawer />}

      <MiniPlayer onOpenFile={() => fileInput.current?.click()} />
      <input
        id="file-input"
        ref={fileInput}
        type="file"
        accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) {
            setWelcome(false)
            void openFile(f)
          }
          e.target.value = ''
        }}
      />

      {/* Welcome */}
      {welcome && audio.source === 'none' && !currentUri && (
        <div className="hud pointer-events-none absolute inset-0 grid place-items-center p-6">
          <div className="glass pointer-events-auto max-w-md rounded-3xl p-7 text-center">
            <div className="text-[10px] font-semibold uppercase tracking-[0.4em] text-white/45">viz.ackerworks.com</div>
            <h1 className="mt-2 bg-gradient-to-r from-cyan-200 via-fuchsia-300 to-amber-100 bg-clip-text text-3xl font-semibold text-transparent">Let the music paint.</h1>
            {hub.availability === 'online' ? (
              <p className="mt-3 text-sm leading-relaxed text-white/60">Your home hub is online. Tap <b>Play from home hub</b>, then pick music in Library or choose the Spotify device <b>{hub.status?.device ?? 'Ackerworks Viz'}</b> in the Spotify app.</p>
            ) : canCaptureTab ? (
              <p className="mt-3 text-sm leading-relaxed text-white/60">Paste a Spotify link (or drop one here), press play in the mini player, then <b>Link audio</b>. Or drop an audio file.</p>
            ) : (
              <p className="mt-3 text-sm leading-relaxed text-white/60">On phones, Spotify plays through your home hub, which streams the real audio here. Or open an audio file from this phone. Swipe left or right to change scenes.</p>
            )}
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {hub.availability === 'online' ? (
                <button onClick={() => { setWelcome(false); void startHubStream() }} className="rounded-full bg-white px-4 py-2 text-sm font-medium text-black">Play from home hub</button>
              ) : (
                <button onClick={() => { ui.setDrawer('library'); setWelcome(false) }} className="rounded-full bg-white px-4 py-2 text-sm font-medium text-black">{canCaptureTab ? 'Add Spotify link' : 'Home hub setup'}</button>
              )}
              <button onClick={() => fileInput.current?.click()} className="rounded-full bg-white/10 px-4 py-2 text-sm hover:bg-white/15">Open audio file</button>
            </div>
            <p className="mt-5 hidden font-mono text-[10px] leading-relaxed text-white/35 sm:block">1–0 / ⇧1–0 scenes · [ ] prev/next · Space play · H hide · F fullscreen · A link audio</p>
          </div>
        </div>
      )}

      {dragging && <div className="pointer-events-none absolute inset-4 grid place-items-center rounded-3xl border-2 border-dashed border-white/30 bg-black/30 text-sm text-white/70">Drop an audio file or Spotify link</div>}

      {engineError && (
        <div className="absolute inset-0 grid place-items-center p-6">
          <div className="glass max-w-md rounded-2xl p-6 text-sm text-white/80">
            <div className="mb-2 font-semibold">Graphics could not start</div>
            {engineError}. This visualizer needs WebGPU or WebGL2 — try a current Chrome, Edge, Safari or Firefox.
          </div>
        </div>
      )}

      {/* Toasts */}
      <div className="pointer-events-none absolute top-20 left-1/2 flex -translate-x-1/2 flex-col items-center gap-2">
        {toasts.map((t) => (
          <div key={t.id} className={`glass pointer-events-auto rounded-full px-4 py-2 text-xs ${t.tone === 'error' ? 'text-rose-200' : 'text-white/85'}`} onClick={() => ui.dismissToast(t.id)}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  )
}
