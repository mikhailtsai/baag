import test from 'node:test'
import assert from 'node:assert/strict'
import { readArtifact } from '../scripts/artifact.ts'
import { graphSchema, kinds, validate, diff, uid } from '../src/graph.ts'
import { initialize, head, apply, ref, type Agent } from '../src/workflow.ts'
import { pack, unpack } from '../src/snapshots.ts'
import { Store } from '../src/store.ts'

const graph = readArtifact('spec/approved/R1.json').graph
const card = (id: string) => graph.find((n) => n.id === id)!
const actor: Agent = { user: 'owner', name: 'owner', role: 'owner', channel: 'web' }
test('BAAG imports every stable table address and the separate model policy', () => {
  assert.equal(graph.length, 345)
  const connected = new Set(['B1'])
  for (const id of connected) {
    for (const n of graph) {
      if (n.id === id) for (const edge of n.links) connected.add(edge.to)
      else if (n.links.some((l) => l.to === id)) connected.add(n.id)
    }
  }
  assert.equal(connected.size, graph.length)
  assert.deepEqual(validate(graph), [])
  assert.deepEqual(new Set(graph.map((n) => n.kind)), new Set(kinds))
  for (const [prefix, count] of Object.entries({
    B: 9,
    K: 10,
    Z: 10,
    W: 27,
    S: 58,
    T: 16,
    H: 16,
    O: 30,
    J: 12,
    E: 24,
    X: 13,
    AC: 56,
    M: 5,
    ME: 5,
    ON: 6,
  })) {
    for (let i = 1; i <= count; i++) {
      const id = prefix + String(i).padStart(prefix === 'AC' ? 2 : 1, '0')
      assert.ok(card(id), id)
    }
  }
  assert.equal(graph.filter((n) => n.kind === 'rule' || n.kind === 'constraint').length, 53)
  for (const n of graph) {
    assert.ok(n.source.startsWith('docs/'), n.id)
    assert.ok(!n.notes?.some((t) => !t.text.trim()), n.id)
    for (const text of [n.text, ...(n.notes ?? []).map((x) => x.text)]) {
      for (const [, id] of text.matchAll(/\]\(#item=([^)]+)\)/g)) assert.ok(card(id), n.id + ' -> ' + id)
    }
  }
})
test('owner, runner, production, cloud and AI paths keep their original evidence', () => {
  for (const [from, type, to] of [
    ['B5', 'contains', 'K5'],
    ['K5', 'contains', 'Z5'],
    ['Z5', 'uses', 'W10'],
    ['W10', 'contains', 'S20'],
    ['E12', 'shows', 'S20'],
    ['S20', 'applies', 'RL1'],
    ['AC11', 'tests', 'RL1'],
    ['H1', 'observes', 'AC11'],
    ['X4', 'involves', 'S15'],
    ['S33', 'changes', 'O17'],
    ['AC50', 'tests', 'F3'],
    ['X9', 'recipient', 'H14'],
    ['S50', 'applies', 'I3'],
    ['M2', 'ref', 'X5'],
    ['ME2', 'tests', 'M2'],
    ['W21', 'ref', 'E7'],
    ['E7', 'ref', 'ON3'],
    ['ON3', 'tests', 'RL1'],
    ['ON5', 'tests', 'F3'],
  ]) {
    assert.ok(
      card(from).links.some((e) => e.type === type && e.to === to),
      from + ' ' + type + ' ' + to,
    )
  }
  assert.match(card('RL1').text, /Лично в веб-интерфейсе/)
  assert.match(card('AC11').text, /Ни один не может утвердить/)
  assert.match(card('M2').text, /0,80/)
  assert.ok(card('W10').notes?.some((note) => note.text.includes('Личн') || note.text.includes('личн')))
})
test('a copy of BAAG survives 100 edits and a candidate without changing its source', () => {
  const store = new Store(':memory:')
  try {
    const p = initialize('BAAG', graph, actor)
    const b = p.branches[0]
    const old = structuredClone(card('E12'))
    const snapshot = JSON.stringify(p)
    assert.deepEqual(unpack(JSON.parse(snapshot)), p)
    for (let i = 1; i <= 100; i++) {
      apply(
        p,
        {
          op: 'save',
          branch: ref(b),
          note: 'Change',
          items: [{ ...old, title: 'Новая версия ' + i }],
          remove: [],
        },
        actor,
      )
    }
    apply(p, { op: 'build', base: 0, name: 'Test', branches: [ref(b)] }, actor)
    assert.deepEqual(p.candidates[0].issues, [])
    const savedPack = pack(p)
    assert.equal(savedPack.bank.length, graph.length + 100)
    assert.ok(Buffer.byteLength(JSON.stringify(savedPack)) < Buffer.byteLength(snapshot) * 2)
    store.save(p)
    const copy = store.read(p.id)
    const saved = copy.branches[0]
    assert.equal(saved.versions.length, 101)
    assert.equal(saved.versions[42].graph.find((x) => x.id === 'E12')?.title, 'Новая версия 42')
    assert.equal(head(saved).graph.find((x) => x.id === 'E12')?.title, 'Новая версия 100')
    assert.deepEqual(
      diff(saved.versions[0].graph, head(saved).graph).map((x) => x.id),
      ['E12'],
    )
    assert.deepEqual(card('E12'), old)
    assert.equal(copy.releases.length, 0)
    assert.deepEqual(copy.candidates[0].graph, head(saved).graph)
    store.act(p.id, actor, uid(), {
      op: 'save',
      branch: ref(saved),
      items: [old],
      remove: [],
      note: 'Restore',
    })
    // The edit goes on in the draft. The candidate stays as it was built.
    assert.equal(store.read(p.id).candidates[0].stale, false)
    assert.deepEqual(store.read(p.id).candidates[0].graph, copy.candidates[0].graph)
    assert.deepEqual(graphSchema.parse(JSON.parse(JSON.stringify(graph))), graph)
  } finally {
    store.db.close()
  }
})

test('declared table checks reject invalid, missing and ambiguous cells without interpreting prose', () => {
  const rule = card('RL1')
  const row = rule.text.split('\n').find((s) => s.startsWith('| Утверждать'))!
  const check = (text: string) =>
    validate(graph.map((n) => (n === rule ? { ...n, text } : n))).filter(
      (i) => i.id === 'AC11' && i.other === 'RL1',
    )
  assert.equal(check(rule.text.replace(row, row.replace(' | Нет |', ' | Да |'))).length, 1)
  assert.equal(check(rule.text.replace(row, '')).length, 4)
  assert.equal(check(rule.text.replace(row, row + '\n' + row)).length, 4)
  assert.ok(check(rule.text.replace('`editor`', '`viewer`')).length >= 2)
  assert.equal(check(rule.text + '\n\nВнешний текст не меняет таблицу.').length, 0)
})

test('full map includes each element and all real edges in both orientations', async () => {
  const { atlas } = await import('../src/atlas.ts')
  for (const space of [
    { w: 360, h: 560 },
    { w: 1190, h: 612 },
  ]) {
    const plan = atlas(graph, space)
    assert.equal(plan.dots.size, graph.length)
    assert.equal(
      plan.edges.length,
      graph.reduce((a, n) => a + n.links.length, 0),
    )
    assert.equal(plan.groups.filter((g) => g.area.root).length, 9)
    assert.equal(plan.dots.get('W10')?.area.root?.id, 'B5')
    assert.equal(plan.dots.get('W24')?.area.root?.id, 'B9')
    for (const { x, y } of plan.dots.values())
      assert.ok(x > 0 && x < plan.width && y > 0 && y < plan.height)
  }
})

test('the authored BAAG companion appears only for its exact first snapshot', async () => {
  const graph = readArtifact('spec/approved/R1.json').graph
  const { companion } = await import('../web/companion.ts')
  const guide = await companion(graph)
  assert.equal(guide?.topics.length, 4)
  const copy = structuredClone(graph)
  copy[0].text += ' Это уже другой проект.'
  assert.equal(await companion(copy), undefined)
  assert.equal(await companion(graph.slice(0, -1)), undefined)
})
