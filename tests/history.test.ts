import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { approved, readArtifact, releaseDocument } from '../scripts/artifact.ts'
import { acceptance } from '../src/acceptance.ts'
import { accept, marksOf, releaseState, report } from '../src/development.ts'
import { uid } from '../src/graph.ts'
import { hash, Store } from '../src/store.ts'
import { stableJson } from '../src/stable.ts'
import { studio } from '../src/studio.ts'
import { historyBundle, historyFile, importHistory, packHistory, verifyHistory } from '../src/transfer.ts'
import { apply, initialize, publish as approve, ref, releaseGraph } from '../src/workflow.ts'
import { publish, sendNow as send } from './released.ts'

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

test('a small project with many large notes stays portable, and the file says what it leaves out', (t) => {
  const db = database()
  t.after(() => db.db.close())
  const p = initialize('Notes', studio(), owner, 'en')
  const notes = Array.from({ length: 24 }, (_, i) => ({
    title: 'N' + i,
    source: '',
    text: String(i).repeat(39000 / String(i).length),
  }))
  const other = { ...owner, name: 'Second person' }
  const items = p.branches[0].versions[0].graph.slice(0, 3).map((n) => ({ ...n, notes }))
  const branch = () => ref(p.branches.at(-1)!)
  apply(p, { op: 'save', branch: branch(), note: 'Notes', items, remove: [] }, owner)
  apply(p, { op: 'build', name: 'V', base: 0, branches: [branch()] }, owner)
  publish(p, p.candidates.at(-1)!, owner, 'first', 1000)
  apply(p, { op: 'branch', name: 'Next', base: 1 }, owner)
  for (let i = 0; i < 96; i++) {
    const fields = { title: 'Title ' + i }
    const by = i % 2 ? other : owner
    apply(p, { op: 'patch', branch: branch(), item: items[0].id, fields, note: 'Edit' }, by)
  }
  p.development = {
    1: { blocks: [], tasks: [], findings: [{ edition: 1, text: 'F', author: 'x', time: 1 }] },
  }
  db.save(p)
  const file = JSON.parse(JSON.stringify(historyFile(p)))
  const size = JSON.stringify(file).length
  assert.ok(size <= db.bytes(p.id) && size < 4e6, 'The file has ' + size)
  assert.ok(!JSON.stringify(file).includes('Second person'))
  assert.ok(!JSON.stringify(file).includes(owner.name + '"'))

  const { id } = importHistory(db, owner.user, { name: 'Copy', history: file })
  assert.deepEqual(importHistory(db, owner.user, { name: 'Copy', history: file }), { id, repeated: true })
  const copy = db.read(id)
  assert.deepEqual(releaseGraph(copy, 1), releaseGraph(p, 1))
  const versions = copy.branches.at(-1)!.versions
  assert.deepEqual(
    versions.map((v) => v.graph),
    p.branches.at(-1)!.versions.map((v) => v.graph),
  )
  // The same person stays the same one, without a name.
  assert.deepEqual([...new Set(versions.map((v) => v.author))].sort(), [
    'Imported history · author 1',
    'Imported history · author 2',
  ])
  assert.equal(copy.releases[0].owner, 'Imported history · author 1')
  assert.match(
    copy.events[0].what,
    /^Imported history\. Left out: earlier versions of released drafts: 1, .*entries of the activity: \d+, findings: 1$/,
  )
  // Once more from the copy: who did the same is still known.
  const next = verifyHistory(historyFile(copy)).contents
  assert.deepEqual(
    next.drafts[0].versions.map((v) => v.author),
    verifyHistory(file).contents.drafts[0].versions.map((v) => v.author),
  )

  // What was left out is checked too, and the history stays the same one.
  const told = { ...file, left: { tasks: 750 } }
  assert.throws(() => verifyHistory(told), /integrity/)
  assert.throws(() => verifyHistory({ ...file, left: undefined }), /integrity/)
  assert.equal(verifyHistory({ ...told, seal: undefined }).left, undefined)
  assert.equal(verifyHistory(file).digest, file.digest)

  // Nothing of a file that was changed gets in.
  const bad = (change: (c: any) => void, sign = true) => {
    const data = structuredClone(file)
    change(data.contents)
    if (sign) data.digest = hash(stableJson(data.contents))
    assert.throws(() => importHistory(db, owner.user, { name: 'Bad', history: data }))
  }
  bad((c) => (c.blocks[0] += ' '), false)
  bad((c) => c.releases[0].graph.push(c.bank.length))
  bad((c) => c.releases[0].graph.push(c.releases[0].graph[0]))
  bad((c) => (c.bank[0].text = c.blocks.length))
  bad((c) => (c.bank[0].credentials = 'x'))
  bad((c) => (c.releases[0].graph = []) && (c.credentials = 'x'))
  assert.equal(db.all('SELECT id FROM projects').length, 2)
})

