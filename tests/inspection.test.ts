import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { earlierRubrics, type Probe, type Verdict } from '../src/inspection.ts'
import { uid, type Item, type Problem } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { hash, Store } from '../src/store.ts'
import {
  initialize,
  action,
  apply,
  blocked,
  head,
  ref,
  ready,
  preparation,
  semanticPlan,
  type Project,
} from '../src/workflow.ts'
import { publish, unmixed } from './released.ts'
import { routing } from '../src/providers.ts'
import { allowance, evaluateModel, setPolicy } from '../src/integrations.ts'
import { inspect } from '../src/inspect-api.ts'
import { availableModels } from '../src/catalog.ts'
import { infer } from '../src/inference.ts'
import {
  inspectionPlan,
  inspectionStatus,
  inspectionRubric,
  questionMark,
  batch,
  evaluated,
  judge,
} from '../src/inspection.ts'
import { decode } from '../src/decision.ts'
import { askAll, control, markOf, outcome, packetsOf, planOf } from '../scripts/checks.ts'
import { semanticReview } from '../src/carry.ts'
import { sha256 } from '../src/sha256.ts'
import { owner, decision, draft, assign, simulated } from './decision-fixture.ts'

function setup(t: TestContext, max = 2) {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  store.run('INSERT INTO users(id,name,password) VALUES(?,?,?)', owner.user, owner.name, 'dummy')
  store.run('INSERT INTO platform(singleton,owner) VALUES(1,?)', owner.user)
  const change = assign(store)
  const limits = [
    { ...decision, limit: max },
    { ...draft, limit: 1 },
  ]
  change({ op: 'daily', limits })
  const p = initialize('Studio', studio(), owner)
  store.save(p)
  const read = () => store.read(p.id)
  const tasks = routing(store).tasks
  function request(p: Project = read()) {
    const b = p.branches[0],
      c = p.candidates.at(-1)
    const subject = c ?? head(b)
    const plan = inspectionPlan([], subject.graph)
    const task = routing(store).tasks.decision!
    const status = inspectionStatus(plan, subject)
    const packet = batch(plan, status.next, task.provider)
    return {
      intent: uid(),
      user: owner.user,
      consent: true,
      routeKey: routing(store).tasks.decision!.key,
      disclosure: hash(JSON.stringify(packet)),
      type: c ? 'candidate' : 'branch',
      id: c?.id ?? b.id,
      revision: c?.review ?? ref(b).rev,
      round: subject.rounds?.length ?? 0,
    }
  }
  const review = (body: object = request()) => inspect(store, p.id, () => owner, body)
  return { store, p, read, change, limits, request, tasks, review }
}
function fake(_url: URL, opts: RequestInit) {
  return Promise.resolve(Response.json(simulated(JSON.parse(String(opts.body)).questions)))
}
function build(p: Project) {
  apply(p, { op: 'build', base: 0, name: 'Test', branches: [ref(p.branches[0])] }, owner)
  return p.candidates.at(-1)!
}

test('BAAG asks exactly what the control set was answered with, and finds what was measured', () => {
  const recorded = control()
  // Another word of a question, another limit of a call or another model needs new answers:
  // see scripts/checks.ts.
  assert.equal(recorded.model, evaluated.model)
  assert.equal(recorded.asked, markOf(planOf(recorded.cases)))
  assert.deepEqual(
    outcome(recorded).map((o) => [o.kind, o.problems, o.missed.length, o.fine, o.wrong.length]),
    [
      ['agreement', 89, 12, 44, 1],
      ['table', 46, 1, 56, 2],
      ['failure', 51, 13, 51, 4],
    ],
  )
})

test('the control set can be asked of Gemini, as the studio asks it', async (t) => {
  const { cases, chances } = control()
  const calls: { url: string; key: string | null; body: any }[] = []
  t.mock.method(console, 'error', () => {})
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    calls.push({ url: String(url), key: new Headers(init.headers).get('x-goog-api-key'), body })
    const answers = Object.entries<any>(body.questions).map(([name, { type, criteria }]) => {
      assert.equal(type, 'choice')
      const [alarm, ...rest] = Object.keys(criteria).sort(
        (a, b) => Number(['true', 'missing'].includes(b)) - Number(['true', 'missing'].includes(a)),
      )
      const chance = chances[name] / 100
      const others = rest.map((other, i) => [other, i ? 0 : 1 - chance])
      const probabilities = Object.fromEntries([[alarm, chance], ...others])
      return [name, { type, choice: chance >= 0.5 ? alarm : rest[0], probabilities }]
    })
    return Response.json({ answers: Object.fromEntries(answers) })
  })
  assert.deepEqual(await askAll(cases, 'gemini', 'gemini-decision-2', 'key'), chances)
  const url = 'https://generativelanguage.googleapis.com/v1beta/decisions'
  assert.deepEqual(
    calls,
    packetsOf(planOf(cases), 'gemini').map(({ state, questions }) => ({
      ...{ url, key: 'key' },
      body: { model: 'gemini-decision-2', input: JSON.stringify(state), questions },
    })),
  )
})

test('the control set does not try a refused key again, but waits for a busy provider', async (t) => {
  t.mock.method(console, 'error', () => {})
  t.mock.method(globalThis, 'setTimeout', (done: () => void) => void queueMicrotask(done))
  const ask = async (status: number) => {
    const fetched = t.mock.method(globalThis, 'fetch', async () => new Response('', { status }))
    await assert.rejects(askAll(control().cases, 'jev', 'jev-1.16.0', 'key'))
    fetched.mock.restore()
    return fetched.mock.callCount()
  }
  assert.deepEqual([await ask(401), await ask(429), await ask(503)], [1, 3, 3])
})

test('a pair is asked about as a whole, about what is new and about what held before', () => {
  const item = { context: '', source: '', kind: 'rule' as const, links: [] }
  const free: Item = { ...item, id: 'a', title: 'Cancel', text: 'Free until 12 h before. By phone.' }
  const late: Item = {
    ...{ ...item, id: 'b', title: 'Late', text: 'No refund after 12 h.' },
    links: [{ type: 'uses', to: 'a' }],
  }
  const moved = { ...free, text: 'Free until 3 h before. By phone.' }
  const plan = inspectionPlan([free, late], [moved, late])
  assert.deepEqual(
    plan.checks.map((c) => [c.kind, c.item, c.other, c.changes]),
    [
      [
        'agreement',
        'a',
        'b',
        [
          {
            ...{ of: 'a', title: 'Cancel', fresh: false },
            ...{ now: 'Free until 3 h before.', gone: 'Free until 12 h before.' },
          },
        ],
      ],
    ],
  )
  const { questions, state } = batch(plan, [0])
  assert.deepEqual(Object.keys(questions), ['q0', 'q0_part_a', 'q0_stale_a'])
  assert.doesNotMatch(JSON.stringify(state), /Free|refund/)
  const evidence = Object.values(questions).map((q) => (q.instructions as { evidence: object }).evidence)
  const other_requirement = 'Late\nNo refund after 12 h.'
  assert.deepEqual(evidence, [
    { first: 'Cancel\nFree until 3 h before. By phone.', second: other_requirement },
    { passage_from: 'Cancel', passage: 'Free until 3 h before.', other_requirement },
    {
      ...{ changed_requirement: 'Cancel', before: 'Free until 12 h before.' },
      ...{ after: 'Free until 3 h before.', other_requirement },
    },
  ])
  // A new item says nothing about before, and one that lost a sentence has nothing new.
  const added = inspectionPlan([free], [free, late])
  assert.deepEqual(Object.keys(batch(added, [0]).questions), ['q0', 'q0_part_b'])
  const shorter = inspectionPlan([free, late], [{ ...free, text: 'By phone.' }, late])
  assert.deepEqual(Object.keys(batch(shorter, [0]).questions), ['q0', 'q0_stale_a'])
  // A reference in the text is a link, too, and one pair is one check.
  const named = { ...late, text: 'See [Cancel](#item=a).' }
  assert.equal(inspectionPlan([], [free, named]).checks.length, 1)
  assert.equal(inspectionPlan([], [free, { ...named, links: [] }]).checks.length, 1)
  assert.equal(
    inspectionPlan([], [free, { ...late, links: [{ type: 'ref', to: 'a' }] }]).checks.length,
    0,
  )
  // Two very long texts are compared once, as a whole.
  const long = 'Text. '.repeat(4500)
  const both = inspectionPlan(
    [],
    [
      { ...free, text: 'A ' + long },
      { ...late, text: 'B ' + long },
    ],
  )
  assert.deepEqual(Object.keys(batch(both, [0]).questions), ['q0'])
  assert.equal(inspectionStatus(both, {}).oversized, 0)
  assert.equal(inspectionStatus(both, {}).results[0].fewer, true)
  // If one change still fits, only the other one is left out.
  const half = 'Text. '.repeat(2000)
  const some = inspectionPlan(
    [],
    [
      { ...free, text: 'A ' + half },
      { ...late, text: 'B ' + half },
    ],
  )
  assert.deepEqual(Object.keys(batch(some, [0]).questions), ['q0', 'q0_part_a'])
  assert.equal(inspectionStatus(some, {}).results[0].fewer, true)
  // A person sees both changes all the same.
  assert.deepEqual(
    some.checks[0].shown!.map((c) => c.of),
    ['a', 'b'],
  )
  // A long text that is gone cannot be asked about, and this is said too.
  const cut = inspectionPlan([{ ...free, text: 'A ' + 'Text. '.repeat(11000) }, late], [free, late])
  assert.deepEqual(Object.keys(batch(cut, [0]).questions), ['q0'])
  assert.equal(inspectionStatus(cut, {}).results[0].fewer, true)
  assert.equal(inspectionStatus(plan, {}).results[0].fewer, undefined)
})

test('a new title is a new sentence, and a table and a step show what changed too', () => {
  const item = { context: '', source: '', links: [] }
  const rule: Item = {
    ...{ ...item, id: 'r', kind: 'rule', title: 'Free until 2 h before', text: 'Call us.' },
    table: {
      unit: 'h',
      rows: [{ id: 'x', min: null, lower: false, max: null, upper: false, result: 'Free' }],
    },
  }
  const step: Item = {
    ...{ ...item, id: 's', kind: 'step', title: 'Cancel', text: 'Ask first. Then cancel.' },
    links: [{ type: 'applies', to: 'r' }],
  }
  const plan = inspectionPlan(
    [rule, step],
    [
      { ...rule, title: 'Free until 3 h before' },
      { ...step, text: 'Ask first. Then stop.' },
    ],
  )
  const by = (kind: string) => plan.checks.find((c) => c.kind === kind)!
  const title = { now: 'Free until 3 h before', gone: 'Free until 2 h before' }
  const { now, gone } = by('agreement').changes![0]
  assert.deepEqual({ now, gone }, title)
  assert.deepEqual(
    by('table').shown!.map(({ now, gone }) => ({ now, gone })),
    [title],
  )
  assert.deepEqual(
    by('failure').shown!.map(({ now, gone }) => ({ now, gone })),
    [{ now: 'Then stop.', gone: 'Then cancel.' }],
  )
  // Only shown to a person: the model is asked one question about each.
  for (const kind of ['table', 'failure']) {
    const { questions } = batch(plan, [plan.checks.indexOf(by(kind))])
    assert.equal(Object.keys(questions).length, 1)
    assert.doesNotMatch(JSON.stringify(questions), /2 h before|Then cancel/)
  }
})

