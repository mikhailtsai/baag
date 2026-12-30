import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import test, { type TestContext } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { acceptance } from '../src/acceptance.ts'
import { answers, findFault } from '../src/conditions.ts'
import { rowValues } from '../src/fixes.ts'
import { uid, validate, type Conditions, type Graph, type Item } from '../src/graph.ts'
import { inspectionPlan, inspectionRubric, inspectionStatus, type Verdict } from '../src/inspection.ts'
import { draftReport, prototype } from '../src/prototype.ts'
import { readingPlan } from '../src/reading.ts'
import { studio } from '../src/studio.ts'
import { action, apply, initialize, ref, type Agent } from '../src/workflow.ts'
import { publish } from './released.ts'
import { fixture } from './fixture.ts'

const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
const item = (id: string, kind: Item['kind'], links: Item['links'] = []): Item => ({
  id,
  kind,
  title: 'Item ' + id,
  text: 'Meaning of ' + id,
  links,
  context: '',
  source: '',
})
const contains = (to: string) => ({ type: 'contains' as const, to })
const large = (): Graph => [
  ...studio(),
  item(
    'sales',
    'domain',
    studio().map((n) => contains(n.id)),
  ),
  item('words', 'domain', [contains('t1'), contains('t2')]),
  item('t1', 'term'),
  item('t2', 'term'),
]

test('a mark of a read area lasts exactly as long as the area does not change', () => {
  const p = initialize('Test', large(), owner)
  const b = p.branches[0]
  const build = () => {
    apply(
      p,
      { op: 'build', name: 'V', base: p.releases.length, branches: [ref(p.branches.at(-1)!)] },
      owner,
    )
    return p.candidates.at(-1)!
  }
  const mark = (area: string, read = true, a = owner, c = p.candidates.at(-1)!) =>
    apply(p, action.parse({ op: 'read', candidate: c.id, review: c.review, area, read }), a)
  const read = () =>
    readingPlan(p, p.candidates.at(-1)!)
      .flatMap((a) => (a.read ? [a.key] : []))
      .sort()
  const first = build()
  assert.deepEqual(
    readingPlan(p, first).map((a) => a.key),
    ['sales', 'words'],
  )
  // The domain itself is an item of its area.
  assert.equal(
    readingPlan(p, first).reduce((n, a) => n + a.items.length, 0),
    first.graph.length,
  )
  const { review } = first
  mark('sales')
  mark('words')
  mark('words')
  assert.deepEqual(read(), ['sales', 'words'])
  assert.equal(p.readings!.length, 2)
  assert.equal(first.review, review)
  assert.throws(() => mark('nowhere'), /not found/)
  for (const a of [
    { ...owner, channel: 'mcp' },
    { ...owner, role: 'editor' },
  ] as Agent[])
    assert.throws(() => mark('sales', true, a), /personally/)

  const term = (text: string) => ({ ...item('t1', 'term'), text })
  const save = (items: Graph) =>
    apply(p, action.parse({ op: 'save', branch: ref(p.branches.at(-1)!), items, note: 'Edit' }), owner)
  save([term('New meaning')])
  build()
  assert.deepEqual(read(), ['sales'])
  save([item('t1', 'term')])
  build()
  assert.deepEqual(read(), ['sales', 'words'])
  // Taken off means unread, also if an earlier candidate had the same text.
  mark('words', false)
  assert.deepEqual(read(), ['sales'])
  assert.throws(() => mark('sales', true, owner, first), /out of date/)

  // The next release asks only for the changed area, removed items included.
  publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
  apply(p, { op: 'branch', base: 1, name: 'Next' }, owner)
  apply(
    p,
    action.parse({
      op: 'save',
      branch: ref(p.branches[1]),
      remove: ['t2'],
      edits: [{ item: 'words', unlink: [contains('t2')] }],
      note: 'Remove',
    }),
    owner,
  )
  const next = readingPlan(p, build())
  assert.deepEqual(
    next.map((a) => a.key),
    ['words'],
  )
  assert.deepEqual(next[0].changes.map((c) => c.id).sort(), ['t2', 'words'])
  assert.equal(next[0].read, undefined)
  assert.equal(b.state, 'released')
})

