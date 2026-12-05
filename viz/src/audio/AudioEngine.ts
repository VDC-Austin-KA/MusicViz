/**
 * AudioEngine — owns the AudioContext, the analyzer AudioWorklet and the three input modes.
 * Every mode analyzes the actual media signal (never a microphone):
 *  1. Home hub stream: the decoded Spotify audio from KA's home hub (go-librespot), played here
 *     and analyzed here, so visuals are locked to what you hear (phone → car stereo included).
 *  2. Tab capture (getDisplayMedia; video track discarded immediately), desktop browsers only.
 *  3. Local file (drag & drop / picker) with scrubbing and offline lookahead kicks.
 * Frames from the worklet go straight into FeatureProcessor → bus.live. No React here.
 * When the output has latency (Bluetooth / CarPlay), frames are held back by that much so the
 * visuals land when the sound is heard, not when it is decoded.
 */
import workletUrl from './worklet/analyzer.worklet.ts?worker&url'
import OfflineWorker from './offline.worker.ts?worker'
import { bus, tuner } from '../core/bus'
import { cloneTuners, type Tuners } from '../core/tuners'
import { FeatureProcessor } from './dsp/processor'
import { nextKickIndex } from './dsp/offline'
import { Anticipator, nextEvent, type LookaheadSource, type SongEvent } from './dsp/anticipation'
import { FRAME } from './dsp/features'
import { HUB_BASE } from '../hub/client'
import { HubFeatureFeed } from '../hub/features'
import { isIOS } from '../core/device'

export type SourceKind = 'none' | 'tab' | 'file' | 'hub'
const HOP = 512

type Listener = (s: AudioStatus) => void
export interface AudioStatus {
  source: SourceKind
  label: string
  fileName?: string
  analyzing?: boolean
  error?: string
}

class AudioEngineImpl {
  private ctx: AudioContext | null = null
  private node: AudioWorkletNode | null = null
  private processor: FeatureProcessor | null = null
  private current: { disconnect(): void; stop?(): void } | null = null
  private stream: MediaStream | null = null
  private media: HTMLAudioElement | null = null
  private mediaNode: MediaElementAudioSourceNode | null = null
  private fileUrl: string | null = null
  private kicks: Float32Array | null = null
  private kickIdx = 0
  private analysisId = 0
  private worker: Worker | null = null
  private eff: Tuners = cloneTuners(bus.tuners)
  private listeners = new Set<Listener>()
  /** Frames waiting for the output latency to pass (copies; pool frames go back to the worklet). */
  private delayQ: { at: number; frame: Float32Array }[] = []
  private hubRetry = 0
  /** Hub-computed analysis (iPhone/Safari, or wherever the local analyser hears silence) */
  private hubFeed: HubFeatureFeed | null = null
  private hubProcessor: FeatureProcessor | null = null
  private localZeroSec = 0
  /** Predicts drops / breakdowns / stops (live inference + look-ahead when future audio exists) */
  private anticipator = new Anticipator()
  /** Whole-song moments of a local file (offline analysis) */
  private songEvents: SongEvent[] | null = null
  private fileLook: LookaheadSource = {
    peek: () => {
      const el = this.media
      if (!el || !this.songEvents) return null
      const heard = el.currentTime - this.outputDelayMs() / 1000
      const e = nextEvent(this.songEvents, heard)
      return e ? { event: e, eta: e.at - heard } : null
    },
    horizon: () => (this.media && this.songEvents ? Math.max(0, (this.media.duration || 0) - this.media.currentTime) : 0),
  }
  /** Desktop playing the hub stream: analyzes locally but reads the hub feed for the future only */
  private lookFeed: HubFeatureFeed | null = null
  private dropTarget: FeatureProcessor | null = null
  status: AudioStatus = { source: 'none', label: 'No audio' }

  constructor() {
    this.anticipator.onPredictedDrop = () => this.dropTarget?.triggerPredictedDrop()
    bus.anticip = this.anticipator.state
  }

  onStatus(fn: Listener): () => void {
    this.listeners.add(fn)
    fn(this.status)
    return () => this.listeners.delete(fn)
  }

  private setStatus(s: Partial<AudioStatus>): void {
    this.status = { ...this.status, ...s }
    for (const l of this.listeners) l(this.status)
  }

  get audioContext(): AudioContext | null {
    return this.ctx
  }

