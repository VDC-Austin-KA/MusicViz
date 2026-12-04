import { useEffect, useRef, useState, type ReactNode } from 'react'
import { bus, playbackPositionMs } from '../core/bus'
import { useUI } from '../core/store'
import { PALETTES, PALETTE_ALBUM, PALETTE_AUTO } from '../core/palettes'
import { BANDS, BAND_RANGES, TUNER_RANGES, type BandName, type BandTuner, type ScalarTunerKey } from '../core/tuners'
import { MOD_DEPTH_RANGE, MOD_INFO, MOD_KEYS, type ModKey } from '../core/modulation'
import { SCENES } from '../render/scenes'
import { audioEngine } from '../audio/AudioEngine'
import { findSpotifyLink } from '../spotify/links'
import { fetchMeta } from '../spotify/embed'
import { describeTrigger, newRuleId, type Action, type Rule, type Trigger } from '../rules/engine'
import { buildPreset, parsePreset } from '../rules/preset'
import { IconHome, IconTrash, IconX } from './icons'
import { linkTabAudio, startHubStream, useAudioStatus, useHub } from './MiniPlayer'
import { canCaptureTab } from '../core/device'
import { hubClient, type HubPlaylist, type HubSearchItem } from '../hub/client'

function Panel({ title, side, children }: { title: string; side: 'left' | 'right'; children: ReactNode }) {
  const close = () => useUI.getState().setDrawer('none')
  return (
    <aside className={`hud glass pointer-events-auto absolute max-sm:bg-[#0A0A0C]/95 inset-x-2 top-[max(4rem,calc(env(safe-area-inset-top)+3.5rem))] bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-20 flex flex-col rounded-2xl sm:inset-x-auto sm:top-16 sm:bottom-28 sm:z-auto ${side === 'left' ? 'sm:left-4' : 'sm:right-4'} sm:w-[min(380px,calc(100vw-2rem))]`}>
      <header className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-white/70">{title}</h2>
        <button onClick={close} className="rounded-full p-1 text-white/50 hover:bg-white/10 hover:text-white" aria-label="Close">
          <IconX width={16} height={16} />
        </button>
      </header>
      <div className="flex-1 overflow-y-auto px-4 py-3">{children}</div>
    </aside>
  )
}

function Slider({ label, value, min, max, step, unit, onChange }: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="block py-1">
      <div className="flex justify-between text-[11px] text-white/60">
        <span>{label}</span>
        <span className="font-mono text-white/80">{step >= 1 ? value.toFixed(0) : value.toFixed(2)}{unit ?? ''}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} />
    </label>
  )
}

function Section({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details open={open} className="group border-b border-white/[0.06] py-2 last:border-0">
      <summary className="cursor-pointer list-none text-[11px] font-semibold uppercase tracking-[0.18em] text-white/45 group-open:text-white/80">{title}</summary>
      <div className="pt-2">{children}</div>
    </details>
  )
}

