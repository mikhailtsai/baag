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
import { historyBundle, importHistory, packHistory, verifyHistory } from '../src/transfer.ts'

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

const plan = (later: true | undefined) => ({
  op: 'save',
  items: [{ ...studio().find((n) => n.id === 'refund')!, ...(later && { later }) }],
  replace: ['refund'],
  note: 'Plan',
})
const waiting = () => {
  const s = start()
  const { p, b, send, build, release } = s
  send({ op: 'question', branch: ref(b), item: 'refund', body: 'Later?' })
  assert.equal(build().issues[0].message, 'Question for owner · Later?')
  send({ ...plan(true), branch: ref(b) })
  const c = build()
  assert.deepEqual(c.issues, [])
  release()
  assert.equal(b.state, 'released')
  const branch = (name: string) => {
    send({ op: 'branch', base: p.releases.length, name })
    return p.branches.at(-1)!
  }
  const open = (x = p.branches.at(-1)!) => head(x).questions.filter((q) => !q.answer).length
  const answer = (x: typeof b) =>
    send({ op: 'answer', branch: ref(x), question: head(x).questions[0].id, answer: 'Yes' })
  return { ...s, branch, open, answer }
}

test('a question about a planned item waits over releases and counts once the item is built', () => {
  const { p, send, edit, build, release, branch, open, answer } = waiting()
  const a = branch('A')
  assert.equal(open(a), 1)
  edit('goal', { title: 'New goal' }, a)
  assert.deepEqual(build([a]).issues, [])
  release()
  // Only the question was left, so the branch is closed and the next one has it.
  assert.equal(a.state, 'released')
  const b = branch('B')
  send({ ...plan(undefined), branch: ref(b) })
  assert.equal(build([b]).issues[0].message, 'Question for owner · Later?')
  answer(b)
  assert.deepEqual(build([b]).issues, [])
  release()
  assert.equal(open(branch('C')), 0)
  assert.equal(p.releases.length, 3)
})

test('one answer to a waiting question is enough for all branches', () => {
  const { send, edit, build, release, branch, open, answer } = waiting()
  const [a, b] = [branch('A'), branch('B')]
  answer(a)
  edit('goal', { title: 'New goal' }, a)
  edit('client', { title: 'New client' }, b)
  assert.deepEqual(build([a, b]).issues, [])
  build([a])
  release()
  assert.equal(open(branch('C')), 0)
  send({ op: 'rebase', branch: ref(b), base: 2 })
  assert.deepEqual([open(b), head(b).questions.length], [0, 1])
})

test('an answer for the planned item does not hold for a changed one', () => {
  const { send, edit, build, branch, answer } = waiting()
  const [a, b] = [branch('A'), branch('B')]
  answer(a)
  edit('goal', { title: 'New goal' }, a)
  send({ ...plan(undefined), branch: ref(b) })
  assert.equal(build([a, b]).issues.length, 1)
})

test('a question or an answer about a planned item leaves the candidate ready', () => {
  const { send, edit, build, release, branch, open, answer } = waiting()
  const a = branch('A')
  edit('goal', { title: 'New goal' }, a)
  const c = build([a])
  answer(a)
  assert.equal(c.stale, false)
  release()
  // The answer came after the candidate was built and is not lost.
  assert.equal(open(branch('B')), 0)
  const b = branch('C')
  edit('goal', { title: 'Other goal' }, b)
  const d = build([b])
  send({ op: 'question', branch: ref(b), item: 'refund', body: 'And this?' })
  assert.equal(d.stale, false)
  release()
  assert.deepEqual([b.state, open(b)], ['open', 1])
})

