import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { hash, Store } from '../src/store.ts'
import {
  initialize,
  apply,
  blocked,
  head,
  ref,
  ready,
  publish,
  preparation,
  type Project,
} from '../src/workflow.ts'
import { routing } from '../src/providers.ts'
import { allowance, evaluateModel, setPolicy } from '../src/integrations.ts'
import { inspect } from '../src/inspect-api.ts'
import { inspectionPlan, inspectionStatus, inspectionRubric, batch } from '../src/inspection.ts'
import { decode } from '../src/decision.ts'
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
    const packet = batch(plan, inspectionStatus(plan, subject).next)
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
  assert.ok(plan.checks.some((c) => c.kind === 'sample' && c.b?.includes('120 min (= 2 h 0 min)')))
  const s = inspectionStatus(plan, {})
  const packet = batch(plan, s.next)
  assert.doesNotMatch(JSON.stringify(packet), /private attachment/)
  const r = simulated(packet.questions)
  const first = r.answers.q0
  assert.equal(decode(r, packet).answers[0].verdict, 'conflict')
  assert.throws(() => decode({ ...r, answers: {} }, packet))
  first.probabilities.conflict = 0.6
  first.probabilities.consistent = 0.4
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
    { ...plan, checks: [{ kind: 'agreement', item: 'x', a: 'x'.repeat(24001) }] },
    {},
  )
  assert.equal(big.oversized, 1)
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
      /владельца/,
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
  assert.equal(c.stale, true)
})

test('strict mode needs evidence or a personal review, cannot override formal errors or publish', async (t) => {
  const { store, p, read, review } = setup(t)
  t.mock.method(globalThis, 'fetch', fake)
  apply(p, { op: 'strict', previous: false, enabled: true }, owner)
  const c = build(p)
  assert.deepEqual(c.issues, [])
  assert.throws(() => ready(p, c), /смысловая/)
  store.save(p)
  await review()
  const updated = read()
  const rc = updated.candidates[0]
  assert.equal(rc.review, 2)
  assert.ok(blocked(updated, rc))
  assert.throws(() => publish(updated, rc, owner, uid(), Date.now()), /смысловая/)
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
  await assert.rejects(review(req), /ответа|противоречив/)
  await assert.rejects(review(req), /уже принят/)
  await assert.rejects(review(), /исчерпан/)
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
  await assert.rejects(probe(), /исчерпан/)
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
  await assert.rejects(review(), /изменилось/)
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
  await assert.rejects(review(), /версия/)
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
    assert.ok(JSON.parse(data.input).q0.A)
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
  const question = { kind: 'agreement' as const, item: 'a', a: 'A', b: 'B' }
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
  assert.equal(table.length, 2)
  assert.ok(table.some((q) => q.kind === 'sample' && q.b?.includes('Refund half')))
  const notes = structuredClone(before)
  notes[0].source = 'private reference'
  assert.deepEqual(inspectionPlan(before, notes).checks, [])
})
