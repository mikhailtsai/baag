import test from 'node:test'
import assert from 'node:assert/strict'
import { graphSchema, evaluate, merge, impact, validate, diff, uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { initialize, head, preparation, ready, publish, apply, ref, type Agent } from '../src/workflow.ts'
const a: Agent = { user: 'test', role: 'owner', channel: 'web', name: 'Test' }

test('the two-hour boundary belongs to exactly one band', () => {
  const g = graphSchema.parse(studio())
  assert.deepEqual(validate(g), [])
  const rows = g.find((i) => i.id === 'refund')!.table!.rows
  assert.equal(evaluate(rows, 119)[0].result, 'No refund')
  assert.equal(evaluate(rows, 120)[0].result, 'Return one credit')
  rows[0].upper = true
  assert.ok(validate(g).some((i) => i.message.includes('Overlapping')))
  rows[0].upper = false
  rows[1].lower = false
  assert.ok(validate(g).some((i) => i.message.includes('Missing case')))
  rows[0].upper = true
  assert.ok(validate(g).some((i) => i.id === 'boundary' && i.other === 'refund'))
})
test('a specification of a large business fits one snapshot', () => {
  const terms = Array.from({ length: 2000 }, (_, i) => ({
    id: 'term-' + i,
    kind: 'term',
    title: 'Term ' + i,
    text: '',
    links: [],
  }))
  const role = {
    id: 'clerk',
    kind: 'actor',
    title: 'Clerk',
    text: '',
    links: Array.from({ length: 200 }, (_, i) => ({ type: 'acts', to: 'step-' + i })),
  }
  assert.equal(graphSchema.parse([...terms, role]).length, 2001)
})

test('structural defects remain visible, free text does not invent formal constraints', () => {
  const g = studio()
  g.find((i) => i.id === 'refund')!.text = 'Текст, который нужно проверить вручную.'
  assert.deepEqual(validate(g), [])
  assert.ok(validate(g.filter((n) => n.id !== 'late')).some((i) => i.message.includes('numeric example')))
  assert.ok(validate(g.filter((n) => n.id !== 'balance')).some((i) => i.id === 'step'))
  assert.ok(validate(g.filter((n) => n.kind !== 'actor')).some((i) => i.id === 'step'))
  assert.throws(() => graphSchema.parse([...g, g[0]]))
  assert.ok(validate([]).length > 0)
})
test('merge keeps independent changes, blocks conflicts and deletion versus edit', () => {
  const base = studio(),
    left = studio(),
    right = studio()
  left[0].title = 'Новое название'
  right[0].text = 'Второе описание'
  const merged = merge(base, [left, right])
  assert.equal(merged[0].text, right[0].text)
  assert.equal(merged[0].title, left[0].title)
  assert.equal(diff(base, merged).length, 1)
  right[0].title = 'Иная цель'
  assert.throws(() => merge(base, [left, right]))
  assert.throws(() => merge(base, [base.slice(1), right]))
  const trace = impact(
    base,
    base.filter((n) => n.id !== 'refund'),
  )
  assert.ok(trace.before.some((p) => p.join('/') === 'process/step/refund'))
  assert.deepEqual(trace.after, [])
})
test('open question, stale edit, expired RC, personal answer and manual approval', () => {
  const p = initialize('Test', studio(), a),
    b = p.branches[0],
    old = ref(b)
  const mcp: Agent = { ...a, channel: 'mcp' }
  const build = () => apply(p, { op: 'build', base: 0, branches: [ref(b)], name: 'Test' }, mcp)
  apply(p, { op: 'question', item: 'refund', branch: old, body: 'Точно?' }, mcp)
  assert.throws(() => apply(p, { op: 'archive', branch: old }, a))
  build()
  assert.throws(() => ready(p, p.candidates[0]))
  const answer = {
    op: 'answer',
    branch: ref(b),
    question: head(b).questions[0].id,
    answer: 'Да',
  } as const
  assert.throws(() => apply(p, answer, mcp))
  apply(p, answer, a)
  assert.ok(p.candidates[0].stale)
  build()
  const c = p.candidates[1]
  ready(p, c)
  assert.throws(() => publish(p, c, mcp, uid(), Date.now()))
  assert.throws(() => publish(p, c, { ...a, role: 'editor' }, uid(), Date.now()))
  const item = { ...head(b).graph.find((n) => n.id === 'refund')!, text: 'Поменялось' }
  apply(p, { op: 'save', branch: ref(b), note: 'Изменение', items: [item], remove: [] }, a)
  assert.ok(c.stale)
  assert.ok(!head(b).questions[0].answer)
  assert.throws(() => publish(p, c, a, uid(), Date.now()))
})
test('restore through a third release keeps both earlier snapshots', () => {
  const p = initialize('Test', studio(), a)
  const release = () => {
    apply(
      p,
      { op: 'build', name: 'Test', base: p.releases.length, branches: [ref(p.branches.at(-1)!)] },
      a,
    )
    return publish(p, p.candidates.at(-1)!, a, uid(), Date.now())
  }
  release()
  apply(p, { op: 'branch', name: 'Test', base: 1 }, a)
  const b = p.branches[1]
  apply(
    p,
    {
      op: 'save',
      branch: ref(b),
      items: [{ ...studio()[0], title: 'Иная цель' }],
      remove: [],
      note: 'Изменено',
    },
    a,
  )
  release()
  apply(p, { op: 'branch', name: 'Test', base: 2, from: 1 }, a)
  assert.equal(p.releases.length, 2)
  assert.equal(release().num, 3)
  assert.deepEqual(p.candidates[2].graph, p.candidates[0].graph)
  assert.notEqual(p.candidates[1].graph[0].title, p.candidates[0].graph[0].title)
})

test('containment must be acyclic while process navigation can repeat', () => {
  const g = studio(),
    step = g.find((n) => n.id === 'step')!
  step.links.push({ type: 'next', to: 'process' })
  assert.deepEqual(validate(g), [])
  step.links.push({ type: 'contains', to: 'process' })
  assert.ok(validate(g).some((v) => v.message.includes('cycle')))
})
test('a rebase preserves the original base of old revisions', () => {
  const p = initialize('Test', studio(), a)
  apply(p, { op: 'build', name: 'First', base: 0, branches: [ref(p.branches[0])] }, a)
  publish(p, p.candidates[0], a, uid(), Date.now())
  for (const name of ['A', 'B']) apply(p, { op: 'branch', base: 1, name }, a)
  const [, left, right] = p.branches
  apply(
    p,
    {
      op: 'save',
      branch: ref(left),
      note: 'Change',
      remove: [],
      items: [{ ...studio()[0], title: 'Next' }],
    },
    a,
  )
  apply(p, { op: 'build', name: 'Second', base: 1, branches: [ref(left)] }, a)
  publish(p, p.candidates[1], a, uid(), Date.now())
  apply(
    p,
    {
      op: 'save',
      branch: ref(right),
      note: 'Change',
      remove: [],
      items: [{ ...studio()[1], title: 'Next actor' }],
    },
    a,
  )
  apply(p, { op: 'rebase', branch: ref(right), base: 2 }, a)
  assert.deepEqual(
    right.versions.map((r) => r.base),
    [1, 1, 2],
  )
  assert.equal(head(right).graph[0].title, 'Next')
  assert.equal(head(right).graph[1].title, 'Next actor')
  assert.equal(right.versions[0].graph[0].title, studio()[0].title)
})

test('candidate explanations are source-bound and cannot override issues or approval', () => {
  const graph = studio()
  const p = initialize('Студия', graph, a)
  const data = { op: 'build', name: 'Условия отмены', base: 0, branches: [ref(p.branches[0])] }
  const topic = {
    title: 'Отмена',
    outcome: 'Проверяется время до занятия',
    example: 'Осталось 120 минут',
    items: ['refund'],
  }
  const presentation = {
    overview: 'Какие отмены возвращают посещение',
    consideration: 'Проверьте границу возврата',
    topics: [topic],
  }
  const req = { ...data, presentation }
  assert.equal(
    preparation.safeParse({ ...data, presentation: { ...presentation, approved: true } }).success,
    false,
  )
  assert.equal(
    preparation.safeParse({ ...data, presentation: { ...presentation, topics: [] } }).success,
    false,
  )
  for (const items of [['absent'], ['refund', 'refund']]) {
    const cmd = preparation.parse({
      ...data,
      presentation: { ...presentation, topics: [{ ...topic, items }] },
    })
    assert.throws(() => apply(p, cmd, a), /link/)
  }
  assert.equal(p.candidates.length, 0)
  apply(p, preparation.parse(req), { ...a, role: 'editor', channel: 'mcp' })
  const candidate = p.candidates[0]
  assert.equal(candidate.presentation?.topics[0].stage, 'requirement')
  assert.equal(p.releases.length, 0)
  assert.deepEqual(candidate.graph, graph)
  apply(p, { op: 'recheck', candidate: candidate.id }, a)
  assert.equal(candidate.presentation?.overview, presentation.overview)
  assert.equal(candidate.published, undefined)
})
