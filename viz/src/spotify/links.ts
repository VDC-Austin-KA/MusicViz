/** Spotify link parsing (pure): open.spotify.com URLs, spotify: URIs, intl- paths, embed URLs. */
export type SpotifyType = 'track' | 'album' | 'playlist' | 'artist' | 'episode' | 'show'
export interface SpotifyRef {
  type: SpotifyType
  id: string
  uri: string
  url: string
}

const TYPES = 'track|album|playlist|artist|episode|show'

export function parseSpotify(input: string): SpotifyRef | null {
  const s = (input || '').trim()
  let m = s.match(new RegExp(`^spotify:(${TYPES}):([A-Za-z0-9]{10,32})$`))
  if (!m) m = s.match(new RegExp(`open\\.spotify\\.com/(?:intl-[a-z]{2}(?:-[A-Za-z]{2})?/)?(?:embed/)?(${TYPES})/([A-Za-z0-9]{10,32})`))
  if (!m) return null
  const type = m[1] as SpotifyType
  const id = m[2]
  return { type, id, uri: `spotify:${type}:${id}`, url: `https://open.spotify.com/${type}/${id}` }
}

/** Pull the first Spotify link out of arbitrary dropped/pasted text. */
export function findSpotifyLink(text: string): SpotifyRef | null {
  const m = (text || '').match(new RegExp(`(spotify:(?:${TYPES}):[A-Za-z0-9]{10,32}|https?://open\\.spotify\\.com/[^\\s"'<>]+)`))
  return m ? parseSpotify(m[1]) : null
}
