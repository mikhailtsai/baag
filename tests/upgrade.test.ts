import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { readRelease, released as exported } from '../src/artifact.ts'
import { describeRow } from '../src/conditions.ts'
import { earlierFile, earlierImage, earlierResult, earlierResults } from '../src/earlier.ts'
import { gaps } from '../src/gaps.ts'
import { uid, validate, type Item } from '../src/graph.ts'
import { checkInstallation } from '../src/installation.ts'
import { purge } from '../src/lifecycle.ts'
import { manage } from '../src/manage.ts'
import { developmentOf, editionOf, releaseState } from '../src/development.ts'
import { recover, snapshot } from '../src/recovery.ts'
import { schemaVersion, Store } from '../src/store.ts'
import { historyBundle, importHistory, verifyHistory } from '../src/transfer.ts'
import {
  apply,
  blockers,
  head,
  initialize,
  issuesOf,
  ready,
  publish,
  ref,
  releaseGraph,
  stateOf,
  type Agent,
} from '../src/workflow.ts'

function place(t: TestContext, data: Uint8Array) {
  const dir = mkdtempSync(join(tmpdir(), 'baag-upgrade-'))
  const file = join(dir, 'studio.sqlite')
  writeFileSync(file, data, { mode: 0o600 })
  // The saved studios name their owner only in the project.
  const db = new DatabaseSync(file)
  db.exec(`INSERT OR IGNORE INTO users SELECT DISTINCT user,'owner','',NULL FROM members;
 INSERT OR IGNORE INTO platform(singleton,owner) SELECT 1,id FROM users LIMIT 1;
 INSERT OR IGNORE INTO members SELECT id,(SELECT owner FROM platform),'owner' FROM projects
  WHERE id NOT IN (SELECT project FROM members WHERE role='owner')`)
  db.close()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return { dir, file }
}
type Row = { release: number; state: string }
const runs = (db: Pick<Store, 'all'>, pid: string) =>
  db.all<Row>(
    "SELECT release,json_extract(body,'$.state') AS state FROM delivery_runs WHERE project=? ORDER BY release",
    pid,
  )
const tables = (db: Store) =>
  new Set(
    db.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type='table'").map((r) => r.name),
  )
// What must hold after the upgrade of any studio that once executed work.
function stopped(db: Store) {
  assert.equal(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version, schemaVersion)
  const states = db.all<{ state: string }>(
    "SELECT json_extract(body,'$.state') AS state FROM delivery_runs",
  )
  assert.ok(states.every((r) => !['running', 'paused'].includes(r.state)))
  const phases = db.all<{ phase: string }>(
    "SELECT json_extract(body,'$.phase') AS phase FROM runner_keys",
  )
  assert.ok(phases.every((r) => r.phase === 'revoked'))
  assert.equal(db.all('SELECT * FROM agent_profiles WHERE revoked IS NULL').length, 0)
  assert.equal(db.all('SELECT * FROM installations').length, 0)
  const policy = "SELECT * FROM delivery_policy WHERE json_extract(body,'$.settings') IS NOT NULL"
  assert.equal(db.all(policy).length, 0)
  const left = tables(db)
  for (const gone of [
    'runner_slots',
    'resource_slots',
    'runner_invitations',
    'runner_nonces',
    'websites',
  ])
    assert.ok(!left.has(gone), gone)
}

