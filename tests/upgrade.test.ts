import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { readRelease, released as exported } from '../src/artifact.ts'
import { siteStatus } from '../src/delivery/installation.ts'
import { recordAction, records } from '../src/delivery/records.ts'
import { describeRow } from '../src/conditions.ts'
import { gaps } from '../src/gaps.ts'
import { validate, type Item } from '../src/graph.ts'
import { recover, snapshot } from '../src/recovery.ts'
import { example } from '../src/runner/site.ts'
import { hash, Store } from '../src/store.ts'
import { historyBundle, importHistory, verifyHistory } from '../src/transfer.ts'
import {
  apply,
  blockers,
  head,
  initialize,
  issuesOf,
  publish,
  ready,
  ref,
  releaseGraph,
  stateOf,
  type Agent,
} from '../src/workflow.ts'
import { input } from './fixtures/page-0.2.0.ts'

// The studio compiles an installed page again and compares every byte. If a
// hash changes here, an upgrade takes working applications offline: restore the
// old page and add a variant. Never update a hash.
test('a page with plain tables stays exactly what 0.2.0 compiled', () => {
  for (const [lang, digest] of [
    ['en', '40fcc380fe78695635911a6ce29f36ddfe21341e48bf77c60baf9732ce1b30a2'],
    ['ru', '6359e9a23a3907cc766df26e3b1ac0282616c8cd070a96d279f7715c7d9d9e81'],
  ] as const)
    assert.equal(hash(example({ ...input, lang })), digest)
})

// The database was written by the released 0.2.0 code: one project, a confirmed
// local installation and an open booking 180 minutes ahead.
test('an application installed in 0.2.0 keeps working after the upgrade', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-upgrade-'))
  const file = join(dir, 'studio.sqlite')
  writeFileSync(file, gunzipSync(readFileSync('tests/fixtures/studio-0.2.0.db.gz')), { mode: 0o600 })
  const store = new Store(file)
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true })
  })
  const { id } = store.get<{ id: string }>('SELECT id FROM projects')!
  const p = store.read(id)
  const owner: Agent = { channel: 'web', role: 'owner', name: 'Owner', user: 'owner' }
  const { created } = store.get<{ created: number }>('SELECT created FROM reservations')!
  const now = created + 600000
  const site = () => store.tx(() => siteStatus(store, p, now))
  assert.equal(site().state, 'confirmed')
  assert.equal(site().reason, undefined)
  const act = (c: Parameters<typeof recordAction>[3]) =>
    store.tx(() => recordAction(store, p, owner, c, now))
  const [booking] = records(store, p, owner, now).items
  const { quote, terms } = act({ op: 'quote', booking: booking.id })
  assert.equal(terms?.credit, 1)
  assert.equal(act({ op: 'confirm', booking: booking.id, quote: quote! }).final?.credit, 1)
  assert.equal(records(store, p, owner, now).balance, 1)

  // Compatibility never hides a package that really changed.
  store.run("UPDATE installed_packages SET body=body||' '")
  assert.equal(site().state, 'unknown')
  assert.equal(site().reason, 'drift')
  assert.throws(() => records(store, p, owner, now))
})

// 0.3.0 kept one record per project for a local copy and for a version on an
// application server. Only the second kind goes away.
test('an upgrade keeps the local copy whatever was installed before or after it', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-installed-'))
  const file = join(dir, 'studio.sqlite')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const old = new Store(file)
  const local = { run: 'l', release: 2, plan: 'p', digest: 'd', interactive: true }
  const service = { run: 's', release: 1, plan: 'q', digest: 'e', interactive: false, service: true }
  const site = { id: 'op', revision: 7, op: 'install', state: 'confirmed', seen: 5, until: 9 }
  const lease = { id: 'lease', runner: 'b', started: 3 }
  const bodies = {
    plain: { ...site, current: local, previous: { ...local, release: 1 } },
    after: { ...site, current: local, previous: service },
    before: { ...site, current: service, previous: local },
    trial: {
      ...site,
      state: 'checking',
      check: { id: 'verify', lease },
      current: service,
      previous: local,
    },
    only: { ...site, current: service },
    both: { ...site, current: service, previous: service },
  }
  for (const [id, body] of Object.entries(bodies)) {
    old.run('INSERT INTO projects VALUES(?,?,?)', id, id, '{}')
    old.run('INSERT INTO installations VALUES(?,?)', id, JSON.stringify(body))
  }
  const far = Date.now() + 1e9
  old.run("INSERT INTO runner_slots VALUES('m','trial','b','lease',?,1)", far)
  old.run("INSERT INTO start_ledger VALUES('trial','op',1,?,1,1)", far)
  old.db.exec('PRAGMA user_version=2')
  old.db.close()

  for (let i = 0; i < 2; i++) {
    const db = new Store(file)
    const read = (id: string) =>
      JSON.parse(db.get<{ body: string }>('SELECT body FROM installations WHERE project=?', id)!.body)
    assert.deepEqual(read('plain'), bodies.plain)
    const { previous: _, ...kept } = bodies.after
    assert.deepEqual(read('after'), kept)
    // A copy that was not open never opens by itself.
    const returned = { id: 'op', revision: 8, op: 'install', until: 9, state: 'unknown', current: local }
    assert.deepEqual(read('before'), returned)
    assert.deepEqual(read('trial'), returned)
    const { current: __, ...empty } = { ...returned, state: 'empty' }
    assert.deepEqual(read('only'), empty)
    assert.deepEqual(read('both'), empty)
    const slot = db.get<{ expires: number }>('SELECT expires FROM runner_slots')!
    assert.ok(slot.expires < far)
    assert.equal(db.get<{ held: number }>('SELECT held FROM start_ledger')!.held, 0)
    assert.equal(db.all('SELECT * FROM installation_events').length, 4)
    db.db.close()
  }
})

