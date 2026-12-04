/**
 * /hub/* → the home hub (Docker on KA's home computer, published through a Cloudflare Tunnel at
 * HUB_ORIGIN and protected there by Cloudflare Access: only this Function's service token gets in).
 *
 * KA decided (2026-12-04) that the hub stream is public: any visitor may play it, no sign-in.
 * If ACCESS_TEAM_DOMAIN + ACCESS_AUD are ever set again, visitors must carry a valid Access JWT
 * (fail closed). Only an allow-list of routes is forwarded. Streams pass through unbuffered.
 */
import { verifyAccess } from '../_lib/access'

interface Env {
  HUB_ORIGIN?: string
  HUB_ACCESS_CLIENT_ID?: string
  HUB_ACCESS_CLIENT_SECRET?: string
  ACCESS_TEAM_DOMAIN?: string
  ACCESS_AUD?: string
}
interface Ctx {
  request: Request
  env: Env
  params: { path?: string | string[] }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

const ALLOWED = /^\/(stream\.mp3|features|api\/(status|stream-info|events|player\/[a-z_]+|library\/playlists|context\/tracks|search\/[a-z]+))$/

export async function onRequest({ request, env, params }: Ctx): Promise<Response> {
  const team = (env.ACCESS_TEAM_DOMAIN || '').replace(/^https?:\/\//, '').replace(/\/$/, '')
  if (team && env.ACCESS_AUD && !(await verifyAccess(request.headers.get('cf-access-jwt-assertion'), team, env.ACCESS_AUD))) {
    return json(403, { error: 'forbidden' })
  }
  const segs = Array.isArray(params.path) ? params.path : params.path ? [params.path] : []
  const path = `/${segs.join('/')}`
  if (!env.HUB_ORIGIN) return json(503, { error: 'hub-not-configured' })
  if (!ALLOWED.test(path)) return json(404, { error: 'not-found' })

  const url = new URL(request.url)
  const target = new URL(path + url.search, env.HUB_ORIGIN)
  const headers = new Headers()
  for (const h of ['content-type', 'accept', 'range']) {
    const v = request.headers.get(h)
    if (v) headers.set(h, v)
  }
  if (env.HUB_ACCESS_CLIENT_ID && env.HUB_ACCESS_CLIENT_SECRET) {
    headers.set('CF-Access-Client-Id', env.HUB_ACCESS_CLIENT_ID)
    headers.set('CF-Access-Client-Secret', env.HUB_ACCESS_CLIENT_SECRET)
  }
  let upstream: Response
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
      redirect: 'manual',
    })
  } catch {
    return json(502, { error: 'hub-offline' })
  }
  // A redirect means Access rejected the service token (login page); report the hub as unreachable.
  if (upstream.status >= 300 && upstream.status < 400) return json(502, { error: 'hub-auth' })
  // Cloudflare returns 530/1033 when the tunnel is down (home computer off).
  if (upstream.status === 530) return json(503, { error: 'hub-offline' })
  const out = new Headers(upstream.headers)
  out.set('cache-control', 'no-store, no-transform')
  out.delete('set-cookie')
  return new Response(upstream.body, { status: upstream.status, headers: out })
}