// The released 0.3.0 code wrote these databases (commit 90d478a). Each one stops
// at another step: planning, building, checking, a paused or a verified release,
// with a local copy, without one, with and without named agents.
type Saved = { name: string; bytes: number; now: number; owner: Agent & { user: string }; pid: string }
const raw = brotliDecompressSync(readFileSync('tests/fixtures/studio-0.3.0.br'))
let offset = 4 + raw.readUInt32LE()
const saved = (JSON.parse(raw.toString('utf8', 4, offset)) as Saved[]).map((s) => {
  const file = raw.subarray(offset, offset + s.bytes)
  offset += s.bytes
  return { ...s, file }
})
for (const s of saved)
  test('the work of a studio of 0.3.0 ends and its results stay readable · ' + s.name, async (t) => {
    const { dir, file } = place(t, s.file)
    const before = checkInstallation(file)
    const old = join(dir, 'old.sqlite')
    await snapshot(file, old)

    let db = new Store(file, true)
    const open = before.stops!.work
    assert.equal(
      db.all("SELECT * FROM delivery_log WHERE action='workStopped'").length,
      open,
      'the check before the upgrade names the work that stops',
    )
    stopped(db)
    const first = db.all('SELECT * FROM delivery_log').length
    // Opening it again changes nothing.
    db.db.close()
    db = new Store(file, true)
    t.after(() => db.db.close())
    stopped(db)
    assert.equal(db.all('SELECT * FROM delivery_log').length, first)
    assert.equal(checkInstallation(file).stops, undefined)

    const p = db.read(s.pid)
    const verified = runs(db, s.pid)
      .filter((r) => r.state === 'verified')
      .map((r) => r.release)
    assert.deepEqual(earlierResults(db, s.pid), verified.toReversed())
    for (const release of verified) {
      const result = earlierResult(db, s.pid, release)
      assert.ok(result.examples.length && result.examples.every((c) => c.evidence))
      assert.ok(result.made && result.checker && result.time)
      assert.ok(earlierFile(db, s.pid, release).body.length)
      if (result.images) assert.ok(earlierImage(db, s.pid, release, true).length)
    }
    for (const { release, state } of runs(db, s.pid))
      if (state !== 'verified') assert.throws(() => earlierResult(db, s.pid, release), /No result/)
    // An earlier result never counts as implemented, and nothing goes into
    // development by itself.
    if (p.releases.length) {
      const { state, tasks } = developmentOf(p, s.now)!
      assert.deepEqual([state, tasks], ['idle', []])
    }

    // The specification goes on.
    const base = p.releases.length
    if (base) {
      apply(p, { op: 'branch', name: 'Next', base }, s.owner)
      const branch = ref(p.branches.at(-1)!)
      const fields = { title: 'After the upgrade' }
      apply(p, { op: 'patch', branch, item: 'refund', fields, note: 'Next' }, s.owner)
    }
    const branches = [ref(p.branches.at(-1)!)]
    apply(p, { op: 'build', name: 'Lesson', base, branches }, s.owner)
    publish(p, p.candidates.at(-1)!, s.owner, uid(), s.now)
    db.save(p)
    assert.equal(releaseState(p, editionOf(p, base + 1).release), 'development')

    // An older copy can still be recovered, and a project still be deleted.
    const report = await recover(old, file, join(dir, 'recovered.sqlite'))
    assert.equal((report as Record<string, number>).restored, 1)
    const close = (op: 'archiveProject' | 'closeProject') => {
      const revision = db.lifecycle(p.id).revision
      db.tx(() => manage(db, db.read(p.id), s.owner, { op, revision, name: p.name }, s.now))
    }
    close('archiveProject')
    close('closeProject')
    purge(db, db.lifecycle(p.id).deadline)
    for (const table of tables(db)) {
      const columns = db.all<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name)
      if (columns.includes('project') && table !== 'tombstones')
        assert.equal(db.all(`SELECT * FROM ${table} WHERE project=?`, p.id).length, 0, table)
    }
  })

test('a practice copy of 0.2.0 closes, and its bookings stay stored', (t) => {
  const { file } = place(t, gunzipSync(readFileSync('tests/fixtures/studio-0.2.0.db.gz')))
  assert.equal(checkInstallation(file).stops!.copies, 1)
  const db = new Store(file, true)
  t.after(() => db.db.close())
  stopped(db)
  assert.equal(db.all("SELECT * FROM delivery_log WHERE action='copyClosed'").length, 1)
  assert.equal(db.all('SELECT * FROM reservations').length, 1)
})

test('agents and invitations of machines alone are named before an upgrade', (t) => {
  const { file } = place(t, gunzipSync(readFileSync('tests/fixtures/studio-0.2.0.db.gz')))
  const db = new DatabaseSync(file)
  const project = db.prepare('SELECT id FROM projects').get()!.id
  db.exec(`DROP TABLE IF EXISTS agent_profiles; DROP TABLE IF EXISTS runner_invitations;
 CREATE TABLE agent_profiles(project TEXT,agent TEXT,revision INTEGER,body TEXT,revoked INTEGER);
 CREATE TABLE runner_invitations(project TEXT,slug TEXT,digest TEXT,body TEXT,expires INTEGER,runner TEXT);`)
  const agent = db.prepare('INSERT INTO agent_profiles VALUES(?,?,?,?,NULL)')
  agent.run(project, 'a', 1, '{}')
  agent.run(project, 'a', 2, '{}')
  const invite = db.prepare('INSERT INTO runner_invitations VALUES(?,?,?,?,?,?)')
  invite.run(project, 'open', '1', '{}', Date.now() + 60000, null)
  invite.run(project, 'used', '2', '{}', Date.now() + 60000, 'machine')
  invite.run(project, 'late', '3', '{}', Date.now() - 1, null)
  db.close()
  const { agents, invitations } = checkInstallation(file).stops!
  assert.deepEqual([agents, invitations], [1, 1])
})

