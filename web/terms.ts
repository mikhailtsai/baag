import * as russian from '../src/russian.ts'
import * as graph from '../src/graph.ts'
import type { Kind, Relation } from '../src/graph.ts'
import { stateOf, type Candidate } from '../src/workflow.ts'
import { locale, msg } from './i18n.ts'
import { systemText } from './locales/system.ts'
// RC numbers are project-wide and can skip when a candidate goes stale.
export function releaseLabel(c: Candidate) {
  return msg('Release R|number') + (c.published ?? c.base + 1) + ' · ' + msg('candidate RC-') + c.num
}
export function versionLabel(c: Candidate) {
  return c.published ? 'R' + c.published : msg('Candidate for R') + (c.base + 1) + ' · RC-' + c.num
}
export const labels: Record<Kind, string> = locale === 'ru' ? russian.labels : graph.labels
export const relations: Record<Relation, string> = locale === 'ru' ? russian.relations : graph.relations
export function candidateState(c: Candidate, p?: import('../src/workflow.ts').Project) {
  return systemText(stateOf(c, p))
}
export function changeKind(kind: string) {
  return systemText(kind)
}
