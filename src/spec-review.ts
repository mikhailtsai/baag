// A version of the specification that the owner has sent to the executor before approving it, and
// what the executor has said about it. BAAG calls nobody and concludes nothing from a report.
import { z } from 'zod'
import { approvalOf, between, builtBefore, editions, editionOf, marksOf, nameOf } from './development.ts'
import { todos } from './fixes.ts'
import { gaps } from './gaps.ts'
import { diff, ensure, equal, id, uid, type Graph } from './graph.ts'
import { reviewBase } from './review.ts'
import {
  find,
  fresh,
  logEvent,
  releaseGraph,
  type Agent,
  type Candidate,
  type Project,
} from './workflow.ts'

export const reviewLimits = { findings: 200, bytes: 512 * 1024 }
export const findingLevels = ['serious', 'medium', 'small'] as const
export type FindingLevel = (typeof findingLevels)[number]
const text = (max: number) => z.string().trim().min(1).max(max)
const place = z.string().trim().min(1).max(800)
const finding = z
  .object({
    level: z.enum(findingLevels),
    // In the words of the executor, such as contradiction. BAAG concludes nothing from it.
    kind: text(90).optional(),
    title: text(300),
    // A model can name something that is not there. The finding stays, and BAAG says so.
    items: z.array(text(160)).max(60),
    quotes: z
      .array(
        z
          .object({
            from: place,
            text: text(4000),
            // The executor has not found these words where they should be.
            missing: z.literal(true).optional(),
          })
          .strict(),
      )
      .max(30)
      .default([]),
    what: text(6000),
    leadsTo: text(6000).optional(),
    proposal: text(6000).optional(),
  })
  .strict()
export type Finding = z.infer<typeof finding>
export const reviewReport = z.discriminatedUnion('op', [
  z.object({ op: z.literal('take'), review: id }).strict(),
  z
    .object({
      op: z.literal('report'),
      review: id,
      model: text(160),
      summary: text(6000),
      findings: z.array(finding).max(reviewLimits.findings),
      // Findings that did not fit into the report.
      more: z.number().int().positive().optional(),
      // What of the code was not read, in the words of the executor.
      unread: z.array(place).max(200).default([]),
    })
    .strict(),
  z
    .object({ op: z.literal('fail'), review: id, model: text(160).optional(), reason: text(4000) })
    .strict(),
])
export type ReviewReport = z.infer<typeof reviewReport>
type Content = Omit<Extract<ReviewReport, { op: 'report' }>, 'op' | 'review'>

const position = z.number().int().positive()
const note = text(2000).optional()
export const reviewRequest = z.union([
  z.object({ op: z.literal('send'), branch: id, revision: position, note }).strict(),
  z.object({ op: z.literal('send'), candidate: id, note }).strict(),
  z.object({ op: z.literal('withdraw'), review: id }).strict(),
])
export type ReviewRequest = z.infer<typeof reviewRequest>

// Exactly one version: a revision of a branch, or a candidate, whose text never changes.
export type Reviewed = { branch: string; revision: number } | { candidate: string }
export type SpecReview = {
  id: string
  at: Reviewed
  author: string
  sent: number
  note?: string
  // When the executor began. If it was interrupted, when it began again.
  taken?: number
  ended?: number
  withdrawn?: true
  failed?: string
  model?: string
  report?: Omit<Content, 'model'>
  // How many findings of each level there are, for the pages that do not show them.
  counts?: Record<FindingLevel, number>
}
export type ReviewState = 'waiting' | 'underway' | 'reported' | 'failed' | 'withdrawn'
export const reviewState = (r: SpecReview): ReviewState =>
  r.withdrawn
    ? 'withdrawn'
    : r.failed !== undefined
      ? 'failed'
      : r.report
        ? 'reported'
        : r.taken
          ? 'underway'
          : 'waiting'
const isOpen = (r: SpecReview) => !r.ended
// A project has at most one. It is always the last one that was sent.
export const openReview = (p: Project) => p.specReviews?.findLast(isOpen)

const local = (p: Project, en: string, ru: string) => (!p.language || p.language === 'ru' ? ru : en)
const versionOf = (p: Project, at: Reviewed) => {
  if ('candidate' in at) {
    const { graph, base, refs } = find(p.candidates, at.candidate)
    return { graph, base, refs }
  }
  const v = find(p.branches, at.branch).versions[at.revision - 1]
  ensure(v, 'Version not found', 404)
  return { graph: v.graph, base: v.base, refs: [{ id: at.branch, rev: at.revision }] }
}
const nameOfVersion = (p: Project, at: Reviewed) =>
  'candidate' in at
    ? 'RC-' + find(p.candidates, at.candidate).num
    : find(p.branches, at.branch).name + ' v' + at.revision

