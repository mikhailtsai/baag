import { groupItems, kinds, targetsOf, type Graph, type Item, type Kind } from './graph.ts'

export type RuleView = { rule: Item; examples: Graph }
export type StepView = { step: Item; actors: Graph; rules: RuleView[]; examples: Graph }
export type ProcessView = { process: Item; steps: StepView[]; rules: RuleView[]; examples: Graph }

// Goes through everything that the first steps lead to, each step once, and
// returns them as they are left. visit gets the transitions that close no loop.
// Without recursion, because a process can have thousands of steps in a row.
function walk(first: number[], next: number[][], visit?: (from: number, to: number) => void) {
  const state = new Uint8Array(next.length)
  const done: number[] = []
  for (const start of first) {
    if (state[start]) continue
    state[start] = 1
    const path = [{ at: start, link: 0 }]
    while (path.length) {
      const step = path[path.length - 1]
      const to = next[step.at][step.link++]
      if (to === undefined) {
        state[step.at] = 2
        done.push(step.at)
        path.pop()
      } else {
        // This step is on the way here, so the transition closes a loop.
        if (state[to] !== 1) visit?.(step.at, to)
        if (!state[to]) {
          state[to] = 1
          path.push({ at: to, link: 0 })
        }
      }
    }
  }
  return done
}
// The smallest number first.
function queue() {
  const heap: number[] = []
  const swap = (a: number, b: number) => ([heap[a], heap[b]] = [heap[b], heap[a]])
  return {
    add(value: number) {
      let i = heap.push(value) - 1
      for (let up = (i - 1) >> 1; i && heap[i] < heap[up]; up = (i - 1) >> 1) {
        swap(i, up)
        i = up
      }
    },
    take() {
      if (heap.length < 2) return heap.pop()
      swap(0, heap.length - 1)
      const value = heap.pop()
      for (let i = 0; ;) {
        let least = i
        for (const child of [2 * i + 1, 2 * i + 2]) if (heap[child] < heap[least]) least = child
        if (least === i) return value
        swap(i, least)
        i = least
      }
    },
  }
}
// Steps as they happen. The order of the links only decides between branches
// and where a loop starts.
export function inOrder(steps: Graph, transitions = new Map<Item, Map<string, number>>()) {
  const place = new Map(steps.map((s, i) => [s.id, i]))
  // A step can lead to thousands of others and belong to many processes. Its
  // links are read once, and then the shorter of the two lists is searched.
  const next = steps.map((s, i) => {
    let links = transitions.get(s)
    if (!links) {
      links = new Map([...new Set(targetsOf(s, 'next'))].map((id, n) => [id, n]))
      transitions.set(s, links)
    }
    const known = links
    const own =
      known.size <= steps.length
        ? [...known.keys()].filter((id) => place.has(id))
        : [...place.keys()].filter((id) => known.has(id)).sort((a, b) => known.get(a)! - known.get(b)!)
    return own.map((id) => place.get(id)!).filter((to) => to !== i)
  })
  // Backwards, the steps that are done last start with one that nothing outside
  // of its own loop leads to. From there a loop is entered where people enter it.
  const starts = walk([...next.keys()], next).reverse()
  // Without the transitions that go back in a loop, something is always next.
  const waiting = new Uint32Array(steps.length)
  const forward: number[][] = steps.map(() => [])
  walk(starts, next, (from, to) => {
    forward[from].push(to)
    waiting[to]++
  })
  const ready = queue()
  for (const [i, count] of waiting.entries()) if (!count) ready.add(i)
  const ordered: Graph = []
  for (let i = ready.take(); i !== undefined; i = ready.take()) {
    ordered.push(steps[i])
    for (const to of forward[i]) if (!--waiting[to]) ready.add(to)
  }
  return ordered
}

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
  // Many steps can apply one rule with many examples, so it is read once.
  const views = new Map<Item, RuleView>()
  const view = (rule: Item): RuleView => {
    const known = views.get(rule)
    if (known) return known
    show([rule])
    const made = { rule, examples: examples(rule.id) }
    views.set(rule, made)
    return made
  }
  const linked = (n: Item, type: 'contains' | 'applies', kinds: Item['kind'][]) =>
    [...new Set(targetsOf(n, type))].flatMap((id) => {
      const target = index.get(id)
      return target && kinds.includes(target.kind) ? [target] : []
    })
  const applied = (n: Item) => linked(n, 'applies', ['rule', 'constraint']).map(view)
  // Several processes can contain one step. Only its place differs there.
  const stepViews = new Map<Item, StepView>()
  const viewStep = (step: Item): StepView => {
    const known = stepViews.get(step)
    if (known) return known
    const made = {
      step,
      actors: acting.get(step.id) ?? [],
      rules: applied(step),
      examples: examples(step.id),
    }
    stepViews.set(step, made)
    return made
  }
  const transitions: Parameters<typeof inOrder>[1] = new Map()
  const processes = members
    .filter((n) => n.kind === 'process')
    .map((process): ProcessView => {
      show([process])
      return {
        process,
        steps: show(inOrder(linked(process, 'contains', ['step']), transitions)).map(viewStep),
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