// ------------------------------------------------------------------------------------------
export function LibraryDrawer() {
  const sources = useUI((s) => s.sources)
  const currentUri = useUI((s) => s.currentUri)
  const [text, setText] = useState('')
  const hub = useHub()
  const hubOnline = hub.availability === 'online'

  const add = async (raw: string) => {
    const ref = findSpotifyLink(raw)
    const ui = useUI.getState()
    if (!ref) {
      ui.toast('Paste a Spotify playlist, album, track, artist or episode link.', 'error')
      return
    }
    ui.setCurrentUri(ref.uri)
    if (hubOnline) void playOnHub(ref.uri)
    setText('')
    let title = `Spotify ${ref.type}`
    let thumb: string | undefined
    try {
      const m = await fetchMeta(ref)
      title = m.title
      thumb = m.thumb
    } catch {
      /* offline metadata is optional */
    }
    ui.addSource({ uri: ref.uri, url: ref.url, type: ref.type, title, thumb, addedAt: Date.now() })
  }

  /** Saved links play on the home hub when it is online; otherwise in the embed (desktop). */
  const playSource = (uri: string) => {
    useUI.getState().setCurrentUri(uri)
    if (hubOnline) void playOnHub(uri)
  }

  return (
    <Panel title="Library" side="left">
      <HubSection />
      <Section title={hubOnline ? 'Saved links' : 'Spotify'}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void add(text)
          }}
          className="flex gap-2"
        >
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste a Spotify link…" className="min-w-0 flex-1 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm outline-none placeholder:text-white/30 focus:border-white/25" />
          <button className="rounded-lg bg-white px-3 text-sm font-medium text-black">Play</button>
        </form>
        <p className="mt-2 text-[11px] leading-relaxed text-white/45">
          {hubOnline
            ? 'Paste any Spotify link (Share → Copy link) to play it on your home hub.'
            : <>Open Spotify, use Share → Copy link on any playlist, album or song, and paste it here (or drop it on the canvas). Then press <b>Link audio</b> once so the visuals can hear it.</>}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {sources.map((s) => (
            <div key={s.uri} className={`group relative overflow-hidden rounded-xl border ${s.uri === currentUri ? 'border-fuchsia-300/50' : 'border-white/[0.06]'} bg-white/[0.03]`}>
              <button onClick={() => playSource(s.uri)} className="block w-full text-left">
                {s.thumb ? <img src={s.thumb} alt="" className="aspect-square w-full object-cover opacity-90 group-hover:opacity-100" /> : <div className="aspect-square w-full bg-gradient-to-br from-fuchsia-600/40 to-cyan-500/30" />}
                <div className="truncate px-2 py-1.5 text-xs">{s.title}</div>
                <div className="px-2 pb-1.5 text-[10px] uppercase tracking-wider text-white/40">{s.type}</div>
              </button>
              <button onClick={() => useUI.getState().removeSource(s.uri)} className="absolute top-1.5 right-1.5 rounded-full bg-black/60 p-1 text-white/70 transition sm:opacity-0 sm:group-hover:opacity-100" aria-label="Remove">
                <IconTrash width={14} height={14} />
              </button>
            </div>
          ))}
          {sources.length === 0 && (
            <button onClick={() => void add('https://open.spotify.com/playlist/1gGHjgHQTT8ae4vm8F8gZG')} className="col-span-2 rounded-xl border border-dashed border-white/15 p-4 text-xs text-white/60 hover:border-white/30">
              No saved links yet. Load the starter playlist →
            </button>
          )}
        </div>
      </Section>
      <Section title="Other audio">
        <div className="flex flex-col gap-2">
          {canCaptureTab && !hubOnline && (
            <button onClick={() => void linkTabAudio()} className="rounded-lg bg-white/10 px-3 py-2 text-left text-sm hover:bg-white/15">Link this tab's audio (Spotify player, YouTube in this tab…)</button>
          )}
          <button onClick={() => document.getElementById('file-input')?.click()} className="rounded-lg bg-white/10 px-3 py-2 text-left text-sm hover:bg-white/15">Open an audio file (mp3, wav, flac, ogg, m4a)</button>
          {audioEngine.status.source !== 'none' && (
            <button onClick={() => audioEngine.stop()} className="rounded-lg border border-white/10 px-3 py-2 text-left text-xs text-white/60 hover:bg-white/5">Stop audio on this device</button>
          )}
        </div>
      </Section>
    </Panel>
  )
}

// ------------------------------------------------------------------------------------------
async function playOnHub(uri: string): Promise<void> {
  try {
    if (!audioEngine.hubPlaying) await startHubStream()
    await hubClient.play(uri)
  } catch (e) {
    useUI.getState().toast((e as Error).message, 'error')
  }
}

