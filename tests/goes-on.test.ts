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
  type Branch,
  type Candidate,
  type Project,
} from '../src/workflow.ts'
import { Store } from '../src/store.ts'
import { historyBundle, importHistory } from '../src/transfer.ts'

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

// Two branches, both in one candidate.
function pair() {
  const t = start()
  t.build()
  t.release()
  for (const name of ['A', 'B']) t.send({ op: 'branch', base: 1, name })
  const [, a, b] = t.p.branches
  const ask = (item: string, branch = b) =>
    t.send({ op: 'question', branch: ref(branch), item, body: 'Sure?' })
  const changes = (branch: Branch) => diff(releaseGraph(t.p), head(branch).graph).map((x) => x.id)
  const open = (branch: Branch) => head(branch).questions.filter((q) => !q.answer)
  return { ...t, a, b, ask, changes, open }
}

test('a question is compared with the candidate, not with the version of its own branch', () => {
  // B writes the same title that A brought into the candidate, and asks about it.
  const same = pair()
  same.edit('refund', { title: 'From A' }, same.a)
  same.edit('goal', { title: 'From B' }, same.b)
  const c = same.build([same.a, same.b])
  same.edit('refund', { title: 'From A' }, same.b)
  assert.deepEqual(laterWork(same.p, c), [])
  same.ask('refund')
  assert.equal(c.stale, true)
  assert.throws(() => same.release(c), /not ready/)

  // A question about an own later version holds nothing until this version is gone.
  const other = pair()
  other.edit('refund', { title: 'From A' }, other.a)
  other.edit('goal', { title: 'From B' }, other.b)
  const d = other.build([other.a, other.b])
  other.edit('refund', { title: 'Later B' }, other.b)
  other.ask('refund')
  assert.equal(d.stale, false)
  other.edit('refund', { title: 'From A' }, other.b)
  assert.equal(d.stale, true)

  // Without own later edits the question is about what the owner reads.
  const plain = pair()
  plain.edit('refund', { title: 'From A' }, plain.a)
  plain.edit('goal', { title: 'From B' }, plain.b)
  const e = plain.build([plain.a, plain.b])
  plain.ask('refund')
  assert.equal(e.stale, true)
})

test('both branches changed the same: the release stands and the owner is asked', () => {
  const { p, a, b, send, edit, build, release, title, changes, open } = pair()
  edit('refund', { title: 'From A' }, a)
  edit('goal', { title: 'From B' }, b)
  build([a, b])
  edit('refund', { text: 'Later A' }, a)
  edit('refund', { title: 'Later B' }, b)
  release()
  assert.deepEqual([a.state, a.base, changes(a), open(a)], ['open', 2, ['refund'], []])
  assert.equal(title(head(a).graph, 'goal'), 'From B')
  assert.deepEqual([b.state, b.base, changes(b)], ['open', 2, ['refund']])
  assert.equal(title(head(b).graph, 'refund'), 'Later B')
  const [question] = open(b)
  assert.equal(question.item, 'refund')
  assert.match(question.body, /title/)
  // It blocks the next candidate like any question.
  assert.ok(build([b]).issues.length)
  send({ op: 'answer', branch: ref(b), question: question.id, answer: 'Yes' })
  build([b])
  release()
  assert.equal(title(releaseGraph(p), 'refund'), 'Later B')
})

test('links of both branches are kept, and a removal does not hide a change', () => {
  const { a, b, send, edit, build, release, open } = pair()
  const save = (x: Branch, items: Item[], remove: string[] = []) =>
    send({ op: 'save', branch: ref(x), items, remove, note: 'Edit' })
  const link = (x: Branch, to: string) => {
    const goal = head(x).graph.find((n) => n.id === 'goal')!
    save(x, [term(to), { ...goal, links: [...goal.links, { type: 'ref', to }] }])
  }
  link(a, 'one')
  edit('client', { title: 'From A' }, a)
  edit('refund', { title: 'From B' }, b)
  build([a, b])
  link(b, 'two')
  save(b, [], ['client'])
  release()
  const goal = head(b).graph.find((n) => n.id === 'goal')!
  assert.deepEqual(
    goal.links.map((l) => l.to).filter((to) => to === 'one' || to === 'two'),
    ['two', 'one'],
  )
  assert.equal(head(b).graph.find((n) => n.id === 'client')?.title, 'From A')
  assert.deepEqual(
    open(b).map((q) => q.item),
    ['client'],
  )
})

