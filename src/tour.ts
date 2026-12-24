import { diff, evaluate, groupItems, indexCells, type Graph, type Item } from './graph.ts'
import { answers, describeValues } from './conditions.ts'
import { journeys } from './review.ts'

export type Option = {
  label: string
  headline?: string
  evidence?: string
  outcome: string
  source: Item
  example?: string
  mismatch?: boolean
}
export type Scene = {
  planned?: boolean
  kind: 'number' | 'facts' | 'table' | 'choice' | 'process' | 'reading'
  item: Item
  title: string
  prompt: string
  options: Option[]
  samples?: { input: number; expected: string; example: string }[]
}

// Only explicit rules and addresses produce calculated answers. A path through
// a process is a reading aid, never an execution order inferred from prose.
export function scenarios(graph: Graph): Scene[] {
  const nodes = new Map(graph.map((n) => [n.id, n]))
  const examples = graph.filter((n) => n.kind === 'example')
  const sampled = groupItems(examples, (n) => [n.sample?.rule])
  const factual = groupItems(examples, (n) => [n.facts?.rule])
  const scenes: Scene[] = []
  const cache = new Map<string, ReturnType<typeof indexCells>>()
  for (const item of graph) {
    const tested = (id: string) => item.links.some((l) => l.type === 'tests' && l.to === id)
    if (item.kind === 'example' && item.choices) {
      const options = item.choices.flatMap((c) => {
        const source = nodes.get(c.source)
        return source && ['rule', 'step', 'constraint'].includes(source.kind) && tested(source.id)
          ? [{ label: c.label, outcome: c.outcome, source }]
          : []
      })
      if (options.length === item.choices.length)
        scenes.push({ kind: 'choice', item, title: item.title, prompt: item.text, options })
    }
    if (item.table && (item.kind === 'rule' || item.kind === 'constraint')) {
      const samples = (sampled.get(item.id) ?? []).flatMap((n) =>
        n.links.some((l) => l.type === 'tests' && l.to === item.id)
          ? [{ ...n.sample!, example: n.id }]
          : [],
      )
      scenes.push({ kind: 'number', item, title: item.title, prompt: item.text, options: [], samples })
    }
    if (item.conditions && (item.kind === 'rule' || item.kind === 'constraint')) {
      const table = item.conditions
      const options = (factual.get(item.id) ?? []).map((n) => {
        const { values, expected } = n.facts!
        const found = answers(table, values)
        const outcome = found.length === 1 ? found[0].result : ''
        return {
          label: describeValues(table, values),
          outcome,
          source: item,
          example: n.id,
          mismatch: outcome !== expected,
        }
      })
      scenes.push({ kind: 'facts', item, title: item.title, prompt: item.text, options })
    }
    if (item.kind === 'example' && item.assertions) {
      const groups = new Map<string, Scene>()
      for (const check of item.assertions) {
        const source = nodes.get(check.rule)
        if (!source || !['rule', 'constraint'].includes(source.kind) || !tested(source.id)) continue
        const key = JSON.stringify([source.id, check.row])
        if (!cache.has(source.id)) cache.set(source.id, indexCells(source.text))
        const matches = cache.get(source.id)!.get(JSON.stringify([check.row, check.column]))
        const value = matches?.length === 1 ? matches[0] : ''
        if (!groups.has(key))
          groups.set(key, { kind: 'table', item, title: check.row, prompt: item.title, options: [] })
        groups.get(key)!.options.push({
          label: check.column,
          outcome: value,
          source,
          mismatch: value !== check.expected,
        })
      }
      scenes.push(...groups.values())
    }
  }
  // Present authored choices before reference tables and the process index.
  scenes.sort((a, b) => Number(b.kind === 'choice') - Number(a.kind === 'choice'))
  for (const { process, steps, examples } of journeys(graph)) {
    const options = [...steps, ...examples].map((source) => ({
      label: source.title,
      outcome: source.text,
      source,
    }))
    scenes.push({ kind: 'process', item: process, title: process.title, prompt: process.text, options })
  }
  if (!scenes.length)
    for (const item of graph) {
      const options = item.links.flatMap((l) => {
        const source = nodes.get(l.to)
        return source ? [{ label: source.title, outcome: source.text, source }] : []
      })
      scenes.push({ kind: 'reading', item, title: item.title, prompt: item.text, options })
    }
  return scenes
}
// Start a new version with the scenarios the owner needs to try again.
export function tourGroups(before: Graph, graph: Graph, all: Scene[]) {
  const changed = new Set(before.length ? diff(before, graph).map((c) => c.id) : [])
  const updates: Scene[] = [],
    other: Scene[] = [],
    processes: Scene[] = []
  for (const scene of all) {
    if (scene.kind === 'process') processes.push(scene)
    else if (changed.has(scene.item.id) || scene.options.some((o) => changed.has(o.source.id)))
      updates.push(scene)
    else other.push(scene)
  }
  return { updates, other, processes }
}

export function tryNumber(scene: Scene, input: string) {
  const table = scene.item.table
  if (!table || !input.trim() || !Number.isFinite(Number(input))) return
  const value = Number(input)
  const rows = evaluate(table.rows, value)
  const row = rows.length === 1 ? rows[0] : undefined
  return { row, mismatch: !!scene.samples?.some((s) => s.input === value && s.expected !== row?.result) }
}
