/**
 * Debug meter (D key, or the "Live data" button): shows what the visuals are actually receiving —
 * analysis source & sync, bands, kick/snap, tempo, song state, arc, and the geometry modifiers.
 * Updated at ~10 Hz by direct DOM writes (never React state in the hot path).
 */
import { useEffect, useRef } from 'react'
import { SONG_STATES, bus } from '../core/bus'
import { MOD_INFO, MOD_KEYS } from '../core/modulation'
import { audioEngine } from '../audio/AudioEngine'

const bar = (v: number, w = 14) => {
  const n = Math.max(0, Math.min(w, Math.round(v * w)))
  return '█'.repeat(n) + '·'.repeat(w - n)
}

export function DebugMeter({ onClose }: { onClose: () => void }) {
  const pre = useRef<HTMLPreElement>(null)
  useEffect(() => {
    let raf = 0
    let last = 0
    let lastKicks = bus.live.kickCount
    let kickFlash = 0
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw)
      if (t - last < 100) return
      last = t
      const L = bus.live
      const M = bus.mod
      if (L.kickCount !== lastKicks) kickFlash = 3
      lastKicks = L.kickCount
      const a = audioEngine.analysisInfo()
      const noSignal = audioEngine.status.source !== 'none' && (!L.active || L.rmsDb < -70)
      const lines = [
        `source  ${audioEngine.status.source.padEnd(5)} analysis ${a.path}${a.fps ? ` ${a.fps.toFixed(0)} fps` : ''}${a.leadMs ? ` lead ${a.leadMs.toFixed(0)} ms` : ''}`,
        noSignal ? '⚠ NO SIGNAL — visuals are not receiving audio data' : `level   ${L.rmsDb.toFixed(1)} dB`,
        `sub  ${bar(L.sub)}  bass ${bar(L.bass)}`,
        `mid  ${bar(L.mid)}  high ${bar(L.high)}`,
        `kick ${kickFlash-- > 0 ? '●' : '○'} ${L.kickCount}  snap ${L.snap > 0.3 ? '●' : '○'} ${L.snapCount}  bpm ${L.bpm.toFixed(0)}`,
        `state ${SONG_STATES[L.energyState]}  section ${L.section} (${L.sectionAge.toFixed(0)} s)  drops ${L.dropCount}`,
        `arc  ${bar(L.arcEnergy)}  tension ${bar(L.tension, 8)}`,
        `calm ${bar(L.calm)}  release ${bar(L.release, 8)}`,
        `ahead ${bus.choreo.label || '—'}  [${bus.anticip.source}${bus.anticip.horizon > 0 ? ` ${bus.anticip.horizon.toFixed(1)} s` : ''}]`,
        `build ${bar(bus.anticip.build)}  riser ${bar(bus.anticip.riser, 6)} roll ${bar(bus.anticip.roll, 6)} gap ${bar(bus.anticip.gap, 6)}`,
        `pull ${bar(bus.choreo.pull)}  inhale ${bar(bus.choreo.inhale, 6)} glow ${bar(bus.choreo.afterglow, 6)} settle ${bar(bus.choreo.settle, 6)}`,
        M.freeze ? '❚❚ FROZEN (silence)' : `folds ${M.folds}  shocks ${M.shocks.length}${M.explode > 0.1 ? '  ✸ DROP' : ''}`,
        ...MOD_KEYS.map((k) => `${MOD_INFO[k].label.padEnd(24).slice(0, 24)} ${bar(M.level[k], 10)}`),
      ]
      if (pre.current) pre.current.textContent = lines.join('\n')
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <div className="glass pointer-events-auto absolute left-2 top-20 z-30 max-w-[calc(100vw-1rem)] rounded-xl p-2 sm:left-4">
      <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-[0.25em] text-white/50">
        <span>Live data</span>
        <button className="px-1 text-white/70" onClick={onClose} aria-label="Close live data">✕</button>
      </div>
      <pre ref={pre} className="whitespace-pre font-mono text-[10px] leading-[1.35] text-white/85" />
    </div>
  )
}
