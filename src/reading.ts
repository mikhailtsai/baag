import { areasOf } from './atlas.ts'
import { diff, equal, type Graph, type Item } from './graph.ts'
import { find, releaseGraph, type Candidate, type Project } from './workflow.ts'

export type ReadArea = {
  // The ID of the area, or a stable name for items outside of all areas.
  key: string
  root?: Item
  name: string
  generic?: ReturnType<typeof areasOf>['areas'][number]['generic']
  items: Graph
  changes: ReturnType<typeof diff>
  read?: { author: string; time: number }
}
const keyOf = (a: { root?: Item; name: string }) => (a.root ? a.root.id : 'other:' + a.name)
function parts(graph: Graph) {
  const { areas, owner } = areasOf(graph)
  return { owner, areas: new Map(areas.map((a) => [keyOf(a), a])) }
}
// The order of items does not matter to a reader.
function sameItems(a: Graph, b: Graph) {
  if (a.length !== b.length) return false
  const index = new Map(b.map((n) => [n.id, n]))
  return a.every((n) => equal(n, index.get(n.id)))
}

// What the owner reads before approving: the areas that this candidate changes,
// or all areas of a first version. A mark holds while the area stays exactly as
// it was read, so a returned candidate asks only for what became different.
export function readingPlan(p: Project, c: Candidate): ReadArea[] {
  const base = releaseGraph(p, c.base)
  const after = parts(c.graph)
  const before = parts(base)
  const changes = new Map<string, ReturnType<typeof diff>>()
  for (const change of diff(base, c.graph)) {
    // An item that moved belongs to both areas. A removed one to its old area.
    const places = [after.owner.get(change.id), before.owner.get(change.id)]
    for (const key of new Set(places.flatMap((a) => (a ? [keyOf(a)] : [])))) {
      const list = changes.get(key)
      if (list) list.push(change)
      else changes.set(key, [change])
    }
  }
  const snapshots = new Map<string, ReturnType<typeof parts>>()
  const seen = (candidate: string) => {
    let found = snapshots.get(candidate)
    if (!found) snapshots.set(candidate, (found = parts(find(p.candidates, candidate).graph)))
    return found
  }
  const keys = [...new Set([...after.areas.keys(), ...before.areas.keys()])]
  return keys.flatMap((key) => {
    const edits = changes.get(key)
    if (!edits) return []
    const area = after.areas.get(key)
    const about = area ?? before.areas.get(key)!
    const items = area?.items ?? []
    const mark = p.readings?.findLast(
      (r) =>
        r.area === key &&
        // The same change is meant, from the same release to the same content.
        find(p.candidates, r.candidate).base === c.base &&
        sameItems(seen(r.candidate).areas.get(key)?.items ?? [], items),
    )
    return [
      {
        key,
        root: about.root,
        name: about.name,
        generic: about.generic,
        items,
        changes: edits,
        ...(mark ? { read: { author: mark.author, time: mark.time } } : {}),
      },
    ]
  })
}
