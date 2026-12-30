import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { projectHistory } from '../scripts/project.ts'
import { editionOf, next, releaseName, releaseState } from '../src/development.ts'
import { uid } from '../src/graph.ts'
import { manage } from '../src/manage.ts'
import { Store } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { importHistory } from '../src/transfer.ts'
import { readVersions, runningVersion, type VersionManifest } from '../src/version.ts'
import { apply, publish, ref, releaseGraph, type Agent } from '../src/workflow.ts'

const owner: Agent = { channel: 'web', role: 'owner', name: 'Owner', user: 'o' }
const text = (name: string) => studio().map((n, i) => (i ? n : { ...n, title: name }))

// A product with one approved file for each number, which is the edition of that release.
function product(t: TestContext, all: number[], version: object) {
  const root = mkdtempSync(join(tmpdir(), 'baag-project-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (file: string, data: unknown) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), JSON.stringify(data))
  }
  for (const [i, edition] of all.entries())
    write(`spec/approved/R${i + 1}.json`, {
      format: 'baag-release-1',
      name: 'baag',
      release: i + 1,
      ...(edition > 1 ? { edition } : {}),
      language: 'en',
      graph: text('Release ' + (i + 1)),
    })
  write('static/version.json', version)
  return { root, write }
}
const releasesOf = (root: string) => projectHistory(root).contents.releases

// Imports the file, enters the address of the product and approves the last text once more.
async function goOn(t: TestContext, root: string, version: VersionManifest) {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  store.run("INSERT INTO users VALUES('o','Owner','unused',NULL)")
  const { id } = importHistory(store, 'o', { name: 'BAAG', history: projectHistory(root) })
  const now = Date.now()
  store.tx(() =>
    manage(
      store,
      store.read(id),
      owner,
      { op: 'versionSource', revision: 0, url: 'http://localhost:7410/version.json' },
      now,
    ),
  )
  await readVersions(
    store,
    () => now,
    async () => version,
  )
  const p = store.read(id)
  const base = p.releases.length
  const last = releaseName(p, base)
  const state = releaseState(p, editionOf(p, base).release)
  const reading = runningVersion(store, p, true, now)
  const { wait, ...following } = next(p, reading)
  assert.equal(wait, undefined)
  const branch = apply(p, { op: 'branch', name: 'Next', base }, owner)
  apply(
    p,
    { op: 'build', branches: [ref(p.branches.find((b) => b.id === branch)!)], name: 'Next', base },
    owner,
  )
  publish(p, p.candidates.at(-1)!, owner, uid(), now, reading)
  return { p, last, state, following, approved: releaseName(p, base + 1) }
}

test('a release with editions is imported, implemented by its mark and followed by the next number', async (t) => {
  for (const edition of [2, 3]) {
    const version = { release: 3, edition, mark: 'mark-' + edition }
    const { root } = product(t, [1, 1, edition], version)
    const releases = releasesOf(root)
    const blocked = (own: string) =>
      `BAAG ${own} · blocked, its own text is not kept, this is the text of R3.${edition}`
    assert.deepEqual(
      releases.map((r) => [r.number, r.name, r.rework, r.marks]),
      [
        [1, 'BAAG R1', undefined, undefined],
        [2, 'BAAG R2', undefined, undefined],
        [3, blocked('R3'), undefined, undefined],
        ...(edition === 3 ? [[4, blocked('R3.2'), true, undefined]] : []),
        [edition + 2, 'BAAG R3.' + edition, true, [version.mark]],
      ],
    )
    const { p, last, state, following, approved } = await goOn(t, root, version)
    assert.deepEqual([last, state], ['R3.' + edition, 'implemented'])
    assert.deepEqual(following, { release: 4, edition: 1 })
    assert.equal(approved, 'R4')
    for (const r of releases) assert.deepEqual(releaseGraph(p, r.number), r.graph)
  }
})
test('a release that follows one with editions keeps its number, its proposal and its time', async (t) => {
  const { root, write } = product(t, [1, 2, 1], { release: 3 })
  const of = (n: number) => ({
    presentation: {
      overview: 'Release ' + n,
      topics: [{ title: 'T', outcome: 'O', example: 'E', items: [text('')[0].id] }],
      consideration: 'C',
    },
  })
  for (const n of [2, 3]) write(`spec/proposals/r${n}.json`, of(n))
  write('spec/proposals/r4.json', { name: 'What comes next', items: text('Release 4') })
  const { releases, drafts } = projectHistory(root).contents
  assert.deepEqual(
    releases.map((r) => r.name.split(' · ')[0]),
    ['BAAG R1', 'BAAG R2', 'BAAG R2.2', 'BAAG R3'],
  )
  assert.deepEqual(
    releases.map((r) => r.presentation?.overview),
    [undefined, 'Release 2', 'Release 2', 'Release 3'],
  )
  assert.equal(drafts[0].name, 'What comes next')
  assert.deepEqual(
    drafts[0].versions.map((v) => [v.base, v.note, v.graph[0].title]),
    [
      [4, 'Start from R3', 'Release 3'],
      [4, 'Proposal for R4', 'Release 4'],
    ],
  )
  const { last, state, approved } = await goOn(t, root, { release: 3 })
  assert.deepEqual([last, state, approved], ['R3', 'implemented', 'R4'])
})
test('only the mark that the version file names for the last approved edition is in the project', (t) => {
  const marks = (version: object) => releasesOf(product(t, [1, 2], version).root).map((r) => r.marks)
  assert.deepEqual(marks({ release: 2, edition: 2, mark: 'm' }), [undefined, undefined, ['m']])
  for (const other of [
    { release: 2, edition: 2 },
    { release: 2, mark: 'm' },
    { release: 2, edition: 3, mark: 'm' },
    { release: 1, mark: 'm' },
    { version: '1.0.0', mark: 'm' },
  ])
    assert.deepEqual(marks(other), [undefined, undefined, undefined], JSON.stringify(other))
})
test('a release or an edition without a recorded time has the time of the one before', (t) => {
  const { root } = product(t, [...Array(12).fill(1), 3, 2, 1], { release: 15 })
  const times = releasesOf(root).map((r) => r.time)
  assert.equal(times.length, 18)
  assert.deepEqual(times.slice(11, 13), ['2026-12-26T18:08:30Z', '2026-12-27T14:10:16Z'].map(Date.parse))
  // R13.2 and the edition after it, then R14 and the edition after it, then R15.
  assert.deepEqual(times.slice(13, 15), Array(2).fill(Date.parse('2026-12-27T23:19:03Z')))
  assert.deepEqual(times.slice(15, 17), Array(2).fill(Date.parse('2026-12-28T18:46:15Z')))
  assert.deepEqual(times.slice(17), [Date.parse('2026-12-29T01:23:12Z')])
})
