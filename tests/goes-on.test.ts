import assert from 'node:assert/strict'
import test from 'node:test'
import { diff, uid, type Graph, type Item } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import {
  action,
  apply,
  head,
  initialize,
  laterWork,
  publish,
  ref,
  releaseGraph,
  type Agent,
} from '../src/workflow.ts'

const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
const start = () => {
  const p = initialize('Test', studio(), owner)
  const send = (x: object) => apply(p, action.parse(x), owner)
  const edit = (id: string, fields: object, b = p.branches[0]) =>
    send({ op: 'patch', branch: ref(b), item: id, fields, note: 'Edit' })
  const build = (branches = [p.branches[0]]) => {
    send({ op: 'build', name: 'V', base: p.releases.length, branches: branches.map(ref) })
    return p.candidates.at(-1)!
  }
  const release = (c = p.candidates.at(-1)!) => publish(p, c, owner, uid(), Date.now())
  const title = (g: Graph, id: string) => g.find((n) => n.id === id)?.title
  return { p, b: p.branches[0], send, edit, build, release, title }
}
const term = (id: string): Item => ({
  id,
  kind: 'term',
  title: 'Term ' + id,
  text: 'Meaning',
  links: [],
  context: '',
  source: '',
})

test('the draft goes on while the owner reads, and its later edits go into the next release', () => {
  const { p, b, send, edit, build, release, title } = start()
  const c = build()
  const before = structuredClone(c.graph)
  edit('refund', { title: 'Later' })
  send({ op: 'save', branch: ref(b), items: [term('new')], note: 'Add' })
  assert.equal(c.stale, false)
  assert.deepEqual(c.graph, before)
  assert.deepEqual(laterWork(p, c), [
    { branch: b.id, name: b.name, included: 1, latest: 3, changed: ['refund'], added: 1 },
  ])
  release()
  assert.deepEqual(releaseGraph(p), before)
  assert.deepEqual([b.state, b.base, head(b).base], ['open', 1, 1])
  assert.deepEqual(
    diff(releaseGraph(p), head(b).graph)
      .map((x) => x.id)
      .sort(),
    ['new', 'refund'],
  )
  build()
  release()
  assert.equal(title(releaseGraph(p), 'refund'), 'Later')
  assert.equal(b.state, 'released')
})

test('a branch without later edits is closed, also if they were taken back', () => {
  const { b, edit, build, release, title } = start()
  build()
  const old = title(head(b).graph, 'refund')
  edit('refund', { title: 'Later' })
  edit('refund', { title: old })
  release()
  assert.equal(b.state, 'released')
})

test('a question holds a candidate only if it is about something in it', () => {
  const { b, send, edit, build } = start()
  const c = build()
  const ask = (item: string) => send({ op: 'question', branch: ref(b), item, body: 'Sure?' })
  send({ op: 'save', branch: ref(b), items: [term('new')], note: 'Add' })
  edit('refund', { title: 'Later' })
  ask('new')
  ask('refund')
  assert.equal(c.stale, false)
  ask('goal')
  assert.equal(c.stale, true)
})

test('setting a branch aside or building a newer version replaces the candidate', () => {
  const { b, send, edit, build } = start()
  const first = build()
  edit('refund', { title: 'Later' })
  const second = build()
  assert.deepEqual([first.stale, second.stale], [true, false])
  send({ op: 'archive', branch: ref(b) })
  assert.equal(second.stale, true)
})

test('answers that went into the release hold for the edits after it', () => {
  const { p, b, send, edit, build, release } = start()
  for (const item of ['goal', 'refund']) {
    send({ op: 'question', branch: ref(b), item, body: 'About ' + item })
    const question = head(b).questions.at(-1)!.id
    send({ op: 'answer', branch: ref(b), question, answer: 'Yes' })
  }
  build()
  edit('refund', { title: 'Later' })
  release()
  assert.deepEqual(
    head(b).questions.map((q) => q.answer),
    ['Yes', undefined],
  )
  assert.equal(p.releases.length, 1)
})

test('two branches of one release go on, and a conflict waits for its author', () => {
  const { p, send, edit, build, release, title } = start()
  build()
  release()
  for (const name of ['A', 'B']) send({ op: 'branch', base: 1, name })
  const [, a, b] = p.branches
  edit('refund', { title: 'From A' }, a)
  edit('goal', { title: 'From B' }, b)
  build([a, b])
  edit('refund', { text: 'Later A' }, a)
  edit('refund', { title: 'Later B' }, b)
  release()
  assert.deepEqual([a.state, a.base], ['open', 2])
  assert.equal(title(head(a).graph, 'goal'), 'From B')
  assert.deepEqual(
    diff(releaseGraph(p), head(a).graph).map((x) => x.id),
    ['refund'],
  )
  // Both changed the same title. The release stands and nothing is lost.
  assert.deepEqual([b.state, b.base, title(head(b).graph, 'refund')], ['open', 1, 'Later B'])
  assert.throws(() => send({ op: 'rebase', branch: ref(b), base: 2 }), /Both versions changed/)

  // The next release has only A. An earlier release does not count twice.
  build([a])
  release()
  send({ op: 'branch', base: 3, name: 'C' })
  const c = p.branches.at(-1)!
  edit('goal', { title: 'From C' }, c)
  const waiting = c
  edit('client', { title: 'D' }, waiting)
  build([c])
  edit('client', { title: 'E' }, c)
  release()
  assert.deepEqual([c.base, title(head(c).graph, 'client')], [4, 'E'])
  send({ op: 'branch', base: 4, name: 'F' })
  const f = p.branches.at(-1)!
  edit('goal', { title: 'From F' }, f)
  build([f])
  release()
  send({ op: 'rebase', branch: ref(c), base: 5 })
  assert.deepEqual([title(head(c).graph, 'goal'), title(head(c).graph, 'client')], ['From F', 'E'])
})