// Schema 2 could publish: to its own website, to GitLab and to an application
// server. The upgrade must end those permissions and keep the history.
test('an upgrade switches publishing off, ends its access and keeps verification running', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-schema-'))
  const file = join(dir, 'studio.sqlite')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const old = new Store(file)
  const add = (id: string, settings: object, cycle: object, run: object) => {
    old.run('INSERT INTO projects VALUES(?,?,?)', id, id, '{}')
    old.run(
      'INSERT INTO delivery_policy VALUES(?,?)',
      id,
      JSON.stringify({ revision: 4, owner: 'o', settings, cycle }),
    )
    old.run(
      'INSERT INTO delivery_runs VALUES(?,?,1,?)',
      'run-' + id,
      id,
      JSON.stringify({ state: 'running', ...run }),
    )
  }
  const settings = { builders: ['b'], browsers: ['c'], instructions: 'Short labels' }
  add(
    'checks',
    { ...settings, destination: { kind: 'verification' } },
    { release: 1, stage: 'build' },
    {},
  )
  add(
    'site',
    { ...settings, destination: { kind: 'studio', origin: 'https://shop.example.com' } },
    { release: 1, stage: 'build', reason: 'browsers', job: { id: 'j' } },
    {},
  )
  add(
    'gitlab',
    { ...settings, destination: { kind: 'gitlab', runner: 'd' } },
    { release: 1, stage: 'live', observed: 5, webRevision: 2 },
    { state: 'verified' },
  )
  add('service', { ...settings, destination: { kind: 'service', runner: 'd' } }, {}, { service: {} })
  const runner = (id: string, body: object) =>
    old.run('INSERT INTO runner_keys VALUES(?,?,?)', id, 'gitlab', JSON.stringify(body))
  runner('d', { harness: 'devops', phase: 'ready' })
  runner('b', { harness: 'pi', phase: 'ready', app: true, serviceSeen: 9 })
  old.run("INSERT INTO runner_slots VALUES('m','gitlab','d','lease',1,1)")
  const agent = (key: string, client: string) =>
    old.run(
      'INSERT INTO agent_profiles VALUES(?,?,1,?,NULL)',
      'gitlab',
      key,
      JSON.stringify({ key, client }),
    )
  agent('publisher', 'devops')
  agent('developer', 'pi')
  old.db.exec('CREATE TABLE websites(project TEXT PRIMARY KEY, current TEXT); PRAGMA user_version=2')
  old.db.close()

  for (let i = 0; i < 2; i++) {
    const db = new Store(file)
    const body = (table: string, key: string, id: string) =>
      JSON.parse(db.get<{ body: string }>(`SELECT body FROM ${table} WHERE ${key}=?`, id)!.body)
    const policy = (id: string) => body('delivery_policy', 'project', id)
    const state = (id: string) => body('delivery_runs', 'id', 'run-' + id).state
    assert.deepEqual(policy('checks'), {
      revision: 4,
      owner: 'o',
      settings,
      cycle: { release: 1, stage: 'build' },
    })
    assert.equal(state('checks'), 'running')
    // An order that also allowed publishing is never read as a smaller order.
    assert.deepEqual(policy('site'), {
      revision: 5,
      owner: 'o',
      cycle: { release: 1, stage: 'stopped' },
    })
    assert.equal(state('site'), 'paused')
    assert.deepEqual(policy('gitlab').cycle, { release: 1, stage: 'verified' })
    assert.equal(state('gitlab'), 'verified')
    assert.equal(state('service'), 'cancelled')
    assert.equal(policy('service').settings, undefined)
    assert.equal(body('runner_keys', 'id', 'd').phase, 'revoked')
    assert.deepEqual(body('runner_keys', 'id', 'b'), { harness: 'pi', phase: 'ready' })
    assert.equal(db.all('SELECT * FROM runner_slots').length, 0)
    const agents = db.all<{ agent: string; revoked: number | null }>(
      'SELECT agent,revoked FROM agent_profiles ORDER BY agent',
    )
    assert.equal(agents[0].revoked, null)
    assert.ok(agents[1].revoked)
    assert.equal(db.all("SELECT * FROM delivery_log WHERE action='publishingRemoved'").length, 3)
    assert.equal(db.get("SELECT name FROM sqlite_schema WHERE name='websites'"), undefined)
    db.db.close()
  }
})

// The database was written by the released 0.4.0 code. Its tables have facts
// with IDs like constructor and toString, and rows that leave them out. One
// project is released, the other has a candidate that waits for the owner.
test('a table whose facts are named like parts of every object stays valid after the upgrade', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-names-'))
  const file = join(dir, 'studio.sqlite')
  writeFileSync(file, gunzipSync(readFileSync('tests/fixtures/names-0.4.0.db.gz')), { mode: 0o600 })
  const store = new Store(file)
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
  const store = new Store(file)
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
