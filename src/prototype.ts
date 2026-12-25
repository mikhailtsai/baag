import { z } from 'zod'
import { reference, releaseGraph, assemble, type Project, type Reference } from './workflow.ts'
import { acceptance } from './delivery/plan.ts'
import { example, executableRules } from './runner/site.ts'
import { ensure, id, type Graph } from './graph.ts'
import { scopedChecks } from './scope.ts'
import { gaps } from './gaps.ts'
import { todos } from './fixes.ts'
import { buildable, maxChecks } from './limits.ts'

export const selection = z
  .object({
    base: z.number().int().min(0),
    branches: z.array(reference).min(1).max(32),
    // An area or a process to try on its own.
    scope: id.optional(),
  })
  .strict()
// Before a change the area or process may not exist yet, then nothing is shown.
const earlier = (graph: Graph, scope?: string) =>
  scope && !graph.some((n) => n.id === scope) ? [] : scopedChecks(graph, acceptance(graph), scope)
export function draftReport(p: Project, base: number, branches: Reference[], scope?: string) {
  const { graph, changes, issues } = assemble(p, base, branches)
  const checks = scopedChecks(graph, acceptance(graph), scope)
  const before = earlier(releaseGraph(p, base), scope)
  const ids = new Set(changes.map((c) => c.id))
  const affected = checks.filter(
    (c) => ids.has(c.item) || ids.has(c.source) || (c.sample && ids.has(c.sample)),
  )
  const screens = changes.filter((c) => c.from?.kind === 'screen' || c.to?.kind === 'screen')
  const path =
    '/api/projects/' +
    p.id +
    '/prototype?base=' +
    base +
    '&refs=' +
    branches.map((b) => b.id + '.' + b.rev).join(',') +
    (scope ? '&scope=' + scope : '')
  return {
    base,
    branches,
    ...(scope ? { scope } : {}),
    // What can be tried on its own, if everything together is too much.
    scopes: graph
      .filter((n) => n.kind === 'domain' || n.kind === 'process')
      .map(({ id, kind, title }) => ({ id, kind, title })),
    changed: changes.length,
    screens: screens.map((c) => ({ id: c.id, before: c.from?.title, after: c.to?.title })),
    issues,
    gaps: todos(gaps(graph), graph),
    affected,
    checks: checks.length,
    before: before.length,
    afterUrl: buildable(checks.length) ? path : null,
    beforeUrl: buildable(before.length) ? path + '&previous=1' : null,
  }
}
export function prototype(p: Project, query: unknown) {
  const args = z
    .object({
      base: z.coerce.number().int().min(0),
      refs: z.string().max(3300),
      previous: z.literal('1').optional(),
      scope: id.optional(),
    })
    .strict()
    .parse(query)
  const refs = args.refs.split(',').map((token) => {
    const parts = token.split('.')
    ensure(parts.length === 2, 'Version not found')
    return reference.parse({ id: parts[0], rev: Number(parts[1]) })
  })
  const draft = assemble(p, args.base, refs)
  const graph = args.previous ? releaseGraph(p, args.base) : draft.graph
  const checks = args.previous
    ? earlier(graph, args.scope)
    : scopedChecks(graph, acceptance(graph), args.scope)
  ensure(buildable(checks.length), 'Include 1 to ' + maxChecks + ' test cases')
  const ru = p.language === 'ru'
  const prefix = args.previous ? 'R' + args.base : ru ? 'Прототип' : 'Prototype'
  return example({
    phase: 'build',
    name: prefix + ' · ' + p.name,
    checks,
    lang: p.language ?? 'en',
    rules: executableRules(graph, checks),
    briefs: [],
    removed: [],
  })
}
