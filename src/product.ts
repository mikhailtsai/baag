import { equal, type Graph, type Item } from './graph.ts'
import type { Observation } from './observation.ts'
import { counting, differences, reliable } from './progress.ts'
import { snapshot, type Project } from './workflow.ts'

// What an agent or a person found when they compared an item with the product.
// BAAG does not read the product. It keeps the statement, who made it and for
// which version, and says when the item is no longer the one that was compared.
export type ProductState = Omit<Observation, 'item' | 'at' | 'result'> & {
  // changed means that the description was edited after the comparison.
  state: 'matches' | 'differs' | 'changed'
}
// Notes for the author do not change what the product must do, and the Planned
// mark only says when.
function meaning(n: Item) {
  const { accepted: _, source: __, context: ___, notes: ____, later: _____, ...rest } = n
  return rest
}
export const sameMeaning = (a?: Item, b?: Item) => !!a && !!b && equal(meaning(a), meaning(b))

// The items as they were compared. Each snapshot is searched once and only for
// what was compared with it, because a project can have many large revisions.
export function observedItems(p: Project) {
  const name = (at: Observation['at']) =>
    'release' in at ? 'R' + at.release : at.branch + '/' + at.revision
  const compared = new Map<string, { at: Observation['at']; ids: Set<string> }>()
  for (const { at, item, result } of p.observations ?? []) {
    if (result === 'gone') continue
    const found = compared.get(name(at))
    if (found) found.ids.add(item)
    else compared.set(name(at), { at, ids: new Set([item]) })
  }
  const items = new Map<string, Map<string, Item>>()
  for (const [key, { at, ids }] of compared) {
    const found = new Map<string, Item>()
    for (const n of snapshot(p, at)) {
      if (ids.has(n.id)) found.set(n.id, n)
      if (found.size === ids.size) break
    }
    items.set(key, found)
  }
  return ({ at, item }: Observation) => items.get(name(at))?.get(item)
}
// The latest comparison with exactly this description wins. Without one, the
// latest comparison with an earlier description is shown as out of date. A difference
// counts as long as rule BK1 says, whatever was stated last.
export function productStates(p: Project, graph: Graph): Map<string, ProductState> {
  const states = new Map<string, ProductState>()
  if (!p.observations?.length) return states
  const items = new Map(graph.map((n) => [n.id, n]))
  const original = observedItems(p)
  const holding = differences(p)
  const counted = counting(p)
  const same = new Map<string, Observation[]>()
  for (const o of p.observations) {
    if (o.by && o.time <= (p.distrusted?.[o.by] ?? 0)) continue
    // It was taken out. If it returns, it has to be compared again.
    if (o.result === 'gone') {
      if (!reliable(p, o)) continue
      states.delete(o.item)
      same.delete(o.item)
      continue
    }
    const current = items.get(o.item)
    // Nobody has to compare what is not in the product yet. The statement stays
    // and counts again when the item is no longer planned.
    if (!current || current.later) continue
    const { item, at: _, result, by: __, ...about } = o
    const exact = sameMeaning(original(o), current)
    const found = states.get(item)
    if (!exact && found && found.state !== 'changed') continue
    states.set(item, { ...about, state: exact ? result : 'changed' })
    if (!exact) continue
    const said = same.get(item)
    if (said) said.push(o)
    else same.set(item, [o])
  }
  for (const [id, all] of same) {
    const statements = counted(all)
    // An ended difference can be the last word too, if it is about an older version.
    const counts =
      holding(statements) ?? statements.findLast((o) => o.result === 'matches') ?? statements.at(-1)!
    if (counts === all.at(-1)) continue
    const { item: _, at: __, result, by: ___, ...about } = counts
    states.set(id, { ...about, state: result as 'matches' | 'differs' })
  }
  return states
}
// A planned item is not in the product yet, so nobody has to compare it.
export const productState = (states: Map<string, ProductState>, n: Item) =>
  states.get(n.id) ?? { state: n.later ? ('planned' as const) : ('unchecked' as const) }
export function productTotals(graph: Graph, states: Map<string, ProductState>) {
  const totals = { matches: 0, differs: 0, changed: 0, unchecked: 0, planned: 0 }
  for (const n of graph) totals[productState(states, n).state]++
  return totals
}

const path = (s: string) =>
  s
    .trim()
    .replace(/^\.\//, '')
    .replace(/:\d+(-\d+)?$/, '')
    .replace(/\/+$/, '')
// A place is a file, with or without a line, or a folder. Without a place
// nobody can tell, so every change of the product asks for a new comparison.
// The files are sorted once, because a project can have many statements.
export function touching(files: string[]) {
  const sorted = [...new Set(files.map(path))].sort()
  // The first file that is not before the text. A folder is followed by its files.
  const from = (text: string) => {
    let low = 0
    let high = sorted.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (sorted[middle] < text) low = middle + 1
      else high = middle
    }
    return sorted[low]
  }
  return ({ places }: Pick<ProductState, 'places'>) =>
    !places?.length ||
    places.map(path).some(
      // The root of the product holds every file.
      (p) => !p || p === '.' || from(p) === p || from(p + '/')?.startsWith(p + '/'),
    )
}
