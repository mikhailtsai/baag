import { answers, cellOf, deciding } from './conditions.ts'
import type { Gap } from './gaps.ts'
import {
  equal,
  groupItems,
  type Conditions,
  type Graph,
  type Issue,
  type Item,
  type Kind,
  type Range,
  type Relation,
} from './graph.ts'

// What an author does next. The interface opens exactly this and fills in what
// is already known. Agents receive the same instruction through MCP.
export type Fix =
  | { do: 'edit'; field: 'title' | 'text' | 'table' | 'links' | 'choices' }
  | { do: 'create'; kind: Kind }
  // reverse means that the other item stores the link to this one.
  | { do: 'link'; type: Relation; reverse?: true; kinds: Kind[]; within?: string }
  | { do: 'value'; rule: string; value?: number; values?: Record<string, string | number> }
export type Todo = {
  id?: string
  other?: string
  message: string
  fix?: Fix
  blocks: boolean
  check?: Gap['check']
  accepted?: string
}

export const linkFix = {
  actor: { do: 'link', type: 'acts', reverse: true, kinds: ['actor'] },
  process: { do: 'link', type: 'contains', reverse: true, kinds: ['process'] },
  step: { do: 'link', type: 'contains', kinds: ['step'] },
  example: { do: 'link', type: 'tests', reverse: true, kinds: ['example'] },
  tested: { do: 'link', type: 'tests', kinds: ['rule', 'constraint', 'step'] },
  uses: { do: 'link', type: 'uses', kinds: ['process', 'constraint'] },
} satisfies Record<string, Fix>

const inside = (r: Range) => {
  if (r.min !== null) return r.lower ? r.min : r.max === null ? r.min + 1 : (r.min + r.max) / 2
  return r.max === null ? 0 : r.upper ? r.max : r.max - 1
}
// A value that only this row answers, so a new example starts from a real case.
export function rowValues(table: Conditions, row: Conditions['rows'][number]) {
  if (table.first) {
    const values = deciding(table, row)
    if (values) return values
  }
  return Object.fromEntries(
    table.facts.map((f) => {
      const cell = cellOf(row, f.id)
      if (Array.isArray(cell)) return [f.id, cell[0]]
      return [f.id, cell ? inside(cell) : (f.values?.[0] ?? 0)]
    }),
  )
}
export const bandValue = inside

const messages: Record<Gap['check'], string> = {
  unreachable: 'No step leads to this step',
  unused: 'No step, screen or exchange applies this rule',
  hidden: 'Nobody can open this screen',
  unwritten: 'This data is read, but no step creates it',
  idle: 'This actor does nothing',
  duplicate: 'Another item has the same name',
  boundary: 'No example stands exactly on a boundary',
  number: 'The text names a number that the table does not have',
  loose: 'This example describes a table rule only in words',
  exception: 'This process has no refusal or other outcome',
  screen: 'People have nothing to look at. Add a screen',
}
type Context = Record<'items' | 'samples' | 'factual', Map<string, Item[]>>
const contextOf = (g: Graph): Context => ({
  items: groupItems(g, (n) => [n.id]),
  samples: groupItems(g, (n) => [n.sample?.rule]),
  factual: groupItems(g, (n) => [n.facts?.rule]),
})
function repair(gap: Gap, context: Context): Fix {
  switch (gap.check) {
    case 'unreachable':
      return { do: 'link', type: 'next', reverse: true, kinds: ['step'], within: gap.other }
    case 'unused':
      return { do: 'link', type: 'applies', reverse: true, kinds: ['step', 'screen', 'exchange'] }
    case 'hidden':
      return { do: 'link', type: 'visibleTo', kinds: ['actor'] }
    case 'unwritten':
      return { do: 'link', type: 'changes', reverse: true, kinds: ['step'] }
    case 'idle':
      return { do: 'link', type: 'acts', kinds: ['step'] }
    case 'duplicate':
      return { do: 'edit', field: 'title' }
    case 'number':
      return { do: 'edit', field: 'text' }
    case 'boundary':
      return { do: 'value', rule: gap.id!, ...missedValue(context.items.get(gap.id!)![0], context) }
    case 'loose':
      return { do: 'value', rule: gap.other! }
    case 'exception':
      return { do: 'create', kind: 'example' }
    case 'screen':
      return { do: 'create', kind: 'screen' }
  }
}
function missedValue(rule: Item, { samples, factual }: Context) {
  if (rule.table) {
    const tried = new Set(samples.get(rule.id)?.map((e) => e.sample!.input))
    const value = rule.table.rows
      .flatMap((r) => [r.min, r.max])
      .find((v): v is number => v !== null && !tried.has(v))
    return value === undefined ? {} : { value }
  }
  const table = rule.conditions
  if (!table) return {}
  for (const row of table.rows)
    for (const f of table.facts) {
      const cell = cellOf(row, f.id)
      if (!cell || Array.isArray(cell)) continue
      for (const edge of [cell.min, cell.max])
        if (edge !== null && !factual.get(rule.id)?.some((e) => e.facts!.values[f.id] === edge)) {
          const values = { ...rowValues(table, row), [f.id]: edge }
          return answers(table, values).length === 1 ? { values } : {}
        }
    }
  return {}
}
export const todo = (gap: Gap, g: Graph): Todo => todos([gap], g)[0]
export function todos(found: Gap[], g: Graph): Todo[] {
  const context = contextOf(g)
  return found.map((gap) => describe(gap, context))
}
function describe(gap: Gap, context: Context): Todo {
  const { id, other, detail, accepted, check } = gap
  return {
    check,
    ...(id ? { id } : {}),
    ...(other ? { other } : {}),
    message: messages[check] + (detail ? ' · ' + detail : ''),
    blocks: false,
    fix: repair(gap, context),
    ...(accepted ? { accepted } : {}),
  }
}

