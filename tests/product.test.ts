import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { feedback } from '../src/feedback.ts'
import { checks, gaps, openGaps } from '../src/gaps.ts'
import { graphSchema, kinds, uid, validate, type Graph, type Item } from '../src/graph.ts'
import { maxProjectMiB } from '../src/limits.ts'
import { areaOutline, byKind } from '../src/outline.ts'
import { productStates, productTotals, touched } from '../src/product.ts'
import { explainedMessages, requirements } from '../src/requirements.ts'
import { checkSources, presentationSchema } from '../src/presentation.ts'
import { pack, unpack } from '../src/snapshots.ts'
import { studio } from '../src/studio.ts'
import { apply, head, initialize, preparation, publish, ref, type Agent } from '../src/workflow.ts'
import { fixture } from './fixture.ts'

const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
const agent: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'mcp' }
const step = (id: string): Item => ({
  id,
  kind: 'step',
  title: 'Step ' + id,
  text: 'Result of ' + id,
  links: [],
  context: '',
  source: '',
})
const start = () => {
  const p = initialize('Test', studio(), owner, 'en')
  const b = p.branches[0]
  const send = (change: object, a = agent) =>
    apply(p, preparation.parse({ branch: ref(b), note: 'Edit', ...change }), a)
  const item = (id: string) => head(b).graph.find((n) => n.id === id)!
  return { p, b, send, item }
}

test('a new step, its actor and its process fit into one revision without sending other links', () => {
  const { b, send, item } = start()
  const client = item('client')
  send({
    op: 'save',
    items: [step('call')],
    edits: [
      { item: 'client', link: [{ type: 'acts', to: 'call' }] },
      { item: 'process', link: [{ type: 'contains', to: 'call' }], fields: { title: 'Cancel and call' } },
      { item: 'step', link: [{ type: 'next', to: 'call', label: 'By phone' }] },
    ],
  })
  assert.equal(b.versions.length, 2)
  assert.deepEqual(item('client'), { ...client, links: [...client.links, { type: 'acts', to: 'call' }] })
  assert.equal(item('process').title, 'Cancel and call')
  // The same link again is no change, and no revision.
  send({ op: 'patch', item: 'client', link: [{ type: 'acts', to: 'call' }] })
  assert.equal(b.versions.length, 2)
  // A label is never lost silently.
  const relabel = { type: 'next', to: 'call', label: 'Always' }
  assert.throws(() => send({ op: 'patch', item: 'step', link: [relabel] }), /another label/)
  send({ op: 'patch', item: 'step', unlink: [{ type: 'next', to: 'call' }], link: [relabel] })
  assert.deepEqual(item('step').links.at(-1), relabel)
})

test('a refused edit stores nothing of its batch', () => {
  const { b, send } = start()
  const good = { item: 'goal', fields: { title: 'Other' } }
  for (const [edits, message] of [
    [[good, { item: 'missing', fields: { title: 'Other' } }], /Cannot find the item to edit/],
    [[good, { item: 'client', unlink: [{ type: 'acts', to: 'process' }] }], /No such link to remove/],
    [[good, good], /Duplicate change/],
    [[{ item: 'goal' }], /No fields to edit/],
    [
      [{ item: 'client', fields: { links: [] }, link: [{ type: 'acts', to: 'step' }] }],
      /either all links/,
    ],
  ] as const)
    assert.throws(() => send({ op: 'save', edits }), message)
  assert.throws(() => send({ op: 'save', remove: ['goal'], edits: [good] }), /Duplicate change/)
  assert.equal(b.versions.length, 1)
})

test('the answer names new remarks, also on items that were not touched', () => {
  const before = studio()
  assert.deepEqual(feedback(before, before).new.total, 0)
  const alone = [...before, step('lonely')]
  const added = feedback(before, alone)
  assert.ok(added.new.items.every((t) => t.id === 'lonely'))
  assert.equal(added.remaining.blocking, validate(alone).length)
  assert.equal(feedback(alone, before).resolved, added.new.total)
  const cut = before.filter((n) => n.id !== 'client')
  assert.ok(feedback(before, cut).new.items.some((t) => t.id !== 'client'))
})

