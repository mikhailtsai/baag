import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { releaseDocument, readArtifact } from '../scripts/artifact.ts'
import { graphSchema, uid, validate } from '../src/graph.ts'
import { presentationSchema, checkSources } from '../src/presentation.ts'
import { acceptance } from '../src/acceptance.ts'
import { apply, initialize, ref } from '../src/workflow.ts'
import { publish } from './released.ts'
import { draftReport, prototype } from '../src/prototype.ts'

const base = readArtifact('spec/approved/R3.json')
const proposal = JSON.parse(readFileSync('spec/proposals/local-profile.json', 'utf8'))
const items = graphSchema.parse(proposal.items)
const graph = graphSchema.parse([...base.graph, ...items])
const presentation = presentationSchema.parse(proposal.presentation)

test('approved R4 matches the public graph, its review copy and all local profile outcomes', () => {
  const approved = readArtifact('spec/approved/R4.json')
  assert.equal(approved.release, 4)
  assert.deepEqual(approved.graph, graph)
  assert.equal(readFileSync('spec/approved/R4.md', 'utf8'), releaseDocument(approved))
  assert.equal(proposal.base, base.release)
  assert.equal(items.length, 20)
  assert.deepEqual(validate(graph), [])
  assert.equal(graph.length, 380)
  assert.equal(
    graph.reduce((a, n) => a + n.links.length, 0),
    2234,
  )
  assert.equal(acceptance(graph).length, 39)
  checkSources(presentation, graph)
  const doc = readFileSync('docs/archive/ru/local-profile.ru.md', 'utf8')
  for (const item of items) {
    assert.ok(doc.includes(item.id + '. ' + item.title))
    assert.ok(doc.includes(item.text))
    for (const choice of item.choices ?? [])
      assert.ok(doc.includes(choice.label) && doc.includes(choice.outcome))
  }
})

test('combined preview freezes exactly the selected revisions, without creating a candidate', () => {
  const owner = { name: 'Fixture', user: uid(), role: 'owner', channel: 'web' } as const
  const p = initialize('Fixture', base.graph, owner, 'ru')
  apply(p, { op: 'build', name: 'Base', base: 0, branches: [ref(p.branches[0])] }, owner)
  publish(p, p.candidates[0], owner, uid(), Date.now())
  const branches = [items.slice(0, 10), items.slice(10)].map((batch, i) => {
    apply(p, { op: 'branch', name: 'Draft ' + i, base: 1 }, owner)
    const b = p.branches.at(-1)!
    apply(p, { op: 'save', branch: ref(b), items: batch, remove: [], note: 'Proposal' }, owner)
    return ref(b)
  })
  const before = JSON.stringify(p)
  const preview = draftReport(p, 1, branches)
  const params = (url: string) => Object.fromEntries(new URL(url, 'http://localhost').searchParams)
  assert.equal(preview.before, 19)
  assert.equal(preview.checks, 39)
  assert.equal(preview.affected.length, 20)
  assert.deepEqual(preview.issues, [])
  const draft = params(preview.afterUrl!)
  const original = params(preview.beforeUrl!)
  const title = items.find((i) => i.id === 'LT10')!.title
  assert.ok(prototype(p, draft).includes(title))
  assert.ok(!prototype(p, original).includes(title))
  assert.equal(JSON.stringify(p), before)
  assert.throws(() => draftReport(p, 1, [branches[0], branches[0]]))
  apply(p, { op: 'build', name: proposal.name, base: 1, branches, presentation }, owner)
  const c = p.candidates.at(-1)!
  assert.deepEqual(c.graph, graph)
  assert.deepEqual(c.issues, [])
  apply(p, { op: 'question', branch: branches[1], item: 'LT10', body: 'Check again?' }, owner)
  assert.throws(() => prototype(p, draft))
  assert.throws(() => prototype(p, original))
  assert.equal(c.stale, true)
})
test('the implementation index names every R3 workflow and acceptance condition with real test files', () => {
  const index = readFileSync('docs/archive/ru/quality/implementation.md', 'utf8')
  const refs = new Set(index.match(/\b(?:W|AC)\d+\b/g))
  const requirements = new Set(base.graph.map((n) => n.id).filter((id) => /^(?:W|AC)\d+$/.test(id)))
  assert.equal(requirements.size, 83)
  assert.deepEqual(refs, requirements)
  // The archived index also names suites that left together with publishing and execution.
  const retired = [
    'product-loop.ts',
    'delivery.test.ts',
    'delivery-browser.ts',
    'automation.test.ts',
    'automation-browser.ts',
    'runner-loop.ts',
    'cli.ts',
    'runner-install.ts',
    'hosts.ts',
    'repository.test.ts',
    'team.test.ts',
  ]
  for (const row of index.split('\n').filter((line) => line.startsWith('| W'))) {
    const files = [...row.matchAll(/`([a-z.-]+\.ts)`/g)]
    assert.ok(files.length)
    for (const [, file] of files)
      if (!retired.includes(file)) assert.ok(readFileSync('tests/' + file, 'utf8').length)
  }
})

