import { request } from 'node:http'
import { isAbsolute } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  target,
  observation,
  checksum,
  inspectApplication,
  type Deployment,
  type ServiceTarget,
} from '../product/contract.ts'
import { sdk } from '../product/http.ts'
import type { Failure } from '../delivery/dispatch.ts'

// Control stays on the deployment host. Independent verification always goes
// through the application address the owner selected.
export function controlProduct(command: unknown, signal?: AbortSignal) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const path = process.env.BAAG_PRODUCT_SOCKET
    if (!path || !isAbsolute(path)) throw Error('Use an absolute BAAG_PRODUCT_SOCKET')
    const limit = AbortSignal.timeout(20000)
    const req = request(
      {
        socketPath: path,
        path: '/',
        method: 'POST',
        signal: signal ? AbortSignal.any([signal, limit]) : limit,
      },
      (res) => {
        let raw = ''
        res.setEncoding('utf8')
        res.on('error', reject)
        res.on('data', (v) => {
          raw += v
          if (raw.length > 4096) res.destroy(Error('Size'))
        })
        res.on('end', () => {
          try {
            const body = JSON.parse(raw)
            if (res.statusCode === 200) return resolve(body)
            reject(
              new Error(
                ['incompatible', 'conflict', 'contract', 'wrongInstallation'].includes(body.error)
                  ? body.error
                  : 'unavailable',
              ),
            )
          } catch {
            reject(Error('unavailable'))
          }
        })
      },
    )
    req.on('error', reject)
    req.end(JSON.stringify(command))
  })
}
export async function serviceTarget() {
  return target.parse(await controlProduct({ op: 'target' }))
}
export async function readHealth(destination: ServiceTarget) {
  try {
    const check = await fetch(destination.origin + '/_baag/health', {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    })
    if (!check.ok || !check.body) {
      await check.body?.cancel()
      return null
    }
    const chunks: Uint8Array[] = []
    let count = 0
    const reader = check.body.getReader()
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        if ((count += value.length) > 512) return null
        chunks.push(value)
      }
    } finally {
      await reader.cancel()
    }
    return observation.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  } catch {
    return null
  }
}
export async function activate(
  destination: ServiceTarget,
  bundle: Deployment,
  signal: AbortSignal,
): Promise<{ output: { observed: string } } | { failure: Failure }> {
  const { service, origin } = destination
  let ticket: string | undefined
  const command = (op: 'switch' | 'confirm' | 'abort') =>
    controlProduct({ op, ticket, service }, op === 'abort' ? undefined : signal)
  try {
    if (
      !isDeepStrictEqual(destination, await serviceTarget()) ||
      bundle.project !== destination.projectId ||
      checksum(bundle.artifact) !== bundle.digest
    )
      return { failure: 'deployConfig' }
    const app = inspectApplication(bundle.artifact, bundle.checks)
    const prepared = await controlProduct({ op: 'prepare', service, bundle }, signal)
    if (!prepared.current) {
      if (typeof prepared.ticket !== 'string') throw Error('unavailable')
      ticket = prepared.ticket
    }
    async function verify(probe?: string) {
      const get = async (path: string, body: string) => {
        const res = await fetch(origin + path, {
          redirect: 'error',
          cache: 'no-store',
          headers: probe ? { 'X-BAAG-Probe': probe } : {},
          signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
        })
        const expected = Buffer.from(body)
        if (!res.ok || !res.body) {
          await res.body?.cancel()
          throw Error('readback')
        }
        const reader = res.body.getReader()
        let offset = 0
        try {
          while (true) {
            const { value, done } = await reader.read()
            if (done) break
            if (!expected.subarray(offset, offset + value.length).equals(value)) throw Error('readback')
            offset += value.length
          }
        } finally {
          await reader.cancel()
        }
        if (offset !== expected.length) throw Error('readback')
      }
      const { run, release, digest } = bundle
      await get('/_baag/health', JSON.stringify({ run, release, digest }))
      await get('/', app.html)
      await get('/baag.js', sdk(run))
      await get('/api/state', JSON.stringify({ release: run, revision: 0, state: app.initial }))
    }
    if (ticket) {
      await verify(ticket)
      await command('switch')
    }
    await verify()
    if (ticket) {
      const reply = await command('confirm')
      if (reply.run !== bundle.run || reply.digest !== bundle.digest) throw Error('readback')
      ticket = undefined
    }
    return { output: { observed: checksum(JSON.stringify(bundle)) } }
  } catch (e) {
    if (ticket) await command('abort').catch(() => {})
    const key = (e as Error).message
    const failure: Failure =
      key === 'incompatible'
        ? 'schemaConflict'
        : key === 'conflict' || key === 'wrongInstallation'
          ? 'serviceConflict'
          : key === 'contract'
            ? 'serviceCheck'
            : 'siteUnconfirmed'
    return { failure }
  }
}
