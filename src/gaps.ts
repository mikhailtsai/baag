import { marked } from 'marked'
import { boundaries } from './conditions.ts'
import { linkFix } from './fixes.ts'
import { groupItems, targetsOf, type Graph, type Issue, type Item } from './graph.ts'

// Exact rules only. A gap points at something an author can see and fix. It
// never claims that a wording is wrong, and an empty list is not a proof.
export const checks = [
  'unreachable',
  'unused',
  'hidden',
  'unwritten',
  'idle',
  'duplicate',
  'boundary',
  'number',
  'loose',
  'exception',
  'screen',
] as const
export type Check = (typeof checks)[number]
export type Gap = { check: Check; id?: string; other?: string; detail?: string; accepted?: string }

const unfinished =
  /(^|[^\p{L}])(TODO|TBD|FIXME|XXX|to be (decided|defined|confirmed)|(ask|check with|clarify with) the (customer|client)|уточнить у (заказчика|клиента|владельца)|будет уточнено|нужно уточнить|надо уточнить)(?=$|[^\p{L}])|\?\?\?/iu

type Context = {
  index: Map<string, Item>
  incoming: Map<string, { type: string; from: Item }[]>
}
function connect(g: Graph): Context {
  const index = new Map(g.map((n) => [n.id, n]))
  const incoming: Context['incoming'] = new Map()
  for (const from of g)
    for (const l of from.links) {
      const list = incoming.get(l.to) ?? []
      list.push({ type: l.type, from })
      incoming.set(l.to, list)
    }
  return { index, incoming }
}
const stepsOf = (process: Item, { index }: Context) =>
  process.links.flatMap((l) => {
    const step = l.type === 'contains' ? index.get(l.to) : undefined
    return step?.kind === 'step' ? [step] : []
  })
const targets = (step: Item) => step.links.filter((l) => l.type === 'next').map((l) => l.to)

