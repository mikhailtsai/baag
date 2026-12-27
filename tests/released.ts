import { editions, implement } from '../src/development.ts'
import type { Graph } from '../src/graph.ts'
import type { Store } from '../src/store.ts'
import { publish as approve, type Project } from '../src/workflow.ts'

// As if the product had named the latest release, so that the next one can follow.
export function built(p: Project) {
  const last = editions(p.releases).at(-1)
  if (last) implement(p, last, Date.now())
}
export function builtIn(store: Store, pid: string) {
  const p = store.read(pid)
  built(p)
  store.save(p)
}
// For tests about anything but the order of releases.
export const publish: typeof approve = (p, ...args) => {
  const release = approve(p, ...args)
  built(p)
  return release
}

// Specifications up to R12 were approved while a built item could still need a planned one.
export const unmixed = (graph: Graph): Graph => {
  const planned = new Set(graph.flatMap((n) => (n.later ? [n.id] : [])))
  return graph.map((n) =>
    n.later
      ? n
      : { ...n, links: n.links.filter((l) => ['ref', 'next'].includes(l.type) || !planned.has(l.to)) },
  )
}