test('a screen is not compared with the data that it shows, also if one names the other in its text', () => {
  const item = { context: '', source: '' }
  const data: Item = { ...item, id: 'o', kind: 'object', title: 'Visit', text: 'Has a time.', links: [] }
  const screen: Item = {
    ...{ ...item, id: 'e', kind: 'screen', title: 'Visits', text: 'Lists every [visit](#item=o).' },
    links: [{ type: 'shows', to: 'o' }],
  }
  assert.equal(inspectionPlan([], [data, screen]).checks.length, 0)
  const naming = { ...data, text: 'In the list of [visits](#item=e).' }
  assert.equal(inspectionPlan([], [naming, { ...screen, text: 'All visits.' }]).checks.length, 0)
  assert.equal(inspectionPlan([], [data, { ...screen, links: [] }]).checks.length, 1)
})

test('several weak signs together are a finding, and one strong sign alone is not', () => {
  const change = { of: 'a' as const, title: 'T', now: 'A', gone: 'B', fresh: false }
  const pair = { kind: 'agreement' as const, item: 'a', a: 'A', b: 'B', size: 2 }
  const checks: Probe[] = [
    { ...pair, changes: [change] },
    { ...pair, changes: [change, { ...change, of: 'b' }] },
    pair,
    { ...pair, kind: 'table' },
    { ...pair, kind: 'failure' },
  ]
  const plan = { ...planOf([]), checks }
  const of = (index: number, chances: Record<string, number>) => judge(plan, [index], chances)[0].verdict
  const three = (q0: number, q0_part_a: number, q0_stale_a: number) =>
    of(0, { q0, q0_part_a, q0_stale_a })
  assert.equal(three(0.43, 0.43, 0.43), 'conflict')
  assert.equal(three(0.42, 0.42, 0.42), 'consistent')
  assert.equal(three(0.8, 0.01, 0.02), 'consistent')
  assert.equal(three(0.3, 0.5, 0.6), 'conflict')
  // Of two changed texts the more alarming one counts.
  const two = { q1: 0.3, q1_part_a: 0.01, q1_stale_a: 0.01, q1_part_b: 0.5, q1_stale_b: 0.6 }
  assert.equal(of(1, two), 'conflict')
  assert.deepEqual([of(2, { q2: 0.43 }), of(2, { q2: 0.42 })], ['conflict', 'consistent'])
  assert.deepEqual([of(3, { q3: 0.87 }), of(3, { q3: 0.86 })], ['conflict', 'consistent'])
  assert.deepEqual([of(4, { q4: 0.45 }), of(4, { q4: 0.44 })], ['missing', 'covered'])
})

test('only a reply that answers exactly what was asked counts', () => {
  const plan = inspectionPlan([], studio())
  const packet = batch(plan, inspectionStatus(plan, {}).next)
  const good = simulated(packet.questions)
  const { chances } = decode(good, packet)
  assert.deepEqual(Object.keys(chances), Object.keys(packet.questions))
  assert.ok(Object.values(chances).every((n) => n === 1))
  const key = Object.keys(packet.questions).find((k) => packet.questions[k].type === 'choice')!
  const bad = (edit: (answers: Record<string, unknown>) => unknown) => {
    const { answers, model } = structuredClone(good)
    edit(answers)
    assert.throws(() => decode({ model, answers }, packet))
  }
  bad((a) => delete a.q0)
  bad((a) => (a.other = a.q0))
  bad((a) => (a.q0 = { type: 'noul', noul: 1.2 }))
  bad((a) => (a.q0 = a[key]))
  // The named answer is not the most likely one.
  const probabilities = { covered: 0.4, missing: 0.6, irrelevant: 0, uncertain: 0 }
  bad((a) => (a[key] = { type: 'choice', choice: 'covered', probabilities }))
  bad((a) => (a[key] = { type: 'choice', choice: 'missing', probabilities: { missing: 1 } }))
  const round = { model: 'test', provider: 'jev', author: 'A', time: 1, rubric: 'obsolete' }
  const answers = judge(plan, plan.order, decode(simulated(packetsOf(plan)[0].questions), packet).chances)
  assert.equal(inspectionStatus(plan, { rounds: [{ ...round, answers }] }).checked, 0)
  const big = { kind: 'table' as const, item: 'x', a: 'A', b: 'x'.repeat(60000), size: 60001 }
  const status = inspectionStatus({ ...plan, checks: [big], order: [0] }, {})
  assert.deepEqual([status.oversized, status.next, status.needsReview], [1, [], true])
})

test('private notes stay here, and a table goes along in the language of the project', () => {
  const before = studio(),
    after = structuredClone(before)
  const refund = after.find((i) => i.id === 'refund')!
  refund.text = 'A cancelled booking returns a credit at least three hours before the class.'
  refund.notes = [{ title: 'Internal', source: 'private', text: 'private attachment' }]
  const plan = inspectionPlan(before, after)
  assert.equal(plan.changed, 1)
  const tables = plan.checks.filter((c) => c.kind === 'table')
  assert.equal(tables.length, 1)
  assert.match(tables[0].a, /three hours/)
  assert.match(tables[0].b!, /^< 120 min \(= 2 h 0 min\) → .+\n≥ 120 min \(= 2 h 0 min\) → /)
  assert.match(inspectionPlan(before, after, { language: 'ru' }).checks[0].b!, /\(= 2 ч 0 мин\)/)
  assert.doesNotMatch(JSON.stringify(batch(plan, plan.order)), /private/)
})

test('owner-only consent is pinned to the route, actual packet, revision and round', async (t) => {
  const { store, p, request, review, read } = setup(t)
  const mock = t.mock.method(globalThis, 'fetch', fake)
  const r = request()
  for (const agent of [{ ...owner, channel: 'mcp' } as const, { ...owner, role: 'editor' } as const])
    await assert.rejects(
      inspect(store, p.id, () => agent, r),
      /owner/,
    )
  for (const [key, value] of Object.entries({
    user: 'other',
    routeKey: 'other',
    consent: false,
    revision: 2,
    round: 5,
    disclosure: 'other',
  }))
    await assert.rejects(review({ ...r, [key]: value }), (e: Problem) => !e.sent)
  await assert.rejects(review({ ...r, user: undefined }), /Reload the page/)
  assert.equal(allowance(store, p, decision).used, 0)
  const inProgress = review(r)
  await assert.rejects(review({ ...r, intent: uid() }))
  await inProgress
  await assert.rejects(review(r))
  assert.equal(mock.mock.callCount(), 1)
  const updated = read()
  const b = updated.branches[0]
  assert.equal(head(b).rounds?.length, 1)
  const c = build(updated)
  assert.deepEqual(c.rounds, head(b).rounds)
  const before = c.review
  store.save(updated)
  if (inspectionStatus(inspectionPlan([], c.graph), c).next.length) {
    await review()
    assert.equal(read().candidates[0].review, before + 1)
  }
  apply(
    updated,
    {
      op: 'save',
      branch: ref(b),
      items: [{ ...head(b).graph[0], title: 'New' }],
      remove: [],
      note: 'edit',
    },
    owner,
  )
  assert.equal(head(b).rounds, undefined)
  assert.equal(c.stale, false)
})

test('all remaining questions go in known calls, and a failed call loses only itself', async (t) => {
  const { store, p, request, review, read } = setup(t, 9)
  const base = { context: '', source: '', text: 'Text' }
  const steps = Array.from({ length: 140 }, (_, i): Item => {
    return { ...base, id: 'more' + i, kind: 'step', title: 'More ' + i, links: [] }
  })
  apply(p, { op: 'save', branch: ref(p.branches[0]), items: steps, remove: [], note: 'More' }, owner)
  store.save(p)
  const status = () => {
    const branch = head(read().branches[0])
    return inspectionStatus(semanticPlan(read(), branch, true), branch)
  }
  const { batches, total } = status()
  assert.ok(batches.length > 2)
  assert.equal(new Set(batches.flat()).size, total)
  const sent: string[][] = []
  let broken = false
  t.mock.method(globalThis, 'fetch', async (_url: URL, opts: RequestInit) => {
    const { questions } = JSON.parse(String(opts.body))
    sent.push(Object.keys(questions))
    if (broken) return Response.json({}, { status: 529 })
    const reply = simulated(questions)
    return Response.json(reply)
  })
  const first = request()
  const next = await review(first)
  assert.deepEqual([next.revision, next.round], [first.revision, 1])
  // What the owner saw before the run is what the later calls ask.
  assert.deepEqual(status().batches[0], batches[1])
  broken = true
  await assert.rejects(review(), (e: Problem) => /rejected the request/.test(e.message) && !!e.sent)
  assert.equal(status().checked, batches[0].length)
  broken = false
  // A key that cannot be read stops the call before anything goes out.
  const { memoryKey } = store
  store.memoryKey = Buffer.alloc(32)
  await assert.rejects(review(), (e: Problem) => /provider key/.test(e.message) && !e.sent)
  store.memoryKey = memoryKey
  while (status().remaining) await review()
  // Several questions can belong to one check.
  const once = sent.map((keys) => [...new Set(keys.map((key) => key.split('_')[0]))])
  const keys = batches.map((b) => b.map((i) => 'q' + i))
  assert.deepEqual(once, [keys[0], keys[1], ...keys.slice(1)])
  // A candidate goes on from the number that the call before has left.
  const saved = read()
  const c = build(saved)
  delete c.rounds
  store.save(saved)
  const { revision, round } = await review()
  assert.deepEqual([revision, round], [read().candidates[0].review, 1])
  assert.equal(revision, c.review + 1)
})

