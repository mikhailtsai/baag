import { readFileSync, closeSync, fstatSync, openSync, constants } from 'node:fs'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { equal, id } from '../graph.ts'
import { hash } from '../store.ts'
import { files } from '../delivery/repository.ts'
import { gitlabTarget, fingerprint, type Input, type PublishedBundle } from '../delivery/protocol.ts'
import type { Failure } from '../delivery/dispatch.ts'

const config = z.object({ target: gitlabTarget, tokenFile: z.string().refine(isAbsolute) }).strict()
function local() {
  const path = process.env.BAAG_DEPLOY_CONFIG
  if (!path || !isAbsolute(path)) throw Error('Use an absolute BAAG_DEPLOY_CONFIG path')
  return config.parse(JSON.parse(readFileSync(path, 'utf8')))
}
export function deployTarget() {
  return local().target
}
export function checkDeployConfig() {
  const config = local()
  token(config.tokenFile)
  return config.target
}
function token(file: string) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const s = fstatSync(fd)
    if (!s.isFile() || s.mode & 0o077 || s.size > 4096) throw Error()
    return z
      .string()
      .min(8)
      .max(4096)
      .regex(/^[!-~]+$/)
      .parse(readFileSync(fd, 'utf8').trim())
  } finally {
    closeSync(fd)
  }
}
const site = z
  .object({
    format: z.literal('baag-site-1'),
    project: id,
    run: id,
    release: z.number().positive().int(),
    digest: fingerprint,
    files,
  })
  .strict()
function valid(b: PublishedBundle) {
  return (
    site.safeParse(b).success &&
    b.files.some((f) => f.path === 'public/index.html') &&
    b.files.every(
      (f) =>
        /^public\/.+\.(?:html|css|js|mjs|json|txt|svg)$/.test(f.path) &&
        f.path.toLowerCase() !== 'public/baag-version.json',
    )
  )
}
// Never log or forward server error bodies. A successful commit still needs
// a readback from the configured product origin, without any API credentials.
function denied(status: number): Failure {
  if (status === 401) return 'gitlabAuth'
  if (status === 403) return 'gitlabDenied'
  if (status === 429 || status >= 500) return 'gitlabUnavailable'
  return 'gitlabRejected'
}
async function limited(res: Response, limit: number) {
  const parts: Uint8Array[] = []
  let n = 0
  const reader = res.body?.getReader()
  if (reader)
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        n += value.byteLength
        if (n > limit) throw Error()
        parts.push(value)
      }
    } finally {
      await reader.cancel()
    }
  return Buffer.concat(parts)
}
export async function deployGitlab(
  input: Extract<Input, { phase: 'deploy' }>,
  signal: AbortSignal,
): Promise<{ failure: Failure } | { output: { observed: string } }> {
  if ('service' in input) return { failure: 'deployConfig' }
  const b = input.bundle
  let key: string
  let target
  try {
    const cfg = local()
    target = cfg.target
    if (!equal(input.target, target) || !valid(b)) return { failure: 'deployConfig' }
    key = token(cfg.tokenFile)
  } catch {
    return { failure: 'deployConfig' }
  }
  const raw = JSON.stringify(b)
  const observed = hash(raw)
  if (raw.includes(key)) return { failure: 'sensitive' }
  const endpoint =
    target.host + '/api/v4/projects/' + target.project + '/repository/files/baag-release.json'
  try {
    const options = {
      headers: { 'PRIVATE-TOKEN': key, 'Content-Type': 'application/json' },
      redirect: 'error' as const,
    }
    const deadline = () => AbortSignal.any([signal, AbortSignal.timeout(15000)])
    const head = await fetch(endpoint + '?ref=' + encodeURIComponent(target.branch), {
      ...options,
      signal: deadline(),
    })
    let previous: string | undefined
    let same = false
    if (head.ok) {
      const file = JSON.parse((await limited(head, 2500000)).toString())
      if (file.encoding !== 'base64' || !/^[a-f0-9]{40,64}$/.test(file.last_commit_id))
        return { failure: 'gitlabConflict' }
      const content = Buffer.from(file.content, 'base64').toString('utf8')
      const old = JSON.parse(content)
      same = content === raw
      if (!valid(old) || old.project !== b.project || (!same && old.release >= b.release))
        return { failure: 'gitlabConflict' }
      previous = file.last_commit_id
    } else {
      await head.body?.cancel()
      if (head.status !== 404) return { failure: denied(head.status) }
    }
    if (!same) {
      const sent = await fetch(endpoint, {
        ...options,
        signal: deadline(),
        method: previous ? 'PUT' : 'POST',
        body: JSON.stringify({
          branch: target.branch,
          content: raw,
          commit_message: 'BAAG R' + b.release + ' · ' + b.digest,
          ...(previous ? { last_commit_id: previous } : {}),
        }),
      })
      await sent.body?.cancel()
      if (!sent.ok) return { failure: denied(sent.status) }
    }
  } catch {
    return { failure: 'gitlabUnavailable' }
  }
  try {
    const check = async (path: string, expected: string) => {
      const r = await fetch(target.origin + path, {
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      })
      const bytes = Buffer.from(expected)
      if (!r.ok) {
        await r.body?.cancel()
        return false
      }
      return bytes.equals(await limited(r, bytes.length))
    }
    if (!(await check('/baag-version.json', JSON.stringify({ release: b.release, observed }))))
      return { failure: 'siteUnconfirmed' }
    for (const f of b.files)
      if (!(await check(f.path === 'public/index.html' ? '/' : f.path.slice(6), f.text)))
        return { failure: 'siteUnconfirmed' }
    return { output: { observed } }
  } catch {
    return { failure: 'siteUnconfirmed' }
  }
}