test('automatic work and unused plans are named before an upgrade and stay readable after it', (t) => {
  const { file } = place(t, saved[0].file)
  const db = new DatabaseSync(file)
  const { pid } = saved[0]
  const set = db.prepare('INSERT OR REPLACE INTO delivery_policy VALUES(?,?)')
  const before = () => checkInstallation(file).stops
  const known = before()?.plans ?? 0
  const settings = { instructions: 'Only at night' }
  for (const [body, automatic] of [
    [{ revision: 1, owner: 'u' }, 0],
    [{ revision: 1, owner: 'u', preparation: 'manual' }, 0],
    [{ revision: 1, owner: 'u', preparation: 'automatic' }, 1],
    [{ revision: 1, owner: 'u', cycle: { release: 9, stage: 'plan' } }, 1],
    [{ revision: 1, owner: 'u', settings, cycle: { release: 9, stage: 'plan' } }, 1],
  ] as const) {
    set.run(pid, JSON.stringify(body))
    assert.equal(before()?.automatic ?? 0, automatic, JSON.stringify(body))
  }
  db.prepare('INSERT INTO backlogs VALUES(?,99,1,?)').run(pid, '{}')
  assert.equal(before()!.plans, known ? known : 1)
  db.close()
  const store = new Store(file, true)
  t.after(() => store.db.close())
  const log = store.all("SELECT * FROM delivery_log WHERE action='automationStopped'")
  assert.equal(log.length, 1)
  const { body } = store.get<{ body: string }>('SELECT body FROM delivery_policy WHERE project=?', pid)!
  assert.equal(JSON.parse(body).ended.settings.instructions, 'Only at night')
  assert.equal(checkInstallation(file).stops, undefined)
})

test('a new studio has no tables of the earlier execution', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  const found = tables(db)
  for (const table of ['installations', 'reservations', 'agent_profiles', 'runner_slots', 'backlogs'])
    assert.ok(!found.has(table), table)
})

// The database was written by the released 0.4.0 code. Its tables have facts
// with IDs like constructor and toString, and rows that leave them out. One
// project is released, the other has a candidate that waits for the owner.
test('a table whose facts are named like parts of every object stays valid after the upgrade', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-names-'))
  const file = join(dir, 'studio.sqlite')
  writeFileSync(file, gunzipSync(readFileSync('tests/fixtures/names-0.4.0.db.gz')), { mode: 0o600 })
  const store = new Store(file, true)
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true })
  })
  const projects = store.all<{ id: string }>('SELECT id FROM projects').map(({ id }) => store.read(id))
  const released = projects.find((p) => p.name === 'Released')!
  const open = projects.find((p) => p.name === 'Open')!

  const graph = releaseGraph(released)
  assert.deepEqual(validate(graph), [])
  assert.deepEqual(
    gaps(graph).filter((g) => g.id?.startsWith('rule') && g.check !== 'unused'),
    [],
  )
  const table = graph.find((n) => n.id === 'rule0')!.conditions!
  assert.equal(describeRow(table, table.rows[0]), 'Kind: any, Days: < 2 days, Hours: any')

  const copy = join(dir, 'copy.sqlite')
  assert.deepEqual(await snapshot(file, copy), { releases: 1 })
  const report = await recover(copy, file, join(dir, 'recovered.sqlite'))
  assert.equal((report as Record<string, number>).releases, 1)
  const history = historyBundle(released)
  verifyHistory(history)
  assert.ok(store.read(importHistory(store, 'owner', { name: 'Copy', history }).id))

  const owner: Agent = { user: 'owner', name: 'Owner', role: 'owner', channel: 'web' }
  ready(open, open.candidates[0])
  assert.equal(publish(open, open.candidates[0], owner, 'intent', Date.now()).num, 1)
})

