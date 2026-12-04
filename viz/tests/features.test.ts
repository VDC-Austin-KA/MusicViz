import { describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM module without types
import { HubAnalyzer, Mp3Clock, RECORD_BYTES as HUB_RECORD_BYTES, encodeRecord } from '../hub/analysis.mjs'
import { RECORD_BYTES, decodeRecords, dueCount, type FeatureRecord } from '../src/hub/features'
import { FRAME } from '../src/audio/dsp/features'

describe('hub feature records', () => {
  it('browser and hub agree on the wire format', () => {
    expect(RECORD_BYTES).toBe(HUB_RECORD_BYTES)
    const f = new Float32Array(FRAME.LENGTH)
    for (let i = 0; i < FRAME.LENGTH; i++) f[i] = i < FRAME.SPECTRUM ? i * 0.5 : 0.25
    const a = encodeRecord(123456, f)
    const b = encodeRecord(124000, f)
    const both = new Uint8Array(Buffer.concat([a, b, a.subarray(0, 10)]))
    const out: FeatureRecord[] = []
    const used = decodeRecords(both, out)
    expect(used).toBe(2 * RECORD_BYTES)
    expect(out[1].sample).toBe(124000)
    expect(out[0].frame[FRAME.RMS]).toBeCloseTo(f[FRAME.RMS])
    expect(out[0].frame[FRAME.SPECTRUM + 3]).toBeCloseTo(64 / 255, 2)
    expect(dueCount(out, 123999)).toBe(1)
    expect(dueCount(out, 124000)).toBe(2)
  })

  it('hub analyzer emits one record per 512-sample hop, stamped with the sample index', () => {
    const an = new HubAnalyzer(44100)
    const n = 44100
    const buf = Buffer.alloc(n * 4)
    for (let i = 0; i < n; i++) {
      const v = Math.round(Math.sin((2 * Math.PI * 80 * i) / 44100) * 16000)
      buf.writeInt16LE(v, i * 4)
      buf.writeInt16LE(v, i * 4 + 2)
    }
    const recs = an.push(buf) as Buffer[]
    expect(recs.length).toBe(Math.floor(n / 512))
    expect(recs[0].readDoubleLE(0)).toBe(512)
    expect(recs[10].readDoubleLE(0)).toBe(512 * 11)
    const out: FeatureRecord[] = []
    decodeRecords(new Uint8Array(Buffer.concat(recs)), out)
    const last = out[out.length - 1].frame
    expect(last[FRAME.BASS]).toBeGreaterThan(last[FRAME.HIGH] * 10)
  })

  it('maps MP3 bytes to encoder-input samples (CBR + encoder delay)', () => {
    const c = new Mp3Clock(256, 44100)
    c.reset(10000)
    c.add(32000)
    expect(c.sampleAtByte(0)).toBe(10000 - 1105)
    expect(c.sampleAtByte(32000)).toBe(10000 + 44100 - 1105)
  })
})