test('a waiting question moves with the history of a project', () => {
  const { p } = waiting()
  const history = historyBundle(p)
  const { releases, drafts } = history.contents
  assert.deepEqual(releases[0].questions, [{ item: 'refund', body: 'Later?' }])
  assert.equal(drafts.length, 0)
  const store = new Store(':memory:')
  store.run("INSERT INTO users VALUES('u','owner','none',NULL)")
  const copy = store.read(importHistory(store, 'u', { name: 'Copy', history }).id)
  apply(copy, { op: 'branch', base: 1, name: 'Next' }, owner)
  assert.deepEqual(
    head(copy.branches.at(-1)!).questions.map((q) => q.body),
    ['Later?'],
  )
  store.db.close()
})

test('a question about a planned item stays one question in a copy of the history', () => {
  const { p, a, b, send, edit, build, release } = pair()
  send({ op: 'patch', branch: ref(a), item: 'refund', fields: { later: true }, note: 'Later' })
  for (let i = 0; i < 2; i++) send({ op: 'question', branch: ref(a), item: 'refund', body: 'Sure?' })
  build([a])
  release()
  send({ op: 'rebase', branch: ref(b), base: 2 })
  edit('goal', { title: 'From B' }, b)
  send({ op: 'branch', base: 2, name: 'C' })
  const copy = transfer(p)
  const asked = (name: string) => head(copy.branches.findLast((x) => x.name === name)!).questions
  assert.equal(new Set(asked('B').map((q) => q.id)).size, 2)
  assert.deepEqual(
    asked('B').map((q) => q.id),
    asked('C').map((q) => q.id),
  )
})

test('an answer about an old wording leaves the waiting question open', () => {
  const { p, send, edit, build, release, branch, open, answer } = waiting()
  const [a, b] = [branch('A'), branch('B')]
  answer(a)
  edit('refund', { title: 'Another refund' }, b)
  assert.deepEqual(build([a, b]).issues, [])
  release()
  assert.equal(open(branch('C')), 1)
  const c = p.branches.at(-1)!
  send({ op: 'patch', branch: ref(c), item: 'refund', clear: ['later'], fields: {}, note: 'Now' })
  assert.equal(build([c]).issues.length, 1)
})
test('a draft that goes on does not change what the release left open', () => {
  const { p, edit, build, release, branch, open, answer } = waiting()
  const a = branch('A')
  edit('goal', { title: 'New goal' }, a)
  build([a])
  edit('client', { title: 'New client' }, a)
  release()
  const kept = structuredClone(p.releases[1].questions)
  const file = JSON.stringify(historyBundle(p).contents.releases)
  assert.equal(a.state, 'open')
  edit('refund', { title: 'Another refund' }, a)
  answer(a)
  assert.equal(open(a), 0)
  assert.deepEqual(p.releases[1].questions, kept)
  assert.equal(
    JSON.stringify(historyBundle(p).contents.releases).replace(/,"shared":1/g, ''),
    file.replace(/,"shared":1/g, ''),
  )
  assert.equal(open(branch('C')), 1)
})
test('Update base takes an answer that came while the owner was reading', () => {
  const { send, edit, build, release, branch, open, answer } = waiting()
  const [a, b] = [branch('A'), branch('B')]
  edit('goal', { title: 'New goal' }, a)
  edit('client', { title: 'New client' }, b)
  build([a])
  answer(a)
  release()
  send({ op: 'rebase', branch: ref(b), base: 2 })
  assert.deepEqual([open(b), head(b).questions.length], [0, 1])
})
test('a removed planned item comes back with its open question', () => {
  const { p, send, branch, open } = waiting()
  const a = branch('A')
  const step = head(a).graph.filter((n) => n.links.some((l) => l.to === 'refund'))
  send({ op: 'branch', base: 1, name: 'B', graph: head(a).graph.filter((n) => n.id !== 'refund') })
  const b = p.branches.at(-1)!
  assert.ok(step.length)
  assert.equal(open(b), 0)
  send({ ...plan(true), replace: [], branch: ref(b) })
  assert.equal(open(b), 1)
})
test('the same text in two branches stays two questions in a copy of the history', () => {
  const { p, a, b, send, edit, build } = pair()
  for (const x of [a, b]) send({ op: 'question', branch: ref(x), item: 'refund', body: 'Sure?' })
  send({ op: 'answer', branch: ref(a), question: head(a).questions[0].id, answer: 'Yes' })
  edit('goal', { title: 'From A' }, a)
  edit('client', { title: 'From B' }, b)
  assert.equal(build([a, b]).issues.length, 1)
  const history = historyBundle(p)
  // Nothing new in a file without shared questions.
  assert.doesNotMatch(JSON.stringify(history), /"shared"/)
  const copy = transfer(p)
  const branches = copy.branches.filter((x) => x.state === 'open').map(ref)
  apply(copy, action.parse({ op: 'build', name: 'V', base: 1, branches }), owner)
  assert.equal(copy.candidates.at(-1)!.issues.length, 1)
})
test('a file with questions that its release cannot have is refused', () => {
  const { p, branch, edit } = waiting()
  edit('goal', { title: 'New goal' }, branch('A'))
  const { contents } = historyBundle(p)
  assert.equal(contents.releases[0].questions![0].shared, 1)
  type Contents = typeof contents
  const refused = (change: (c: Contents) => void, message: RegExp) => {
    const c = structuredClone(contents)
    change(c)
    assert.throws(() => verifyHistory(packHistory(c)), message)
  }
  verifyHistory(packHistory(structuredClone(contents)))
  const planned = /only questions about its planned items/
  refused((c) => (c.releases[0].questions![0].item = 'goal'), planned)
  refused((c) => (c.releases[0].questions![0].item = 'nowhere'), planned)
  refused((c) => c.releases.push({ ...c.releases[0], number: 2, questions: undefined }), planned)
  refused((c) => Object.assign(c.releases[0].questions![0], { answer: 'Yes' }), /answer/)
  refused((c) => (c.releases[0].questions![0].body = 'Other'), /differs/)
  refused((c) => c.releases[0].questions!.push(c.releases[0].questions![0]), /twice/)
})

