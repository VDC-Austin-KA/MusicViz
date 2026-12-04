/**
 * Bottom mini player. Two media sources, both analyzed from the real signal:
 *  - Home hub (preferred, works on phones anywhere): the hub's Spotify Connect speaker streams the
 *    decoded audio here; we play it (→ phone speaker / Bluetooth / CarPlay) and analyze it.
 *  - Spotify embed + "Link audio" tab capture (desktop browsers without a hub).
 * Progress bars update via rAF + direct DOM writes (no per-frame renders).
 */
import { useEffect, useRef, useState } from 'react'
import { bus, playbackPositionMs } from '../core/bus'
import { useUI } from '../core/store'
import { audioEngine, type AudioStatus } from '../audio/AudioEngine'
import { spotifyEmbed, type EmbedState } from '../spotify/embed'
import { parseSpotify } from '../spotify/links'
import { canCaptureTab, isMobile } from '../core/device'
import { hubClient, type HubState } from '../hub/client'
import { IconFile, IconHome, IconLink, IconNext, IconPause, IconPlay, IconPrev, IconSpotify } from './icons'

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function useAudioStatus(): AudioStatus {
  const [s, set] = useState(audioEngine.status)
  useEffect(() => audioEngine.onStatus(set), [])
  return s
}

export function useEmbedState(): EmbedState {
  const [s, set] = useState(spotifyEmbed.state)
  useEffect(() => spotifyEmbed.on(set), [])
  return s
}

export function useHub(): HubState {
  const [s, set] = useState(hubClient.state)
  useEffect(() => hubClient.on(set), [])
  return s
}

const toastErr = (e: unknown) => {
  const msg = audioEngine.status.error || (e as Error).message
  if (msg) useUI.getState().toast(msg, 'error')
}

/** Start playing + analyzing the home hub stream on this device (call from a tap/click). */
export async function startHubStream(): Promise<void> {
  try {
    await audioEngine.openHub()
  } catch (e) {
    toastErr(e)
  }
}

/** Desktop: share this tab's audio. Without tab capture (phones), point to the home hub instead. */
export async function linkTabAudio(): Promise<void> {
  const ui = useUI.getState()
  if (hubClient.state.availability === 'online') return startHubStream()
  if (!canCaptureTab) {
    ui.setDrawer('library')
    ui.toast('Phones play Spotify through your home hub. See Library → Home hub.', 'info')
    return
  }
  try {
    await audioEngine.captureTab()
    ui.toast('Audio linked. The visuals now follow what this tab plays.')
  } catch (e) {
    toastErr(e)
  }
}

