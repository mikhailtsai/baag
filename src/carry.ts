// An answer of a model stays good while nothing that the model saw has changed.
// Every answer keeps the mark of its whole question, so it is found again after an
// edit, in another draft or in a new candidate. If anything differs, BAAG asks again.
import {
  inspectionRubric,
  inspectionStatus,
  questionMark,
  type Answer,
  type Origin,
  type Plan,
  type Reviewable,
  type Round,
} from './inspection.ts'
import { fresh, head, semanticPlan, type Candidate, type Project, type Revision } from './workflow.ts'

export type Model = { provider: string; model: string }
type Subject = Reviewable & Pick<Revision, 'base' | 'graph'>
type Found = { round: Round; answer: Answer; from: Origin }

const asked = (r: Round) => r.requestedModel ?? r.model

// The answers of this model in the other versions of the project by the mark of their
// question. Those of the version itself stay out: if two of its questions read the
// same, one answer would change what the owner has agreed to send next.
function known(p: Project, subject: Subject, { provider, model }: Model) {
  const versions: { rounds: Round[]; from: Origin }[] = []
  const collect = (list: Round[] | undefined, from: Origin) => {
    const rounds = (list ?? []).filter(
      (r) => r.rubric === inspectionRubric && r.provider === provider && asked(r) === model,
    )
    if (rounds.length) versions.push({ rounds, from })
  }
  for (const b of p.branches)
    b.versions.forEach((v, i) => collect(v.rounds, { type: 'branch', id: b.id, rev: i + 1 }))
  for (const c of p.candidates) collect(c.rounds, { type: 'candidate', id: c.id })
  // A name like “latest” can mean another model today than it did before.
  const actual = versions
    .flatMap((v) => v.rounds)
    .reduce<Round | undefined>((last, r) => (last && last.time > r.time ? last : r), undefined)?.model
  const all: (Found & { mark: string })[] = []
  for (const { rounds, from } of versions) {
    // What this version says about each of its questions.
    const last = new Map<number, Found>()
    for (const round of rounds)
      if (round.model === actual && !subject.rounds?.includes(round))
        for (const answer of round.answers)
          if (answer.asked && last.get(answer.index)?.answer.verdict !== 'conflict')
            last.set(answer.index, { round, answer, from: round.from ?? from })
    // Two of its questions can read the same. Then the stricter answer counts for both.
    const strict = new Map<string, Found>()
    for (const hit of last.values()) {
      const mark = hit.answer.asked!
      const other = strict.get(mark)
      if (!other || weight(hit.answer) > weight(other.answer)) strict.set(mark, hit)
    }
    for (const [mark, hit] of strict) all.push({ ...hit, mark })
  }
  all.sort((a, b) => a.round.time - b.round.time)
  const found = new Map<string, Found>()
  for (const { mark, ...hit } of all) {
    const before = found.get(mark)
    // A later answer cannot make a reported conflict disappear. Answers of one moment
    // are copies of each other or answers to two equal questions.
    if (before?.answer.verdict === 'conflict') continue
    if (before?.round.time === hit.round.time && weight(before.answer) >= weight(hit.answer)) continue
    found.set(mark, hit)
  }
  return found
}
// How much an answer holds back.
const weight = ({ verdict, reason }: Answer) =>
  verdict === 'conflict'
    ? 4
    : verdict === 'uncertain'
      ? reason === 'insufficient_evidence'
        ? 3
        : 2
      : verdict === 'missing'
        ? 1
        : 0

// The rounds of a version together with what earlier checks already answered.
export function withEarlier(p: Project, subject: Subject, plan: Plan, model?: Model | null): Round[] {
  const own = (subject.rounds ?? []).map((r) => ({
    ...r,
    answers: r.answers.filter((a) => holds(plan, r, a)),
  }))
  if (!model || plan.rubric !== inspectionRubric) return own
  const found = known(p, subject, model)
  if (!found.size) return own
  const answered = new Set(
    own.flatMap((r) => (r.rubric === inspectionRubric ? r.answers.map((a) => a.index) : [])),
  )
  // A conflict counts even if another model saw none in the same question.
  const settled = new Set(
    own.flatMap((r) => r.answers.filter((a) => a.verdict === 'conflict').map((a) => a.index)),
  )
  const carried = new Map<Round, Round>()
  plan.checks.forEach((_, index) => {
    const mark = questionMark(plan, index, model.provider)
    const hit = mark && found.get(mark)
    if (!hit || settled.has(index) || (answered.has(index) && hit.answer.verdict !== 'conflict')) return
    let round = carried.get(hit.round)
    if (!round) carried.set(hit.round, (round = { ...hit.round, answers: [], from: hit.from }))
    round.answers.push({ ...hit.answer, index })
  })
  return [...[...carried.values()].sort((a, b) => a.time - b.time), ...own]
}
// An answer counts only for the question that it was given to. Those from before
// questions had marks belong to the version that nobody has edited since. A conflict
// stays with its version, also if the project gets another language.
const holds = (plan: Plan, round: Round, answer: Answer) =>
  !answer.asked ||
  answer.verdict === 'conflict' ||
  round.rubric !== plan.rubric ||
  answer.asked === questionMark(plan, answer.index, round.provider)

// A draft finds earlier answers each time it is shown. A candidate got them when it
// was built and keeps them, so its state depends on nothing outside of it.
export function semanticReview(p: Project, subject: Subject, active: boolean, model?: Model | null) {
  const draft = !('refs' in subject)
  const plan = semanticPlan(p, subject, active)
  const rounds = active ? withEarlier(p, subject, plan, draft ? model : null) : subject.rounds
  return { plan, status: inspectionStatus(plan, { ...subject, rounds }, model) }
}
// Another language words the questions differently, so the earlier answers are not found
// any more. The conflicts among them stay with the open drafts.
export function keepConflicts(p: Project, model?: Model | null) {
  for (const b of p.branches)
    if (b.state === 'open') {
      const draft = head(b)
      const own = draft.rounds ?? []
      const all = withEarlier(p, draft, semanticPlan(p, draft, true), model)
      const earlier = all
        .slice(0, all.length - own.length)
        .map((r) => ({ ...r, answers: r.answers.filter((a) => a.verdict === 'conflict') }))
        .filter((r) => r.answers.length)
      if (earlier.length) draft.rounds = [...earlier, ...own]
    }
}
// Freezes the earlier answers with a new candidate.
export function carryInto(p: Project, c: Candidate, model?: Model | null) {
  if (!fresh(c)) return
  const rounds = withEarlier(p, c, semanticPlan(p, c, true), model).filter((r) => r.answers.length)
  if (rounds.length) c.rounds = rounds
}
