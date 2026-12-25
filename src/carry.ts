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
import { fresh, semanticPlan, type Candidate, type Project, type Revision } from './workflow.ts'

export type Model = { provider: string; model: string }
type Subject = Reviewable & Pick<Revision, 'base' | 'graph'>
type Found = { round: Round; answer: Answer; from: Origin }

const asked = (r: Round) => r.requestedModel ?? r.model

// The answers of this model in the other versions of the project by the mark of their
// question. Those of the version itself stay out: if two of its questions read the
// same, one answer would change what the owner has agreed to send next.
function known(p: Project, subject: Subject, { provider, model }: Model) {
  const rounds: { round: Round; from: Origin }[] = []
  const collect = (list: Round[] | undefined, from: Origin) => {
    for (const round of list ?? [])
      if (round.rubric === inspectionRubric && round.provider === provider && asked(round) === model)
        rounds.push({ round, from: round.from ?? from })
  }
  for (const b of p.branches)
    b.versions.forEach((v, i) => collect(v.rounds, { type: 'branch', id: b.id, rev: i + 1 }))
  for (const c of p.candidates) collect(c.rounds, { type: 'candidate', id: c.id })
  rounds.sort((a, b) => a.round.time - b.round.time)
  // A name like “latest” can mean another model today than it did before.
  const actual = rounds.at(-1)?.round.model
  const found = new Map<string, Found>()
  for (const { round, from } of rounds)
    if (round.model === actual && !subject.rounds?.includes(round))
      for (const answer of round.answers) {
        if (!answer.asked) continue
        const before = found.get(answer.asked)
        // A later answer cannot make a reported conflict disappear, and a copy of an
        // answer is not a new one.
        if (before && (before.answer.verdict === 'conflict' || before.round.time === round.time)) continue
        found.set(answer.asked, { round, answer, from })
      }
  return found
}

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
// questions had marks belong to the version that nobody has edited since.
const holds = (plan: Plan, round: Round, answer: Answer) =>
  !answer.asked ||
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
// Freezes the earlier answers with a new candidate.
export function carryInto(p: Project, c: Candidate, model?: Model | null) {
  if (!fresh(c)) return
  const rounds = withEarlier(p, c, semanticPlan(p, c, true), model).filter((r) => r.answers.length)
  if (rounds.length) c.rounds = rounds
}
