import { z } from 'zod'
import { reference, releaseGraph, assemble, type Project, type Reference } from './workflow.ts'
import { acceptance } from './delivery/plan.ts'
import { example, executableRules } from './runner/site.ts'
import { ensure } from './graph.ts'
import { gaps } from './gaps.ts'
import { todo } from './fixes.ts'
import { buildable, maxChecks } from './limits.ts'

export const selection = z
  .object({ base: z.number().int().min(0), branches: z.array(reference).min(1).max(32) })
  .strict()
export function draftReport(p: Project, base: number, branches: Reference[]) {
  const { graph, changes, issues } = assemble(p, base, branches)
  const checks = acceptance(graph)
  const before = acceptance(releaseGraph(p, base))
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
    branches.map((b) => b.id + '.' + b.rev).join(',')
  return {
    base,
    branches,
    changed: changes.length,
    screens: screens.map((c) => ({ id: c.id, before: c.from?.title, after: c.to?.title })),
    issues,
    gaps: gaps(graph).map((gap) => todo(gap, graph)),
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
  const checks = acceptance(graph)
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
