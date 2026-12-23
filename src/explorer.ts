import { areaGroups, areasOf } from './atlas.ts'
import { successors, type Graph, type Item, type Edge } from './graph.ts'

export type Link = { node: Item; edge: Edge }

// All projections belong to one supplied snapshot. There is no project lookup
// and no dependency on the current installation or on conventional item IDs.
export function explore(graph: Graph) {
  const index = new Map(graph.map((n) => [n.id, n]))
  const incoming = new Map<string, Link[]>()
  const outgoing = new Map<string, Link[]>()
  for (const n of graph) {
    const links: Link[] = []
    for (const edge of n.links) {
      const target = index.get(edge.to)
      if (!target) continue
      links.push({ node: target, edge })
      if (!incoming.has(edge.to)) incoming.set(edge.to, [])
      incoming.get(edge.to)!.push({ node: n, edge })
    }
    outgoing.set(n.id, links)
  }
  const layout = areasOf(graph)
  const groups = areaGroups(graph, layout)
  const modules = groups?.filter((a) => a.root?.kind === 'context') ?? []
  const roots = modules.map((m) => m.root!)
  const byItem = new Map(modules.flatMap((m) => m.items.map((n) => [n.id, m.root!] as const)))
  const product = roots.filter((n) => n.module?.layer !== 'platform')
  const platform = roots.filter((n) => n.module?.layer === 'platform')
  const ungrouped = layout.areas.flatMap((a) => (a.root && !byItem.has(a.root.id) ? [a.root] : []))
  const ids = new Set(roots.map((n) => n.id))
  const transfers = roots.flatMap((source) =>
    outgoing
      .get(source.id)!
      .flatMap(({ node, edge }) =>
        edge.type === 'uses' && ids.has(node.id) && node !== source
          ? [{ source, target: node, label: edge.label }]
          : [],
      ),
  )
  const counts = new Map(product.map((m) => [m, 0]))
  for (const { source, target } of transfers)
    for (const n of [source, target]) if (counts.has(n)) counts.set(n, counts.get(n)! + 1)
  const hub = product.toSorted((a, b) => counts.get(b)! - counts.get(a)!)[0]

  const processes = graph.filter((n) => n.kind === 'process')
  const participants = graph.filter((n) => n.kind === 'actor')
  const records = graph.filter((n) => n.kind === 'object')
  const decisions = graph.filter((n) => n.kind === 'decision' && !layout.owner.get(n.id)?.root)
  const routes = graph.flatMap(
    (example) =>
      example.choices?.flatMap((choice, i) => {
        if (!choice.path || example.kind !== 'example') return []
        const steps = choice.path.map((id) => index.get(id))
        const valid = steps.every(
          (step, k) =>
            step?.kind === 'step' &&
            example.links.some((l) => l.type === 'uses' && l.to === step.id) &&
            (!k || successors(index, steps[k - 1]!).has(step.id)),
        )
        return [
          { key: example.id + ':' + i, example, choice, steps: valid ? (steps as Graph) : undefined },
        ]
      }) ?? [],
  )
  const owner = (id: string) => byItem.get(id) ?? layout.owner.get(id)?.root
  return {
    graph,
    index,
    incoming,
    outgoing,
    layout,
    groups,
    roots,
    product,
    platform,
    ungrouped,
    transfers,
    hub,
    processes,
    participants,
    records,
    decisions,
    routes,
    owner,
  }
}
export type Explorer = ReturnType<typeof explore>

// One shortest reverse path per dependant, including through cycles. Like the
// release diff, references alone do not indicate a dependency.
export function dependants(view: Explorer, id: string) {
  const seen = new Set([id])
  const queue = [id]
  const result = new Map<string, { via: string; hops: number; edge: Edge }>()
  for (const key of queue) {
    for (const { node, edge } of view.incoming.get(key) ?? []) {
      if (edge.type === 'ref' || seen.has(node.id)) continue
      seen.add(node.id)
      queue.push(node.id)
      result.set(node.id, { via: key, hops: (result.get(key)?.hops ?? 0) + 1, edge })
    }
  }
  return result
}
