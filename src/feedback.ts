import { missing, type Todo } from './fixes.ts'
import { openGaps } from './gaps.ts'
import { validate, type Graph } from './graph.ts'

const remarks = (g: Graph) => missing(g, validate(g), openGaps(g))
// Two rows of a table can miss an example with the same words. The value that
// the example needs tells them apart.
const key = ({ id, other, message, blocks, fix }: Todo) =>
  JSON.stringify([id, other, message, blocks && fix?.do === 'value' && (fix.values ?? fix.value)])
// Remarks of list that others does not have. The same one can occur twice.
function without(list: Todo[], others: Todo[]) {
  const left = new Map<string, number>()
  for (const t of others) left.set(key(t), (left.get(key(t)) ?? 0) + 1)
  return list.filter((t) => {
    const count = left.get(key(t)) ?? 0
    left.set(key(t), count - 1)
    return count <= 0
  })
}

// What a change did to the remarks. An edit can also break an item that it did
// not touch, so the whole specification is compared.
export function feedback(before: Graph, after: Graph, limit = 50) {
  const old = remarks(before)
  const now = remarks(after)
  const added = without(now, old)
  return {
    new: { total: added.length, items: added.slice(0, limit) },
    resolved: without(old, now).length,
    remaining: {
      blocking: now.filter((t) => t.blocks).length,
      advice: now.filter((t) => !t.blocks).length,
    },
  }
}