// What the owner really answered, kept next to the project and never read by it.
test('random planned items, edits, answers, releases and transfers: no open question goes away', () => {
  const seen = {
    released: 0,
    blocked: 0,
    carried: 0,
    settled: 0,
    late: 0,
    copied: 0,
    updated: 0,
    edited: 0,
  }
  for (let seed = 1; seed <= 500; seed++) {
    const pick = random(seed * 104729)
    let p = initialize('Test', studio(), owner)
    const send = (x: object) => apply(p, action.parse(x), owner)
    const item = (g: Graph, id: string) => {
      const { title, later, links } = g.find((n) => n.id === id)!
      return JSON.stringify([title, later, links])
    }
    const ids = ['x', 'y']
    const items = ids.map((id) => ({ ...term(id), later: true }))
    send({ op: 'save', branch: ref(p.branches[0]), items, note: 'Add' })
    send({ op: 'build', name: 'V', base: 0, branches: [ref(p.branches[0])] })
    publish(p, p.candidates[0], owner, uid(), Date.now())
    // Answers by question, with the item as the owner saw it.
    let answers = new Map<string, Set<string>>()
    const frozen: string[] = []
    let number = 0
    for (let step = 0; step < 30; step++) {
      const at = 'seed ' + seed + ' step ' + step
      const name = ['A', 'B', 'C'][pick(3)]
      const open = () => p.branches.filter((b) => b.state === 'open')
      let b = open().find((x) => x.name === name)
      if (!b) {
        send({ op: 'branch', base: p.releases.length, name })
        b = p.branches.at(-1)!
        // Every question that the release left open is here.
        const left = (p.releases.at(-1)!.questions ?? []).filter((q) => !q.answer)
        assert.deepEqual(head(b).questions, left, at)
        seen.carried += left.length
      }
      const what = pick(13)
      const id = ids[pick(2)]
      const n = head(b).graph.find((x) => x.id === id)
      if (what < 2)
        // Few texts, so that different questions often look the same.
        send({ op: 'question', branch: ref(b), item: id, body: pick(2) ? 'Sure?' : 'Later?' })
      else if (what < 4) {
        const title = 'Title ' + pick(3)
        send({ op: 'patch', branch: ref(b), item: id, fields: { title }, note: 'Edit' })
        seen.edited++
      } else if (what === 4)
        send({
          op: 'patch',
          branch: ref(b),
          item: id,
          ...(n!.later ? { fields: {}, clear: ['later'] } : { fields: { later: true } }),
          note: 'Plan',
        })
      else if (what < 7) {
        for (const q of head(b).questions.filter((q) => !q.answer && pick(3))) {
          const { graph } = head(b)
          send({ op: 'answer', branch: ref(b), question: q.id, answer: 'Yes' })
          answers.set(q.id, (answers.get(q.id) ?? new Set()).add(item(graph, q.item)))
        }
      } else if (what === 7) {
        try {
          send({ op: 'rebase', branch: ref(b), base: p.releases.length })
          seen.updated++
          for (const q of p.releases.at(-1)!.questions ?? [])
            assert.ok(q.answer || head(b).questions.some((k) => k.id === q.id), at)
        } catch (e) {
          if ((e as Error).name === 'AssertionError') throw e
        }
      } else if (what < 10) {
        const chosen = open().filter((x) => x.base === p.releases.length && (x === b || pick(2)))
        // Something to release, so that it is not refused as unchanged.
        if (chosen.length)
          send({
            op: 'patch',
            branch: ref(chosen[0]),
            item: 'goal',
            fields: { title: 'Goal ' + ++number },
            note: 'Goal',
          })
        try {
          send({ op: 'build', name: 'V', base: p.releases.length, branches: chosen.map(ref) })
        } catch {
          continue
        }
        const c = p.candidates.at(-1)!
        // The same in a copy of the project.
        const copy = transfer(p)
        const same = chosen.map((x) => copy.branches.findLast((y) => y.name === x.name)!)
        apply(
          copy,
          action.parse({ op: 'build', name: 'V', base: p.releases.length, branches: same.map(ref) }),
          owner,
        )
        assert.deepEqual(copy.candidates.at(-1)!.issues, c.issues, at)
        if (c.issues.length) seen.blocked++
      } else if (what < 12) {
        const c = p.candidates.findLast((c) => !c.published)
        if (!c) continue
        const asked = c.refs.flatMap(
          (r) => p.branches.find((x) => x.id === r.id)!.versions[r.rev - 1].questions,
        )
        const before = (p.releases.at(-1)!.questions ?? []).filter((q) => !q.answer)
        try {
          publish(p, c, owner, uid(), Date.now())
        } catch {
          continue
        }
        seen.released++
        const kept = p.releases.at(-1)!.questions ?? []
        for (const q of [...before, ...asked]) {
          const now = item(c.graph, q.item)
          const stored = kept.find((k) => k.id === q.id)
          const valid = !!answers.get(q.id)?.has(now)
          if (stored && !stored.answer) assert.ok(c.graph.find((n) => n.id === q.item)!.later, at)
          // Closed only by an answer, and a waiting question only by one for this item.
          else if (before.some((k) => k.id === q.id)) {
            // The drafts can have an answer each, for the parts that they changed.
            const built = !c.graph.find((n) => n.id === q.item)!.later && answers.has(q.id)
            assert.ok(valid || built, at + ': a waiting question went away')
            seen.settled++
          } else assert.ok(answers.has(q.id), at + ': a question went away')
          if (stored?.answer) seen.late++
        }
      } else {
        const old = open().map((x) => ({ name: x.name, questions: head(x).questions }))
        const left = p.releases.at(-1)!.questions ?? []
        p = transfer(p)
        const moved = new Map<string, Set<string>>()
        const move = (from: { id: string }[], to: { id: string }[]) => {
          assert.equal(from.length, to.length, at)
          for (const [i, q] of from.entries()) {
            const known = answers.get(q.id)
            if (known) moved.set(to[i].id, known)
          }
        }
        move(
          left.filter((q) => !q.answer),
          p.releases.at(-1)!.questions ?? [],
        )
        for (const x of old) move(x.questions, head(open().find((y) => y.name === x.name)!).questions)
        answers = moved
        frozen.length = 0
        seen.copied++
      }
      // Nothing that happens later changes a release.
      for (const [i, r] of p.releases.entries()) {
        const text = JSON.stringify(r)
        assert.equal((frozen[i] ??= text), text, at)
      }
    }
  }
  assert.ok(
    Object.values(seen).every((n) => n > 10),
    JSON.stringify(seen),
  )
})

