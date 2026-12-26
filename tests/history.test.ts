import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { approved, readArtifact, releaseDocument } from '../scripts/artifact.ts'
import { acceptance } from '../src/acceptance.ts'
import { releaseState } from '../src/development.ts'
import { uid } from '../src/graph.ts'
import { Store } from '../src/store.ts'
import { historyBundle, importHistory, packHistory, verifyHistory } from '../src/transfer.ts'
import { apply, ref, releaseGraph } from '../src/workflow.ts'
import { publish } from './released.ts'

const latest = approved('spec/approved')!
// Build a local transfer fixture from public snapshots. No private history
// file or installation credentials are needed in CI.
const history = packHistory({
  format: 'baag-history-1',
  language: 'en',
  drafts: [],
  releases: [1, 2, 3, 4, 5].map((number) => ({
    number,
    name: 'Version ' + number,
    time: 1000 * number,
    graph: readArtifact('spec/approved/R' + number + '.json').graph,
    ...(number === 5
      ? {
          candidateNumber: 6,
          presentation: JSON.parse(readFileSync('spec/proposals/architecture.json', 'utf8')).presentation,
        }
      : {}),
  })),
})
const owner = { name: 'Owner', user: uid(), role: 'owner', channel: 'web' } as const
const database = () => {
  const db = new Store(':memory:')
  db.run('INSERT INTO users VALUES(?,?,?,NULL)', owner.user, owner.name, 'unused')
  return db
}

test('the published snapshot has its own language, all R5 examples and an exact review copy', () => {
  const archive = readArtifact('spec/approved/R5.json')
  assert.ok(latest.release >= 5)
  assert.equal(archive.language, 'en')
  assert.equal(acceptance(archive.graph).length, 126)
  assert.equal(releaseDocument(archive), readFileSync('spec/approved/R5.md', 'utf8'))
})

test('import preserves R5, creates no events and permits a single first local approval without a fake edit', (t) => {
  const db = database()
  t.after(() => db.db.close())
  const initial = packHistory({ ...history.contents, releases: history.contents.releases.slice(0, 5) })
  const { id } = importHistory(db, owner.user, { name: 'BAAG', history: initial })
  const p = db.read(id)
  assert.equal(p.importedThrough, 5)
  assert.ok(p.branches.every((b) => b.state === 'released'))
  assert.ok(p.releases.every((r) => r.imported))
  assert.deepEqual(historyBundle(p), initial)
  // Imported releases are history. They are no work for an executor.
  assert.equal(releaseState(p, 5), 'idle')
  const imported = releaseGraph(p)
  assert.deepEqual(imported, history.contents.releases[4].graph)
  const build = () =>
    apply(
      p,
      {
        op: 'build',
        name: 'Local baseline',
        base: p.releases.length,
        branches: [ref(p.branches.at(-1)!)],
      },
      owner,
    )
  apply(p, { op: 'branch', name: 'Adopt history', base: 5 }, owner)
  const recovery = structuredClone(p)
  delete recovery.releases.at(-1)!.imported
  assert.throws(() =>
    apply(
      recovery,
      { op: 'build', name: 'Empty recovery', base: 5, branches: [ref(recovery.branches.at(-1)!)] },
      owner,
    ),
  )
  build()
  const c = p.candidates.at(-1)!
  assert.equal(c.num, 7)
  assert.deepEqual(c.issues, [])
  assert.throws(() => publish(p, c, { ...owner, channel: 'mcp' }, uid(), Date.now()))
  assert.equal(p.releases.length, 5)
  publish(p, c, owner, uid(), Date.now())
  assert.equal(c.published, 6)
  assert.equal(p.importedThrough, 5)
  assert.deepEqual(releaseGraph(p), imported)
  // Only what was approved here goes to an executor.
  assert.deepEqual([releaseState(p, 5), p.development![6].implemented !== undefined], ['idle', true])
  apply(p, { op: 'branch', name: 'Another unchanged branch', base: 6 }, owner)
  assert.throws(build, /No changes/)
  const extended = historyBundle(p)
  assert.equal(extended.contents.releases[5].candidateNumber, 7)
  assert.deepEqual(extended.contents.releases.slice(0, 5), initial.contents.releases)
})

test('malformed and retargeted histories fail before writing a project, even with a new checksum', (t) => {
  const db = database()
  t.after(() => db.db.close())
  const clean = history
  for (const kind of ['sequence', 'candidate', 'presentation', 'unknown', 'checksum']) {
    const bad = structuredClone(clean.contents)
    const r = bad.releases[4]
    if (kind === 'sequence') r.number = 9
    if (kind === 'candidate') r.candidateNumber = 1
    if (kind === 'presentation') r.presentation!.topics[0].items = ['missing']
    const data = packHistory(bad)
    if (kind === 'unknown') Object.assign(data.contents, { credentials: 'excluded' })
    if (kind === 'checksum') data.digest = '0'.repeat(64)
    assert.throws(() => importHistory(db, owner.user, { name: 'Invalid', history: data }), kind)
    assert.equal(db.get('SELECT id FROM projects'), undefined)
  }
  const legacy = structuredClone(clean.contents)
  for (const r of legacy.releases) {
    delete r.presentation
    delete r.candidateNumber
  }
  const original = packHistory(legacy)
  verifyHistory(original)
  const { id } = importHistory(db, owner.user, { name: 'Older history', history: original })
  assert.deepEqual(historyBundle(db.read(id)), original)
})