// Only the owner in the studio sends a version. It goes to the executor and its model as a whole.
export function requestReview(p: Project, a: Agent, x: ReviewRequest, now: number) {
  ensure(a.channel === 'web' && a.role === 'owner', 'Owner only', 403)
  const open = openReview(p)
  const end = (r: SpecReview) => Object.assign(r, { withdrawn: true, ended: now })
  if (x.op === 'withdraw') {
    const r = find(p.specReviews ?? [], x.review)
    if (r.withdrawn) return r.id
    ensure(isOpen(r), 'This review has ended already. Refresh the page.', 409)
    end(r)
    logEvent(
      p,
      a.name,
      local(p, 'Review withdrawn', 'Запрос ревью отозван') + ' · ' + nameOfVersion(p, r.at),
    )
    return r.id
  }
  const at: Reviewed =
    'candidate' in x ? { candidate: x.candidate } : { branch: x.branch, revision: x.revision }
  if ('candidate' in at)
    ensure(
      fresh(find(p.candidates, at.candidate)),
      'This candidate can no longer be approved. Send the latest one or its branch.',
      409,
    )
  else {
    const b = find(p.branches, at.branch)
    ensure(b.state === 'open', 'This branch is closed', 409)
    ensure(
      b.versions.length === at.revision,
      'The branch was edited meanwhile, so nothing was sent. Look at the newer version.',
      409,
    )
  }
  ensure(versionOf(p, at).graph.length, 'There is nothing to review yet')
  if (open && equal(open.at, at)) return open.id
  if (open) end(open)
  const r: SpecReview = { id: uid(), at, author: a.name, sent: now, ...(x.note && { note: x.note }) }
  p.specReviews = [...(p.specReviews ?? []), r]
  logEvent(p, a.name, local(p, 'Sent for review', 'Отправлена на ревью') + ' · ' + nameOfVersion(p, at))
  return r.id
}

// After a recovery nobody gets a version that was sent before it. The owner decides anew.
export function closeReview(p: Project, now = Date.now()) {
  const open = openReview(p)
  if (open) Object.assign(open, { withdrawn: true, ended: now })
}

const contentOf = ({ report, model, failed }: SpecReview) =>
  report ? { ...report, model } : { reason: failed, ...(model && { model }) }
// What the executor says about a request. The same report again changes nothing.
export function acceptReview(p: Project, a: Agent, x: ReviewReport, now: number) {
  ensure(a.works, 'This needs a connection for work', 403)
  const { op, review, ...content } = x
  // One that was never sent and one of another project look the same.
  const r = p.specReviews?.find((r) => r.id === review)
  ensure(r, 'There is no such request for a review', 404)
  ensure(!r.withdrawn, 'This request for a review was withdrawn', 409)
  if (r.ended) {
    ensure(
      op !== 'take' && equal(contentOf(r), JSON.parse(JSON.stringify(content))),
      'This request already has another report',
      409,
    )
    return
  }
  if (op === 'take') {
    r.taken = now
    return
  }
  ensure(
    Buffer.byteLength(JSON.stringify(content)) <= reviewLimits.bytes,
    'The report of a review can have up to 512 KiB',
    413,
  )
  r.taken ??= now
  r.ended = now
  if (x.op === 'fail') {
    r.failed = x.reason
    if (x.model) r.model = x.model
  } else {
    const { op: _, review: __, model, ...report } = x
    r.model = model
    r.report = report
    r.counts = { serious: 0, medium: 0, small: 0 }
    for (const f of report.findings) r.counts[f.level]++
  }
  logEvent(
    p,
    a.label ? a.name + ' · ' + a.label : a.name,
    (r.report
      ? local(p, 'Review is ready', 'Ревью готово')
      : local(p, 'Review has failed', 'Ревью не удалось')) +
      ' · ' +
      nameOfVersion(p, r.at),
  )
}

// For the executor, without the text. Of anything that is not open it learns nothing.
export function handedReview(p: Project, review?: string) {
  const r = openReview(p)
  if (review !== undefined) ensure(r?.id === review, 'There is no such request for a review', 404)
  if (!r) return
  return {
    review: r.id,
    ...r.at,
    name: nameOfVersion(p, r.at),
    sent: r.sent,
    ...(r.note && { note: r.note }),
    ...(r.taken && { taken: r.taken }),
  }
}
// The same with everything that a reader needs, as one file.
export function reviewFile(p: Project, review: string) {
  const request = handedReview(p, review)!
  const { graph, base } = versionOf(p, openReview(p)!.at)
  const last = editions(p.releases).at(-1)
  const release = last ? builtBefore(p, last.release + 1) : 0
  const num = release ? approvalOf(p, release) : 0
  const {
    version: _,
    time: __,
    ...running
  } = (release && p.development?.[release]?.implemented) || {
    edition: 1,
    time: 0,
  }
  return {
    format: 'baag-review-1' as const,
    project: { id: p.id, name: p.name, language: p.language ?? 'ru' },
    request,
    // The release whose code the product runs, and how its version file names it.
    implemented: release
      ? { ...running, release, name: nameOf(editionOf(p, num)), marks: marksOf(p, num) }
      : null,
    base: base ? nameOf(editionOf(p, base)) : null,
    // Without a release everything is new, also in a first version that began with an imported text.
    changed: diff(base ? releaseGraph(p, base) : [], graph).map(({ id, kind, from, to }) => ({
      id,
      change: kind.toLowerCase() as 'added' | 'changed' | 'removed',
      title: (to ?? from)!.title,
    })),
    // Approved and not in the code yet, so its absence there is no contradiction.
    unbuilt:
      num < base
        ? between(num ? releaseGraph(p, num) : [], releaseGraph(p, base)).map(({ change, item }) => ({
            id: item.id,
            change,
          }))
        : [],
    gaps: todos(gaps(graph), graph).map(({ id, other, message, accepted }) => ({
      id,
      other,
      message,
      accepted,
    })),
    graph,
  }
}