function HubSection() {
  const hub = useHub()
  const audio = useAudioStatus()
  const syncOffsetMs = useUI((s) => s.syncOffsetMs)
  const [playlists, setPlaylists] = useState<HubPlaylist[] | null>(null)
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<'tracks' | 'playlists'>('tracks')
  const [results, setResults] = useState<HubSearchItem[] | null>(null)
  const [busy, setBusy] = useState(false)
  const online = hub.availability === 'online'
  const linked = online && !hub.status?.auth && !hub.status?.starting

  useEffect(() => {
    if (!linked || playlists) return
    hubClient.playlists().then(setPlaylists).catch(() => setPlaylists([]))
  }, [linked, playlists])

  const search = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!q.trim()) return
    setBusy(true)
    try {
      setResults(await hubClient.search(q.trim(), kind))
    } catch (err) {
      useUI.getState().toast((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const tile = (uri: string, title: string, sub: string, img: string | null | undefined) => (
    <button key={uri} onClick={() => void playOnHub(uri)} className="flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-white/[0.06]">
      {img ? <img src={img} alt="" className="h-10 w-10 shrink-0 rounded-md object-cover" /> : <div className="h-10 w-10 shrink-0 rounded-md bg-gradient-to-br from-fuchsia-600/40 to-cyan-500/30" />}
      <span className="min-w-0">
        <span className="block truncate text-sm">{title}</span>
        <span className="block truncate text-[11px] text-white/45">{sub}</span>
      </span>
    </button>
  )

  return (
    <Section title="Home hub">
      {!online ? (
        <div className="rounded-lg bg-white/[0.04] p-3 text-xs leading-relaxed text-white/60">
          <div className="mb-1 flex items-center gap-2 text-sm text-white/85"><IconHome width={15} height={15} />
            {hub.availability === 'offline' ? 'Home hub is offline' : hub.availability === 'unknown' ? 'Looking for your home hub…' : 'Home hub not connected'}
          </div>
          {hub.availability === 'offline'
            ? 'Make sure the home computer is on and Docker is running (docker compose up -d in the hub folder).'
            : 'The home hub turns a computer at home into the Spotify speaker "Ackerworks Viz" and streams its audio here, so this page can play it to your phone, car or stereo and react to the real signal. Set it up once with the hub kit (docker-compose.yml + setup script).'}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {hub.status?.auth ? (
            <div className="rounded-lg bg-[#1ed760]/10 p-3 text-xs text-white/75 ring-1 ring-[#1ed760]/30">
              <div className="mb-2 text-sm text-white">Link your Spotify account to the hub</div>
              <a href={hub.status.auth.url} target="_blank" rel="noreferrer" className="inline-block rounded-full bg-[#1ed760] px-4 py-2 text-sm font-semibold text-black">Link Spotify</a>
              <div className="mt-2 text-white/50">or enter code <b className="font-mono text-white/80">{hub.status.auth.code}</b> at spotify.com/pair. Needs Spotify Premium.</div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.04] p-2.5">
              <span className="flex min-w-0 items-center gap-2 text-xs text-white/70"><IconHome width={15} height={15} className="shrink-0 text-emerald-300" />
                <span className="truncate">Spotify device “{hub.status?.device}”{hub.status?.player?.track ? '' : ' · pick music below or in the Spotify app'}</span>
              </span>
              {audio.source !== 'hub' && (
                <button onClick={() => void startHubStream()} className="shrink-0 rounded-full bg-white px-3 py-1.5 text-xs font-medium text-black">Play here</button>
              )}
            </div>
          )}
          {linked && (
            <>
              <form onSubmit={(e) => void search(e)} className="flex gap-2">
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Spotify…" className="min-w-0 flex-1 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm outline-none placeholder:text-white/30 focus:border-white/25" />
                <select value={kind} onChange={(e) => setKind(e.target.value as 'tracks' | 'playlists')} className="rounded-lg border border-white/10 bg-white/5 px-2 text-xs">
                  <option value="tracks">Songs</option>
                  <option value="playlists">Playlists</option>
                </select>
              </form>
              {busy && <div className="text-xs text-white/40">Searching…</div>}
              {results && (
                <div className="flex flex-col">
                  {results.length === 0 && <div className="text-xs text-white/40">No results.</div>}
                  {results.map((r) => tile(r.uri, r.name, r.artist_names?.join(', ') || (r.owner_username ? `by ${r.owner_username}` : ''), r.album_cover_url ?? r.image_url))}
                </div>
              )}
              <div>
                <div className="mb-1 text-[11px] uppercase tracking-wider text-white/40">Your playlists</div>
                {playlists === null && <div className="text-xs text-white/40">Loading…</div>}
                {playlists?.length === 0 && <div className="text-xs text-white/40">No playlists found.</div>}
                <div className="flex flex-col">
                  {tile('spotify:collection:tracks', 'Liked Songs', 'Your library', null)}
                  {playlists?.map((p) => tile(p.uri, p.name, `${p.length} songs`, p.image_url))}
                </div>
              </div>
            </>
          )}
          <div className="rounded-lg bg-white/[0.04] p-2.5">
            <Slider label="Bluetooth / car sync (visual delay)" value={syncOffsetMs} min={-200} max={500} step={10} unit=" ms" onChange={(v) => useUI.getState().setSyncOffset(v)} />
            <p className="text-[10px] leading-relaxed text-white/40">Output delay is measured automatically ({Math.round(audioEngine.outputDelayMs() - syncOffsetMs)} ms now). If kicks look early over Bluetooth, raise this.</p>
          </div>
        </div>
      )}
    </Section>
  )
}

// ------------------------------------------------------------------------------------------
const GROUPS: { title: string; keys: ScalarTunerKey[] }[] = [
  { title: 'Melodic & chromatic coupling', keys: ['pitchBend', 'hueSpeed', 'saturation', 'contrast'] },
  { title: 'Kinetic & shader physics', keys: ['curl', 'warp', 'folds', 'spawnRate', 'lifespan', 'bloom', 'persistence', 'grain'] },
  { title: 'Response feel', keys: ['response', 'intensity'] },
]

/** Geometry modifier depth with a live bar showing what the music is doing to it right now. */
function ModifierRow({ k, value }: { k: ModKey; value: number }) {
  const fill = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      if (fill.current) fill.current.style.width = `${Math.round(bus.mod.level[k] * 100)}%`
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [k])
  const info = MOD_INFO[k]
  return (
    <div className="mb-1.5 rounded-lg bg-white/[0.03] px-2 py-1">
      <Slider label={info.label} value={value} min={MOD_DEPTH_RANGE.min} max={MOD_DEPTH_RANGE.max} step={MOD_DEPTH_RANGE.step} unit="×" onChange={(v) => useUI.getState().setMod(k, v)} />
      <div className="h-1 overflow-hidden rounded bg-white/10"><div ref={fill} className="h-full bg-cyan-300/80" /></div>
      <div className="pt-1 text-[10px] leading-snug text-white/45"><span className="text-white/65">{info.drivers}</span> → {info.shapes}</div>
    </div>
  )
}

