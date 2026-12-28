import { lookup } from 'node:dns'
import { request as http, type RequestOptions } from 'node:http'
import { request as https } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { z } from 'zod'
import { editionOf, implement, marksOf, namedBy, nameOf, proves } from './development.ts'
import { ensure, mark } from './graph.ts'
import type { Store } from './store.ts'
import type { Project } from './workflow.ts'

// The project says which version runs. BAAG reads one address without a key,
// shows the answer as a statement of the project and never writes there.
export const readEvery = 60_000
export const currentFor = 5 * 60_000
const bodyLimit = 16 * 1024

export const sourceUrl = z
  .string()
  .max(500)
  .refine((value) => {
    try {
      const u = new URL(value)
      return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password && !u.hash
    } catch {
      return false
    }
  }, 'Use an HTTP or HTTPS address without a name or password')
// Shown next to the version, because two builds can have the same number.
const fullCommit = z
  .string()
  .regex(/^([0-9a-f]{40}|[0-9a-f]{64})$/i)
  .toLowerCase()
export const versionManifest = z
  .object({
    version: z
      .string()
      .trim()
      .min(1)
      .max(90)
      .regex(/^[^\p{C}]+$/u)
      .optional(),
    release: z.number().int().positive().safe().optional(),
    // Without it, `release` means the first edition.
    edition: z.number().int().positive().safe().optional(),
    // Which sending was built. A wrong one spoils the whole answer. Without it the release could
    // count as one from before marks existed, although the manifest names a mark.
    mark: mark.optional(),
    // A short or another value says too little. The rest of the answer still counts.
    commit: fullCommit.optional().catch(undefined),
  })
  .refine((v) => v.version !== undefined || v.release !== undefined || v.commit !== undefined)
export type VersionManifest = z.infer<typeof versionManifest>
type Source = {
  revision: number
  owner: string
  url: string | null
  tried?: number
  failed?: number
  seen?: VersionManifest & { time: number }
  // A release was named before, here or at an earlier address. So this is no new product. An
  // answer without one, such as of another site, says nothing about that.
  answered?: true
}
function read(db: Store, pid: string): Source {
  const row = db.get<{ body: string }>('SELECT body FROM version_sources WHERE project=?', pid)
  return row ? JSON.parse(row.body) : { revision: 0, owner: '', url: null }
}
function save(db: Store, pid: string, s: Source) {
  db.run('INSERT OR REPLACE INTO version_sources VALUES(?,?)', pid, JSON.stringify(s))
}
export function setVersionSource(
  db: Store,
  pid: string,
  owner: string,
  revision: number,
  url: string | null,
) {
  ensure(read(db, pid).revision === revision, 'The version address changed. Refresh the page.', 409)
  const { answered, seen, ...before } = read(db, pid)
  const known = answered || seen?.release !== undefined ? { answered: true as const } : {}
  // A reading belongs to its address. Never carry it over to another one.
  if (url !== before.url) return save(db, pid, { ...known, revision: revision + 1, owner, url })
  // It is read again at once.
  delete before.tried
  save(db, pid, { ...before, ...known, ...(seen && { seen }), revision: revision + 1, owner })
}
// Why a release with the right number and edition is not proven to be the current one: the product
// names no mark, one that this studio does not know, or one although the release has none.
export type Unproven = 'missing' | 'unknown' | 'unexpected'
function compare(p: Project, seen: VersionManifest): { current: boolean; unproven?: Unproven } {
  const num = p.releases.length
  if (proves(p, num, seen)) return { current: true }
  const known = num ? editionOf(p, num) : undefined
  // Another release or edition runs.
  if (known?.release !== seen.release || known?.edition !== (seen.edition ?? 1)) return { current: false }
  if (seen.mark === undefined) return { current: false, unproven: 'missing' }
  return { current: false, unproven: marksOf(p, num).length ? 'unknown' : 'unexpected' }
}
export function runningVersion(db: Store, p: Project, owner: boolean, now: number) {
  const { revision, url, seen, failed, answered } = read(db, p.id)
  const recent = !!seen && seen.time <= now && now - seen.time < currentFor
  const compared = recent && seen.release !== undefined ? compare(p, seen) : undefined
  return {
    revision,
    url: owner ? url : undefined,
    state: !url
      ? ('unset' as const)
      : recent
        ? ('running' as const)
        : seen || failed
          ? ('unknown' as const)
          : ('waiting' as const),
    // A restored copy does not say when this was.
    seen: seen && { ...seen, time: seen.time || undefined },
    failed: !!failed,
    answered: !!answered || seen?.release !== undefined,
    name:
      seen?.release === undefined
        ? undefined
        : nameOf({ release: seen.release, edition: seen.edition ?? 1 }),
    // Without a release, or with an old reading, there is no comparison.
    current: compared?.current,
    unproven: compared?.unproven,
  }
}

