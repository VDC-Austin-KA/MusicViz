/**
 * Device capability flags, evaluated once at startup.
 * Phones and tablets cannot capture tab audio (no getDisplayMedia on iOS Safari / Android Chrome),
 * so they fall back to the microphone hearing the speaker, or to a local audio file.
 */
const nav: Navigator | undefined = typeof navigator !== 'undefined' ? navigator : undefined
const ua = nav?.userAgent ?? ''
// iPadOS 13+ reports as Mac; touch points disambiguate it.
const iPadOS = /Macintosh/.test(ua) && (nav?.maxTouchPoints ?? 0) > 1

export const isMobile = /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(ua) || iPadOS
export const isIOS = /iPhone|iPad|iPod/i.test(ua) || iPadOS

/** True when this browser can share a tab's audio (desktop Chromium/Edge, Firefox w/o audio, Safari w/o audio). */
export const canCaptureTab = !isMobile && typeof nav?.mediaDevices?.getDisplayMedia === 'function'

export const canUseMic = typeof nav?.mediaDevices?.getUserMedia === 'function'

export const coarsePointer = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
