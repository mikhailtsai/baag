import { languageSchema, type Language } from './languages.ts'
import { presentationSchema, checkSources, type Presentation } from './presentation.ts'
import type { ModelSettings } from './integrations.ts'
import { semanticReview } from './carry.ts'
import { inspectionPlan, rubricOf, type Reviewable } from './inspection.ts'
import { comment, observation, type Observation } from './observation.ts'
import { announce, changedIn, type News, type Task } from './progress.ts'
import { observedItems, sameMeaning } from './product.ts'
import { readingPlan } from './reading.ts'
import { z } from 'zod'
import {
  id,
  title,
  edge,
  graphSchema,
  nodeSchema,
  noteSchema,
  ensure,
  uid,
  validate,
  equal,
  merge,
  reapply,
  diff,
  type Graph,
  type Issue,
  type Item,
} from './graph.ts'
export type Role = 'owner' | 'editor' | 'viewer'
export interface Agent {
  user: string
  role: Role
  channel: 'web' | 'mcp'
  name: string
  // Who speaks: the same person, kind and name of a key are one connection.
  connection?: string
  label?: string
  // A connection for work. It reports and never changes a branch.
  works?: true
}
export type Revision = Pick<Reviewable, 'rounds'> & {
  base: number
  graph: Graph
  author: string
  time: number
  note: string
  questions: Question[]
}
export type Branch = {
  id: string
  name: string
  base: number
  state: 'open' | 'archived' | 'released'
  versions: Revision[]
}
export type Question = {
  requestedAt?: Discussion['at']
  id: string
  item: string
  body: string
  author: string
  answer?: string
  answeredBy?: string
  // The connection for work that asked.
  from?: string
}
export type Reference = { id: string; rev: number }
export type Advice = {
  source: string
  target: string
  author: string
  time: number
  model: string
  rubric: string
  label: 'entailment' | 'contradiction' | 'neutral'
  branch: string
  revision: number
}
export type Candidate = Reviewable & {
  presentation?: Presentation
  advice?: Advice[]
  id: string
  num: number
  name: string
  base: number
  refs: Reference[]
  graph: Graph
  issues: Issue[]
  author: string
  time: number
  stale: boolean
  rejection?: string
  returnRequest?: Pick<Discussion, 'item' | 'selection' | 'body'>
  revises?: string
  published?: number
  review: number
}
export type Release = {
  num: number
  imported?: true
  candidate: string
  time: number
  owner: string
  intent: string
  mode: 'spec'
  // The questions about planned and removed items that this version left open, and
  // the answers to such questions that it brought. Later edits never change it.
  questions?: Question[]
}
export type Project = {
  importedThrough?: number
  strict?: boolean
  language?: Language
  discussions?: Discussion[]
  observations?: Observation[]
  tasks?: Task[]
  news?: News[]
  // Connections reported as compromised, with the time. What they stated until
  // then stays readable and no longer confirms anything.
  distrusted?: Record<string, number>
  // The items that each connection ever reported a task about. It only grows.
  worked?: Record<string, string[]>
  // When this project was restored from a copy, and since when the owner lets a
  // connection confirm again.
  recovered?: number
  allowed?: Record<string, number>
  // Areas of candidates that an owner marked as read.
  readings?: { candidate: string; area: string; author: string; time: number }[]
  models?: ModelSettings
  id: string
  name: string
  branches: Branch[]
  candidates: Candidate[]
  releases: Release[]
  events: { time: number; actor: string; what: string }[]
}
export const reference = z.object({ id, rev: z.number().int().positive() }).strict()
const subject = reference.extend({ type: z.enum(['branch', 'candidate', 'release']) })
export type Discussion = {
  id: string
  at: z.infer<typeof subject>
  item: string
  selection?: string
  body: string
  author: string
  time: number
  reply?: { body: string; author: string; time: number }
}
// One edit of an existing item. Everything it does not name stays as it is.
const editShape = {
  item: id,
  fields: z
    .object({
      title,
      text: nodeSchema.shape.text,
      context: z.string().max(80),
      source: z.string().max(800),
      links: nodeSchema.shape.links,
      notes: nodeSchema.shape.notes,
      table: nodeSchema.shape.table,
      sample: nodeSchema.shape.sample,
      conditions: nodeSchema.shape.conditions,
      facts: nodeSchema.shape.facts,
      later: nodeSchema.shape.later,
      accepted: nodeSchema.shape.accepted,
      assertions: nodeSchema.shape.assertions,
      choices: nodeSchema.shape.choices,
      module: nodeSchema.shape.module,
    })
    .partial()
    .strict()
    .default({}),
  // Remove optional fields, for example to take the Planned mark off.
  clear: z
    .array(
      z.enum([
        'table',
        'conditions',
        'sample',
        'facts',
        'assertions',
        'choices',
        'notes',
        'module',
        'later',
        'accepted',
      ]),
    )
    .max(10)
    .optional(),
  // Add or remove single links without sending the others.
  link: z.array(edge).min(1).optional(),
  unlink: z
    .array(edge.omit({ label: true }))
    .min(1)
    .optional(),
  // Add, replace or remove single notes by their title, without sending the others.
  setNotes: z.array(noteSchema).min(1).max(30).optional(),
  dropNotes: z.array(title).min(1).max(30).optional(),
}
type Edit = z.infer<z.ZodObject<typeof editShape>>
const edits = (v: Edit) =>
  Object.keys(v.fields).length || v.clear?.length || v.link || v.unlink || v.setNotes || v.dropNotes
const whole = (v: Edit) =>
  !(v.fields.links && (v.link || v.unlink)) &&
  !((v.fields.notes || v.clear?.includes('notes')) && (v.setNotes || v.dropNotes))