const ordered: Conditions = {
  first: true,
  facts: [
    { id: 'paid', name: 'Paid', values: ['Yes', 'No'] },
    { id: 'hours', name: 'Before start', unit: 'hours' },
  ],
  rows: [
    { id: 'unpaid', when: { paid: ['No'] }, result: 'Nothing to return' },
    {
      id: 'early',
      when: { hours: { min: 24, lower: true, max: null, upper: false } },
      result: 'Return all',
    },
    { id: 'rest', when: {}, result: 'Return half' },
  ],
}

test('in an ordered table the first matching row decides, and a row that never decides is found', () => {
  const at = (paid: string, hours: number) => answers(ordered, { paid, hours }).map((r) => r.id)
  assert.deepEqual([at('No', 30), at('Yes', 24), at('Yes', 23)], [['unpaid'], ['early'], ['rest']])
  assert.equal(findFault(ordered), undefined)
  assert.equal(findFault({ ...ordered, first: undefined })?.kind, 'overlap')
  const [a, b, c] = ordered.rows
  assert.deepEqual(findFault({ ...ordered, rows: [c, a, b] }), {
    kind: 'never',
    row: 'Nothing to return',
  })
  assert.equal(findFault({ ...ordered, rows: [a, b] })?.kind, 'missing')
  // The proposed example for each row is decided by that row.
  for (const row of ordered.rows) assert.deepEqual(answers(ordered, rowValues(ordered, row)), [row])

  // An example that also matches a later row does not cover this later row.
  const rule: Item = { ...item('refund', 'rule'), conditions: ordered }
  const example = (id: string, values: Record<string, string | number>, expected: string): Item => ({
    ...item(id, 'example', [{ type: 'tests', to: 'refund' }]),
    facts: { rule: 'refund', values, expected },
  })
  const e1 = example('e1', { paid: 'No', hours: 30 }, 'Nothing to return')
  const e2 = example('e2', { paid: 'Yes', hours: 24 }, 'Return all')
  const e3 = example('e3', { paid: 'Yes', hours: 1 }, 'Return half')
  const missed = (g: Graph) =>
    validate(g)
      .filter((i) => i.id === 'refund')
      .map((i) => i.message)
  assert.equal(missed([rule, e1]).length, 2)
  assert.deepEqual(missed([rule, e1, e2, e3]), [])
  // A row that never decides needs no example and does not hide the other rows.
  const idle = {
    ...rule,
    conditions: { ...ordered, rows: [a, { ...a, id: 'again', result: 'Never' }, b, c] },
  }
  const found = missed([idle, e1, e2])
  assert.deepEqual(
    [found.length, found[0].includes('never decides'), found[1].includes('Return half')],
    [2, true, true],
  )
})