  /** Must be called from a user gesture the first time. */
  async ensure(): Promise<AudioContext> {
    if (!this.ctx) {
      const ctx = new AudioContext({ latencyHint: 'interactive' })
      await ctx.audioWorklet.addModule(workletUrl)
      const node = new AudioWorkletNode(ctx, 'viz-analyzer', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
      const sink = ctx.createGain()
      sink.gain.value = 0
      node.connect(sink).connect(ctx.destination) // keeps the node pulled by the graph; silent
      const frameRate = ctx.sampleRate / HOP
      this.processor = new FeatureProcessor(frameRate)
      const dt = HOP / ctx.sampleRate
      node.port.onmessage = (e: MessageEvent<Float32Array>) => this.onRaw(e.data, dt)
      this.ctx = ctx
      this.node = node
    }
    if (this.ctx.state !== 'running') await this.ctx.resume()
    return this.ctx
  }

  /** Visual delay = what the output stage adds before the sound is actually heard. */
  outputDelayMs(): number {
    const ctx = this.ctx
    if (!ctx) return 0
    const out = (ctx.outputLatency || 0) + (ctx.baseLatency || 0)
    return Math.max(0, Math.min(800, out * 1000 + bus.audioSync.offsetMs))
  }

  private onRaw(frame: Float32Array, dt: number): void {
    const delay = this.status.source === 'tab' ? 0 : this.outputDelayMs()
    if (delay < 4 && this.delayQ.length === 0) {
      this.onFrame(frame, dt)
      if (frame.length === FRAME.LENGTH) this.node?.port.postMessage(frame, [frame.buffer])
      return
    }
    const now = performance.now()
    this.delayQ.push({ at: now + delay, frame: frame.slice() })
    if (frame.length === FRAME.LENGTH) this.node?.port.postMessage(frame, [frame.buffer])
    while (this.delayQ.length && this.delayQ[0].at <= now) this.onFrame(this.delayQ.shift()!.frame, dt)
    if (this.delayQ.length > 200) this.delayQ.splice(0, this.delayQ.length - 200)
  }

  private onFrame(frame: Float32Array, dt: number, viaHub = false): void {
    if (this.hubFeed && !viaHub) return
    if (!viaHub && this.status.source === 'hub' && this.media && !this.media.paused && this.media.currentTime > 1) {
      // Some browsers (iOS/Safari) hand Web Audio pure zeros for live streams. If the element is
      // clearly playing but the analyser hears digital silence, switch to the hub's analysis.
      this.localZeroSec = frame[FRAME.RMS] < 1e-7 ? this.localZeroSec + dt : 0
      if (this.localZeroSec > 2) this.startHubFeed()
    }
    const p = viaHub ? this.hubProcessor : this.processor
    if (!p || (!viaHub && !this.node)) return
    // Effective tuners = user tuners + live rule-chain overrides (no allocation)
    const t = bus.tuners
    const eff = this.eff
    eff.bands = t.bands
    eff.response = tuner('response')
    eff.intensity = tuner('intensity')
    eff.hueSpeed = tuner('hueSpeed')
    eff.pitchBend = tuner('pitchBend')
    if (this.status.source === 'file' && this.media && this.kicks) {
      const now = this.media.currentTime
      // fire precomputed kicks exactly on time (zero detection latency)
      while (this.kickIdx < this.kicks.length && this.kicks[this.kickIdx] <= now + dt * 0.5) {
        if (now - this.kicks[this.kickIdx] < 0.08) p.triggerLookaheadKick()
        this.kickIdx++
      }
      const pb = bus.playback
      pb.positionMs = now * 1000
      pb.durationMs = (this.media.duration || 0) * 1000
      pb.paused = this.media.paused
      pb.stamp = performance.now()
    }
    p.process(frame, dt, eff, bus.live)
    const look = this.status.source === 'file' ? this.fileLook : this.hubFeed ?? this.lookFeed
    this.dropTarget = p
    const A = this.anticipator.push(bus.live, dt, look)
    // With future audio in view, trust it: the detector may not call a drop unless look-ahead
    // also sees one around now (loud build-ups and song intros are not drops).
    const ahead = A.source === 'lookahead' && A.horizon > 1
    const nearMoment = (A.kind === 'drop' || A.kind === 'lift') && A.eta < 3
    p.dropSoon = ahead && ((A.kind === 'drop' && A.eta < 4) || (!nearMoment && this.anticipator.sinceMoment > 3))
    bus.live.active = true
    bus.analysis.path = viaHub ? 'hub' : 'local'
  }

  private hubSid = ''

  private startHubFeed(): void {
    if (this.hubFeed || !this.media || !this.hubSid) return
    this.lookFeed?.stop()
    this.lookFeed = null
    this.hubProcessor ??= new FeatureProcessor(44100 / HOP)
    this.hubProcessor.reset(bus.live)
    const el = this.media
    this.hubFeed = new HubFeatureFeed(this.hubSid, el, () => this.hubOutputDelayMs() / 1000, (f, dt) => this.onFrame(f, dt, true))
    void this.hubFeed.start()
  }

  private stopHubFeed(): void {
    this.hubFeed?.stop()
    this.hubFeed = null
    this.lookFeed?.stop()
    this.lookFeed = null
    this.localZeroSec = 0
  }

  /** Look-ahead only: the hub's analysis runs ahead of playback, so it can see drops coming. */
  private startLookFeed(): void {
    if (!this.media || !this.hubSid) return
    this.lookFeed?.stop()
    const el = this.media
    this.lookFeed = new HubFeatureFeed(this.hubSid, el, () => this.outputDelayMs() / 1000, () => undefined, false)
    void this.lookFeed.start()
  }

  /** Output delay for the directly-played element (no Web Audio graph on iOS). */
  private hubOutputDelayMs(): number {
    const ctx = this.ctx
    const out = ctx && !isIOS ? (ctx.outputLatency || 0) + (ctx.baseLatency || 0) : 0
    return Math.max(-200, Math.min(800, out * 1000 + bus.audioSync.offsetMs))
  }

  /** Debug info for the meter: analysis source, look-ahead, frame rate. */
  analysisInfo(): { path: string; leadMs: number; fps: number } {
    if (this.hubFeed) return { path: this.hubFeed.ready ? 'hub (synced)' : 'hub (connecting)', leadMs: this.hubFeed.leadMs, fps: this.hubFeed.fps }
    if (this.lookFeed) return { path: `${bus.analysis.path} + hub look-ahead`, leadMs: this.lookFeed.leadMs, fps: 0 }
    return { path: bus.analysis.path, leadMs: 0, fps: 0 }
  }

  private detach(): void {
    this.current?.disconnect()
    this.current = null
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    if (this.media) {
      this.media.pause()
      this.mediaNode?.disconnect()
      this.mediaNode = null
      this.media.removeAttribute('src')
      this.media.load()
      this.media = null
    }
    if (this.fileUrl) URL.revokeObjectURL(this.fileUrl)
    this.fileUrl = null
    this.kicks = null
    this.songEvents = null
    this.anticipator.reset()
    this.delayQ.length = 0
    clearTimeout(this.hubRetry)
    this.stopHubFeed()
    this.processor?.reset(bus.live)
    bus.live.active = false
  }

  stop(): void {
    this.detach()
    bus.playback.source = 'none'
    this.setStatus({ source: 'none', label: 'No audio', fileName: undefined, error: undefined, analyzing: false })
  }

  /** One-click tab audio capture. Choose "This tab" and keep "Share tab audio" on. */
  async captureTab(): Promise<void> {
    const ctx = await this.ensure()
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
        preferCurrentTab: true,
        selfBrowserSurface: 'include',
        systemAudio: 'include',
        surfaceSwitching: 'exclude',
      } as DisplayMediaStreamOptions)
    } catch (err) {
      this.setStatus({ error: (err as Error).name === 'NotAllowedError' ? 'Tab capture was cancelled.' : `Tab capture failed: ${(err as Error).message}` })
      throw err
    }
    // Discard the video track immediately — audio only.
    stream.getVideoTracks().forEach((t) => {
      t.stop()
      stream.removeTrack(t)
    })
    const audioTracks = stream.getAudioTracks()
    if (audioTracks.length === 0) {
      this.setStatus({ error: 'No audio was shared. Pick this tab and turn on "Share tab audio".' })
      throw new Error('no-audio-track')
    }
    this.detach()
    const src = ctx.createMediaStreamSource(stream)
    src.connect(this.node!)
    this.current = src
    this.stream = stream
    audioTracks[0].addEventListener('ended', () => {
      if (this.stream === stream) this.stop()
    })
    if (bus.playback.source !== 'spotify') bus.playback.source = 'tab'
    this.setStatus({ source: 'tab', label: 'Tab audio', error: undefined, fileName: undefined })
  }

  /**
   * Play the home hub's live stream here and analyze it. Must be called from a user gesture
   * (autoplay rules). Reconnects by itself if the stream drops (network change, tunnel blip).
   */
  async openHub(): Promise<void> {
    // iOS/Safari never feeds live streams into Web Audio (WebKit 231656): play the element
    // directly there and use the hub's own analysis, aligned to this stream sample-for-sample.
    const direct = isIOS
    const ctx = direct ? null : await this.ensure()
    if (direct) void this.ensure().catch(() => undefined) // still unlock audio for later modes
    this.detach()
    const el = new Audio()
    el.preload = 'none'
    el.setAttribute('playsinline', '')
    const newSid = () => (this.hubSid = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`)
    el.src = `${HUB_BASE}/stream.mp3?sid=${newSid()}`
    if (ctx) {
      const node = ctx.createMediaElementSource(el)
      node.connect(this.node!)
      node.connect(ctx.destination)
      this.mediaNode = node
      this.current = node
    }
    this.media = el
    bus.playback.source = 'hub'
    this.setStatus({ source: 'hub', label: 'Home hub', error: undefined, fileName: undefined, analyzing: false })
    if (direct) this.startHubFeed()
    else this.startLookFeed()
    const reconnect = () => {
      if (this.media !== el || this.status.source !== 'hub') return
      clearTimeout(this.hubRetry)
      this.hubRetry = window.setTimeout(() => {
        if (this.media !== el) return
        const hadFeed = !!this.hubFeed
        this.stopHubFeed()
        el.src = `${HUB_BASE}/stream.mp3?sid=${newSid()}`
        if (hadFeed || direct) this.startHubFeed()
        else this.startLookFeed()
        void el.play().catch(() => undefined)
      }, 1500)
    }
    el.addEventListener('error', reconnect)
    el.addEventListener('ended', reconnect)
    // Safari/iOS fire 'stalled' on live streams while still buffering the first bytes; swapping src
    // then aborts the pending play() ("The operation was aborted"). Only treat it as a drop once
    // audio has actually been playing.
    el.addEventListener('stalled', () => {
      if (el.currentTime > 0) reconnect()
    })
    try {
      await el.play()
    } catch (err) {
      // An AbortError just means a reconnect replaced the source; that retry plays by itself.
      if ((err as Error).name === 'AbortError' && this.media === el) return
      this.setStatus({ error: `The home hub stream did not start: ${(err as Error).message}` })
      throw err
    }
  }

  /** True while the hub stream element is playing locally. */
  get hubPlaying(): boolean {
    return this.status.source === 'hub' && !!this.media && !this.media.paused
  }

  async openFile(file: File): Promise<void> {
    const ctx = await this.ensure()
    this.detach()
    const url = URL.createObjectURL(file)
    const el = new Audio()
    el.src = url
    el.preload = 'auto'
    el.crossOrigin = 'anonymous'
    const node = ctx.createMediaElementSource(el)
    node.connect(this.node!)
    node.connect(ctx.destination)
    this.media = el
    this.mediaNode = node
    this.fileUrl = url
    this.current = node
    bus.playback.source = 'file'
    bus.playback.trackId = `file:${file.name}:${file.size}`
    this.setStatus({ source: 'file', label: file.name.replace(/\.[^.]+$/, ''), fileName: file.name, error: undefined, analyzing: true })
    el.addEventListener('seeked', () => {
      if (this.kicks) this.kickIdx = nextKickIndex(this.kicks, el.currentTime)
    })
    await el.play()
    void this.analyzeFile(file, ctx)
  }

  private async analyzeFile(file: File, ctx: AudioContext): Promise<void> {
    const id = ++this.analysisId
    try {
      const buf = await ctx.decodeAudioData(await file.arrayBuffer())
      const mono = new Float32Array(buf.length)
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const d = buf.getChannelData(c)
        for (let i = 0; i < d.length; i++) mono[i] += d[i] / buf.numberOfChannels
      }
      this.worker ??= new OfflineWorker()
      type Res = { id: number; kicks: Float32Array; bpm: number; events: SongEvent[] }
      const res = await new Promise<Res>((resolve) => {
        const w = this.worker!
        const handler = (e: MessageEvent<Res>) => {
          if (e.data.id === id) {
            w.removeEventListener('message', handler)
            resolve(e.data)
          }
        }
        w.addEventListener('message', handler)
        w.postMessage({ mono, sampleRate: buf.sampleRate, id }, [mono.buffer])
      })
      if (id !== this.analysisId || !this.media) return
      this.kicks = res.kicks
      this.songEvents = res.events
      this.kickIdx = nextKickIndex(res.kicks, this.media.currentTime)
      this.processor?.beat.seed(res.bpm)
      this.setStatus({ analyzing: false })
    } catch (err) {
      console.warn('[audio] offline analysis failed; live detection only', err)
      this.setStatus({ analyzing: false })
    }
  }

  // ---- File transport ----
  get file(): HTMLAudioElement | null {
    return this.media
  }
  toggleFile(): void {
    if (!this.media) return
    if (this.media.paused) void this.media.play()
    else this.media.pause()
  }
  seekFile(sec: number): void {
    if (this.media) this.media.currentTime = Math.max(0, Math.min(this.media.duration || 0, sec))
  }
  setFileVolume(v: number): void {
    if (this.media) this.media.volume = Math.max(0, Math.min(1, v))
  }
}

export const audioEngine = new AudioEngineImpl()