// Three items with links, and three targets for them.
type Links = [to: string, label?: string][]
const linked = (id: string, links: Links): Item => ({
  ...term(id),
  links: links.map(([to, label]) => ({ type: 'ref', to, ...(label ? { label } : {}) })),
})
function linkedPair(links: Links) {
  const t = start()
  const targets = ['t1', 't2', 't3', 't4'].map(term)
  t.send({ op: 'save', branch: ref(t.b), items: [...targets, linked('x', links)], note: 'Add' })
  t.build()
  t.release()
  for (const name of ['A', 'B']) t.send({ op: 'branch', base: 1, name })
  const [, a, b] = t.p.branches
  t.edit('goal', { title: 'From A' }, a)
  t.edit('client', { title: 'From B' }, b)
  const set = (x: Branch, links: Links) =>
    t.send({ op: 'save', branch: ref(x), items: [linked('x', links)], note: 'Edit' })
  const shown = (g: Graph) =>
    g.find((n) => n.id === 'x')!.links.map((l) => [l.to, l.label ?? ''].join(' ').trim())
  const open = () =>
    head(b)
      .questions.filter((q) => !q.answer)
      .map((q) => q.item)
  return { ...t, a, b, set, links: shown, open }
}
test('links that the candidate already has are no later edit', () => {
  const { a, b, set, send, build, release, links } = linkedPair([['t1']])
  set(a, [['t1'], ['t2'], ['t3']])
  const c = build([a, b])
  set(b, [['t1'], ['t3']])
  assert.deepEqual(links(c.graph), ['t1', 't2', 't3'])
  send({ op: 'question', branch: ref(b), item: 'x', body: 'Sure?' })
  assert.equal(c.stale, true)
  assert.throws(() => release(c), /not ready/)
})
test('one link that both branches changed is a question to the owner', () => {
  for (const [later, expected] of [
    [[], []],
    [[['t1', 'mine']], ['t1 mine']],
  ] as [Links, string[]][]) {
    const { p, a, b, set, build, release, links, open } = linkedPair([['t1', 'x']])
    set(a, [['t1', 'new']])
    const c = build([a, b])
    set(b, later)
    assert.deepEqual(laterWork(p, c)[0].changed, ['x'])
    release()
    assert.deepEqual([b.state, links(head(b).graph), open()], ['open', expected, ['x']])
  }
})
test('the order of links goes on from the side that changed it', () => {
  const at = (first: Links, second: Links) => {
    const { a, b, set, build, release, links, open } = linkedPair([['t1'], ['t2'], ['t3']])
    set(a, first)
    build([a, b])
    set(b, second)
    release()
    return [links(head(b).graph).join(), open().length]
  }
  assert.deepEqual(at([['t1'], ['t2'], ['t3'], ['t4']], [['t3'], ['t1'], ['t2']]), ['t3,t4,t1,t2', 0])
  assert.deepEqual(at([['t3'], ['t2'], ['t1']], [['t1'], ['t4'], ['t2'], ['t3']]), ['t3,t2,t1,t4', 0])
  assert.deepEqual(at([['t3'], ['t2'], ['t1']], [['t2'], ['t1'], ['t3']]), ['t2,t1,t3', 1])
})
test('an answer does not outlive a change of its item by another branch', () => {
  const { p, a, b, send, edit, build, release, open } = pair()
  send({ op: 'question', branch: ref(b), item: 'goal', body: 'Sure?' })
  send({ op: 'answer', branch: ref(b), question: open(b)[0].id, answer: 'Yes' })
  edit('goal', { title: 'From A' }, a)
  edit('client', { title: 'From B' }, b)
  build([a, b])
  edit('refund', { title: 'Later' }, b)
  release()
  assert.equal(p.releases.length, 2)
  assert.deepEqual(
    open(b).map((q) => q.item),
    ['goal'],
  )
})
test('the report names an item that the draft removed and the release changed', () => {
  const { p, a, b, send, edit, build } = pair()
  edit('client', { title: 'From A' }, a)
  edit('goal', { title: 'From B' }, b)
  const c = build([a, b])
  send({ op: 'save', branch: ref(b), items: [], remove: ['client'], note: 'Remove' })
  assert.deepEqual(laterWork(p, c)[0].changed, ['client'])
})

