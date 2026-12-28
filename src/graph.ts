import { marked } from 'marked'
import { z } from 'zod'
import { answers, describeRow, describeValues, deciding, findFault } from './conditions.ts'
import { checks, endless, structure } from './gaps.ts'
import { linkFix, bandValue, rowValues, type Fix } from './fixes.ts'

export const kinds = [
  'domain',
  'context',
  'goal',
  'term',
  'actor',
  'object',
  'process',
  'step',
  'rule',
  'constraint',
  'screen',
  'exchange',
  'decision',
  'example',
] as const
export type Kind = (typeof kinds)[number]
export const labels: Record<Kind, string> = {
  domain: 'Area',
  context: 'Context',
  goal: 'Goal',
  term: 'Term',
  actor: 'Actor',
  object: 'Data',
  process: 'Process',
  step: 'Step',
  rule: 'Rule',
  constraint: 'Constraint',
  screen: 'Screen',
  exchange: 'Exchange',
  decision: 'Decision',
  example: 'Example',
}
export const relations = {
  contains: 'Contains',
  uses: 'Uses',
  reads: 'Reads',
  visibleTo: 'Visible to',
  opens: 'Opens',
  sender: 'Sender',
  recipient: 'Recipient',
  observes: 'Observes',
  involves: 'Involves',
  applies: 'Applies',
  acts: 'Performs',
  changes: 'Changes',
  next: 'Leads to',
  tests: 'Tests',
  explains: 'Explains',
  shows: 'Shows',
  ref: 'Related to',
} as const
export type Relation = keyof typeof relations
export const id = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-zA-Z0-9_-]+$/)
export const uid = () => crypto.randomUUID()
// Tells one handover of a release to the executor from every other one, wherever it is read.
export const mark = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-zA-Z0-9-]+$/)
export const title = z.string().trim().min(1, 'Enter a name').max(160)
export const comment = z.string().trim().min(1).max(1200)
export const edge = z
  .object({
    type: z.enum(Object.keys(relations) as [Relation, ...Relation[]]),
    to: id,
    label: title.optional(),
  })
  .strict()
export const band = z
  .object({
    id,
    min: z.number().nullable(),
    lower: z.boolean(),
    max: z.number().nullable(),
    upper: z.boolean(),
    result: title,
  })
  .strict()
export const tableSchema = z
  .object({
    unit: title,
    rows: z.array(band).min(1).max(50),
    cancellation: z.object({ creditRow: id }).strict().optional(),
  })
  .strict()
const range = z
  .object({
    min: z.number().nullable(),
    lower: z.boolean(),
    max: z.number().nullable(),
    upper: z.boolean(),
  })
  .strict()
const fact = z
  .object({ id, name: title, unit: title.optional(), values: z.array(title).min(2).max(20).optional() })
  .strict()
  .refine((f) => !(f.unit && f.values), 'A choice has no unit')
