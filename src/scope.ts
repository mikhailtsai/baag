import { areasOf } from './atlas.ts'
import type { Case } from './acceptance.ts'
import { ensure, type Graph } from './graph.ts'
import { areaOutline } from './outline.ts'

// The checks of one area or one process, so that a part of a large product can
// be tried on its own. Rules that its steps apply belong to it, wherever they are.
export function scopedChecks(graph: Graph, checks: Case[], scope?: string) {
  if (!scope) return checks
  const root = graph.find((n) => n.id === scope)
  ensure(root?.kind === 'domain' || root?.kind === 'process', 'Choose an area or a process', 404)
  const members =
    root.kind === 'process' ? [root] : areasOf(graph).areas.find((a) => a.root === root)!.items
  const ids = new Set(members.map((n) => n.id))
  const { processes, rules } = areaOutline(graph, members)
  const add = (list: { rule: { id: string }; examples: Graph }[]) => {
    for (const { rule, examples } of list) for (const n of [rule, ...examples]) ids.add(n.id)
  }
  add(rules)
  for (const p of processes) {
    add(p.rules)
    for (const n of p.examples) ids.add(n.id)
    for (const s of p.steps) {
      add(s.rules)
      for (const n of [s.step, ...s.examples]) ids.add(n.id)
    }
  }
  return checks.filter((c) => ids.has(c.item) || (c.sample && ids.has(c.sample)))
}