export function TunersDrawer() {
  const tuners = useUI((s) => s.tuners)
  const ui = useUI.getState()
  return (
    <Panel title="Tuners" side="right">
      <Section title="Geometry modifiers (music → shape)">
        <p className="pb-1.5 text-[10px] text-white/45">Depth 0 = off, 1 = designed, 2 = exaggerated. The bar shows the live drive.</p>
        {MOD_KEYS.map((k) => <ModifierRow key={k} k={k} value={tuners.mods[k]} />)}
      </Section>
      <Section title="Per-band isolation & envelopes" open={false}>
        {BANDS.map((b: BandName) => (
          <div key={b} className="mb-2 rounded-lg bg-white/[0.03] px-2 pb-1">
            <div className="pt-1.5 text-[11px] font-semibold uppercase tracking-widest text-white/70">{{ sub: 'Sub 20–60 Hz', bass: 'Bass 60–250 Hz', mid: 'Mid 250 Hz–2 kHz', high: 'High 2–16 kHz' }[b]}</div>
            <div className="grid grid-cols-2 gap-x-3">
              {(Object.keys(BAND_RANGES) as (keyof BandTuner)[]).map((k) => {
                const r = BAND_RANGES[k]
                return <Slider key={k} label={r.label} value={tuners.bands[b][k]} min={r.min} max={r.max} step={r.step} unit={r.unit} onChange={(v) => ui.setBand(b, k, v)} />
              })}
            </div>
          </div>
        ))}
      </Section>
      {GROUPS.map((g) => (
        <Section key={g.title} title={g.title}>
          {g.keys.map((k) => {
            const r = TUNER_RANGES[k]
            return <Slider key={k} label={r.label} value={tuners[k] as number} min={r.min} max={r.max} step={r.step} unit={r.unit} onChange={(v) => ui.setScalar(k, v)} />
          })}
        </Section>
      ))}
      <Section title="Palette">
        <div className="grid grid-cols-3 gap-1.5">
          {[{ i: PALETTE_AUTO, name: 'Scene default' }, { i: PALETTE_ALBUM, name: 'Album art' }, ...PALETTES.map((p, i) => ({ i, name: p.name }))].map(({ i, name }) => (
            <button key={i} onClick={() => ui.setPalette(i)} className={`rounded-lg border px-1.5 py-1.5 text-left text-[10px] ${tuners.palette === i ? 'border-white/40 bg-white/10' : 'border-white/[0.06] hover:bg-white/5'}`}>
              <div className="mb-1 flex h-2 overflow-hidden rounded-sm">
                {(i >= 0 ? PALETTES[i].stops : i === PALETTE_ALBUM && bus.palette.album ? bus.palette.album : PALETTES[0].stops).map((c, j) => (
                  <span key={j} className="flex-1" style={{ background: `rgb(${c.map((v) => Math.round(v * 255)).join(',')})` }} />
                ))}
              </div>
              {name}
            </button>
          ))}
        </div>
      </Section>
      <button onClick={() => ui.resetTuners()} className="mt-3 w-full rounded-lg border border-white/10 py-2 text-xs text-white/60 hover:bg-white/5">Reset all tuners</button>
    </Panel>
  )
}