const wholeMessage = 'Send either all links or notes, or only those to add and remove'
export const preparation = z.union([
  z
    .object({
      op: z.literal('consolidate'),
      branch: reference,
      sources: z.array(reference).min(1).max(32),
    })
    .strict(),
  z.object({ op: z.literal('reply'), discussion: id, body: comment }).strict(),
  z
    .object({
      op: z.literal('branch'),
      name: title,
      from: z.number().int().nonnegative().optional(),
      graph: graphSchema.optional(),
      base: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      op: z.literal('save'),
      branch: reference,
      items: z.array(nodeSchema).default([]),
      remove: z.array(id).default([]),
      // Items of this save that an agent replaces on purpose.
      replace: z.array(id).optional(),
      // Edits of other existing items in the same revision.
      edits: z
        .array(
          z.object(editShape).strict().refine(edits, 'No fields to edit').refine(whole, wholeMessage),
        )
        .optional(),
      note: title,
    })
    .strict(),
  z
    .object({ op: z.literal('patch'), branch: reference, note: title, ...editShape })
    .strict()
    .refine(edits, 'No fields to edit')
    .refine(whole, wholeMessage),
  observation,
  z.object({ op: z.literal('question'), branch: reference, item: id, body: title }).strict(),
  z.object({ op: z.literal('rebase'), branch: reference, base: z.number().int().nonnegative() }).strict(),
  z
    .object({
      op: z.literal('build'),
      presentation: presentationSchema.optional(),
      name: title,
      base: z.number().int().nonnegative(),
      branches: z.array(reference).min(1).max(32),
    })
    .strict(),
  z.object({ op: z.literal('recheck'), candidate: id }).strict(),
])
export const action = z.discriminatedUnion('op', [
  ...preparation.options,
  z.object({ op: z.literal('strict'), previous: z.boolean(), enabled: z.boolean() }).strict(),
  z
    .object({
      op: z.literal('signoff'),
      candidate: id,
      review: z.number().int().positive(),
      reason: comment,
    })
    .strict(),
  z.object({ op: z.literal('language'), language: languageSchema }).strict(),
  z
    .object({
      op: z.literal('read'),
      candidate: id,
      review: z.number().int().positive(),
      area: z.string().min(1).max(200),
      read: z.boolean(),
    })
    .strict(),
  z
    .object({
      op: z.literal('discuss'),
      at: subject,
      item: id,
      selection: title.optional(),
      body: comment,
    })
    .strict(),
  z
    .object({ op: z.literal('request'), at: subject, item: id, body: title, selection: title.optional() })
    .strict(),
  z.object({ op: z.literal('answer'), branch: reference, question: id, answer: title }).strict(),
  z.object({ op: z.literal('archive'), branch: reference }).strict(),
  z.object({ op: z.literal('return'), candidate: id, reason: title }).strict(),
])
export type Action = z.infer<typeof action>
export const stateOf = (c: Candidate, p?: Project) =>
  c.published
    ? 'Released'
    : c.stale
      ? 'Out of date'
      : c.rejection || issuesOf(c, p).length
        ? 'Needs changes'
        : p && blocked(p, c)
          ? 'Semantic review needed'
          : 'Ready for review'
// What the author of a candidate gets back after building or checking it again.
export const candidateReport = (p: Project, c: Candidate) => ({
  status: stateOf(c, p),
  candidateNumber: c.num,
  targetRelease: c.published ?? c.base + 1,
  semanticBlocked: blocked(p, c),
  issues: issuesOf(c, p).length,
  review: c.review,
})
export type CandidateReport = ReturnType<typeof candidateReport>
// An open candidate also has to pass the checks of this version of BAAG, which
// may be newer than its record. The record counts until the next check. A closed
// candidate keeps only its record.
const judged = new WeakMap<Candidate, Issue[]>()
const elsewhere =
  'No answer to this question is about the item as it is here. Put all edits of the item into one draft with this question and answer there · '
// Candidates that were built before have this wording of the same remark.
const elsewhereBefore =
  'No draft has this item as it is here, so its question has no answer yet. Make all its edits in one draft and answer there · '
export function issuesOf(c: Candidate, p?: Project) {
  if (!p || !fresh(c)) return c.issues
  let found = judged.get(c)
  if (!found) judged.set(c, (found = checks(p, c.refs, c.graph)))
  const stored = c.issues.map((i) =>
    i.message.startsWith(elsewhereBefore)
      ? { ...i, message: elsewhere + i.message.slice(elsewhereBefore.length) }
      : i,
  )
  const known = new Set(stored.map((i) => i.id + '\n' + i.message))
  return [...stored, ...found.filter((i) => !known.has(i.id + '\n' + i.message))]
}
export const fresh = (c: Candidate) => !c.stale && !c.published && !c.rejection
export function find<T extends { id: string }>(a: T[], id: string) {
  const item = a.find((i) => i.id === id)
  ensure(item, 'Object not found', 404)
  return item
}
export function releaseGraph(p: Project, num = p.releases.length) {
  if (num === 0) return []
  const release = p.releases.find((r) => r.num === num)
  ensure(release, 'Release not found', 404)
  return find(p.candidates, release.candidate).graph
}
export function snapshot(p: Project, at: Observation['at']): Graph {
  if ('release' in at) return releaseGraph(p, at.release)
  const version = find(p.branches, at.branch).versions[at.revision - 1]
  ensure(version, 'Version not found', 404)
  return version.graph
}
export function head(b: Branch) {
  return b.versions[b.versions.length - 1]
}
export function ref(b: Branch): Reference {
  return { id: b.id, rev: b.versions.length }
}
function exact(p: Project, r: Reference) {
  const b = find(p.branches, r.id)
  ensure(
    b.versions.length === r.rev,
    'The draft changed. Compare your edits with the latest version.',
    409,
  )
  return b
}
export function initialize(name: string, graph: Graph, a: Agent, language: Language = 'en'): Project {
  const p: Project = { id: uid(), name, language, branches: [], releases: [], candidates: [], events: [] }
  apply(
    p,
    {
      op: 'branch',
      name: graph.some((n) => n.kind === 'domain')
        ? language !== 'ru'
          ? 'Product description'
          : 'Описание продукта'
        : (graph.find((n) => n.kind === 'process')?.title ??
          (language !== 'ru' ? 'First version' : 'Первая версия')),
      graph,
      base: 0,
    },
    a,
  )
  return p
}
export function logEvent(p: Project, actor: string, what: string) {
  p.events.unshift({ actor, what, time: Date.now() })
}

