import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { areaGroups, areasOf, atlas } from '../src/atlas.ts'
import { acceptance, releasePlan } from '../src/delivery/plan.ts'
import { reviewPlan } from '../src/delivery/review.ts'
import { scopeOf } from '../src/delivery/scope.ts'
import { dependants, explore } from '../src/explorer.ts'
import { diff, graphSchema, merge, uid, validate, type Graph } from '../src/graph.ts'
import { checkSources, presentationSchema } from '../src/presentation.ts'
import { draftReport, prototype } from '../src/prototype.ts'
import { apply, initialize, publish, ref } from '../src/workflow.ts'

const read = (file: string) => JSON.parse(readFileSync('spec/' + file + '.json', 'utf8'))
const base = graphSchema.parse(read('approved/R4').graph)
const proposal = read('proposals/architecture')
const updates = graphSchema.parse(proposal.items)
const graph = graphSchema.parse(read('approved/R5').graph)
const item = (id: string) => graph.find((n) => n.id === id)!
const modules = [
  'baag-specs',
  'baag-tasks',
  'baag-agents',
  'baag-runners',
  'baag-orchestrator',
  'baag-delivery',
  'baag-access',
  'baag-operations',
]

test('approved R5 exactly matches the English revision of R4 with stable references', () => {
  assert.deepEqual(graph, [...new Map([...base, ...updates].map((n) => [n.id, n])).values()])
  assert.equal(proposal.base, 4)
  assert.equal(proposal.language, 'en')
  assert.doesNotMatch(JSON.stringify(proposal), /\p{Script=Cyrillic}/u)
  assert.equal(base.length, 380)
  assert.equal(graph.length, 482)
  const changes = diff(base, graph)
  assert.equal(changes.length, updates.length)
  assert.equal(changes.filter((c) => !c.from).length, 102)
  assert.ok(changes.every((c) => c.to && (!c.from || c.from.kind === c.to.kind)))
  assert.deepEqual(validate(graph), [])
  const guide = presentationSchema.parse(proposal.presentation)
  checkSources(guide, graph)
  assert.deepEqual(
    guide.topics.map((t) => t.stage),
    ['available', 'available', 'available', 'available', 'available', 'available', 'planned'],
  )
  assert.match(guide.topics.at(-1)!.outcome, /Automatic creation and merging are outside/)
  const doc = readFileSync('docs/model/refactoring.md', 'utf8')
  for (const n of updates) {
    const [path, anchor] = n.source.split('#')
    assert.equal(path, 'docs/model/refactoring.md')
    assert.ok(doc.toLowerCase().includes('## ' + anchor + '\n'), n.source)
    for (const [, target] of JSON.stringify(n).matchAll(/#item=([a-zA-Z0-9_-]+)/g))
      assert.ok(item(target), n.id + ' → ' + target)
  }
  assert.deepEqual(proposal.supersedes, [
    'backlog-agents',
    'self-hosted',
    'automatic-delivery',
    'product-service',
  ])
  const areas = areasOf(graph).owner
  for (const key of proposal.supersedes) {
    const older = graphSchema.parse(read('proposals/' + key).items)
    const reference = areasOf([...base, ...older]).owner
    for (const n of older) {
      const next = item(n.id)
      assert.equal(next.kind, n.kind)
      assert.deepEqual(
        next.choices?.map((c) => c.source),
        n.choices?.map((c) => c.source),
      )
      assert.ok(areas.get(n.id)?.root)
      if (key !== 'backlog-agents')
        assert.equal(areas.get(n.id)?.root?.id, reference.get(n.id)?.root?.id, n.id)
      for (const l of n.links)
        assert.ok(
          next.links.some((x) => x.to === l.to && x.type === l.type),
          n.id,
        )
    }
    assert.throws(() => merge(base, [graph, [...base, ...older]]))
  }
})

test('area ownership is stable except for explicit backlog transfers', () => {
  const old = areasOf(base).owner
  const next = areasOf(graph).owner
  for (const n of base) {
    const expected = ['O14', 'O15', 'T10'].includes(n.id) ? 'B10' : old.get(n.id)?.root?.id
    assert.equal(next.get(n.id)?.root?.id, expected, n.id)
  }
  for (const [id, area] of Object.entries({
    BO1: 'B10',
    BO2: 'B11',
    BO3: 'B10',
    S59: 'B10',
    S60: 'B10',
    S61: 'B11',
    S62: 'B6',
    S33: 'B7',
    S41: 'B8',
  }))
    assert.equal(next.get(id)?.root?.id, area, id)
  for (const [id, type, to] of [
    ['S27', 'next', 'S59'],
    ['S59', 'next', 'S62'],
    ['S62', 'changes', 'BO3'],
    ['S62', 'next', 'S32'],
    ['S32', 'next', 'S33'],
    ['S33', 'reads', 'BO3'],
    ['S33', 'changes', 'O17'],
    ['S33', 'next', 'W17'],
    ['S36', 'next', 'S60'],
    ['S60', 'applies', 'BG10'],
    ['BX07', 'tests', 'BG07'],
    ['AX2', 'tests', 'AG2'],
  ])
    assert.ok(
      item(id).links.some((l) => l.type === type && l.to === to),
      id + ' → ' + to,
    )
  assert.ok(!item('S62').links.some((l) => l.type === 'changes' && ['O17', 'O18'].includes(l.to)))
  assert.ok(!item('S36').links.some((l) => l.type === 'changes' && ['BO1', 'O15'].includes(l.to)))
})

test('map levels preserve all records and directed links without grouping delivery tasks', () => {
  assert.equal(areaGroups(base), undefined)
  const actor = { name: 'Fixture', user: uid(), role: 'owner', channel: 'web' } as const
  const p = initialize('Fixture', base, actor, 'en')
  apply(p, { op: 'build', name: 'Baseline', base: 0, branches: [ref(p.branches[0])] }, actor)
  publish(p, p.candidates[0], actor, uid(), Date.now())
  apply(p, { op: 'branch', name: proposal.name, base: 1 }, actor)
  const branch = p.branches.at(-1)!
  apply(p, { op: 'save', branch: ref(branch), items: updates, remove: [], note: proposal.name }, actor)
  const report = draftReport(p, 1, [ref(branch)])
  assert.deepEqual(report.issues, [])
  assert.equal(report.before, 39)
  assert.equal(report.checks, 126)
  assert.equal(report.affected.length, 87)
  const html = prototype(
    p,
    Object.fromEntries(new URL(report.afterUrl!, 'http://localhost').searchParams),
  )
  assert.equal(html.split(' data-case=').length - 1, 126)
  for (const n of updates.filter((n) => n.kind === 'example')) assert.ok(html.includes(n.title), n.id)
  apply(
    p,
    {
      op: 'build',
      name: proposal.name,
      base: 1,
      branches: [ref(branch)],
      presentation: proposal.presentation,
    },
    actor,
  )
  publish(p, p.candidates.at(-1)!, actor, uid(), Date.now())
  const before = releasePlan(p)
  const grouped = atlas(graph)
  const flat = atlas(graph, undefined, false)
  assert.equal(grouped.hasGroups, true)
  assert.deepEqual(
    grouped.groups.slice(0, 8).map((g) => g.area.root?.id),
    modules,
  )
  assert.deepEqual(
    grouped.groups.slice(8).map((g) => [g.area.bucket, g.area.items.length]),
    [
      ['actor', 16],
      ['decision', 2],
    ],
  )
  assert.equal(flat.groups.length, 14)
  assert.equal(grouped.dots.get('O15')!.area.root!.id, 'baag-tasks')
  assert.equal(flat.dots.get('O15')!.area.root!.id, 'B10')
  for (const map of [grouped, flat]) {
    assert.equal(map.dots.size, graph.length)
    assert.equal(map.groups.flatMap((g) => g.area.items).length, graph.length)
    assert.equal(
      map.edges.length,
      graph.reduce((s, n) => s + n.links.length, 0),
    )
  }
  assert.deepEqual(before, releasePlan(p))
  const briefs = before.tasks.filter((t) => t.phase === 'design')
  assert.equal(briefs.length, 11)
  assert.equal(before.tasks.length, 13)
  assert.equal(before.scopeVersion, 3)
  assert.equal(reviewPlan(p, before).state, 'checked')
  // Plans signed by 0.2.0 stay valid with their original identity.
  const signed = releasePlan(p, 2, undefined, 2)
  assert.deepEqual(signed.tasks, before.tasks)
  assert.equal(reviewPlan(p, signed).state, 'checked')
  for (const id of ['H1', 'ARCH', 'baag-specs']) {
    assert.ok(briefs.find((t) => t.items.includes('B5'))!.context?.includes(id))
    assert.ok(briefs.every((t) => !t.items.includes(id)))
  }
  const tampered = structuredClone(before)
  tampered.tasks.find((t) => t.items.includes('B5'))!.context!.pop()
  assert.deepEqual(reviewPlan(p, tampered), { state: 'rejected', issue: 'scope' })
  const legacy = releasePlan(p, 2, undefined, 1)
  assert.equal(legacy.scopeVersion, undefined)
  assert.equal(legacy.tasks.length, 14)
  assert.equal(reviewPlan(p, legacy).state, 'checked')
  assert.ok(!before.tasks.some((t) => t.area && modules.includes(t.area)))
  assert.deepEqual(p.candidates[0].graph, base)
  // Case numbers are local to a plan. Match the original examples by stable item ID.
  const existing = new Set(base.map((n) => n.id))
  const outcomes = (g: Graph) =>
    acceptance(g)
      .filter((c) => existing.has(c.item))
      .map(({ key: _key, ...outcome }) => outcome)
  assert.deepEqual(outcomes(graph), outcomes(base))
})

test('the architecture and scenario paths use declared edges, including alternative outcomes', () => {
  const saved = structuredClone(graph)
  const v = explore(graph)
  assert.equal(v.product.length, 6)
  assert.deepEqual(
    v.platform.map((n) => n.id),
    ['baag-access', 'baag-operations'],
  )
  assert.equal(v.owner('S41')?.id, 'baag-delivery')
  assert.equal(v.owner('H1'), undefined)
  assert.equal(v.transfers.length, 5)
  assert.ok(v.transfers.every((t) => t.label))
  assert.equal(v.routes.length, 7)
  assert.deepEqual(
    v.routes.map((r) => r.steps?.at(-1)?.id),
    ['S41', 'S24', 'S27', 'S32', 'S38', 'S40', 'S42'],
  )
  assert.deepEqual(graph, saved)
  const example = saved.find((n) => n.id === 'AX3')!
  example.choices![0].path = ['S27', 'S33']
  assert.ok(validate(saved).some((issue) => issue.id === 'AX3' && issue.message.includes('S27 → S33')))
  assert.equal(explore(saved).routes[0].steps, undefined)
  example.choices![0].path = ['S27', 'S59']
  example.links = example.links.filter((l) => l.to !== 'S59')
  assert.ok(validate(saved).some((issue) => issue.id === 'AX3' && issue.other === 'S59'))
  assert.equal(explore(saved).routes[0].steps, undefined)
})

test('project references give context in both directions and keep unassigned work visible', () => {
  const g = graphSchema.parse([
    {
      id: 'orders',
      kind: 'domain',
      title: 'Orders',
      text: 'Manage orders',
      links: [{ type: 'contains', to: 'check' }],
    },
    {
      id: 'check',
      kind: 'step',
      title: 'Check',
      text: 'Check order',
      links: [{ type: 'uses', to: 'policy' }],
    },
    {
      id: 'policy',
      kind: 'decision',
      title: 'Limit',
      text: 'One per day',
      links: [{ type: 'uses', to: 'check' }],
    },
    {
      id: 'buyer',
      kind: 'actor',
      title: 'Buyer',
      text: 'Customer',
      links: [{ type: 'acts', to: 'check' }],
    },
    { id: 'tip', kind: 'rule', title: 'Tip', text: 'See policy', links: [{ type: 'ref', to: 'check' }] },
    { id: 'terms', kind: 'context', title: 'Glossary', text: 'Special vocabulary', links: [] },
  ])
  const v = explore(g)
  const hit = dependants(v, 'policy')
  assert.deepEqual([...hit.keys()], ['check', 'orders', 'buyer'])
  assert.equal(hit.get('buyer')?.hops, 2)
  const s = scopeOf(g, 'Store', 'en', 2)
  assert.deepEqual(s.briefs, [
    { area: 'Orders', items: ['orders', 'check'], context: ['policy', 'buyer'] },
    { area: 'Unassigned requirements', items: ['tip', 'terms'] },
  ])
  assert.equal(s.owned.has('buyer'), false)
  assert.equal(scopeOf(g.slice(1), 'Store', 'en', 2).shared.size, 0)
})

test('explicit group membership works without BAAG IDs and falls back on ambiguity', () => {
  const graph: Graph = graphSchema.parse([
    { id: 'front', kind: 'domain', title: 'Shop', text: 'Orders', links: [] },
    { id: 'stock', kind: 'domain', title: 'Stock', text: 'Warehouse', links: [] },
    {
      id: 'sales',
      kind: 'context',
      title: 'Sales',
      text: 'Customer side',
      links: [{ type: 'contains', to: 'front' }],
    },
    {
      id: 'other',
      kind: 'context',
      title: 'Warehouse',
      text: 'Logistics',
      links: [{ type: 'uses', to: 'front' }],
    },
  ])
  graph[2].module = { layer: 'product', summary: 'Take orders' }
  const saved = structuredClone(graph)
  assert.equal(explore(graph).owner('front')?.id, 'sales')
  assert.deepEqual(
    areaGroups(graph)?.map((g) => g.name),
    ['Sales', 'Stock', 'Shared items'],
  )
  assert.deepEqual(graph, saved)
  graph[3].links[0].type = 'contains'
  assert.equal(areaGroups(graph), undefined)
  assert.deepEqual(
    explore(graph).ungrouped.map((n) => n.id),
    ['front', 'stock'],
  )
  assert.equal(atlas(graph).dots.size, 4)
})

test('consolidation requires pinned, fully represented sources and leaves their history readable', () => {
  const a = { user: 'editor', name: 'Writer', channel: 'mcp', role: 'editor' } as const
  const p = initialize('Fixture', base, a, 'en')
  const dest = p.branches[0]
  const sources = ['product-service', 'self-hosted'].map((k) => {
    const part = read('proposals/' + k)
    apply(p, { op: 'branch', base: 0, name: k }, a)
    const b = p.branches.at(-1)!
    apply(p, { op: 'save', branch: ref(b), items: part.items, remove: [], note: 'Draft' }, a)
    return ref(b)
  })
  const retire = () => ({ op: 'consolidate', branch: ref(dest), sources }) as const
  assert.throws(() => apply(p, retire(), a))
  const known = new Set(base.map((n) => n.id))
  const replace = updates.flatMap((n) => (known.has(n.id) ? [n.id] : []))
  apply(p, { op: 'save', branch: ref(dest), items: updates, remove: [], replace, note: 'All' }, a)
  assert.throws(() => apply(p, { ...retire(), sources: [sources[0], { ...sources[1], rev: 1 }] }, a))
  assert.throws(() => apply(p, retire(), { ...a, name: 'Another author' }))
  assert.ok(p.branches.every((b) => b.state === 'open'))
  apply(p, retire(), a)
  assert.deepEqual(
    p.branches.map((b) => b.state),
    ['open', 'archived', 'archived'],
  )
  assert.deepEqual(p.branches[1].versions[1].graph, p.branches[1].versions[2].graph)
})