// ------------------------------------------------------------------------------------------
const TRIGGERS: { kind: Trigger['kind']; label: string }[] = [
  { kind: 'drop', label: 'On drop / climax' },
  { kind: 'breakdown', label: 'On breakdown / low energy' },
  { kind: 'buildup', label: 'On build-up' },
  { kind: 'groove', label: 'On groove / verse' },
  { kind: 'everyBars', label: 'Every N bars' },
  { kind: 'timestamp', label: 'At track timestamp' },
]
const ACTIONS: { kind: Action['kind']; label: string }[] = [
  { kind: 'scene', label: 'Switch to scene' },
  { kind: 'nextScene', label: 'Next scene' },
  { kind: 'randomScene', label: 'Random scene' },
  { kind: 'boost', label: 'Boost modifier (temporary)' },
  { kind: 'set', label: 'Set modifier' },
  { kind: 'rotatePalette', label: 'Rotate palette' },
  { kind: 'stepFolds', label: 'Step symmetry folds' },
  { kind: 'snapshot', label: 'Apply snapshot of current tuners' },
]

function describeAction(a: Action): string {
  switch (a.kind) {
    case 'scene': return `→ ${a.scene + 1}. ${SCENES[a.scene]?.name ?? '?'}`
    case 'nextScene': return '→ next scene'
    case 'randomScene': return `→ random ${a.world === 'B' ? 'psychedelic' : a.world === 'A' ? 'ethereal' : ''} scene`
    case 'boost': return `boost ${TUNER_RANGES[a.key].label} to ${a.value} for ${(a.durationMs / 1000).toFixed(0)}s`
    case 'set': return `set ${TUNER_RANGES[a.key].label} to ${a.value}`
    case 'rotatePalette': return 'rotate palette'
    case 'stepFolds': return `folds ${a.by > 0 ? '+' : ''}${a.by}`
    case 'snapshot': return `apply snapshot (${Object.keys(a.tuners).length} values)`
  }
}

