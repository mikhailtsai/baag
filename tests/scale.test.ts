import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { acceptance } from '../src/acceptance.ts'
import { missing } from '../src/fixes.ts'
import { gaps, openGaps } from '../src/gaps.ts'
import { consistent, graphSchema, validate, type Graph, type Item } from '../src/graph.ts'
import { browserMs, maxChecks, maxProjectMiB } from '../src/limits.ts'
import { checkSources, presentationSchema } from '../src/presentation.ts'
import { summary } from '../src/review.ts'
import { serialize } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { apply, head, initialize, ref, type Agent } from '../src/workflow.ts'
import { fixture } from './fixture.ts'

const author: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
const term = (id: string, links: Item['links'] = []): Item => ({
  id,
  kind: 'term',
  title: 'Term ' + id,
  text: 'Meaning of ' + id,
  links,
  context: '',
  source: '',
})
// Independent copies of one complete example, as a large business has areas.
function business(size: number): Graph {
  const seed = studio()
  const names = new Set(seed.map((n) => n.id))
  const copies: Graph = []
  for (let c = 0; copies.length < size; c++) {
    const rename = (value: unknown): unknown =>
      typeof value === 'string' && names.has(value)
        ? value + '-' + c
        : Array.isArray(value)
          ? value.map(rename)
          : value && typeof value === 'object'
            ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rename(v)]))
            : value
    for (const n of seed) {
      const text = n.text.replace(/#item=([^)\s]+)/g, (_, id) => '#item=' + id + '-' + c)
      copies.push({
        ...(rename({ ...n, kind: '' }) as Item),
        kind: n.kind,
        text,
        title: n.title + ' ' + c,
      })
    }
  }
  return copies
}

test('a specification of 60 000 items passes every check in reasonable time', () => {
  const one = studio()
  const g = graphSchema.parse(business(60000))
  const copies = g.length / one.length
  const started = performance.now()
  assert.equal(validate(g).length, validate(one).length * copies)
  assert.equal(gaps(g).length, gaps(one).length * copies)
  assert.equal(acceptance(g).length, acceptance(one).length * copies)
  assert.equal(missing(g, [], gaps(g)).length, gaps(one).length * copies)
  assert.equal(summary(g, [...g.slice(1), { ...g[0], text: 'Changed' }]).changes.length, 1)
  // About two seconds. Searching the whole graph for each item takes minutes.
  assert.ok(performance.now() - started < 30000)
})

test('one item can link thousands of others, and a deep hierarchy is still checked for cycles', () => {
  const steps = Array.from({ length: 5000 }, (_, i) => 'step-' + i)
  const role = term(
    'clerk',
    steps.map((to) => ({ type: 'acts', to })),
  )
  assert.equal(graphSchema.parse([role])[0].links.length, 5000)

  const chain = Array.from({ length: 30000 }, (_, i) =>
    term('t' + i, i < 29999 ? [{ type: 'contains', to: 't' + (i + 1) }] : []),
  )
  const cycles = (g: Graph) => consistent(g).filter((i) => i.message.startsWith('Containment cycle'))
  assert.equal(cycles(chain).length, 0)
  chain[29999].links.push({ type: 'contains', to: 't0' })
  assert.deepEqual(
    cycles(chain).map(({ id, other }) => [id, other]),
    [['t29999', 't0']],
  )
})

test('an item keeps its type in a branch even after it was removed', () => {
  const p = initialize('Types', [term('a'), term('b')], author)
  const [b] = p.branches
  apply(p, { op: 'save', branch: ref(b), items: [], remove: ['a'], note: 'Remove' }, author)
  const save = (item: Item) =>
    apply(p, { op: 'save', branch: ref(b), items: [item], remove: [], note: 'Add' }, author)
  assert.throws(() => save({ ...term('a'), kind: 'rule' }), /type cannot be changed/)
  assert.throws(() => save({ ...term('b'), kind: 'rule' }), /type cannot be changed/)
  save(term('a'))
  save({ ...term('c'), kind: 'rule' })
  assert.deepEqual(
    head(b).graph.map((n) => n.id),
    ['b', 'a', 'c'],
  )
})

test('a signed-in person imports and edits a large specification, a stranger cannot send one', async (t) => {
  const f = await fixture()
  t.after(() => f.close())
  let cookie = ''
  async function post(path: string, body: unknown) {
    const r = await fetch(f.origin + path, {
      method: 'POST',
      headers: { Origin: f.origin, 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    })
    if (r.headers.has('set-cookie'))
      cookie = r.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
    return r
  }
  const graph = Array.from({ length: 8000 }, (_, i) => ({ ...term('t' + i), text: 'Text '.repeat(100) }))
  const project = { name: 'Large', graph }
  assert.ok(JSON.stringify(project).length > 3 * 1024 * 1024)
  assert.equal((await post('/api/projects', project)).status, 401)
  assert.equal((await post('/api/login', { ...project, password: 'a long password' })).status, 413)
  assert.equal((await post('/api/login', { name: 'owner', password: 'a long password' })).status, 200)
  const created = await post('/api/projects', project)
  assert.equal(created.status, 200)
  const { id } = await created.json()
  const [branch] = f.store.read(id).branches
  const saved = await post('/api/projects/' + id + '/change', {
    intent: 'edit',
    cmd: { op: 'save', branch: ref(branch), items: [term('new')], remove: ['t0'], note: 'Edit' },
  })
  assert.equal(saved.status, 200)
  assert.equal(head(f.store.read(id).branches[0]).graph.length, 8000)
})

test('a project above its byte limit is refused with a clear message', () => {
  assert.equal(serialize({ a: 'я' }, 10, 'Too large'), '{"a":"я"}')
  assert.throws(() => serialize({ a: 'яя' }, 10, 'Too large'), { status: 413, message: 'Too large' })
})

test('the specification of BAAG promises exactly the limits of the code', () => {
  const { items, base, presentation } = JSON.parse(readFileSync('spec/proposals/r9.json', 'utf8'))
  const graph = graphSchema.parse(items)
  assert.equal(base, 8)
  assert.deepEqual(validate(graph), [])
  assert.deepEqual(openGaps(graph), [])
  checkSources(presentationSchema.parse(presentation), graph)
  const rows = (id: string) => graph.find((n) => n.id === id)!.table!.rows
  assert.equal(rows('SZ1')[0].max, maxProjectMiB)
  assert.equal(rows('VS1')[1].min, 1)
  assert.equal(rows('VS1')[1].max, maxChecks)
  const attempt = graph.find((n) => n.id === 'P4')!.text
  assert.equal(browserMs(500), 10 * 60000)
  assert.equal(browserMs(1500), 50 * 60000)
  assert.equal(browserMs(maxChecks), 160 * 60000)
  assert.match(attempt, /ten minutes.*50 minutes for 1,500 checks and 2 hours 40 minutes for 3,000/s)
})
