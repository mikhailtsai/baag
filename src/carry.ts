// An answer of a model stays good while nothing that the model saw has changed.
// Every answer keeps the mark of its whole question, so it is found again after an
// edit, in another draft or in a new candidate. If anything differs, BAAG asks again.
import {
  inspectionRubric,
  inspectionStatus,
  questionMark,
  separate,
  type Answer,
  type Origin,
  type Plan,
  type Reviewable,
  type Round,
} from './inspection.ts'
import { languages, type Language } from './languages.ts'
import { fresh, semanticPlan, type Candidate, type Project, type Revision } from './workflow.ts'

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
  const marks = memoized((provider: string) => plan.checks.map((_, i) => questionMark(plan, i, provider)))
  // An answer can depend on every text that the model read in the same call. So this
  // version has to ask all those questions too.
  const present = memoized((provider: string) => new Set(marks(provider)))
  const whole = memoized(({ provider, saw }: Round) =>
    saw ? saw.every((mark) => present(provider).has(mark)) : separate(provider),
  )
  // An answer counts only for the question that it was given to. Those from before
  // questions had marks belong to the version that nobody has edited since. A conflict
  // stays with its version, also if the project gets another language.
  const holds = (round: Round, answer: Answer) =>
    !answer.asked ||
    answer.verdict === 'conflict' ||
    round.rubric !== plan.rubric ||
    (answer.asked === marks(round.provider)[answer.index] && (!round.saw || whole(round)))
  const own = (subject.rounds ?? []).map((r) => ({
    ...r,
    answers: r.answers.filter((a) => holds(r, a)),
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
  // Another language writes the tables differently, so the same question has another mark
  // there. An answer in it does not count here, but a conflict does.
  const spoken = p.language ?? 'ru'
  const foreign = new Set<Language>()
  for (const { round, answer } of found.values())
    if (answer.verdict === 'conflict' && round.language !== spoken)
      for (const l of round.language ? [round.language] : (Object.keys(languages) as Language[]))
        if (l !== spoken) foreign.add(l)
  const translated = [...foreign].map((language) => semanticPlan({ ...p, language }, subject, true))
  const conflictIn = (index: number) => {
    for (const other of translated) {
      const mark = questionMark(other, index, model.provider)
      const hit = mark && found.get(mark)
      if (hit && hit.answer.verdict === 'conflict') return hit
    }
  }
  const carried = new Map<Round, Round>()
  plan.checks.forEach((_, index) => {
    const mark = marks(model.provider)[index]
    const same = mark ? found.get(mark) : undefined
    const hit = same?.answer.verdict === 'conflict' ? same : (conflictIn(index) ?? same)
    if (!hit || settled.has(index) || (answered.has(index) && hit.answer.verdict !== 'conflict')) return
    // A conflict is worth a look, whatever else the model read with it.
    if (hit.answer.verdict !== 'conflict' && !whole(hit.round)) return
    let round = carried.get(hit.round)
    if (!round) carried.set(hit.round, (round = { ...hit.round, answers: [], from: hit.from }))
    round.answers.push({ ...hit.answer, index })
  })
  return [...[...carried.values()].sort((a, b) => a.time - b.time), ...own]
}
function memoized<K, V>(make: (key: K) => V) {
  const known = new Map<K, V>()
  return (key: K) => {
    if (!known.has(key)) known.set(key, make(key))
    return known.get(key)!
  }
}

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
