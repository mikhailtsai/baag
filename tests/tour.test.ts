import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readArtifact, releaseDocument } from '../scripts/artifact.ts'
import { graphSchema, uid, validate } from '../src/graph.ts'
import { returnComparison } from '../src/review.ts'
import { studio } from '../src/studio.ts'
import { scenarios, tourGroups, tryNumber } from '../src/tour.ts'
import { apply, initialize, head, ref, preparation, ready, type Agent } from '../src/workflow.ts'
import { publish } from './released.ts'
import { released } from '../src/artifact.ts'
import { pack, unpack } from '../src/snapshots.ts'
import { resolveLocale, msg } from '../web/i18n.ts'
import { firstEdition } from '../web/edition.ts'
import { Store } from '../src/store.ts'

const owner: Agent = { name: 'Alex', user: 'u1', channel: 'web', role: 'owner' }
const editor: Agent = { name: 'Sam', user: 'u2', channel: 'mcp', role: 'editor' }
const viewer: Agent = { ...editor, user: 'u3', role: 'viewer' }
const initial = () => {
  const p = initialize('Studio', studio(), owner, 'en')
  apply(p, { op: 'build', name: 'One', branches: [ref(p.branches[0])], base: 0 }, editor)
  const c = p.candidates[0]
  const at = { type: 'candidate', id: c.id, rev: c.review } as const
  return { p, c, at }
}
test('R1 Git view and authored scenes refer to the immutable snapshot', () => {
  const r = readArtifact('spec/approved/R1.json')
  assert.equal(readFileSync('spec/approved/R1.md', 'utf8'), releaseDocument(r))
  const scenes = firstEdition(r.graph, scenarios(r.graph))
  assert.deepEqual(
    scenes.slice(0, 3).map((s) => s.item.id),
    ['AC11', 'AC13', 'AC50'],
  )
  assert.deepEqual(
    scenes[0].options.map((o) => o.mismatch),
    [false, false, false, false],
  )
  assert.ok(scenes[2].planned)
})
test('R2 preserves the published review copy and starts with three sourced choices', () => {
  const r = readArtifact('spec/approved/R2.json')
  assert.equal(readFileSync('spec/approved/R2.md', 'utf8'), releaseDocument(r))
  const first = scenarios(r.graph).slice(0, 3)
  assert.deepEqual(
    first.map((s) => [s.item.id, s.options.map((o) => o.source.id)]),
    [
      ['TOUR1', ['TR1', 'TR1']],
      ['TOUR2', ['TR1', 'TR1', 'TR1']],
      ['TOUR3', ['TR2', 'TR2']],
    ],
  )
})
test('R3 matches its review copy and brings the four new choices to the front of the R2 update', () => {
  const base = readArtifact('spec/approved/R2.json').graph
  const release = readArtifact('spec/approved/R3.json')
  const { graph } = release
  assert.equal(readFileSync('spec/approved/R3.md', 'utf8'), releaseDocument(release))
  assert.equal(graph.length, 360)
  assert.equal(
    graph.reduce((sum, n) => sum + n.links.length, 0),
    2168,
  )
  const { updates, other } = tourGroups(base, graph, scenarios(graph))
  assert.deepEqual(
    updates.map((s) => [s.item.id, s.options.map((o) => o.source.id)]),
    [
      ['SC1', ['SR1', 'SR1']],
      ['SC2', ['SR4', 'SR4']],
      ['SC3', ['SR5', 'SR2']],
      ['SC4', ['SR6', 'SR3']],
    ],
  )
  assert.deepEqual(
    other.filter((s) => s.kind === 'choice').map((s) => s.item.id),
    ['TOUR1', 'TOUR2', 'TOUR3'],
  )
})
test('interface preferences, authored content and project language are independent', () => {
  assert.equal(resolveLocale(null, null, 'de-DE'), 'en')
  assert.equal(resolveLocale(null, null, 'ru-RU'), 'ru')
  assert.equal(resolveLocale(null, 'en', 'ru'), 'en')
  assert.equal(resolveLocale('ru', 'en', 'en-US'), 'ru')
  assert.equal(resolveLocale('constructor', 'invalid', 'en-US'), 'en')
  assert.equal(msg('Scenarios', 'ru'), 'Сценарии')
  assert.equal(msg('Compare|action', 'en'), 'Compare')
  const { p, c } = initial()
  const graph = structuredClone(c.graph)
  assert.throws(() => apply(p, { op: 'language', language: 'ru' }, editor))
  apply(p, { op: 'language', language: 'ru' }, owner)
  assert.deepEqual(c.graph, graph)
  assert.equal(p.language, 'ru')
  assert.equal(tryNumber(scenarios(c.graph)[0], '119')?.row?.result, 'No refund')
})
test('simulations reveal ambiguous and conflicting results without inferring outcomes from prose', () => {
  const graph = studio()
  const numeric = scenarios(graph)[0]
  assert.equal(tryNumber(numeric, '119')?.row?.id, 'late')
  assert.equal(tryNumber(numeric, '120')?.row?.id, 'early')
  assert.equal(tryNumber(numeric, '')?.row, undefined)
  numeric.item.table!.rows[0].upper = true
  assert.deepEqual(tryNumber(numeric, '120'), { row: undefined, mismatch: true })
  const r = readArtifact('spec/approved/R1.json')
  const rule = r.graph.find((n) => n.id === 'RL1')!
  rule.text += '\n\n' + rule.text
  assert.ok(scenarios(r.graph)[0].options.every((o) => !o.outcome && o.mismatch))
  const example = graph.find((n) => n.id === 'late')!
  example.choices = [
    { label: 'A', source: 'refund', outcome: 'OK' },
    { label: 'B', source: 'refund', outcome: 'No' },
  ]
  const parsed = graphSchema.parse(graph)
  assert.equal(scenarios(parsed).find((s) => s.kind === 'choice')?.options[1].source.id, 'refund')
  example.choices[0].source = 'missing'
  assert.ok(validate(graph).some((i) => i.id === 'late' && i.other === 'missing'))
  assert.ok(!scenarios(graph).some((s) => s.kind === 'choice'))
})
test('project discussions are pinned, idempotent, replyable via MCP and outside the release artifact', () => {
  const { p, c, at } = initial()
  const cmd = { op: 'discuss', at, item: 'refund', body: 'What if I am late?', selection: '119' } as const
  assert.equal(preparation.safeParse(cmd).success, false)
  assert.throws(() => apply(p, cmd, editor))
  assert.throws(() => apply(p, cmd, { ...owner, channel: 'mcp' }))
  assert.throws(() => apply(p, { ...cmd, item: 'missing' }, owner))
  const store = new Store(':memory:')
  try {
    store.save(p)
    const intent = uid()
    store.act(p.id, owner, intent, cmd)
    store.act(p.id, owner, intent, cmd)
    const copy = store.read(p.id)
    assert.equal(copy.discussions?.length, 1)
    const t = copy.discussions![0]
    assert.deepEqual(t.at, at)
    const reply = preparation.parse({ op: 'reply', discussion: t.id, body: 'See the rule.' })
    assert.throws(() => apply(copy, reply, viewer))
    apply(copy, reply, editor)
    assert.throws(() => apply(copy, reply, editor))
    assert.deepEqual(unpack(pack(copy)), copy)
    assert.deepEqual(copy.candidates[0], c)
    publish(copy, copy.candidates[0], owner, uid(), Date.now())
    assert.ok(!JSON.stringify(released(copy, 1)).includes(t.body))
    assert.throws(() => apply(copy, cmd, owner))
  } finally {
    store.db.close()
  }
})
test('only the owner can request changes, a changed draft or candidate cannot be targeted silently', () => {
  const { p, c, at } = initial()
  const request = { op: 'request', at, item: 'refund', body: 'Change it' } as const
  assert.equal(preparation.safeParse(request).success, false)
  for (const a of [editor, viewer, { ...owner, channel: 'mcp' as const }])
    assert.throws(() => apply(p, request, a))
  apply(p, { op: 'recheck', candidate: c.id }, editor)
  assert.throws(() => apply(p, request, owner))
  apply(p, { ...request, at: { ...at, rev: c.review } }, owner)
  assert.ok(c.rejection?.includes('refund'))
  assert.throws(() => ready(p, c))
  const b = p.branches[0]
  const target = { ...request, at: { type: 'branch' as const, ...ref(b) } }
  apply(p, target, owner)
  assert.throws(() => apply(p, target, owner))
  apply(p, { op: 'build', branches: [ref(b)], name: 'Two', base: 0 }, editor)
  assert.throws(() => ready(p, p.candidates[1]))
  const q = head(b).questions[0]
  assert.equal(q.item, 'refund')
  assert.throws(() => apply(p, { op: 'answer', branch: ref(b), question: q.id, answer: 'Done' }, editor))
})
test('return comparisons are pinned to the same branch set and cannot rewrite earlier reviews', () => {
  const { p, c, at } = initial()
  const b = p.branches[0]
  apply(
    p,
    { op: 'request', at, item: 'refund', selection: '119 · late', body: 'Explain · retry.' },
    owner,
  )
  assert.deepEqual(c.returnRequest, { item: 'refund', selection: '119 · late', body: 'Explain · retry.' })
  const build = (branches: ReturnType<typeof ref>[]) => {
    apply(p, { op: 'build', branches, base: 0, name: 'Update' }, editor)
    return p.candidates.at(-1)!
  }
  const unchanged = build([ref(b)])
  assert.equal(returnComparison(p, unchanged)?.changes.length, 0)
  apply(p, { op: 'branch', base: 0, name: 'Other' }, editor)
  const other = p.branches[1]
  const combined = build([ref(b), ref(other)])
  assert.equal(returnComparison(p, combined), undefined)
  apply(p, { op: 'return', candidate: combined.id, reason: 'Explain both' }, owner)
  apply(
    p,
    {
      op: 'patch',
      branch: ref(b),
      item: 'refund',
      fields: { text: 'Use the new window' },
      note: 'Change window',
    },
    editor,
  )
  const next = build([ref(other), ref(b)])
  const comparison = returnComparison(p, next)!
  assert.equal(comparison.previous.id, combined.id)
  assert.equal(comparison.previous.returnRequest, undefined)
  assert.deepEqual(
    comparison.changes.map((n) => n.id),
    ['refund'],
  )
  apply(p, { op: 'return', candidate: next.id, reason: 'Again' }, owner)
  const newest = build([ref(b), ref(other)])
  assert.equal(newest.revises, next.id)
  assert.equal(returnComparison(p, next)?.previous.id, combined.id)
  assert.equal(returnComparison(p, unchanged)?.previous.id, c.id)
  assert.equal(build([ref(b)]).revises, c.id)
  assert.equal(p.releases.length, 0)
})