// Cloud metadata services answer on link-local addresses with credentials.
const refused = new BlockList()
refused.addSubnet('0.0.0.0', 8)
refused.addSubnet('169.254.0.0', 16)
refused.addSubnet('224.0.0.0', 3)
refused.addAddress('100.100.100.200')
refused.addAddress('::', 'ipv6')
refused.addAddress('fd00:ec2::254', 'ipv6')
refused.addSubnet('fe80::', 10, 'ipv6')
refused.addSubnet('ff00::', 8, 'ipv6')
export const reachable = (address: string) =>
  !refused.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')

// Check the address that the connection uses, not an earlier answer from DNS.
const guarded: LookupFunction = (host, options, done) =>
  lookup(host, { ...options, all: true }, (error, found) => {
    const allowed = (found ?? []).filter((a) => reachable(a.address))
    if (error || !allowed.length) return done(error ?? Error('Address refused'), '', 4)
    if (options.all) return done(null, allowed)
    done(null, allowed[0].address, allowed[0].family)
  })
export function fetchVersion(address: string, timeout = 5000): Promise<VersionManifest> {
  const url = new URL(sourceUrl.parse(address))
  const literal = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(literal) && !reachable(literal)) return Promise.reject(Error('Address refused'))
  const options: RequestOptions = {
    lookup: guarded,
    agent: false,
    headers: { Accept: 'application/json', 'User-Agent': 'BAAG' },
    signal: AbortSignal.timeout(timeout),
  }
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http)(url, options, (res) => {
      if (res.statusCode !== 200) {
        res.destroy()
        return reject(Error('Unexpected status'))
      }
      const parts: Buffer[] = []
      let size = 0
      res.on('error', reject)
      res.on('data', (part: Buffer) => {
        size += part.length
        if (size > bodyLimit) res.destroy(Error('Answer too long'))
        else parts.push(part)
      })
      res.on('end', () => {
        try {
          resolve(versionManifest.parse(JSON.parse(Buffer.concat(parts).toString('utf8'))))
        } catch (error) {
          reject(error)
        }
      })
    })
    req.on('error', reject)
    req.end()
  })
}
// The product names a release that waits for this, so it is implemented.
function named(db: Store, pid: string, answer: VersionManifest, started: number, time: number) {
  // Most readings change nothing. An answer from before the release was given to
  // development says nothing about it, and the next reading comes in a minute.
  const waits = (p: Readonly<Project>) => {
    const known = namedBy(p, answer)
    const sent = known && p.development?.[known.release]?.sent?.time
    // A time that is still to come only says that the clock was wrong.
    return known && !(sent && sent > started && sent <= time)
  }
  if (!waits(db.view(pid))) return
  db.tx(() => {
    if (db.lifecycle(pid).state !== 'active') return
    const p = db.read(pid)
    if (waits(p) && implement(p, answer, time)) db.save(p)
  })
}
// A failed reading keeps the last good one. Its age decides what is shown.
export async function readVersions(db: Store, now = Date.now, fetch = fetchVersion) {
  const due = db
    .all<{ project: string }>('SELECT project FROM version_sources')
    .map(({ project }) => ({ project, source: read(db, project) }))
    .filter(
      ({ project, source: s }) =>
        s.url &&
        (s.tried === undefined || s.tried > now() || now() - s.tried >= readEvery) &&
        db.lifecycle(project).state === 'active',
    )
  await Promise.all(
    due.map(async ({ project, source }) => {
      const started = now()
      save(db, project, { ...source, tried: started })
      const answer = await fetch(source.url!).catch(() => undefined)
      if (!db.db.isOpen) return
      const latest = read(db, project)
      if (latest.revision !== source.revision) return
      const time = now()
      if (answer) {
        latest.seen = { ...answer, time }
        if (answer.release !== undefined || source.seen?.release !== undefined) latest.answered = true
        delete latest.failed
      } else latest.failed = time
      save(db, project, latest)
      if (answer) named(db, project, answer, started, time)
    }),
  )
}