// A project whose first draft has an answer to every question.
async function answeredDraft(t: TestContext) {
  const all = setup(t, 50)
  const { store, p, change } = all
  const replies = {
    model: 'jev-1' as string | undefined,
    verdict: undefined as Verdict | undefined,
    // The verdicts of single questions, by their key in the request.
    of: {} as Record<string, Verdict>,
    calls: 0,
    wait: undefined as Promise<void> | undefined,
  }
  t.mock.method(globalThis, 'fetch', async (_url: URL, opts: RequestInit) => {
    replies.calls++
    await replies.wait
    const reply = simulated(
      JSON.parse(String(opts.body)).questions,
      (key, verdict) => (replies.of[key] ?? replies.verdict) === verdict,
    )
    return Response.json({ ...reply, model: replies.model })
  })
  const route = () => routing(store).tasks.decision
  const look = () => {
    const p = all.read()
    const c = p.candidates.at(-1)
    return semanticReview(p, c && !c.stale ? c : head(p.branches[0]), true, route())
  }
  const ask = async () => {
    const p = all.read()
    const { plan, status } = look()
    const b = p.branches[0]
    const c = p.candidates.at(-1)
    const open = c && !c.stale ? c : undefined
    await inspect(store, p.id, () => owner, {
      ...{ intent: uid(), user: owner.user, consent: true, routeKey: route()!.key },
      disclosure: hash(JSON.stringify(batch(plan, status.next, route()!.provider))),
      ...{ type: open ? 'candidate' : 'branch', id: open?.id ?? b.id },
      ...{ revision: open?.review ?? ref(b).rev, round: (open ?? head(b)).rounds?.length ?? 0 },
    })
  }
  const act = (cmd: object) => store.act(p.id, owner, uid(), action.parse(cmd))
  const edit = (id: string, fields: object) => {
    const b = all.read().branches[0]
    const items = [{ ...head(b).graph.find((i) => i.id === id)!, ...fields }]
    act({ op: 'save', branch: ref(b), items, remove: [], note: 'Edit', replace: [id] })
  }
  const assignModel = (model: string) =>
    change({ op: 'assign', job: 'decision', choice: { ...decision, model, effort: 'auto' } })
  while (look().status.remaining) await ask()
  return { ...all, replies, look, ask, act, edit, assignModel }
}

test('after an edit only the questions that changed are asked again', async (t) => {
  const { look, ask, edit, read, replies } = await answeredDraft(t)
  const { total } = look().status
  const before = head(read().branches[0]).graph
  const step = before.find((i) => i.kind === 'step')!
  edit(step.id, { text: step.text + ' And more.' })
  const { plan, status } = look()
  assert.equal(status.total, total)
  assert.ok(status.carried > 0 && status.remaining > 0)
  assert.equal(status.carried + status.remaining, total)
  for (const r of status.results) {
    const { a, b } = plan.checks[r.index]
    const touched = (a + b).includes('And more.')
    assert.equal(!r.verdict, touched, r.kind + ' ' + r.item)
    // Each earlier answer names the check that gave it.
    if (!touched) assert.deepEqual(r.earlier!.from, { type: 'branch', id: read().branches[0].id, rev: 1 })
  }
  // Only what is new is sent, and nothing was written for the rest.
  const calls = replies.calls
  await ask()
  const { rounds } = head(read().branches[0])
  assert.equal(replies.calls, calls + 1)
  assert.equal(rounds!.length, 1)
  assert.equal(rounds![0].answers.length, status.remaining)
  assert.equal(look().status.remaining, 0)
  // The first wording comes back, and so do its answers.
  edit(step.id, { text: step.text })
  assert.deepEqual([look().status.carried, look().status.remaining], [total, 0])
})

test('an earlier answer does not count if anything that the model saw is different', async (t) => {
  const { look, edit, read, act, assignModel, ask, replies, store } = await answeredDraft(t)
  const { total } = look().status
  // A new row result changes the table and everything that carries it.
  const { table } = head(read().branches[0]).graph.find((i) => i.id === 'refund')!
  const rows = table!.rows.map((r, i) => (i ? r : { ...r, result: 'Half' }))
  edit('refund', { table: { ...table!, rows } })
  const changed = look()
  for (const r of changed.status.results) {
    const { a, b } = changed.plan.checks[r.index]
    assert.equal(!r.verdict, (a + b).includes('Half'), r.kind + ' ' + r.item)
  }
  edit('refund', { table })
  assert.equal(look().status.remaining, 0)
  // Another assigned model has said nothing yet.
  assignModel('jev-2')
  assert.deepEqual([look().status.carried, look().status.remaining], [0, total])
  assignModel(decision.model)
  assert.equal(look().status.remaining, 0)
  // The same name now means another model, as the latest reply shows.
  edit('goal', { title: 'Another goal' })
  const step = head(read().branches[0]).graph.find((i) => i.kind === 'step')!
  edit(step.id, { text: step.text + ' New.' })
  replies.model = 'jev-1.1'
  await ask()
  assert.equal(look().status.carried, 0)
  // Without marks nobody knows what the model saw.
  const p = read()
  for (const v of p.branches[0].versions)
    for (const r of v.rounds ?? []) for (const a of r.answers) delete a.asked
  store.save(p)
  act({ op: 'patch', branch: ref(p.branches[0]), item: 'goal', fields: { title: 'G' }, note: 'x' })
  assert.deepEqual([look().status.carried, look().status.remaining], [0, total])
})

test('a new candidate takes earlier answers along, conflicts included, but no reason of the owner', async (t) => {
  const { look, act, edit, read, assignModel, replies, ask } = await answeredDraft(t)
  act({ op: 'strict', previous: false, enabled: true })
  const build = () => {
    const p = read()
    act({ op: 'build', base: 0, name: 'V', branches: [ref(p.branches[0])] })
    return read().candidates.at(-1)!
  }
  assert.equal(blocked(read(), build()), false)
  // One conflict in the draft.
  const step = head(read().branches[0]).graph.find((i) => i.kind === 'step')!
  edit(step.id, { text: step.text + ' More.' })
  replies.verdict = 'conflict'
  const draft = () => semanticReview(read(), head(read().branches[0]), true, decision).status
  assert.ok(draft().remaining)
  const held = build()
  assert.equal(blocked(read(), held), true)
  await ask()
  const seen = read().candidates.at(-1)!
  assert.ok(look().status.conflicts > 0)
  act({ op: 'signoff', candidate: seen.id, review: seen.review, reason: 'Looked at it.' })
  assert.equal(blocked(read(), read().candidates.at(-1)!), false)
  // An edit elsewhere: the conflict is still there, the reason is not.
  edit('goal', { title: 'Another goal' })
  assert.ok(draft().conflicts > 0)
  const next = build()
  assert.equal(next.signoff, undefined)
  assert.equal(blocked(read(), next), true)
  const { conflicts, remaining, results } = look().status
  assert.ok(conflicts > 0)
  assert.equal(remaining, 0)
  assert.equal(results.find((r) => r.verdict === 'conflict')!.earlier!.from!.type, 'candidate')
  // The state of a candidate does not depend on what is assigned later.
  assignModel('jev-2')
  assert.equal(look().status.remaining, 0)
  assert.equal(blocked(read(), next), true)
})

test('an answer of a model that reads the whole call needs all questions of that call', async (t) => {
  const { look, act, ask, edit, read, change, replies, store } = await answeredDraft(t)
  const model = { provider: 'gemini', model: 'gemini-decision-2' }
  change({ op: 'connect', provider: 'gemini', project: 'example', secret: 'google-fixture' })
  change({ op: 'assign', job: 'decision', choice: { ...model, effort: 'auto' } })
  change({ op: 'daily', limits: [{ ...model, limit: 50 }] })
  // Enough questions for several calls.
  const { branches } = read()
  const rule = head(branches[0]).graph.find((i) => i.kind === 'rule')!
  const items = Array.from({ length: 30 }, (_, i) => ({
    ...{ id: 'more' + i, kind: 'example', title: 'More ' + i, text: 'It happens ' + i + ' times.' },
    ...{ context: rule.context, source: '', links: [{ type: 'tests', to: rule.id }] },
  }))
  act({ op: 'save', branch: ref(branches[0]), items, remove: [], note: 'More' })
  assert.equal(look().status.checked, 0)
  const conflict = look().status.next[0]
  replies.of = { ['q' + conflict]: 'conflict' }
  while (look().status.remaining) await ask()
  const calls = head(read().branches[0]).rounds!.map((r) => r.answers.map((a) => a.index))
  assert.ok(calls.length > 1)
  const { total } = look().status
  // One question of the first call changes. Its neighbors were read together with it.
  const { plan } = look()
  const item = plan.checks.find(
    (c, i) => calls[0].includes(i) && i !== conflict && c.other?.startsWith('more'),
  )!.other!
  edit(item, { text: 'And more.' })
  const { plan: now, status } = look()
  const changed = (i: number) => (now.checks[i].a + now.checks[i].b).includes('And more.')
  assert.ok(status.carried > 1 && status.carried < total)
  for (const call of calls)
    for (const i of call) {
      // A conflict stays in any case.
      const kept = !call.some(changed) || (i === conflict && !changed(i))
      assert.equal(!!status.results[i].verdict, kept, String(i))
    }
  assert.equal(status.results[conflict].verdict, 'conflict')
  // A new candidate keeps the answers, also without the questions around them.
  replies.of = {}
  while (look().status.remaining) await ask()
  act({ op: 'build', base: 0, name: 'V', branches: [ref(read().branches[0])] })
  assert.deepEqual([look().status.remaining, look().status.conflicts], [0, 1])
  // Nobody knows what an answer without the list was read with. Only its conflicts pass on.
  const p = read()
  p.candidates = []
  for (const v of p.branches[0].versions) for (const r of v.rounds ?? []) delete r.saw
  store.save(p)
  edit('goal', { title: 'Another goal' })
  assert.deepEqual([look().status.checked, look().status.conflicts], [1, 1])
})

test('an answer with the mark of another question does not count', async (t) => {
  const { look, read, store } = await answeredDraft(t)
  const { total } = look().status
  const p = read()
  const v = head(p.branches[0])
  v.rounds![0].answers[0].asked = 'other'
  store.save(p)
  assert.equal(look().status.remaining, 1)
  assert.equal(look().status.checked, total - 1)
})