// Everything that an author can change about the three items, one by one.
const loose = ['x', 'y', 'z']
function atoms(g: Graph) {
  const found = new Map<string, string>()
  for (const id of loose) {
    const n = g.find((x) => x.id === id)
    if (!n) continue
    found.set(id + ' exists', '')
    found.set(id + ' title', n.title)
    for (const l of n.links) found.set(id + ' link ' + l.to, l.label ?? '')
  }
  return found
}
const order = (g: Graph, id: string, only?: string[]) =>
  (g.find((n) => n.id === id)?.links ?? []).map((l) => l.to).filter((to) => !only || only.includes(to))
test('random links, removals, questions and answers: no edit goes away without a question', () => {
  const seen = { released: 0, wentOn: 0, asked: 0, held: 0, moved: 0, reopened: 0, kept: 0 }
  for (let seed = 1; seed <= 2400; seed++) {
    const pick = random(seed * 7919)
    const at = 'seed ' + seed
    const p = initialize('Test', studio(), owner)
    const send = (x: object) => apply(p, action.parse(x), owner)
    const targets = ['t1', 't2', 't3', 't4']
    const items = loose.map((id) => linked(id, [['t1', 'One'], ['t2'], ['t3']]))
    send({ op: 'save', branch: ref(p.branches[0]), items: [...targets.map(term), ...items], note: 'Add' })
    send({ op: 'build', name: 'V', base: 0, branches: [ref(p.branches[0])] })
    publish(p, p.candidates[0], owner, uid(), Date.now())
    for (const name of ['A', 'B']) send({ op: 'branch', base: 1, name })
    const branches = p.branches.slice(1)
    const act = (b: Branch) => {
      const id = loose[pick(2) ? 0 : pick(3)]
      const n = head(b).graph.find((x) => x.id === id)
      const save = (items: Item[], remove: string[] = []) =>
        send({ op: 'save', branch: ref(b), items, remove, note: 'Edit' })
      const what = pick(9)
      const to = targets[pick(4)]
      if (!n) save([linked(id, [['t1']])])
      else if (what === 0) save([], [id])
      else if (what === 1) save([{ ...n, title: ['Term ' + id, 'One', 'Two'][pick(3)] }])
      else if (what < 4) save([{ ...n, links: n.links.filter((l) => l.to !== to) }])
      else if (what < 7) {
        const label = ['', 'One', 'Two'][pick(3)]
        const link = { type: 'ref' as const, to, ...(label ? { label } : {}) }
        const found = n.links.findIndex((l) => l.to === to)
        const links = [...n.links]
        if (found < 0) links.splice(pick(links.length + 1), 0, link)
        else links[found] = link
        save([{ ...n, links }])
      } else if (what === 7) save([{ ...n, links: n.links.toSorted(() => pick(3) - 1) }])
      else send({ op: 'question', branch: ref(b), item: id, body: 'Sure?' })
    }
    for (const b of branches) {
      send({
        op: 'patch',
        branch: ref(b),
        item: b.name === 'A' ? 'goal' : 'client',
        fields: { title: b.name },
        note: 'E',
      })
      for (let i = pick(4); i > 0; i--) act(b)
      for (const q of head(b).questions.filter((q) => !q.answer))
        send({ op: 'answer', branch: ref(b), question: q.id, answer: 'Yes' })
    }
    try {
      send({ op: 'build', name: 'V', base: 1, branches: branches.map(ref) })
    } catch {
      continue
    }
    const c = p.candidates.at(-1)!
    const now = () =>
      branches.map((b, i) => ({ b, pinned: b.versions[c.refs[i].rev - 1], prev: head(b) }))
    type Side = ReturnType<typeof now>[number]
    const content = atoms(c.graph)
    // The common links of the draft, its start and the candidate, in the order of each.
    const orders = (x: Side, id: string) => {
      const graphs = [x.pinned.graph, x.prev.graph, c.graph]
      const common = targets.filter((to) => graphs.every((g) => order(g, id).includes(to)))
      return [...graphs.map((g) => order(g, id, common).join()), common] as [
        string,
        string,
        string,
        string[],
      ]
    }
    // Whether the branch has anything about the item that the candidate lacks.
    const adds = (x: Side, id: string) => {
      const [was, now] = [atoms(x.pinned.graph), atoms(x.prev.graph)]
      const keys = new Set([...was.keys(), ...now.keys()].filter((k) => k.startsWith(id + ' ')))
      const [first, own, other] = orders(x, id)
      return (
        [...keys].some((k) => now.get(k) !== was.get(k) && now.get(k) !== content.get(k)) ||
        (own !== first && own !== other)
      )
    }
    const doubt = () =>
      now().some((x) =>
        x.prev.questions.some(
          (q) =>
            !q.answer &&
            // An answer that the candidate contains holds for it.
            !x.pinned.questions.some((k) => k.id === q.id && k.answer) &&
            c.graph.some((n) => n.id === q.item) &&
            !adds(x, q.item),
        ),
      )
    let held = false
    for (let i = pick(6); i > 0; i--) {
      act(branches[pick(2)])
      held ||= doubt()
      // Not only no release with an open question, but also no needless stop.
      if (!c.issues.length) assert.equal(c.stale, held, at)
    }
    const before = now()
    const named = new Map(laterWork(p, c).map((w) => [w.branch, w.changed]))
    try {
      publish(p, c, owner, uid(), Date.now())
    } catch {
      seen.held++
      continue
    }
    assert.ok(!held, at + ': released with an open question')
    seen.released++
    for (const x of before) {
      const { b, pinned, prev } = x
      const next = b.state === 'released' ? { graph: c.graph, questions: [] } : head(b)
      const fresh = next.questions.filter((q) => !prev.questions.some((k) => k.id === q.id))
      const [was, now, after] = [pinned.graph, prev.graph, next.graph].map(atoms)
      if (b.state === 'open') seen.wentOn++
      for (const id of loose) {
        const disputed = fresh.some((q) => q.item === id)
        if (disputed) {
          seen.asked++
          // Only if both sides really changed the item.
          const item = (g: Graph) => g.find((n) => n.id === id)
          assert.notDeepEqual(item(pinned.graph), item(c.graph), at)
          assert.notDeepEqual(item(pinned.graph), item(prev.graph), at)
        }
        const keys = [was, now, after, content].flatMap((m) => [...m.keys()])
        for (const k of new Set(keys.filter((k) => k.startsWith(id + ' ')))) {
          const own = now.get(k) !== was.get(k)
          if (after.get(k) !== (own ? now : content).get(k))
            assert.ok(disputed, at + ' ' + b.name + ': ' + k + ' went away')
          // Both sides changed it differently, so the owner has to hear about it.
          const clash = own && content.get(k) !== was.get(k) && content.get(k) !== now.get(k)
          if (clash) assert.ok(disputed, at + ' ' + b.name + ': ' + k + ' is not asked')
        }
        const [first, own, other, common] = orders(x, id)
        const result = order(next.graph, id, common).join()
        if (own !== first) seen.moved++
        if (result !== (own !== first ? own : other)) assert.ok(disputed, at + ': order of ' + id)
        if (own !== first && other !== first && own !== other) assert.ok(disputed, at + ': two orders')
        const mine = next.graph.find((n) => n.id === id)
        const differs = JSON.stringify(mine) !== JSON.stringify(c.graph.find((n) => n.id === id))
        if (c.graph.some((n) => n.id === id) && (differs || disputed))
          assert.ok(named.get(b.id)?.includes(id), at + ': the report does not name ' + id)
      }
      for (const q of prev.questions) {
        const item = (g: Graph) => JSON.stringify(g.find((n) => n.id === q.item))
        const same = item(prev.graph) === item(next.graph)
        if (b.state === 'released') assert.ok(q.answer, at + ': a question went away')
        else if (q.answer) {
          assert.equal(!!next.questions.find((k) => k.id === q.id)!.answer, same, at)
          seen[same ? 'kept' : 'reopened']++
        }
      }
    }
  }
  assert.ok(
    Object.values(seen).every((n) => n > 20),
    JSON.stringify(seen),
  )
})