// Runs the page of the prototype without a browser.
function results(html: string) {
  const data = html.match(/<script[^>]*id="data"[^>]*>([\s\S]*?)<\/script>/)![1]
  const script = [...html.matchAll(/<script(?![^>]*id="data")[^>]*>([\s\S]*?)<\/script>/g)].at(-1)![1]
  const buttons = JSON.parse(data).rules.flatMap((r: { samples: { key: string }[] }) =>
    r.samples.map((s) => ({ dataset: { case: s.key }, nextElementSibling: { textContent: '' } })),
  ) as { dataset: { case: string }; nextElementSibling: { textContent: string }; onclick?: () => void }[]
  for (const b of buttons)
    Object.assign(b, {
      setAttribute() {},
      closest: () => ({ querySelectorAll: () => [b] }),
    })
  runInNewContext(script, {
    document: {
      getElementById: () => ({ textContent: data }),
      querySelectorAll: (q: string) => (q === 'form' ? [] : buttons),
    },
  })
  return buttons.map((b) => {
    b.onclick!()
    return b.nextElementSibling.textContent
  })
}
test('the prototype decides an ordered table like the specification, and can show one area', () => {
  const rule: Item = {
    ...item('order', 'rule'),
    conditions: ordered,
  }
  const facts = (id: string, values: Record<string, string | number>, expected: string): Item => ({
    ...item(id, 'example', [{ type: 'tests', to: 'order' }]),
    facts: { rule: 'order', values, expected },
  })
  const extra = [
    rule,
    facts('o1', { paid: 'No', hours: 30 }, 'Nothing to return'),
    facts('o2', { paid: 'Yes', hours: 24 }, 'Return all'),
    facts('o3', { paid: 'Yes', hours: 1 }, 'Return half'),
  ]
  const graph = [
    ...large(),
    item(
      'orders',
      'domain',
      extra.map((n) => contains(n.id)),
    ),
    ...extra,
  ]
  const p = initialize('Test', graph, owner)
  const branches = [ref(p.branches[0])]
  const all = draftReport(p, 0, branches)
  const one = draftReport(p, 0, branches, 'orders')
  assert.equal(one.checks, 3)
  assert.equal(draftReport(p, 0, branches, 'sales').checks, all.checks - 3)
  // The process has the rule of its step and the examples of that rule.
  assert.ok(draftReport(p, 0, branches, 'process').checks > 0)
  assert.equal(draftReport(p, 0, branches, 'words').afterUrl, null)
  assert.throws(() => draftReport(p, 0, branches, 'order'), /area or a process/)
  assert.equal(all.checks, acceptance(graph).length)
  const html = prototype(p, Object.fromEntries(new URL(one.afterUrl!, 'http://x').searchParams))
  assert.deepEqual(results(html).sort(), ['Nothing to return', 'Return all', 'Return half'])
})

test('open questions start with exact values and the most connected steps, and keep their index', () => {
  const plan = inspectionPlan([], large())
  assert.deepEqual(
    [...plan.order].sort((a, b) => a - b),
    plan.checks.map((_, i) => i),
  )
  const kinds = plan.order.map((i) => plan.checks[i].kind)
  assert.equal(kinds[0], 'table')
  assert.equal(kinds.at(-1), 'failure')
  assert.ok(kinds.lastIndexOf('agreement') < kinds.indexOf('failure'))
  const { next } = inspectionStatus(plan, {})
  assert.deepEqual(next, plan.order.slice(0, next.length))
})

async function connected(
  t: TestContext,
  f: Awaited<ReturnType<typeof fixture>>,
  scope: 'read' | 'write',
) {
  let cookie = ''
  const web = async (path: string, body: unknown) => {
    const r = await fetch(f.origin + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: f.origin, Cookie: cookie },
      body: JSON.stringify(body),
    })
    assert.equal(r.status, 200)
    if (r.headers.has('Set-Cookie')) cookie = r.headers.getSetCookie()[0].split(';')[0]
    return r.json()
  }
  await web('login', { name: 'user', password: uid() })
  const { id } = await web('projects', { name: 'Test', graph: large() })
  const { token } = await web('projects/' + id + '/connect', { op: 'key', scope, label: 'A' })
  const c = new Client({ name: 'test', version: '1' })
  t.after(() => c.close())
  await c.connect(
    new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }),
  )
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name, arguments: args })
    const { text } = (r.content as { text: string }[])[0]
    return r.isError ? { error: text } : JSON.parse(text)
  }
  return { web, call, id }
}
test('an agent reads several items at once and learns which are missing', async (t) => {
  const f = await fixture(false)
  t.after(f.close)
  const { web, call, id } = await connected(t, f, 'read')
  const branch = f.store.read(id).branches[0].id
  const at = { branch, revision: 1 }
  const many = await call('read_spec', { ...at, items: ['step', 'none', 'refund', 'step'] })
  assert.deepEqual(
    many.items.map((x: { item: Item }) => x.item.id),
    ['step', 'refund'],
  )
  assert.deepEqual(many.missing, ['none'])
  const { branch: _, rev, base, ...one } = await call('read_spec', { ...at, item: 'refund' })
  assert.deepEqual(many.items[1], one)
  assert.ok(many.items[0].incoming.length)
  assert.match((await call('read_spec', { ...at, items: ['step'], kind: 'rule' })).error, /Choose either/)

  const p = f.store.read(id)
  const candidate = apply(p, { op: 'build', name: 'V', base: 0, branches: [ref(p.branches[0])] }, owner)
  f.store.save(p)
  const mark = { op: 'read', candidate, review: 1, area: 'words', read: true }
  await web('projects/' + id + '/change', { intent: uid(), cmd: mark })
  const { reading } = await call('review', { candidate })
  assert.deepEqual([reading.areas, reading.read, reading.open[0].area], [2, 1, 'sales'])
  const { scopes } = await call('preview', { base: 0, branches: [{ id: branch, rev: 1 }] })
  assert.ok(scopes.some((s: { id: string }) => s.id === 'sales'))
})

