// What an executor shows of its work: a scheme, and the runs that go through it. BAAG has no
// scheme, role or step of its own. It checks that the parts fit together, and draws them.
import { z } from 'zod'
import { ensure, id, title } from './graph.ts'
import type { Development } from './development.ts'

export const nodeKinds = ['agent', 'program', 'person', 'condition', 'end'] as const
const max = { groups: 100, nodes: 500, links: 1000, bytes: 512 * 1024, runs: 1000, open: 100 }
const name = title.max(120)
// The words of the executor itself. They are kept exactly as sent, and only blank ones are refused.
export const ownWords = (max: number) => z.string().max(max).regex(/\S/, 'Write at least one word')
const group = z.object({ id, title: name }).strict()
const node = z
  .object({
    id,
    group: id,
    kind: z.enum(nodeKinds),
    title: name,
    // Who does it, such as the name of a role or of a program.
    who: name.optional(),
    text: z.string().trim().min(1).max(2000).optional(),
    // A group that says how this step goes in detail.
    uses: id.optional(),
    // It is described and does not happen yet.
    later: z.boolean().optional(),
  })
  .strict()
const link = z
  .object({ id, from: id, to: id, word: name.optional(), back: z.boolean().optional() })
  .strict()
export const schemeReport = {
  groups: z.array(group).min(1).max(max.groups),
  nodes: z.array(node).min(1).max(max.nodes),
  links: z.array(link).max(max.links),
}
const run = z
  .object({
    run: id,
    state: z.enum(['open', 'waiting', 'done', 'failed']),
    node: id.optional(),
    who: name.optional(),
    task: z.number().int().min(1).max(500).optional(),
    program: name.optional(),
    tokens: z.number().int().min(0).max(1e12).optional(),
    result: ownWords(600).optional(),
    // The links by which the work went on after it, in their order.
    went: z.array(id).max(100).optional(),
  })
  .strict()
export const runsReport = { runs: z.array(run).min(1).max(50) }

export type SchemeNode = z.infer<typeof node>
export type SchemeLink = z.infer<typeof link>
export type Scheme = {
  groups: z.infer<typeof group>[]
  nodes: SchemeNode[]
  links: SchemeLink[]
  time: number
  author: string
}
export type Run = Omit<z.infer<typeof run>, 'state'> & {
  // Broken is one that BAAG has ended, because the release is not in the work any more.
  state: 'open' | 'waiting' | 'done' | 'failed' | 'broken'
  edition: number
  began: number
  ended?: number
  // The last word about it.
  time: number
  author: string
}
export const isOpen = (r: Run) => r.state === 'open' || r.state === 'waiting'

const twice = (list: { id: string }[]) => {
  const seen = new Set<string>()
  return list.find(({ id }) => seen.size === seen.add(id).size)?.id
}
export function keepScheme(
  d: Development,
  { groups, nodes, links }: Pick<Scheme, 'groups' | 'nodes' | 'links'>,
  author: string,
  time: number,
) {
  for (const [what, list] of [
    ['group', groups],
    ['node', nodes],
    ['link', links],
  ] as const) {
    const same = twice(list)
    ensure(!same, `The ${what} ${same} is there twice`)
  }
  const known = { group: new Set(groups.map((g) => g.id)), node: new Set(nodes.map((n) => n.id)) }
  const has = (what: keyof typeof known, id: string, from: string) =>
    ensure(known[what].has(id), `${from} names the ${what} ${id}, which is not there`)
  for (const n of nodes) {
    has('group', n.group, 'The node ' + n.id)
    if (n.uses) has('group', n.uses, 'The node ' + n.id)
  }
  for (const l of links) for (const end of [l.from, l.to]) has('node', end, 'The link ' + l.id)
  const parts = { groups, nodes, links }
  ensure(Buffer.byteLength(JSON.stringify(parts)) <= max.bytes, 'A scheme takes up to 512 KiB', 413)
  // What the new one does not have cannot be shown on it. A link between other nodes is another
  // one, also under the same name.
  const before = new Map(d.scheme?.links.map((l) => [l.id, l]))
  const left = links.flatMap(({ id, from, to }) => {
    const known = before.get(id)
    const same = known?.from === from && known.to === to
    return same && d.taken && Object.hasOwn(d.taken, id) ? [[id, d.taken[id]] as const] : []
  })
  d.scheme = { ...parts, time, author }
  if (left.length) d.taken = Object.fromEntries(left)
  else delete d.taken
}
// Gives back the runs of this report as they are now, also those that are not kept any more.
export function keepRuns(
  d: Development,
  runs: z.infer<typeof run>[],
  by: { edition: number; author: string; time: number },
) {
  const all = new Map((d.runs ?? []).map((r) => [r.run, r]))
  const nodes = new Set(d.scheme?.nodes.map((n) => n.id))
  const links = new Set(d.scheme?.links.map((l) => l.id))
  const taken = new Map(Object.entries(d.taken ?? {}))
  for (const { state, went, ...sent } of runs) {
    const before = all.get(sent.run)
    ensure(!before || isOpen(before), 'The run ' + sent.run + ' has ended', 409)
    ensure(!sent.node || nodes.has(sent.node), 'The scheme has no node ' + sent.node, 404)
    const lost = went?.find((l) => !links.has(l))
    ensure(!lost, 'The scheme has no link ' + lost, 404)
    ensure(
      !sent.task || d.tasks.some((t) => t.number === sent.task),
      'There is no task ' + sent.task,
      404,
    )
    const ends = state === 'done' || state === 'failed'
    ensure(ends || !went, 'Only a run that ends names the links: ' + sent.run)
    for (const l of went ?? []) taken.set(l, (taken.get(l) ?? 0) + 1)
    const { result: _, ...known }: Partial<Run> = before ?? {}
    all.set(sent.run, {
      ...known,
      ...sent,
      state,
      ...(went?.length ? { went } : {}),
      began: before?.began ?? by.time,
      ...(ends ? { ended: by.time } : {}),
      ...by,
    })
  }
  const list = [...all.values()]
  ensure(list.filter(isOpen).length <= max.open, 'Up to 100 runs can be open at once', 409)
  // One that is still open is never left out.
  let over = Math.max(0, list.length - max.runs)
  if (over) d.older = { ...d.older, runs: (d.older?.runs ?? 0) + over }
  d.runs = over ? list.filter((r) => isOpen(r) || over-- <= 0) : list
  if (taken.size) d.taken = Object.fromEntries(taken)
  return [...new Set(runs.map((r) => r.run))].map((r) => all.get(r)!)
}
// What an open run says is only for the meantime.
const without = ({ result: _, ...run }: Run) => run
// Nobody goes on with them, so nobody will say how they ended.
export function breakOff(d: Development, time: number) {
  if (!d.runs?.some(isOpen)) return
  d.runs = d.runs.map((r) => (isOpen(r) ? { ...without(r), state: 'broken', ended: time, time } : r))
}
