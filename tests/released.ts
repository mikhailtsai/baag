import { editions, implement, marksOf, send } from '../src/development.ts'
import type { Graph } from '../src/graph.ts'
import type { Store } from '../src/store.ts'
import type { VersionManifest } from '../src/version.ts'
import { publish as approve, type Project } from '../src/workflow.ts'

// What a product names that was built from its present sending: also the mark, if the edition has
// one. A test that gives a mark itself, also `undefined`, keeps it.
export function withMark<T extends VersionManifest>(p: Project, seen: T): T {
  if ('mark' in seen) return seen
  const { release, edition = 1 } = seen
  const num = editions(p.releases).findIndex((e) => e.release === release && e.edition === edition)
  const mark = num < 0 ? undefined : marksOf(p, num + 1).at(-1)
  return mark ? { ...seen, mark } : seen
}
// The owner sends the release again and has just read how it stands.
export const sendNow = (...[p, a, about, ...rest]: Parameters<typeof send>) => {
  const { mark, time: attempt } = p.development?.[about.release]?.sent ?? {}
  return send(p, a, { ...about, ...(mark ? { mark } : { attempt }) }, ...rest)
}
// As if the product had named the latest release, so that the next one can follow.
export function built(p: Project) {
  const last = editions(p.releases).at(-1)
  if (last) implement(p, withMark(p, last), Date.now())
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
