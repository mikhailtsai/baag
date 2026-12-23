import { ensure, uid } from '../graph.ts'
import type { Project } from '../workflow.ts'
import { hash, type Store } from '../store.ts'
import { live } from './installation.ts'
import { inspectBundle, webFiles, type Files } from './repository.ts'
import { stableJson } from './plan.ts'
import type { Control } from './protocol.ts'

type Snapshot = { release: number; run: string; package: string; digest: string; files: Files }
type Pointer = {
  revision: number
  origin: string
  current: string | null
  previous: string | null
  changed: number
}
function read(db: Store, pid: string) {
  return db.get<Pointer>(
    'SELECT revision,origin,current,previous,changed FROM websites WHERE project=?',
    pid,
  )
}
function parse(raw: string | null | undefined) {
  if (!raw) return
  const p = JSON.parse(raw) as Snapshot
  const { digest, ...data } = p
  ensure(hash(stableJson(data)) === digest, 'Website content changed', 409)
  return p
}
function list(files: Files) {
  return files.map((f) => ({ path: f.path, bytes: Buffer.byteLength(f.text) }))
}
function snapshot(p: Snapshot | undefined) {
  return (
    p && { release: p.release, digest: p.digest, package: p.package, run: p.run, files: list(p.files) }
  )
}
export function assets(db: Store) {
  const binding = db.website
  if (!binding) return
  const pointer = read(db, binding.project)
  if (
    !pointer?.current ||
    pointer.origin !== binding.origin ||
    db.lifecycle(binding.project).state !== 'active'
  )
    return
  return { revision: pointer.revision, ...parse(pointer.current)! }
}
export function websiteStatus(db: Store, pid: string, now: number) {
  if (!db.website || db.website.project !== pid) return
  const { origin, observation } = db.website
  const row = read(db, pid)
  const revision = row?.revision ?? 0
  const moved = !!row?.current && row.origin !== origin
  const recent =
    observation?.revision === revision && observation.time <= now && now - observation.time < 90000
  try {
    const current = snapshot(parse(row?.current))
    const previous = snapshot(parse(row?.previous))
    return {
      origin,
      revision,
      current,
      previous,
      time: row?.changed,
      observed: recent ? observation.time : undefined,
      state: !current
        ? 'empty'
        : moved
          ? 'moved'
          : !recent
            ? 'waiting'
            : observation.ok
              ? 'serving'
              : 'failed',
    }
  } catch {
    return {
      origin,
      revision,
      current: undefined,
      previous: undefined,
      time: row?.changed,
      observed: undefined,
      state: 'corrupt',
    }
  }
}
export function publicFiles(item: ReturnType<typeof live>) {
  ensure(!item.run.service, 'The package or its criteria changed', 409)
  return item.run.repository
    ? webFiles(inspectBundle(JSON.parse(item.html), item.run.repository))
    : [{ path: 'public/index.html', text: item.html }]
}
export function publicationFiles(db: Store, p: Project, now: number) {
  if (db.website?.project !== p.id) return
  try {
    return list(publicFiles(live(db, p, now)))
  } catch {
    return
  }
}
export function publishWebsite(
  db: Store,
  p: Project,
  actor: string,
  c: Extract<Control, { origin: string }>,
  now: number,
) {
  const binding = db.website
  ensure(binding && binding.project === p.id && binding.origin === c.origin, 'Website address changed', 409)
  const old = read(db, p.id)
  ensure(c.revision === (old?.revision ?? 0), 'Refresh the installation status', 409)
  let current: string | null = null
  let previous: string | null = null
  if (c.op === 'publishSite') {
    const item = live(db, p, now)
    ensure(
      item.revision === c.stage && item.ref.digest === c.digest && item.ref.release === p.releases.length,
      'Check the installed version first',
      409,
    )
    const files = publicFiles(item)
    const data = { release: item.ref.release, run: item.ref.run, package: c.digest, files }
    const payload = { ...data, digest: hash(stableJson(data)) }
    if (old?.current) {
      ensure(old.origin === c.origin, 'Take the old address offline first', 409)
      ensure(parse(old.current)!.digest !== payload.digest, 'This version is already installed', 409)
      previous = old.current
    }
    current = stableJson(payload)
  } else if (c.op === 'revertSite') {
    ensure(
      old?.current && old.previous && old.origin === c.origin && parse(old.previous)?.digest === c.digest,
      'Refresh the installation status',
      409,
    )
    parse(old.current)
    current = old.previous
    previous = old.current
  } else {
    ensure(old?.current && hash(old.current) === c.digest, 'Refresh the installation status', 409)
  }
  const id = uid()
  db.run(
    'INSERT OR REPLACE INTO websites VALUES(?,?,?,?,?,?)',
    p.id,
    c.revision + 1,
    c.origin,
    current,
    previous,
    now,
  )
  db.run(
    'INSERT INTO delivery_log VALUES(?,?,?,?,?)',
    p.id,
    now,
    actor,
    c.op,
    'R' + (parse(current)?.release ?? '-') + ' · ' + c.digest.slice(0, 16),
  )
  return { id }
}
export function website(db: Store, pid: string, now: number) {
  const status = websiteStatus(db, pid, now)
  if (!status) return
  const active = read(db, pid)?.current
  return { ...status, withdraw: active ? hash(active) : undefined }
}
