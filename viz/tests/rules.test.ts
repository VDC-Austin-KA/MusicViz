import { describe, expect, it } from 'vitest'
import { evaluate, sanitizeRules, triggerFires, type RuleContext, type Rule } from '../src/rules/engine'
import { buildPreset, parsePreset } from '../src/rules/preset'
import { DEFAULT_TUNERS, sanitizeTuners } from '../src/core/tuners'
import { findSpotifyLink, parseSpotify } from '../src/spotify/links'

const ctx = (p: Partial<RuleContext>): RuleContext => ({ prevState: 1, state: 1, prevBar: 0, bar: 0, prevPosMs: 0, posMs: 0, trackId: null, now: 0, ...p })

describe('rule triggers', () => {
  it('fires drop only on the transition into Drop', () => {
    expect(triggerFires({ kind: 'drop' }, ctx({ prevState: 2, state: 3 }))).toBe(true)
    expect(triggerFires({ kind: 'drop' }, ctx({ prevState: 3, state: 3 }))).toBe(false)
  })
  it('fires every N bars on the bar boundary', () => {
    expect(triggerFires({ kind: 'everyBars', bars: 4 }, ctx({ prevBar: 7, bar: 8 }))).toBe(true)
    expect(triggerFires({ kind: 'everyBars', bars: 4 }, ctx({ prevBar: 8, bar: 9 }))).toBe(false)
  })
  it('fires timestamp cues on forward playback but not on seeks', () => {
    const t = { kind: 'timestamp' as const, atMs: 30000, trackId: 'spotify:track:abc' }
    expect(triggerFires(t, ctx({ prevPosMs: 29990, posMs: 30010, trackId: 'spotify:track:abc' }))).toBe(true)
    expect(triggerFires(t, ctx({ prevPosMs: 1000, posMs: 60000, trackId: 'spotify:track:abc' }))).toBe(false)
    expect(triggerFires(t, ctx({ prevPosMs: 29990, posMs: 30010, trackId: 'spotify:track:other' }))).toBe(false)
  })
  it('respects cooldowns', () => {
    const rules: Rule[] = [{ id: 'a', name: 'a', enabled: true, trigger: { kind: 'everyBars', bars: 1 }, action: { kind: 'nextScene' }, cooldownMs: 5000 }]
    const fired = new Map<string, number>()
    expect(evaluate(rules, ctx({ prevBar: 1, bar: 2, now: 1000 }), fired)).toHaveLength(1)
    expect(evaluate(rules, ctx({ prevBar: 2, bar: 3, now: 2000 }), fired)).toHaveLength(0)
    expect(evaluate(rules, ctx({ prevBar: 3, bar: 4, now: 7000 }), fired)).toHaveLength(1)
  })
})

describe('presets', () => {
  it('round-trips and sanitizes', () => {
    const p = buildPreset('x', 5, DEFAULT_TUNERS, [{ id: 'r', name: 'n', enabled: true, trigger: { kind: 'drop' }, action: { kind: 'scene', scene: 3 } }])
    const back = parsePreset(JSON.stringify(p), 20)
    expect(back.scene).toBe(5)
    expect(back.rules).toHaveLength(1)
  })
  it('drops invalid rules and clamps out-of-range values', () => {
    const rules = sanitizeRules([{ trigger: { kind: 'nope' }, action: { kind: 'nextScene' } }, { trigger: { kind: 'drop' }, action: { kind: 'scene', scene: 99 } }], 20)
    for (const r of rules) if (r.action.kind === 'scene') expect(r.action.scene).toBeLessThan(20)
    expect(rules.every((r) => r.trigger.kind !== ('nope' as string))).toBe(true)
    const t = sanitizeTuners({ persistence: 5, bands: { sub: { gain: 99 } } })
    expect(t.persistence).toBeLessThanOrEqual(0.98)
    expect(t.bands.sub.gain).toBeLessThanOrEqual(4)
  })
  it('rejects foreign JSON', () => {
    expect(() => parsePreset('{"format":"other"}', 20)).toThrow()
    expect(() => parsePreset('not json', 20)).toThrow()
  })
})

describe('Spotify links', () => {
  it('parses URLs, URIs and intl/embed forms', () => {
    expect(parseSpotify('https://open.spotify.com/playlist/1gGHjgHQTT8ae4vm8F8gZG?si=abc')?.uri).toBe('spotify:playlist:1gGHjgHQTT8ae4vm8F8gZG')
    expect(parseSpotify('spotify:track:4uLU6hMCjMI75M1A2tKUQC')?.type).toBe('track')
    expect(parseSpotify('https://open.spotify.com/intl-de/album/4aawyAB9vmqN3uQ7FjRGTy')?.type).toBe('album')
    expect(parseSpotify('https://example.com')).toBeNull()
  })
  it('finds a link inside pasted text', () => {
    expect(findSpotifyLink('listen: https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC now')?.id).toBe('4uLU6hMCjMI75M1A2tKUQC')
  })
})