test('a new remark with the words of an old one is reported', () => {
  const row = (id: string, min: number | null, max: number | null, result: string) => ({
    id,
    min,
    lower: min !== null,
    max,
    upper: false,
    result,
  })
  const rule = (...rows: ReturnType<typeof row>[]): Item => ({
    ...step('fee'),
    kind: 'rule',
    table: { unit: 'hours', rows },
  })
  const example: Item = {
    ...step('low'),
    kind: 'example',
    links: [{ type: 'tests', to: 'fee' }],
    sample: { rule: 'fee', input: 1, expected: 'No' },
  }
  const table = rule(row('a', null, 5, 'No'), row('b', 5, 9, 'Yes'), row('c', 9, null, 'No'))
  const words = 'Missing numeric example for «No»'
  // One of two equal remarks more.
  const more = feedback([...studio(), table, example], [...studio(), table])
  assert.equal(more.new.items.filter((t) => t.message === words).length, 1)
  // One went and another came.
  const high = { ...example, sample: { ...example.sample!, input: 10 } }
  const other = feedback([...studio(), table, example], [...studio(), table, high])
  assert.equal(other.new.items.filter((t) => t.message === words).length, 1)
  assert.ok(other.resolved >= 1)
})

test('an answer of the owner stays until its item changes', () => {
  const { p, b, send, item } = start()
  apply(p, { op: 'question', branch: ref(b), item: 'refund', body: 'How long?' }, agent)
  const question = head(b).questions[0].id
  apply(p, { op: 'answer', branch: ref(b), question, answer: 'A day' }, owner)
  const answer = () => head(b).questions[0].answer
  send({ op: 'save', items: [item('refund'), step('call')] })
  send({
    op: 'save',
    items: [step('more')],
    edits: [{ item: 'refund', fields: { title: item('refund').title } }],
  })
  assert.equal(answer(), 'A day')
  send({ op: 'patch', item: 'refund', fields: { text: 'New' } })
  assert.equal(answer(), undefined)
})

test('a refusal names every item that is in the way', () => {
  const { send } = start()
  const many = Array.from({ length: 30 }, (_, i) => step('own-' + i))
  send({ op: 'save', items: many })
  assert.throws(
    () => send({ op: 'save', items: many.map((n) => ({ ...n, title: 'Other' })) }),
    (e: Error) => many.every((n) => e.message.includes(n.id + ' «')),
  )
})

test('a statement about the product holds for the exact description and survives everything else', () => {
  const { p, b, send, item } = start()
  const at = { branch: b.id, revision: 1 }
  const observe = (items: object[], a = agent, where: object = at) =>
    apply(p, preparation.parse({ op: 'observe', at: where, version: 'commit-1', items }), a)
  const state = (id: string) => productStates(p, head(b).graph).get(id)?.state
  observe([
    { item: 'refund', result: 'matches', places: ['src/refund.ts'] },
    { item: 'step', result: 'differs', note: 'The server asks twice' },
  ])
  assert.equal(b.versions.length, 1)
  assert.deepEqual([state('refund'), state('step'), state('goal')], ['matches', 'differs', undefined])
  assert.equal(
    productTotals(head(b).graph, productStates(p, head(b).graph)).unchecked,
    studio().length - 2,
  )

  // Notes for the author are not a new requirement. A new text is.
  const notes = [{ title: 'Call', text: 'Ask the desk', source: '' }]
  send({ op: 'patch', item: 'refund', fields: { notes } })
  assert.equal(state('refund'), 'matches')
  send({ op: 'patch', item: 'refund', clear: ['notes'] })
  send({ op: 'patch', item: 'refund', fields: { source: 'Letter' } })
  assert.equal(state('refund'), 'matches')
  const { text } = item('refund')
  send({ op: 'patch', item: 'refund', fields: { text: text + ' New.' } })
  assert.equal(state('refund'), 'changed')
  observe([{ item: 'refund', result: 'differs', note: 'Not built' }], agent, {
    branch: b.id,
    revision: 5,
  })
  assert.equal(state('refund'), 'differs')
  // Back to the earlier text, its own statement counts again.
  send({ op: 'patch', item: 'refund', fields: { text } })
  assert.equal(state('refund'), 'matches')
  assert.equal(p.observations!.length, 3)

  // A release has the same descriptions, so the statements hold there too.
  apply(p, { op: 'build', name: 'First', base: 0, branches: [ref(b)] }, owner)
  const c = p.candidates[0]
  observe([{ item: 'goal', result: 'matches' }])
  assert.equal(c.stale, false)
  assert.equal(c.review, 1)
  publish(p, c, owner, uid(), Date.now())
  assert.equal(productStates(p, c.graph).get('refund')?.state, 'matches')
  observe([{ item: 'step', result: 'matches' }], agent, { release: 1 })
  assert.equal(state('step'), 'matches')
  assert.deepEqual(unpack(JSON.parse(JSON.stringify(pack(p)))).observations, p.observations)

  observe([{ item: 'step', result: 'unknown' }], agent, { release: 1 })
  assert.equal(state('step'), undefined)
  const saved = structuredClone(p.observations)
  assert.throws(() => observe([{ item: 'goal', result: 'differs' }]), /how the product differs/)
  assert.throws(
    () =>
      observe([
        { item: 'goal', result: 'matches' },
        { item: 'no', result: 'matches' },
      ]),
    /not found/,
  )
  assert.throws(() => observe([{ item: 'goal', result: 'matches' }], agent, { release: 9 }), /not found/)
  assert.throws(
    () => observe([{ item: 'goal', result: 'matches' }], { ...agent, role: 'viewer' }),
    /Read only/,
  )
  assert.deepEqual(p.observations, saved)
})

