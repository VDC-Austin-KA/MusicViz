/**
 * Client for the home hub (viz/hub): a go-librespot Spotify Connect speaker on KA's home computer
 * that streams its decoded audio. Same-origin via the /hub/* Pages Function (dev: Vite proxy).
 *
 * State lives here (not React); UI subscribes with hubClient.on(). Now-playing metadata arrives
 * over Server-Sent Events and is mirrored into bus.playback for the rule chain's timestamp cues.
 */
import { bus } from '../core/bus'
import { paletteFromArt } from '../spotify/embed'

export const HUB_BASE = '/hub'
/** Top-level navigation target that triggers the Cloudflare Access owner sign-in. */
export const HUB_LOGIN_URL = `${HUB_BASE}/login`

export interface HubTrack {
  uri: string
  name: string
  artist_names: string[]
  album_name: string
  album_cover_url: string | null
  position: number
  duration: number
}
export interface HubStatus {
  ok: boolean
  device: string
  listeners: number
  test?: boolean
  ready: boolean
  starting?: boolean
  auth: { url: string; code: string; expires_at: string } | null
  player: { device_name: string; paused: boolean; stopped: boolean; track?: HubTrack | null; volume?: number; context_uri?: string } | null
}
export interface HubPlaylist {
  uri: string
  name: string
  description: string
  owner_username: string
  length: number
  image_url: string | null
}
export interface HubSearchItem {
  uri: string
  name: string
  artist_names?: string[]
  album_cover_url?: string | null
  image_url?: string | null
  owner_username?: string
}

export type HubAvailability = 'unknown' | 'online' | 'offline' | 'unconfigured' | 'forbidden'

export interface HubState {
  availability: HubAvailability
  status: HubStatus | null
  track: HubTrack | null
  paused: boolean
  /** performance.now() when track.position was valid */
  stamp: number
  error?: string
}

type Listener = (s: HubState) => void

class HubClient {
  state: HubState = { availability: 'unknown', status: null, track: null, paused: true, stamp: 0 }
  private listeners = new Set<Listener>()
  private es: EventSource | null = null
  private poll = 0
  private lastCover = ''
  private forbiddenAt = -Infinity

  on(fn: Listener): () => void {
    this.listeners.add(fn)
    fn(this.state)
    return () => this.listeners.delete(fn)
  }

  private set(p: Partial<HubState>): void {
    this.state = { ...this.state, ...p }
    const t = this.state.track
    if (bus.playback.source === 'hub') {
      const pb = bus.playback
      pb.trackId = t?.uri ?? null
      pb.positionMs = t?.position ?? 0
      pb.durationMs = t?.duration ?? 0
      pb.paused = this.state.paused
      pb.stamp = this.state.stamp
    }
    if (t?.album_cover_url && t.album_cover_url !== this.lastCover) {
      this.lastCover = t.album_cover_url
      void paletteFromArt(t.album_cover_url).catch(() => undefined)
    }
    for (const l of this.listeners) l(this.state)
  }

  /** Probe once and keep the status fresh (also keeps the hub's pairing code current). */
  start(): void {
    if (this.poll) return
    void this.refresh()
    this.poll = window.setInterval(() => void this.refresh(), 5000)
  }