export type Incoming = { from: string; type: Relation; label?: string }
export const incoming = (g: Graph, id: string): Incoming[] =>
  g.flatMap((n) =>
    n.links
      .filter((l) => l.to === id && n.id !== id)
      .map((l) => ({ from: n.id, type: l.type, ...(l.label ? { label: l.label } : {}) })),
  )
// Somebody else saved while the author was editing. What only one of them has changed stays
// changed. Where both changed the same field, the version of the author is shown and counts.
export function rebased(base: Item | undefined, ours: Item, theirs: Item | undefined): Item {
  if (!base || !theirs) return ours
  const keep = Object.entries(theirs).filter(([k]) => equal(ours[k as keyof Item], base[k as keyof Item]))
  const mine = Object.entries(ours).filter(([k]) => !equal(ours[k as keyof Item], base[k as keyof Item]))
  return {
    ...(Object.fromEntries([...keep, ...mine]) as Item),
    links: rebasedList(base.links, ours.links, theirs.links),
  }
}
export function rebasedList<T>(base: T[], ours: T[], theirs: T[]): T[] {
  const has = (list: T[], one: T) => list.some((x) => equal(x, one))
  const stayed = base.filter((x) => has(ours, x))
  const moved = !equal(
    stayed,
    ours.filter((x) => has(base, x)),
  )
  if (moved)
    return [
      ...ours.filter((x) => has(theirs, x) || !has(base, x)),
      ...theirs.filter((x) => !has(base, x) && !has(ours, x)),
    ]
  // The author has not changed the order, so theirs stays. What the author has added keeps its
  // place behind the same neighbour.
  const all = theirs.filter((x) => has(ours, x) || !has(base, x))
  for (const [i, x] of ours.entries()) {
    if (has(base, x) || has(all, x)) continue
    const before = i ? all.findIndex((y) => equal(y, ours[i - 1])) : -1
    all.splice(i && before < 0 ? all.length : before + 1, 0, x)
  }
  return all
}
// Other items whose links to this one changed. Everything else stays untouched.
export function withIncoming(g: Graph, id: string, next: Incoming[]): Graph {
  const plain = (links: Item['links']) => JSON.stringify(links.map((l) => [l.type, l.to, l.label ?? '']))
  return g.flatMap((n) => {
    if (n.id === id) return []
    const wanted = next.filter((l) => l.from === n.id)
    const same = (l: Item['links'][number]) =>
      wanted.find((w) => w.type === l.type && (w.label ?? '') === (l.label ?? ''))
    const links = n.links.filter((l) => l.to !== id || same(l))
    for (const { type, label } of wanted)
      if (!links.some((l) => l.to === id && l.type === type && (l.label ?? '') === (label ?? '')))
        links.push({ type, to: id, ...(label ? { label } : {}) })
    return plain(links) === plain(n.links) ? [] : [{ ...n, links }]
  })
}
// The author picks the other item. The link lands on the side that stores it.
export function connected(
  item: Item,
  other: Item,
  fix: Extract<Fix, { do: 'link' }>,
  label = '',
): [item: Item, other: Item] {
  const link = (to: string) => ({ type: fix.type, to, ...(label ? { label } : {}) })
  return fix.reverse
    ? [item, { ...other, links: [...other.links, link(item.id)] }]
    : [{ ...item, links: [...item.links, link(other.id)] }, other]
}
export const results = (rule: Item) => [
  ...new Set((rule.conditions ?? rule.table)?.rows.map((r) => r.result) ?? []),
]
// An exact value for a rule table, on a new example or on one described in words.
export function exact(
  example: Item,
  rule: Item,
  value: number | Record<string, string | number>,
  expected: string,
): Item {
  const links = example.links.some((l) => l.type === 'tests' && l.to === rule.id)
    ? example.links
    : [...example.links, { type: 'tests' as const, to: rule.id }]
  return typeof value === 'number'
    ? { ...example, links, facts: undefined, sample: { rule: rule.id, input: value, expected } }
    : { ...example, links, sample: undefined, facts: { rule: rule.id, values: value, expected } }
}
export function explained(item: Item, check: Gap['check'], reason: string): Item {
  const rest = (item.accepted ?? []).filter((a) => a.check !== check)
  const accepted = reason.trim() ? [...rest, { check, reason: reason.trim() }] : rest
  return { ...item, accepted: accepted.length ? accepted : undefined }
}
// Every open question about a draft. Those that block a release come first.
export function missing(g: Graph, blocking: Issue[], open: Gap[]): Todo[] {
  return [...blocking.map((i) => ({ ...i, blocks: true })), ...todos(open, g)]
}