test('changed files select files, lines and folders, never a similar name', () => {
  const at = (...places: string[]) => touched({ places }, ['src/orders/limits.ts', './web/form.tsx'])
  assert.ok(at('src/orders/limits.ts:12-20'))
  assert.ok(at('src/orders/') && at('src') && at('web/form.tsx'))
  assert.ok(!at('src/order') && !at('src/orders/limits') && !at('form.tsx'))
  assert.ok(touched({}, ['any']))
})

test('every message of the blocking checks is explained in the requirements', () => {
  const source = ['graph', 'gaps'].map((f) => readFileSync('src/' + f + '.ts', 'utf8')).join('\n')
  const literal = /(?:\bissue\(\s*|message:\s*)'((?:[^'\\]|\\.)+)'/g
  const messages = [...source.matchAll(literal)].map((m) => m[1])
  assert.ok(messages.length > 30)
  const known = explainedMessages()
  for (const m of messages)
    // Two messages start with a value and are explained in exactExamples.
    if (!['For ', 'At '].includes(m))
      assert.ok(
        known.some((k) => m.startsWith(k)),
        m,
      )
  const all = requirements()
  assert.deepEqual(
    all.kinds.map((k) => k.kind),
    [...kinds],
  )
  const advised = new Set(
    [...all.everyItem.advice, ...all.kinds.flatMap((k) => k.advice ?? [])].map((a) => a.check),
  )
  assert.deepEqual([...advised].sort(), [...checks].sort())
  assert.ok(requirements('constraint').kinds[0].blocks!.length)
})

test('a time from the table of a linked rule is not a gap', () => {
  const rule = (id: string, edge: number, text: string, links: Item['links'] = []): Item => ({
    ...step(id),
    kind: 'rule',
    text,
    links,
    table: {
      unit: 'hours',
      rows: [
        { id: 'a', min: null, lower: false, max: edge, upper: false, result: 'No' },
        { id: 'b', min: edge, lower: true, max: null, upper: false, result: 'Yes' },
      ],
    },
  })
  const odd = (g: Graph) => gaps(g).filter((x) => x.check === 'number' && x.id === 'refund')
  const courier = rule('courier', 2, 'A courier arrives.')
  const text = 'Refund before 24 hours. The courier needs 2 hours.'
  assert.equal(odd([rule('refund', 24, text), courier])[0].detail, '2 hours')
  assert.deepEqual(odd([rule('refund', 24, text, [{ type: 'ref', to: 'courier' }]), courier]), [])
  assert.deepEqual(odd([rule('refund', 24, text + ' [Courier](#item=courier)'), courier]), [])
  assert.equal(
    odd([rule('refund', 24, 'After 3 hours', [{ type: 'ref', to: 'courier' }]), courier]).length,
    1,
  )
})

