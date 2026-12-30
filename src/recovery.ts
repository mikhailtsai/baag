import { backup, DatabaseSync } from 'node:sqlite'
import { statSync, chmodSync, linkSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { developmentOf, editions, entriesOf, halt } from './development.ts'
import { closeReview } from './spec-review.ts'
import { ensure, consistent, uid } from './graph.ts'
import { unpack } from './snapshots.ts'
import { Store, passwordHash, type User } from './store.ts'
import { releaseGraph, type Project } from './workflow.ts'

export function verify(db: DatabaseSync) {
  ensure(
    db.prepare('PRAGMA quick_check').get()?.quick_check === 'ok' &&
      !db.prepare('PRAGMA foreign_key_check').get(),
    'Invalid database',
  )
  let releases = 0
  const owners = db.prepare(
    "SELECT 1 FROM members JOIN users ON id=user WHERE project=? AND role='owner'",
  )
  for (const { id, body } of db.prepare('SELECT id,body FROM projects').iterate()) {
    const p: Project = unpack(JSON.parse(String(body)))
    // Nobody could open it otherwise.
    ensure(p.id === id && owners.get(String(id)), 'A project has no owner')
    linked(p)
    readable(p)
    for (const [i, r] of p.releases.entries()) {
      ensure(
        i + 1 === r.num && p.candidates.find((c) => c.id === r.candidate)?.published === r.num,
        'Invalid release chain',
      )
      ensure(!consistent(releaseGraph(p, r.num)).length, 'Invalid release graph')
      releases++
    }
  }
  return releases
}
// Every version names one that is there. Otherwise the project opens with an error.
function linked(p: Project) {
  const known = (base: number) => Number.isInteger(base) && base >= 0 && base <= p.releases.length
  const branches = new Map(p.branches.map((b) => [b.id, b]))
  for (const b of p.branches)
    ensure(
      b.versions.length > 0 && known(b.base) && b.versions.every((v) => known(v.base)),
      'A draft has a base that is not there',
    )
  for (const c of p.candidates)
    ensure(
      known(c.base) && c.refs.every((r) => branches.get(r.id)?.versions[r.rev - 1]),
      'A candidate has a source that is not there',
    )
  ensure(!p.releases[0]?.rework, 'Invalid release chain')
}
// The page of the work and the executor read the same. Without it a release could not go on.
function readable(p: Project) {
  const known = new Set(editions(p.releases).map((e) => e.release))
  for (const release of Object.keys(p.development ?? {}).map(Number)) {
    if (!known.has(release)) continue
    let read = false
    try {
      entriesOf(developmentOf(p, 0, release)!)
      read = true
    } catch {
      // Whatever is missing there, the message below says where.
    }
    ensure(read, 'The work on R' + release + ' of a project cannot be read')
  }
}
async function exclusive(destination: string, fn: (path: string) => Promise<unknown>) {
  const root = mkdtempSync(join(dirname(destination), '.baag-copy-'))
  const file = join(root, 'copy.sqlite')
  try {
    const result = await fn(file)
    chmodSync(file, 0o600)
    // New name only. No replace, even on a race or if a symlink exists.
    linkSync(file, destination)
    return result
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
export function snapshot(source: string, destination: string) {
  return exclusive(destination, async (file) => {
    const src = new DatabaseSync(source, { readOnly: true })
    try {
      await backup(src, file)
    } finally {
      src.close()
    }
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      return { releases: verify(db) }
    } finally {
      db.close()
    }
  })
}
// Recover into a new closed installation. Get identities and deletion state
// from a separate current authority, never from the old content snapshot.
export function recover(source: string, authority: string, destination: string) {
  return exclusive(destination, async (file) => {
    const a = statSync(source),
      b = statSync(authority)
    ensure(a.dev !== b.dev || a.ino !== b.ino, 'Use a separate current authority')
    const old = new DatabaseSync(source, { readOnly: true })
    const current = new DatabaseSync(authority, { readOnly: true })
    const fresh = new Store(file)
    const started = Date.now()
    let restored = 0,
      skipped = 0,
      missing = 0,
      unconfirmed = 0
    try {
      old.exec('BEGIN')
      current.exec('BEGIN')
      const oldId = old.prepare('SELECT owner FROM platform').get()?.owner
      ensure(
        oldId && oldId === current.prepare('SELECT owner FROM platform').get()?.owner,
        'Authority mismatch',
      )
      ensure(current.prepare('PRAGMA quick_check').get()?.quick_check === 'ok', 'Invalid authority')
      const owner = current.prepare('SELECT * FROM users WHERE id=?')
      const authorized = current.prepare("SELECT user FROM members WHERE project=? AND role='owner'")
      const policy = current.prepare('SELECT state,deadline FROM lifecycle WHERE project=?')
      const tombstone = current.prepare('SELECT purged FROM tombstones WHERE project=?')
      const copyOwner = (id: string) => {
        const u = owner.get(id) as unknown as User
        ensure(u, 'Missing owner')
        fresh.db
          .prepare('INSERT OR IGNORE INTO users VALUES(?,?,?,?)')
          .run(u.id, u.name, u.password, u.credential)
      }
      fresh.tx(() => {
        copyOwner(String(oldId))
        fresh.run('INSERT INTO platform(singleton,owner) VALUES(1,?)', String(oldId))
        for (const row of current.prepare('SELECT * FROM tombstones').iterate())
          fresh.run('INSERT INTO tombstones VALUES(?,?)', String(row.project), Number(row.purged))
        const seen = new Set<string>()
        for (const row of old.prepare('SELECT id,body FROM projects').iterate()) {
          const id = String(row.id)
          const life = policy.get(id)
          const owners = authorized.all(id).map((r) => String(r.user))
          if (!owners.length || life?.state === 'closing' || tombstone.get(id)) {
            skipped++
            continue
          }
          const p: Project = unpack(JSON.parse(String(row.body)))
          ensure(p.id === id, 'Project mismatch')
          seen.add(id)
          for (const c of p.candidates) if (!c.published) c.stale = true
          p.models = { revision: 1, disabled: [], limit: 0, mcpCompare: false }
          p.importedThrough = p.releases.length
          halt(p)
          closeReview(p)
          owners.forEach(copyOwner)
          fresh.save(p)
          for (const user of owners) fresh.run('INSERT INTO members VALUES(?,?,?)', id, user, 'owner')
          fresh.run("INSERT INTO lifecycle VALUES(?,'archived',1,0)", id)
          const outstanding = old
            .prepare(
              "SELECT count(*) n FROM delivery_runs WHERE project=? AND json_extract(body,'$.state') IN ('running','paused')",
            )
            .get(id)
          unconfirmed += Number(outstanding?.n ?? 0)
          fresh.run("INSERT INTO delivery_log VALUES(?,?,'system','recovered',?)", id, started, id)
          restored++
        }
        for (const r of current.prepare('SELECT id FROM projects').iterate())
          if (!seen.has(String(r.id)) && policy.get(r.id)?.state !== 'closing') missing++
      })
      const releases = verify(fresh.db)
      fresh.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      return { restored, releases, skipped, missing, unconfirmed, elapsedMs: Date.now() - started }
    } finally {
      fresh.db.close()
      current.close()
      old.close()
    }
  })
}

export async function provision(store: Store, login: string, password: string) {
  const name = login.trim().toLowerCase()
  ensure(
    name.length >= 2 && name.length <= 64 && password.length >= 12 && password.length <= 256,
    'Invalid owner credentials',
  )
  const digest = await passwordHash(password)
  store.tx(() => {
    ensure(
      !store.get('SELECT id FROM users LIMIT 1') && !store.get('SELECT owner FROM platform'),
      'Already initialized',
    )
    const id = uid()
    store.run('INSERT INTO users(id,name,password) VALUES(?,?,?)', id, name, digest)
    store.run('INSERT INTO platform(singleton,owner) VALUES(1,?)', id)
  })
}

// Operator-only, run offline. The new password arrives on stdin, not in argv.
export async function resetAccount(store: Store, login: string, password: string) {
  ensure(password.length >= 12 && password.length <= 256, 'Invalid password length')
  const hashed = await passwordHash(password)
  store.tx(() => {
    const u = store.get<{ id: string }>('SELECT id FROM users WHERE name=?', login)
    ensure(u, 'Account unavailable')
    store.run('DELETE FROM challenges WHERE sid IN (SELECT sid FROM sessions WHERE user=?)', u.id)
    store.run('DELETE FROM sessions WHERE user=?', u.id)
    store.run('DELETE FROM devices WHERE user=?', u.id)
    store.run('DELETE FROM keys WHERE user=?', u.id)
    store.run('DELETE FROM invites WHERE name=? COLLATE NOCASE', login)
    store.run('UPDATE users SET password=?,credential=NULL WHERE id=?', hashed, u.id)
    for (const { project } of store.all<{ project: string }>(
      'SELECT project FROM members WHERE user=?',
      u.id,
    ))
      store.run(
        "INSERT INTO delivery_log VALUES(?,?,'system','accountRecovery',?)",
        project,
        Date.now(),
        u.id,
      )
  })
}