export type ReviewSubject = { branch: string } | { candidate: string }
const sameText = (a: Graph, b: Graph) => a === b || !diff(a, b).length
// A candidate of one branch has the text of that branch, so a review of the one is about the
// other too. With several branches it is about the candidate alone.
const branchOf = (p: Project, at: Reviewed) => {
  if ('branch' in at) return at.branch
  const { refs } = find(p.candidates, at.candidate)
  return refs.length === 1 ? refs[0].id : undefined
}
const belongs = (p: Project, r: SpecReview, c: Candidate) => {
  if ('candidate' in r.at && r.at.candidate === c.id) return true
  const branch = branchOf(p, r.at)
  return c.refs.some((x) => x.id === branch) && sameText(versionOf(p, r.at).graph, c.graph)
}
// All reviews of a branch or a candidate, the last one first.
export function reviewsOf(p: Project, of: ReviewSubject): SpecReview[] {
  const all = (p.specReviews ?? []).toReversed()
  if ('branch' in of) {
    find(p.branches, of.branch)
    return all.filter((r) => branchOf(p, r.at) === of.branch)
  }
  const c = find(p.candidates, of.candidate)
  return all.filter((r) => belongs(p, r, c))
}
// The text with which a report is compared: what the branch or the candidate has now.
const present = (p: Project, r: SpecReview, of?: ReviewSubject) =>
  of && 'candidate' in of
    ? find(p.candidates, of.candidate).graph
    : of || 'branch' in r.at
      ? find(p.branches, of ? of.branch : (r.at as { branch: string }).branch).versions.at(-1)!.graph
      : versionOf(p, r.at).graph
export function reviewBrief(p: Project, r: SpecReview, of?: ReviewSubject) {
  return {
    review: r.id,
    state: reviewState(r),
    ...r.at,
    name: nameOfVersion(p, r.at),
    by: r.author,
    sent: r.sent,
    ...(r.note && { note: r.note }),
    ...(r.taken && { taken: r.taken }),
    ...(r.ended && { ended: r.ended }),
    ...(r.model && { model: r.model }),
    ...(r.failed !== undefined && { reason: r.failed }),
    ...(r.counts && { counts: r.counts }),
    outOfDate: !sameText(versionOf(p, r.at).graph, present(p, r, of)),
  }
}
export type ReviewBrief = ReturnType<typeof reviewBrief>
// The report as the executor wrote it, and what BAAG knows about the items that it names.
export function reviewDetails(p: Project, r: SpecReview, of?: ReviewSubject) {
  ensure(r.report, 'This review has no report', 404)
  const { graph, base, refs } = versionOf(p, r.at)
  const now = present(p, r, of)
  const before = reviewBase(p, { base, refs }).graph
  const kinds = (from: Graph, to: Graph) =>
    new Map(
      diff(from, to).map((c) => [c.id, c.kind.toLowerCase() as 'added' | 'changed' | 'removed'] as const),
    )
  const changed = kinds(before, graph)
  const since = kinds(graph, now)
  const known = new Map([...before, ...now, ...graph].map((n) => [n.id, n]))
  const { findings, summary, more, unread } = r.report
  const rank = (f: Finding) => findingLevels.indexOf(f.level)
  return {
    summary,
    ...(more && { more }),
    unread,
    findings: findings
      .map((f, i) => ({ number: i + 1, ...f }))
      .sort((a, b) => rank(a) - rank(b) || a.number - b.number)
      .map(({ items, ...f }) => ({
        ...f,
        items: items.map((id) => {
          const n = known.get(id)
          return {
            id,
            ...(n ? { title: n.title, kind: n.kind } : { unknown: true as const }),
            // In the version that was read, compared with the release it is based on.
            ...(changed.has(id) && { change: changed.get(id)! }),
            // Since the version was read.
            ...(since.has(id) && { since: since.get(id)! }),
          }
        }),
      })),
  }
}
export type ReviewDetails = ReturnType<typeof reviewDetails>

// The project for its other pages, which do not show the findings.
export function withoutFindings(p: Project): Project {
  if (!p.specReviews) return p
  return {
    ...p,
    specReviews: p.specReviews.map((r) =>
      r.report ? { ...r, report: { ...r.report, findings: [], unread: [] } } : r,
    ),
  }
}