test('the outline of an area shows processes, steps and rules, and loses no item', () => {
  const g = studio()
  const { processes, rules, rest } = areaOutline(g, g)
  assert.deepEqual(
    processes[0].steps.map((s) => s.step.id),
    ['step'],
  )
  assert.deepEqual(
    processes[0].steps[0].actors.map((a) => a.id),
    ['client', 'desk'],
  )
  const refund = processes[0].steps[0].rules.find((r) => r.rule.id === 'refund')!
  assert.ok(refund.examples.some((e) => e.id === 'boundary'))
  const seen = new Set([
    ...processes.flatMap((x) => [
      x.process,
      ...x.examples,
      ...x.rules.flatMap((r) => [r.rule, ...r.examples]),
    ]),
    ...processes.flatMap((x) =>
      x.steps.flatMap((s) => [s.step, ...s.examples, ...s.rules.flatMap((r) => [r.rule, ...r.examples])]),
    ),
    ...rules.flatMap((r) => [r.rule, ...r.examples]),
    ...rest,
  ])
  assert.deepEqual(new Set(g), seen)
})

test('the lists of an area page miss no kind of item', () => {
  const all = kinds.map((kind) => ({ ...step(kind), kind }))
  assert.deepEqual(new Set(byKind(all)), new Set(all))
  assert.equal(byKind(all).length, all.length)
})