// Several facts decide together. A fact missing from a row can have any value.
export const conditionsSchema = z
  .object({
    facts: z.array(fact).min(1).max(5),
    // The first matching row from the top decides. Without it exactly one row matches.
    first: z.literal(true).optional(),
    rows: z
      .array(
        z
          .object({
            id,
            when: z.record(id, z.union([z.array(title).min(1).max(20), range])),
            result: title,
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict()
const assertion = z.object({ rule: id, row: title, column: title, expected: title }).strict()
export const noteSchema = z
  .object({ title, text: z.string().max(40000), source: z.string().max(800) })
  .strict()
export const nodeSchema = z
  .object({
    id,
    kind: z.enum(kinds),
    title,
    text: z.string().max(20000),
    notes: z.array(noteSchema).max(30).optional(),
    links: z.array(edge),
    context: z.string().max(80).default(''),
    source: z.string().max(800).default(''),
    module: z
      .object({ layer: z.enum(['product', 'platform']), summary: title })
      .strict()
      .optional(),
    table: tableSchema.optional(),
    conditions: conditionsSchema.optional(),
    // Described now and built later. Delivery plans leave it out.
    later: z.literal(true).optional(),
    // The author's reason why a reported gap is right as it is.
    accepted: z
      .array(z.object({ check: z.enum(checks), reason: title }).strict())
      .max(checks.length)
      .optional(),
    choices: z
      .array(
        z
          .object({
            label: title,
            outcome: z.string().trim().min(1).max(800),
            source: id,
            path: z.array(id).min(1).max(80).optional(),
          })
          .strict(),
      )
      .min(2)
      .max(8)
      .optional(),
    assertions: z.array(assertion).min(1).max(64).optional(),
    sample: z.object({ rule: id, input: z.number(), expected: title }).strict().optional(),
    facts: z
      .object({ rule: id, values: z.record(id, z.union([title, z.number()])), expected: title })
      .strict()
      .optional(),
  })
  .strict()
// The number of items is not limited. Checks grow in step with it, and the
// byte limits in limits.ts protect the studio.
export const graphSchema = z
  .array(nodeSchema)
  .refine((a) => new Set(a.map((n) => n.id)).size === a.length, 'Duplicate ID')
export type Item = z.infer<typeof nodeSchema>
export type Band = z.infer<typeof band>
export type Conditions = z.infer<typeof conditionsSchema>
export type Fact = Conditions['facts'][number]
export type Range = z.infer<typeof range>
export type Edge = z.infer<typeof edge>
export type Issue = { id?: string; other?: string; message: string; fix?: Fix }
export type Graph = Item[]

// A process target permits a named member step. Never select the first step
// implicitly, or treat references and array order as transitions.
export function successors(index: Map<string, Item>, step: Item) {
  const ids = new Set<string>()
  for (const edge of step.links) {
    if (edge.type !== 'next') continue
    const target = index.get(edge.to)
    if (target?.kind === 'step') ids.add(target.id)
    if (target?.kind === 'process')
      for (const l of target.links)
        if (l.type === 'contains' && index.get(l.to)?.kind === 'step') ids.add(l.to)
  }
  return ids
}
export class Problem extends Error {
  status: number
  // An outside service was called before this failed, so the call may be charged.
  sent?: boolean
  // What the log says instead, if the message repeats something that was sent.
  logged?: string
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}
export function ensure(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new Problem(message, status)
}

export function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return false
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>
  return (
    Object.keys(left).length === Object.keys(right).length &&
    Object.keys(left).every((k) => Object.hasOwn(right, k) && equal(left[k], right[k]))
  )
}

export function diff(before: Graph, after: Graph) {
  const old = new Map(before.map((n) => [n.id, n])),
    current = new Map(after.map((n) => [n.id, n]))
  return [...new Set([...current.keys(), ...old.keys()])].flatMap((id) => {
    const from = old.get(id),
      to = current.get(id)
    return equal(from, to) ? [] : [{ id, from, to, kind: !from ? 'Added' : !to ? 'Removed' : 'Changed' }]
  })
}

export function merge(base: Graph, inputs: Graph[]): Graph {
  const next = new Map(base.map((n) => [n.id, n]))
  const original = new Map(next)
  for (const input of inputs) {
    for (const { id, from, to } of diff(base, input)) {
      const current = next.get(id)
      if (equal(current, to)) continue
      if (equal(from, current)) {
        if (to) next.set(id, to)
        else next.delete(id)
        continue
      }
      const name = original.get(id)?.title ?? to?.title ?? id
      ensure(
        current && to && from,
        'Conflicting addition or deletion of «' + name + '». Update the branch.',
        409,
      )
      const merged = { ...current }
      for (const k of Object.keys(nodeSchema.shape) as (keyof Item)[]) {
        if (equal(from[k], to[k])) continue
        ensure(
          equal(current[k], from[k]) || equal(current[k], to[k]),
          'Both versions changed «' + name + '» (' + k + '). Compare them.',
          409,
        )
        if (to[k] === undefined) delete merged[k]
        else Object.assign(merged, { [k]: to[k] })
      }
      next.set(id, merged)
    }
  }
  return graphSchema.parse([...next.values()])
}
// The edits from one version to the next on top of another version. Unlike merge
// it never refuses: where both changed the same, the edit stays and is reported.
// Only an item that the other version changed is not removed.
export function reapply(
  from: Graph,
  edited: Graph,
  onto: Graph,
  both: (id: string, what: 'changed' | 'removed' | 'restored', fields: string[]) => void = () => {},
): Graph {
  const next = new Map(onto.map((n) => [n.id, n]))
  for (const { id, from: old, to } of diff(from, edited)) {
    const current = next.get(id)
    if (equal(current, to)) continue
    if (!old || !to || !current) {
      const same = equal(old, current)
      if (!same) both(id, !to ? 'removed' : current ? 'changed' : 'restored', [])
      if (to) next.set(id, to)
      else if (same) next.delete(id)
      continue
    }
    const fields: string[] = []
    const item = { ...current }
    for (const k of Object.keys(nodeSchema.shape) as (keyof Item)[]) {
      if (equal(old[k], to[k]) || equal(current[k], to[k])) continue
      let value: unknown = to[k]
      if (!equal(old[k], current[k])) {
        // Links are a list of separate facts, so both sides can add and remove.
        const joined = k === 'links' ? joinLinks(old.links, to.links, current.links) : undefined
        if (joined) value = joined.links
        if (!joined || joined.conflict) fields.push(k)
      }
      if (value === undefined) delete item[k]
      else Object.assign(item, { [k]: value })
    }
    if (fields.length) both(id, 'changed', fields)
    next.set(id, item)
  }
  return graphSchema.parse([...next.values()])
}
// The type and the target identify a link, as they do for an edit and a check.
function joinLinks(old: Edge[], edited: Edge[], current: Edge[]) {
  const byKey = (links: Edge[]) => {
    const groups = new Map<string, Edge[]>()
    for (const l of links) {
      const key = l.type + ' ' + l.to
      const same = groups.get(key)
      if (same) same.push(l)
      else groups.set(key, [l])
    }
    return groups
  }
  const [before, mine, theirs] = [old, edited, current].map(byKey)
  let conflict = false
  const choose = (key: string) => {
    const [was, own, other] = [before.get(key), mine.get(key), theirs.get(key)]
    if (equal(was, own) || equal(own, other)) return other
    if (!equal(was, other)) conflict = true
    return own
  }
  // Both sides can also move links. The place of a new link follows from the
  // link before it.
  const order = (links: Map<string, Edge[]>) =>
    [...links.keys()].filter((k) => before.has(k) && mine.has(k) && theirs.has(k))
  const [first, own, other] = [before, mine, theirs].map(order)
  const moved = !equal(first, own) && !equal(own, other)
  if (moved && !equal(first, other)) conflict = true
  const keys = moved ? weave(mine, theirs) : weave(theirs, mine)
  return { links: keys.flatMap((key) => choose(key) ?? []), conflict }
}
// The keys of the first list in their order, and those that only the second has
// after the same neighbor as there.
function weave(main: Map<string, unknown>, extra: Map<string, unknown>) {
  const after = new Map<string | undefined, string[]>()
  let neighbor: string | undefined
  for (const key of extra.keys())
    if (main.has(key)) neighbor = key
    else {
      const list = after.get(neighbor)
      if (list) list.push(key)
      else after.set(neighbor, [key])
    }
  const alone = after.get(undefined) ?? []
  const rest = [...main.keys()].flatMap((key) => [key, ...(after.get(key) ?? [])])
  // Without any common link there is no place to keep, so new links come last.
  return neighbor === undefined ? [...rest, ...alone] : [...alone, ...rest]
}
// Items by a key, so that a check never searches the whole graph for each item.
export function groupItems<T = Item>(g: T[], keys: (n: T) => Iterable<string | undefined>) {
  const groups = new Map<string, T[]>()
  for (const n of g)
    for (const key of new Set(keys(n))) {
      if (key === undefined) continue
      const group = groups.get(key)
      if (group) group.push(n)
      else groups.set(key, [n])
    }
  return groups
}
export const targetsOf = (n: Item, type: Relation) =>
  n.links.flatMap((l) => (l.type === type ? [l.to] : []))
export function impact(before: Graph, after: Graph) {
  const changed = new Set(diff(before, after).map((c) => c.id))
  function trace(g: Graph) {
    const back = new Map<string, string[]>()
    for (const n of g)
      for (const l of n.links) {
        if (l.type === 'ref') continue
        const from = back.get(l.to)
        if (from) from.push(n.id)
        else back.set(l.to, [n.id])
      }
    const present = new Set(g.map((n) => n.id))
    const seen = new Set([...changed].filter((k) => present.has(k)))
    const paths = [...seen].map((k) => [k])
    const start = paths.length
    for (const p of paths)
      for (const n of back.get(p[0]) ?? []) {
        if (!seen.has(n)) {
          paths.push([n, ...p])
          seen.add(n)
        }
      }
    return paths.slice(start)
  }
  return { before: trace(before), after: trace(after) }
}
export function evaluate(rows: Band[], n: number) {
  return rows.filter(
    (r) =>
      (r.min === null || n > r.min || (n === r.min && r.lower)) &&
      (r.max === null || n < r.max || (n === r.max && r.upper)),
  )
}

export const pairRules: Partial<Record<Relation, [Kind[], Kind[]]>> = {
  reads: [['step'], ['object']],
  visibleTo: [['screen'], ['actor']],
  opens: [['screen'], ['screen']],
  sender: [['exchange'], ['actor']],
  recipient: [['exchange'], ['actor']],
  observes: [['actor'], ['example']],
  involves: [['exchange'], ['step']],
  applies: [
    ['step', 'process', 'screen', 'object'],
    ['rule', 'constraint'],
  ],
  acts: [['actor'], ['step', 'process']],
  tests: [['example'], ['rule', 'step', 'constraint']],
  changes: [['step'], ['object']],
  next: [['step'], ['step', 'process']],
  shows: [['screen'], ['object', 'step', 'rule']],
}
function checkBands(rows: Band[]) {
  if (new Set(rows.map((r) => r.id)).size !== rows.length) return 'Duplicate row ID'
  const sorted = [...rows].sort(
    (a, b) => (a.min ?? -Infinity) - (b.min ?? -Infinity) || (a.max ?? Infinity) - (b.max ?? Infinity),
  )
  if (sorted[0].min !== null || sorted.at(-1)!.max !== null)
    return 'The table must cover the outer intervals'
  for (const [i, b] of sorted.entries()) {
    if (
      b.min !== null &&
      b.max !== null &&
      (b.max < b.min || (b.min === b.max && (!b.upper || !b.lower)))
    )
      return 'Empty interval in row «' + b.result + '»'
    if (!i) continue
    const a = sorted[i - 1]
    if (a.max === null || b.min === null || a.max > b.min || (a.max === b.min && a.upper && b.lower))
      return (
        'Overlapping conditions «' +
        a.result +
        '» and «' +
        b.result +
        '» at the boundary ' +
        (b.min ?? a.max ?? 'no limit')
      )
    if (a.max < b.min || (!a.upper && !b.lower))
      return 'Missing case between «' + a.result + '» and «' + b.result + '» at the boundary ' + a.max
  }
}
// Each assertion addresses a literal cell in a Markdown decision table. Only
// plain text and code are accepted as labels. We never interpret the prose.
export function indexCells(text: string) {
  const values = new Map<string, string[]>()
  function literal(cell: { tokens: { type: string; text?: string }[] }) {
    const [t] = cell.tokens
    return cell.tokens.length === 1 && (t.type === 'text' || t.type === 'codespan')
      ? t.text?.trim()
      : undefined
  }
  for (const t of marked.lexer(text)) {
    if (t.type !== 'table') continue
    const columns = t.header.map(literal)
    for (const row of t.rows) {
      const label = literal(row[0])
      if (!label) continue
      for (let i = 1; i < columns.length; i++) {
        if (!columns[i]) continue
        const address = JSON.stringify([label, columns[i]])
        const existing = values.get(address) ?? []
        existing.push(literal(row[i]) ?? '')
        values.set(address, existing)
      }
    }
  }
  return values
}
// Everything that must be right before a release. Archives approved under earlier
// checks are read with `consistent`, so a new check never closes an old release.
export function validate(g: Graph): Issue[] {
  return [...consistent(g, false), ...structure(g), ...unplanned(g)]
}
const needs: Relation[] = ['applies', 'reads', 'changes', 'tests', 'shows']
// What is built now has to work without anything that is only planned.
function unplanned(g: Graph): Issue[] {
  const planned = new Map(g.flatMap((n) => (n.later ? [[n.id, n] as const] : [])))
  if (!planned.size) return []
  const issues: Issue[] = []
  for (const n of g) {
    const to = n.later ? [] : n.links.filter((l) => needs.includes(l.type) && planned.has(l.to))
    for (const id of new Set(to.map((l) => l.to)))
      issues.push({
        id: n.id,
        other: id,
        message: 'This needs a planned item «' + planned.get(id)!.title + '»',
        fix: { do: 'edit', field: 'links' },
      })
  }
  const named = new Set([...issues, ...consistent(g, false), ...endless(g)].map((i) => i.id))
  const now = g.flatMap((n) =>
    n.later ? [] : [{ ...n, links: n.links.filter((l) => !planned.has(l.to)) }],
  )
  for (const i of [...consistent(now, false), ...endless(now)])
    if (i.id && !named.has(i.id))
      issues.push({ ...i, message: 'Without the planned items · ' + i.message })
  return issues
}
// `archived` means that a release was approved with this. Only `validate` checks more exactly.
export function consistent(g: Graph, archived = true): Issue[] {
  const issues: Issue[] = []
  const index = new Map(g.map((n) => [n.id, n]))
  // Only containment is a hierarchy. Cycles in a business process are allowed.
  const active = new Set<string>(),
    done = new Set<string>()
  // An explicit stack, because a deep hierarchy would exhaust the call stack.
  function visit(root: Item) {
    if (done.has(root.id)) return
    const open = (n: Item) => {
      active.add(n.id)
      return { n, links: n.links.values() }
    }
    const stack = [open(root)]
    while (stack.length) {
      const { n, links } = stack[stack.length - 1]
      const link = links.next().value
      if (!link) {
        active.delete(n.id)
        done.add(n.id)
        stack.pop()
        continue
      }
      const next = link.type === 'contains' ? index.get(link.to) : undefined
      if (!next || done.has(next.id)) continue
      if (active.has(next.id))
        issues.push({
          id: n.id,
          other: next.id,
          message: 'Containment cycle through «' + next.title + '»',
        })
      else stack.push(open(next))
    }
  }
  for (const n of g) visit(n)
  const matrices = new Map<string, ReturnType<typeof indexCells>>()
  const terms = new Map<string, string>()
  const tested = new Set(
    g
      .filter((n) => n.kind === 'example')
      .flatMap((n) => n.links.filter((l) => l.type === 'tests').map((l) => l.to)),
  )
  if (!g.some((n) => n.kind === 'goal'))
    issues.push({ message: 'Describe the product goal', fix: { do: 'create', kind: 'goal' } })
  if (!g.some((n) => n.kind === 'process'))
    issues.push({ message: 'Add a process with steps', fix: { do: 'create', kind: 'process' } })
  if (!g.some((n) => n.kind === 'actor'))
    issues.push({ message: 'Name at least one actor', fix: { do: 'create', kind: 'actor' } })
  if (!g.some((n) => n.kind === 'example'))
    issues.push({
      message: 'Add an example with an expected result',
      fix: { do: 'create', kind: 'example' },
    })
  const actors = new Set(
    g
      .filter((n) => n.kind === 'actor')
      .flatMap((n) => n.links.filter((l) => l.type === 'acts').map((l) => l.to)),
  )
  const contained = new Set(
    g
      .filter((n) => n.kind === 'process')
      .flatMap((n) => n.links.filter((l) => l.type === 'contains').map((l) => l.to)),
  )
  const inDomain = new Set(g.filter((n) => n.kind === 'domain').flatMap((n) => targetsOf(n, 'contains')))
  const samples = groupItems(g, (n) => [n.sample?.rule])
  const factual = groupItems(g, (n) => [n.facts?.rule])
  for (const n of g) {
    const issue = (message: string, other?: string, fix?: Fix) =>
      issues.push({ id: n.id, message, ...(other ? { other } : {}), ...(fix ? { fix } : {}) })
    if (
      n.module &&
      (n.kind !== 'context' ||
        !n.links.some((l) => l.type === 'contains' && index.get(l.to)?.kind === 'domain') ||
        inDomain.has(n.id))
    )
      issue('A module must be a project context containing at least one area')
    if (n.choices) {
      if (n.kind !== 'example') issue('Only examples can have scenario actions')
      if (new Set(n.choices.map((c) => c.label)).size !== n.choices.length)
        issue('Duplicate scenario action')
      for (const c of n.choices) {
        if (!index.has(c.source) || !n.links.some((l) => l.type === 'tests' && l.to === c.source))
          issue('Link the action to the rule or step being tested', c.source)
        let prev: Item | undefined
        for (const id of c.path ?? []) {
          const step = index.get(id)
          if (step?.kind !== 'step' || !n.links.some((l) => l.type === 'uses' && l.to === id)) {
            issue('A scenario path needs a Uses link to each step', id)
            break
          }
          if (prev && !successors(index, prev).has(id)) {
            issue('Missing process transition · ' + prev.id + ' → ' + id, id)
            break
          }
          prev = step
        }
      }
    }
    if (!n.text.trim()) issue('Description required', undefined, { do: 'edit', field: 'text' })
    if (n.kind === 'term') {
      const name = JSON.stringify(
        [n.context, n.title].map((s) => s.trim().toLowerCase().split(/\s+/u).join(' ')),
      )
      if (terms.has(name))
        issue('This term already exists in this context', terms.get(name), { do: 'edit', field: 'title' })
      terms.set(name, n.id)
    }
    if (
      n.kind === 'goal' &&
      !n.links.some((l) => ['process', 'constraint'].includes(index.get(l.to)?.kind ?? ''))
    )
      issue('Link the goal to a process or constraint', undefined, linkFix.uses)
    if (
      n.kind === 'process' &&
      !n.links.some((l) => l.type === 'contains' && index.get(l.to)?.kind === 'step')
    )
      issue('Add a step to this process', undefined, linkFix.step)
    if (n.kind === 'step') {
      if (!contained.has(n.id)) issue('A process must contain this step', undefined, linkFix.process)
      if (!actors.has(n.id)) issue('Say who performs this step', undefined, linkFix.actor)
    }
    // Every row of a table asks for its own exact example below.
    if (['rule', 'constraint'].includes(n.kind) && !tested.has(n.id) && !n.table && !n.conditions)
      issue('Add an example that tests this', undefined, linkFix.example)
    if (n.kind === 'example' && !n.links.some((l) => l.type === 'tests'))
      issue('Select a step, rule or constraint to test', undefined, linkFix.tested)
    const seen = new Set<string>()
    for (const l of n.links) {
      const t = index.get(l.to),
        pair = l.type + ':' + l.to
      if (!t) issue('Link to missing item ' + l.to, undefined, { do: 'edit', field: 'links' })
      else if (l.to === n.id || seen.has(pair))
        issue('Self-reference or duplicate link', undefined, { do: 'edit', field: 'links' })
      else {
        const allowed = pairRules[l.type]
        if (allowed && (!allowed[0].includes(n.kind) || !allowed[1].includes(t.kind)))
          issue('Link not allowed here «' + relations[l.type] + '» → «' + t.title + '»', t.id, {
            do: 'edit',
            field: 'links',
          })
      }
      seen.add(pair)
    }
    if (n.table) {
      if (n.kind !== 'rule' && n.kind !== 'constraint') issue('Only rules support decision tables')
      if (new Set(n.table.rows.map((row) => row.id)).size !== n.table.rows.length)
        issue('Duplicate interval identifier')
      if (
        n.table.cancellation &&
        (!['min', 'мин'].includes(n.table.unit) ||
          !n.table.rows.some((r) => r.id === n.table!.cancellation!.creditRow))
      )
        issue('Select the credit interval and the unit min or мин')
      const problem = checkBands(n.table.rows)
      if (problem) issue(problem, undefined, { do: 'edit', field: 'table' })
      for (const row of n.table.rows) {
        if (!samples.get(n.id)?.some((e) => evaluate([row], e.sample!.input).length === 1))
          issue('Missing numeric example for «' + row.result + '»', undefined, {
            do: 'value',
            rule: n.id,
            value: bandValue(row),
          })
      }
    }
    if (n.conditions) {
      const { facts, rows } = n.conditions
      if (n.kind !== 'rule' && n.kind !== 'constraint') issue('Only rules support decision tables')
      if (n.table) issue('Keep either the ranges or the table of several facts')
      if (
        new Set(facts.map((f) => f.id)).size !== facts.length ||
        new Set(facts.map((f) => f.name)).size !== facts.length
      )
        issue('Two facts in the table have the same name')
      if (new Set(rows.map((r) => r.id)).size !== rows.length) issue('Duplicate row ID')
      const foreign = rows.find((r) =>
        Object.entries(r.when).some(([key, cell]) => {
          const f = facts.find((x) => x.id === key)
          return (
            !f ||
            (f.values
              ? !Array.isArray(cell) || cell.some((v) => !f.values!.includes(v))
              : Array.isArray(cell))
          )
        }),
      )
      if (foreign) issue('The table row uses an unknown fact or value «' + foreign.result + '»')
      else {
        const fault = findFault(n.conditions, archived)
        if (fault?.kind === 'large')
          issue('The table has too many combinations to check. Split the rule.')
        if (fault?.kind === 'missing')
          issue(
            'The table has no answer for · ' + describeValues(n.conditions, fault.values),
            undefined,
            {
              do: 'edit',
              field: 'table',
            },
          )
        if (fault?.kind === 'never')
          issue('This row never decides, earlier rows answer first «' + fault.row + '»', undefined, {
            do: 'edit',
            field: 'table',
          })
        if (fault?.kind === 'overlap')
          issue(
            'Two rows answer «' +
              fault.rows.join('» and «') +
              '» for · ' +
              describeValues(n.conditions, fault.values),
            undefined,
            { do: 'edit', field: 'table' },
          )
        // The rows that the examples stand on, so each example is answered once.
        const covered = new Set(
          factual.get(n.id)?.flatMap((e) => answers(n.conditions!, e.facts!.values)),
        )
        for (const row of rows) {
          // No example can stand on a row that never decides.
          if (fault?.kind === 'never' && !deciding(n.conditions, row)) continue
          if (!covered.has(row))
            issue(
              'Missing example for the table row «' +
                row.result +
                '» · ' +
                describeRow(n.conditions, row),
              undefined,
              { do: 'value', rule: n.id, values: rowValues(n.conditions, row) },
            )
        }
      }
    }
    if (n.facts) {
      const rule = index.get(n.facts.rule)
      const values = n.facts.values
      if (
        n.kind !== 'example' ||
        !rule?.conditions ||
        !n.links.some((l) => l.type === 'tests' && l.to === rule.id)
      )
        issue('Link the example to a rule table with Tests')
      else if (
        Object.keys(values).length !== rule.conditions.facts.length ||
        rule.conditions.facts.some((f) =>
          f.values ? !f.values.includes(String(values[f.id])) : typeof values[f.id] !== 'number',
        )
      )
        issue('Give the example a value for every fact of the table', rule.id)
      else {
        const found = answers(rule.conditions, values)
        if (found.length !== 1 || found[0].result !== n.facts.expected)
          issue(
            'For ' +
              describeValues(rule.conditions, values) +
              ' the example expects «' +
              n.facts.expected +
              '», the rule answers ' +
              (found.map((r) => r.result).join(' / ') || 'no answer'),
            rule.id,
          )
      }
    }
    for (const check of n.assertions ?? []) {
      const rule = index.get(check.rule)
      if (
        n.kind !== 'example' ||
        !rule ||
        !['rule', 'constraint'].includes(rule.kind) ||
        !n.links.some((l) => l.type === 'tests' && l.to === rule.id)
      ) {
        issue('Link the example to a rule or constraint with Tests', check.rule)
        continue
      }
      if (!matrices.has(rule.id)) matrices.set(rule.id, indexCells(rule.text))
      const matches = matrices.get(rule.id)!.get(JSON.stringify([check.row, check.column])) ?? []
      if (matches.length !== 1 || matches[0] !== check.expected) {
        const actual =
          matches.length > 1
            ? 'several matches'
            : matches[0]
              ? '«' + matches[0].slice(0, 160) + '»'
              : 'no single value'
        issue(
          rule.id +
            ' → ' +
            n.id +
            ' · ' +
            check.row +
            ' · ' +
            check.column +
            ' · expected «' +
            check.expected +
            '», the table says ' +
            actual,
          rule.id,
        )
      }
    }
    if (n.sample) {
      const r = index.get(n.sample.rule),
        s = n.sample
      if (
        n.kind !== 'example' ||
        !r?.table ||
        !n.links.some((l) => l.type === 'tests' && l.to === s.rule)
      )
        issue('Link the numeric example to a rule table with Tests')
      else {
        const matches = evaluate(r.table.rows, s.input)
        if (matches.length !== 1 || matches[0].result !== s.expected)
          issue(
            'At ' +
              s.input +
              ' ' +
              r.table.unit +
              ' the example expects «' +
              s.expected +
              '», the rule answers ' +
              (matches.map((m) => m.result).join(' / ') || 'no answer'),
            r.id,
          )
      }
    }
  }
  return issues
}
