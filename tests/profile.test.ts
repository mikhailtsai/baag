import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { readArtifact } from '../scripts/artifact.ts'
import { graphSchema, uid, validate } from '../src/graph.ts'
import { presentationSchema, checkSources } from '../src/presentation.ts'
import { acceptance } from '../src/delivery/plan.ts'
import { apply, initialize, publish, ref } from '../src/workflow.ts'
import { draftReport, prototype } from '../src/prototype.ts'

const base = readArtifact('spec/approved/R3.json')
const proposal = JSON.parse(readFileSync('spec/proposals/local-profile.json', 'utf8'))
const items = graphSchema.parse(proposal.items)
const graph = graphSchema.parse([...base.graph, ...items])
const presentation = presentationSchema.parse(proposal.presentation)

test('proposed local profile extends R3 with ten rules and twenty executable outcomes', () => {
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
  const doc = readFileSync('docs/local-profile.ru.md', 'utf8')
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
  const index = readFileSync('docs/quality/implementation.md', 'utf8')
  const refs = new Set(index.match(/\b(?:W|AC)\d+\b/g))
  const requirements = new Set(base.graph.map((n) => n.id).filter((id) => /^(?:W|AC)\d+$/.test(id)))
  assert.equal(requirements.size, 83)
  assert.deepEqual(refs, requirements)
  for (const row of index.split('\n').filter((line) => line.startsWith('| W'))) {
    const files = [...row.matchAll(/`([a-z.-]+\.ts)`/g)]
    assert.ok(files.length)
    for (const [, file] of files) assert.ok(readFileSync('tests/' + file, 'utf8').length)
  }
})

test('self-hosted proposal works on R3 and alongside the local profile without changing either', () => {
  const next = JSON.parse(readFileSync('spec/proposals/self-hosted.json', 'utf8'))
  const additions = graphSchema.parse(next.items)
  const doc = readFileSync('docs/self-hosted.ru.md', 'utf8')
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
    const doc = readFileSync('docs/' + key + '.ru.md', 'utf8')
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