test('self-hosted proposal works on R3 and alongside the local profile without changing either', () => {
  const next = JSON.parse(readFileSync('spec/proposals/self-hosted.json', 'utf8'))
  const additions = graphSchema.parse(next.items)
  const doc = readFileSync('docs/archive/ru/self-hosted.ru.md', 'utf8')
  assert.equal(next.base, base.release)
  assert.equal(additions.length, 14)
  for (const start of [base.graph, graph]) {
    const result = graphSchema.parse([...start, ...additions])
    assert.deepEqual(validate(result), [])
    assert.equal(acceptance(result).length, acceptance(start).length + 14)
  }
  for (const n of additions) {
    assert.ok(doc.includes(n.id + '. ' + n.title) && doc.includes(n.text))
    assert.ok(doc.includes('id="' + n.source!.split('#')[1] + '"'))
    for (const c of n.choices ?? []) assert.ok(doc.includes(c.label) && doc.includes(c.outcome))
  }
})

for (const [index, key] of ['automatic-delivery', 'product-service'].entries()) {
  test(key + ' is a standalone proposal and adds 12 cases to the combined self-hosted graph', () => {
    const proposed = JSON.parse(readFileSync('spec/proposals/' + key + '.json', 'utf8'))
    const additions = graphSchema.parse(proposed.items)
    const doc = readFileSync('docs/archive/ru/' + key + '.ru.md', 'utf8')
    const before = ['self-hosted', 'automatic-delivery']
      .slice(0, index + 1)
      .flatMap((name) => JSON.parse(readFileSync('spec/proposals/' + name + '.json', 'utf8')).items)
    assert.equal(proposed.base, base.release)
    assert.equal(additions.length, 12)
    const combined = [...graph, ...before]
    for (const start of [base.graph, combined]) {
      const whole = graphSchema.parse([...start, ...additions])
      assert.deepEqual(validate(whole), [])
      assert.equal(acceptance(whole).length, acceptance(start).length + 12)
      if (start === combined) assert.equal(acceptance(whole).length, index === 0 ? 65 : 77)
    }
    for (const n of additions) {
      assert.ok(doc.includes(n.id + '. ' + n.title) && doc.includes(n.text))
      assert.ok(doc.includes('id="' + n.source!.split('#')[1] + '"'))
      for (const c of n.choices ?? []) assert.ok(doc.includes(c.label) && doc.includes(c.outcome))
    }
  })
}

test('R4 backlog proposal previews 32 outcomes and three screens without a work order', () => {
  const load = (name: string) => JSON.parse(readFileSync('spec/proposals/' + name + '.json', 'utf8'))
  const update = load('backlog-agents')
  assert.equal(update.base, 4)
  // R4 in the studio is the published R3 graph plus the local profile above.
  const additions = graphSchema.parse(update.items)
  const combined = graphSchema.parse([...graph, ...additions])
  const guide = presentationSchema.parse(update.presentation)
  checkSources(guide, combined)
  assert.ok(guide.topics.every((t) => t.stage === 'planned'))
  assert.deepEqual(validate(combined), [])
  assert.equal(additions.filter((n) => n.kind === 'rule').length, 12)
  const doc = readFileSync('docs/archive/ru/delivery/agents.ru.md', 'utf8')
  for (const n of additions) {
    assert.ok(doc.includes(n.id + '. ' + n.title) && doc.includes(n.text), n.id)
    assert.ok(doc.includes('id="' + n.source!.split('#')[1] + '"'), n.source)
    for (const c of n.choices ?? []) assert.ok(doc.includes(c.label) && doc.includes(c.outcome))
  }

  const owner = { name: 'Fixture', user: uid(), role: 'owner', channel: 'web' } as const
  const p = initialize('Fixture', graph, owner, 'ru')
  apply(p, { op: 'build', base: 0, name: 'Base', branches: [ref(p.branches[0])] }, owner)
  publish(p, p.candidates[0], owner, uid(), Date.now())
  apply(p, { op: 'branch', name: update.name, base: 1 }, owner)
  const branch = p.branches.at(-1)!
  apply(p, { op: 'save', branch: ref(branch), items: additions, remove: [], note: update.name }, owner)
  const before = JSON.stringify(p)
  const report = draftReport(p, 1, [ref(branch)])
  assert.deepEqual(report.issues, [])
  assert.equal(report.before, 39)
  assert.equal(report.checks, 71)
  assert.equal(report.affected.length, 32)
  assert.deepEqual(report.screens.map((s) => s.id).sort(), ['BE1', 'BE2', 'BE3'])
  const params = new URL(report.afterUrl!, 'http://localhost').searchParams
  const html = prototype(p, Object.fromEntries(params))
  for (const item of additions.filter((n) => n.kind === 'example')) {
    assert.ok(html.includes(item.title), item.id)
  }
  assert.equal(JSON.stringify(p), before)

  const other = ['self-hosted', 'automatic-delivery', 'product-service'].flatMap(
    (name) => load(name).items,
  )
  const all = graphSchema.parse([...combined, ...other])
  assert.deepEqual(validate(all), [])
  assert.equal(acceptance(all).length, 109)
})