test('a repeated build answers as the first time and shows the state now', async (t) => {
  const f = await fixture(false)
  t.after(f.close)
  const { call, id } = await connected(t, f, 'write')
  const p = f.store.read(id)
  const change = { op: 'build', name: 'V', base: 0, branches: [ref(p.branches[0])] }
  const first = await call('prepare', { intent: 'build', change })
  assert.equal(first.status, 'Ready for review')
  assert.deepEqual(await call('prepare', { intent: 'build', change }), first)
  const later = f.store.read(id)
  apply(later, { op: 'return', candidate: first.id, reason: 'Again' }, owner)
  f.store.save(later)
  const { latest, ...again } = await call('prepare', { intent: 'build', change })
  assert.deepEqual(again, first)
  assert.equal(latest.status, 'Needs changes')
  assert.equal(f.store.read(id).candidates.length, 1)
  // A receipt of an earlier version has only the ID.
  f.store.run("UPDATE receipts SET result=json_object('id',?) WHERE intent='build'", first.id)
  assert.equal((await call('prepare', { intent: 'build', change })).status, 'Needs changes')
})

// What a check has answered moves its question to another place in the list.
function answered(f: Awaited<ReturnType<typeof fixture>>, id: string, index: number, verdict: Verdict) {
  const p = f.store.read(id)
  const target = p.candidates.at(-1) ?? p.branches[0].versions[0]
  target.rounds ??= []
  target.rounds.push({
    rubric: inspectionRubric,
    author: 'Owner',
    time: Date.now(),
    provider: 'jev',
    model: 'm',
    answers: [{ index, verdict, score: 1 }],
  })
  f.store.save(p)
}
test('the pages of a review never lose a conflict that is found while they are read', async (t) => {
  const f = await fixture(false)
  t.after(f.close)
  const { call, id } = await connected(t, f, 'read')
  const places = (r: { semantic: { checks: { items: { index: number }[] } } }) =>
    r.semantic.checks.items.map((c) => c.index)
  const branch = { branch: f.store.read(id).branches[0].id, revision: 1 }
  const read = async (at: object) => {
    const pages = [await call('review', { ...at, limit: 2 })]
    while (pages.at(-1).next) pages.push(await call('review', pages.at(-1).next))
    return pages
  }
  for (const build of [false, true]) {
    let at: object = branch
    if (build) {
      const p = f.store.read(id)
      const made = apply(p, { op: 'build', name: 'V', base: 0, branches: [ref(p.branches[0])] }, owner)
      f.store.save(p)
      at = { candidate: made }
    }
    const before = await read(at)
    assert.ok(before.length > 2)
    const [first] = before
    const order = before.flatMap(places)
    assert.equal(new Set(order).size, first.semantic.checks.total)
    // The check ends between two pages and finds something on the second one.
    const found = order[4]
    answered(f, id, found, 'conflict')
    const refused = await call('review', first.next)
    assert.match(refused.error, /first page/)
    const after = await read(at)
    assert.equal(places(after[0])[0], found)
    assert.deepEqual(
      after.flatMap(places).toSorted((a, b) => a - b),
      order.toSorted((a, b) => a - b),
    )
    // An offset alone does not say which pages it goes on from.
    assert.match((await call('review', { ...at, offset: 3, limit: 3 })).error, /next/)
  }
})
test('the pages of a review also notice other edits, and a reply does not disturb them', async (t) => {
  const f = await fixture(false)
  t.after(f.close)
  const { call, id } = await connected(t, f, 'write')
  const act = (cmd: object) => {
    const p = f.store.read(id)
    const made = apply(p, action.parse(cmd), owner)
    f.store.save(p)
    return made
  }
  const head = () => ref(f.store.read(id).branches[0])
  const rename = (item: string) =>
    act({ op: 'patch', branch: head(), item, fields: { title: 'Other ' + item }, note: 'Edit' })
  // Twenty words are twenty changes and no question.
  const words = Array.from({ length: 20 }, (_, i) => item('word' + i, 'term'))
  const planned = { ...item('plan', 'rule'), later: true }
  act({ op: 'save', branch: head(), items: [...words, planned], remove: [], note: 'Words' })
  const candidate = act({ op: 'build', name: 'V', base: 0, branches: [head()] })
  const changed = /^409: .* changed since its first page/
  // All checks fit on the first page, and another list still goes on.
  const { total } = (await call('review', { candidate })).semantic.checks
  const first = await call('review', { candidate, limit: total })
  assert.ok(first.changes.total > total)
  const second = await call('review', first.next)
  assert.equal(second.changes.items.length, Math.min(total, first.changes.total - total))
  assert.equal(second.semantic.checks.items.length, 0)
  // Work on the branch goes on after the candidate, twice.
  for (const item of ['t1', 't2']) {
    const { next } = await call('review', { candidate, limit: 3 })
    rename(item)
    assert.match((await call('review', next)).error, changed)
  }
  // A question about a planned item does not close the candidate, but it is in its list.
  const before = await call('review', { candidate, limit: 3 })
  act({ op: 'question', branch: head(), item: 'plan', body: 'How much?' })
  assert.equal(before.questions.total, 0)
  assert.equal((await call('review', { candidate })).questions.total, 1)
  assert.match((await call('review', before.next)).error, changed)
  // A question of a reader is new in its list. The reply to it stays at its place.
  const { next } = await call('review', { candidate, limit: 3 })
  act({ op: 'discuss', at: { type: 'candidate', id: candidate, rev: 1 }, item: 't1', body: 'Why?' })
  assert.match((await call('review', next)).error, changed)
  const asked = await call('review', { candidate, limit: 3 })
  const reply = { op: 'reply', discussion: asked.discussions.items[0].id, body: 'Because.' }
  assert.equal((await call('prepare', { intent: uid(), change: reply })).error, undefined)
  assert.equal((await call('review', asked.next)).offset, 3)
})
test('an offset alone never joins two versions', async (t) => {
  const f = await fixture(false)
  t.after(f.close)
  const { call, id } = await connected(t, f, 'read')
  const p = f.store.read(id)
  apply(p, { op: 'build', name: 'V', base: 0, branches: [ref(p.branches[0])] }, owner)
  publish(p, p.candidates[0], owner, uid(), Date.now())
  f.store.save(p)
  for (const [name, args] of [
    ['read_spec', { query: '', limit: 2 }],
    ['read_spec', { area: 'sales', limit: 2 }],
    ['read_spec', { branch: p.branches[0].id, query: '', limit: 2 }],
    ['changes', { limit: 2 }],
  ] as const) {
    const first = await call(name, args)
    assert.equal((await call(name, first.next)).offset, 2)
    const { next } = first
    for (const pin of ['edition', 'revision', 'since'].filter((k) => k in next))
      assert.match((await call(name, { ...next, [pin]: undefined })).error, /Pass next/)
  }
})
