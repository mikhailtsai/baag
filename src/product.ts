import { equal, type Graph, type Item } from './graph.ts'
import { snapshot, type Observation, type Project } from './workflow.ts'

// What an agent or a person found when they compared an item with the product.
// BAAG does not read the product. It keeps the statement, who made it and for
// which version, and says when the item is no longer the one that was compared.
export type ProductState = Omit<Observation, 'item' | 'at' | 'result'> & {
  // changed means that the description was edited after the comparison.
  state: 'matches' | 'differs' | 'changed'
}
// Notes for the author do not change what the product must do.
function meaning({ accepted: _, source: __, context: ___, notes: ____, ...rest }: Item) {
  return rest
}
export const sameMeaning = (a?: Item, b?: Item) => !!a && !!b && equal(meaning(a), meaning(b))

// Observations of one snapshot share its index.
export function observedItems(p: Project) {
  const indexes = new Map<string, Map<string, Item>>()
  return ({ at, item }: Pick<Observation, 'at' | 'item'>) => {
    const key = 'release' in at ? 'R' + at.release : at.branch + '/' + at.revision
    let index = indexes.get(key)
    if (!index) {
      index = new Map(snapshot(p, at).map((n) => [n.id, n]))
      indexes.set(key, index)
    }
    return index.get(item)
  }
}
// The latest comparison with exactly this description wins. Without one, the
// latest comparison with an earlier description is shown as out of date.
export function productStates(p: Project, graph: Graph): Map<string, ProductState> {
  const states = new Map<string, ProductState>()
  if (!p.observations?.length) return states
  const items = new Map(graph.map((n) => [n.id, n]))
  const original = observedItems(p)
  for (const o of p.observations) {
    const current = items.get(o.item)
    if (!current) continue
    const { item, at: _, result, ...about } = o
    const exact = sameMeaning(original(o), current)
    const found = states.get(item)
    if (!exact && found && found.state !== 'changed') continue
    states.set(item, { ...about, state: exact ? result : 'changed' })
  }
  return states
}
export function productTotals(graph: Graph, states: Map<string, ProductState>) {
  const totals = { matches: 0, differs: 0, changed: 0, unchecked: 0 }
  for (const n of graph) {
    const found = states.get(n.id)
    if (found) totals[found.state]++
    // Planned items are not in the product yet.
    else if (!n.later) totals.unchecked++
  }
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
export function touched(state: Pick<ProductState, 'places'>, files: string[]) {
  if (!state.places?.length) return true
  const places = state.places.map(path)
  return files.map(path).some((f) => places.some((p) => f === p || f.startsWith(p + '/')))
}
