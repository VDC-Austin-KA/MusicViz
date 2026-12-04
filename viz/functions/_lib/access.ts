/**
 * Cloudflare Access JWT verification for Pages Functions (WebCrypto, RS256).
 * Access puts the signed user assertion in the `Cf-Access-Jwt-Assertion` header.
 */
type Jwk = JsonWebKey & { kid: string }
const cache = new Map<string, { at: number; keys: Map<string, CryptoKey> }>()

const b64uBytes = (s: string): Uint8Array<ArrayBuffer> => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  const out = new Uint8Array(b.length)
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i)
  return out
}
const b64uJson = <T>(s: string): T => JSON.parse(new TextDecoder().decode(b64uBytes(s))) as T

async function keysFor(team: string, kid: string, fetcher: typeof fetch): Promise<CryptoKey | undefined> {
  let entry = cache.get(team)
  if (!entry || !entry.keys.has(kid) || Date.now() - entry.at > 3_600_000) {
    const r = await fetcher(`https://${team}/cdn-cgi/access/certs`)
    if (!r.ok) return undefined
    const { keys } = (await r.json()) as { keys: Jwk[] }
    const map = new Map<string, CryptoKey>()
    for (const k of keys) {
      map.set(k.kid, await crypto.subtle.importKey('jwk', k, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']))
    }
    entry = { at: Date.now(), keys: map }
    cache.set(team, entry)
  }
  return entry.keys.get(kid)
}

export async function verifyAccess(jwt: string | null, team: string, aud: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!jwt || !team || !aud) return false
  const parts = jwt.split('.')
  if (parts.length !== 3) return false
  const [h, p, s] = parts
  try {
    const header = b64uJson<{ alg: string; kid: string }>(h)
    if (header.alg !== 'RS256') return false
    const key = await keysFor(team, header.kid, fetcher)
    if (!key) return false
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64uBytes(s), new TextEncoder().encode(`${h}.${p}`))
    if (!ok) return false
    const claims = b64uJson<{ aud: string | string[]; exp: number; nbf?: number }>(p)
    const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
    const now = Date.now() / 1000
    return auds.includes(aud) && claims.exp > now && (!claims.nbf || claims.nbf <= now + 60)
  } catch {
    return false
  }
}