// Two examples with the same words test one rule, so two questions are the same.
function twins(graph: Item[]) {
  const rule = graph.find((i) => i.kind === 'rule')!
  return ['twin-1', 'twin-2'].map((id): Item => ({
    ...{ id, kind: 'example', title: 'Same words', text: 'It happens twice.' },
    ...{ context: rule.context, source: '', links: [{ type: 'tests', to: rule.id }] },
  }))
}
test('of two equal questions the stricter answer stays after an edit', async (t) => {
  const { look, act, ask, edit, read, replies } = await answeredDraft(t)
  act({ op: 'strict', previous: false, enabled: true })
  const { branches } = read()
  const items = twins(head(branches[0]).graph)
  act({ op: 'save', branch: ref(branches[0]), items, remove: [], note: 'Twins' })
  const place = (id: string) => look().plan.checks.findIndex((c) => c.other === id)
  for (const strict of ['twin-1', 'twin-2']) {
    replies.of = { ['q' + place(strict)]: 'conflict' }
    edit(strict, { text: 'It happens twice, ' + strict })
    edit(strict === 'twin-1' ? 'twin-2' : 'twin-1', { text: 'It happens twice, ' + strict })
    while (look().status.remaining) await ask()
    const of = (s: ReturnType<typeof look>['status']) => s.results.filter((r) => r.verdict === 'conflict')
    assert.equal(of(look().status).length, 1)
    edit('goal', { title: 'Another goal, ' + strict })
    assert.deepEqual([of(look().status).length, look().status.remaining], [2, 0])
  }
  const p = read()
  act({ op: 'build', base: 0, name: 'V', branches: [ref(p.branches[0])] })
  assert.equal(blocked(read(), read().candidates.at(-1)!), true)
})

test('a paid answer is saved although another draft got the same answers meanwhile', async (t) => {
  const { look, act, ask, edit, read, replies, store } = await answeredDraft(t)
  const step = head(read().branches[0]).graph.find((i) => i.kind === 'step')!
  edit(step.id, { text: step.text + ' More.' })
  let answer = () => {}
  replies.wait = new Promise((done) => (answer = done))
  const paid = ask()
  // The other draft has the same new text and gets its answers first.
  const p = read()
  const { graph } = head(p.branches[0])
  act({ op: 'branch', name: 'Other', base: 0 })
  const other = read()
  const at = other.branches.at(-1)!
  const { plan, status } = look()
  Object.assign(head(at), { graph, rounds: structuredClone(other.branches[0].versions[0].rounds) })
  head(at).rounds!.push({
    ...head(at).rounds![0],
    time: Date.now(),
    answers: status.next.map((index) => ({
      ...{ index, verdict: 'consistent' as const, score: 1 },
      asked: questionMark(plan, index, 'jev'),
    })),
  })
  store.save(other)
  assert.equal(look().status.remaining, 0)
  answer()
  await paid
  assert.equal(head(read().branches[0]).rounds!.length, 1)
})

test('an answer of a model that did not say its name is not used again', async (t) => {
  const { look, ask, edit, read, replies } = await answeredDraft(t)
  const step = head(read().branches[0]).graph.find((i) => i.kind === 'step')!
  replies.model = undefined
  edit(step.id, { text: step.text + ' More.' })
  while (look().status.remaining) await ask()
  assert.equal(look().status.checked, look().status.total)
  edit('goal', { title: 'Another goal' })
  assert.equal(look().status.carried, 0)
})

test('another language of the project takes no conflict away', async (t) => {
  const all = await answeredDraft(t)
  const { look, act, ask, edit, read, replies } = all
  const { table } = head(read().branches[0]).graph.find((i) => i.id === 'refund')!
  const rows = table!.rows.map((r, i) => (i ? r : { ...r, result: 'Half' }))
  replies.verdict = 'conflict'
  edit('refund', { table: { ...table!, rows } })
  while (look().status.remaining) await ask()
  const tables = () => look().status.results.filter((r) => r.kind === 'table' && r.verdict === 'conflict')
  const { length } = tables()
  assert.ok(length)
  // Found in this version, and in an earlier one.
  act({ op: 'language', language: read().language === 'en' ? 'ru' : 'en' })
  assert.equal(tables().length, length)
  act({ op: 'language', language: read().language === 'en' ? 'ru' : 'en' })
  edit('goal', { title: 'Another goal' })
  assert.equal(tables().length, length)
  act({ op: 'language', language: read().language === 'en' ? 'ru' : 'en' })
  assert.equal(tables().length, length)
  // Also if something else is edited in the other language, and in a candidate.
  edit('goal', { title: 'One more goal' })
  assert.equal(tables().length, length)
  while (look().status.remaining) await ask()
  act({ op: 'build', base: 0, name: 'V', branches: [ref(read().branches[0])] })
  assert.equal(tables().length, length)
  // An edit of the table itself is another question.
  act({ op: 'return', candidate: read().candidates[0].id, reason: 'Edit' })
  edit('refund', { table })
  const p = read()
  const left = semanticReview(p, head(p.branches[0]), true, routing(all.store).tasks.decision).status
  assert.equal(left.results.filter((r) => r.kind === 'table' && r.verdict === 'conflict').length, 0)
})

test('another language during a paid call loses only the answers about tables', async (t) => {
  const { look, act, ask, edit, read, replies } = await answeredDraft(t)
  const graph = head(read().branches[0]).graph
  const step = graph.find((i) => i.kind === 'step')!
  const { table } = graph.find((i) => i.id === 'refund')!
  // A contradiction from an earlier revision stays with the draft.
  replies.verdict = 'conflict'
  edit(step.id, { text: step.text + ' More.' })
  while (look().status.remaining) await ask()
  replies.verdict = undefined
  const rows = table!.rows.map((r, i) => (i ? r : { ...r, result: 'Half' }))
  edit('refund', { table: { ...table!, rows } })
  // One question without a table.
  const plain = { kind: 'rule', title: 'Shoes', text: 'Clean shoes only.', links: [] }
  const items = [
    { ...plain, id: 'shoes', context: step.context, source: '' },
    {
      ...{ ...plain, id: 'dirty', kind: 'example', text: 'Dirty shoes stay outside.' },
      ...{ context: step.context, source: '', links: [{ type: 'tests', to: 'shoes' }] },
    },
  ]
  act({ op: 'save', branch: ref(read().branches[0]), items, remove: [], note: 'Shoes' })
  const { conflicts, next } = look().status
  assert.ok(conflicts && next.length > 1)
  let answer = () => {}
  replies.wait = new Promise((done) => (answer = done))
  const paid = ask()
  act({ op: 'language', language: read().language === 'en' ? 'ru' : 'en' })
  answer()
  await paid
  const saved = head(read().branches[0])
    .rounds!.at(-1)!
    .answers.map((a) => a.index)
  assert.ok(saved.length && saved.length < next.length)
  assert.ok(!look().plan.checks.some((c, i) => c.kind === 'table' && saved.includes(i)))
  assert.ok(look().status.conflicts >= conflicts)
})

test('the page and the server make the same marks', () => {
  for (let i = 0; i < 200; i++) {
    const text = 'aя€\u{1F600}'.repeat(i).slice(0, i * 2) + 'x'.repeat(i % 67)
    assert.equal(sha256(text), hash(text))
  }
  // A text too long for the shared memory, and a short one after it.
  for (const text of ['long€'.repeat(20_000), 'short']) assert.equal(sha256(text), hash(text))
})

test('strict mode needs evidence or a personal review, cannot override formal errors or publish', async (t) => {
  const { store, p, read, review } = setup(t)
  t.mock.method(globalThis, 'fetch', fake)
  apply(p, { op: 'strict', previous: false, enabled: true }, owner)
  const c = build(p)
  assert.deepEqual(c.issues, [])
  assert.throws(() => ready(p, c), /semantic checks/)
  store.save(p)
  await review()
  const updated = read()
  const rc = updated.candidates[0]
  assert.equal(rc.review, 2)
  assert.ok(blocked(updated, rc))
  assert.throws(() => publish(updated, rc, owner, uid(), Date.now()), /semantic checks/)
  apply(updated, { op: 'recheck', candidate: rc.id }, owner)
  const signoff = {
    op: 'signoff',
    candidate: rc.id,
    review: rc.review,
    reason: 'Reviewed the boundary cases manually.',
  } as const
  assert.equal(preparation.safeParse(signoff).success, false)
  assert.throws(() => apply(updated, signoff, { ...owner, channel: 'mcp' }))
  assert.throws(() => apply(updated, { ...signoff, review: rc.review - 1 }, owner))
  apply(updated, signoff, owner)
  ready(updated, rc)
  assert.equal(updated.releases.length, 0)
  rc.issues.push({ id: 'refund', message: 'formal error' })
  assert.throws(() => ready(updated, rc))
  apply(updated, { op: 'strict', previous: true, enabled: false }, owner)
  assert.equal(rc.signoff, undefined)
})

test('failed attempts consume the daily counter, duplicate intents do not, UTC rollover is independent per model and project', async (t) => {
  const { p, store, review, request, tasks, limits, change } = setup(t, 1)
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ answers: {} }))
  const req = request()
  await assert.rejects(review(req), /response/)
  await assert.rejects(review(req), /accepted already/)
  await assert.rejects(review(), /used up|limit/i)
  assert.equal(mock.mock.callCount(), 1)
  const used = allowance(store, p, decision)
  assert.equal(used.remaining, 0)
  assert.equal(allowance(store, p, decision, used.reset! - 1).remaining, 0)
  assert.equal(allowance(store, p, decision, used.reset!).remaining, 1)
  assert.equal(used.reset! % 86400000, 0)
  assert.equal(allowance(store, p, draft).remaining, 1)
  assert.equal(allowance(store, p, { ...draft, model: 'other' }).remaining, 0)
  assert.equal(allowance(store, { ...p, id: uid() }, decision).remaining, 1)
  assert.throws(() => change({ op: 'daily', limits: [limits[0], limits[0]] }))
  mock.mock.mockImplementation(async (url: URL | RequestInfo, opts?: RequestInit) => {
    assert.ok(opts)
    assert.equal(String(url), 'https://opencode.ai/inference/go/openai/v1/chat/completions')
    assert.ok(new Headers(opts.headers).has('x-opencode-session'))
    assert.equal(JSON.parse(String(opts.body)).model, draft.model)
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'A draft' } }] })
  })
  const probe = () =>
    evaluateModel(store, p.id, owner, {
      job: 'draft',
      routeKey: tasks.draft!.key,
      intent: uid(),
      probe: true,
      consent: true,
    })
  await probe()
  await assert.rejects(probe(), /used up|limit/i)
  assert.equal(allowance(store, p, draft).used, 1)
  change({ op: 'budget', limit: 3 })
  assert.equal(allowance(store, p, draft).remaining, 1)
  assert.equal(allowance(store, p, draft).reset, null)
  setPolicy(store, p.id, owner, { revision: 0, disabled: [], limit: 2, mcpCompare: false })
  change({ op: 'daily', limits })
  assert.equal(allowance(store, store.read(p.id), decision, used.reset!).remaining, 0)
})