// The revision of a branch that a candidate contains. The branch can go on.
function pinned(p: Project, r: Reference) {
  const v = find(p.branches, r.id).versions[r.rev - 1]
  ensure(v, 'Version not found', 404)
  return v
}
// What stops the version that is shown. A new check applies to drafts and open
// candidates. A closed candidate keeps its record, and a release has passed.
export function blockers(graph: Graph, candidate?: Candidate, branch?: Branch) {
  if (candidate ? candidate.published : branch?.state === 'released') return []
  const found = validate(graph)
  if (!candidate || fresh(candidate)) return found
  const known = new Set(candidate.issues.map((i) => i.id + '\n' + i.message))
  return found.filter((i) => known.has(i.id + '\n' + i.message))
}
// The answer to a repeated request about a candidate, with its state now if it
// went on since. A receipt of an earlier version has no report, so it gets this one.
export function withLatest<T extends { id: string; report?: CandidateReport }>(
  p: Project,
  result: T,
): T & { latest?: CandidateReport } {
  const c = p.candidates.find((c) => c.id === result.id)
  if (!c) return result
  const latest = candidateReport(p, c)
  if (!result.report) return { ...result, report: latest }
  return equal(result.report, latest) ? result : { ...result, latest }
}
// An answer belongs to the item it was given for. It holds until this changes.
function whileSame({ graph, questions }: Revision, next: Graph) {
  const touched = new Set(diff(graph, next).map((x) => x.id))
  return questions.map((q): Question => {
    return q.answer && touched.has(q.item) ? unanswered(q) : q
  })
}
function conflictText(p: Project, what: 'changed' | 'removed' | 'restored', fields: string) {
  const ru = !p.language || p.language === 'ru'
  if (what === 'removed')
    return ru
      ? 'Этот черновик удалил элемент, а релиз его изменил. Пока он остался. Удалить его?'
      : 'This draft removed the item, but the release changed it. It is still here. Remove it?'
  if (what === 'restored')
    return ru
      ? 'Релиз удалил этот элемент, а черновик его изменил. В черновике он остался. Он ещё нужен?'
      : 'The release removed this item, but this draft changed it. The draft keeps it. Is it still needed?'
  const names = fields && ' (' + fields + ')'
  return ru
    ? 'Релиз и этот черновик изменили в элементе одно и то же' +
        names +
        '. В черновике осталась его правка. Она верна?'
    : 'The release and this draft changed the same part of this item' +
        names +
        '. The draft keeps its own edit. Is it right?'
}
// What stays of a branch when a candidate with it is released: the edits and
// questions after the included revision that the candidate does not contain.
function remains(p: Project, c: Candidate, r: Reference, author: string) {
  const included = pinned(p, r)
  const prev = head(find(p.branches, r.id))
  const conflicts: Question[] = []
  const graph = reapply(included.graph, prev.graph, c.graph, (item, what, fields) =>
    conflicts.push({ id: uid(), item, author, body: conflictText(p, what, fields.join(', ')) }),
  )
  const changes = diff(c.graph, graph)
  // An answer to the same question can come with another branch of the release.
  const settled = settle(p, c)
  const others = c.refs.filter((x) => x.id !== r.id).map((x) => pinned(p, x))
  const questions = answeredIn(
    [...others, { graph: c.graph, questions: settled }],
    graph,
    whileSame(prev, graph),
  )
  // What the release leaves open about planned items comes along, but does not
  // keep a branch open.
  const kept = settled.filter((q) => !q.answer)
  const left = new Set(kept.map((q) => q.id))
  // The draft goes on for its edits, where both changed the same, and for a
  // question without an answer about the item as it is now.
  const stays =
    changes.length > 0 || conflicts.length > 0 || questions.some((q) => !q.answer && !left.has(q.id))
  // Items of the candidate that the draft changes, removes or disputes.
  const disputed = new Set([
    ...changes.flatMap((x) => (x.from ? [x.id] : [])),
    ...conflicts.map((q) => q.item),
  ])
  const changed = c.graph.flatMap((n) => (disputed.has(n.id) ? [n.id] : []))
  const next = [...withKept(questions, kept), ...conflicts]
  return { graph, questions: next, changed, added: changes.filter((x) => !x.from).length, stays }
}
// The candidate stays as it is, and the owner sees what goes on without it.
export function laterWork(p: Project, c: Candidate) {
  return c.refs.flatMap((r) => {
    const b = find(p.branches, r.id)
    if (b.versions.length === r.rev) return []
    const { changed, added, stays } = remains(p, c, r, '')
    if (!stays) return []
    return [
      {
        branch: b.id,
        name: b.name,
        included: r.rev,
        latest: b.versions.length,
        changed,
        added,
      },
    ]
  })
}
// A later question holds a candidate if it is about something in it. That is an
// item of the candidate, not only planned there, to which the branch has no edits
// that the candidate lacks.
function held(p: Project, c: Candidate, r: Reference) {
  const included = pinned(p, r)
  const known = new Set(included.questions.map((q) => q.id))
  const latest = head(find(p.branches, r.id))
  const waits = waiting(c.graph)
  const asked = new Set(
    latest.questions.flatMap((q) => (q.answer || known.has(q.id) || waits(q) ? [] : [q.item])),
  )
  if (!asked.size) return false
  const only = (g: Graph) => g.filter((n) => asked.has(n.id))
  const items = only(c.graph)
  // Where both changed the same, the branch has an edit that the candidate lacks.
  const disputed = new Set<string>()
  const later = reapply(only(included.graph), only(latest.graph), items, (id) => disputed.add(id))
  const after = new Map(later.map((n) => [n.id, n]))
  return items.some((n) => !disputed.has(n.id) && equal(n, after.get(n.id)))
}
// A question about something that is built later or was removed does not hold a
// release. It stays open in every later version and counts when the item is there
// and no longer planned, also if an older version brings it back.
export function waiting(graph: Graph) {
  const built = new Set(graph.flatMap((n) => (n.later ? [] : [n.id])))
  return (q: Question) => !q.answer && !built.has(q.item)
}
// The questions of several branches. One that waits over a release is in every
// branch made from it. An answer closes its question only if it was given for the
// item exactly as it is in this graph. Otherwise the owner is asked again. What
// the releases left open counts also if no branch has it.
export function questionsOf(p: Project, refs: Reference[], g: Graph) {
  const asked = new Map<string, Question>()
  const versions = refs.map((r) => pinned(p, r))
  for (const { questions } of versions)
    for (const q of questions) if (!asked.has(q.id)) asked.set(q.id, unanswered(q))
  const owed = versions.length ? left(p, versions[0].base, g) : []
  return withKept(answeredIn(versions, g, [...asked.values()]), owed)
}
const wording = ({ later, ...item }: Item) => item
// What the releases up to this one left open for this graph. The last one has
// every question without an answer. An older one counts for an item that has its
// wording again, unless a release brought an answer for that.
export function left(p: Project, base: number, graph: Graph): Question[] {
  const open = carried(p, base)
  const known = new Set(open.map((q) => q.id))
  const earlier = p.releases.slice(0, base).flatMap((r) => {
    const questions = (r.questions ?? []).filter((q) => !known.has(q.id))
    return questions.length ? [{ num: r.num, questions }] : []
  })
  if (!earlier.length) return open
  const about = new Set(earlier.flatMap((r) => r.questions.map((q) => q.item)))
  const items = new Map(graph.flatMap((n) => (about.has(n.id) ? [[n.id, n] as const] : [])))
  const same = earlier.flatMap(({ num, questions }) => {
    const there = questions.filter((q) => items.has(q.item))
    if (!there.length) return []
    const old = new Map(releaseGraph(p, num).map((n) => [n.id, n]))
    return there.filter((q) => {
      const then = old.get(q.item)
      return !!then && equal(wording(items.get(q.item)!), wording(then))
    })
  })
  const answered = new Set(same.flatMap((q) => (q.answer ? [q.id] : [])))
  return withKept(
    open,
    same.filter((q) => !answered.has(q.id)),
  )
}
// A revision with every question that waits for it, so that the owner can answer.
export const complete = (p: Project, v: Revision): Revision => ({
  ...v,
  questions: withKept(v.questions, left(p, v.base, v.graph)),
})
// The revisions of a branch that came while the owner was reading. A branch that
// goes on after the release has a newer base from there.
function during(p: Project, r: Reference, base: number) {
  return find(p.branches, r.id)
    .versions.slice(r.rev)
    .filter((v) => v.base === base)
}
// Different answers to one question from several branches, by its ID. About a
// waiting item they can also come while the owner is reading.
export function answersOf(p: Project, refs: Reference[], c?: Candidate) {
  const all = new Map<string, { q: Question; branch: string }[]>()
  const waits = c && waiting(c.graph)
  for (const r of refs) {
    const add = (q: Question) => {
      const known = all.get(q.id) ?? []
      if (q.answer && !known.some((k) => k.q.answer === q.answer))
        all.set(q.id, [...known, { q, branch: r.id }])
    }
    pinned(p, r).questions.forEach(add)
    if (c && waits)
      for (const v of during(p, r, c.base)) v.questions.filter((q) => waits(unanswered(q))).forEach(add)
  }
  return all
}
function unanswered({ answer, answeredBy, ...rest }: Question): Question {
  return rest
}
// The questions of a candidate as the owner decides about them, before and after
// the approval. About a waiting item, a question or an answer can come while the
// owner is reading. What the release recorded holds.
export function questionsIn(p: Project, c: Candidate) {
  const { refs, graph, published } = c
  const all = questionsOf(p, refs, graph)
  if (published) {
    const kept = p.releases[published - 1]?.questions ?? []
    const known = new Map(kept.map((q) => [q.id, q]))
    const given = answersOf(p, refs)
    // What the release does not leave open was closed, also by an answer that
    // counted under earlier rules.
    const closed = (q: Question) => (q.answer ? q : (given.get(q.id)?.[0].q ?? q))
    return withKept(
      all.map((q) => known.get(q.id) ?? closed(q)),
      kept,
    )
  }
  const items = new Set(graph.map((n) => n.id))
  const later = refs.map((r) => during(p, r, c.base))
  const asked = refs.flatMap((r, i) => {
    // One about an item that only the later draft has stays there.
    const old = new Set(pinned(p, r).graph.map((n) => n.id))
    const questions = later[i].at(-1)?.questions ?? []
    return questions.map(unanswered).filter((q) => items.has(q.item) || old.has(q.item))
  })
  const open = answeredIn(later.flat(), graph, withKept(all, asked).filter(waiting(graph)))
  const known = new Map(open.map((q) => [q.id, q]))
  return withKept(
    all.map((q) => known.get(q.id) ?? q),
    open,
  )
}
// What a release records and never changes: the questions that it leaves open, the
// answers to those of earlier releases, and the answers that came while the owner
// was reading.
function settle(p: Project, c: Candidate) {
  if (c.published) return p.releases[c.published - 1]?.questions ?? []
  const waits = waiting(c.graph)
  const before = new Set(
    p.releases.flatMap((r) => (r.questions ?? []).flatMap((q) => (q.answer ? [] : [q.id]))),
  )
  const built = new Set(questionsOf(p, c.refs, c.graph).flatMap((q) => (q.answer ? [q.id] : [])))
  return questionsIn(p, c).filter((q) => waits(q) || (q.answer && (before.has(q.id) || !built.has(q.id))))
}
export function carried(p: Project, release = p.releases.length): Question[] {
  return (p.releases[release - 1]?.questions ?? []).filter((q) => !q.answer)
}
function checks(p: Project, refs: Reference[], g: Graph) {
  const waits = waiting(g)
  const items = new Map(g.map((n) => [n.id, n]))
  // Whether the owner can answer in a draft that has the item as it is here.
  const answerable = (q: Question) =>
    refs.some((r) => {
      const { graph, questions } = pinned(p, r)
      return (
        questions.some((k) => k.id === q.id) &&
        equal(
          graph.find((n) => n.id === q.item),
          items.get(q.item),
        )
      )
    })
  const questions = questionsOf(p, refs, g)
    .filter((q) => !q.answer && !waits(q))
    .map((q) => ({
      id: q.item,
      message: (answerable(q) ? 'Question for owner · ' : elsewhere) + q.body,
    }))
  return [...questions, ...validate(g)]
}
// Preview and freeze must see the same ordered branch heads and the same base.
export function assemble(p: Project, base: number, refs: Reference[]) {
  ensure(base === p.releases.length, 'Update the base or reopen the branches first', 409)
  ensure(
    refs.length > 0 && refs.length <= 32 && new Set(refs.map((r) => r.id)).size === refs.length,
    'Branch selected twice',
  )
  const branches = refs.map((r) => exact(p, r))
  ensure(
    branches.every((b) => b.base === base && b.state === 'open'),
    'Update the base or reopen the branches first',
    409,
  )
  const old = releaseGraph(p)
  const graph = merge(
    old,
    branches.map((b) => head(b).graph),
  )
  const changes = diff(old, graph)
  // I2 permits a single unchanged source for the first local approval after
  // history import. A recovered installation alone does not qualify.
  const baseline = p.releases.at(-1)?.imported && branches.length === 1 && equal(old, graph)
  ensure(changes.length || baseline, 'No changes since the current release')
  return { branches, graph, changes, issues: checks(p, refs, graph) }
}
export function personal(a: Agent) {
  ensure(
    a.channel === 'web' && a.role === 'owner',
    'The owner must take this action personally on the website',
    403,
  )
}
function editedNotes(source: Item, { setNotes = [], dropNotes = [] }: Edit) {
  const notes = [...(source.notes ?? [])]
  const titles = [...dropNotes, ...setNotes.map((n) => n.title)]
  ensure(new Set(titles).size === titles.length, 'Duplicate change to one note')
  const place = (title: string) => {
    const at = notes.flatMap((n, i) => (n.title === title ? [i] : []))
    ensure(at.length < 2, 'Several notes of ' + source.id + ' have the title «' + title + '»', 409)
    return at[0]
  }
  for (const title of dropNotes) {
    const at = place(title)
    ensure(at !== undefined, 'No such note to remove: ' + source.id + ' «' + title + '»', 409)
    notes.splice(at, 1)
  }
  for (const note of setNotes) {
    const at = place(note.title)
    if (at === undefined) notes.push(note)
    else notes[at] = note
  }
  return notes
}
function edited(source: Item, edit: Edit): Item {
  const { fields, clear, link, unlink } = edit
  const item = { ...source, ...fields }
  for (const field of clear ?? []) delete item[field]
  if (edit.setNotes || edit.dropNotes) {
    const notes = editedNotes(source, edit)
    if (notes.length) item.notes = notes
    else delete item.notes
  }
  if (!link && !unlink) return item
  // By type and target, because one item can have thousands of links.
  const key = (l: { type: string; to: string }) => l.type + ' ' + l.to
  const links = new Set(item.links)
  const index = new Map<string, Item['links']>()
  for (const l of item.links) {
    const same = index.get(key(l))
    if (same) same.push(l)
    else index.set(key(l), [l])
  }
  const name = (l: { type: string; to: string }) => source.id + ' ' + key(l)
  for (const l of unlink ?? []) {
    const existing = index.get(key(l))?.shift()
    ensure(existing, 'No such link to remove: ' + name(l), 409)
    links.delete(existing)
  }
  for (const l of link ?? []) {
    const existing = index.get(key(l))?.[0]
    // The same link again changes nothing. Another label must not get lost.
    ensure(
      !existing || (existing.label ?? '') === (l.label ?? ''),
      'This link exists with another label. Remove it in the same edit: ' + name(l),
      409,
    )
    if (existing) continue
    links.add(l)
    index.set(key(l), [l])
  }
  return { ...item, links: [...links] }
}
type Save = Extract<Action, { op: 'save' }>
const asSave = ({ op: _, branch, note, ...edit }: Extract<Action, { op: 'patch' }>): Save => ({
  op: 'save',
  branch,
  items: [],
  remove: [],
  edits: [edit],
  note,
})
// The items after a save. Without the history, so a repeated request can be
// answered from the revision it started from.
// Names all of them, so one correction is enough.
function notFound(nodes: Map<string, Item>, remove: string[], edits: { item: string }[] = []) {
  const gone = remove.filter((k) => !nodes.has(k))
  const unknown = edits.map((e) => e.item).filter((k) => !nodes.has(k))
  return [
    ...(gone.length ? ['Cannot find the item to delete: ' + gone.join(', ')] : []),
    ...(unknown.length ? ['Cannot find the item to edit: ' + unknown.join(', ')] : []),
  ].join('. ')
}
export function saved(before: Graph, cmd: Extract<Action, { op: 'save' | 'patch' }>): Graph {
  const { items, remove, edits } = cmd.op === 'patch' ? asSave(cmd) : cmd
  const nodes = new Map(before.map((n) => [n.id, n]))
  const unknown = notFound(nodes, remove, edits)
  ensure(!unknown, unknown, 404)
  for (const id of remove) nodes.delete(id)
  for (const item of items) nodes.set(item.id, item)
  for (const edit of edits ?? []) nodes.set(edit.item, edited(nodes.get(edit.item)!, edit))
  return graphSchema.parse([...nodes.values()])
}
// What a save did to the items, by ID. Items sent without a difference are left out.
export function outcome(before: Graph, after: Graph) {
  const changes = diff(before, after)
  const ids = (kind: string) => changes.flatMap((c) => (c.kind === kind ? [c.id] : []))
  return { created: ids('Added'), changed: ids('Changed'), removed: ids('Removed') }
}
export function apply(p: Project, x: Action, a: Agent): string {
  ensure(a.role !== 'viewer', 'Read only', 403)
  const local = (en: string, ru: string) => (!p.language || p.language === 'ru' ? ru : en)
  const actor = a.name + (a.channel === 'mcp' ? ' · ' + (a.label ?? 'MCP') : '')
  const base = p.releases.length
  const revision = (graph: Graph, note: string, questions: Question[] = [], basis = base): Revision => ({
    base: basis,
    graph,
    note,
    author: actor,
    questions,
    time: Date.now(),
  })
  function done(id: string, what: string) {
    logEvent(p, actor, what)
    return id
  }
  if ('base' in x) ensure(x.base === base, 'The current version changed. Refresh the page.', 409)
  if (x.op === 'strict') {
    personal(a)
    ensure(
      !!p.strict === x.previous && x.previous !== x.enabled,
      'Settings changed. Refresh the page.',
      409,
    )
    p.strict = x.enabled
    for (const c of p.candidates.filter(fresh)) {
      c.strict = p.strict
      delete c.signoff
      c.review++
    }
    return done(
      p.id,
      local('Mandatory semantic review', 'Обязательная смысловая проверка') +
        ' · ' +
        (p.strict ? local('on', 'включена') : local('off', 'выключена')),
    )
  }
  if (x.op === 'signoff') {
    personal(a)
    const c = find(p.candidates, x.candidate)
    ensure(
      fresh(c) && c.review === x.review && blocked(p, c),
      'The candidate is closed or out of date',
      409,
    )
    c.signoff = { author: a.name, time: Date.now(), reason: x.reason }
    c.review++
    return done(c.id, local('Manual semantic review', 'Личная проверка смысла') + ' · RC-' + c.num)
  }
  if (x.op === 'read') {
    personal(a)
    const c = find(p.candidates, x.candidate)
    ensure(fresh(c) && c.review === x.review, 'The candidate is closed or out of date', 409)
    const area = readingPlan(p, c).find((r) => r.key === x.area)
    ensure(area, 'Object not found', 404)
    // A mark helps the owner to continue. It is not an approval and blocks nothing.
    // The latest mark of an area is enough, so old candidates are not read again.
    p.readings = (p.readings ?? []).filter((r) => r.area !== x.area)
    if (x.read) p.readings.push({ candidate: c.id, area: x.area, author: a.name, time: Date.now() })
    return c.id
  }
  if (x.op === 'language') {
    personal(a)
    p.language = x.language
    return done(p.id, local('Project language', 'Язык проекта') + ' · ' + x.language)
  }
  if (x.op === 'observe') {
    const items = new Map(snapshot(p, x.at).map((n) => [n.id, n]))
    const names = new Set(x.items.map((o) => o.item))
    ensure(names.size === x.items.length, 'Duplicate change to one item')
    for (const { item, result } of x.items) {
      const wanted = items.get(item)
      if (result === 'gone')
        ensure(
          'release' in x.at && x.at.release === base && (!wanted || wanted.later),
          'Only something that left the current release can be gone: ' + item,
          409,
        )
      else
        ensure(
          wanted ||
            (result === 'unknown' &&
              // The answer must not tell a connection for work what is only in a draft.
              p.observations?.some(
                (o) => o.item === item && (!a.works || 'release' in o.at || o.by === a.connection),
              )),
          'Item not found in this version: ' + item,
          404,
        )
    }
    // One statement of a connection stays for each wording of an item, each version of
    // the product and each release or draft. Rule BK1 weighs them. One from before
    // connections were told apart is replaced by anyone who prepares the specification.
    const original = observedItems(p)
    const earlier = p.observations ?? []
    const at = JSON.stringify(x.at)
    const now = new Map(x.items.map((o) => [o.item, o.result]))
    const kept = earlier.filter(
      (o) =>
        !names.has(o.item) ||
        (o.by ? o.by !== a.connection : a.works) ||
        (now.get(o.item) === 'unknown'
          ? 'branch' in x.at && 'release' in o.at
          : !!o.by && (o.version !== x.version || JSON.stringify(o.at) !== at)) ||
        (o.result === 'gone'
          ? (items.has(o.item) && !items.get(o.item)!.later) ||
            // The product did it again later. That does not undo that it was gone.
            !['gone', 'unknown'].includes(now.get(o.item)!)
          : !sameMeaning(original(o), items.get(o.item))),
    )
    const time = Date.now()
    for (const { result, ...o } of x.items)
      if (result !== 'unknown')
        kept.push({
          ...o,
          result,
          at: x.at,
          version: x.version,
          author: actor,
          ...(a.connection ? { by: a.connection } : {}),
          time,
        })
    p.observations = kept
    // The same difference once more is no news.
    const known = new Set(
      earlier.flatMap((o) =>
        o.result === 'differs' && o.by === a.connection && o.version === x.version && 'release' in o.at
          ? [JSON.stringify([o.item, o.at.release, o.note])]
          : [],
      ),
    )
    const differs = x.items
      .filter((o) => o.result === 'differs' && !known.has(JSON.stringify([o.item, base, o.note])))
      .map((o) => o.item)
    // Events are about the current release. A connection for work reads them.
    if (differs.length && 'release' in x.at && x.at.release === base)
      announce(p, actor, { kind: 'differs', items: differs, version: x.version }, time)
    return done(
      p.id,
      local('Compared with the product', 'Сверка с продуктом') +
        ' · ' +
        x.version +
        ' · ' +
        x.items.length,
    )
  }
  if (x.op === 'reply') {
    const thread = find(p.discussions ?? [], x.discussion)
    ensure(!thread.reply, 'This question already has an answer', 409)
    thread.reply = { body: x.body, author: actor, time: Date.now() }
    return done(thread.at.id, local('Reply', 'Ответ') + ' · ' + thread.item)
  }
  if (x.op === 'discuss' || x.op === 'request') {
    personal(a)
    const at = x.at
    const branch = at.type === 'branch' ? exact(p, at) : undefined
    const candidate = branch ? undefined : find(p.candidates, at.id)
    if (branch) ensure(branch.state === 'open', 'This branch is closed', 409)
    else if (at.type === 'release')
      ensure(
        candidate?.published === at.rev && at.rev === base,
        'The current version changed. Refresh the page.',
        409,
      )
    else
      ensure(
        candidate && fresh(candidate) && candidate.review === at.rev,
        'The candidate is closed or out of date',
        409,
      )
    const item = find(branch ? head(branch).graph : candidate!.graph, x.item)
    if (x.op === 'discuss') {
      const { at, item, body, selection } = x
      p.discussions ??= []
      p.discussions.push({
        id: uid(),
        at,
        item,
        body,
        ...(selection ? { selection } : {}),
        author: actor,
        time: Date.now(),
      })
      return done(at.id, local('Question', 'Вопрос') + ' · ' + item)
    }
    // Reuse the normal return and blocking question gates. Never edit a release.
    const comment = x.selection ? x.selection + ' · ' + x.body : x.body
    if (at.type === 'candidate') {
      const result = apply(p, { op: 'return', candidate: at.id, reason: item.id + ' · ' + comment }, a)
      candidate!.returnRequest = { item: item.id, selection: x.selection, body: x.body }
      return result
    }
    const target =
      branch ??
      find(
        p.branches,
        apply(
          p,
          {
            op: 'branch',
            base,
            name: ('R' + base + ' · ' + item.title).slice(0, 160),
          },
          a,
        ),
      )
    const result = apply(p, { op: 'question', branch: ref(target), item: item.id, body: comment }, a)
    head(target).questions.at(-1)!.requestedAt = at
    return result
  }
  if (x.op === 'branch') {
    ensure(x.from == null || !x.graph, 'Choose one source')
    const graph = x.graph ?? releaseGraph(p, x.from)
    const id = uid()
    const note =
      x.from != null
        ? local('Restore R', 'Восстановление R') + x.from
        : local('Based on R', 'Основа R') + base
    p.branches.push({
      id,
      name: x.name,
      base,
      state: 'open',
      versions: [complete(p, revision(graph, note))],
    })
    return done(id, local('Branch created «', 'Создана ветка «') + x.name + '». ' + note)
  }
  if (x.op === 'build') {
    const { graph, branches, issues } = assemble(p, base, x.branches)
    if (x.presentation) checkSources(x.presentation, graph)
    const c: Candidate = {
      ...(x.presentation ? { presentation: x.presentation } : {}),
      id: uid(),
      // Imported histories preserve the original RC numbers but omit stale candidates.
      num: (p.candidates.at(-1)?.num ?? 0) + 1,
      name: x.name,
      base,
      refs: x.branches,
      graph,
      issues,
      author: actor,
      time: Date.now(),
      stale: false,
      review: 1,
    }
    // Pin the earlier snapshot now. Later returns must never change a historical report.
    const returned = p.candidates.findLast(
      (prev) =>
        prev.rejection &&
        prev.base === base &&
        prev.refs.length === c.refs.length &&
        prev.refs.every((r) => c.refs.some((n) => n.id === r.id && n.rev >= r.rev)),
    )
    if (returned) c.revises = returned.id
    if (p.strict) c.strict = true
    // Never transfer evidence across a merge or a change to the reviewed revision.
    const source = head(branches[0])
    if (branches.length === 1 && source.rounds && source.base === base && equal(source.graph, graph))
      c.rounds = structuredClone(source.rounds)
    // A new candidate from the same draft replaces the one that waits.
    for (const old of p.candidates)
      if (!old.published && old.refs.some((r) => c.refs.some((n) => n.id === r.id && n.rev >= r.rev)))
        old.stale = true
    p.candidates.push(c)
    return done(
      c.id,
      local('Candidate for R', 'Кандидат на R') + (base + 1) + ' · RC-' + c.num + ' «' + x.name + '»',
    )
  }
  if (x.op === 'return' || x.op === 'recheck') {
    const c = find(p.candidates, x.candidate)
    ensure(fresh(c), 'The candidate is closed or out of date', 409)
    if (x.op === 'return') {
      personal(a)
      c.rejection = x.reason
      return done(c.id, 'RC-' + c.num + local(' returned. ', ' возвращён. ') + x.reason)
    }
    c.issues = checks(p, c.refs, c.graph)
    c.review++
    return done(c.id, local('Rechecked RC-', 'Повторная проверка RC-') + c.num)
  }
  const b = exact(p, x.branch)
  ensure(
    b.state === 'open' || (x.op === 'archive' && b.state === 'archived'),
    'This branch is closed',
    409,
  )
  const prev = head(b)
  if (x.op === 'consolidate') {
    // Before 0.5.0 every connection signed as MCP. The store checks the person.
    const own = (author: string) =>
      author === actor || (a.channel === 'mcp' && author === a.name + ' · MCP')
    // Retire only the caller's addition-only drafts, never someone else's
    // edits, pending decisions, or inputs to an existing candidate.
    ensure(
      b.base === base && own(prev.author) && !validate(prev.graph).length,
      'Check the destination revision first',
      409,
    )
    const items = new Map(prev.graph.map((n) => [n.id, n]))
    const ids = new Set(x.sources.map((r) => r.id))
    ensure(!ids.has(b.id) && ids.size === x.sources.length, 'Select distinct source drafts', 409)
    const sources = x.sources.map((r) => exact(p, r))
    for (const source of sources) {
      const old = head(source)
      ensure(
        source.state === 'open' &&
          source.versions.every((v) => own(v.author)) &&
          old.questions.every((q) => !q.answer && prev.questions.some((t) => t.id === q.id)) &&
          !p.candidates.some((c) => c.refs.some((r) => r.id === source.id)) &&
          !p.discussions?.some((d) => d.at.id === source.id && !d.reply),
        'Keep drafts with another author, discussions or candidate history open',
        409,
      )
      const changes = diff(releaseGraph(p, source.base), old.graph)
      ensure(
        changes.length &&
          changes.every(({ from, to }) => {
            if (from || !to) return false
            const dest = items.get(to.id)
            return (
              dest?.kind === to.kind &&
              to.links.every((l) => dest.links.some((e) => e.type === l.type && e.to === l.to)) &&
              equal(
                dest.choices?.map((c) => c.source),
                to.choices?.map((c) => c.source),
              ) &&
              equal(dest.table, to.table) &&
              equal(dest.sample, to.sample) &&
              equal(dest.conditions, to.conditions) &&
              equal(dest.facts, to.facts) &&
              equal(dest.assertions, to.assertions)
            )
          }),
        'Check every added item, link and example in the destination before consolidation',
        409,
      )
    }
    for (const source of sources) {
      source.state = 'archived'
      source.versions.push(
        revision(
          head(source).graph,
          'Consolidated into ' + b.name + ' · v' + x.branch.rev,
          head(source).questions,
          source.base,
        ),
      )
    }
    return done(b.id, 'Consolidated ' + sources.length + ' drafts into ' + b.name + ' · v' + x.branch.rev)
  }
  let v: Revision
  if (x.op === 'archive') {
    b.state = b.state === 'open' ? 'archived' : 'open'
    v = revision(
      prev.graph,
      b.state === 'open'
        ? local('Branch reopened', 'Ветка открыта')
        : local('Branch archived', 'Ветка в архиве'),
      prev.questions,
      b.base,
    )
  } else if (x.op === 'patch') {
    return apply(p, asSave(x), a)
  } else if (x.op === 'save') {
    const edits = x.edits ?? []
    const ids = [...x.items.map((n) => n.id), ...x.remove, ...edits.map((e) => e.item)]
    const once = new Set<string>()
    const twice = new Set(ids.filter((k) => once.size === once.add(k).size))
    const nodes = new Map(prev.graph.map((n) => [n.id, n]))
    const replace = new Set(x.replace)
    const sent = new Set(x.items.map((n) => n.id))
    const absent = [...replace].filter((k) => !nodes.has(k) || !sent.has(k))
    // An agent chooses its own IDs and can take one that is already in use. The
    // studio gives new items a unique ID, and a person opens the item to edit it.
    const taken =
      a.channel !== 'mcp'
        ? []
        : x.items.flatMap((n) => {
            const old = nodes.get(n.id)
            return old && !replace.has(n.id) && !equal(old, n) ? [old] : []
          })
    const unknown = notFound(nodes, x.remove, edits)
    // One refusal names everything in the way, so one correction is enough.
    ensure(
      !absent.length && !taken.length && !twice.size,
      'Nothing was saved.' +
        (twice.size ? ' Duplicate change to one item: ' + [...twice].join(', ') + '.' : '') +
        (taken.length
          ? ' These IDs already belong to other items: ' +
            taken.map((n) => n.id + ' «' + n.title + '»').join(', ') +
            '. Give a new item an unused ID. To replace an item on purpose, read it and list its ID in replace. To change some fields, use patch.'
          : '') +
        (absent.length
          ? ' Nothing to replace with these IDs: ' +
            absent.join(', ') +
            '. replace names items that exist in the branch and are sent whole in items.'
          : '') +
        (unknown && ' ' + unknown),
      taken.length ? 409 : 400,
    )
    // An item keeps its type for the whole branch, also after it was removed.
    // Usually the last version has it. Otherwise look through the earlier ones.
    const kinds = new Map(prev.graph.map((n) => [n.id, n.kind]))
    const missing = new Set(x.items.flatMap((n) => (kinds.has(n.id) ? [] : [n.id])))
    if (missing.size)
      for (const { graph } of b.versions)
        for (const n of graph) if (missing.has(n.id) && !kinds.has(n.id)) kinds.set(n.id, n.kind)
    for (const item of x.items)
      ensure((kinds.get(item.id) ?? item.kind) === item.kind, 'Item type cannot be changed')
    const graph = saved(prev.graph, x)
    if (equal(graph, prev.graph)) return b.id
    v = revision(graph, x.note, whileSame(prev, graph), b.base)
  } else if (x.op === 'question') {
    find(prev.graph, x.item)
    v = revision(
      prev.graph,
      local('Question for owner', 'Вопрос владельцу'),
      [...prev.questions, { id: uid(), item: x.item, author: actor, body: x.body }],
      b.base,
    )
  } else if (x.op === 'answer') {
    personal(a)
    const q = find(prev.questions, x.question)
    ensure(!q.answer, 'This question already has an answer')
    // An answer belongs to a wording of the item, and here is none.
    ensure(
      prev.graph.some((n) => n.id === q.item),
      'The item of this question was removed. The question comes back with it.',
      409,
    )
    v = revision(
      prev.graph,
      local('Owner reply', 'Ответ владельца'),
      prev.questions.map((t) => (t === q ? { ...t, answer: x.answer, answeredBy: actor } : t)),
      b.base,
    )
    if (q.from)
      announce(p, actor, {
        kind: 'answer',
        question: q.id,
        item: q.item,
        body: q.body,
        answer: x.answer,
      })
  } else {
    ensure(b.base !== base, 'The base is already up to date')
    const graph = merge(releaseGraph(p, b.base), [releaseGraph(p), prev.graph])
    v = revision(
      graph,
      local('Updated base to R', 'Обновлена основа до R') + base,
      updated(p, b.base, prev, graph),
    )
    b.base = base
  }
  b.versions.push(complete(p, v))
  // An edit goes on in the draft and leaves a candidate as it was reviewed. A
  // question about something in it, or a set aside branch, does hold it.
  for (const c of p.candidates) {
    const r = c.published ? undefined : c.refs.find((r) => r.id === b.id)
    if (!r) continue
    const replaced =
      x.op === 'answer'
        ? pinned(p, r).questions.some((q) => q.id === x.question && !q.answer && !waiting(c.graph)(q))
        : x.op === 'archive' || x.op === 'rebase'
    if (replaced || held(p, c, r)) c.stale = true
  }
  return done(b.id, b.name + ' · v' + b.versions.length + ' · ' + v.note)
}

