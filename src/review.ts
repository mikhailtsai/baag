import { diff, groupItems, impact, targetsOf, type Graph, type Item } from './graph.ts'
import { find, releaseGraph, type Project, type Candidate } from './workflow.ts'

// On first import, distinguish the starting contents from changes made while
// drafting. Approval and the full diff always use the actual release base.
export function reviewBase(p: Project, c: Pick<Candidate, 'refs' | 'base'>) {
  if (!c.base && c.refs.length === 1) {
    const initial = find(p.branches, c.refs[0].id).versions[0].graph
    if (initial.length) return { graph: initial, imported: true }
  }
  return { graph: releaseGraph(p, c.base), imported: false }
}
export function returnComparison(p: Project, c: Candidate) {
  if (!c.revises) return
  const previous = find(p.candidates, c.revises)
  return { previous, changes: diff(previous.graph, c.graph) }
}

export function summary(before: Graph, after: Graph) {
  const changes = diff(before, after)
  const counts = { added: 0, removed: 0, modified: 0 }
  for (const change of changes) counts[!change.from ? 'added' : !change.to ? 'removed' : 'modified']++
  const paths = impact(before, after)
  const direct = new Set(changes.map((ch) => ch.id))
  const affected = new Set([...paths.before, ...paths.after].map((path) => path[0]))
  const immediate = new Set(
    [...paths.before, ...paths.after].filter((path) => path.length === 2).map((path) => path[0]),
  )
  const inScope = (n: Item) => direct.has(n.id) || affected.has(n.id)
  const coverage = {
    cells: after.reduce((a, n) => a + (n.assertions?.length ?? 0), 0),
    numbers: after.filter((n) => n.sample || n.facts).length,
    examples: after.filter((n) => n.kind === 'example').length,
    formal: after.filter((n) => n.kind === 'example' && (n.sample || n.facts || n.assertions)).length,
  }
  return { changes, counts, paths, direct, immediate, affected, inScope, coverage }
}

// A process is presented with the declared steps, roles and examples. The
// "contains" order is for reading, it does not imply a linear execution.
export function journeys(g: Graph) {
  const nodes = new Map(g.map((n) => [n.id, n]))
  const order = new Map(g.map((n, i) => [n, i]))
  const performing = groupItems(g, (n) => (n.kind === 'actor' ? targetsOf(n, 'acts') : []))
  const testing = groupItems(g, (n) => (n.kind === 'example' ? targetsOf(n, 'tests') : []))
  // In the order of the specification, each item once.
  const linked = (groups: Map<string, Graph>, ids: Set<string>) =>
    [...new Set([...ids].flatMap((id) => groups.get(id) ?? []))].sort(
      (a, b) => order.get(a)! - order.get(b)!,
    )
  return g
    .filter((n) => n.kind === 'process')
    .map((process) => {
      const steps = process.links.flatMap((l) => {
        const target = nodes.get(l.to)
        return l.type === 'contains' && target?.kind === 'step' ? [target] : []
      })
      const ids = new Set([process.id, ...steps.map((s) => s.id)])
      const actors = linked(performing, ids)
      for (const n of [process, ...steps])
        for (const link of n.links) if (link.type === 'applies') ids.add(link.to)
      const examples = linked(testing, ids)
      return { process, steps, actors, examples }
    })
}