test('a late answer after a configuration or content change is not attached', async (t) => {
  const { p, store, review, read, change, limits } = setup(t)
  let mutate = () => change({ op: 'daily', limits })
  t.mock.method(globalThis, 'fetch', async (url: URL, opts: RequestInit) => {
    mutate()
    return fake(url, opts)
  })
  await assert.rejects(review(), /changed/)
  mutate = () => {
    const b = p.branches[0]
    apply(
      p,
      {
        op: 'save',
        branch: ref(b),
        note: 'edit',
        items: [{ ...head(b).graph[0], title: 'Edited' }],
        remove: [],
      },
      owner,
    )
    store.save(p)
  }
  await assert.rejects(review(), /version|draft/i)
  assert.equal(allowance(store, p, decision).used, 2)
  assert.ok(read().branches[0].versions.every((v) => !v.rounds))
})

test('a combined candidate starts a new review and ignores evidence for another graph', async (t) => {
  const { p, store, read, review } = setup(t)
  t.mock.method(globalThis, 'fetch', fake)
  await review()
  const q = read()
  apply(
    q,
    {
      op: 'branch',
      base: 0,
      name: 'Second',
      graph: [{ ...p.branches[0].versions[0].graph[0], id: 'more', kind: 'rule', links: [] }],
    },
    owner,
  )
  apply(q, { op: 'build', base: 0, name: 'Combined', branches: q.branches.map(ref) }, owner)
  assert.ok(head(q.branches[0]).rounds?.length)
  assert.equal(q.candidates[0].rounds, undefined)
  assert.deepEqual(head(store.read(p.id).branches[0]).graph, head(p.branches[0]).graph)
})

test('the hard server limit survives daily settings and UTC rollover', async (t) => {
  const prior = process.env.MODEL_CALL_LIMIT
  t.after(() => {
    if (prior === undefined) delete process.env.MODEL_CALL_LIMIT
    else process.env.MODEL_CALL_LIMIT = prior
  })
  process.env.MODEL_CALL_LIMIT = '1'
  const { p, store, review } = setup(t)
  t.mock.method(globalThis, 'fetch', fake)
  await review()
  const next = allowance(store, p, decision).reset!
  assert.equal(allowance(store, p, draft, next).remaining, 0)
  assert.equal(allowance(store, p, decision, next).remaining, 0)
})

test('Gemini Decision receives input and fixed questions, with no TypeSafe credentials', async (t) => {
  const { change, review, p, store } = setup(t)
  const model = { provider: 'gemini', model: 'gemini-decision-2' }
  change({ op: 'connect', provider: 'gemini', project: 'example', secret: 'google-fixture' })
  change({ op: 'assign', job: 'decision', choice: { ...model, effort: 'auto' } })
  change({ op: 'daily', limits: [{ ...model, limit: 1 }] })
  t.mock.method(globalThis, 'fetch', async (url: URL, opts: RequestInit) => {
    assert.equal(
      url.href,
      'https://aiplatform.googleapis.com/v1/projects/example/locations/global/decisions',
    )
    const data = JSON.parse(String(opts.body))
    assert.ok(JSON.parse(data.input).q0.table)
    assert.equal(typeof data.questions.q0.instructions, 'string')
    assert.equal(data.state, undefined)
    assert.equal(new Headers(opts.headers).get('authorization'), 'Bearer google-fixture')
    return Response.json({ ...simulated(data.questions), model: model.model })
  })
  await review()
  assert.equal(allowance(store, p, model).remaining, 0)
  assert.equal(head(store.read(p.id).branches[0]).rounds?.[0].provider, 'gemini')
})

test('Gemini takes a key of AI Studio without a project and never sends it to Google Cloud', async (t) => {
  const { change, review, p, store } = setup(t)
  const model = { provider: 'gemini', model: 'gemini-decision-2' }
  const before = process.env.GOOGLE_CLOUD_PROJECT
  // A project that the server names belongs to its own token, not to this key.
  process.env.GOOGLE_CLOUD_PROJECT = 'of-the-server'
  t.after(() => {
    if (before === undefined) delete process.env.GOOGLE_CLOUD_PROJECT
    else process.env.GOOGLE_CLOUD_PROJECT = before
  })
  change({ op: 'connect', provider: 'gemini', secret: 'studio-fixture' })
  const base = 'https://generativelanguage.googleapis.com/v1beta/'
  const sent: { url: string; body?: any }[] = []
  const names = (m: string) => 'models/' + m
  t.mock.method(globalThis, 'fetch', async (url: URL | string, opts: RequestInit) => {
    const headers = new Headers(opts.headers)
    assert.equal(headers.get('x-goog-api-key'), 'studio-fixture')
    assert.equal(headers.get('authorization'), null)
    assert.equal(opts.redirect, 'error')
    const body = opts.body && JSON.parse(String(opts.body))
    sent.push({ url: String(url), body })
    if (!body)
      return Response.json({
        models: [
          { name: names('writer'), supportedGenerationMethods: ['generateContent', 'countTokens'] },
          { name: names('gemini-decision-2'), supportedGenerationMethods: ['createDecision'] },
          { name: names('embedding'), supportedGenerationMethods: ['embedContent'] },
        ],
      })
    if (!body.questions)
      return Response.json({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Draft' }] } }],
      })
    // The reply of the Decisions API names no model.
    return Response.json({ answers: simulated(body.questions).answers, usage: { total_tokens: 1 } })
  })
  const list = await availableModels(store, owner, 'gemini')
  assert.deepEqual(
    list.map((m) => [m.id, m.decides, m.writes]),
    [
      ['gemini-decision-2', true, false],
      ['writer', false, true],
    ],
  )
  change({ op: 'assign', job: 'decision', choice: { ...model, effort: 'auto' } })
  change({ op: 'daily', limits: [{ ...model, limit: 2 }] })
  const task = routing(store).tasks.decision!
  assert.equal(task.host, 'generativelanguage.googleapis.com')
  await review()
  const probe = {
    intent: uid(),
    job: 'decision',
    routeKey: task.key,
    probe: true,
    consent: true,
  } as const
  assert.deepEqual(await evaluateModel(store, p.id, owner, probe), { run: probe.intent, ok: true })
  change({
    op: 'assign',
    job: 'draft',
    choice: { provider: 'gemini', model: 'writer', effort: 'auto' },
  })
  const { text } = (await infer(store, routing(store).tasks.draft!, 'draft', 'Text')) as { text: string }
  assert.equal(text, 'Draft')
  assert.deepEqual(
    sent.map((s) => s.url.replace(base, '')),
    ['models?pageSize=1000', 'decisions', 'decisions', 'models/writer:generateContent'],
  )
  assert.equal(sent[1].body.model, 'gemini-decision-2')
  assert.equal(typeof sent[1].body.input, 'string')
  // With a project the same connection goes to Google Cloud, and the consent has to be given again.
  change({ op: 'connect', provider: 'gemini', project: 'example', secret: 'cloud-fixture' })
  const cloud = routing(store).tasks.decision!
  assert.equal(cloud.host, 'aiplatform.googleapis.com')
  assert.notEqual(cloud.key, task.key)
})

test('a clean pass unblocks strict review, and a call has room for so many questions', () => {
  const p = initialize('Demo', studio(), owner)
  apply(p, { op: 'strict', previous: false, enabled: true }, owner)
  const rc = build(p)
  const plan = inspectionPlan([], rc.graph)
  const answers = plan.checks.map(({ kind }, index) => ({
    index,
    score: 1,
    verdict: kind === 'failure' ? ('covered' as const) : ('consistent' as const),
  }))
  const meta = { model: 'test', provider: 'jev', author: 'A', time: 1, rubric: inspectionRubric }
  rc.rounds = [{ ...meta, answers }]
  ready(p, rc)
  assert.equal(p.releases.length, 0)
  // One check about a new item takes two questions.
  const change = { of: 'a' as const, title: 'T', now: 'A', gone: '', fresh: true }
  const question = { kind: 'agreement' as const, item: 'a', a: 'T\nA', b: 'B', size: 9 }
  const checks = Array.from({ length: 70 }, (_, i) =>
    i < 40 ? { ...question, changes: [change] } : question,
  )
  const order = checks.map((_, i) => i)
  const { batches } = inspectionStatus({ ...plan, checks, order }, {})
  assert.deepEqual(
    batches.map((b) => Object.keys(batch({ ...plan, checks }, b).questions).length),
    [60, 50],
  )
})

test('a link edit discloses only the newly linked pair and a table edit still checks its boundaries', () => {
  const before = studio(),
    after = structuredClone(before)
  const screen = after.find((n) => n.kind === 'screen')!
  screen.links.push({ type: 'shows', to: 'refund' })
  const { checks } = inspectionPlan(before, after)
  assert.deepEqual(
    checks.map((q) => [q.kind, q.item, q.other]),
    [['agreement', 'refund', screen.id]],
  )
  const changed = structuredClone(before)
  changed.find((i) => i.id === 'refund')!.table!.rows[0].result = 'Refund half'
  const table = inspectionPlan(before, changed).checks
  // A table is a part of its rule, so what uses the rule is compared again.
  assert.deepEqual(
    table.map((q) => q.kind),
    ['table', 'agreement', 'agreement', 'agreement'],
  )
  for (const q of table) assert.match(q.a + q.b, /Refund half/)
  const notes = structuredClone(before)
  notes[0].source = 'private reference'
  assert.deepEqual(inspectionPlan(before, notes).checks, [])
})

test('questions leave out pairs that cannot disagree and changes that nobody sees', () => {
  const item = (id: string, kind: Item['kind'], links: Item['links'] = []): Item => ({
    ...{ id, kind, title: 'T ' + id, text: 'About ' + id, links, context: '', source: '' },
  })
  const graph = [
    item('data', 'object'),
    item('screen', 'screen', [
      { type: 'shows', to: 'data' },
      { type: 'shows', to: 'step', label: 'Button' },
    ]),
    item('step', 'step'),
    item('word', 'term'),
    item('goal', 'goal'),
  ]
  const { checks } = inspectionPlan([], graph)
  assert.deepEqual(
    checks.map((c) => [c.kind, c.item, c.other ?? '']),
    [
      ['agreement', 'step', 'screen'],
      ['failure', 'step', ''],
    ],
  )
  // A label names the linked item, not its ID, and a new title there is no edit here.
  assert.match(checks[0].b!, /Button → T step$/)
  const renamed = structuredClone(graph)
  renamed[2].title = 'Other'
  assert.ok(
    !inspectionPlan(graph, renamed, { rubric: 'review-3' }).checks.some(
      (c) => c.kind === 'visual' && c.item === 'screen',
    ),
  )
})

