import { areasOf } from '../atlas.ts'
import { diff, equal, Problem, type Graph } from '../graph.ts'
import { releaseGraph, type Project } from '../workflow.ts'
import { hash } from '../store.ts'
import { acceptance, protocol, stableJson, validatePlan, type Plan } from './plan.ts'

// Both components ship in the local process. An operator can take either
// service offline without taking away access to specifications and history.
export function planningMode() {
  const mode = process.env.BAAG_PLANNING ?? 'local'
  return mode === 'local' || mode === 'preview' ? mode : 'off'
}

type Finding = 'source' | 'scope' | 'dependencies' | 'removals' | 'criteria' | 'fingerprint'
type Review =
  | { state: 'noRelease' | 'plannerUnavailable' | 'reviewUnavailable' }
  | { state: 'rejected'; issue: Finding }
  | {
      state: 'checked'
      plan: string
      reviewer: 'local-v1'
      covered: number
      removals: number
      checks: number
    }

// The reviewer takes only immutable business inputs and a proposal. It cannot
// edit the original, grant execution rights, dispatch a task or store results.
function inspect(
  project: string,
  candidate: string,
  graph: Graph,
  baseline: Graph,
  plan: Plan,
): Finding | undefined {
  const { tasks, checks, removed, language, name, release, verified } = plan
  try {
    validatePlan(graph, tasks, checks)
  } catch (e) {
    if (!(e instanceof Problem)) throw e
    return 'dependencies'
  }
  const areas = graph.some((n) => n.kind === 'domain' || n.context)
    ? areasOf(graph).areas.filter((a) => a.items.length)
    : [{ items: graph, root: undefined, name }]
  if (plan.total !== graph.length || areas.length !== tasks.length - 2) return 'scope'
  const groups = new Map<string, number>()
  for (const [i, a] of areas.entries()) {
    const area = language !== 'ru' && !a.root && a.name === 'Общие элементы' ? 'Shared items' : a.name
    const ids = a.items.map((item) => item.id)
    if (!equal(tasks[i], { id: 'area-' + (i + 1), phase: 'design', items: ids, area, requires: [] }))
      return 'scope'
    for (const id of ids) groups.set(id, i)
  }
  const cross = graph.flatMap((n) =>
    n.links.filter((l) => groups.get(n.id) !== groups.get(l.to)).map((l) => ({ from: n.id, ...l })),
  )
  if (!equal(cross, plan.cross)) return 'scope'
  const expectedRemovals = diff(baseline, graph).flatMap((c) =>
    c.from && !c.to ? [{ id: c.id, title: c.from.title, kind: 'removed' }] : [],
  )
  if (!equal(expectedRemovals, removed)) return 'removals'
  if (
    !equal(tasks.at(-2), {
      id: 'build',
      phase: 'build',
      items: graph.map((n) => n.id),
      requires: tasks.slice(0, -2).map((t) => t.id),
    })
  )
    return 'scope'
  const cases = acceptance(graph)
  const required = [...new Set(cases.flatMap((c) => [c.sample ?? c.item, c.source]))]
  const examples = new Set(cases.map((c) => c.sample ?? c.item))
  const outside = graph.filter((n) => n.kind === 'example' && !examples.has(n.id)).map((n) => n.id)
  if (
    !equal(cases, checks) ||
    !equal(plan.uncovered, outside) ||
    !equal(tasks.at(-1), { id: 'verify', phase: 'verify', items: required, requires: ['build'] })
  )
    return 'criteria'
  if (
    hash(
      stableJson({
        version: protocol,
        project,
        candidate,
        name,
        language,
        release,
        verified,
        graph,
        tasks,
        checks,
        removed,
      }),
    ) !== plan.id
  )
    return 'fingerprint'
}

// A backlog cannot be promoted if this installation has no way to check its result.
export function checksInRange(plan: Plan) {
  return plan.checks.length > 0 && plan.checks.length <= 128
}
export function reviewPlan(p: Project, plan?: Plan, accepted?: string): Review {
  if (!p.releases.length) return { state: 'noRelease' }
  if (planningMode() === 'off' || !plan) return { state: 'plannerUnavailable' }
  if (planningMode() === 'preview') return { state: 'reviewUnavailable' }
  const candidate = p.releases.at(-1)!.candidate
  const basis = plan.verified ?? plan.release - 1
  if (
    plan.candidate !== candidate ||
    plan.release !== p.releases.length ||
    !Number.isInteger(basis) ||
    basis < 0 ||
    basis >= plan.release ||
    (accepted ? accepted !== plan.id : plan.name !== p.name || plan.language !== (p.language ?? 'ru'))
  )
    return { state: 'rejected', issue: 'source' }
  const graph = releaseGraph(p)
  const issue = inspect(p.id, candidate, graph, releaseGraph(p, basis), plan)
  if (issue) return { state: 'rejected', issue }
  if (!checksInRange(plan)) return { state: 'rejected', issue: 'criteria' }
  return {
    state: 'checked',
    plan: plan.id,
    reviewer: 'local-v1',
    covered: graph.length,
    removals: plan.removed.length,
    checks: plan.checks.length,
  }
}
export function requireReview(p: Project, plan?: Plan, accepted?: string) {
  const r = reviewPlan(p, plan, accepted)
  if (r.state === 'checked') return r
  if (r.state === 'plannerUnavailable') throw new Problem('Планировщик недоступен', 409)
  if (r.state === 'reviewUnavailable') throw new Problem('Проверка плана недоступна', 409)
  throw new Problem('План не прошёл проверку', 409)
}
