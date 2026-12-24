import { missing, type Todo } from './fixes.ts'
import { openGaps } from './gaps.ts'
import { validate, type Graph } from './graph.ts'

const remarks = (g: Graph) => missing(g, validate(g), openGaps(g))
const key = (t: Todo) => JSON.stringify([t.id, t.other, t.message])

// What a change did to the remarks. An edit can also break an item that it did
// not touch, so the whole specification is compared.
export function feedback(before: Graph, after: Graph, limit = 50) {
  const old = new Set(remarks(before).map(key))
  const now = remarks(after)
  const current = new Set(now.map(key))
  const added = now.filter((t) => !old.has(key(t)))
  return {
    new: { total: added.length, items: added.slice(0, limit) },
    resolved: [...old].filter((k) => !current.has(k)).length,
    remaining: {
      blocking: now.filter((t) => t.blocks).length,
      advice: now.filter((t) => !t.blocks).length,
    },
  }
}