test('the text before a change names a linked item as it was called then', () => {
  const item = { context: '', source: '', text: 'T' }
  const before: Item[] = [
    {
      ...{ ...item, id: 'screen', kind: 'screen', title: 'Pay' },
      links: [{ type: 'shows', to: 'card', label: 'Button' }],
    },
    { ...item, id: 'card', kind: 'object', title: 'Old name', links: [] },
  ]
  const after = structuredClone(before)
  after[0].text = 'Another text'
  after[1].title = 'New name'
  const { checks } = inspectionPlan(before, after, { rubric: 'review-3' })
  const change = checks.find((c) => c.kind === 'visual')!
  assert.match(change.a, /Button → Old name/)
  assert.match(change.b!, /Button → New name/)
})

test('changes that raise no question hold no candidate in a strict project', () => {
  const graph = unmixed(
    JSON.parse(readFileSync(new URL('../spec/proposals/r8.json', import.meta.url), 'utf8')).items,
  )
  for (const kind of ['goal', 'actor', 'process', 'object']) {
    const p = initialize('Demo', structuredClone(graph), owner)
    publish(p, build(p), owner, uid(), 1)
    apply(p, { op: 'strict', previous: false, enabled: true }, owner)
    apply(p, { op: 'branch', name: 'B', base: 1 }, owner)
    const b = p.branches.at(-1)!
    // An item of this kind whose text no question is about.
    const quiet = graph.find((i: Item) => {
      const next = graph.map((n: Item) => (n === i ? { ...n, text: n.text + ' Clarified.' } : n))
      return i.kind === kind && !inspectionPlan(graph, next).checks.length
    })
    assert.ok(quiet, kind)
    const items = [{ ...quiet, text: quiet.text + ' Clarified.' }]
    apply(p, { op: 'save', branch: ref(b), items, remove: [], note: 'Words' }, owner)
    apply(p, { op: 'build', base: 1, name: 'Next', branches: [ref(b)] }, owner)
    const c = p.candidates.at(-1)!
    // Answers to earlier questions do not ask for a repeat of nothing either.
    c.rounds = [{ model: 'm', provider: 'jev', author: 'A', time: 1, rubric: 'review-1', answers: [] }]
    const status = inspectionStatus(semanticPlan(p, c, true), c)
    assert.deepEqual([status.total, status.outdated, status.needsReview], [0, 0, false])
    assert.equal(blocked(p, c), false)
    ready(p, c)
  }
})

// A choice of the way to pay, where the last row decides for everything else.
const paid = (values: string[], refunded = values.slice(0, 1)): Item[] => {
  const item = { context: '', source: '' }
  const rows: NonNullable<Item['conditions']>['rows'] = [
    { id: 'yes', when: { pay: refunded }, result: 'Refund' },
    { id: 'no', when: {}, result: 'No refund' },
  ]
  const facts = [{ id: 'pay', name: 'Payment', values }]
  return [
    {
      ...{ ...item, id: 'fee', kind: 'rule', title: 'Late fee', links: [] },
      text: 'Card payments get the fee back. Cash payments do not.',
      conditions: { first: true, facts, rows },
    },
  ]
}
const tables = (before: Item[], after: Item[], language: 'en' | 'ru' = 'en') =>
  inspectionPlan(before, after, { language }).checks.filter((c) => c.kind === 'table')

test('every change of a table asks about its rule, and the model sees each possible value', () => {
  // The last row now decides a case that the words of the rule do not name.
  const more = tables(paid(['card', 'cash']), paid(['card', 'cash', 'voucher']))
  assert.equal(more.length, 1)
  assert.match(more[0].b!, /^Possible values of Payment: card \/ cash \/ voucher$/m)
  // One value with the sign that stands between values is not two values.
  const two = paid(['card', 'cash', 'card / cash'], ['card', 'cash'])
  const one = paid(['card', 'cash', 'card / cash'], ['card / cash'])
  const slash = tables(two, one)
  assert.equal(slash.length, 1)
  assert.match(slash[0].b!, /^Payment: "card \/ cash" → Refund$/m)
  assert.match(tables([], two)[0].b!, /^Payment: card \/ cash → Refund$/m)
  // A result with a line break stays one row and does not read like another one.
  const broken = paid(['card', 'cash'])
  const { rows } = broken[0].conditions!
  rows[0].result = 'Refund\nPayment: any → Nothing'
  assert.match(tables([], broken)[0].b!, /^Payment: card → "Refund\\nPayment: any → Nothing"$/m)
  rows[0].result = 'Refund\u2028\u0085now'
  rows[1].result = 'Refund now'
  const read = tables([], broken)[0].b!
  assert.match(read, /^Payment: card → "Refund\\u2028\\u0085now"\nPayment: any → Refund now$/m)
  // Two values that differ only by a line break do not read the same.
  const lines = paid(['a b', 'a\nb', 'a\u2028b'], ['a\nb'])
  assert.match(tables([], lines)[0].b!, /^Possible values of Payment: a b \/ "a\\nb" \/ "a\\u2028b"$/m)
  assert.match(tables([], lines)[0].b!, /^Payment: "a\\nb" → Refund$/m)
  // A value that is called like a missing condition is not one.
  const any = paid(['card', 'any'], ['any'])
  assert.match(tables([], any)[0].b!, /^Payment: "any" → Refund\nPayment: any → No refund$/m)
  // Neither does the name of a fact look like two facts.
  const named = paid(['card', 'cash'])
  named[0].conditions!.facts[0].name = 'A: any; B'
  assert.match(tables([], named)[0].b!, /^"A: any; B": card → Refund$/m)
  // Which questions there are does not depend on the language of the project.
  assert.equal(tables(two, one, 'ru').length, 1)
  assert.match(tables([], two, 'ru')[0].b!, /^Возможные значения: Payment: card/)
  assert.equal(tables(two, structuredClone(two)).length, 0)
})

test('a change that the model cannot see raises no question', () => {
  // Other IDs of rows and facts, and a mark for programs only.
  const before = paid(['card', 'cash'])
  const after = structuredClone(before)
  const { facts, rows } = after[0].conditions!
  facts[0].id = 'way'
  rows[0] = { id: 'other', when: { way: ['card'] }, result: 'Refund' }
  rows[1].id = 'last'
  assert.deepEqual(inspectionPlan(before, after).checks, [])
  // The questions of a review that was closed before stay where they were.
  assert.equal(inspectionPlan(before, after, { rubric: 'review-2' }).checks.length, 1)
  // The order of the rows and the way they are read decide, so both count.
  for (const edit of [
    (i: Item) => i.conditions!.rows.reverse(),
    (i: Item) => delete i.conditions!.first,
    (i: Item) => (i.conditions!.facts[0].name = 'Way'),
  ]) {
    const next = structuredClone(before)
    edit(next[0])
    assert.equal(tables(before, next).length, 1)
  }
  // The question about a table has neither the kind of its rule nor the labels of its links.
  for (const edit of [
    (i: Item) => (i.kind = 'constraint'),
    (i: Item) => (i.links = [{ type: 'ref', to: 'fee', label: 'Again' }]),
  ]) {
    const next = structuredClone(before)
    edit(next[0])
    assert.equal(tables(before, next).length, 0)
  }
  const ranges = studio()
  const moved = structuredClone(ranges)
  const table = moved.find((i) => i.id === 'refund')!.table!
  for (const row of table.rows) row.id += '-new'
  assert.deepEqual(inspectionPlan(ranges, moved).checks, [])
  table.rows[0].lower = !table.rows[0].lower
  assert.equal(tables(ranges, moved).length, 1)
})

test('a step is asked about again if other rules belong to it than before', () => {
  const item = { context: '', source: '', text: 'T' }
  const rule: Item = { ...item, id: 'rule', kind: 'rule', title: 'Refund', links: [] }
  const step = (type: 'applies' | 'ref' | '', label?: string): Item => ({
    ...{ ...item, id: 'step', kind: 'step', title: 'Cancel' },
    links: type ? [{ type, to: 'rule', ...(label && { label }) }] : [],
  })
  const kinds = (before: Item[], after: Item[]) => inspectionPlan(before, after).checks.map((c) => c.kind)
  for (const label of ['Refusal', undefined]) {
    const applies = [rule, step('applies', label)]
    const ref = [rule, step('ref', label)]
    assert.deepEqual(kinds(applies, ref), ['failure'])
    assert.deepEqual(kinds(ref, applies), ['agreement', 'failure'])
    assert.deepEqual(kinds(applies, structuredClone(applies)), [])
  }
  // The step itself is the same if the link starts at the other item or that is gone.
  const example: Item = {
    ...{ ...item, id: 'example', kind: 'example', title: 'E' },
    links: [{ type: 'tests', to: 'step' }],
  }
  assert.deepEqual(kinds([step('')], [step(''), example]), ['agreement', 'failure'])
  assert.deepEqual(kinds([step(''), example], [step('')]), ['failure'])
  // Another kind of item with the same words is another item.
  const asRule: Item = { ...step(''), kind: 'rule' }
  assert.deepEqual(kinds([asRule], [step('')]), ['failure'])
})

// Small random graphs, the same in every run.
function randomGraphs(seed: number) {
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]
  const ids = ['i0', 'i1', 'i2', 'i3', 'i4']
  const word = () => pick(['A', 'B', 'C\nD', 'pay / cash', 'x'])
  const types = ['applies', 'tests', 'shows', 'ref', 'uses', 'next', 'contains', 'explains'] as const
  const link = (): Item['links'][number] => ({
    ...{ type: pick(types), to: pick(ids) },
    ...(random() < 0.5 && { label: pick(['L', 'M']) }),
  })
  const conditions = (): Item['conditions'] => ({
    facts: [
      { id: 'f', name: word(), values: ['a', 'b'] },
      { id: 'g', name: 'G', unit: pick(['h', 'x']) },
    ],
    ...(random() < 0.5 && { first: true as const }),
    rows: ['r1', 'r2'].map((id) => {
      const g = {
        min: pick([null, 1]),
        lower: random() < 0.5,
        max: pick([null, 3]),
        upper: random() < 0.5,
      }
      return {
        id,
        when: { ...(random() < 0.6 && { f: [pick(['a', 'b'])] }), ...(random() < 0.6 && { g }) },
        result: word(),
      }
    }),
  })
  const item = (id: string): Item => {
    const kind = pick(['rule', 'step', 'step', 'screen', 'example', 'process', 'object', 'goal'] as const)
    return {
      ...{ id, kind, title: pick(['T1', 'T2', 'T3']), text: word(), context: '', source: '' },
      links: Array.from({ length: Math.floor(random() * 3) }, link),
      ...(kind === 'rule' && random() < 0.6 && { conditions: conditions() }),
    }
  }
  const edits: ((i: Item) => unknown)[] = [
    (i) => (i.title = pick(['T1', 'T2', 'T3'])),
    (i) => (i.text = word()),
    (i) => (i.links = Array.from({ length: Math.floor(random() * 3) }, link)),
    (i) => i.links.length && (pick(i.links).type = pick(types)),
    (i) => i.links.length && (pick(i.links).to = pick(ids)),
    (i) => i.links.length && (pick(i.links).label = pick(['L', 'M'])),
    (i) => i.conditions && (i.conditions = conditions()),
    (i) => i.conditions?.rows.forEach((r) => (r.id += '-new')),
    (i) => i.conditions?.rows.reverse(),
    (i) => i.conditions || (i.kind = pick(['step', 'screen', 'example', 'goal'] as const)),
  ]
  return () => {
    const before = ids.map(item)
    const after = structuredClone(before)
    for (let n = Math.ceil(random() * 3); n; n--) pick(edits)(pick(after))
    return { before, after }
  }
}