// The database was written by the released 0.4.0 code. In both projects the goal
// has only a related link, which that version accepted: one is released, the
// other has a candidate that waits for the owner.
test('a release that a newer check would refuse stays whole, and new work follows the check', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-goal-'))
  const file = join(dir, 'studio.sqlite')
  writeFileSync(file, gunzipSync(readFileSync('tests/fixtures/goal-0.4.0.db.gz')), { mode: 0o600 })
  const store = new Store(file, true)
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true })
  })
  const owner: Agent = { user: 'owner', name: 'Owner', role: 'owner', channel: 'web' }
  const projects = store.all<{ id: string }>('SELECT id FROM projects').map(({ id }) => store.read(id))
  const released = projects.find((p) => p.name === 'Released')!
  const open = projects.find((p) => p.name === 'Open')!
  const message = 'Link the goal to a process or constraint'

  // Backup, recovery and history transfer accept the old release.
  const copy = join(dir, 'copy.sqlite')
  assert.deepEqual(await snapshot(file, copy), { releases: 1 })
  const output = join(dir, 'recovered.sqlite')
  const report = (await recover(copy, file, output)) as Record<string, number>
  assert.deepEqual([report.restored, report.releases], [2, 1])
  const imported = importHistory(store, 'owner', {
    name: 'Copy',
    history: historyBundle(released),
  })
  assert.ok(store.read(imported.id))

  // New work on top of it has to follow the check.
  const graph = releaseGraph(released, 1)
  assert.deepEqual(
    validate(graph).map((i) => i.message),
    [message],
  )
  const [old] = released.candidates
  assert.deepEqual(issuesOf(old, released), [])
  // The list of what is missing agrees with the report, also on its branch.
  const branch = released.branches.find((b) => b.state === 'released')
  assert.deepEqual([blockers(graph, old), blockers(graph, undefined, branch)], [[], []])
  // A file with this release can start a project, and its draft shows the remark.
  const shared = JSON.parse(JSON.stringify(exported(released, 1)))
  const next = initialize('From a file', readRelease(shared).graph, owner)
  assert.deepEqual(
    blockers(head(next.branches[0]).graph, undefined, next.branches[0]).map((i) => i.message),
    [message],
  )
  const goalText = shared.graph.find((n: Item) => n.kind === 'goal')
  goalText.text += ' [Gone](#item=gone)'
  assert.throws(() => readRelease(shared), /integrity/)
  goalText.text = goalText.text.replace(' [Gone](#item=gone)', '')
  readRelease(shared)
  // A link inside code holds no release, so its file can be read too.
  goalText.text += ' `[Gone](#item=gone)`'
  assert.equal(validate(shared.graph).length, 1)
  readRelease(shared)
  // Checks of texts and notes that came later do not refuse it.
  goalText.text += ' XXX'
  goalText.notes = [{ title: 'Note', text: '[Gone](#item=gone)', source: '' }]
  readRelease(shared)
  goalText.links[0].to = 'nowhere'
  assert.throws(() => readRelease(shared), /integrity/)

  // The open candidate shows the reason and is no longer ready.
  const [candidate] = open.candidates
  assert.deepEqual(candidate.issues, [])
  assert.deepEqual(
    issuesOf(candidate, open).map((i) => i.message),
    [message],
  )
  assert.equal(stateOf(candidate, open), 'Needs changes')
  assert.equal(blockers(candidate.graph, candidate).length, 1)
  // Returned or out of date, it keeps only its record.
  for (const closed of [{ rejection: 'No' }, { stale: true }])
    assert.deepEqual(blockers(candidate.graph, { ...candidate, ...closed }), [])
  assert.throws(() => ready(open, candidate), /not ready/)

  // One edit is enough to go on.
  const goal = candidate.graph!.find((n) => n.kind === 'goal')!
  apply(
    open,
    {
      op: 'save',
      branch: ref(open.branches[0]),
      note: 'Serve the goal',
      remove: [],
      items: [{ ...goal, links: goal.links.map((l) => ({ ...l, type: 'uses' as const })) }],
    },
    owner,
  )
  apply(open, { op: 'build', base: 0, name: 'Second', branches: [ref(open.branches[0])] }, owner)
  ready(open, open.candidates.at(-1)!)
})