  async refresh(): Promise<HubStatus | null> {
    // Public visitors: Access answers /hub/* with a redirect to its login page. Back off then.
    if (this.state.availability === 'forbidden' && performance.now() - this.forbiddenAt < 60_000) return null
    try {
      const r = await fetch(`${HUB_BASE}/api/status`, { cache: 'no-store', redirect: 'manual', credentials: 'same-origin' })
      if (r.type === 'opaqueredirect' || r.status === 401 || r.status === 403) {
        this.forbiddenAt = performance.now()
        return this.fail('forbidden')
      }
      if (r.status === 404) return this.fail('unconfigured')
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string }
        return this.fail(body.error === 'hub-not-configured' || body.error === 'access-not-configured' ? 'unconfigured' : 'offline', body.error)
      }
      const ct = r.headers.get('content-type') || ''
      if (!ct.includes('json')) return this.fail('unconfigured')
      const status = (await r.json()) as HubStatus
      const track = status.player?.track ?? null
      const patch: Partial<HubState> = { availability: 'online', status, error: undefined }
      // Status polling corrects drift; SSE gives instant updates in between.
      if (track) {
        patch.track = track
        patch.paused = !!(status.player?.paused || status.player?.stopped)
        patch.stamp = performance.now()
      } else if (status.player === null || status.player.stopped) {
        patch.track = null
        patch.paused = true
      }
      this.set(patch)
      this.ensureEvents()
      return status
    } catch {
      return this.fail('offline')
    }
  }

  private fail(availability: HubAvailability, error?: string): null {
    this.set({ availability, error })
    this.es?.close()
    this.es = null
    return null
  }

  private ensureEvents(): void {
    if (this.es || typeof EventSource === 'undefined') return
    const es = new EventSource(`${HUB_BASE}/api/events`)
    this.es = es
    es.onmessage = (m) => {
      try {
        const ev = JSON.parse(m.data) as { type: string; data: Record<string, unknown> }
        this.onEvent(ev)
      } catch {
        /* ignore */
      }
    }
    es.onerror = () => {
      es.close()
      if (this.es === es) this.es = null
    }
  }

  private onEvent(ev: { type: string; data: Record<string, unknown> }): void {
    const d = ev.data || {}
    const now = performance.now()
    switch (ev.type) {
      case 'metadata':
        this.set({ track: d as unknown as HubTrack, stamp: now })
        break
      case 'playing':
        this.set({ paused: false, stamp: now, track: this.state.track ? { ...this.state.track, position: this.positionMs(now) } : null })
        break
      case 'paused':
      case 'not_playing':
        this.set({ paused: true, track: this.state.track ? { ...this.state.track, position: this.positionMs(now) } : null, stamp: now })
        break
      case 'stopped':
        this.set({ paused: true, track: null })
        break
      case 'seek':
        if (this.state.track) this.set({ track: { ...this.state.track, position: Number(d.position) || 0, duration: Number(d.duration) || this.state.track.duration }, stamp: now })
        break
      default:
        break
    }
  }

  positionMs(now = performance.now()): number {
    const t = this.state.track
    if (!t) return 0
    if (this.state.paused) return t.position
    return Math.min(t.duration || Infinity, t.position + (now - this.state.stamp))
  }

  // ---- control ----
  private async cmd(name: string, body?: unknown): Promise<void> {
    const r = await fetch(`${HUB_BASE}/api/player/${name}`, {
      method: 'POST',
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!r.ok) throw new Error(r.status === 204 ? 'Spotify is not linked on the hub yet.' : `Hub refused "${name}" (${r.status}).`)
    setTimeout(() => void this.refresh(), 400)
  }
  play(uri: string, skipToUri?: string): Promise<void> {
    return this.cmd('play', skipToUri ? { uri, skip_to_uri: skipToUri } : { uri })
  }
  playPause(): Promise<void> {
    return this.cmd('playpause')
  }
  next(): Promise<void> {
    return this.cmd('next')
  }
  prev(): Promise<void> {
    return this.cmd('prev')
  }
  seek(ms: number): Promise<void> {
    return this.cmd('seek', { position: Math.max(0, Math.round(ms)) })
  }

  // ---- browse ----
  async playlists(): Promise<HubPlaylist[]> {
    const r = await fetch(`${HUB_BASE}/api/library/playlists?limit=100`)
    if (r.status === 204) return []
    if (!r.ok) throw new Error(`Could not load playlists (${r.status}).`)
    return ((await r.json()) as { items: HubPlaylist[] }).items
  }
  async search(q: string, type: 'tracks' | 'playlists' | 'albums' = 'tracks'): Promise<HubSearchItem[]> {
    const r = await fetch(`${HUB_BASE}/api/search/${type}?limit=20&q=${encodeURIComponent(q)}`)
    if (r.status === 204) return []
    if (r.status === 429) throw new Error('Spotify is rate-limiting search; try again in a moment.')
    if (!r.ok) throw new Error(`Search failed (${r.status}).`)
    return ((await r.json()) as { items: HubSearchItem[] }).items
  }
}

export const hubClient = new HubClient()