test('a question that BAAG asked before is left out only if the model would read the same as before', () => {
  const next = randomGraphs(7)
  // One pair is one question, whichever of the two names the other.
  const key = (c: Probe) => [c.kind, ...[c.item, c.other].sort()].join()
  const read = (graph: Item[]) => {
    const texts = new Map<string, string[]>()
    for (const c of inspectionPlan([], graph).checks)
      texts.set(key(c), [...(texts.get(key(c)) ?? []), c.a + '\0' + c.b])
    return texts
  }
  const contents = (texts: Map<string, string[]>, c: Probe) =>
    new Set(
      (texts.get(key(c)) ?? []).map((text) =>
        text
          .split(/\0|\n\n/)
          .sort()
          .join('\0'),
      ),
    )
  const shown = (graph: Item[], screen: string, data: string) =>
    graph.find((i) => i.id === data)!.kind === 'object' &&
    graph.some(
      (i) =>
        i.id === screen &&
        i.kind === 'screen' &&
        i.links.some((l) => l.type === 'shows' && l.to === data),
    )
  let left = 0
  for (let n = 0; n < 4000; n++) {
    const { before, after } = next()
    const asked = new Set(inspectionPlan(before, after).checks.map(key))
    // “review-2” asks exactly what version 27da15d of BAAG did.
    const missing = inspectionPlan(before, after, { rubric: 'review-2' }).checks.filter(
      // Two kinds of questions are gone, and a goal is no longer compared with anything,
      // nor a screen with the data that it shows, however else they are linked.
      (c) =>
        !asked.has(key(c)) &&
        (c.kind === 'agreement'
          ? ![c.item, c.other].some((id) => after.find((i) => i.id === id)!.kind === 'goal') &&
            !shown(after, c.item, c.other!) &&
            !shown(after, c.other!, c.item)
          : c.kind !== 'visual' && c.kind !== 'repeat'),
    )
    if (!missing.length) continue
    const then = read(before)
    const now = read(after)
    for (const c of missing) {
      left++
      const where = JSON.stringify({ missing: key(c), before, after })
      if (c.kind === 'visual') assert.equal(c.a, c.b, where)
      // The same pair can be linked twice, and the rules of a step can change places.
      else assert.deepEqual(contents(now, c), contents(then, c), where)
    }
  }
  assert.ok(left > 100, 'Too few questions were left out to show anything')
})

test('the words of an example that BAAG calculates are compared too', () => {
  const calculated: Item = {
    ...{ id: 'x', kind: 'example', title: 'By card', text: 'T', context: '', source: '' },
    links: [{ type: 'tests', to: 'fee' }],
    facts: { rule: 'fee', values: { pay: 'card' }, expected: 'Refund' },
  }
  const rule = paid(['card', 'cash'])
  const kinds = (after: Item, rubric?: string) =>
    inspectionPlan([...rule, calculated], [...rule, after], { rubric }).checks.map((c) => c.kind)
  const other = { ...calculated, text: 'Another text' }
  assert.deepEqual(kinds(other), ['agreement'])
  assert.deepEqual(kinds(other, 'review-3'), [])
  assert.deepEqual(kinds(calculated), [])
})

test('a contradiction from earlier questions stays until that very question is asked again', () => {
  const plan = inspectionPlan([], studio())
  const old = inspectionPlan([], studio(), { rubric: 'review-2' })
  const name = (c: Probe) => [c.kind, c.item, c.other].join()
  // The same question can have another place in the list of another version.
  const at = plan.checks.findIndex((c) => c.kind === 'table')
  const was = old.checks.findIndex((c) => name(c) === name(plan.checks[at]))
  const round = (rubric: string, verdict: Verdict, index: number) => ({
    ...{ rubric, model: 'm', provider: 'jev', author: 'A', time: 1 },
    answers: (rubric === 'review-2' ? old : plan).checks.map((c, i) => ({
      ...{ index: i, score: 1 },
      verdict: i === index ? verdict : c.kind === 'visual' ? ('skip' as const) : ('consistent' as const),
    })),
  })
  const status = (...rounds: ReturnType<typeof round>[]) => {
    const { conflicts, remaining, next, lost, outdated, needsReview, clear } = inspectionStatus(plan, {
      rounds,
    })
    return { conflicts, remaining, next, lost, outdated, needsReview, clear }
  }
  const ours = round(inspectionRubric, 'consistent', at)
  const other = round('review-2', 'conflict', was)
  // BAAG was an earlier version for a while. Its finding opens the question again.
  const held = status(ours, other)
  assert.deepEqual([held.remaining, held.next, held.lost, held.outdated], [1, [at], 1, 1])
  assert.deepEqual([held.needsReview, held.clear], [true, false])
  const { lostAbout } = inspectionStatus(plan, { rounds: [ours, other] })
  assert.deepEqual(lostAbout, [{ item: plan.checks[at].item, other: undefined }])
  // A round about other questions changes nothing.
  const elsewhere = { ...ours, answers: ours.answers.filter((a) => a.index !== at) }
  assert.deepEqual([status(other, elsewhere).lost, status(other, elsewhere).needsReview], [1, true])
  const again = { ...ours, answers: ours.answers.filter((a) => a.index === at) }
  const settled = status(other, elsewhere, again)
  assert.deepEqual(
    [settled.lost, settled.outdated, settled.needsReview, settled.clear],
    [0, 0, false, true],
  )
  // The same finding in two earlier rounds is one.
  assert.equal(status(other, other, elsewhere).lost, 1)
  // A contradiction in an example of a table belongs to the question about the table.
  const first = inspectionPlan([], studio(), { rubric: 'review-1' })
  const sample = first.checks.findIndex((c) => c.kind === 'sample' && c.item === plan.checks[at].item)
  assert.ok(sample >= 0)
  const oldest = {
    ...{ ...other, rubric: 'review-1' },
    answers: [{ index: sample, score: 1, verdict: 'conflict' as const }],
  }
  assert.deepEqual([status(oldest, elsewhere).lost, status(oldest, ours).lost], [1, 0])
  // A closed review still names it and does not claim that nothing was found.
  const closed = inspectionPlan([], studio(), { closed: true })
  const shown = inspectionStatus(closed, { rounds: [other, elsewhere] })
  assert.deepEqual([shown.lost, shown.clear], [1, false])
  const kept = inspectionStatus(closed, { rounds: [ours, other, elsewhere] })
  assert.deepEqual([kept.remaining, kept.lost], [0, 1])
  assert.equal(inspectionStatus(closed, { rounds: [other, ours] }).clear, true)
  // A version that this one does not know can only be read by a person.
  assert.equal(status({ ...oldest, rubric: 'later' }, ours).needsReview, true)
  // Also if no question is left at all, for example after a change of row IDs.
  const after = studio()
  for (const i of after) for (const row of i.table?.rows ?? []) row.id += '-new'
  const nothing = inspectionPlan(studio(), after)
  const found = { ...other, answers: [{ index: 0, score: 1, verdict: 'conflict' as const }] }
  const left = inspectionStatus(nothing, { rounds: [found] })
  assert.deepEqual([left.total, left.outdated, left.lost, left.needsReview], [0, 1, 1, true])
  assert.deepEqual([left.unasked, inspectionStatus(plan, { rounds: [other] }).unasked], [1, 0])
  const clean = inspectionStatus(nothing, { rounds: [round('review-2', 'consistent', 0)] })
  assert.deepEqual([clean.outdated, clean.lost, clean.needsReview], [0, 0, false])
})

test('a prototype is no question if a screen reads as it did', () => {
  const item = { context: '', source: '', text: 'T' }
  const button = (to: string): Item => ({
    ...{ ...item, id: 'screen', kind: 'screen', title: 'Pay' },
    links: [{ type: 'shows', to, label: 'Button' }],
  })
  const step = (id: string): Item => ({ ...item, id, kind: 'step', title: 'Pay by card', links: [] })
  const before = [button('a'), step('a'), step('b')]
  const after = [button('b'), step('a'), step('b')]
  const kinds = (rubric?: string) => inspectionPlan(before, after, { rubric }).checks.map((c) => c.kind)
  // The new link is compared, but nobody sees another screen.
  assert.deepEqual(kinds(), ['agreement'])
  assert.deepEqual(kinds('review-3'), ['agreement'])
  assert.deepEqual(kinds('review-2'), ['agreement', 'visual'])
})

test('a new value in a table holds a candidate of a strict project', () => {
  const example = (id: string, pay: string, expected: string): Item => ({
    ...{ id, kind: 'example', title: 'Pays by ' + pay, text: pay, context: '', source: '' },
    links: [{ type: 'tests', to: 'fee' }],
    facts: { rule: 'fee', values: { pay }, expected },
  })
  const examples = [example('x1', 'card', 'Refund'), example('x2', 'cash', 'No refund')]
  const p = initialize('Demo', [...studio(), ...paid(['card', 'cash']), ...examples], owner)
  const first = build(p)
  assert.deepEqual(first.issues, [])
  publish(p, first, owner, uid(), 1)
  apply(p, { op: 'strict', previous: false, enabled: true }, owner)
  apply(p, { op: 'branch', name: 'B', base: 1 }, owner)
  const b = p.branches.at(-1)!
  const items = paid(['card', 'cash', 'voucher'], ['card'])
  apply(p, { op: 'save', branch: ref(b), items, remove: [], note: 'Voucher' }, owner)
  apply(p, { op: 'build', base: 1, name: 'Next', branches: [ref(b)] }, owner)
  const c = p.candidates.at(-1)!
  assert.deepEqual(c.issues, [])
  assert.equal(blocked(p, c), true)
  assert.throws(() => publish(p, c, owner, uid(), 2), /semantic checks/)
})

