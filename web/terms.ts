import * as english from '../src/english.ts'
import {
  labels as original,
  relations as originalRelations,
  type Kind,
  type Relation,
} from '../src/graph.ts'
import { stateOf, type Candidate } from '../src/workflow.ts'
import { locale, msg } from './i18n.ts'
// RC numbers are project-wide and can skip when a candidate goes stale.
export function releaseLabel(c: Candidate) {
  return msg('Release R|number') + (c.published ?? c.base + 1) + ' · ' + msg('candidate RC-') + c.num
}
export function versionLabel(c: Candidate) {
  return c.published ? 'R' + c.published : msg('Candidate for R') + (c.base + 1) + ' · RC-' + c.num
}
export const labels: Record<Kind, string> = locale === 'ru' ? original : english.labels
export const relations: Record<Relation, string> = locale === 'ru' ? originalRelations : english.relations
export function candidateState(c: Candidate, p?: import('../src/workflow.ts').Project) {
  if (locale === 'ru') return stateOf(c, p)
  if (p && stateOf(c, p) === 'Нужна смысловая проверка') return 'Semantic review needed'
  return c.published
    ? 'Released'
    : c.stale
      ? 'Out of date'
      : c.rejection || c.issues.length
        ? 'Needs changes'
        : 'Ready for review'
}
export function changeKind(kind: string) {
  return locale === 'ru'
    ? kind
    : kind === 'Изменено'
      ? 'Changed'
      : kind === 'Добавлено'
        ? 'Added'
        : 'Removed'
}
