import { randomBytes } from 'node:crypto'
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http'
import { ZodError, z } from 'zod'
import { sitePolicy } from '../site-policy.ts'
import { checksum, deployment } from './contract.ts'
import { Fault, Product, version } from './store.ts'

export function sdk(run: string) {
  return (
    `"use strict";
window.baag=(()=>{
 const release=` +
    JSON.stringify(run) +
    `
 async function call(path,options={}){
   const r=await fetch(path,{...options,cache:'no-store',redirect:'error'})
   const v=await r.json()
   if(!r.ok)throw Error(v.error||'Service unavailable')
   return v
 }
 let pending,seen
 async function read(){
   pending??=call('/api/state').finally(()=>{pending=undefined})
   const v=await pending
   if(v.release!==release)throw Error('Reload this page')
   seen=v.revision
   return v
 }
 async function act(action,input={},request=crypto.randomUUID()){
   const revision=seen??(await read()).revision
   const data=JSON.stringify({request,release,revision,action,input})
   const send=()=>call('/api/act',{method:'POST',headers:{'Content-Type':'application/json'},body:data})
   const reply=await send().catch(e=>{if(e instanceof TypeError)return send();throw e})
   seen=reply.revision
   return reply
 }
 return Object.freeze({read,act})
})()`
  )
}
export async function jsonBody(req: IncomingMessage, max: number) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > max) throw new Fault(413, 'size')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw new Fault(400, 'json')
  }
}
function answer(res: ServerResponse, value: unknown, code = 200) {
  res.writeHead(code, { 'Content-Type': 'application/json;charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(value))
}
function failure(res: ServerResponse, error: unknown) {
  if (res.headersSent) return res.destroy()
  if (error instanceof Fault) return answer(res, { error: error.message }, error.status)
  if (error instanceof ZodError) return answer(res, { error: 'invalid' }, 400)
  answer(res, { error: 'service' }, 503)
}
function owner(req: IncomingMessage, res: ServerResponse, origin: URL) {
  const secure = origin.protocol === 'https:'
  const name = secure ? '__Host-baag' : 'baag-' + origin.port
  const cookie = req.headers.cookie
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(name + '='))
    ?.slice(name.length + 1)
  if (cookie && /^[a-f0-9]{64}$/.test(cookie)) return checksum(cookie)
  if (req.method !== 'GET') throw new Fault(403, 'session')
  const token = randomBytes(32).toString('hex')
  res.setHeader(
    'Set-Cookie',
    name +
      '=' +
      token +
      '; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict' +
      (secure ? '; Secure' : ''),
  )
  return checksum(token)
}
// No studio sessions or administrative routes share this listener.
export function publicAPI(product: Product): RequestListener {
  const origin = new URL(product.target.origin)
  return (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Security-Policy', sitePolicy + "; connect-src 'self'")
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    async function serve() {
      if (req.headers.host !== origin.host) throw new Fault(404, 'host')
      const probe = req.headers['x-baag-probe']
      const candidate = typeof probe === 'string' ? probe : undefined
      const active = product.active(candidate)
      if (!active && req.method === 'GET' && req.url === '/_baag/health')
        return answer(res, { empty: true })
      if (!active) throw new Fault(404, 'unavailable')
      const path = req.url?.split('?')[0]
      if (req.method === 'GET') {
        if (path === '/_baag/health') {
          if (!product.db.prepare('SELECT 1 FROM destination WHERE id=1').get())
            throw new Fault(503, 'database')
          return answer(res, {
            run: active.meta.run,
            release: active.meta.release,
            digest: active.meta.digest,
          })
        }
        if (path === '/api/state') return answer(res, product.read(owner(req, res, origin), candidate))
        if (path === '/' || path === '/baag.js') {
          res.writeHead(200, {
            'Content-Type': (path === '/' ? 'text/html' : 'text/javascript') + ';charset=utf-8',
            'X-BAAG-Run': active.meta.run,
          })
          return res.end(path === '/' ? active.app.html : sdk(active.meta.run))
        }
      }
      if (req.method === 'POST' && path === '/api/act') {
        if (
          req.headers.origin !== origin.origin ||
          req.headers['content-type']?.split(';')[0] !== 'application/json' ||
          probe
        )
          throw new Fault(403, 'origin')
        const session = owner(req, res, origin)
        const output = await product.act(session, await jsonBody(req, 16384))
        return answer(res, output)
      }
      throw new Fault(404, 'missing')
    }
    void serve().catch((e) => failure(res, e))
  }
}
const operation = z.discriminatedUnion('op', [
  z.object({ op: z.literal('target') }).strict(),
  z.object({ op: z.literal('prepare'), service: z.uuid(), bundle: deployment }).strict(),
  z.object({ op: z.enum(['switch', 'confirm', 'abort']), service: z.uuid(), ticket: z.uuid() }).strict(),
])
// This endpoint is bound exclusively to a protected Unix socket.
export function operatorAPI(product: Product): RequestListener {
  return (req, res) => {
    async function handle() {
      if (req.method !== 'POST' || req.url !== '/') throw new Fault(404, 'missing')
      const message = operation.parse(await jsonBody(req, 2200000))
      if (message.op === 'target') return answer(res, product.target)
      if (message.service !== product.target.service) throw new Fault(409, 'wrongInstallation')
      if (message.op === 'prepare') {
        const result = await product.prepare(message.bundle)
        return answer(res, result)
      }
      product[message.op](message.ticket)
      const live = product.active()
      answer(res, live ? version(live) : {})
    }
    void handle().catch((e) => failure(res, e))
  }
}
