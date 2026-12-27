import assert from 'node:assert/strict'
import test from 'node:test'
import { diff, uid, type Graph, type Item } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import {
  action,
  answersOf,
  questionsIn,
  apply,
  head,
  initialize,
  laterWork,
  ref,
  releaseGraph,
  type Agent,
  type Branch,
  type Candidate,
  type Project,
  issuesOf,
} from '../src/workflow.ts'
import { publish } from './released.ts'
import { Store } from '../src/store.ts'
import { historyBundle, importHistory, packHistory, verifyHistory } from '../src/transfer.ts'

const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
// With a term that nothing else needs, so it can be planned alone.
const graph = () => [...studio(), term('idea')]
const start = () => {
  const p = initialize('Test', graph(), owner)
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
  items: [{ ...graph().find((n) => n.id === 'idea')!, ...(later && { later }) }],
  replace: ['idea'],
  note: 'Plan',
})
const waiting = () => {
  const s = start()
  const { p, b, send, build, release } = s
  send({ op: 'question', branch: ref(b), item: 'idea', body: 'Later?' })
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
  send({ op: 'question', branch: ref(b), item: 'idea', body: 'And this?' })
  assert.equal(d.stale, false)
  release()
  // It goes along with the release, like one that was there before.
  assert.deepEqual([b.state, open(branch('D'))], ['released', 1])
})
test('a question and its answer about an old wording while the owner reads are not lost', () => {
  const { p, send, edit, build, release, open } = pair()
  edit('idea', { later: true }, p.branches[1])
  build([p.branches[1]])
  release()
  const [a, b] = ['C', 'D'].map((name) => {
    send({ op: 'branch', base: 2, name })
    return p.branches.at(-1)!
  })
  edit('goal', { title: 'New goal' }, a)
  edit('idea', { title: 'New wording' }, b)
  const c = build([a, b])
  send({ op: 'question', branch: ref(a), item: 'idea', body: 'Which one?' })
  send({ op: 'answer', branch: ref(a), question: open(a)[0].id, answer: 'For the old wording' })
  assert.equal(c.stale, false)
  // The owner sees it before the approval, as the release will keep it.
  assert.deepEqual(
    questionsIn(p, c).map((q) => [q.body, q.answer]),
    [['Which one?', undefined]],
  )
  release()
  send({ op: 'branch', base: 3, name: 'E' })
  const next = p.branches.at(-1)!
  send({ op: 'patch', branch: ref(next), item: 'idea', clear: ['later'], fields: {}, note: 'Now' })
  assert.equal(build([next]).issues[0].message, 'Question for owner · Which one?')
})
test('an answer that came while the owner was reading stays in the report, the release and its file', () => {
  for (const early of [true, false]) {
    const { p, a, send, edit, build, release, open } = pair()
    edit('idea', { later: true }, a)
    const ask = () => send({ op: 'question', branch: ref(a), item: 'idea', body: 'Who pays?' })
    if (early) ask()
    const c = build([a])
    if (!early) ask()
    send({ op: 'answer', branch: ref(a), question: open(a)[0].id, answer: 'The studio' })
    // A later edit asks again in the draft, and the answer holds for the candidate.
    edit('idea', { title: 'Other' }, a)
    const report = () => questionsIn(p, c).map((q) => [q.body, q.answer])
    assert.deepEqual(report(), [['Who pays?', 'The studio']])
    release()
    assert.deepEqual(report(), [['Who pays?', 'The studio']])
    assert.equal(open(a).length, 1)
    const file = historyBundle(p).contents.releases.at(-1)!
    assert.deepEqual(
      file.questions!.map((q) => [q.body, q.answer]),
      [['Who pays?', 'The studio']],
    )
    assert.equal(transfer(p).releases.at(-1)!.questions![0].answer, 'The studio')
  }
})
test('a release approved under earlier rules shows the answer that counted then', () => {
  const { p, a, b, send, edit, build, release, open } = pair()
  edit('idea', { later: true }, a)
  send({ op: 'question', branch: ref(a), item: 'idea', body: 'Who pays?' })
  send({ op: 'answer', branch: ref(a), question: open(a)[0].id, answer: 'The studio' })
  edit('idea', { text: 'Other text' }, b)
  const c = build([a, b])
  release()
  const shown = () => questionsIn(p, c).map((q) => q.answer)
  assert.deepEqual(shown(), [undefined])
  // Such a release has no record of the question, because it counted as answered.
  delete p.releases.at(-1)!.questions
  assert.deepEqual(shown(), ['The studio'])
})
test('the remark is right also if a draft has the item but not its question', () => {
  const { a, b, send, edit, build, open } = pair()
  send({ op: 'question', branch: ref(a), item: 'idea', body: 'Who pays?' })
  send({ op: 'answer', branch: ref(a), question: open(a)[0].id, answer: 'The studio' })
  edit('goal', { title: 'New goal' }, a)
  edit('idea', { title: 'New title' }, b)
  assert.match(build([a, b]).issues[0].message, /one draft with this question/)
  edit('idea', { title: 'New title' }, a)
  send({ op: 'answer', branch: ref(a), question: open(a)[0].id, answer: 'The studio' })
  assert.deepEqual(build([a, b]).issues, [])
})
test('a draft that goes on shows an older question about a wording that is back', () => {
  const { p, send, edit, build, release, branch, answer } = waiting()
  const old = releaseGraph(p).find((n) => n.id === 'idea')!.title
  const a = branch('A')
  edit('idea', { title: 'New wording' }, a)
  answer(a)
  build([a])
  release()
  const b = branch('B')
  assert.equal(head(b).questions.length, 0)
  edit('goal', { title: 'New goal' }, b)
  const c = branch('C')
  edit('idea', { title: old }, c)
  build([b, c])
  edit('client', { title: 'Later' }, b)
  release()
  assert.equal(b.state, 'open')
  assert.deepEqual(
    head(b).questions.map((q) => [q.body, q.answer]),
    [['Later?', undefined]],
  )
  // Built again with edits of two drafts, it says how to answer.
  const [d, e] = [branch('D'), branch('E')]
  send({ op: 'patch', branch: ref(d), item: 'idea', clear: ['later'], fields: {}, note: 'Now' })
  edit('idea', { text: 'Other text' }, e)
  assert.match(
    build([d, e]).issues[0].message,
    /^No answer to this question is about the item as it is here/,
  )
})
test('a waiting question moves with the history of a project', () => {
  const { p } = waiting()
  const history = historyBundle(p)
  const { releases, drafts } = history.contents
  assert.deepEqual(releases[0].questions, [{ item: 'idea', body: 'Later?' }])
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
  send({ op: 'patch', branch: ref(a), item: 'idea', fields: { later: true }, note: 'Later' })
  for (let i = 0; i < 2; i++) send({ op: 'question', branch: ref(a), item: 'idea', body: 'Sure?' })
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
  edit('idea', { title: 'Another refund' }, b)
  assert.deepEqual(build([a, b]).issues, [])
  release()
  assert.equal(open(branch('C')), 1)
  const c = p.branches.at(-1)!
  send({ op: 'patch', branch: ref(c), item: 'idea', clear: ['later'], fields: {}, note: 'Now' })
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
  edit('idea', { title: 'Another refund' }, a)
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
test('a removed item comes back with its open question, by an edit or a restored version', () => {
  const x = { ...term('x'), later: true }
  for (const how of ['release', 'edit'])
    for (const copied of [false, true]) {
      let p = initialize('Test', studio(), owner)
      const send = (y: object) => apply(p, action.parse(y), owner)
      const branch = (from?: number) => {
        if (copied) p = transfer(p)
        send({ op: 'branch', base: p.releases.length, name: 'Next', ...(from && { from }) })
        return p.branches.at(-1)!
      }
      const build = (b: Branch) => {
        send({ op: 'build', name: 'V', base: p.releases.length, branches: [ref(b)] })
        return p.candidates.at(-1)!
      }
      const next = (b: Branch) => {
        const c = build(b)
        assert.deepEqual(c.issues, [])
        publish(p, c, owner, uid(), Date.now())
      }
      next(p.branches[0])
      const b = branch()
      send({ op: 'save', branch: ref(b), items: [x], note: 'Plan' })
      send({ op: 'question', branch: ref(b), item: 'x', body: 'Which one?' })
      next(b)
      if (how === 'release') next(branch(1))
      else {
        const c = branch()
        send({ op: 'save', branch: ref(c), items: [], remove: ['x'], note: 'Remove' })
        const { questions } = head(c)
        const answer = { op: 'answer', branch: ref(c), question: questions[0].id, answer: 'Yes' }
        assert.throws(() => send(answer), /was removed/)
        next(c)
      }
      // The first way restores the version, the second one writes the item again.
      const blocked = (b: Branch) =>
        assert.deepEqual(
          build(b).issues.map((i) => i.message),
          ['Question for owner · Which one?'],
        )
      const old = branch(2)
      send({ op: 'patch', branch: ref(old), item: 'x', clear: ['later'], fields: {}, note: 'Now' })
      blocked(old)
      const hand = branch()
      send({ op: 'save', branch: ref(hand), items: [term('x')], note: 'Again' })
      blocked(hand)
    }
})
test('a draft without the question of its release cannot be released past it', () => {
  // By putting drafts together, and from a file that somebody changed.
  const { p, send, branch, build } = waiting()
  const [a, b] = [branch('A'), branch('B')]
  for (const x of [a, b]) send({ op: 'save', branch: ref(x), items: [term('new')], note: 'Add' })
  send({ op: 'consolidate', branch: ref(a), sources: [ref(b)] })
  send({ op: 'archive', branch: ref(b) })
  assert.equal(head(b).questions.length, 1)
  head(b).questions = []
  const c = build([b])
  assert.deepEqual(c.issues, [])
  publish(p, c, owner, uid(), Date.now())
  assert.equal(p.releases.at(-1)!.questions!.length, 1)
  const last = branch('C')
  const { contents } = historyBundle(p)
  const draft = contents.drafts.find((d) => d.name === 'C')!
  draft.versions[0].questions = []
  const store = new Store(':memory:')
  store.run("INSERT INTO users VALUES('u','owner','none',NULL)")
  const history = packHistory(contents)
  const copy = store.read(importHistory(store, 'u', { name: 'Copy', history }).id)
  store.db.close()
  const same = copy.branches.find((x) => x.name === 'C')!
  assert.equal(head(same).questions.length, head(last).questions.length)
  apply(copy, action.parse({ ...plan(undefined), branch: ref(same) }), owner)
  apply(copy, action.parse({ op: 'build', name: 'V', base: 2, branches: [ref(same)] }), owner)
  assert.equal(copy.candidates.at(-1)!.issues.length, 1)
})
test('a copy keeps a late answer and one question over the versions of a draft', () => {
  const { p, send, edit, build, release, branch, answer } = waiting()
  const [a, b] = [branch('A'), branch('B')]
  edit('goal', { title: 'New goal' }, a)
  build([a])
  answer(a)
  release()
  send({ op: 'question', branch: ref(b), item: 'goal', body: 'Sure?' })
  edit('client', { title: 'New client' }, b)
  const copy = transfer(p)
  const same = copy.branches.find((x) => x.name === 'B')!
  assert.equal(head(same).questions[1].id, same.versions.at(-2)!.questions[1].id)
  apply(copy, action.parse({ op: 'rebase', branch: ref(same), base: 2 }), owner)
  assert.deepEqual(
    head(same).questions.map((q) => q.answer),
    ['Yes', undefined],
  )
})
test('different answers of two branches to one question are all shown', () => {
  const { p, send, branch } = waiting()
  const [a, b] = [branch('A'), branch('B')]
  for (const [x, answer] of [
    [a, 'Yes'],
    [b, 'No'],
  ] as const)
    send({ op: 'answer', branch: ref(x), question: head(x).questions[0].id, answer })
  const [answers] = answersOf(p, [ref(a), ref(b)]).values()
  assert.deepEqual(
    answers.map(({ q }) => q.answer),
    ['Yes', 'No'],
  )
})
test('the same text in two branches stays two questions in a copy of the history', () => {
  const { p, a, b, send, edit, build } = pair()
  for (const x of [a, b]) send({ op: 'question', branch: ref(x), item: 'idea', body: 'Sure?' })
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
  const planned = /only questions about planned or removed items/
  refused((c) => (c.releases[0].questions![0].item = 'goal'), planned)
  refused(
    (c) => (c.releases[0].questions![0] = { item: 'nowhere', body: 'Later?', answer: 'Yes' }),
    planned,
  )
  refused(
    (c) => c.releases.push({ ...c.releases[0], number: 2, questions: undefined }),
    /loses an open question/,
  )
  refused((c) => (c.releases[0].questions![0].answer = '  '), /too_small|>=1/)
  refused((c) => (c.releases[0].questions![0].body = 'Other'), /differs/)
  refused((c) => c.releases[0].questions!.push(c.releases[0].questions![0]), /twice/)
})

// What the owner was asked and answered, kept next to the project by the test.
test('random planned items, edits, answers, releases and transfers: no open question goes away', () => {
  const seen = {
    ...{ released: 0, blocked: 0, settled: 0, late: 0, copied: 0, updated: 0 },
    ...{ removed: 0, restored: 0, again: 0, joined: 0, reopened: 0 },
    ...{ during: 0, drafts: 0, saved: 0 },
  }
  for (let seed = 1; seed <= 300; seed++) {
    const pick = random(seed * 104729)
    let p = initialize('Test', studio(), owner)
    const send = (x: object) => apply(p, action.parse(x), owner)
    const item = (g: Graph, id: string) => g.find((n) => n.id === id)
    const wording = (n?: Item) => (n ? JSON.stringify([n.title, n.links]) : '')
    const full = (n?: Item) => (n ? wording(n) + !!n.later : '')
    const ids = ['x', 'y']
    const items = ids.map((id) => ({ ...term(id), later: true }))
    send({ op: 'save', branch: ref(p.branches[0]), items, note: 'Add' })
    send({ op: 'build', name: 'V', base: 0, branches: [ref(p.branches[0])] })
    publish(p, p.candidates[0], owner, uid(), Date.now())
    // Answers with the branch and the item as the owner saw it, then what the
    // releases left open and what they answered.
    let answers: { id: string; branch: string; item: string; rev: number; answer: string }[] = []
    let open: { id: string; item: string; body: string }[] = []
    let left: { id: string; item: string; body: string; wording: string }[] = []
    let closed: { id: string; wording: string }[] = []
    const frozen: string[] = []
    let number = 0
    // The questions that this version has to ask, by the rules of PL1.
    const due = (g: Graph, names: string[], asked: typeof open) => {
      const again = left.filter(
        (q) =>
          item(g, q.item) &&
          q.wording === wording(item(g, q.item)) &&
          !closed.some((k) => k.id === q.id && k.wording === q.wording),
      )
      if (again.some((q) => !open.some((k) => k.id === q.id))) seen.again++
      const all = new Map([...asked, ...open, ...again].map((q) => [q.id, q]))
      return [...all.values()].filter((q) => {
        const now = item(g, q.item)
        const own = answers.filter((k) => k.id === q.id && names.includes(k.branch))
        // An update brings the answer of a release about the same wording.
        if (closed.some((k) => k.id === q.id && k.wording === wording(now))) return false
        return !now || !own.some((k) => k.item === full(now))
      })
    }
    let at = ''
    const copy = () => {
      const lists = () => [
        ...p.releases.map((r) => r.questions ?? []),
        ...p.branches.flatMap((x) => (x.state === 'released' ? [] : x.versions.map((v) => v.questions))),
      ]
      const old = lists()
      p = transfer(p)
      const moved = new Map<string, string>()
      for (const [i, list] of lists().entries()) {
        assert.deepEqual(
          list.map((q) => [q.item, q.body, q.answer]),
          old[i].map((q) => [q.item, q.body, q.answer]),
          at,
        )
        // One question stays one, and two stay two.
        for (const [k, q] of list.entries()) {
          const known = moved.get(old[i][k].id)
          assert.ok(!known || known === q.id, at + ': one question became two')
          moved.set(old[i][k].id, q.id)
        }
      }
      assert.equal(new Set(moved.values()).size, moved.size, at + ': two questions became one')
      const move = <T extends { id: string }>(list: T[]) =>
        list.flatMap((q) => (moved.has(q.id) ? [{ ...q, id: moved.get(q.id)! }] : []))
      answers = move(answers)
      open = move(open)
      left = move(left)
      closed = move(closed)
      frozen.length = 0
      seen.copied++
    }
    for (let step = 0; step < 32; step++) {
      at = 'seed ' + seed + ' step ' + step
      const active = () => p.branches.filter((b) => b.state === 'open')
      const create = (from?: number) => {
        const name = 'N' + ++number
        send({ op: 'branch', base: p.releases.length, name, ...(from && { from }) })
        return p.branches.at(-1)!
      }
      const reply = (b: Branch) => {
        for (const q of head(b).questions.filter((q) => !q.answer && pick(3))) {
          const now = item(head(b).graph, q.item)
          if (!now) continue
          const answer = 'Yes ' + answers.length
          send({ op: 'answer', branch: ref(b), question: q.id, answer })
          answers.push({ id: q.id, branch: b.name, item: full(now), rev: b.versions.length, answer })
        }
      }
      if (active().length < 3) {
        // Sometimes from an older version, with other items and wordings.
        const from = pick(3) ? undefined : 1 + pick(p.releases.length)
        const b = create(from)
        if (from && from < p.releases.length) seen.restored++
        for (const q of due(head(b).graph, [], []))
          assert.ok(
            head(b).questions.some((k) => k.id === q.id),
            at + ': the draft hides a question',
          )
      }
      const b = active()[pick(active().length)]
      const what = pick(17)
      const id = ids[pick(2)]
      const n = item(head(b).graph, id)
      if (what < 2 && n)
        // Few texts, so that different questions often look the same.
        send({ op: 'question', branch: ref(b), item: id, body: pick(2) ? 'Sure?' : 'Later?' })
      else if (what < 4 && n) {
        const title = 'Title ' + pick(2)
        send({ op: 'patch', branch: ref(b), item: id, fields: { title }, note: 'Edit' })
      } else if (what === 4 && n)
        send({
          op: 'patch',
          branch: ref(b),
          item: id,
          ...(n.later ? { fields: {}, clear: ['later'] } : { fields: { later: true } }),
          note: 'Plan',
        })
      else if (what < 5 || (what === 5 && !n)) {
        const again = { ...term(id), title: 'Title ' + pick(2), later: true }
        send({ op: 'save', branch: ref(b), items: [again], note: 'Again' })
      } else if (what === 5) {
        send({ op: 'save', branch: ref(b), items: [], remove: [id], note: 'Remove' })
        seen.removed++
      } else if (what < 8) {
        reply(b)
      } else if (what === 8) {
        try {
          send({ op: 'rebase', branch: ref(b), base: p.releases.length })
          seen.updated++
        } catch {
          // A conflict or no newer release.
        }
      } else if (what === 9) {
        send({ op: 'archive', branch: ref(b) })
        const old = p.branches.filter((x) => x.state === 'archived')
        send({ op: 'archive', branch: ref(old[pick(old.length)]) })
        seen.reopened++
      } else if (what === 10) {
        const pair = [create(), create()]
        const items = [term('extra' + number)]
        for (const x of pair) send({ op: 'save', branch: ref(x), items, note: 'Add' })
        send({ op: 'consolidate', branch: ref(pair[0]), sources: [ref(pair[1])] })
        send({ op: 'archive', branch: ref(pair[1]) })
        // One of them is enough to go on with.
        send({ op: 'archive', branch: ref(pair[pick(2)]) })
        seen.joined++
      } else if (what < 14) {
        const chosen = active().filter((x) => x.base === p.releases.length && (x === b || !pick(3)))
        if (!chosen.length) chosen.push(create(pick(2) ? undefined : 1 + pick(p.releases.length)))
        // Often with another wording and the answers about it.
        if (chosen.length && !pick(3)) {
          const [x] = chosen
          const title = 'Title ' + pick(2)
          if (item(head(x).graph, id))
            send({ op: 'patch', branch: ref(x), item: id, fields: { title }, note: 'Edit' })
          reply(x)
        }
        const title = 'Goal ' + step
        // Something to release, so that it is not refused as unchanged.
        if (chosen.length)
          send({ op: 'patch', branch: ref(chosen[0]), item: 'goal', fields: { title }, note: 'Goal' })
        try {
          send({ op: 'build', name: 'V', base: p.releases.length, branches: chosen.map(ref) })
        } catch {
          continue
        }
        const c = p.candidates.at(-1)!
        if (c.issues.length) seen.blocked++
        // The same in a copy of the project.
        if (!pick(3)) {
          const twin = transfer(p)
          const same = chosen.map((x) => ref(twin.branches.find((y) => y.name === x.name)!))
          apply(
            twin,
            action.parse({ op: 'build', name: 'V', base: p.releases.length, branches: same }),
            owner,
          )
          assert.deepEqual(
            twin.candidates
              .at(-1)!
              .issues.map((i) => i.message)
              .sort(),
            c.issues.map((i) => i.message).sort(),
            at,
          )
        }
      } else if (what < 16) {
        // The releases are below.
      } else {
        copy()
      }
      // Often at once, and sometimes after later work.
      if (what > 10 && what < 16 && pick(4)) {
        const c = p.candidates.findLast((c) => !c.published)
        if (!c) continue
        const parts = c.refs.map((r) => p.branches.find((x) => x.id === r.id)!)
        const asked = parts.flatMap((x, i) => x.versions[c.refs[i].rev - 1].questions)
        const names = parts.map((x) => x.name)
        // Edits, questions and answers while the owner is reading.
        for (const x of parts) {
          if (x.state !== 'open' || pick(3)) continue
          const title = 'Title ' + pick(2)
          if (!item(head(x).graph, id) && pick(3)) {
            const again = { ...term(id), title, later: true }
            send({ op: 'save', branch: ref(x), items: [again], note: 'Again' })
          }
          const there = !!item(head(x).graph, id)
          if (there && !pick(3))
            send({ op: 'patch', branch: ref(x), item: id, fields: { title }, note: 'Later' })
          if (there && pick(2)) send({ op: 'question', branch: ref(x), item: id, body: 'While reading?' })
          reply(x)
        }
        const during = parts.flatMap((x, i) => {
          const old = x.versions[c.refs[i].rev - 1].graph
          return head(x).questions.flatMap((q) =>
            asked.some((k) => k.id === q.id)
              ? []
              : [{ q, x, own: !item(old, q.item) && !item(c.graph, q.item) }],
          )
        })
        const known = [...asked, ...during.flatMap((k) => (k.own ? [] : [k.q]))]
        const expected = due(c.graph, names, known)
        const report = () => [
          questionsIn(p, c).map((q) => [q.id, q.body, q.answer]),
          [...answersOf(p, c.refs, c)].map(([id, list]) => [id, list.map((k) => k.q.answer)]),
        ]
        const shown = report()
        try {
          publish(p, c, owner, uid(), Date.now())
        } catch {
          continue
        }
        seen.released++
        const kept = p.releases.at(-1)!.questions ?? []
        // The approval takes nothing out of the report.
        assert.deepEqual(report(), shown, at)
        for (const k of answers) {
          const i = names.indexOf(k.branch)
          const now = item(c.graph, known.find((q) => q.id === k.id)?.item ?? '')
          if (i < 0 || k.rev <= c.refs[i].rev || !now?.later) continue
          const given = answersOf(p, c.refs, c).get(k.id)
          assert.ok(
            given?.some((x) => x.q.answer === k.answer),
            at + ': an answer went away',
          )
          if (k.item !== full(now)) continue
          // The release and so its file have an answer about this wording.
          const saved = kept.find((q) => q.id === k.id)
          const early = asked.some((q) => q.id === k.id && q.answer)
          assert.ok(saved?.answer || early, at + ': the release lost an answer')
          seen.saved++
        }
        const before = open
        open = kept.filter((q) => !q.answer)
        for (const q of expected) {
          const now = item(c.graph, q.item)
          // One about a later edit of something built goes on in its draft (GO1).
          const draft = during.find((k) => k.q.id === q.id)?.x
          if (now && !now.later && draft?.state === 'open') {
            const same = head(draft).questions.find((k) => k.id === q.id)!
            const mine = item(head(draft).graph, q.item)
            const reply = (k: (typeof answers)[number]) =>
              k.id === q.id && k.branch === draft.name && k.item === full(mine)
            assert.ok(!same.answer || answers.some(reply), at + ': an answer about another wording')
            continue
          }
          assert.ok(!now || now.later, at + ': approved without an answer')
          assert.ok(
            open.some((k) => k.id === q.id),
            at + ': a question went away',
          )
        }
        // One about an item that only the draft has goes on with it.
        for (const { q, x, own } of during) {
          const goesOn = x.state === 'open' && head(x).questions.some((k) => k.id === q.id)
          assert.ok(!own || goesOn, at + ': a question of the draft went away')
          seen[own ? 'drafts' : 'during']++
        }
        for (const q of [...before, ...known]) {
          if (open.some((k) => k.id === q.id)) continue
          closed.push({ id: q.id, wording: wording(item(c.graph, q.item)) })
          seen.settled++
        }
        seen.late += kept.filter((q) => q.answer && !asked.some((k) => k.id === q.id && k.answer)).length
        left.push(...open.map((q) => ({ ...q, wording: wording(item(c.graph, q.item)) })))
      }
      // Nothing that happens later changes a release.
      for (const [i, r] of p.releases.entries()) {
        const text = JSON.stringify(r)
        assert.equal((frozen[i] ??= text), text, at)
      }
    }
  }
  assert.ok(
    Object.values(seen).every((n) => n > 4),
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
  // The owner answers again with all edits in one draft, or after the other release.
  for (const how of ['one draft', 'one after another']) {
    const { p, a, b, send, edit, build, release, open } = pair()
    const answer = () => send({ op: 'answer', branch: ref(b), question: open(b)[0].id, answer: 'Yes' })
    send({ op: 'question', branch: ref(b), item: 'goal', body: 'Sure?' })
    answer()
    edit('goal', { title: 'From A' }, a)
    edit('client', { title: 'From B' }, b)
    const held = build([a, b])
    const { message } = held.issues[0]
    assert.match(message, /^No answer to this question is about the item as it is here.* · Sure\?$/)
    // A candidate built before this wording shows the remark once, in the new words.
    held.issues[0].message =
      'No draft has this item as it is here, so its question has no answer yet. Make all its edits in one draft and answer there · Sure?'
    assert.deepEqual(
      issuesOf(held, p).map((i) => i.message),
      [message],
    )
    if (how === 'one draft') {
      edit('goal', { title: 'From A' }, b)
      answer()
      assert.deepEqual(build([a, b]).issues, [])
    } else {
      build([a])
      release()
      send({ op: 'rebase', branch: ref(b), base: 2 })
      assert.equal(open(b).length, 1)
      answer()
      assert.deepEqual(build([b]).issues, [])
    }
    release()
  }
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
      const there = (q: { item: string }) => head(b).graph.some((n) => n.id === q.item)
      for (const q of head(b).questions.filter((q) => !q.answer && there(q)))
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
    // Questions about items that the version removed wait in every draft.
    const kept = new Set(p.releases.at(-1)!.questions?.map((q) => q.id))
    for (const x of before) {
      const { b, pinned, prev } = x
      const next = b.state === 'released' ? { graph: c.graph, questions: [] } : head(b)
      const fresh = next.questions.filter(
        (q) => !kept.has(q.id) && !prev.questions.some((k) => k.id === q.id),
      )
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
        if (b.state === 'released') {
          // The question about a removed item waits with the release.
          const waits = p.releases.at(-1)!.questions?.some((k) => k.id === q.id && !k.answer)
          assert.ok(q.answer || waits, at + ': a question went away')
        } else if (q.answer) {
          assert.equal(!!next.questions.find((k) => k.id === q.id)!.answer, same, at)
          seen[same ? 'kept' : 'reopened']++
        }
      }
    }
  }
  assert.ok(
    Object.values(seen).every((n) => n > 2),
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
