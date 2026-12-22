import {
  labels as original,
  relations as originalRelations,
  type Kind,
  type Relation,
} from '../src/graph.ts'
import { stateOf, type Candidate } from '../src/workflow.ts'
import { locale } from './i18n.ts'
export const labels: Record<Kind, string> =
  locale === 'ru'
    ? original
    : {
        domain: 'Area',
        context: 'Context',
        goal: 'Goal',
        term: 'Term',
        actor: 'Participant',
        object: 'Data',
        process: 'Process',
        step: 'Step',
        rule: 'Rule',
        constraint: 'Constraint',
        screen: 'Screen',
        exchange: 'Exchange',
        decision: 'Decision',
        example: 'Example',
      }
export const relations: Record<Relation, string> =
  locale === 'ru'
    ? originalRelations
    : {
        contains: 'Contains',
        uses: 'Uses',
        reads: 'Reads',
        visibleTo: 'Visible to',
        opens: 'Opens',
        sender: 'Sender',
        recipient: 'Recipient',
        observes: 'Observes',
        involves: 'Involves',
        applies: 'Applies',
        acts: 'Performs',
        changes: 'Changes',
        next: 'Leads to',
        tests: 'Tests',
        explains: 'Explains',
        shows: 'Shows',
        ref: 'Related to',
      }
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
