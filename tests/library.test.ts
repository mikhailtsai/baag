import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { validate, type Graph, type Item } from '../src/graph.ts'
import { studio } from '../src/studio.ts'

const item = (id: string, kind: Item['kind'], links: [Item['links'][number]['type'], string[]][]) => ({
  id,
  kind,
  title: 'Title ' + id,
  text: 'Meaning of ' + id,
  links: links.flatMap(([type, ids]) => ids.map((to) => ({ type, to }))),
  context: '',
  source: '',
})
const ids = (name: string, count: number) => Array.from({ length: count }, (_, i) => name + i)

// Every step applies every rule, and every example tests every rule.
function shared(processes: number): Graph {
  const rules = ids('rule', 10)
  const cases = ids('case', 100)
  const flows = ids('flow', processes)
  const stepsOf = (flow: string) => ids(flow + '-step', 100 / processes)
  const steps = flows.flatMap(stepsOf)
  return [
    ...studio(),
    item('area', 'domain', [['contains', [...flows, ...rules, ...cases, 'person']]]),
    item('person', 'actor', [['acts', steps]]),
    ...flows.map((f) => item(f, 'process', [['contains', stepsOf(f)]])),
    ...flows.flatMap((f) =>
      stepsOf(f).map((s, i, all) =>
        item(s, 'step', [
          ['applies', rules],
          ['next', all.slice(i + 1, i + 2)],
        ]),
      ),
    ),
    ...rules.map((r) => item(r, 'rule', [])),
    ...cases.map((c) => item(c, 'example', [['tests', rules]])),
  ]
}

async function load(t: TestContext, file: string) {
  const vite = await createServer({
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
    logLevel: 'error',
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  return vite.ssrLoadModule(file)
}
test('the page of an area does not build what stays closed', async (t) => {
  const { Library } = await load(t, '/web/library.tsx')
  const render = (graph: Graph) => {
    assert.deepEqual(validate(graph), [])
    const none = () => {}
    const html = renderToStaticMarkup(
      createElement(Library, {
        graph,
        current: graph.find((n) => n.id === 'area'),
        pick: none,
        name: 'Test',
        states: new Map(),
        onMap: none,
        onTour: none,
      }),
    )
    const outline = html.match(/<section class="areaOutline">.*?<\/section>/s)![0]
    return {
      entries: outline.match(/<button/g)?.length ?? 0,
      groups: outline.match(/<details/g)?.length ?? 0,
      text: outline,
    }
  }
  // The process is open: itself and its steps. The rules of a step and their
  // examples follow on demand. Built at once, these are more than 100 000.
  const one = render(shared(1))
  assert.deepEqual([one.entries, one.groups], [101, 101])
  assert.ok(one.text.includes('Title flow0-step99') && !one.text.includes('Title rule0'))
  // Many processes stay closed too.
  const many = render(shared(10))
  assert.deepEqual([many.entries, many.groups], [0, 10])
})

test('the text of an area names a shared rule again, but shows it once', async (t) => {
  const { AreaText } = await load(t, '/web/reading.tsx')
  const graph = shared(10)
  // One more process that shares the steps of the others.
  const again = item('again', 'process', [
    ['contains', graph.filter((n) => n.kind === 'step' && n.id.startsWith('flow')).map((n) => n.id)],
  ])
  const all = [...graph, again]
  const items = all.filter((n) => !studio().some((s) => s.id === n.id))
  const html = renderToStaticMarkup(
    createElement(AreaText, {
      area: { key: 'area', name: 'Area', root: items[0], items, changes: [] },
      graph: all,
      open: () => {},
    }),
  )
  const count = (text: string) => html.split(text).length - 1
  assert.deepEqual([count('Meaning of rule3'), count('Title rule3')], [1, 100])
  assert.deepEqual([count('Meaning of flow2-step4'), count('Title flow2-step4')], [1, 2])
  assert.equal(count('Title case7'), 0)
})
