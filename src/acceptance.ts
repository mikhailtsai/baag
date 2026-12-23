import type { Graph } from './graph.ts'
import { scenarios } from './tour.ts'

export type Case = {
  key: string
  item: string
  title: string
  label: string
  expected: string
  source: string
  sample?: string
}
// The part of a specification that exists in the product. Whatever plans, builds,
// checks or executes a release starts from this and never from the whole graph.
export const built = (graph: Graph): Graph => graph.filter((n) => !n.later)

// An acceptance case must have a concrete input and an authored, unambiguous outcome.
// Planned behavior is described and not built, so it has nothing to check yet.
export function acceptance(graph: Graph) {
  const checks: Case[] = []
  for (const s of scenarios(built(graph))) {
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
