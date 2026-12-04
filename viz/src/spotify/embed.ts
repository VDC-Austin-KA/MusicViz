/**
 * Spotify Embed iFrame API wrapper — Spotify as the media source with no Web API, no client ID
 * and no OAuth. Full tracks play when the listener is signed in to Spotify in this browser;
 * otherwise Spotify serves 30-second previews. Playback position feeds bus.playback (rule-chain
 * timestamp cues); metadata comes from Spotify's public oEmbed endpoint.
 */
import { bus } from '../core/bus'
import { extractPalette } from '../core/palettes'
import { parseSpotify, type SpotifyRef } from './links'

interface EmbedController {
  loadUri(uri: string, preferVideo?: boolean, startAt?: number): void
  play(): void
  pause(): void
  resume(): void
  togglePlay(): void
  seek(seconds: number): void
  destroy(): void
  addListener(event: string, cb: (e: { data: Record<string, unknown> }) => void): void
}
interface IFrameAPI {
  createController(el: HTMLElement, opts: { uri: string; width?: string | number; height?: string | number; theme?: string }, cb: (c: EmbedController) => void): void
}
declare global {
  interface Window {
    onSpotifyIframeApiReady?: (api: IFrameAPI) => void
  }
}

export interface Meta {
  title: string
  thumb?: string
}

export interface EmbedState {
  ready: boolean
  paused: boolean
  buffering: boolean
  positionMs: number
  durationMs: number
  playingUri: string | null
  meta: Meta | null
  trackMeta: Meta | null
}

type Listener = (s: EmbedState) => void

let apiPromise: Promise<IFrameAPI> | null = null
function loadApi(): Promise<IFrameAPI> {
  if (apiPromise) return apiPromise
  apiPromise = new Promise((resolve, reject) => {
    window.onSpotifyIframeApiReady = (api) => resolve(api)
    const s = document.createElement('script')
    s.src = 'https://open.spotify.com/embed/iframe-api/v1'
    s.async = true
    s.onerror = () => {
      apiPromise = null
      reject(new Error('Could not load the Spotify player. Check your connection or content blocker.'))
    }
    document.head.appendChild(s)
  })
  return apiPromise
}

const metaCache = new Map<string, Meta>()
export async function fetchMeta(ref: SpotifyRef): Promise<Meta> {
  const hit = metaCache.get(ref.uri)
  if (hit) return hit
  const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(ref.url)}`)
  if (!res.ok) throw new Error(`oEmbed ${res.status}`)
  const j = (await res.json()) as { title?: string; thumbnail_url?: string }
  const meta = { title: j.title || ref.type, thumb: j.thumbnail_url }
  metaCache.set(ref.uri, meta)
  return meta
}

export async function paletteFromArt(url: string): Promise<void> {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = url
  await img.decode()
  const c = document.createElement('canvas')
  c.width = c.height = 40
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) return
  g.drawImage(img, 0, 0, 40, 40)
  bus.palette.album = extractPalette(g.getImageData(0, 0, 40, 40).data)
}

class SpotifyEmbed {
  private ctrl: EmbedController | null = null
  private host: HTMLElement | null = null
  private listeners = new Set<Listener>()
  state: EmbedState = { ready: false, paused: true, buffering: false, positionMs: 0, durationMs: 0, playingUri: null, meta: null, trackMeta: null }

  on(fn: Listener): () => void {
    this.listeners.add(fn)
    fn(this.state)
    return () => this.listeners.delete(fn)
  }
  private emit(patch: Partial<EmbedState>): void {
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l(this.state)
  }

  /** Mount (or re-mount) the embed into `el` with `uri`. */
  async mount(el: HTMLElement, ref: SpotifyRef, height: number): Promise<void> {
    const api = await loadApi()
    if (this.ctrl && this.host === el) {
      this.ctrl.loadUri(ref.uri)
      this.afterLoad(ref)
      return
    }
    this.ctrl?.destroy()
    this.host = el
    const child = document.createElement('div')
    el.replaceChildren(child)
    await new Promise<void>((resolve) => {
      api.createController(child, { uri: ref.uri, width: '100%', height, theme: 'dark' }, (c) => {
        this.ctrl = c
        c.addListener('ready', () => this.emit({ ready: true }))
        c.addListener('playback_update', (e) => {
          const d = e.data as { isPaused?: boolean; isBuffering?: boolean; duration?: number; position?: number }
          const pb = bus.playback
          pb.source = 'spotify'
          pb.positionMs = d.position ?? 0
          pb.durationMs = d.duration ?? 0
          pb.paused = !!d.isPaused
          pb.stamp = performance.now()
          if (d.isPaused !== this.state.paused || d.isBuffering !== this.state.buffering || Math.abs((d.duration ?? 0) - this.state.durationMs) > 500) {
            this.emit({ paused: !!d.isPaused, buffering: !!d.isBuffering, durationMs: d.duration ?? 0 })
          }
          this.state.positionMs = d.position ?? 0 // high-frequency: no emit
        })
        c.addListener('playback_started', (e) => {
          const uri = (e.data as { playingURI?: string }).playingURI ?? null
          bus.playback.trackId = uri
          this.emit({ playingUri: uri })
          const tref = uri ? parseSpotify(uri) : null
          if (tref && tref.type === 'track') {
            fetchMeta(tref)
              .then((m) => {
                this.emit({ trackMeta: m })
                if (m.thumb) void paletteFromArt(m.thumb).catch(() => undefined)
              })
              .catch(() => undefined)
          }
        })
        resolve()
      })
    })
    this.afterLoad(ref)
  }

  private afterLoad(ref: SpotifyRef): void {
    bus.playback.trackId = ref.uri
    this.emit({ meta: null, trackMeta: null, playingUri: null })
    fetchMeta(ref)
      .then((m) => {
        this.emit({ meta: m })
        if (m.thumb) void paletteFromArt(m.thumb).catch(() => undefined)
      })
      .catch(() => this.emit({ meta: { title: `Spotify ${ref.type}` } }))
  }

  togglePlay(): void { this.ctrl?.togglePlay() }
  play(): void { this.ctrl?.play() }
  pause(): void { this.ctrl?.pause() }
  seek(sec: number): void { this.ctrl?.seek(sec) }
  get mounted(): boolean { return !!this.ctrl }
}

export const spotifyEmbed = new SpotifyEmbed()