test('Update base keeps the answers about items that stay the same', () => {
  const { p, a, b, send, edit, build, release } = pair()
  for (const item of ['goal', 'client']) {
    send({ op: 'question', branch: ref(b), item, body: 'Sure?' })
    send({ op: 'answer', branch: ref(b), question: head(b).questions.at(-1)!.id, answer: 'Yes' })
  }
  edit('goal', { title: 'From A' }, a)
  build([a])
  release()
  send({ op: 'rebase', branch: ref(b), base: p.releases.length })
  assert.deepEqual(
    head(b).questions.map((q) => q.answer),
    [undefined, 'Yes'],
  )
})

test('the answer in a candidate holds for it, and the draft asks again', () => {
  const { p, b, send, edit, build, release, title } = start()
  const old = title(head(b).graph, 'refund')!
  send({ op: 'question', branch: ref(b), item: 'refund', body: 'Sure?' })
  send({ op: 'answer', branch: ref(b), question: head(b).questions[0].id, answer: 'Yes' })
  const c = build()
  edit('refund', { title: 'Later' })
  edit('refund', { title: old })
  assert.equal(head(b).questions[0].answer, undefined)
  assert.equal(c.stale, false)
  const twin = structuredClone(p)
  release()
  assert.equal(p.releases.length, 1)
  // The question that was opened again is not lost.
  assert.deepEqual([b.state, head(b).questions.map((q) => q.answer)], ['open', [undefined]])
  // Answered again, it does not stop the candidate that has an answer already.
  const [draft] = twin.branches
  const question = head(draft).questions[0].id
  apply(twin, { op: 'answer', branch: ref(draft), question, answer: 'Still yes' }, owner)
  assert.equal(twin.candidates[0].stale, false)
})
test('a question about an own edit of a disputed item holds nothing, also after its removal', () => {
  const { a, b, send, edit, build, ask, release, open } = pair()
  edit('client', { title: 'From A' }, a)
  edit('goal', { title: 'From B' }, b)
  const c = build([a, b])
  edit('client', { title: 'Later B' }, b)
  ask('client')
  send({ op: 'save', branch: ref(b), items: [], remove: ['client'], note: 'Remove' })
  assert.equal(c.stale, false)
  release()
  assert.ok(open(b).some((q) => q.item === 'client'))
})