test('an edit that was released and taken back does not return with Update base', () => {
  const { p, a, b, send, edit, build, release, title, changes } = pair()
  edit('client', { title: 'Shared' }, a)
  edit('refund', { title: 'From A' }, a)
  edit('goal', { title: 'From B' }, b)
  build([a, b])
  edit('client', { title: 'Shared' }, b)
  edit('refund', { title: 'Later B' }, b)
  release()
  assert.deepEqual(changes(b), ['refund'])
  send({ op: 'branch', base: 2, name: 'C' })
  const c = p.branches.at(-1)!
  edit('client', { title: 'Customer' }, c)
  build([c])
  release()
  send({ op: 'rebase', branch: ref(b), base: 3 })
  assert.equal(title(head(b).graph, 'client'), 'Customer')
  assert.deepEqual(changes(b), ['refund'])
})

function transfer(p: Project) {
  const store = new Store(':memory:')
  store.run('INSERT INTO users VALUES(?,?,?,NULL)', 'u', 'Owner', 'x')
  const { id } = importHistory(store, 'u', { name: 'Copy', history: historyBundle(p) })
  const copy = store.read(id)
  store.db.close()
  return copy
}
test('a copy of the history updates its drafts like the original', () => {
  const { p, a, b, edit, build, release, send } = pair()
  const old = head(b).graph.find((n) => n.id === 'goal')!.title
  edit('goal', { title: 'From B' }, b)
  edit('client', { title: 'From A' }, a)
  build([a, b])
  // The author takes back what is being released.
  edit('goal', { title: old }, b)
  release()
  send({ op: 'branch', base: 2, name: 'C' })
  edit('client', { title: 'From C' }, p.branches.at(-1))
  build([p.branches.at(-1)!])
  release()
  for (const q of [p, transfer(p)]) {
    const draft = q.branches.find((x) => x.name === 'B')!
    apply(q, action.parse({ op: 'rebase', branch: ref(draft), base: 3 }), owner)
    const graph = head(draft).graph
    assert.deepEqual(
      ['goal', 'client'].map((id) => graph.find((n) => n.id === id)?.title),
      [old, 'From C'],
    )
  }
})

test('a second candidate from the same revision replaces the first', () => {
  const { b, build, release } = start()
  const [first, second] = [build([b]), build([b])]
  assert.deepEqual([first.stale, second.stale], [true, false])
  assert.throws(() => release(first), /not ready/)
  release(second)
})

// A plain model: every field of an item is one value. It knows nothing of how
// the studio does it, and says what each draft has to hold after every step.
type Fields = Record<string, string>
const names = ['goal', 'client', 'refund'].flatMap((id) => [id + '.title', id + '.text'])
const flat = (g: Graph): Fields =>
  Object.fromEntries(
    names.map((key) => {
      const [id, field] = key.split('.')
      return [key, String(g.find((n) => n.id === id)![field as 'title' | 'text'])]
    }),
  )