test('an agent tries, saves, compares and finds what to compare again over MCP', async (t) => {
  const f = await fixture(false)
  t.after(f.close)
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
  const { id } = await web('projects', { name: 'Test', graph: studio() })
  const { token } = await web('projects/' + id + '/connect', { op: 'key', scope: 'write', label: 'A' })
  const c = new Client({ name: 'test', version: '1' })
  t.after(() => c.close())
  await c.connect(
    new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }),
  )
  const raw = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await c.callTool({ name, arguments: args })
    return { failed: !!r.isError, text: (r.content as { text: string }[])[0].text }
  }
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await raw(name, args)
    assert.ok(!r.failed, r.text)
    return JSON.parse(r.text)
  }
  const branch = f.store.read(id).branches[0].id
  const versions = () => f.store.read(id).branches[0].versions.length
  const change = { op: 'save', branch: { id: branch, rev: 1 }, items: [step('call')], note: 'Call' }

  const tried = await call('try_change', { change })
  // Nobody saves by mistake with an argument that this version does not know.
  assert.ok((await raw('prepare', { intent: 'one', change, dryRun: true })).failed)
  assert.equal(versions(), 1)
  const saved = await call('prepare', { intent: 'one', change })
  assert.equal(versions(), 2)
  assert.deepEqual(saved.items, tried.items)
  assert.deepEqual(saved.remarks, tried.remarks)
  assert.ok(
    saved.remarks.new.items.some((x: { id: string; blocks: boolean }) => x.id === 'call' && x.blocks),
  )
  const fix = {
    op: 'patch',
    branch: { id: branch, rev: 2 },
    item: 'client',
    link: [{ type: 'acts', to: 'call' }],
    note: 'Who',
  }
  assert.equal((await call('prepare', { intent: 'two', change: fix })).remarks.resolved, 1)
  assert.deepEqual(await call('prepare', { intent: 'one', change }).then((r) => r.remarks), saved.remarks)
  const branchOnly = { op: 'branch', name: 'No', base: 0 }
  assert.ok((await raw('try_change', { change: branchOnly })).failed)
  // A trial fails where the save would, also at the size of the project.
  const next = { ...change, branch: { id: branch, rev: 3 }, items: [step('more')] }
  const limit = f.store.projectBytes
  f.store.projectBytes = f.store.bytes(id)
  for (const [name, args] of [
    ['try_change', {}],
    ['prepare', { intent: 'large' }],
  ] as const)
    assert.match((await raw(name, { ...args, change: next })).text, /can use up to/)
  f.store.projectBytes = limit

  // A repeated request is answered about its own revision.
  const again = await call('prepare', { intent: 'one', change })
  assert.deepEqual([again.head.rev, again.latest.rev, saved.head.rev], [2, 3, 2])
  assert.deepEqual(again.items, saved.items)
  // The version before this one kept only the ID in its receipt.
  f.store.run("UPDATE receipts SET result=json_object('id',?) WHERE intent='one'", branch)
  assert.deepEqual(await call('prepare', { intent: 'one', change }), again)
  const unchanged = { op: 'save', branch: { id: branch, rev: 3 }, items: [], note: 'Nothing' }
  assert.equal((await call('prepare', { intent: 'same', change: unchanged })).head.rev, 3)

  const at = { branch, revision: 3 }
  const observed = await call('prepare', {
    intent: 'four',
    change: {
      op: 'observe',
      at,
      version: 'abc',
      items: [
        { item: 'refund', result: 'matches', places: ['src/refund.ts'] },
        { item: 'step', result: 'differs', note: 'Asks twice', places: ['web/'] },
        { item: 'goal', result: 'matches' },
      ],
    },
  })
  assert.deepEqual(observed.product, {
    matches: 2,
    differs: 1,
    changed: 0,
    unchecked: studio().length - 2,
  })
  assert.equal(versions(), 3)
  const ids = async (args: object) =>
    (await call('product', args as Record<string, unknown>)).items.map((n: { id: string }) => n.id).sort()
  assert.deepEqual(await ids({}), ['step'])
  assert.deepEqual(await ids({ since: 'abc', files: ['src/refund.ts'] }), ['goal', 'refund'])
  assert.deepEqual(await ids({ since: 'abc', files: ['web/form.tsx'] }), ['goal', 'step'])
  assert.ok((await raw('product', { since: 'other', files: ['a'] })).failed)
  const found = await call('read_spec', { ...at, query: 'refund', kind: 'rule' })
  const refund = found.items.find((n: { id: string }) => n.id === 'refund')
  assert.deepEqual(
    [refund.source, refund.product.state],
    [studio().find((n) => n.id === 'refund')!.source, 'matches'],
  )
  assert.ok((await raw('product', { since: 'abc' })).failed)
  assert.equal((await ids({ state: 'unchecked', limit: 60 })).length, studio().length - 2)
  assert.equal((await call('read_spec', { ...at, item: 'step' })).product.note, 'Asks twice')
  assert.equal((await call('read_spec', { ...at, item: 'client' })).product.state, 'unchecked')
  const { storage } = await call('review', at)
  // A changed description needs a comparison, whatever files changed.
  const edit = {
    op: 'patch',
    branch: { id: branch, rev: 3 },
    item: 'refund',
    fields: { text: 'New' },
    note: 'N',
  }
  await call('prepare', { intent: 'five', change: edit })
  const elsewhere = { op: 'observe', at: { branch, revision: 4 }, version: 'def' }
  const client = [{ item: 'client', result: 'matches', places: ['a'] }]
  await call('prepare', { intent: 'six', change: { ...elsewhere, items: client } })
  assert.deepEqual(await ids({ since: 'abc', files: ['other'] }), ['goal', 'refund'])
  assert.equal((await call('product', { since: 'abc', files: ['other'] })).otherVersions, 1)
  assert.ok(storage.used > 0 && storage.used + storage.left === storage.limit)
  assert.equal((await call('requirements', { kind: 'process' })).kinds.length, 1)
})

test('the specification of BAAG describes these rules without defects', () => {
  const proposal = JSON.parse(readFileSync('spec/proposals/r8.json', 'utf8'))
  const graph = graphSchema.parse(proposal.items)
  assert.equal(proposal.base, 7)
  assert.deepEqual(validate(graph), [])
  assert.deepEqual(openGaps(graph), [])
  checkSources(presentationSchema.parse(proposal.presentation), graph)
  assert.doesNotMatch(JSON.stringify(proposal), /\p{Script=Cyrillic}/u)
  // The size it promises is the size that the studio allows.
  const size = graph.find((n) => n.id === 'SZ1')!.table!
  assert.equal(size.rows[0].max, maxProjectMiB)
})