// A question about a planned item is in several branches. An answer that was
// released with one of them holds in another for the same item.
type Asked = Pick<Revision, 'graph' | 'questions'>
function answeredIn(sources: Asked[], graph: Graph, questions: Question[]) {
  const asked = new Set(questions.flatMap((q) => (q.answer ? [] : [q.id])))
  if (!asked.size) return questions
  const items = new Map(graph.map((n) => [n.id, n]))
  const found = new Map<string, Question>()
  for (const from of sources) {
    const shared = from.questions.filter((q) => q.answer && asked.has(q.id))
    if (!shared.length) continue
    const old = new Map(from.graph.map((n) => [n.id, n]))
    for (const q of shared) {
      const item = items.get(q.item)
      if (item && equal(old.get(q.item), item)) found.set(q.id, q)
    }
  }
  return questions.map((q) => found.get(q.id) ?? q)
}
// What a release leaves open comes along, each question once.
function withKept(questions: Question[], kept: Question[]) {
  const all = new Map(questions.map((q) => [q.id, q]))
  for (const q of kept) if (!all.has(q.id)) all.set(q.id, q)
  return [...all.values()]
}
// The questions of a branch on a new base.
function updated(p: Project, base: number, prev: Revision, graph: Graph) {
  const sources = p.releases
    .slice(base)
    .map((r) => ({ graph: releaseGraph(p, r.num), questions: r.questions ?? [] }))
  return answeredIn(sources, graph, whileSame(prev, graph))
}
// A branch without later work is closed by the release. Otherwise it moves to the
// new release at once, so from here on it is a branch like any other.
function goOn(p: Project, c: Candidate, r: Reference, author: string, time: number) {
  const b = find(p.branches, r.id)
  const next = b.versions.length > r.rev ? remains(p, c, r, author) : undefined
  if (!next?.stays) {
    b.state = 'released'
    return
  }
  const { graph, questions } = next
  const base = p.releases.length
  const note = (!p.language || p.language === 'ru' ? 'Продолжение после R' : 'Goes on after R') + base
  b.base = base
  b.versions.push(complete(p, { base, graph, questions, note, author, time }))
}
// The semantic questions about a revision or a candidate, as they are asked now or,
// for a closed one, as they were answered.
export function semanticPlan(
  p: Project,
  subject: Reviewable & { base: number; graph: Graph },
  active: boolean,
) {
  return inspectionPlan(releaseGraph(p, subject.base), subject.graph, {
    language: p.language ?? 'ru',
    rubric: rubricOf(subject, active),
    closed: !active,
  })
}
export function blocked(p: Project, c: Candidate) {
  if (!(fresh(c) ? p.strict : c.strict) || c.signoff) return false
  return semanticReview(p, c, fresh(c)).status.needsReview
}
export function ready(p: Project, c: Candidate) {
  ensure(
    fresh(c) && c.base === p.releases.length && issuesOf(c, p).length === 0,
    'Candidate not ready or out of date',
    409,
  )
  ensure(
    c.refs.every((r) => find(p.branches, r.id).state === 'open') &&
      checks(p, c.refs, c.graph).length === 0,
    'Run checks again',
    409,
  )
  ensure(!blocked(p, c), 'The owner needs to review the semantic checks.', 409)
}
export function publish(p: Project, c: Candidate, a: Agent, intent: string, time: number) {
  personal(a)
  ready(p, c)
  const num = p.releases.length + 1
  const changed = changedIn(releaseGraph(p), c.graph)
  const questions = settle(p, c)
  c.published = num
  for (const other of p.candidates) if (!other.published) other.stale = true
  const r: Release = {
    num,
    candidate: c.id,
    time,
    owner: a.name,
    intent,
    mode: 'spec',
    ...(questions.length ? { questions: structuredClone(questions) } : {}),
  }
  p.releases.push(r)
  announce(p, a.name, { kind: 'release', release: num, changed }, time)
  // One question can be in several branches. About something planned or removed it can stay open.
  const waits = new Set(carried(p).map((q) => q.id))
  const told = new Set(p.news?.flatMap((n) => (n.kind === 'closed' ? [n.question] : [])))
  const asked = c.refs.flatMap((x) =>
    pinned(p, x).questions.filter((q) => q.from && !waits.has(q.id) && !told.has(q.id)),
  )
  for (const [question, { item }] of new Map(asked.map((q) => [q.id, q])))
    announce(p, a.name, { kind: 'closed', question, item, release: num }, time)
  for (const included of c.refs) goOn(p, c, included, a.name, time)
  logEvent(
    p,
    a.name,
    p.language === 'en'
      ? 'Released R' + num + ' · RC-' + c.num + ' · Specification only'
      : 'Выпущен R' + num + ' · RC-' + c.num + ' · Только спецификация',
  )
  return r
}
