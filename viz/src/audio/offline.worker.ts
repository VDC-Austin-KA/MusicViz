/// <reference lib="webworker" />
import { analyzeOffline } from './dsp/offline'

self.onmessage = (e: MessageEvent<{ mono: Float32Array; sampleRate: number; id: number }>) => {
  const { mono, sampleRate, id } = e.data
  const res = analyzeOffline(mono, sampleRate)
  ;(self as unknown as Worker).postMessage({ id, ...res }, [res.kicks.buffer])
}