function random(seed: number) {
  return (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed / 2 ** 32) * n)
  }
}
test('random work of three branches never releases an open question and keeps exactly the own edits', () => {
  const seen = { released: 0, held: 0, wentOn: 0, conflicts: 0, updated: 0, copied: 0 }
  for (let seed = 1; seed <= 400; seed++) {
    const pick = random(seed)
    let p = initialize('Test', studio(), owner)
    const send = (x: object) => apply(p, action.parse(x), owner)
    const publishLast = (c: Candidate) => publish(p, c, owner, uid(), Date.now())
    send({ op: 'build', name: 'V', base: 0, branches: [ref(p.branches[0])] })
    publishLast(p.candidates[0])
    let model = new Map<string, { base: Fields; head: Fields }>()
    const of = (name: string) => p.branches.findLast((b) => b.name === name)!
    let releases = [flat(releaseGraph(p))]
    let waiting = -1
    for (let step = 0; step < 40; step++) {
      const name = ['A', 'B', 'C'][pick(3)]
      if (!model.has(name)) {
        send({ op: 'branch', base: p.releases.length, name })
        model.set(name, { base: releases.at(-1)!, head: releases.at(-1)! })
      }
      const b = of(name)
      const own = model.get(name)!
      // While a candidate waits, branches mostly edit and ask. Then the owner decides.
      const what = waiting === 0 ? 10 : waiting > 0 ? pick(2) * 5 : pick(12)
      waiting--
      if (what < 5) {
        const key = pick(2) ? 'refund.title' : names[pick(names.length)]
        const [item, field] = key.split('.')
        // Few values, so that branches often write the same and take it back.
        const value = [releases[0][key], 'One', 'Two'][pick(3)]
        send({ op: 'patch', branch: ref(b), item, fields: { [field]: value }, note: 'Edit' })
        own.head = { ...own.head, [key]: value }
      } else if (what === 5) {
        send({
          op: 'question',
          branch: ref(b),
          item: ['goal', 'client', 'refund', 'refund'][pick(4)],
          body: 'Sure?',
        })
      } else if (what === 6) {
        for (const q of head(b).questions.filter((q) => !q.answer))
          send({ op: 'answer', branch: ref(b), question: q.id, answer: 'Yes' })
      } else if (what === 7) {
        const behind = b.base !== p.releases.length
        const now = releases.at(-1)!
        const mine = names.filter((k) => own.head[k] !== own.base[k])
        const clash = mine.some((k) => now[k] !== own.base[k] && now[k] !== own.head[k])
        const update = () => send({ op: 'rebase', branch: ref(b), base: p.releases.length })
        if (!behind || clash) assert.throws(update)
        else {
          update()
          own.head = { ...now, ...Object.fromEntries(mine.map((k) => [k, own.head[k]])) }
          own.base = now
          seen.updated++
        }
      } else if (what === 8 || what === 9) {
        const chosen = [...model.keys()].filter((n) => n === name || pick(2)).map(of)
        for (const x of chosen)
          for (const q of head(x).questions.filter((q) => !q.answer))
            send({ op: 'answer', branch: ref(x), question: q.id, answer: 'Yes' })
        try {
          send({ op: 'build', name: 'V', base: p.releases.length, branches: chosen.map(ref) })
          waiting = pick(6)
        } catch {
          // A conflict, an old base or no changes. The invariants below still hold.
        }
      } else if (what === 10) {
        const c = p.candidates.findLast((c) => !c.published)
        if (!c) continue
        const content = flat(c.graph)
        const parts = c.refs.map((r) => {
          const branch = p.branches.find((x) => x.id === r.id)!
          return { r, branch, pinned: flat(branch.versions[r.rev - 1].graph) }
        })
        // Fields that the branch changed later and the candidate does not have.
        const later = (x: (typeof parts)[number]) => {
          const { head } = model.get(x.branch.name)!
          return names.filter((k) => head[k] !== x.pinned[k] && head[k] !== content[k])
        }
        // An answer that the candidate contains holds for it, also if a later edit asked again.
        const doubt = parts.some((x) => {
          const { questions } = x.branch.versions[x.r.rev - 1]
          return head(x.branch).questions.some(
            (q) =>
              !q.answer &&
              !questions.some((k) => k.id === q.id && k.answer) &&
              !later(x).some((k) => k.startsWith(q.item + '.')),
          )
        })
        try {
          publishLast(c)
        } catch {
          seen.held++
          continue
        }
        assert.ok(!doubt, 'seed ' + seed + ': released with an open question')
        seen.released++
        releases.push(content)
        for (const x of parts) {
          const own = model.get(x.branch.name)!
          const keys = later(x)
          if (x.branch.state === 'released') {
            assert.deepEqual(keys, [], 'seed ' + seed + ': lost edits')
            model.delete(x.branch.name)
            continue
          }
          seen.wentOn++
          if (keys.some((k) => content[k] !== x.pinned[k])) {
            seen.conflicts++
            assert.ok(head(x.branch).questions.some((q) => !q.answer))
          }
          own.head = { ...content, ...Object.fromEntries(keys.map((k) => [k, own.head[k]])) }
          own.base = content
        }
      } else if (what === 11 && pick(8) === 0) {
        p = transfer(p)
        seen.copied++
      }
      for (const [n, { base, head: expected }] of model) {
        const branch = of(n)
        assert.deepEqual(flat(head(branch).graph), expected, 'seed ' + seed + ' step ' + step)
        assert.deepEqual(flat(releaseGraph(p, branch.base)), base)
      }
      assert.deepEqual(flat(releaseGraph(p)), releases.at(-1))
    }
  }
  // Every kind of event really happened.
  assert.ok(
    Object.values(seen).every((n) => n > 5),
    JSON.stringify(seen),
  )
})
