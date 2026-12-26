import * as russian from '../src/russian.ts'
import * as graph from '../src/graph.ts'
import type { Kind, Relation } from '../src/graph.ts'
import { stateOf, targetOf, type Candidate, type Project } from '../src/workflow.ts'
import { locale, msg } from './i18n.ts'
import { systemText } from './locales/system.ts'
// RC numbers are project-wide and can skip when a candidate goes stale.
export function releaseLabel(p: Project, c: Candidate, target = targetOf(p, c)) {
  return msg('Release|noun') + ' ' + target + ' · ' + msg('candidate RC-') + c.num
}
export function versionLabel(p: Project, c: Candidate) {
  const target = targetOf(p, c)
  return c.published ? target : msg('Candidate for') + ' ' + target + ' · RC-' + c.num
}
export const labels: Record<Kind, string> = locale === 'ru' ? russian.labels : graph.labels
export const relations: Record<Relation, string> = locale === 'ru' ? russian.relations : graph.relations
export function candidateState(c: Candidate, p?: Project) {
  return systemText(stateOf(c, p))
}
export function changeKind(kind: string) {
  return systemText(kind)
}
