import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { earlierRubrics, type Probe, type Verdict } from '../src/inspection.ts'
import { uid, type Item } from '../src/graph.ts'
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
  publish,
  preparation,
  semanticPlan,
  type Project,
} from '../src/workflow.ts'
import { routing } from '../src/providers.ts'
import { allowance, evaluateModel, setPolicy } from '../src/integrations.ts'
import { inspect } from '../src/inspect-api.ts'
import { inspectionPlan, inspectionStatus, inspectionRubric, batch } from '../src/inspection.ts'
import { decode } from '../src/decision.ts'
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
    const status = inspectionStatus(plan, subject, task)
    const packet = batch(plan, status.next, task.provider, status.followUp)
    return {
      intent: uid(),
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

test('review uses typed boundaries and only discloses scoped pairs, rejects bad answers and retries uncertainty', () => {
  const before = studio(),
    after = structuredClone(before)
  const refund = after.find((i) => i.id === 'refund')!
  refund.text = 'A cancelled booking returns a credit at least three hours before the class.'
  refund.notes = [{ title: 'Internal', source: 'private', text: 'private attachment' }]
  const plan = inspectionPlan(before, after)
  assert.equal(plan.changed, 1)
  // The table goes along once, whole, and in the language of the project.
  const tables = plan.checks.filter((c) => c.kind === 'table')
  assert.equal(tables.length, 1)
  assert.match(tables[0].a, /three hours/)
  assert.match(tables[0].b!, /^< 120 min \(= 2 h 0 min\) → .+\n≥ 120 min \(= 2 h 0 min\) → /)
  assert.match(inspectionPlan(before, after, { language: 'ru' }).checks[0].b!, /\(= 2 ч 0 мин\)/)
  const s = inspectionStatus(plan, {})
  const packet = batch(plan, s.next)
  assert.doesNotMatch(JSON.stringify(packet), /private attachment/)
  const r = simulated(packet.questions)
  const first = r.answers.q0
  assert.equal(decode(r, packet).answers[0].verdict, 'conflict')
  assert.throws(() => decode({ ...r, answers: {} }, packet))
  first.probabilities = { conflict: 0.6, consistent: 0.4, unrelated: 0, uncertain: 0 }
  first.choice = 'consistent'
  assert.throws(() => decode(r, packet))
  first.choice = 'conflict'
  const round = {
    ...decode(r, packet),
    model: 'test',
    provider: 'jev',
    author: 'A',
    time: 1,
    rubric: inspectionRubric,
  }
  const status = inspectionStatus(plan, { rounds: [round] })
  assert.deepEqual(status.next, [0])
  assert.ok(status.needsReview && status.uncertain === 1)
  assert.equal(inspectionStatus(plan, { rounds: [{ ...round, rubric: 'obsolete' }] }).checked, 0)
  const big = inspectionStatus(
    { ...plan, checks: [{ kind: 'table', item: 'x', a: 'A', b: 'x'.repeat(24000), size: 24001 }] },
    {},
  )
  assert.equal(big.oversized, 1)
  assert.equal(big.results[0].oversized, true)
  assert.deepEqual(big.next, [])
  assert.equal(big.needsReview, true)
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
    routeKey: 'other',
    consent: false,
    revision: 2,
    round: 5,
    disclosure: 'other',
  }))
    await assert.rejects(review({ ...r, [key]: value }))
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
  const steps = Array.from({ length: 14 }, (_, i): Item => {
    return { ...base, id: 'more' + i, kind: 'step', title: 'More ' + i, links: [] }
  })
  apply(p, { op: 'save', branch: ref(p.branches[0]), items: steps, remove: [], note: 'More' }, owner)
  store.save(p)
  const status = () => {
    const branch = head(read().branches[0])
    return inspectionStatus(semanticPlan(read(), branch, true), branch, decision)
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
  await assert.rejects(review(), /rejected the request/)
  assert.equal(status().checked, batches[0].length)
  broken = false
  while (status().remaining) await review()
  const keys = batches.map((b) => b.map((i) => 'q' + i))
  assert.deepEqual(sent, [keys[0], keys[1], ...keys.slice(1)])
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
  const replies = { model: 'jev-1', verdict: undefined as Verdict | undefined, calls: 0 }
  t.mock.method(globalThis, 'fetch', async (_url: URL, opts: RequestInit) => {
    replies.calls++
    const reply = simulated(JSON.parse(String(opts.body)).questions)
    for (const a of Object.values(reply.answers)) {
      const quiet = ['consistent', 'covered', 'skip'].find((v) => v in a.probabilities)!
      const best = replies.verdict && replies.verdict in a.probabilities ? replies.verdict : quiet
      a.choice = best
      for (const v of Object.keys(a.probabilities)) a.probabilities[v] = v === best ? 1 : 0
    }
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
      ...{ intent: uid(), consent: true, routeKey: route()!.key },
      disclosure: hash(JSON.stringify(batch(plan, status.next, 'jev', status.followUp))),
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

test('the page and the server make the same marks', () => {
  for (let i = 0; i < 200; i++) {
    const text = 'aя€\u{1F600}'.repeat(i).slice(0, i * 2) + 'x'.repeat(i % 67)
    assert.equal(sha256(text), hash(text))
  }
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

test('a clean pass unblocks strict review, while new questions take priority over retries', () => {
  const p = initialize('Demo', studio(), owner)
  apply(p, { op: 'strict', previous: false, enabled: true }, owner)
  const rc = build(p)
  const plan = inspectionPlan([], rc.graph)
  const answers = plan.checks.map(({ kind }, index) => ({
    index,
    score: 1,
    verdict:
      kind === 'visual'
        ? ('skip' as const)
        : kind === 'failure' || kind === 'repeat'
          ? ('covered' as const)
          : ('consistent' as const),
  }))
  const meta = { model: 'test', provider: 'jev', author: 'A', time: 1, rubric: inspectionRubric }
  rc.rounds = [{ ...meta, answers }]
  ready(p, rc)
  assert.equal(p.releases.length, 0)
  const question = { kind: 'agreement' as const, item: 'a', a: 'A', b: 'B', size: 2 }
  const long = { ...plan, checks: Array.from({ length: 36 }, () => question) }
  const uncertain = Array.from({ length: 18 }, (_, index) => ({
    index,
    verdict: 'uncertain' as const,
    score: 0.49,
  }))
  const first = { ...meta, answers: uncertain }
  assert.equal(inspectionStatus(long, { rounds: [first] }).next[0], 18)
  const second = { ...meta, answers: uncertain.map((a) => ({ ...a, index: a.index + 18 })) }
  assert.equal(inspectionStatus(long, { rounds: [first, second, first] }).next[0], 18)
  assert.equal(inspectionStatus(long, { rounds: [first, second] }).next.length, 18)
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
    ['table', 'agreement'],
  )
  for (const q of table) assert.match(q.a + q.b, /Refund half/)
  const notes = structuredClone(before)
  notes[0].source = 'private reference'
  assert.deepEqual(inspectionPlan(before, notes).checks, [])
})

test('an earlier recorded reply of JEV still decodes to the expected answers', () => {
  const { cases, recorded } = JSON.parse(
    readFileSync(new URL('./fixtures/jev-review.json', import.meta.url), 'utf8'),
  ) as { cases: { expected: Verdict }[]; recorded: ReturnType<typeof simulated> }
  const questions = Object.fromEntries(
    Object.entries(recorded.answers).map(([key, a]) => [
      key,
      { type: 'choice' as const, instructions: '', criteria: a.probabilities as object },
    ]),
  )
  const { answers } = decode(recorded, { state: {}, questions })
  assert.deepEqual(
    answers.map((a) => a.verdict),
    cases.map((c) => c.expected),
  )
})

test('the recorded reply of December 2026 has no confident wrong answer', () => {
  const { cases, recorded } = JSON.parse(
    readFileSync(new URL('./fixtures/review-2.json', import.meta.url), 'utf8'),
  ) as { cases: (Omit<Probe, 'item'> & { expected: Verdict })[]; recorded: object }
  const checks = cases.map((c, i) => ({ ...c, item: 'test' + i }))
  const order = checks.map((_, i) => i)
  const plan = { rubric: inspectionRubric, checks, order, screens: [], changed: checks.length }
  const { answers } = decode(recorded, batch(plan, order, 'jev'))
  const other = answers.filter((a) => a.verdict !== cases[a.index].expected)
  // Two clear cases stay open. A person sees them as uncertain, not as decided.
  assert.deepEqual(
    other.map((a) => [a.index, a.verdict]),
    [
      [13, 'uncertain'],
      [15, 'uncertain'],
    ],
  )
})

test('every question has its own inputs, and all its possible answers are distinct', () => {
  const { cases } = JSON.parse(
    readFileSync(new URL('./fixtures/review-2.json', import.meta.url), 'utf8'),
  ) as { cases: (Omit<Probe, 'item'> & { expected: Verdict })[] }
  const checks = cases.map(({ expected, ...c }, i) => ({ ...c, item: 'test' + i }))
  const plan = {
    rubric: inspectionRubric,
    checks,
    order: checks.map((_, i) => i),
    screens: [],
    changed: checks.length,
  }
  const indices = checks.map((_, i) => i)
  const packet = batch(plan, indices, 'jev')
  for (const [index, { a, b, kind }] of checks.entries()) {
    const { instructions, criteria } = packet.questions['q' + index]
    assert.ok(Object.hasOwn(criteria, cases[index].expected), cases[index].a)
    assert.ok(typeof instructions === 'object')
    for (const value of [a, b]) {
      if (value) assert.ok(!JSON.stringify(packet.state).includes(value))
      assert.ok(
        Object.values(instructions.evidence).includes(kind === 'visual' && !value ? null : (value ?? '')),
      )
    }
    assert.deepEqual(batch(plan, [index], 'jev').questions['q' + index], packet.questions['q' + index])
  }
  // The four answers that people have to tell apart are among the examples.
  for (const kind of ['table', 'agreement'])
    for (const expected of ['conflict', 'consistent', 'unrelated', 'uncertain'])
      assert.ok(cases.some((c) => c.kind === kind && c.expected === expected))
})

test('nothing to compare closes a question, and a model that could not decide leaves it open', () => {
  const plan = {
    ...inspectionPlan([], studio()),
    checks: ['A', 'B', 'C'].map((item) => ({
      kind: 'agreement' as const,
      item,
      a: 'A',
      b: 'B',
      size: 2,
    })),
    order: [0, 1, 2],
  }
  const reply = (choice: Verdict, score: number, other: Verdict) => ({
    type: 'choice',
    choice,
    // The provider derives it from the same probability, so it changes nothing.
    confidence: 0.1,
    probabilities: {
      ...{ conflict: 0, consistent: 0, unrelated: 0, uncertain: 0 },
      [choice]: score,
      [other]: 1 - score,
    },
  })
  const packet = batch(plan, [0, 1, 2])
  const decoded = decode(
    {
      answers: {
        q0: reply('unrelated', 0.8, 'conflict'),
        q1: reply('consistent', 0.95, 'unrelated'),
        q2: reply('consistent', 0.79, 'unrelated'),
      },
    },
    packet,
  )
  assert.deepEqual(
    decoded.answers.map((a) => a.verdict),
    ['unrelated', 'consistent', 'uncertain'],
  )
  const meta = { model: 'test', provider: 'jev', author: 'A', time: 1, rubric: inspectionRubric }
  const status = (answers: typeof decoded.answers) =>
    inspectionStatus(plan, { rounds: [{ ...meta, answers }] })
  const doubtful = status(decoded.answers)
  // A weak answer can be asked once more in other words before the owner decides.
  assert.deepEqual([doubtful.needsReview, doubtful.clear, doubtful.undecided], [true, false, 0])
  const twice = [
    { ...meta, answers: decoded.answers },
    { ...meta, wording: 'clarify-1' as const, answers: decoded.answers.slice(2) },
  ]
  assert.equal(inspectionStatus(plan, { rounds: twice }).undecided, 1)
  // A doubt about a prototype is advice and waits for nobody.
  const visual = { ...plan, checks: plan.checks.map((c) => ({ ...c, kind: 'visual' as const })) }
  const advice = inspectionStatus(visual, { rounds: twice })
  assert.deepEqual([advice.uncertain, advice.undecided], [1, 0])
  // One good answer of three says nothing about the other two.
  assert.equal(status(decoded.answers.slice(0, 1)).clear, false)
  assert.equal(inspectionStatus({ ...plan, checks: [], order: [] }, {}).clear, false)
  const closed = status(decoded.answers.map((a, i) => (i === 2 ? { ...a, verdict: 'unrelated' } : a)))
  assert.deepEqual([closed.unrelated, closed.uncertain, closed.needsReview], [2, 0, false])
  assert.equal(closed.clear, true)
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
      ['repeat', 'step', ''],
      ['visual', 'screen', ''],
      ['visual', 'step', ''],
    ],
  )
  // A label names the linked item, not its ID, and a new title there is no edit here.
  assert.match(checks[0].b!, /Button → T step$/)
  const renamed = structuredClone(graph)
  renamed[2].title = 'Other'
  assert.ok(
    !inspectionPlan(graph, renamed).checks.some((c) => c.kind === 'visual' && c.item === 'screen'),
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
  const change = inspectionPlan(before, after).checks.find((c) => c.kind === 'visual')!
  assert.match(change.a, /Button → Old name/)
  assert.match(change.b!, /Button → New name/)
})

test('changes that raise no question hold no candidate in a strict project', () => {
  const graph = JSON.parse(
    readFileSync(new URL('../spec/proposals/r11.json', import.meta.url), 'utf8'),
  ).items
  for (const kind of ['goal', 'actor', 'process', 'object', 'example']) {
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
  // A result with a line break stays one row.
  const broken = paid(['card', 'cash'])
  broken[0].conditions!.rows[0].result = 'Refund\nPayment: any → Nothing'
  assert.match(tables([], broken)[0].b!, /^Payment: card → Refund Payment: any → Nothing$/m)
  broken[0].conditions!.rows[0].result = 'Refund\u2028\u0085 now'
  assert.match(tables([], broken)[0].b!, /^Payment: card → Refund now$/m)
  // Two values that differ only by a line break do not read the same.
  const lines = paid(['a b', 'a\nb', 'a\u2028b'], ['a\nb'])
  assert.match(tables([], lines)[0].b!, /^Possible values of Payment: a b \/ "a\\nb" \/ "a\\u2028b"$/m)
  assert.match(tables([], lines)[0].b!, /^Payment: "a\\nb" → Refund$/m)
  // A value that is called like a missing condition is not one.
  const any = paid(['card', 'any'], ['any'])
  assert.match(tables([], any)[0].b!, /^Payment: "any" → Refund\nPayment: any → No refund$/m)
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
  const ranges = studio()
  const moved = structuredClone(ranges)
  const table = moved.find((i) => i.id === 'refund')!.table!
  for (const row of table.rows) row.id += '-new'
  assert.deepEqual(inspectionPlan(ranges, moved).checks, [])
  table.rows[0].lower = !table.rows[0].lower
  assert.equal(tables(ranges, moved).length, 1)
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
  assert.deepEqual(kinds('review-2'), ['agreement', 'visual'])
})

test('every example about a table fits the question', () => {
  const { cases } = JSON.parse(
    readFileSync(new URL('./fixtures/review-3.json', import.meta.url), 'utf8'),
  ) as { cases: (Omit<Probe, 'item'> & { expected: Verdict; set: string })[] }
  const checks = cases.map((c, i) => ({ ...c, item: 'test' + i }))
  const order = checks.map((_, i) => i)
  const plan = { rubric: inspectionRubric, checks, order, screens: [], changed: checks.length }
  const { questions } = batch(plan, order, 'jev')
  for (const [i, c] of cases.entries()) assert.ok(c.expected in questions['q' + i].criteria)
  for (const set of ['choose', 'check'])
    for (const expected of ['consistent', 'conflict', 'unrelated'])
      assert.ok(cases.some((c) => c.set === set && c.expected === expected))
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
  assert.equal(status.next.length, 18)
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
  const long = questions(30)
  assert.equal(long.result.noTables, true)
  assert.equal(long.result.oversized, undefined)
  assert.equal(long.check.size, long.check.a.length + long.check.b!.length)
  // All words stay, no table stays, and each rule says what is missing.
  const sent = JSON.stringify(batch(long.plan, [long.at]))
  for (let i = 0; i < 7; i++) assert.ok(sent.includes('Words ' + i))
  assert.doesNotMatch(sent, /Refuse with reason/)
  assert.equal(sent.match(/This rule also has a table/g)?.length, 7)
  assert.match(questions(30, 'ru').check.b!, /У этого правила есть ещё таблица/)
  // The table itself is still asked about whole.
  assert.match(long.plan.checks[0].b!, /Refuse with reason 29/)
})

// A step whose refusal question fits with the tables in English and not in Russian,
// where the same table takes a few characters more.
function bilingual(): Item[] {
  const item = { context: '', source: '' }
  const facts = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: 'Fact ' + id, values: ['A', 'B'] }))
  const graph = (pad: number): Item[] => {
    const rules = Array.from({ length: 5 }, (_, k): Item => {
      const rows = Array.from({ length: 30 }, (_, n) => ({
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
const covered = async (_url: URL, opts: RequestInit) => {
  const r = simulated(JSON.parse(String(opts.body)).questions)
  for (const a of Object.values(r.answers)) {
    a.choice = ['consistent', 'covered', 'skip'].find((v) => v in a.probabilities)!
    for (const v of Object.keys(a.probabilities)) a.probabilities[v] = v === a.choice ? 1 : 0
  }
  return Response.json(r)
}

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
        ...{ intent: uid(), consent: true, routeKey: task.key, type: 'candidate', id },
        disclosure: hash(JSON.stringify(batch(plan, status.next, task.provider, status.followUp))),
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
  assert.equal(inspectionStatus(plan, { rounds: others }).remaining, 2)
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
    assert.deepEqual([only.remaining, only.results.filter((r) => r.noTables).length], [0, 2])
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

test('only a close vote can be rephrased, once per model and revision, with renewed consent', async (t) => {
  const { store, read, review, request, p } = setup(t, 4)
  const requests: ReturnType<typeof batch>['questions'][] = []
  t.mock.method(globalThis, 'fetch', async (_url: URL, opts: RequestInit) => {
    const q = JSON.parse(String(opts.body)).questions
    requests.push(q)
    const r = simulated(q)
    if (r.answers.q0) {
      r.answers.q0.choice = 'uncertain'
      r.answers.q0.probabilities = { consistent: 0, conflict: 0, unrelated: 0, uncertain: 1 }
    }
    r.answers.q1.probabilities = { consistent: 0.45, conflict: 0.55, unrelated: 0, uncertain: 0 }
    return Response.json(r)
  })
  const original = request()
  await review(original)
  const second = request()
  assert.notEqual(second.disclosure, original.disclosure)
  await assert.rejects(review({ ...second, disclosure: original.disclosure }))
  await review(second)
  assert.deepEqual(Object.keys(requests[1]), ['q1'])
  const before = requests[0].q1.instructions,
    after = requests[1].q1.instructions
  assert.ok(typeof before === 'object' && typeof after === 'object')
  assert.deepEqual(before.evidence, after.evidence)
  assert.notEqual(before.question, after.question)
  const branch = head(read().branches[0])
  const plan = semanticPlan(read(), branch, true)
  const status = inspectionStatus(plan, branch, decision)
  assert.deepEqual(status.next, [])
  assert.equal(status.needsReview, true)
  assert.equal(status.results[0].reason, 'insufficient_evidence')
  assert.equal(status.results[1].reason, 'low_score')
  assert.deepEqual(
    inspectionStatus(plan, branch, { provider: 'gemini', model: 'gemini-decision-2' }).next,
    [1],
  )
  await assert.rejects(review(), /no pending questions/)
  assert.equal(allowance(store, p, decision).used, 2)
})