export function RulesDrawer() {
  const rules = useUI((s) => s.rules)
  const enabled = useUI((s) => s.rulesEnabled)
  const ui = useUI.getState()
  const [tKind, setTKind] = useState<Trigger['kind']>('drop')
  const [bars, setBars] = useState(16)
  const [atSec, setAtSec] = useState(60)
  const [aKind, setAKind] = useState<Action['kind']>('scene')
  const [scene, setScene] = useState(0)
  const [key, setKey] = useState<ScalarTunerKey>('bloom')
  const [val, setVal] = useState(2)
  const [dur, setDur] = useState(8)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setVal(Math.min(TUNER_RANGES[key].max, Math.max(TUNER_RANGES[key].min, val)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const build = (): Rule => {
    const trigger: Trigger =
      tKind === 'everyBars' ? { kind: 'everyBars', bars } : tKind === 'timestamp' ? { kind: 'timestamp', atMs: atSec * 1000, trackId: bus.playback.trackId } : { kind: tKind }
    let action: Action
    switch (aKind) {
      case 'scene': action = { kind: 'scene', scene }; break
      case 'boost': action = { kind: 'boost', key, value: val, durationMs: dur * 1000 }; break
      case 'set': action = { kind: 'set', key, value: val }; break
      case 'stepFolds': action = { kind: 'stepFolds', by: 2 }; break
      case 'snapshot': {
        const t = ui.tuners
        const snap: Partial<Record<ScalarTunerKey, number>> = {}
        for (const k of Object.keys(TUNER_RANGES) as ScalarTunerKey[]) snap[k] = t[k] as number
        action = { kind: 'snapshot', tuners: snap }
        break
      }
      case 'randomScene': action = { kind: 'randomScene' }; break
      case 'nextScene': action = { kind: 'nextScene' }; break
      default: action = { kind: 'rotatePalette' }
    }
    return { id: newRuleId(), name: `${describeTrigger(trigger)} ${describeAction(action)}`, enabled: true, trigger, action }
  }

  const pinNow = () => {
    const at = playbackPositionMs()
    const t = ui.tuners
    const snap: Partial<Record<ScalarTunerKey, number>> = {}
    for (const k of Object.keys(TUNER_RANGES) as ScalarTunerKey[]) snap[k] = t[k] as number
    const trig: Trigger = { kind: 'timestamp', atMs: Math.round(at), trackId: bus.playback.trackId }
    ui.setRules([...rules, { id: newRuleId(), name: `${describeTrigger(trig)} → snapshot`, enabled: true, trigger: trig, action: { kind: 'snapshot', tuners: snap } }, { id: newRuleId(), name: `${describeTrigger(trig)} → scene ${bus.scene.target + 1}`, enabled: true, trigger: trig, action: { kind: 'scene', scene: bus.scene.target } }])
    ui.toast(`Pinned the current look at ${describeTrigger(trig).replace('At ', '')}.`)
  }

  const exportPreset = () => {
    const p = buildPreset('Ackerworks Viz preset', bus.scene.target, ui.tuners, ui.rules)
    const blob = new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `viz-preset-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  const importPreset = async (f: File) => {
    try {
      const p = parsePreset(await f.text(), SCENES.length)
      ui.replaceTuners(p.tuners)
      ui.setRules(p.rules)
      ui.setScene(p.scene)
      ui.toast(`Loaded "${p.name}" (${p.rules.length} rules).`)
    } catch (e) {
      ui.toast((e as Error).message, 'error')
    }
  }

  const sel = 'rounded-md border border-white/10 bg-[#121216] px-2 py-1.5 text-xs outline-none'
  const needsKey = aKind === 'boost' || aKind === 'set'
  return (
    <Panel title="Reactive rule chain" side="right">
      <label className="flex items-center justify-between rounded-lg bg-white/[0.04] px-3 py-2 text-sm">
        Automation {enabled ? 'on' : 'off'}
        <input type="checkbox" checked={enabled} onChange={(e) => ui.setRulesEnabled(e.target.checked)} className="h-4 w-4 accent-fuchsia-400" />
      </label>
      <ul className="mt-3 space-y-1.5">
        {rules.map((r) => (
          <li key={r.id} className="flex items-start gap-2 rounded-lg bg-white/[0.03] px-2 py-1.5 text-xs">
            <input type="checkbox" checked={r.enabled} onChange={(e) => ui.setRules(rules.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x)))} className="mt-0.5 accent-fuchsia-400" />
            <div className="min-w-0 flex-1">
              <div className="text-white/85">{describeTrigger(r.trigger)}</div>
              <div className="text-white/50">{describeAction(r.action)}</div>
            </div>
            <button onClick={() => ui.setRules(rules.filter((x) => x.id !== r.id))} className="text-white/40 hover:text-white" aria-label="Delete rule">
              <IconTrash width={14} height={14} />
            </button>
          </li>
        ))}
      </ul>
      <Section title="Add rule">
        <div className="grid grid-cols-2 gap-2">
          <select className={sel} value={tKind} onChange={(e) => setTKind(e.target.value as Trigger['kind'])}>
            {TRIGGERS.map((t) => <option key={t.kind} value={t.kind}>{t.label}</option>)}
          </select>
          {tKind === 'everyBars' ? (
            <select className={sel} value={bars} onChange={(e) => setBars(+e.target.value)}>
              {[4, 8, 16, 32, 64].map((b) => <option key={b} value={b}>{b} bars</option>)}
            </select>
          ) : tKind === 'timestamp' ? (
            <input className={sel} type="number" min={0} value={atSec} onChange={(e) => setAtSec(+e.target.value)} title="Seconds into the current track" />
          ) : <span />}
          <select className={sel} value={aKind} onChange={(e) => setAKind(e.target.value as Action['kind'])}>
            {ACTIONS.map((a) => <option key={a.kind} value={a.kind}>{a.label}</option>)}
          </select>
          {aKind === 'scene' ? (
            <select className={sel} value={scene} onChange={(e) => setScene(+e.target.value)}>
              {SCENES.map((s, i) => <option key={s.id} value={i}>{i + 1}. {s.name}</option>)}
            </select>
          ) : needsKey ? (
            <select className={sel} value={key} onChange={(e) => setKey(e.target.value as ScalarTunerKey)}>
              {(Object.keys(TUNER_RANGES) as ScalarTunerKey[]).map((k) => <option key={k} value={k}>{TUNER_RANGES[k].label}</option>)}
            </select>
          ) : <span />}
          {needsKey && <input className={sel} type="number" step={TUNER_RANGES[key].step} min={TUNER_RANGES[key].min} max={TUNER_RANGES[key].max} value={val} onChange={(e) => setVal(+e.target.value)} />}
          {aKind === 'boost' && <input className={sel} type="number" min={1} value={dur} onChange={(e) => setDur(+e.target.value)} title="Duration (s)" />}
        </div>
        <button onClick={() => ui.setRules([...rules, build()])} className="mt-2 w-full rounded-lg bg-white py-2 text-xs font-medium text-black">Add rule</button>
        <button onClick={pinNow} className="mt-2 w-full rounded-lg border border-white/10 py-2 text-xs text-white/70 hover:bg-white/5">Pin current scene + tuners to this moment of the track</button>
      </Section>
      <Section title="Presets">
        <div className="flex gap-2">
          <button onClick={exportPreset} className="flex-1 rounded-lg bg-white/10 py-2 text-xs hover:bg-white/15">Export .json</button>
          <button onClick={() => fileRef.current?.click()} className="flex-1 rounded-lg bg-white/10 py-2 text-xs hover:bg-white/15">Import .json</button>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importPreset(f); e.target.value = '' }} />
        </div>
      </Section>
    </Panel>
  )
}

// ------------------------------------------------------------------------------------------
export function ScenesDrawer() {
  const current = useUI((s) => s.scene)
  return (
    <Panel title="Scenes" side="left">
      <div className="grid grid-cols-2 gap-1.5">
        {SCENES.map((s, i) => (
          <button key={s.id} onClick={() => useUI.getState().setScene(i)} className={`rounded-lg border px-2 py-2 text-left ${i === current ? 'border-white/40 bg-white/10' : 'border-white/[0.06] hover:bg-white/5'}`}>
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-medium">{s.name}</span>
              <span className="font-mono text-[9px] text-white/40">{i < 10 ? (i + 1) % 10 : `⇧${(i - 9) % 10}`}</span>
            </div>
            <div className="mt-0.5 text-[10px] leading-snug text-white/45">{s.source}</div>
            <div className="mt-1 text-[9px] leading-snug text-fuchsia-200/60">{s.levers}</div>
          </button>
        ))}
      </div>
    </Panel>
  )
}
