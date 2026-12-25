import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { feedback as compare } from '../src/feedback.ts'
import { checks, gaps, openGaps } from '../src/gaps.ts'
import { graphSchema, kinds, uid, validate, type Graph, type Item } from '../src/graph.ts'
import { maxProjectMiB } from '../src/limits.ts'
import { areaOutline, byKind, inOrder } from '../src/outline.ts'
import { productStates, productTotals, touching } from '../src/product.ts'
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
const state = (graph: Graph) => ({ graph, questions: [] })
const feedback = (before: Graph, after: Graph) => compare(state(before), state(after))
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
  const missing = ['one', 'two'].map((item) => ({ item, fields: { title: 'Other' } }))
  assert.throws(() => send({ op: 'save', edits: missing }), /to edit: one, two/)
  assert.throws(() => send({ op: 'save', remove: ['one', 'two'] }), /to delete: one, two/)
  assert.throws(
    () => send({ op: 'save', remove: ['three'], edits: missing }),
    /to delete: three\. Cannot find the item to edit: one, two/,
  )
  assert.throws(() => send({ op: 'save', remove: ['goal'], edits: [good] }), /Duplicate change/)
  assert.throws(
    () => send({ op: 'save', remove: ['goal', 'three'], edits: [good, ...missing] }),
    /to one item: goal\. .*to delete: three\. .*to edit: one, two/,
  )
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
  // Also next to a wrong replacement.
  assert.throws(
    () =>
      send({
        op: 'save',
        items: many.map((n) => ({ ...n, title: 'Other' })),
        replace: ['none', 'own-1', 'nobody'],
      }),
    (e: Error) =>
      many.every((n) => e.message.includes(n.id + ' «') === (n.id !== 'own-1')) &&
      /none, nobody/.test(e.message),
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

  // A planned item is not compared. Its statement counts again without the mark.
  const seen = p.observations!.length
  send({ op: 'patch', item: 'refund', fields: { later: true } })
  assert.equal(state('refund'), undefined)
  assert.equal(productTotals(head(b).graph, productStates(p, head(b).graph)).planned, 1)
  send({ op: 'patch', item: 'refund', clear: ['later'] })
  assert.equal(state('refund'), 'matches')
  assert.equal(p.observations!.length, seen)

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
  const touched = touching(['src/orders/limits.ts', './web/form.tsx', 'src/orders-old/a.ts'])
  const at = (...places: string[]) => touched({ places })
  assert.ok(at('src/orders/limits.ts:12-20'))
  assert.ok(at('src/orders/') && at('src') && at('web/form.tsx') && at('.') && at('./'))
  assert.ok(!at('src/order') && !at('src/orders/limits') && !at('form.tsx') && !at('zzz') && !at('a'))
  assert.ok(at('zzz', 'web'))
  assert.ok(touched({}))
  assert.ok(!touching([])({ places: ['src'] }))
})