test('a long table that many steps share is put together only when somebody reads it', () => {
  const item = { context: '', source: '', text: 'T' }
  const names = Array.from({ length: 20 }, (_, i) => ('value ' + i).padEnd(160, ' x'))
  const facts = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: id, values: names }))
  const when = Object.fromEntries(facts.map((f) => [f.id, names]))
  const rows = Array.from({ length: 50 }, (_, i) => ({ id: 'r' + i, when, result: 'x' }))
  const rule: Item = {
    ...{ ...item, id: 'rule', kind: 'rule', title: 'Rule', links: [] },
    conditions: { facts, rows },
  }
  const steps = Array.from({ length: 3000 }, (_, i): Item => {
    return { ...item, id: 's' + i, kind: 'step', title: 'S', links: [{ type: 'applies', to: 'rule' }] }
  })
  const used = process.memoryUsage().heapUsed
  const plan = inspectionPlan([], [rule, ...steps])
  const status = inspectionStatus(plan, {})
  // One such table takes 0.8 MB, and 9,001 questions carry it.
  assert.ok(process.memoryUsage().heapUsed - used < 200 * 2 ** 20)
  assert.equal(status.oversized, 3001)
  assert.equal(status.next.length, 60)
  const shared = plan.checks.find((c) => c.kind === 'agreement')!
  assert.equal(shared.size, shared.a.length + shared.b!.length)
  assert.match(shared.a, /value 19/)
})

test('a refusal question that is too long with the tables goes without them and says so', () => {
  const item = { context: '', source: '' }
  const row = (i: number) => ({ id: 'r' + i, when: {}, result: 'Refuse with reason ' + i })
  const rules = (rows: number) =>
    Array.from({ length: 7 }, (_, i): Item => {
      const facts = [{ id: 'f', name: 'Kind of client'.padEnd(120, '.'), values: ['A', 'B'] }]
      return {
        ...{ ...item, id: 'rule' + i, kind: 'rule', title: 'Rule ' + i, text: 'Words ' + i, links: [] },
        conditions: { first: true, facts, rows: Array.from({ length: rows }, (_, n) => row(n)) },
      }
    })
  const step = (list: Item[]): Item => ({
    ...{ ...item, id: 'pay', kind: 'step', title: 'Pay', text: 'The client pays.' },
    links: list.map((r) => ({ type: 'applies', to: r.id })),
  })
  const questions = (rows: number, language: 'en' | 'ru' = 'en') => {
    const list = rules(rows)
    const plan = inspectionPlan([], [...list, step(list)], { language })
    const at = plan.checks.findIndex((c) => c.kind === 'failure')
    return { check: plan.checks[at], at, plan, result: inspectionStatus(plan, {}).results[at] }
  }
  const short = questions(3)
  assert.equal(short.check.noTables, undefined)
  assert.match(short.check.b!, /Refuse with reason 2/)
  const long = questions(75)
  assert.equal(long.result.noTables, true)
  assert.equal(long.result.oversized, undefined)
  assert.equal(long.check.size, long.check.a.length + long.check.b!.length)
  // All words stay, no table stays, and each rule says what is missing.
  const sent = JSON.stringify(batch(long.plan, [long.at]))
  for (let i = 0; i < 7; i++) assert.ok(sent.includes('Words ' + i))
  assert.doesNotMatch(sent, /Refuse with reason/)
  assert.equal(sent.match(/This rule also has a table/g)?.length, 7)
  assert.match(questions(75, 'ru').check.b!, /У этого правила есть ещё таблица/)
  // The table itself is still asked about whole.
  assert.match(long.plan.checks[0].b!, /Refuse with reason 74/)
})

// A step whose refusal question fits with the tables in English and not in Russian,
// where the same table takes a few characters more.
function bilingual(): Item[] {
  const item = { context: '', source: '' }
  const facts = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: 'Fact ' + id, values: ['A', 'B'] }))
  const graph = (pad: number): Item[] => {
    const rules = Array.from({ length: 10 }, (_, k): Item => {
      const rows = Array.from({ length: 40 }, (_, n) => ({
        ...{ id: 'x' + n, when: {}, result: ('Refuse ' + n).padEnd(pad, '.') },
      }))
      return {
        ...{ ...item, id: 'r' + k, kind: 'rule', title: 'Rule ' + k, text: 'Words ' + k, links: [] },
        conditions: { first: true, facts, rows },
      }
    })
    const links = rules.map((r) => ({ type: 'applies' as const, to: r.id }))
    return [...rules, { ...item, id: 'pay', kind: 'step', title: 'Pay', text: 'The client pays.', links }]
  }
  const without = (list: Item[], language: 'en' | 'ru') =>
    !!inspectionPlan([], list, { language }).checks.find((c) => c.kind === 'failure')!.noTables
  for (let pad = 20; pad < 160; pad++) {
    const list = graph(pad)
    if (without(list, 'ru') && !without(list, 'en')) return list
  }
  throw new Error('No such length')
}
const covered = async (_url: URL, opts: RequestInit) =>
  Response.json(simulated(JSON.parse(String(opts.body)).questions, () => false))

test('an answer without the tables does not count for the question with them', async (t) => {
  const { p, store, read, tasks } = setup(t, 50)
  t.mock.method(globalThis, 'fetch', covered)
  apply(p, { op: 'language', language: 'ru' }, owner)
  apply(p, { op: 'strict', previous: false, enabled: true }, owner)
  const items = bilingual()
  apply(p, { op: 'save', branch: ref(p.branches[0]), items, remove: [], note: 'Long' }, owner)
  const { id } = build(p)
  store.save(p)
  const task = tasks.decision!
  const look = () => {
    const p = read()
    const c = p.candidates.at(-1)!
    const { plan, status } = semanticReview(p, c, !c.published, task)
    return {
      p,
      c,
      plan,
      status,
      result: status.results.find((r) => r.kind === 'failure' && r.item === 'pay')!,
    }
  }
  const ask = async () => {
    for (let { status, plan, c } = look(); status.next.length; { status, plan, c } = look())
      await inspect(store, p.id, () => owner, {
        ...{ intent: uid(), user: owner.user, consent: true, routeKey: task.key, type: 'candidate', id },
        disclosure: hash(JSON.stringify(batch(plan, status.next, task.provider))),
        ...{ revision: c.review, round: c.rounds?.length ?? 0 },
      })
  }
  const language = (language: 'en' | 'ru') => {
    const p = read()
    apply(p, { op: 'language', language }, owner)
    store.save(p)
  }
  await ask()
  assert.deepEqual([look().result.verdict, look().result.noTables], ['covered', true])
  assert.equal(blocked(look().p, look().c), false)
  // With the shorter table the question fits, so it is another question now.
  language('en')
  assert.deepEqual([look().result.verdict, look().result.noTables], [undefined, undefined])
  // So are the others that carry a table, because its words changed too.
  assert.ok(look().status.remaining > 2)
  assert.equal(blocked(look().p, look().c), true)
  await ask()
  assert.equal(blocked(look().p, look().c), false)
  assert.deepEqual([look().result.verdict, look().result.noTables], ['covered', undefined])
  // Back in Russian its own answer counts again, and only that one.
  language('ru')
  assert.deepEqual([look().result.verdict, look().result.noTables], ['covered', true])
  const { plan, c } = look()
  const others = c.rounds!.map((r) => ({ ...r, answers: r.answers.filter((a) => !a.noTables) }))
  assert.equal(inspectionStatus(plan, { rounds: others }).remaining, 1)
  // A closed review shows what it was closed with, in any language.
  const closed = read()
  closed.candidates[0].published = 1
  store.save(closed)
  for (const l of ['en', 'ru'] as const) {
    language(l)
    const { status, plan, c } = look()
    assert.equal(status.remaining, 0)
    assert.equal(!!look().result.noTables, l === 'ru')
    // Also if only the answers of the other language are there.
    const rounds = c.rounds!.map((r) => ({
      ...{
        ...r,
        answers: r.answers.filter(
          (a) =>
            a.noTables ||
            !['failure', 'repeat'].includes(plan.checks[a.index].kind) ||
            plan.checks[a.index].item !== 'pay',
        ),
      },
    }))
    const only = inspectionStatus(plan, { rounds })
    assert.deepEqual([only.remaining, only.results.filter((r) => r.noTables).length], [0, 1])
  }
})

test('a version of BAAG from before the questions without tables knows none of their answers', () => {
  const graph = bilingual()
  const plan = (rubric?: string) => inspectionPlan([], graph, { rubric, language: 'ru' })
  const at = plan().checks.findIndex((c) => c.noTables)
  assert.ok(at >= 0)
  // Version 27da15d asked “review-2”. It left such a question to a person.
  assert.ok(earlierRubrics.includes('review-2'))
  assert.notEqual(plan().rubric, 'review-2')
  const before = plan('review-2')
  assert.ok(before.checks.every((c) => !c.noTables))
  const answers = plan().checks.map((c, index) => ({
    ...{ index, score: 1, verdict: 'covered' as const },
    ...(c.noTables && { noTables: true }),
  }))
  const rounds = [{ model: 'm', provider: 'jev', author: 'A', time: 1, rubric: plan().rubric, answers }]
  assert.equal(inspectionStatus(before, { rounds }).checked, 0)
  assert.equal(inspectionStatus(before, { rounds }).needsReview, true)
})

test('answers to earlier questions stay with a closed candidate and do not count for an open one', () => {
  const p = initialize('Demo', studio(), owner)
  apply(p, { op: 'strict', previous: false, enabled: true }, owner)
  const rc = build(p)
  const earlier = inspectionPlan([], rc.graph, { rubric: 'review-1' })
  assert.ok(earlier.checks.some((c) => c.kind === 'sample' && c.b?.includes('the actual result is')))
  const answers = earlier.checks.map(({ kind }, index) => ({
    ...{ index, score: 1 },
    verdict: (kind === 'visual'
      ? 'skip'
      : ['failure', 'repeat'].includes(kind)
        ? 'covered'
        : 'consistent') as Verdict,
  }))
  rc.rounds = [{ model: 'test', provider: 'jev', author: 'A', time: 1, rubric: 'review-1', answers }]
  const status = (active: boolean) => inspectionStatus(semanticPlan(p, rc, active), rc)
  const open = status(true)
  assert.deepEqual([open.checked, open.outdated, open.needsReview], [0, 1, true])
  assert.equal(blocked(p, rc), true)
  assert.throws(() => ready(p, rc), /semantic checks/)
  // The same record of a version that was released before the upgrade.
  rc.published = 1
  const closed = status(false)
  assert.deepEqual([closed.checked, closed.outdated], [earlier.checks.length, 0])
  assert.equal(blocked(p, rc), false)
})
