import { groupItems, kinds, targetsOf, type Graph, type Item, type Kind } from './graph.ts'

export type RuleView = { rule: Item; examples: Graph }
export type StepView = { step: Item; actors: Graph; rules: RuleView[]; examples: Graph }
export type ProcessView = { process: Item; steps: StepView[]; rules: RuleView[]; examples: Graph }

// An area as people read it: processes, their steps, the rules of each step and
// the examples of each rule. rest holds the members that have no place there.
export function areaOutline(graph: Graph, members: Graph) {
  const index = new Map(graph.map((n) => [n.id, n]))
  const testing = groupItems(graph, (n) => (n.kind === 'example' ? targetsOf(n, 'tests') : []))
  const acting = groupItems(graph, (n) => (n.kind === 'actor' ? targetsOf(n, 'acts') : []))
  const shown = new Set<string>()
  const show = (items: Graph) => {
    for (const n of items) shown.add(n.id)
    return items
  }
  const examples = (id: string) => show(testing.get(id) ?? [])
  const view = (rule: Item): RuleView => {
    show([rule])
    return { rule, examples: examples(rule.id) }
  }
  const linked = (n: Item, type: 'contains' | 'applies', kinds: Item['kind'][]) =>
    [...new Set(targetsOf(n, type))].flatMap((id) => {
      const target = index.get(id)
      return target && kinds.includes(target.kind) ? [target] : []
    })
  const applied = (n: Item) => linked(n, 'applies', ['rule', 'constraint']).map(view)
  const processes = members
    .filter((n) => n.kind === 'process')
    .map((process): ProcessView => {
      show([process])
      return {
        process,
        steps: show(linked(process, 'contains', ['step'])).map((step) => ({
          step,
          actors: acting.get(step.id) ?? [],
          rules: applied(step),
          examples: examples(step.id),
        })),
        rules: applied(process),
        examples: examples(process.id),
      }
    })
  const rules = members
    .filter((n) => (n.kind === 'rule' || n.kind === 'constraint') && !shown.has(n.id))
    .map(view)
  return { processes, rules, rest: members.filter((n) => !shown.has(n.id)) }
}

// What a reader looks for first. Every other kind follows, so none can be missed.
const first: Kind[] = [
  'process',
  'actor',
  'screen',
  'rule',
  'constraint',
  'exchange',
  'decision',
  'object',
  'term',
  'example',
  'goal',
  'step',
]
export const byKind = (items: Graph) =>
  [...new Set([...first, ...kinds])].flatMap((kind) => items.filter((n) => n.kind === kind))