test('the marks of each edition go along, and the sendings are only counted', (t) => {
  const db = database()
  t.after(() => db.db.close())
  const p = initialize('Marks', studio(), owner, 'ru')
  const branch = () => ref(p.branches.at(-1)!)
  apply(p, { op: 'build', name: 'V', base: 0, branches: [branch()] }, owner)
  publish(p, p.candidates.at(-1)!, owner, 'first', 1000)
  const sent = (edition: number, mark?: string) => ({
    edition,
    time: edition,
    author: 'Somebody',
    note: 'A private note',
    ...(mark ? { mark } : {}),
  })
  const record = { blocks: [], tasks: [] }
  // One sending is from before marks existed.
  p.development = { 1: { ...record, earlier: [sent(1), sent(1, 'a-1')], sent: sent(1, 'B2') } }
  const file = JSON.parse(JSON.stringify(historyFile(p)))
  assert.deepEqual(file.contents.releases[0].marks, ['a-1', 'B2'])
  assert.equal(file.left.sendings, 3)
  assert.ok(!/private note|Somebody/.test(JSON.stringify(file)))

  const { id } = importHistory(db, owner.user, { name: 'Copy', history: file })
  assert.deepEqual(importHistory(db, owner.user, { name: 'Copy', history: file }), { id, repeated: true })
  const copy = db.read(id)
  assert.match(copy.events[0].what, /отправки в разработку: 3/)
  assert.deepEqual([releaseState(copy, 1), copy.development], ['idle', undefined])
  const again = JSON.parse(JSON.stringify(historyFile(copy)))
  assert.deepEqual(again.contents.releases, file.contents.releases)
  assert.equal(again.left.sendings, undefined)

  // A damaged mark refuses the whole file, in both formats and with a right checksum too.
  const projects = () => db.all('SELECT id FROM projects').length
  for (const whole of [file, JSON.parse(JSON.stringify(historyBundle(p)))]) {
    const marked = (marks: unknown, sign = true) => {
      const data = structuredClone(whole)
      data.contents.releases[0].marks = marks
      if (sign) data.digest = hash(stableJson(data.contents))
      delete data.seal
      return { name: 'File', history: data }
    }
    for (const bad of [[''], ['a b'], ['a_b'], ['a\n'], ['ж'], ['x'.repeat(81)], [7], [null], [], 'a-1'])
      assert.throws(() => importHistory(db, owner.user, marked(bad)), JSON.stringify(bad))
    assert.throws(() => importHistory(db, owner.user, marked(['a-2', 'B2'], false)), /integrity/)
  }
  assert.equal(projects(), 1)

  // Without marks there is no such field, and the file is the same as before marks existed.
  delete p.development
  for (const plain of [historyFile(p), historyBundle(p)]) {
    assert.ok(!('marks' in plain.contents.releases[0]))
    const imported = importHistory(db, owner.user, { name: 'Earlier', history: plain })
    assert.equal(imported.repeated, false)
    assert.ok(!('marks' in db.read(imported.id).releases[0]))
  }
  assert.equal(projects(), 3)
})

test('a file in which a mark is there twice is refused, whether in one edition or in two', (t) => {
  const db = database()
  t.after(() => db.db.close())
  const p = initialize('Twice', studio(), owner, 'en')
  apply(p, { op: 'build', name: 'V', base: 0, branches: [ref(p.branches.at(-1)!)] }, owner)
  approve(p, p.candidates.at(-1)!, owner, 'first', 1000)
  // R1 was sent, blocked, sent again and blocked again. Then the owner approved R1.2.
  const block = () => {
    const { mark } = p.development![1].sent!
    const input = { op: 'block', release: 1, edition: 1, reason: 'Unclear', mark }
    accept(p, { ...owner, channel: 'mcp', works: true }, report.parse(input))
  }
  block()
  send(p, owner, { release: 1, edition: 1 })
  block()
  apply(p, { op: 'branch', name: 'Next', base: 1 }, owner)
  const fields = { text: 'Another text' }
  const branch = ref(p.branches.at(-1)!)
  apply(p, { op: 'patch', branch, item: 'refund', fields, note: 'Edit' }, owner)
  apply(p, { op: 'build', name: 'V', base: 1, branches: [ref(p.branches.at(-1)!)] }, owner)
  approve(p, p.candidates.at(-1)!, owner, 'second', 2000)
  const [[a, b], [c]] = [marksOf(p, 1), marksOf(p, 2)]
  assert.equal(new Set([a, b, c]).size, 3)

  for (const whole of [historyFile(p), historyBundle(p)]) {
    const saved = db.all('SELECT id FROM projects').length
    // Everything else about the file is right, also its checksum and its seal.
    const file = (first: string[], second: string[]) => {
      const data = JSON.parse(JSON.stringify(whole))
      data.contents.releases[0].marks = first
      data.contents.releases[1].marks = second
      data.digest = hash(stableJson(data.contents))
      if (data.seal) data.seal = hash(stableJson({ digest: data.digest, left: data.left }))
      return { name: 'File', history: data }
    }
    for (const [first, second] of [
      [[a, b], [a]],
      [
        [a, b],
        [c, b],
      ],
      [[a, a], [c]],
      [
        [a, b],
        [c, c],
      ],
    ])
      assert.throws(() => importHistory(db, owner.user, file(first, second)), /mark is there twice/)
    assert.equal(db.all('SELECT id FROM projects').length, saved)
    assert.equal(db.all('SELECT project FROM imports').length, saved)
    // The same file with its own marks is accepted, and each edition has its own.
    const { id } = importHistory(db, owner.user, file([a, b], [c]))
    const copy = db.read(id)
    assert.deepEqual([marksOf(copy, 1), marksOf(copy, 2)], [[a, b], [c]])
  }
})
