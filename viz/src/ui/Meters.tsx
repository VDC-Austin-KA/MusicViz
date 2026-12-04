/** Live meters drawn straight from bus.live at ~12 Hz on a canvas — never via React state. */
import { useEffect, useRef } from 'react'
import { SONG_STATES, bus } from '../core/bus'

export function Meters() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let raf = 0
    let last = 0
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw)
      if (t - last < 80) return
      last = t
      const c = canvas.current
      const g = c?.getContext('2d')
      if (!c || !g) return
      const L = bus.live
      const w = c.width
      const h = c.height
      g.clearRect(0, 0, w, h)
      // spectrum
      const n = L.spectrum.length
      for (let i = 0; i < n; i++) {
        const v = L.spectrum[i]
        const x = (i / n) * w
        g.fillStyle = `hsla(${200 + i * 2.2}, 90%, ${45 + v * 30}%, 0.85)`
        g.fillRect(x, h - v * h * 0.62, w / n - 1, v * h * 0.62)
      }
      // bands
      const bands: [string, number, string][] = [['SUB', L.sub, '#7c5cff'], ['BASS', L.bass, '#ff4fd8'], ['MID', L.mid, '#01b7e0'], ['HIGH', L.high, '#f6ff9a']]
      bands.forEach(([, v, col], i) => {
        g.fillStyle = col
        g.fillRect(i * (w / 4) + 2, 2, Math.min(1, v) * (w / 4 - 6), 4)
      })
      g.fillStyle = `rgba(255,255,255,${Math.min(1, L.kick)})`
      g.beginPath()
      g.arc(w - 8, 16, 4, 0, Math.PI * 2)
      g.fill()
      if (text.current) {
        const st = L.active ? SONG_STATES[L.energyState] : 'Idle'
        text.current.textContent = `${st} · ${L.active ? Math.round(L.bpm) + ' BPM' : '—'} · ${bus.stats.backend} ${bus.stats.fps ? bus.stats.fps + 'fps' : ''} @${bus.stats.pixelRatio.toFixed(2)}x${L.silenceGate > 0.5 ? ' · ARREST' : ''}`
      }
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <div className="flex flex-col gap-1">
      <canvas ref={canvas} width={220} height={44} className="h-[44px] w-[220px] rounded-md" />
      <div ref={text} className="font-mono text-[10px] tracking-wider text-white/55" />
    </div>
  )
}