test('a request from the current release opens a new branch and leaves R1 untouched', () => {
  const { p, c } = initial()
  publish(p, c, owner, uid(), Date.now())
  const before = structuredClone(p)
  const at = { type: 'release', id: c.id, rev: 1 } as const
  const command = { op: 'request', at, item: 'refund', body: 'Shorter window' } as const
  assert.throws(() => apply(p, { ...command, at: { ...at, rev: 2 } }, owner))
  assert.equal(p.branches.length, 1)
  const id = apply(p, command, owner)
  assert.equal(id, p.branches[1].id)
  assert.equal(head(p.branches[1]).questions[0].body, command.body)
  assert.deepEqual(head(p.branches[1]).graph, c.graph)
  assert.deepEqual(p.branches[0], before.branches[0])
  assert.deepEqual(p.candidates, before.candidates)
  assert.deepEqual(p.releases, before.releases)
})

test('a later release starts with new scenarios or scenarios backed by a changed rule', () => {
  const graph = studio()
  const raw = graphSchema.parse([
    ...graph,
    {
      id: 'demo',
      kind: 'example',
      title: 'Choose',
      text: 'Try',
      links: [{ type: 'tests', to: 'refund' }],
      choices: [
        { label: 'A', source: 'refund', outcome: 'A' },
        { label: 'B', source: 'refund', outcome: 'B' },
      ],
    },
  ])
  const next = graphSchema.parse([...raw, { ...raw.at(-1)!, id: 'new' }])
  const groups = tourGroups(raw, next, scenarios(next))
  assert.deepEqual(
    groups.updates.map((v) => v.item.id),
    ['new'],
  )
  assert.equal(groups.other[0].item.id, 'demo')
  assert.ok(groups.processes.length)
  next.find((n) => n.id === 'refund')!.text = 'Changed'
  assert.equal(tourGroups(raw, next, scenarios(next)).updates[0].item.id, 'demo')
  assert.equal(tourGroups([], next, scenarios(next)).updates.length, 0)
})