// The items that a text links to, read like the page that shows it.
export function mentioned(text: string) {
  const found: string[] = []
  if (text.includes('#item='))
    marked.walkTokens(marked.lexer(text), (t) => {
      if (t.type === 'link' && t.href.startsWith('#item=')) found.push(t.href.slice(6))
    })
  return found
}
// Every edit checks every text, so only one that may name a missing item is read.
const suspicious = (text: string, index: Map<string, Item>) =>
  [...text.matchAll(/#item=([^\s)>]*)/g)].some(([, id]) => !index.has(id))

const serving = new Set<string | undefined>(['process', 'constraint'])
// Defects that make the description unusable. They always block a release.
export function structure(g: Graph): Issue[] {
  const context = connect(g)
  const issues: Issue[] = []
  const text = { do: 'edit', field: 'text' } as const
  const links = { do: 'edit', field: 'links' } as const
  for (const n of g) {
    for (const [i, body] of [n.text, ...(n.notes ?? []).map((note) => note.text)].entries())
      for (const to of suspicious(body, context.index) ? mentioned(body) : [])
        if (!context.index.has(to))
          issues.push({
            id: n.id,
            message: 'Link in the text to missing item ' + to,
            ...(i ? {} : { fix: text }),
          })
    const texts = [n.title, n.text, ...(n.choices ?? []).flatMap((c) => [c.label, c.outcome])]
    const mark = texts.map((t) => t.match(unfinished)?.[0].trim()).find(Boolean)
    if (mark)
      issues.push({
        id: n.id,
        message: 'Unfinished text «' + mark.replace(/^[^\p{L}?]+/u, '') + '»',
        fix: text,
      })
  }
  for (const goal of g) {
    // Related only explains and never replaces a required link. Releases from
    // before this check may have such a goal, so it is not a part of consistent.
    const serves =
      goal.kind === 'goal' ? goal.links.filter((l) => serving.has(context.index.get(l.to)?.kind)) : []
    if (serves.length && serves.every((l) => l.type === 'ref'))
      issues.push({ id: goal.id, message: 'Link the goal to a process or constraint', fix: linkFix.uses })
  }
  for (const step of g) {
    const to = step.kind === 'step' && !step.later ? targets(step) : []
    if (to.length && to.every((id) => context.index.get(id)?.later))
      issues.push({
        id: step.id,
        other: to[0],
        message: 'This step leads only to a planned step «' + context.index.get(to[0])!.title + '»',
        fix: links,
      })
  }
  return [...issues, ...endless(g)]
}
// Processes that somebody can never leave.
export function endless(g: Graph): Issue[] {
  const context = connect(g)
  const issues: Issue[] = []
  for (const process of g) {
    if (process.kind !== 'process') continue
    const steps = stepsOf(process, context)
    const own = new Set(steps.map((s) => s.id))
    // A step ends here if it leads nowhere or into another process.
    const ends = new Set(
      steps.filter((s) => !targets(s).length || targets(s).some((t) => !own.has(t))).map((s) => s.id),
    )
    // Walk back from the ends. A Set also yields what is added during the walk.
    const before = groupItems(steps, targets)
    for (const id of ends) for (const s of before.get(id) ?? []) ends.add(s.id)
    const stuck = steps.find((s) => !ends.has(s.id))
    if (stuck)
      issues.push({
        id: stuck.id,
        other: process.id,
        message: 'The process never ends after the step «' + stuck.title + '»',
        fix: { do: 'edit', field: 'links' },
      })
  }
  return issues
}

const normal = (s: string) => s.trim().toLowerCase().split(/\s+/u).join(' ')
const minute = /^(min|mins|minutes?|мин|минут[аы]?)$/iu
const hour = /^(h|hrs?|hours?|ч|час(а|ов)?)$/iu
const day = /^(d|days?|дн|день|дня|дней|сут(ки|ок)?)$/iu
const second = /^(s|secs?|seconds?|сек|секунд[аы]?)$/iu
// Without the noise of binary fractions, so 0.07 hours are 252 seconds.
const inSeconds = (value: number, scale: number) => Number((value * scale).toPrecision(12))
function seconds(unit: string) {
  const word = unit.trim().split(/\s+/u)[0]
  return second.test(word)
    ? 1
    : minute.test(word)
      ? 60
      : hour.test(word)
        ? 3600
        : day.test(word)
          ? 86400
          : 0
}
// Only a number directly followed by a unit of time is compared.
function namedTimes(text: string) {
  const plain = text.replace(/^\|.*$/gm, '')
  return [...plain.matchAll(/(\d+(?:[.,]\d+)?)[ \u00a0-]?(\p{L}+)/gu)].flatMap(([label, n, unit]) => {
    const scale = seconds(unit)
    return scale ? [{ label, value: inSeconds(Number(n.replace(',', '.')), scale) }] : []
  })
}

// Every time that the table of a rule decides on, in seconds. A table of
// kilograms says nothing about time.
function edgesOf(rule?: Item) {
  if (rule?.kind !== 'rule' && rule?.kind !== 'constraint') return []
  const edges: number[] = []
  const add = (unit: string, values: number[]) => {
    const scale = seconds(unit)
    if (scale) edges.push(...values.map((v) => inSeconds(v, scale)))
  }
  const { table, conditions } = rule
  if (table)
    add(
      table.unit,
      table.rows.flatMap((r) => [r.min, r.max]).filter((v) => v !== null),
    )
  for (const fact of conditions?.facts ?? []) add(fact.unit ?? '', boundaries(conditions!, fact))
  return edges
}

export function gaps(g: Graph): Gap[] {
  const context = connect(g)
  const { index, incoming } = context
  const found: Gap[] = []
  const add = (check: Check, n?: Item, other?: string, detail?: string) => {
    const accepted = n?.accepted?.find((a) => a.check === check)?.reason
    found.push({
      check,
      ...(n ? { id: n.id } : {}),
      ...(other ? { other } : {}),
      ...(detail ? { detail } : {}),
      ...(accepted ? { accepted } : {}),
    })
  }
  const into = (n: Item, type: string) => (incoming.get(n.id) ?? []).filter((l) => l.type === type)
  const examples = g.filter((n) => n.kind === 'example')
  const testing = groupItems(examples, (e) => targetsOf(e, 'tests'))
  const samples = groupItems(examples, (e) => [e.sample?.rule])
  const factual = groupItems(examples, (e) => [e.facts?.rule])

  for (const process of g) {
    if (process.kind !== 'process') continue
    const steps = stepsOf(process, context)
    for (const step of steps.slice(1))
      if (!into(step, 'next').length) add('unreachable', step, process.id)
    if (!steps.length) continue
    // Another outcome is a fork, an example with options, or at least two
    // examples of the process, its steps or the rules those steps apply.
    const tested = new Set<string>(steps.map((s) => s.id))
    for (const s of [process, ...steps])
      for (const l of s.links) if (l.type === 'applies') tested.add(l.to)
    const about = [...new Set([...tested].flatMap((id) => testing.get(id) ?? []))]
    const results = new Set(about.map((e) => e.sample?.expected ?? e.facts?.expected ?? e.id))
    if (
      !steps.some((s) => new Set(targets(s)).size > 1) &&
      !about.some((e) => e.choices) &&
      results.size < 2
    )
      add('exception', process)
  }
  const names = new Map<string, Item>()
  for (const n of g) {
    const name = n.kind + ':' + n.context + ':' + normal(n.title)
    const twin = names.get(name)
    // Terms have their own blocking check.
    if (twin && n.kind !== 'term') add('duplicate', n, twin.id)
    else names.set(name, n)
    if (n.kind === 'rule' || n.kind === 'constraint') {
      // What is built now cannot apply a planned rule yet.
      if (!n.later && !into(n, 'applies').length) add('unused', n)
      const edges = new Map<string, { value: number; unit: string; tried: boolean }>()
      if (n.table)
        for (const edge of new Set(n.table.rows.flatMap((r) => [r.min, r.max])))
          if (edge !== null)
            edges.set(String(edge), {
              value: edge,
              unit: n.table.unit,
              tried: !!samples.get(n.id)?.some((e) => e.sample!.input === edge),
            })
      for (const fact of n.conditions?.facts ?? [])
        for (const edge of boundaries(n.conditions!, fact))
          edges.set(fact.id + ':' + edge, {
            value: edge,
            unit: fact.unit ?? '',
            tried: !!factual.get(n.id)?.some((e) => e.facts!.values[fact.id] === edge),
          })
      const missed = [...edges.values()].filter((e) => !e.tried)
      if (missed.length)
        add('boundary', n, undefined, missed.map((e) => (e.value + ' ' + e.unit).trim()).join(', '))
      const known = [...edges.values()].filter((e) => seconds(e.unit))
      if (known.length) {
        const stated = new Set(known.map((e) => inSeconds(e.value, seconds(e.unit))))
        // A number may come from a rule that this one links to or names in its text.
        for (const id of [...n.links.map((l) => l.to), ...mentioned(n.text)])
          for (const e of edgesOf(index.get(id))) stated.add(e)
        const odd = namedTimes(n.text).filter((t) => !stated.has(t.value))
        if (odd.length) add('number', n, undefined, [...new Set(odd.map((t) => t.label))].join(', '))
      }
    }
    if (
      n.kind === 'screen' &&
      !into(n, 'visibleTo').length &&
      !n.links.some((l) => l.type === 'visibleTo')
    )
      add('hidden', n)
    if (n.kind === 'object' && into(n, 'reads').length && !into(n, 'changes').length) add('unwritten', n)
    if (
      n.kind === 'actor' &&
      !n.links.some((l) => l.type === 'acts' || l.type === 'observes') &&
      !incoming.get(n.id)?.some((l) => ['visibleTo', 'sender', 'recipient'].includes(l.type))
    )
      add('idle', n)
    if (n.kind === 'example' && !n.sample && !n.facts && !n.choices && !n.assertions) {
      const rules = n.links.flatMap((l) => {
        const rule = l.type === 'tests' ? index.get(l.to) : undefined
        return rule?.table || rule?.conditions ? [rule] : []
      })
      // One exact example of the same rule is enough next to a described case
      // that also checks steps. A case about this rule alone needs its value.
      if (rules.length && n.links.filter((l) => l.type === 'tests').length === rules.length)
        add('loose', n, rules[0].id)
    }
  }
  if (g.some((n) => n.kind === 'step') && !g.some((n) => n.kind === 'screen' || n.kind === 'exchange'))
    add('screen')
  return found
}
export const openGaps = (g: Graph) => gaps(g).filter((x) => !x.accepted)
