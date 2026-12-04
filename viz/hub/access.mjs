/** Cloudflare Access JWT verification (RS256; keys from https://<team>/cdn-cgi/access/certs). */
import crypto from 'node:crypto'

const b64u = (s) => Buffer.from(s, 'base64url')

/** Returns kid → KeyObject lookups, refreshing the team's certs hourly or on an unknown kid. */
export function accessKeyFetcher(team) {
  let keys = new Map()
  let at = 0
  return async (kid) => {
    if (!keys.has(kid) || Date.now() - at > 3_600_000) {
      const r = await fetch(`https://${team}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(8000) })
      const body = await r.json()
      keys = new Map(body.keys.map((k) => [k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })]))
      at = Date.now()
    }
    return keys.get(kid)
  }
}

export async function verifyAccessJwt(jwt, aud, keyFor) {
  if (!jwt || !aud || !keyFor) return false
  const [h, p, sig] = jwt.split('.')
  if (!h || !p || !sig) return false
  let header, claims
  try {
    header = JSON.parse(b64u(h).toString())
    claims = JSON.parse(b64u(p).toString())
  } catch {
    return false
  }
  if (header.alg !== 'RS256') return false
  const key = await keyFor(header.kid)
  if (!key) return false
  if (!crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), key, b64u(sig))) return false
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  const now = Date.now() / 1000
  return auds.includes(aud) && typeof claims.exp === 'number' && claims.exp > now && (!claims.nbf || claims.nbf <= now + 60)
}