test('many statements and many changed files are compared quickly', () => {
  const files = Array.from({ length: 10000 }, (_, i) => `src/part${i % 100}/file${i}.ts`)
  const places = Array.from({ length: 50 }, (_, i) => `lib/none${i}.ts:${i + 1}`)
  const start = performance.now()
  const touched = touching(files)
  for (let i = 0; i < 2000; i++) assert.ok(!touched({ places }))
  // The first version needed about 25 seconds for this.
  assert.ok(performance.now() - start < 3000)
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
  // Binary fractions make no difference.
  const exact = {
    ...rule('exact', 252, 'Exact'),
    table: { ...rule('exact', 252, '').table!, unit: 'seconds' },
  }
  const small = rule('refund', 24, 'Refund 0.07 hours before.', [{ type: 'ref', to: 'exact' }])
  assert.deepEqual(odd([small, exact]), [])
  // A real difference is still seen, however small.
  const close = rule('refund', 24, 'Refund 252.0004 seconds before.', small.links)
  assert.equal(odd([close, exact]).length, 1)
  // A table of another unit says nothing about time.
  const weight = { ...rule('weight', 2, 'Weight'), table: { ...courier.table!, unit: 'kg' } }
  const zero = 'Refund 0 hours before.'
  assert.equal(odd([rule('refund', 24, zero, [{ type: 'ref', to: 'weight' }]), weight]).length, 1)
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

test('many links are added and removed in one edit quickly and in order', () => {
  const { send, item } = start()
  const terms = Array.from({ length: 20000 }, (_, i) => ({ ...step('t' + i), kind: 'term' as const }))
  send({ op: 'save', items: terms })
  const old = item('goal').links
  const link = terms.map((t) => ({ type: 'ref' as const, to: t.id }))
  const started = performance.now()
  send({ op: 'patch', item: 'goal', link })
  assert.deepEqual(item('goal').links, [...old, ...link])
  send({ op: 'patch', item: 'goal', unlink: link.slice(1), link: [link[5]] })
  assert.deepEqual(item('goal').links, [...old, link[0], link[5]])
  assert.ok(performance.now() - started < 3000)
})

test('steps are listed as they happen, whatever the order of the links', () => {
  const flow = (next: Record<string, string[]>) =>
    inOrder(
      Object.entries(next).map(([id, to]) => ({
        ...step(id),
        links: to.map((to) => ({ type: 'next' as const, to })),
      })),
    )
      .map((s) => s.id)
      .join(' ')
  assert.equal(flow({ step: ['middle'], end: [], middle: ['end'] }), 'step middle end')
  assert.equal(flow({ d: [], c: ['d'], b: ['d'], a: ['b', 'c'] }), 'a c b d')
  // A loop with an entry, a loop without one, and links that leave the process.
  assert.equal(flow({ d: [], c: ['d', 'b'], b: ['c'], a: ['b'] }), 'a b c d')
  assert.equal(flow({ a: ['b'], b: ['a', 'other'] }), 'a b')
  // The exit of a loop never comes before the loop.
  assert.equal(flow({ end: [], middle: ['step'], step: ['middle', 'end'] }), 'middle step end')
  assert.equal(flow({ end: [], a: ['end', 'b'], c: ['b', 'end'], b: ['c'] }), 'a b c end')
  // A loop is entered where the step before it leads.
  assert.equal(flow({ p: ['q'], q: ['p'], start: ['q'] }), 'start q p')
  const g = studio().map((n) =>
    n.id === 'process'
      ? {
          ...n,
          links: [...['end', 'middle'].map((to) => ({ type: 'contains' as const, to })), ...n.links],
        }
      : n.id === 'step'
        ? { ...n, links: [...n.links, { type: 'next' as const, to: 'middle' }] }
        : n,
  )
  g.push(step('end'), { ...step('middle'), links: [{ type: 'next', to: 'end' }] })
  assert.deepEqual(
    areaOutline(g, g).processes[0].steps.map((s) => s.step.id),
    ['step', 'middle', 'end'],
  )
})

test('an area with a very long process opens quickly', () => {
  const count = 20000
  const open = (next: (i: number) => number[]) => {
    const steps = Array.from({ length: count }, (_, i) => ({
      ...step('s' + i),
      links: next(i)
        .filter((to) => to >= 0 && to < count)
        .map((to) => ({ type: 'next' as const, to: 's' + to })),
    }))
    const process: Item = {
      ...step('long'),
      kind: 'process',
      links: steps.map((s) => ({ type: 'contains', to: s.id })),
    }
    const g = [process, ...steps]
    return areaOutline(g, g).processes[0].steps.map((s) => s.step.id)
  }
  const started = performance.now()
  // Listed from the last step to the first, then with a way back from each step,
  // then in thousands of separate loops.
  assert.deepEqual(open((i) => [i - 1]).slice(0, 2), ['s19999', 's19998'])
  assert.deepEqual(open((i) => [i - 1, i + 1]).slice(0, 2), ['s0', 's1'])
  assert.equal(new Set(open((i) => [i ^ 1])).size, count)
  // Less than half a second. Searching all steps for each one takes four.
  assert.ok(performance.now() - started < 2500)
})

test('a step that many processes share is read once', () => {
  const count = 4000
  const all = (name: string) => Array.from({ length: count }, (_, i) => name + i)
  const links = (type: 'applies' | 'next' | 'contains' | 'tests', ids: string[]) =>
    ids.map((to) => ({ type, to }))
  const of = (id: string, kind: Item['kind'], links: Item['links'] = []) => ({ ...step(id), kind, links })
  const g = [
    ...all('process').map((id, i) => of(id, 'process', links('contains', ['shared', 'end' + i]))),
    of('shared', 'step', [...links('applies', all('rule')), ...links('next', all('end'))]),
    ...all('end').map((id) => of(id, 'step')),
    ...all('rule').map((id) => of(id, 'rule')),
    of('case', 'example', links('tests', all('rule'))),
  ]
  const started = performance.now()
  const { processes, rest } = areaOutline(g, g)
  const time = performance.now() - started
  const [first] = processes[0].steps
  assert.deepEqual([first.step.id, first.rules.length, rest.length], ['shared', count, 0])
  for (const [i, { steps }] of processes.entries()) {
    assert.equal(steps[0], first)
    assert.equal(steps[1].step.id, 'end' + i)
  }
  // Less than a third of a second. Reading the step in each process takes four.
  assert.ok(time < 1500, Math.round(time) + ' ms')
})

test('a large change names every remark that it added', () => {
  const terms = Array.from({ length: 60 }, (_, i) => ({
    ...step('t' + i),
    kind: 'term' as const,
    text: '',
  }))
  const added = feedback(studio(), [...studio(), ...terms]).new
  assert.equal(added.total, 60)
  const named = [...added.items.map((t) => t.id), ...added.more!.flatMap((m) => m.items)]
  assert.deepEqual(new Set(named), new Set(terms.map((t) => t.id)))
  assert.ok(added.more!.every((m) => m.blocks && m.message === 'Description required'))
})

test('a related link does not serve a goal, and every unfinished mark is named', () => {
  const goal = studio().find((n) => n.id === 'goal')!
  const issues = (type: 'ref' | 'uses' | undefined, text = goal.text) =>
    validate(
      studio().map((n) =>
        n.id === 'goal' ? { ...n, text, links: type ? goal.links.map((l) => ({ ...l, type })) : [] } : n,
      ),
    ).map((i) => i.message)
  const message = 'Link the goal to a process or constraint'
  assert.deepEqual([issues('uses'), issues('ref'), issues(undefined)], [[], [message], [message]])
  const known = requirements('goal')
  assert.match(known.kinds[0].blocks!.find((n) => n.message === message)!.rule, /ref only explains/)
  const { rule } = known.everyItem.blocks.find((n) => n.message === 'Unfinished text «')!
  const source = readFileSync('src/gaps.ts', 'utf8')
  assert.equal(source.match(/TODO\|TBD\|FIXME\|XXX/g)?.length, 1)
  for (const mark of [
    'TODO',
    'TBD',
    'FIXME',
    'XXX',
    '???',
    'to be decided',
    'to be defined',
    'to be confirmed',
    'уточнить у заказчика',
    'уточнить у клиента',
    'уточнить у владельца',
    'будет уточнено',
    'нужно уточнить',
    'надо уточнить',
  ]) {
    assert.ok(rule.includes(mark), mark)
    assert.deepEqual(issues('uses', 'Text ' + mark), ['Unfinished text «' + mark + '»'])
  }
})

test('an example in words needs a value, choices or assertions', () => {
  const change = (id: string, fields: Partial<Item>) =>
    studio().map((n) => (n.id === id ? { ...n, ...fields } : n))
  const loose = (fields: Partial<Item>) =>
    gaps(change('late', { sample: undefined, ...fields })).some((g) => g.check === 'loose')
  const choices = ['a', 'b'].map((label) => ({ label, outcome: 'Result', source: 'refund' }))
  assert.deepEqual([loose({}), loose({ choices })], [true, false])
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

  // The search says when nothing matches fully, and the outline names the file.
  const outline = await call('read_spec', { branch })
  assert.equal(outline.file, f.origin + '/mcp?branch=' + branch + '&revision=1')
  const words = 'refund xylophone'
  const unmatched = await call('read_spec', { branch, query: words })
  assert.deepEqual([unmatched.total, unmatched.items], [0, []])
  assert.ok(unmatched.near.items.some((n: { id: string }) => n.id === 'refund'))
  assert.equal((await call('read_spec', { branch, source: 'no/such/file.ts' })).total, 0)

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
    planned: 0,
  })
  assert.equal(versions(), 3)
  const ids = async (args: object) =>
    (await call('product', { branch, ...args })).items.map((n: { id: string }) => n.id).sort()
  assert.deepEqual(await ids({}), ['step'])
  // Without a release nothing is read until the caller names the draft.
  const nothing = await call('product', {})
  assert.deepEqual([nothing.release, nothing.items], [null, undefined])
  assert.deepEqual(await ids({ since: 'abc', files: ['src/refund.ts'] }), ['goal', 'refund'])
  assert.deepEqual(await ids({ since: 'abc', files: ['web/form.tsx'] }), ['goal', 'step'])
  assert.ok((await raw('product', { branch, since: 'other', files: ['a'] })).failed)
  const found = await call('read_spec', { ...at, query: 'refund', kind: 'rule' })
  const refund = found.items.find((n: { id: string }) => n.id === 'refund')
  assert.deepEqual(
    [refund.source, refund.product.state],
    [studio().find((n) => n.id === 'refund')!.source, 'matches'],
  )
  assert.ok((await raw('product', { branch, since: 'abc' })).failed)
  assert.equal((await ids({ state: 'unchecked', limit: 60 })).length, studio().length - 2)
  assert.equal((await call('read_spec', { ...at, item: 'step' })).product.note, 'Asks twice')
  assert.equal((await call('read_spec', { ...at, item: 'client' })).product.state, 'unchecked')
  // The next page holds although the first one was compared again meanwhile.
  const page = await call('product', { ...at, since: 'abc', files: ['x'], limit: 1 })
  assert.equal(page.next, undefined)
  const observe = (intent: string, items: object[], revision = 3, version = 'abc') =>
    call('prepare', { intent, change: { op: 'observe', at: { branch, revision }, version, items } })
  const differ = [
    { item: 'client', result: 'differs', note: 'A' },
    { item: 'desk', result: 'differs', note: 'B' },
  ]
  const recorded = await observe('p1', differ)
  const first = await call('product', { ...at, state: 'differs', limit: 1 })
  await observe('p2', [{ item: first.items[0].id, result: 'matches' }])
  const second = await call('product', { ...first.next, limit: 60 })
  assert.deepEqual([first.items[0].id, ...second.items.map((n: { id: string }) => n.id)].sort(), [
    'client',
    'desk',
    'step',
  ])
  // A repeated statement answers as the first time and records nothing.
  assert.deepEqual(await observe('p1', differ), recorded)
  assert.equal((await call('read_spec', { ...at, item: first.items[0].id })).product.state, 'matches')
  await observe('p3', [
    { item: 'client', result: 'unknown' },
    { item: 'desk', result: 'unknown' },
  ])
  assert.ok((await raw('product', { offset: 1 })).failed)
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
  const others = async (since: string) =>
    (await call('product', { branch, since, files: ['other'] })).otherVersions
  // The rule was compared with abc, also if its description changed since.
  assert.deepEqual([await others('abc'), await others('def')], [1, 3])

  // A planned item is called planned everywhere.
  const plan = {
    op: 'patch',
    branch: { id: branch, rev: 4 },
    item: 'desk',
    fields: { later: true },
    note: 'P',
  }
  await call('prepare', { intent: 'seven', change: plan })
  const later = { branch, revision: 5 }
  assert.equal((await call('read_spec', { ...later, item: 'desk' })).product.state, 'planned')
  assert.deepEqual(await ids({ state: 'planned' }), ['desk'])
  assert.ok(!(await ids({ state: 'unchecked', limit: 60 })).includes('desk'))
  assert.equal((await call('product', later)).totals.planned, 1)
  const search = await call('read_spec', { ...later, query: 'desk', kind: 'actor' })
  assert.equal(search.items.find((n: { id: string }) => n.id === 'desk').product.state, 'planned')

  // An edit that opens a question again says so, before and after saving.
  const p = f.store.read(id)
  apply(p, { op: 'question', branch: { id: branch, rev: 5 }, item: 'goal', body: 'How long?' }, agent)
  const question = head(p.branches[0]).questions[0].id
  apply(p, { op: 'answer', branch: { id: branch, rev: 6 }, question, answer: 'A day' }, owner)
  f.store.save(p)
  const reopen = {
    op: 'patch',
    branch: { id: branch, rev: 7 },
    item: 'goal',
    fields: { title: 'Other' },
    note: 'R',
  }
  const expected = await call('try_change', { change: reopen })
  const actual = await call('prepare', { intent: 'eight', change: reopen })
  for (const { remarks } of [
    expected,
    actual,
    await call('prepare', { intent: 'eight', change: reopen }),
  ]) {
    assert.equal(remarks.new.items[0].message, 'Question for owner · How long?')
    assert.equal(remarks.new.items[0].blocks, true)
  }
  const { issues } = await call('review', { branch, revision: 8 })
  assert.equal(actual.remarks.remaining.blocking, issues.total)

  const domain = { ...step('people'), kind: 'domain', links: [{ type: 'contains', to: 'desk' }] }
  const grouped = { op: 'save', branch: { id: branch, rev: 8 }, items: [domain], note: 'Area' }
  await call('prepare', { intent: 'nine', change: grouped })
  const area = await call('read_spec', { branch, revision: 9, area: 'people' })
  assert.equal(area.product.desk.state, 'planned')

  // The author of an edit learns about a candidate that does not contain it.
  const build = { op: 'build', name: 'V', base: 0, branches: [{ id: branch, rev: 9 }] }
  const candidate = (await call('prepare', { intent: 'ten', change: build })).id
  const on = {
    op: 'patch',
    branch: { id: branch, rev: 9 },
    item: 'people',
    fields: { title: 'All' },
    note: 'T',
  }
  const answer = await call('prepare', { intent: 'eleven', change: on })
  assert.deepEqual(answer.waiting, [{ candidate, number: 1, contains: 9 }])
  const report = await call('review', { candidate })
  assert.equal(report.current, true)
  assert.deepEqual(report.laterWork[0].changed, { total: 1, items: ['people'] })

  // A repeated build answers as the first time and shows the state now.
  const checked = await call('prepare', { intent: 'twelve', change: { op: 'recheck', candidate } })
  assert.equal(checked.review, 2)
  const { latest, ...repeated } = await call('prepare', { intent: 'ten', change: build })
  assert.deepEqual([repeated.review, latest.review], [1, 2])
  assert.deepEqual(
    await call('prepare', { intent: 'twelve', change: { op: 'recheck', candidate } }),
    checked,
  )
  assert.equal(f.store.read(id).candidates.length, 1)

  // Once the branch adds nothing to the candidate, there is nothing to warn about.
  const { title } = (await call('read_spec', { branch, revision: 9, item: 'people' })).item
  const back = { ...on, branch: { id: branch, rev: 10 }, fields: { title } }
  assert.equal((await call('prepare', { intent: 'thirteen', change: back })).waiting, undefined)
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
