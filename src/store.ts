import { endAtVerifiedResult } from './migrate.ts'
import { pack, unpack } from './snapshots.ts'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { lstatSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { ensure, uid, equal } from './graph.ts'
import { maxProjectBytes } from './limits.ts'
import {
  type Action,
  type Advice,
  type Role,
  type Project,
  type Agent,
  apply,
  find,
  head,
  snapshot,
} from './workflow.ts'
import { productStates, productTotals } from './product.ts'
import { accept, type WorkReport } from './progress.ts'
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
export const deviceDays = 180
export type User = { id: string; name: string; password: string; credential: string | null }
export function credential(u: User): WebAuthnCredential | undefined {
  if (!u.credential) return
  const key = JSON.parse(u.credential)
  return { ...key, publicKey: new Uint8Array(Buffer.from(key.publicKey, 'base64url')) }
}
export type Session = { id: string; sid: string; name: string }
export const studioId = 0x42414147 // BAAG
// An earlier dispatcher must never open a volume with agent-scoped permissions or
// with work that ends at a verified result.
export const schemaVersion = 3
export const readableSchema = (version: unknown) =>
  version === 1 || version === 2 || version === schemaVersion

// The operator can name one text that must never reach the studio.
function refuseSecret(sent: unknown) {
  const marker = process.env.BAAG_BLOCKED_OUTPUT
  ensure(
    !(marker && marker.length >= 8 && JSON.stringify(sent).includes(marker)),
    'The report contains a secret and was not stored',
    422,
  )
}
export const connectionId = (user: string, scope: string, label: string) =>
  hash([user, scope, label].join('\n')).slice(0, 16)
export class Store {
  db: DatabaseSync
  file: string
  memoryKey?: Buffer
  projectBytes = maxProjectBytes
  constructor(file: string) {
    this.file = file
    if (file === ':memory:') this.memoryKey = randomBytes(32)
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    if (file !== ':memory:') {
      const entry = lstatSync(file, { throwIfNoEntry: false })
      ensure(!entry || (entry.isFile() && entry.nlink === 1), 'Invalid studio database path')
    }
    this.db = new DatabaseSync(file)
    try {
      const id = this.db.prepare('PRAGMA application_id').get()?.application_id
      const version = this.db.prepare('PRAGMA user_version').get()?.user_version
      const tables = new Set(
        this.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type='table'").map(
          (row) => row.name,
        ),
      )
      // Recognize unversioned BAAG installations without adopting unrelated databases.
      const legacy = ['users', 'projects', 'members', 'keys', 'receipts'].every((name) =>
        tables.has(name),
      )
      ensure(
        (id === studioId && legacy) || (id === 0 && version === 0 && (legacy || !tables.size)),
        'Not a BAAG studio database',
      )
      ensure(
        version === 0 || readableSchema(version),
        'Unsupported studio schema. Use a matching release.',
      )
      this.db.exec(`
 PRAGMA journal_mode=WAL;
 PRAGMA foreign_keys=ON;
 PRAGMA busy_timeout=5000;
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
 CREATE TABLE IF NOT EXISTS runner_nonces(id TEXT PRIMARY KEY,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS runner_slots(machine TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES projects,runner TEXT NOT NULL,lease TEXT UNIQUE NOT NULL,expires INTEGER NOT NULL,started INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS resource_slots(project TEXT NOT NULL REFERENCES projects,name TEXT NOT NULL,lease TEXT NOT NULL REFERENCES runner_slots(lease) ON DELETE CASCADE,PRIMARY KEY(project,name));
 CREATE TABLE IF NOT EXISTS delivery_runs(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES projects,release INTEGER NOT NULL,body TEXT NOT NULL,UNIQUE(project,release));
 CREATE TABLE IF NOT EXISTS delivery_results(lease TEXT PRIMARY KEY,runner TEXT NOT NULL,run TEXT NOT NULL REFERENCES delivery_runs,job TEXT NOT NULL,request TEXT NOT NULL,receipt TEXT NOT NULL,output TEXT);
 CREATE INDEX IF NOT EXISTS delivery_outputs ON delivery_results(run,job);
 CREATE TABLE IF NOT EXISTS allocations(project TEXT NOT NULL REFERENCES projects,sequence INTEGER NOT NULL,event TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(project,sequence),UNIQUE(project,event));
 CREATE TABLE IF NOT EXISTS start_ledger(project TEXT NOT NULL REFERENCES projects,operation TEXT PRIMARY KEY,time INTEGER NOT NULL,expires INTEGER NOT NULL,held INTEGER NOT NULL,used INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS starts_by_period ON start_ledger(project,time);
 CREATE TABLE IF NOT EXISTS reservations(id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects, user TEXT NOT NULL REFERENCES users, rule TEXT NOT NULL, starts INTEGER NOT NULL, result TEXT, created INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS bookings_by_user ON reservations(project,user,created);
 CREATE TABLE IF NOT EXISTS quotes(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES projects,user TEXT NOT NULL REFERENCES users,booking TEXT NOT NULL REFERENCES reservations,expires INTEGER NOT NULL,body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS lifecycle(project TEXT PRIMARY KEY REFERENCES projects, state TEXT NOT NULL, revision INTEGER NOT NULL, deadline INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS tombstones(project TEXT PRIMARY KEY, purged INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS imports(user TEXT NOT NULL REFERENCES users,digest TEXT NOT NULL,project TEXT NOT NULL REFERENCES projects,PRIMARY KEY(user,digest));
 CREATE TABLE IF NOT EXISTS installations(project TEXT PRIMARY KEY REFERENCES projects, body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS installed_packages(project TEXT NOT NULL REFERENCES projects,run TEXT NOT NULL REFERENCES delivery_runs,body TEXT NOT NULL,PRIMARY KEY(project,run));
 CREATE TABLE IF NOT EXISTS delivery_policy(project TEXT PRIMARY KEY REFERENCES projects, body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS backlogs(project TEXT NOT NULL REFERENCES projects,release INTEGER NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(project,release,revision));
 CREATE TABLE IF NOT EXISTS agent_profiles(project TEXT NOT NULL REFERENCES projects,agent TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,revoked INTEGER,PRIMARY KEY(project,agent,revision));
 CREATE TABLE IF NOT EXISTS runner_invitations(project TEXT NOT NULL REFERENCES projects,slug TEXT NOT NULL,digest TEXT UNIQUE NOT NULL,body TEXT NOT NULL,expires INTEGER NOT NULL,runner TEXT,PRIMARY KEY(project,slug));
 CREATE TABLE IF NOT EXISTS version_sources(project TEXT PRIMARY KEY REFERENCES projects,body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS installation_events(project TEXT NOT NULL REFERENCES projects,time INTEGER NOT NULL,operation TEXT NOT NULL,state TEXT NOT NULL,body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS delivery_log(project TEXT NOT NULL REFERENCES projects,time INTEGER NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,subject TEXT NOT NULL);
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
      if (id === 0) this.db.exec('PRAGMA application_id=' + studioId)
      if (legacy && Number(version) < 3) endAtVerifiedResult(this.db, Date.now())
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
  report(pid: string, a: Agent, intent: string, cmd: WorkReport) {
    this.active(pid)
    ensure(a.works, 'This needs a connection for work', 403)
    refuseSecret(cmd)
    return this.tx(() =>
      this.once(pid, a, intent, { type: 'report', by: a.connection!, cmd }, () => {
        const p = this.read(pid)
        const result = accept(p, cmd, a)
        this.save(p)
        return result
      }),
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
  // A project that is too large is refused here, before anything is stored.
  private body(p: Project) {
    return serialize(pack(p), this.projectBytes, 'A project with its history can use up to 256 MiB')
  }
  save(p: Project) {
    this.active(p.id)
    ensure(!this.get('SELECT project FROM tombstones WHERE project=?', p.id), 'Project deleted', 410)
    const body = this.body(p)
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
      ensure(
        equal(JSON.parse(prev.request), request),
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
    this.active(pid)
    ensure(a.role !== 'viewer', 'Read only', 403)
    if (['answer', 'return', 'discuss', 'request', 'language', 'strict', 'signoff'].includes(cmd.op)) {
      ensure(a.channel === 'web', 'Agents cannot make personal decisions', 403)
      ensure(a.role === 'owner', 'Owner only', 403)
    }
    if (a.channel === 'mcp') refuseSecret(cmd)
    return this.tx(() =>
      this.once(pid, a, intent, { type: 'change', cmd }, () => {
        const p = this.read(pid)
        if (cmd.op === 'consolidate') {
          // Imported snapshots and a matching display name are not authorship.
          for (const { id } of [cmd.branch, ...cmd.sources]) {
            ensure(
              this.get(
                `SELECT 1 FROM receipts WHERE project=? AND user=?
              AND json_extract(request,'$.cmd.op')='branch' AND json_extract(result,'$.id')=?`,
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
        this.save(p)
        // Later statements must not change the answer to a repeated request.
        if (cmd.op === 'observe') {
          const graph = snapshot(p, cmd.at)
          return { id, product: productTotals(graph, productStates(p, graph)) }
        }
        // A repeated request names the revision that it made, not the latest one.
        const b = p.branches.find((b) => b.id === id)
        return b ? { id, rev: b.versions.length } : { id }
      }),
    )
  }
}
