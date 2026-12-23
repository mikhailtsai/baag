import { stableJson } from '../stable.ts'
import { scopeOf, type ScopeVersion } from './scope.ts'
import { diff, ensure, type Graph } from '../graph.ts'
import { scenarios } from '../tour.ts'
import { releaseGraph, type Project } from '../workflow.ts'
import { hash } from '../store.ts'

export const engines = ['pi', 'claude', 'local'] as const
export type Engine = (typeof engines)[number]
export type Harness = Engine | 'browser' | 'devops'
export type Phase = 'design' | 'build' | 'verify'
export type Task = {
  id: string
  phase: Phase
  requires: string[]
  items: string[]
  area?: string
  context?: string[]
}
export type Case = {
  key: string
  item: string
  title: string
  label: string
  expected: string
  source: string
  sample?: string
}
export const protocol = 1

// An acceptance case must have a concrete input and an authored, unambiguous outcome.
// Planned behavior is described and not built, so it has nothing to check yet.
export function acceptance(graph: Graph) {
  const checks: Case[] = []
  for (const s of scenarios(graph.filter((n) => !n.later))) {
    const add = (label: string, expected: string, source: string, sample?: string) =>
      checks.push({
        key: 'case-' + (checks.length + 1),
        item: s.item.id,
        title: s.title,
        label,
        expected,
        source,
        ...(sample ? { sample } : {}),
      })
    if (s.kind === 'number') {
      for (const sample of s.samples ?? [])
        add(sample.input + ' ' + s.item.table!.unit, sample.expected, s.item.id, sample.example)
    }
    if (s.kind === 'facts') {
      for (const o of s.options)
        if (!o.mismatch && o.outcome) add(o.label, o.outcome, s.item.id, o.example)
    }
    if (s.kind === 'choice' || s.kind === 'table') {
      for (const option of s.options)
        if (!option.mismatch && option.outcome) add(option.label, option.outcome, option.source.id)
    }
  }
  return checks
}

function delta(before: Graph, after: Graph) {
  return diff(before, after).map(({ id, from, to }) => ({
    id,
    title: (to ?? from)!.title,
    kind: !from ? 'added' : !to ? 'removed' : 'modified',
  }))
}

export { stableJson }

// Reconstruct only from frozen inputs. A preview is not a work order.
export function releasePlan(
  p: Project,
  release = p.releases.length,
  verified?: number,
  scopeVersion: ScopeVersion = 3,
) {
  ensure(release > 0 && release <= p.releases.length, 'Release the specification first', 409)
  ensure(verified === undefined || (verified > 0 && verified < release), 'Invalid verification baseline', 409)
  const graph = releaseGraph(p, release)
  const candidate = p.releases[release - 1].candidate
  const changes = delta(releaseGraph(p, release - 1), graph)
  const difference = verified === undefined ? undefined : delta(releaseGraph(p, verified), graph)
  const checks = acceptance(graph)
  const exercised = new Set(checks.map((c) => c.sample ?? c.item))
  const tasks: Task[] = []
  const { briefs, owned: groupOf, planned } = scopeOf(graph, p.name, p.language ?? 'ru', scopeVersion)
  for (const brief of briefs)
    tasks.push({ id: 'area-' + (tasks.length + 1), phase: 'design', requires: [], ...brief })
  const cross = graph.flatMap((n) =>
    n.links.filter((l) => groupOf.get(l.to) !== groupOf.get(n.id)).map((l) => ({ from: n.id, ...l })),
  )
  const removed = (difference ?? changes).filter((c) => c.kind === 'removed')
  tasks.push({
    id: 'build',
    phase: 'build',
    requires: tasks.map((t) => t.id),
    items: graph.filter((n) => !planned.has(n.id)).map((n) => n.id),
  })
  tasks.push({
    id: 'verify',
    phase: 'verify',
    requires: ['build'],
    items: [...new Set(checks.flatMap((c) => [c.sample ?? c.item, c.source]))],
  })
  const facts = {
    ...(scopeVersion > 1 ? { scopeVersion } : {}),
    version: protocol,
    project: p.id,
    name: p.name,
    language: p.language ?? 'ru',
    candidate,
    release,
    verified,
    graph,
    tasks,
    checks,
    removed,
  }
  const plan = {
    ...(scopeVersion > 1 ? { scopeVersion } : {}),
    ...(planned.size ? { planned: [...planned] } : {}),
    id: hash(stableJson(facts)),
    name: facts.name,
    language: facts.language,
    release,
    candidate,
    verified,
    changes,
    difference,
    removed,
    tasks,
    checks,
    total: graph.length,
    cross,
    uncovered: graph
      .filter((n) => n.kind === 'example' && !exercised.has(n.id) && !planned.has(n.id)).map((n) => n.id),
  }
  validatePlan(graph, tasks, checks, scopeVersion)
  return plan
}
export type Plan = ReturnType<typeof releasePlan>

// Independent structural review. The small local target has one writer per area,
// one assembler and a separate browser check. Order is a topological certificate.
export function validatePlan(
  graph: Graph,
  tasks: Task[],
  checks: Case[],
  scopeVersion: ScopeVersion = 3,
) {
  const items = new Set(graph.map((n) => n.id))
  const covered = new Set<string>()
  const { shared, planned } = scopeOf(graph, '', 'en', scopeVersion)
  const visited = new Set<string>()
  const build = tasks.at(-2)
  const verify = tasks.at(-1)
  ensure(
    build?.phase === 'build' &&
      verify?.phase === 'verify' &&
      build.id === 'build' &&
      verify.id === 'verify',
    'Build and verification steps are required',
  )
  for (const t of tasks) {
    ensure(
      !visited.has(t.id) && t.requires.every((r) => visited.has(r)) && t.items.every((i) => items.has(i)),
      'Invalid plan dependency',
    )
    if (t !== build && t !== verify) {
      ensure(t.phase === 'design' && t.items.length && !t.requires.length, 'Invalid area')
      ensure(
        !t.context ||
          (new Set(t.context).size === t.context.length && t.context.every((id) => shared.has(id))),
        'Invalid task context',
      )
      for (const id of t.items) {
        ensure(!covered.has(id) && !shared.has(id) && !planned.has(id), 'Duplicate plan item')
        covered.add(id)
      }
    } else {
      const deps = new Set(t.requires)
      ensure(
        deps.size === t.requires.length &&
          (t === build ? deps.size === visited.size : deps.size === 1 && deps.has(build.id)),
        'Some dependencies are missing',
      )
    }
    visited.add(t.id)
  }
  ensure(
    covered.size + shared.size + planned.size === items.size &&
      new Set(build.items).size === items.size - planned.size &&
      checks.every((c) => verify.items.includes(c.sample ?? c.item) && verify.items.includes(c.source)),
    'The plan does not cover all requirements',
  )
}
