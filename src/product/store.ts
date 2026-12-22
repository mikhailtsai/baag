import { isDeepStrictEqual } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { lstatSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Engine } from './engine.ts'
import {
  target,
  actionInput,
  checksum,
  inspectApplication,
  projectState,
  stateSchema,
  sameShape,
  deployment,
  type ServiceTarget,
  type State,
  type Deployment,
  type Application,
} from './contract.ts'

export class Fault extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
function requireFact(ok: unknown, reason = 'conflict'): asserts ok {
  if (!ok) throw new Fault(409, reason)
}
export const requestBody = actionInput.extend({
  request: z.uuid(),
  release: z.uuid(),
  revision: z.number().int().nonnegative(),
})
type Snapshot = { meta: Deployment; app: Application }
type Slot = {
  active?: Snapshot
  candidate?: Snapshot
  ticket?: string
  expires?: number
  switched?: boolean
}
function snapshot(meta: Deployment) {
  requireFact(checksum(meta.artifact) === meta.digest, 'integrity')
  return { meta, app: inspectApplication(meta.artifact, meta.checks) }
}
export function version(s: Snapshot) {
  const { project, run, release, digest } = s.meta
  return { project, run, release, digest }
}
export const productDatabaseId = 0x42415031 // BAP1
export class Product {
  readonly db: DatabaseSync
  readonly target: ServiceTarget
  private slot: Slot = {}
  private engine = new Engine()
  private preparing = false
  constructor(file: string, projectId: string, origin: string) {
    const proposed = target.parse({ service: randomUUID(), projectId, origin })
    if (file !== ':memory:') {
      const entry = lstatSync(file, { throwIfNoEntry: false })
      requireFact(!entry || (entry.isFile() && entry.nlink === 1), 'wrongDatabase')
    }
    this.db = new DatabaseSync(file)
    const db = this.db
    try {
      const marker = db.prepare('PRAGMA application_id').get()?.application_id
      const fresh = marker === 0 && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()
      requireFact(fresh || marker === productDatabaseId, 'wrongDatabase')
      db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA busy_timeout=3000;`)
      if (fresh)
        this.tx(() => {
          db.exec(`PRAGMA application_id=${productDatabaseId};
    CREATE TABLE IF NOT EXISTS destination(id INTEGER PRIMARY KEY CHECK(id=1),instance TEXT NOT NULL,project TEXT NOT NULL,origin TEXT NOT NULL,current TEXT,previous TEXT);
    CREATE TABLE IF NOT EXISTS visitors(owner TEXT PRIMARY KEY,revision INTEGER NOT NULL,state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS actions(owner TEXT NOT NULL,request TEXT NOT NULL,content TEXT NOT NULL,revision INTEGER NOT NULL,result TEXT NOT NULL,PRIMARY KEY(owner,request));
    CREATE TABLE IF NOT EXISTS events(time INTEGER,run TEXT,release INTEGER,event TEXT);`)
          db.prepare('INSERT INTO destination VALUES(1,?,?,?,null,null)').run(
            proposed.service,
            projectId,
            origin,
          )
        })
      const row = db.prepare('SELECT instance,project,origin,current FROM destination').get()!
      requireFact(row.project === projectId && row.origin === origin, 'wrongInstallation')
      this.target = target.parse({ ...proposed, service: row.instance })
      if (row.current) {
        const current = deployment.parse(JSON.parse(String(row.current)))
        requireFact(current.project === projectId, 'wrongInstallation')
        this.slot.active = snapshot(current)
      }
    } catch (e) {
      db.close()
      throw e
    }
  }
  close() {
    this.engine.close()
    this.db.close()
  }
  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      this.db.exec('COMMIT')
      return out
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  private event(meta: Deployment, event: string) {
    this.db.prepare('INSERT INTO events VALUES(?,?,?,?)').run(Date.now(), meta.run, meta.release, event)
  }
  // Only a confirmed version is durable. Interrupted trials revert on expiry
  // or process restart. A trial cannot accept visitor writes.
  expire(now = Date.now()) {
    if (this.slot.expires && this.slot.expires <= now) this.abort(this.slot.ticket!)
  }
  active(probe?: string) {
    this.expire()
    if (probe && probe === this.slot.ticket) return this.slot.candidate
    return this.slot.switched ? this.slot.candidate : this.slot.active
  }
  async prepare(input: Deployment) {
    const meta = deployment.parse(input)
    requireFact(meta.project === this.target.projectId)
    this.expire()
    requireFact(!this.slot.ticket && !this.preparing, 'busy')
    const previous = this.slot.active?.meta
    if (previous?.run === meta.run) {
      requireFact(isDeepStrictEqual(previous, meta))
      return { current: true as const }
    }
    requireFact(meta.base === (previous?.run ?? null) && meta.release > (previous?.release ?? 0))
    requireFact(this.check(), 'database')
    const candidate = snapshot(meta)
    const app = candidate.app
    if (this.slot.active)
      requireFact(sameShape(this.slot.active.app.initial, app.initial), 'incompatible')
    this.preparing = true
    try {
      for (const [i, { action, input }] of app.cases.entries()) {
        const trial = await this.engine.run(app, app.initial, { action, input })
        requireFact(trial.result === meta.checks[i].expected, 'contract')
      }
      // Validate all additive defaults against the size budget before exposure.
      for (const { state } of this.db.prepare('SELECT state FROM visitors').iterate()) {
        const row = stateSchema.parse(JSON.parse(String(state)))
        requireFact(stateSchema.safeParse({ ...app.initial, ...row }).success, 'incompatible')
      }
      const ticket = randomUUID()
      this.event(meta, 'prepared')
      this.slot = { active: this.slot.active, candidate, ticket, expires: Date.now() + 30000 }
      return { current: false as const, ticket }
    } finally {
      this.preparing = false
    }
  }
  switch(ticket: string) {
    this.expire()
    requireFact(this.slot.ticket === ticket && !!this.slot.candidate)
    this.slot.switched = true
  }
  confirm(ticket: string) {
    this.expire()
    const { candidate } = this.slot
    requireFact(this.slot.ticket === ticket && this.slot.switched && candidate)
    this.tx(() => {
      const meta = candidate.meta
      const changed = this.db
        .prepare(
          `UPDATE destination SET previous=current,current=? WHERE id=1 AND json_extract(current,'$.run') IS ?`,
        )
        .run(JSON.stringify(meta), meta.base)
      requireFact(changed.changes === 1)
      this.event(meta, 'confirmed')
    })
    this.slot = { active: candidate }
  }
  abort(ticket: string) {
    if (ticket !== this.slot.ticket || !this.slot.candidate) return
    const { candidate, active } = this.slot
    this.slot = { active }
    this.event(candidate.meta, 'reverted')
  }
  check() {
    return this.db.prepare('PRAGMA quick_check(1)').get()?.quick_check === 'ok'
  }
  read(owner: string, probe?: string) {
    const live = this.active(probe)
    if (!live) throw new Fault(404, 'unavailable')
    const row = this.db.prepare('SELECT revision,state FROM visitors WHERE owner=?').get(owner)
    const saved: State = row ? stateSchema.parse(JSON.parse(String(row.state))) : {}
    return {
      release: live.meta.run,
      revision: Number(row?.revision ?? 0),
      state: projectState(live.app.initial, saved),
    }
  }
  async act(owner: string, data: unknown) {
    const body = requestBody.parse(data)
    const active = this.active()
    requireFact(active && body.release === active.meta.run, 'refresh')
    if (this.slot.ticket) throw new Fault(503, 'updating')
    const { action, input, revision, request } = body
    const content = checksum(JSON.stringify(body))
    const prior = () => {
      const row = this.db
        .prepare('SELECT content,result,revision FROM actions WHERE owner=? AND request=?')
        .get(owner, request)
      if (!row) return
      requireFact(row.content === content, 'requestReused')
      return { revision: Number(row.revision), result: String(row.result) }
    }
    const recorded = prior()
    if (recorded) return recorded
    const before = this.read(owner)
    requireFact(before.revision === revision, 'refresh')
    const result = await this.engine.run(active.app, before.state, { action, input })
    return this.tx(() => {
      requireFact(!this.slot.ticket && this.slot.active === active, 'refresh')
      const saved = prior()
      if (saved) return saved
      const current = this.read(owner)
      requireFact(current.revision === revision, 'refresh')
      const next = revision + 1
      this.db
        .prepare('INSERT OR REPLACE INTO visitors VALUES(?,?,?)')
        .run(owner, next, JSON.stringify(result.state))
      this.db
        .prepare('INSERT INTO actions VALUES(?,?,?,?,?)')
        .run(owner, request, content, next, result.result)
      // Retain a bounded receipt window. An older revision can never write again.
      this.db.prepare('DELETE FROM actions WHERE owner=? AND revision<=?').run(owner, next - 32)
      return { revision: next, result: result.result }
    })
  }
}
