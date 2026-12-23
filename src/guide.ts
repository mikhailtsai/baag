import type { Language } from './languages.ts'
import { uid, type Graph, type Item } from './graph.ts'

// Answers to the guided process. Every title comes from the author. A skipped
// answer stays missing and appears in the list of gaps.
export type GuideStep = { id: string; title: string; who: string; result: string }
export type Trouble = {
  id: string
  step: string
  situation: string
  outcome: string
  // Another step of this process, or nothing if the process ends there.
  to: string
}
export type Answers = {
  name: string
  context: string
  goal: string
  existingGoal: string
  starts: string
  ends: string
  steps: GuideStep[]
  people: Record<string, string>
  troubles: Trouble[]
  rule: {
    existing: string
    title: string
    text: string
    step: string
    numeric: boolean
    unit: string
    edge: string
    below: string
    from: string
  }
  example: { title: string; outcome: string }
}
export const emptyStep = (): GuideStep => ({ id: uid(), title: '', who: '', result: '' })
export const emptyTrouble = (step: string): Trouble => ({
  id: uid(),
  step,
  situation: '',
  outcome: '',
  to: '',
})
export const emptyAnswers = (): Answers => ({
  name: '',
  context: '',
  goal: '',
  existingGoal: '',
  starts: '',
  ends: '',
  steps: [emptyStep()],
  people: {},
  troubles: [],
  rule: {
    existing: '',
    title: '',
    text: '',
    step: '',
    numeric: false,
    unit: '',
    edge: '',
    below: '',
    from: '',
  },
  example: { title: '', outcome: '' },
})
const same = (a: string, b: string) => {
  const plain = (s: string) => s.trim().toLowerCase().split(/\s+/u).join(' ')
  return plain(a) === plain(b)
}
const short = (s: string) => s.trim().slice(0, 160)
export const actorNamed = (graph: Graph, name: string) =>
  graph.find((n) => n.kind === 'actor' && same(n.title, name))
export function filledSteps(a: Answers) {
  return a.steps.filter((s) => s.title.trim())
}
// A case or a rule of a removed step moves to the first one.
export function placed(a: Answers, step: string) {
  const steps = filledSteps(a)
  return (steps.find((s) => s.id === step) ?? steps[0])?.id ?? ''
}
// Everyone named in the steps, once, in the order of the process.
export function people(a: Answers) {
  const names: string[] = []
  for (const { who } of filledSteps(a))
    if (who.trim() && !names.some((n) => same(n, who))) names.push(who.trim())
  return names
}

export function describeProcess(a: Answers, graph: Graph, language: Language): Graph {
  const ru = language === 'ru'
  const context = (a.context || a.name).trim().slice(0, 80)
  const items: Item[] = []
  const add = (
    kind: Item['kind'],
    title: string,
    text: string,
    links: Item['links'] = [],
    id: string = uid(),
  ) => {
    const item: Item = { id, kind, title: short(title), text: text.trim(), context, source: '', links }
    items.push(item)
    return item
  }
  // An existing item keeps its text and gets one more link.
  const extend = (item: Item, link: Item['links'][number]) => {
    let copy = items.find((n) => n.id === item.id)
    if (!copy) {
      copy = { ...item, links: [...item.links] }
      items.push(copy)
    }
    if (!copy.links.some((l) => l.type === link.type && l.to === link.to)) copy.links.push(link)
  }
  const processId = uid()
  const steps = filledSteps(a)
  const ids = new Set(steps.map((s) => s.id))
  const goal = graph.find((n) => n.id === a.existingGoal && n.kind === 'goal')
  if (goal) extend(goal, { type: 'uses', to: processId })
  else if (a.goal.trim()) add('goal', a.goal, a.goal, [{ type: 'uses', to: processId }])
  add(
    'process',
    a.name,
    [
      a.starts.trim() && (ru ? '**Начинается, когда** ' : '**Starts when** ') + a.starts.trim(),
      a.ends.trim() && (ru ? '**Заканчивается, когда** ' : '**Ends when** ') + a.ends.trim(),
    ]
      .filter(Boolean)
      .join('\n\n'),
    steps.map((s) => ({ type: 'contains', to: s.id })),
    processId,
  )
  const made = steps.map((s, i) =>
    add('step', s.title, s.result, steps[i + 1] ? [{ type: 'next', to: steps[i + 1].id }] : [], s.id),
  )
  for (const name of people(a)) {
    const acts = steps.filter((s) => same(s.who, name)).map((s) => s.id)
    const known = actorNamed(graph, name)
    if (known) for (const to of acts) extend(known, { type: 'acts', to })
    else
      add(
        'actor',
        name,
        a.people[name] ?? '',
        acts.map((to) => ({ type: 'acts', to })),
      )
  }
  for (const t of a.troubles) {
    if (!t.situation.trim() || !made.length) continue
    const at = placed(a, t.step)
    add('example', t.situation, t.outcome, [{ type: 'tests', to: at }])
    const from = made.find((s) => s.id === at)!
    if (t.to && t.to !== at && ids.has(t.to)) {
      const link = from.links.find((l) => l.type === 'next' && l.to === t.to)
      if (link) link.label = short(t.situation)
      else from.links.push({ type: 'next', to: t.to, label: short(t.situation) })
    }
  }
  const { rule } = a
  const decides = made.find((s) => s.id === placed(a, rule.step))
  const existing = graph.find((n) => n.id === rule.existing && n.kind === 'rule')
  let ruleId = ''
  if (existing) ruleId = existing.id
  else if (rule.title.trim()) {
    const edge = Number(rule.edge)
    const exact =
      rule.numeric &&
      rule.edge.trim() &&
      Number.isFinite(edge) &&
      [rule.unit, rule.below, rule.from].every((s) => s.trim())
    const item = add('rule', rule.title, rule.text)
    ruleId = item.id
    if (exact) {
      const unit = short(rule.unit)
      const [below, from] = [short(rule.below), short(rule.from)]
      item.table = {
        unit,
        rows: [
          { id: uid(), min: null, lower: false, max: edge, upper: false, result: below },
          { id: uid(), min: edge, lower: true, max: null, upper: false, result: from },
        ],
      }
      const near = edge - (Number.isInteger(edge) ? 1 : 0.01)
      for (const [input, expected] of [
        [edge, from],
        [Number(near.toFixed(6)), below],
      ] as const) {
        const label = input + ' ' + unit
        add('example', label + ' · ' + rule.title, label + ' → ' + expected, [
          { type: 'tests', to: ruleId },
        ]).sample = { rule: ruleId, input, expected }
      }
    }
  }
  if (ruleId && decides) decides.links.push({ type: 'applies', to: ruleId })
  if (a.example.title.trim() && made.length) {
    const tests = [made.at(-1)!.id, ...(ruleId && !existing ? [ruleId] : [])]
    add(
      'example',
      a.example.title,
      a.example.outcome,
      tests.map((to) => ({ type: 'tests', to })),
    )
  }
  return items
}