export function MiniPlayer({ onOpenFile }: { onOpenFile: () => void }) {
  const embedHost = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const time = useRef<HTMLSpanElement>(null)
  const currentUri = useUI((s) => s.currentUri)
  const audio = useAudioStatus()
  const embed = useEmbedState()
  const hub = useHub()
  const showFile = audio.source === 'file'
  const hubMode = !showFile && (audio.source === 'hub' || hub.availability === 'online')

  // Mount/refresh the Spotify embed (desktop, no-hub mode only)
  useEffect(() => {
    if (hubMode) return
    const ref = currentUri ? parseSpotify(currentUri) : null
    if (!ref || !embedHost.current) return
    spotifyEmbed.mount(embedHost.current, ref, isMobile || window.innerWidth < 640 ? 80 : 152).catch((e) => useUI.getState().toast((e as Error).message, 'error'))
  }, [currentUri, hubMode])

  // progress (rAF → DOM)
  useEffect(() => {
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const pb = bus.playback
      const pos = playbackPositionMs()
      const dur = pb.durationMs || 1
      if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, pos / dur)})`
      if (time.current) time.current.textContent = pb.durationMs ? `${fmt(pos)} / ${fmt(pb.durationMs)}` : ''
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  const seek = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
    if (hubMode) {
      const d = hub.track?.duration
      if (d) void hubClient.seek(f * d).catch(toastErr)
      return
    }
    const dur = bus.playback.durationMs / 1000
    if (!dur) return
    if (showFile) audioEngine.seekFile(f * dur)
    else spotifyEmbed.seek(f * dur)
  }

  const hubListening = audio.source === 'hub'
  const toggle = async () => {
    if (showFile) return audioEngine.toggleFile()
    if (hubMode) {
      // First tap on this device starts the stream; Spotify itself is paused/resumed on the hub.
      if (!audioEngine.hubPlaying) {
        await startHubStream()
        if (hub.paused && hub.track) await hubClient.playPause().catch(toastErr)
        return
      }
      return hubClient.playPause().catch(toastErr)
    }
    spotifyEmbed.togglePlay()
  }
  const paused = showFile ? !!audioEngine.file?.paused : hubMode ? !hubListening || hub.paused : embed.paused
  const hubTitle = hub.track ? hub.track.name : hub.status?.auth ? 'Link Spotify to your hub' : 'Pick music in Library or the Spotify app'
  const hubSub = hub.track ? hub.track.artist_names.join(', ') : hub.status?.device ? `Spotify device: ${hub.status.device}` : ''
  const title = showFile ? audio.label : hubMode ? hubTitle : embed.trackMeta?.title || embed.meta?.title || (currentUri ? 'Spotify' : 'No source yet')
  const linked = audio.source !== 'none'
  const iconBtn = 'grid h-10 w-10 shrink-0 place-items-center rounded-full text-white/75 transition hover:bg-white/10 hover:text-white sm:h-9 sm:w-9'

  return (
    <div className="hud glass pointer-events-auto absolute bottom-[max(0.5rem,env(safe-area-inset-bottom))] left-1/2 w-[min(760px,calc(100vw-1rem))] -translate-x-1/2 rounded-2xl p-3 shadow-2xl sm:bottom-4">
      <div className="flex items-center gap-2 sm:gap-3">
        {hubMode && hub.track?.album_cover_url && <img src={hub.track.album_cover_url} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" />}
        {hubMode && <button onClick={() => void hubClient.prev().catch(toastErr)} className={`${iconBtn} hidden min-[420px]:grid`} aria-label="Previous"><IconPrev width={16} height={16} /></button>}
        <button onClick={() => void toggle()} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-black transition hover:scale-105 sm:h-10 sm:w-10" aria-label={paused ? 'Play' : 'Pause'}>
          {paused ? <IconPlay /> : <IconPause />}
        </button>
        {hubMode && <button onClick={() => void hubClient.next().catch(toastErr)} className={iconBtn} aria-label="Next"><IconNext width={16} height={16} /></button>}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 truncate text-sm font-medium">
            {!showFile && (hubMode ? <IconHome width={14} height={14} className="shrink-0 text-emerald-300" /> : currentUri && <IconSpotify width={14} height={14} />)}
            <span className="truncate">{title}</span>
            {audio.analyzing && <span className="text-[10px] text-white/50">analyzing transients…</span>}
          </div>
          {hubMode && hubSub && <div className="truncate text-[11px] text-white/50">{hubSub}</div>}
          <div className="mt-1 flex items-center gap-2">
            <div onPointerDown={seek} className="relative flex h-6 flex-1 cursor-pointer touch-none items-center">
              <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/10"><div ref={bar} className="absolute inset-0 origin-left bg-gradient-to-r from-cyan-300 via-fuchsia-400 to-amber-200" style={{ transform: 'scaleX(0)' }} /></div>
            </div>
            <span ref={time} className="w-20 shrink-0 text-right font-mono text-[10px] text-white/50" />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {hubMode ? (
            hub.status?.auth ? (
              <a href={hub.status.auth.url} target="_blank" rel="noreferrer" className="rounded-full bg-[#1ed760] px-3 py-2 text-xs font-semibold text-black sm:py-1.5">Link Spotify</a>
            ) : (
              <span className={`hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium min-[480px]:flex ${hubListening ? 'bg-emerald-400/15 text-emerald-200 ring-1 ring-emerald-300/30' : 'bg-white/10 text-white/70'}`}>
                <IconHome width={13} height={13} /> {hubListening ? 'Streaming' : 'Hub ready'}
              </span>
            )
          ) : (
            canCaptureTab && (
              <button
                onClick={() => void linkTabAudio()}
                className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium transition sm:py-1.5 ${linked ? 'bg-emerald-400/15 text-emerald-200 ring-1 ring-emerald-300/30' : 'bg-fuchsia-500/90 text-white shadow-[0_0_20px_rgba(255,79,216,.5)] hover:bg-fuchsia-400'}`}
                title="Share this tab's audio with the visualizer (choose this tab, keep 'Share tab audio' on)"
              >
                <IconLink width={14} height={14} /> <span className="hidden min-[400px]:inline">{audio.source === 'tab' ? 'Audio linked' : linked ? audio.label.slice(0, 16) : 'Link audio'}</span>
              </button>
            )
          )}
          <button onClick={onOpenFile} className={iconBtn} title="Play a local audio file">
            <IconFile />
          </button>
        </div>
      </div>
      <div className={`mt-3 overflow-hidden rounded-xl transition-all ${currentUri && !showFile && !hubMode ? '' : 'hidden'}`}>
        <div ref={embedHost} className="min-h-[80px]" />
        <p className="mt-1 text-center text-[10px] uppercase tracking-widest text-white/35">
          Full tracks when you're signed in to Spotify in this browser · otherwise 30 s previews
        </p>
      </div>
    </div>
  )
}
