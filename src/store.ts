import { endExecution } from './migrate.ts'
import { pack, unpack } from './snapshots.ts'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { lstatSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { ensure, uid, equal, Problem } from './graph.ts'
import { maxHourlyBytes, maxProjectBytes, reservedBytes } from './limits.ts'
import { stableJson } from './stable.ts'
import {
  type Action,
  type Advice,
  type Role,
  type Project,
  type Agent,
  apply,
  candidateReport,
  find,
  head,
} from './workflow.ts'
import { carryInto } from './carry.ts'
import { routing } from './providers.ts'
import { accept, written, type WorkReport } from './development.ts'
import { acceptReview, type ReviewReport } from './spec-review.ts'
import type { WebAuthnCredential } from '@simplewebauthn/server'

export const secret = () => randomBytes(32).toString('base64url')
export const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const derive = promisify(scrypt)
export async function passwordHash(value: string, salt = secret()) {
  const b = (await derive(value, salt, 64)) as Buffer
  return salt + '.' + b.toString('hex')
}
export async function verifyPassword(value: string, expected: string) {
  const result = await passwordHash(value, expected.split('.')[0])
  return timingSafeEqual(Buffer.from(result), Buffer.from(expected))
}
export function serialize(value: unknown, max: number, message: string) {
  let body: string | undefined
  try {
    body = JSON.stringify(value)
  } catch (error) {
    // The text would be longer than any string in Node.js.
    if (!(error instanceof RangeError)) throw error
  }
  ensure(body !== undefined && Buffer.byteLength(body) <= max, message, 413)
  return body
}
// A digest is enough to know a request again. The project has what it changed.
const changeRequest = (cmd: Action) => ({ type: 'change', op: cmd.op, digest: hash(stableJson(cmd)) })
const viewed = 64 * 2 ** 20
export const deviceDays = 180
export type User = { id: string; name: string; password: string; credential: string | null }
export function credential(u: User): WebAuthnCredential | undefined {
  if (!u.credential) return
  const key = JSON.parse(u.credential)
  return { ...key, publicKey: new Uint8Array(Buffer.from(key.publicKey, 'base64url')) }
}
export type Refusal = {
  time: number
  actor: string
  action: 'refused' | 'confirmationFailed'
  subject: string
}
// Who may do what, and where the version is read. Kept outside of the project, like refusals.
export type AccessChange = {
  time: number
  actor: string
  action:
    'invited' | 'joined' | 'role' | 'removed' | 'connected' | 'revoked' | 'grantOwner' | 'versionSource'
  // A person or a connection by name and ID, and what changed. Never a key.
  subject: string
}
export type Session = { id: string; sid: string; name: string }
const busyTimeout = 5000
export const refusalsKept = 90 * 24 * 3600000
export const studioId = 0x42414147 // BAAG
// An earlier version must never open a volume that it does not understand. Since 4 the
// studio executes no work. Before 5 it did not know that a release is in development, and
// would let the owner approve the next one in the middle of it.
export const executesNothing = 4
export const schemaVersion = 5
// Zero is from the time before schemas had a number, or a new file.
export const readableSchema = (version: unknown) =>
  [0, 1, 2, 3, 4, schemaVersion].includes(Number(version))
// What a file is, for the studio and for the maintenance commands alike. `known` means that it is a
// database of BAAG, also one from before it named itself.
export function identify(db: DatabaseSync) {
  const id = db.prepare('PRAGMA application_id').get()?.application_id
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
  const tables = new Set(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
      .all()
      .map((row) => String(row.name)),
  )
  const unnamed = id === 0 && version === 0
  const known =
    (id === studioId || unnamed) &&
    ['users', 'projects', 'members', 'keys', 'receipts'].every((name) => tables.has(name))
  return { version, tables, unnamed, known }
}

// The operator can name one text that must never reach the studio, whoever sends it.
export function refuseSecret(sent: unknown, message = 'The change contains a secret and was not stored') {
  const marker = process.env.BAAG_BLOCKED_OUTPUT
  ensure(
    // Written as it looks inside of the text that is searched.
    !(marker && JSON.stringify(sent).includes(JSON.stringify(marker).slice(1, -1))),
    message,
    422,
  )
}
export const connectionId = (user: string, scope: string, label: string) =>
  hash([user, scope, label].join('\n')).slice(0, 16)
// Beyond the latest ones it has only `at`, which is null if an earlier version kept nothing.
// Without `at` it is one of the latest, from such a version.
type Written = { at?: number | null } & Partial<ReturnType<typeof written>>
export class Store {
  db: DatabaseSync
  file: string
  memoryKey?: Buffer
  projectBytes = maxProjectBytes
  // Projects as they are stored now, the latest used last.
  private known = new Map<string, { version: string; size: number; p: Project }>()
  private saves = 0
  // A database of an earlier version changes for good, so nothing here does that unasked.
  constructor(file: string, upgrade = process.env.BAAG_END_EXECUTION === '1') {
    this.file = file
    if (file === ':memory:') this.memoryKey = randomBytes(32)
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    if (file !== ':memory:') {
      const entry = lstatSync(file, { throwIfNoEntry: false })
      ensure(!entry || (entry.isFile() && entry.nlink === 1), 'Invalid studio database path')
    }
    this.db = new DatabaseSync(file)
    try {
      const { version, tables, unnamed, known } = identify(this.db)
      // A new file is taken too, but no database of something else.
      ensure(known || (unnamed && !tables.size), 'Not a BAAG studio database')
      ensure(readableSchema(version), 'Unsupported studio schema. Use a matching release.')
      ensure(
        !known || version === schemaVersion || upgrade,
        `This version changes the database from schema ${version} to ${schemaVersion}, and no earlier version can open it then. Nothing was changed. Make a backup and start with BAAG_END_EXECUTION=1.`,
        409,
      )
      this.db.exec(`
 PRAGMA journal_mode=WAL;
 PRAGMA foreign_keys=ON;
 PRAGMA busy_timeout=${busyTimeout};
 BEGIN IMMEDIATE;
 CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE COLLATE NOCASE,password TEXT NOT NULL,credential TEXT);
 CREATE TABLE IF NOT EXISTS platform(singleton INTEGER PRIMARY KEY CHECK(singleton=1),owner TEXT NOT NULL REFERENCES users,revision INTEGER NOT NULL DEFAULT 0,body TEXT);
 INSERT OR IGNORE INTO platform(singleton,owner) SELECT 1,id FROM users ORDER BY rowid LIMIT 1;
 CREATE TABLE IF NOT EXISTS platform_events(revision INTEGER PRIMARY KEY,time INTEGER,action TEXT,subject TEXT);
 CREATE TABLE IF NOT EXISTS sessions(sid TEXT PRIMARY KEY,user TEXT REFERENCES users,expires INTEGER);
 CREATE TABLE IF NOT EXISTS devices(token TEXT PRIMARY KEY,user TEXT NOT NULL REFERENCES users,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT,body TEXT);
 CREATE TABLE IF NOT EXISTS members(project TEXT REFERENCES projects,user TEXT REFERENCES users,role TEXT,PRIMARY KEY(project,user));
 CREATE TABLE IF NOT EXISTS invites(token TEXT PRIMARY KEY,project TEXT REFERENCES projects,name TEXT,role TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS keys(token TEXT PRIMARY KEY,project TEXT REFERENCES projects,user TEXT REFERENCES users,scope TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS receipts(project TEXT,user TEXT,intent TEXT,request TEXT,result TEXT,PRIMARY KEY(project,user,intent));
 CREATE TABLE IF NOT EXISTS challenges(id TEXT PRIMARY KEY,sid TEXT,data TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS runner_keys(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES projects,body TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS runner_scope ON runner_keys(project);
 CREATE TABLE IF NOT EXISTS delivery_runs(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES projects,release INTEGER NOT NULL,body TEXT NOT NULL,UNIQUE(project,release));
 CREATE TABLE IF NOT EXISTS delivery_results(lease TEXT PRIMARY KEY,runner TEXT NOT NULL,run TEXT NOT NULL REFERENCES delivery_runs,job TEXT NOT NULL,request TEXT NOT NULL,receipt TEXT NOT NULL,output TEXT);
 CREATE INDEX IF NOT EXISTS delivery_outputs ON delivery_results(run,job);
 CREATE TABLE IF NOT EXISTS lifecycle(project TEXT PRIMARY KEY REFERENCES projects, state TEXT NOT NULL, revision INTEGER NOT NULL, deadline INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS tombstones(project TEXT PRIMARY KEY, purged INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS imports(user TEXT NOT NULL REFERENCES users,digest TEXT NOT NULL,project TEXT NOT NULL REFERENCES projects,PRIMARY KEY(user,digest));
 CREATE TABLE IF NOT EXISTS version_sources(project TEXT PRIMARY KEY REFERENCES projects,body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS delivery_log(project TEXT NOT NULL REFERENCES projects,time INTEGER NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,subject TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS delivery_log_kind ON delivery_log(project,action,time);
 CREATE TABLE IF NOT EXISTS evaluations(id TEXT PRIMARY KEY,project TEXT,author TEXT,branch TEXT,revision INTEGER,source TEXT,target TEXT,provider TEXT,status TEXT,result TEXT,time INTEGER);
 `)
      if (
        !this.all<{ name: string }>('PRAGMA table_info(evaluations)').some((c) => c.name === 'assignment')
      )
        this.db.exec('ALTER TABLE evaluations ADD COLUMN assignment TEXT')
      const columns = this.all<{ name: string }>('PRAGMA table_info(keys)')
      if (!columns.some((c) => c.name === 'label'))
        this.db.exec("ALTER TABLE keys ADD COLUMN label TEXT NOT NULL DEFAULT 'MCP'")
      if (!columns.some((c) => c.name === 'lastUsed'))
        this.db.exec('ALTER TABLE keys ADD COLUMN lastUsed INTEGER')
      if (unnamed) this.db.exec('PRAGMA application_id=' + studioId)
      if (known && version < executesNothing) endExecution(this.db, Date.now())
      if (version !== schemaVersion) this.db.exec('PRAGMA user_version=' + schemaVersion)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.close()
      throw error
    }
  }
  get<T>(sql: string, ...args: (string | number)[]) {
    return this.db.prepare(sql).get(...args) as T | undefined
  }
  all<T>(sql: string, ...args: (string | number)[]) {
    return this.db.prepare(sql).all(...args) as T[]
  }
  run(sql: string, ...args: (string | number | null)[]) {
    return this.db.prepare(sql).run(...args)
  }
  tx<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }
  user(id: string) {
    const u = this.get<User>('SELECT * FROM users WHERE id=?', id)
    ensure(u, 'Sign-in required', 401)
    return u
  }
  createSession(user: string) {
    const key = secret()
    this.run('DELETE FROM sessions WHERE expires<=?', Date.now())
    this.run('INSERT INTO sessions VALUES(?,?,?)', hash(key), user, Date.now() + 7 * 86400000)
    return key
  }
  // Remember a browser where this person has signed in. It grants no access.
  createDevice(user: string) {
    const key = secret()
    this.run('DELETE FROM devices WHERE expires<=?', Date.now())
    this.run('INSERT INTO devices VALUES(?,?,?)', hash(key), user, Date.now() + deviceDays * 86400000)
    return key
  }
  device(key: string, name: string) {
    return !!this.get(
      'SELECT token FROM devices JOIN users ON id=user WHERE token=? AND name=? AND expires>?',
      hash(key),
      name,
      Date.now(),
    )
  }
  session(key: string) {
    return this.get<Session>(
      'SELECT id,name,sid FROM sessions JOIN users ON user=id WHERE sid=? AND expires>?',
      hash(key),
      Date.now(),
    )
  }
  lifecycle(project: string) {
    return (
      this.get<{ state: 'active' | 'archived' | 'closing'; revision: number; deadline: number }>(
        'SELECT state,revision,deadline FROM lifecycle WHERE project=?',
        project,
      ) ?? { state: 'active' as const, revision: 0, deadline: 0 }
    )
  }
  active(pid: string) {
    ensure(this.lifecycle(pid).state === 'active', 'Project closed', 409)
  }
  // The person behind a key can do no more than their role allows today.
  client(token: string) {
    ensure(token.startsWith('Bearer '), 'An MCP token is required', 401)
    const key = this.get<{ project: string; user: string; scope: string; label: string }>(
      'SELECT * FROM keys WHERE token=? AND expires>?',
      hash(token.slice(7)),
      Date.now(),
    )
    ensure(key, 'This connection expired or was revoked', 401)
    const { project, user, scope, label } = key
    const a = this.agent(project, user, 'mcp', scope === 'write')
    // A new key with the same kind and name goes on with the same connection.
    const connection = connectionId(user, scope, label)
    if (scope !== 'work') return { project, a: { ...a, connection, label } }
    ensure(this.agent(project, user, 'mcp').role !== 'viewer', 'Insufficient permissions', 403)
    return { project, a: { ...a, connection, label, works: true as const } }
  }
  used(token: string) {
    this.run('UPDATE keys SET lastUsed=? WHERE token=?', Date.now(), hash(token.slice(7)))
  }
  // For what nobody waits for. A full disk or another process that writes must neither
  // change an answer, nor hold the studio up, nor end it.
  aside(what: string, act: () => void) {
    try {
      this.db.exec('PRAGMA busy_timeout=0')
      act()
    } catch (e) {
      console.error(what + ' failed: ' + (e as Error).message)
    } finally {
      this.db.exec('PRAGMA busy_timeout=' + busyTimeout)
    }
  }
  // What was refused is kept outside of the project, so that a full one can say it too,
  // and without what was sent. The same refusal is written once an hour, and a hundred
  // of one kind and actor a day, so nobody can fill the log.
  refused(pid: string, actor: string, action: Refusal['action'], reason: string) {
    this.aside('Writing a refusal to the log', () => {
      const now = Date.now()
      const recent = this.all<Refusal>(
        'SELECT time,subject FROM delivery_log WHERE project=? AND actor=? AND action=? AND time>? AND time<=?',
        pid,
        actor,
        action,
        now - 24 * 3600000,
        now,
      )
      if (recent.length < 100 && !recent.some((r) => r.subject === reason && r.time > now - 3600000))
        this.run('INSERT INTO delivery_log VALUES(?,?,?,?,?)', pid, now, actor, action, reason)
    })
  }
  forgetRefusals(now: number) {
    this.aside('Removing old refusals from the log', () =>
      this.run(
        "DELETE FROM delivery_log WHERE action IN ('refused','confirmationFailed') AND time<=?",
        now - refusalsKept,
      ),
    )
  }
  // The latest of each kind, so that one does not push the other out.
  refusals(pid: string) {
    return (['refused', 'confirmationFailed'] as const).flatMap((action) =>
      this.all<Refusal>(
        'SELECT time,actor,action,subject FROM delivery_log WHERE project=? AND action=? ORDER BY time DESC LIMIT 100',
        pid,
        action,
      ),
    )
  }
  // In the transaction of the change itself, so that neither is there without the other.
  access(pid: string, actor: string, action: AccessChange['action'], subject: object) {
    this.run(
      'INSERT INTO delivery_log VALUES(?,?,?,?,?)',
      pid,
      Date.now(),
      actor,
      action,
      JSON.stringify(subject),
    )
  }
  accessChanges(pid: string) {
    return this.all<AccessChange>(
      `SELECT time,actor,action,subject FROM delivery_log WHERE project=? AND action IN
       ('invited','joined','role','removed','connected','revoked','grantOwner','versionSource')
       ORDER BY time DESC,rowid DESC LIMIT 500`,
      pid,
    )
  }
  private audited<T>(pid: string, a: Agent, act: () => T): T {
    try {
      return act()
    } catch (e) {
      if (e instanceof Problem && [403, 422].includes(e.status))
        this.refused(pid, a.label ? a.name + ' · ' + a.label : a.name, 'refused', e.logged ?? e.message)
      throw e
    }
  }
  report(pid: string, a: Agent, intent: string, cmd: WorkReport) {
    return this.audited(pid, a, () => this.accept(pid, a, intent, cmd))
  }
  private accept(pid: string, a: Agent, intent: string, cmd: WorkReport) {
    this.active(pid)
    ensure(a.works, 'This needs a connection for work', 403)
    refuseSecret(cmd, 'The report contains a secret and was not stored')
    // The project has the report itself. A digest is enough to know it again.
    const request = { type: 'report', by: a.connection!, digest: hash(stableJson(cmd)) }
    return this.tx(() => {
      const repeated = !!this.get(
        'SELECT 1 FROM receipts WHERE project=? AND user=? AND intent=?',
        pid,
        a.user,
        intent,
      )
      // Before a repeated report is answered, and otherwise now and then to save space.
      const { last } = this.get<{ last: number | null }>('SELECT max(rowid) AS last FROM receipts')!
      if (repeated || (last && last % 200 === 0)) this.shorten(pid)
      const result: Written = this.once(pid, a, intent, request, () => {
        const p = this.read(pid)
        accept(p, a, cmd)
        // The owner can approve a release in a full project, so its executor has to be able to
        // say who works, that it is blocked and, within a reserve, what the tasks are.
        const small = cmd.op === 'step' || cmd.op === 'block'
        this.save(p, small ? Infinity : this.projectBytes + reservedBytes)
        return { at: Date.now(), ...written(p, cmd) }
      })
      return { ...result, ...(repeated ? { repeated: true as const } : {}) }
    })
  }
  // What the executor says about a version that the owner has sent for a review.
  reviewed(pid: string, a: Agent, intent: string, cmd: ReviewReport) {
    return this.audited(pid, a, () => {
      this.active(pid)
      ensure(a.works, 'This needs a connection for work', 403)
      refuseSecret(cmd, 'The report contains a secret and was not stored')
      const request = { type: 'report', by: a.connection!, digest: hash(stableJson(cmd)) }
      return this.tx(() =>
        this.once(pid, a, intent, request, () => {
          const p = this.read(pid)
          const now = Date.now()
          acceptReview(p, a, cmd, now)
          // The reserve belongs to the release. The owner still has to learn that there is no report.
          this.save(p, cmd.op === 'report' ? this.projectBytes : Infinity)
          return { at: now }
        }),
      )
    })
  }
  // Beyond the latest 2000 reports of a connection only that a report was there is known.
  private shorten(pid: string) {
    const old = `rowid IN (SELECT rowid FROM (SELECT rowid,
      row_number() OVER (PARTITION BY user,json_extract(request,'$.by') ORDER BY rowid DESC) AS n
      FROM receipts WHERE project=? AND json_extract(request,'$.type')='report') WHERE n>2000)`
    this.run(
      `UPDATE receipts SET result=json_object('at',json_extract(result,'$.at'))
      WHERE result<>json_object('at',json_extract(result,'$.at')) AND ${old}`,
      pid,
    )
  }
  agent(project: string, user: string, channel: Agent['channel'] = 'web', write = true): Agent {
    const m = this.get<{ name: string; role: Role }>(
      'SELECT name,role FROM members JOIN users ON id=user WHERE project=? AND user=?',
      project,
      user,
    )
    ensure(m, 'Project access denied', 403)
    if (channel !== 'web' || m.role !== 'owner') this.active(project)
    return { user, channel, name: m.name, role: write ? m.role : 'viewer' }
  }
  read(project: string): Project {
    const row = this.get<{ body: string }>('SELECT body FROM projects WHERE id=?', project)
    ensure(row, 'Project not found', 404)
    return unpack(JSON.parse(row.body))
  }
  // The same project for everybody who only reads it, so that questions which come
  // often do not take it apart each time. Nobody may change what this returns.
  view(project: string): Readonly<Project> {
    const version =
      this.saves + '/' + this.get<{ data_version: number }>('PRAGMA data_version')!.data_version
    const known = this.known.get(project)
    this.known.delete(project)
    if (known?.version === version) {
      this.known.set(project, known)
      return known.p
    }
    const size = this.get<{ size: number }>(
      'SELECT length(body) AS size FROM projects WHERE id=?',
      project,
    )
    const p = this.read(project)
    // A few usual projects fit. The largest ones would take too much memory.
    if (!this.db.isTransaction && size!.size <= viewed)
      this.known.set(project, { version, size: size!.size, p })
    let room = viewed
    for (const [id, { size }] of [...this.known].reverse()) if ((room -= size) < 0) this.known.delete(id)
    return p
  }
  // A project that is too large is refused here, before anything is stored.
  private body(p: Project, max = this.projectBytes) {
    return serialize(pack(p), max, 'A project with its history can use up to 256 MiB')
  }
  // Only new content has a limit, see act() and report(). Decisions of the owner,
  // closing a connection and a recovery have to work in a full project too.
  save(p: Project, max = Infinity) {
    this.active(p.id)
    ensure(!this.get('SELECT project FROM tombstones WHERE project=?', p.id), 'Project deleted', 410)
    const body = this.body(p, max)
    this.saves++
    this.run(
      'INSERT INTO projects VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body',
      p.id,
      p.name,
      body,
    )
  }
  challenge(sid: string, data: unknown) {
    const code = uid(),
      expires = Date.now() + 300000
    this.run('DELETE FROM challenges WHERE expires<=?', Date.now())
    this.run('INSERT INTO challenges VALUES(?,?,?,?)', code, sid, JSON.stringify(data), expires)
    return { code, expires }
  }
  proof(sid: string, code: string) {
    const row = this.get<{ data: string; expires: number }>(
      'SELECT * FROM challenges WHERE sid=? AND id=?',
      sid,
      code,
    )
    ensure(row && row.expires > Date.now(), 'Confirmation expired. Review the conditions again.', 409)
    return JSON.parse(row.data)
  }
  once<T>(pid: string, a: Agent, intent: string, request: unknown, fn: () => T) {
    const prev = this.get<{ request: string; result: string }>(
      'SELECT request,result FROM receipts WHERE project=? AND user=? AND intent=?',
      pid,
      a.user,
      intent,
    )
    if (prev) {
      const { cmd, ...before } = JSON.parse(prev.request)
      ensure(
        // Earlier versions kept the whole change.
        equal(cmd ? { ...before, ...changeRequest(cmd) } : before, request),
        'Request ID already used for different content',
        409,
      )
      return JSON.parse(prev.result) as T
    }
    const result = fn()
    this.run(
      'INSERT INTO receipts VALUES(?,?,?,?,?)',
      pid,
      a.user,
      intent,
      JSON.stringify(request),
      JSON.stringify(result),
    )
    return result
  }
  // Applies a change to a copy that is never saved. It fails where a save would.
  rehearse(pid: string, a: Agent, cmd: Extract<Action, { op: 'save' | 'patch' }>) {
    this.active(pid)
    ensure(a.role !== 'viewer', 'Read only', 403)
    refuseSecret(cmd)
    const p = this.read(pid)
    const b = find(p.branches, apply(p, cmd, a))
    this.body(p)
    return { before: b.versions[cmd.branch.rev - 1], after: head(b) }
  }
  bytes(pid: string) {
    return this.get<{ size: number }>(
      'SELECT length(CAST(body AS BLOB)) AS size FROM projects WHERE id=?',
      pid,
    )!.size
  }
  act(pid: string, a: Agent, intent: string, cmd: Action) {
    return this.audited(pid, a, () => this.decide(pid, a, intent, cmd))
  }
  private decide(pid: string, a: Agent, intent: string, cmd: Action) {
    this.active(pid)
    ensure(a.role !== 'viewer', 'Read only', 403)
    if (
      ['answer', 'return', 'discuss', 'request', 'language', 'strict', 'signoff', 'read'].includes(cmd.op)
    ) {
      ensure(a.channel === 'web', 'Agents cannot make personal decisions', 403)
      ensure(a.role === 'owner', 'Owner only', 403)
    }
    refuseSecret(cmd)
    if (!a.connection) {
      // Decisions of the owner have to work in a full project too.
      const decides =
        a.channel === 'web' &&
        a.role === 'owner' &&
        ['return', 'strict', 'signoff', 'read', 'archive'].includes(cmd.op)
      return this.change(pid, a, intent, cmd, decides ? Infinity : this.projectBytes)
    }
    // A repeated request adds nothing and gets the answer that it got before.
    const known = this.get(
      'SELECT 1 FROM receipts WHERE project=? AND user=? AND intent=?',
      pid,
      a.user,
      intent,
    )
    if (known) return this.change(pid, a, intent, cmd, this.projectBytes)
    // Any other request counts before anything is done, also if it is refused then.
    const sent = Buffer.byteLength(JSON.stringify(cmd))
    const hour = this.hour(pid + a.connection)
    ensure(
      hour.bytes + sent <= maxHourlyBytes,
      'This connection has sent as much as BAAG takes in an hour. Try again later.',
      429,
    )
    hour.bytes += sent
    const before = this.bytes(pid)
    const result = this.change(pid, a, intent, cmd, this.projectBytes)
    // In a large specification a new version takes more than the change itself.
    hour.bytes += Math.max(0, this.bytes(pid) - before - sent)
    return result
  }
  // What each connection for preparing has added, counted from its first request.
  private added = new Map<string, { start: number; bytes: number }>()
  private hour(connection: string) {
    const now = Date.now()
    for (const [key, v] of this.added) if (now - v.start >= 3600000) this.added.delete(key)
    const known = this.added.get(connection) ?? { start: now, bytes: 0 }
    this.added.set(connection, known)
    return known
  }
  private change(pid: string, a: Agent, intent: string, cmd: Action, max: number) {
    return this.tx(() =>
      this.once(pid, a, intent, changeRequest(cmd), () => {
        const p = this.read(pid)
        if (cmd.op === 'consolidate') {
          // Imported snapshots and a matching display name are not authorship.
          for (const { id } of [cmd.branch, ...cmd.sources]) {
            ensure(
              this.get(
                `SELECT 1 FROM receipts WHERE project=? AND user=?
              AND coalesce(json_extract(request,'$.op'),json_extract(request,'$.cmd.op'))='branch' AND json_extract(result,'$.id')=?`,
                pid,
                a.user,
                id,
              ),
              'Only the original author can consolidate these drafts',
              403,
            )
          }
        }
        const id = apply(p, cmd, a)
        if (cmd.op === 'build') {
          // Freeze the latest relevant pair comparisons with the candidate, including for MCP builds.
          const c = p.candidates.at(-1)!
          carryInto(p, c, routing(this).tasks.decision)
          const relevant = c.refs.flatMap((r) =>
            this.all<Omit<Advice, 'model' | 'rubric' | 'label'> & { result: string }>(
              "SELECT branch,revision,source,target,author,time,result FROM evaluations WHERE project=? AND branch=? AND revision=? AND status='ok' AND target<>'' ORDER BY time DESC LIMIT 20",
              pid,
              r.id,
              r.rev,
            ),
          )
          c.advice = relevant
            .sort((a, b) => b.time - a.time)
            .slice(0, 20)
            .flatMap(({ result, ...v }) => {
              const rev = p.branches.find((b) => b.id === v.branch)!.versions[v.revision - 1]
              if (
                ![v.source, v.target].every((k) =>
                  c.graph.some((n) => n.id === k && n.text === rev.graph.find((x) => x.id === k)?.text),
                )
              )
                return []
              const { model, rubric, label } = JSON.parse(result)
              return [{ ...v, model, rubric, label }]
            })
        }
        this.save(p, max)
        const c = p.candidates.find((c) => c.id === id)
        if (c) return { id, report: candidateReport(p, c) }
        // A repeated request names the revision that it made, not the latest one.
        const b = p.branches.find((b) => b.id === id)
        return b ? { id, rev: b.versions.length } : { id }
      }),
    )
  }
}
// The connections of a kind with a key that works, by default those for work, which
// would learn about the next release.
export const workConnections = (store: Store, pid: string, now: number, scope = 'work') =>
  store
    .all<{ user: string; name: string; scope: string; label: string; lastUsed: number | null }>(
      'SELECT user,name,scope,label,max(lastUsed) AS lastUsed FROM keys JOIN users ON id=user WHERE project=? AND scope=? AND expires>? GROUP BY user,scope,label ORDER BY name,label',
      pid,
      scope,
      now,
    )
    .map(({ user, name, scope, label, lastUsed }) => ({
      id: connectionId(user, scope, label),
      label,
      person: name,
      lastUsed,
    }))
