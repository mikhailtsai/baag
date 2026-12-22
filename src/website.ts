import { createServer, get, type RequestListener } from 'node:http'
import { createServer as tls, get as getTLS } from 'node:https'
import { readFileSync } from 'node:fs'
import { ensure, id } from './graph.ts'
import { studioOrigin } from './origin.ts'
import { assets } from './delivery/publication.ts'
import type { Store } from './store.ts'
import { sitePolicy, typeOf } from './site-policy.ts'

export function websiteOrigin(value: string, studio: URL) {
  const target = new URL(value)
  if (studio.hostname === 'localhost' && target.hostname === '127.0.0.1') {
    ensure(
      target.origin === value && target.protocol === 'http:',
      'Use a loopback HTTP address for a local product',
    )
  } else {
    studioOrigin(value)
    ensure(
      studio.protocol === 'https:' &&
        target.protocol === 'https:' &&
        target.hostname !== 'localhost' &&
        target.hostname !== studio.hostname &&
        !target.hostname.endsWith('.' + studio.hostname) &&
        !studio.hostname.endsWith('.' + target.hostname),
      'Use separate private DNS names for studio and site',
    )
  }
  return target
}
// No studio routes, parsers, account data or authentication cookies on this listener.
export function websiteHandler(db: Store, target: URL): RequestListener {
  return (req, res) => {
    res.setHeader('Content-Security-Policy', sitePolicy)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    const reject = () => {
      res.writeHead(404)
      res.end()
    }
    if (
      req.headers.host !== target.host ||
      !['GET', 'HEAD'].includes(req.method ?? '') ||
      !req.url?.startsWith('/') ||
      target.origin !== db.website?.origin
    )
      return reject()
    const path = req.url.split('?')[0]
    try {
      const site = assets(db)
      const f = site?.files.find((f) => f.path === (path === '/' ? 'public/index.html' : 'public' + path))
      if (!site || !f || !typeOf(f.path)) return reject()
      res.writeHead(200, {
        'Content-Type': typeOf(f.path)!,
        'X-BAAG-Site': site.digest,
        'Content-Length': Buffer.byteLength(f.text),
      })
      res.end(req.method === 'HEAD' ? undefined : f.text)
    } catch {
      reject()
    }
  }
}
// Read back the exact published files through the product listener. This
// observes local serving only. External DNS and routing need separate checks.
export async function checkWebsite(db: Store, target: URL, port: number, ca?: Buffer) {
  const binding = db.website
  const site = assets(db)
  if (!binding || !site || binding.origin !== target.origin) return
  const started = Date.now()
  let ok = true
  for (const f of site.files) {
    const path = f.path === 'public/index.html' ? '/' : f.path.slice(6)
    const result = await new Promise<boolean>((resolve) => {
      const options = {
        host: '127.0.0.1',
        port,
        headers: { host: target.host },
        path,
        signal: AbortSignal.timeout(3000),
      }
      const r =
        target.protocol === 'https:'
          ? getTLS({ ...options, ca, allowPartialTrustChain: true, servername: target.hostname })
          : get(options)
      r.on('error', () => resolve(false))
      r.on('response', (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (s) => {
          body += s
        })
        res.on('error', () => resolve(false))
        res.on('end', () =>
          resolve(
            res.statusCode === 200 && res.headers['x-baag-site'] === site.digest && body === f.text,
          ),
        )
      })
    })
    if (!result || Date.now() - started > 15000) {
      ok = false
      break
    }
  }
  if (db.website === binding && assets(db)?.revision === site.revision)
    binding.observation = { ok, revision: site.revision, time: Date.now() }
}
export function startWebsite(db: Store, studio: URL) {
  const origin = process.env.BAAG_SITE_ORIGIN
  if (!origin) return
  const target = websiteOrigin(origin, studio)
  db.website = { project: id.parse(process.env.BAAG_SITE_PROJECT), origin }
  const port = Number(process.env.BAAG_SITE_LISTEN_PORT ?? 7411)
  const handler = websiteHandler(db, target)
  const ca = target.protocol === 'https:' ? readFileSync(process.env.BAAG_SITE_CERT!) : undefined
  const server = ca
    ? tls({ cert: ca, key: readFileSync(process.env.BAAG_SITE_KEY!), minVersion: 'TLSv1.2' }, handler)
    : createServer(handler)
  let busy = false
  const check = async () => {
    if (busy) return
    busy = true
    try {
      const observation = db.website?.observation
      if (
        observation &&
        Date.now() - observation.time < 30000 &&
        assets(db)?.revision === observation.revision
      )
        return
      await checkWebsite(db, target, port, ca)
    } catch {
      if (db.website) delete db.website.observation
    } finally {
      busy = false
    }
  }
  server.listen(port, process.env.BAAG_BIND ?? '127.0.0.1', () => void check())
  const timer = setInterval(check, 5000)
  timer.unref()
  return () => {
    clearInterval(timer)
    server.close()
  }
}
