import { missing, type Todo } from './fixes.ts'
import { openGaps } from './gaps.ts'
import { validate } from './graph.ts'
import { waiting, type Revision } from './workflow.ts'

type State = Pick<Revision, 'graph' | 'questions'>
// An open question blocks a release like a defect, and an edit can reopen one. A
// question about a planned or removed item only waits.
const remarks = ({ graph, questions }: State, waits = waiting(graph)) => [
  ...questions
    .filter((q) => !q.answer && !waits(q))
    .map((q): Todo => ({ id: q.item, message: 'Question for owner · ' + q.body, blocks: true })),
  ...missing(graph, validate(graph), openGaps(graph)),
]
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
export function feedback(before: State, after: State, limit = 50) {
  const old = remarks(before)
  const now = remarks(after)
  const added = without(now, old)
  // A large change can add thousands. The first ones come with their fix, the
  // others by message with the items they are about, so none is lost.
  const more = new Map<string, { message: string; blocks: boolean; items: string[] }>()
  for (const { id, message, blocks } of added.slice(limit)) {
    const group = more.get(blocks + message) ?? { message, blocks, items: [] }
    if (id) group.items.push(id)
    more.set(blocks + message, group)
  }
  return {
    new: {
      total: added.length,
      items: added.slice(0, limit),
      ...(more.size ? { more: [...more.values()] } : {}),
    },
    resolved: without(old, now).length,
    remaining: {
      blocking: now.filter((t) => t.blocks).length,
      advice: now.filter((t) => !t.blocks).length,
    },
  }
}
