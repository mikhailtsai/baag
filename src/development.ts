import { z } from 'zod'
import { ensure, equal, id, Problem, title, uid, type Graph, type Item, type Kind } from './graph.ts'
import { logEvent, releaseGraph, type Agent, type Project, type Release } from './workflow.ts'
import {
  breakOff,
  isOpen,
  keepRuns,
  keepScheme,
  runsReport,
  schemeReport,
  type Run,
  type Scheme,
} from './progress.ts'
import type { runningVersion, VersionManifest } from './version.ts'

// Releases are built strictly one after another. The latest one is in development
// until the product names it. It gets a next edition if it is blocked and reworked in itself, or
// as long as nobody has reported about it.

// A release is one number for people and agents. Each approval of it that did not
// lead to a product is an edition. `num` stays the number of the approval, on which
// the bases of drafts and candidates rest.
export type Edition = { release: number; edition: number }
export const nameOf = ({ release, edition }: Edition) =>
  'R' + release + (edition > 1 ? '.' + edition : '')
export function editions(releases: Pick<Release, 'rework'>[]): Edition[] {
  const all: Edition[] = []
  for (const r of releases) {
    const last = all.at(-1)
    all.push(
      r.rework && last
        ? { release: last.release, edition: last.edition + 1 }
        : { release: (last?.release ?? 0) + 1, edition: 1 },
    )
  }
  return all
}
export const editionOf = (p: Project, num: number) => editions(p.releases)[num - 1]
export const releaseName = (p: Project, num: number) => (num ? nameOf(editionOf(p, num)) : 'R0')
// The approval behind a public number. Without an edition it is the latest one.
export function approvalOf(p: Project, release: number, edition?: number) {
  const num = editions(p.releases).findLastIndex(
    (e) => e.release === release && (!edition || e.edition === edition),
  )
  ensure(num >= 0, 'Release not found', 404)
  return num + 1
}

const place = title.max(120)
export const taskStates = ['planned', 'working', 'checking', 'done', 'dropped'] as const
export type Task = {
  number: number
  title: string
  text: string
  items: string[]
  after?: number[]
  // It touches money, access or the deletion of data, so it is checked twice.
  careful?: true
  state: (typeof taskStates)[number]
  note?: string
  version?: string
  // Of the release: for a done task when its version was named last, which says nothing about what
  // the owner corrected since, and for any other one when it was reported last. A done task from
  // before this was kept has none: that is the first one.
  edition?: number
  // The items for which no version was named since the task was done: those that a done task got or
  // gave away later, and all of one that was opened again, also if it has them no more. A task that
  // was never done has no such list.
  unproven?: string[]
  // Rises when the task says something else, or is opened, finished or dropped, so that a report
  // about an earlier state of it can be told. The progress in between does not count. One from
  // before this was counted has none, which is the first.
  rev?: number
  time: number
  author: string
}
// What the executor says that it does now, in its own words. BAAG knows no steps and no roles.
export type Active = {
  step: string
  role?: string
  // The program that works, such as the name of a model.
  program?: string
  task?: number
  note?: string
  since: number
  time: number
  author: string
}
// What the executor said about its work, by its single step or by a run.
export type Said = {
  title?: string
  who?: string
  program?: string
  task?: number
  // Its words: the note of the step or the result of the run. A block of an earlier version has none.
  note?: string
  time: number
}
export type Block = {
  edition: number
  // Empty if the owner has stopped the release and gave none.
  reason: string
  items?: string[]
  // The owner has stopped it in the studio. The author does not say this, because a connection has the
  // name of its person too.
  stopped?: true
  // What the last report about the work said in this sending: its runs, and the step that still held.
  // One that an earlier version stored does not have it.
  said?: Said[]
  author: string
  time: number
}
// What a check has found, in words. It stays readable after the task is done.
export type Found = {
  edition: number
  // Without a task it is about the whole release.
  task?: number
  // The items that this task had in BAAG when the finding arrived, also if there were none. One that
  // an earlier version stored does not have them.
  items?: string[]
  // How serious it is, in the words of the executor. BAAG shows it and concludes nothing from it.
  level?: string
  // The executor went on although it was found. Without this the work was sent back.
  stops?: false
  text: string
  author: string
  time: number
}
export type Sent = {
  edition: number
  time: number
  author: string
  note?: string
  // Tells this handover from every other one, in any project and after any restore. One from
  // before marks existed has none and never gets one.
  mark?: string
  // Whether a report about it was accepted. One that an earlier version stored does not say it.
  reported?: boolean
  // What the last step or runs report about it said, for a block. Only the present one has it, and
  // one that an earlier version stored has it since the next such report.
  said?: Said[]
  // Only of one that is over: whether a block has ended it, because the clock can be set back. One
  // that an earlier version stored does not say it.
  blocked?: boolean
}
export type Development = {
  // When this edition was given to the executor. Without it nothing starts.
  sent?: Sent
  // All the times before, with the notes of the owner and their marks.
  earlier?: Sent[]
  blocked?: Block
  blocks: Block[]
  findings?: Found[]
  // How many of each were left out, because only the latest are kept. Earlier versions left out
  // sendings too.
  older?: { blocks?: number; findings?: number; earlier?: number; runs?: number }
  tasks: Task[]
  active?: Active
  // How the executor works and what it did, if it shows that.
  scheme?: Scheme
  runs?: Run[]
  // How often the work took each link of the scheme, also in runs that are not kept any more.
  taken?: Record<string, number>
  // The first reading that named this release. It never changes back.
  implemented?: { edition: number; time: number; version?: string; commit?: string }
}
export type State = 'idle' | 'development' | 'blocked' | 'implemented'
export const silentAfter = 6 * 3600000
const limits = { tasks: 500, bytes: 4 * 2 ** 20, blocks: 100, findings: 100 }

const local = (p: Project, en: string, ru: string) => (!p.language || p.language === 'ru' ? ru : en)
const recordOf = (p: Project, release: number): Development =>
  p.development?.[release] ?? { blocks: [], tasks: [] }
function edit(p: Project, release: number) {
  p.development ??= {}
  return (p.development[release] ??= { blocks: [], tasks: [] })
}
export function releaseState(p: Project, release: number): State {
  const d = recordOf(p, release)
  return d.implemented ? 'implemented' : d.blocked ? 'blocked' : d.sent ? 'development' : 'idle'
}
const latest = (p: Project) => editions(p.releases).at(-1)
// Whether the work on the present sending has begun, as far as BAAG knows. Only for a sending
// without a note about it the times decide.
function wasReported({ sent, tasks, active, scheme, runs = [], findings = [] }: Development) {
  if (!sent) return false
  const said = [...tasks, ...runs, ...findings, ...(active ? [active] : []), ...(scheme ? [scheme] : [])]
  return sent.reported ?? said.some((x) => x.time >= sent.time)
}
// The edition in development that an approval would replace, because nobody has reported about it.
export function replaceable(p: Project) {
  const last = latest(p)
  if (!last || releaseState(p, last.release) !== 'development') return
  return wasReported(recordOf(p, last.release)) ? undefined : nameOf(last)
}
// What tells the present handover from every other one. There is only one of the two, so nobody
// has to choose.
const handover = ({ sent }: Development): { mark?: string; attempt?: number } =>
  sent?.mark ? { mark: sent.mark } : sent ? { attempt: sent.time } : {}
// How the latest release is now. A confirmation keeps it, and the approval counts only for the same.
export function standing(p: Project) {
  const last = latest(p)
  if (!last) return null
  const d = recordOf(p, last.release)
  const state = releaseState(p, last.release)
  return { ...last, state, ...handover(d), ...(state === 'development' && { reported: wasReported(d) }) }
}
// The marks of one approval: first those that came with a transfer, then those of its sendings
// here from the first to the last.
export function marksOf(p: Project, num: number): string[] {
  const { release, edition } = editionOf(p, num)
  const { earlier = [], sent } = recordOf(p, release)
  const here = [...earlier, ...(sent ? [sent] : [])].filter((s) => s.edition === edition)
  return [...(p.releases[num - 1].marks ?? []), ...here.flatMap((s) => s.mark ?? [])]
}

// What an approval would do now, by rule DV1.
export type Next = Edition & {
  wait?:
    | { reason: 'development' | 'ahead'; release: string }
    // There is no version address, or no fresh answer from it.
    | { reason: 'unset' | 'unread' }
}
type Named = Pick<VersionManifest, 'release' | 'edition' | 'mark'>
// The only proof that the product runs an approval: its release, its edition and one of its marks.
// One without marks was sent before they existed, or never, so the manifest names none either.
export function proves(p: Project, num: number, seen: Named) {
  const known = num ? editionOf(p, num) : undefined
  if (!known || seen.release !== known.release || (seen.edition ?? 1) !== known.edition) return false
  const marks = marksOf(p, num)
  return seen.mark === undefined ? !marks.length : marks.includes(seen.mark)
}
// What the studio knows about the running product. Without it only the releases count.
export type Reading = {
  state: ReturnType<typeof runningVersion>['state']
  failed: boolean
  // A release was ever named, also at an earlier address.
  answered?: boolean
  seen?: Named
}
// The product can already name a number that this project gives away only now, because the
// project was restored or the address is new. Only a fresh answer rules that out.
function unknown(p: Project, target: Edition, r: Reading) {
  if (r.state === 'running') return
  // A new product has nothing to answer with before its first release is built.
  const first = target.release === 1 && p.importedThrough === undefined && !r.seen && !r.answered
  if (first && (r.state === 'unset' || r.failed)) return
  return r.state === 'unset' ? ('unset' as const) : ('unread' as const)
}
export function next(p: Project, reading?: Reading): Next {
  const last = latest(p)
  const state = last && releaseState(p, last.release)
  const begun = state === 'development' && !replaceable(p)
  const target: Edition =
    !last || state === 'implemented' || begun || p.releases.at(-1)!.imported
      ? { release: (last?.release ?? 0) + 1, edition: 1 }
      : { release: last.release, edition: last.edition + 1 }
  if (begun) return { ...target, wait: { release: nameOf(last!), reason: 'development' } }
  const reason = reading && unknown(p, target, reading)
  if (reason) return { ...target, wait: { reason } }
  const seen = reading?.seen
  // The product names a release that was never approved here, for example after a
  // restore from an old copy. The same number would be given twice, whatever mark it has there.
  const named = seen?.release && { release: seen.release, edition: seen.edition ?? 1 }
  if (
    named &&
    (named.release > target.release ||
      (named.release === target.release && named.edition >= target.edition))
  )
    return { ...target, wait: { release: nameOf(named), reason: 'ahead' } }
  return target
}
function refuse({ wait }: Next) {
  if (!wait) return
  if (wait.reason === 'development')
    throw new Problem(
      wait.release + ' is in development. The next release waits until the product reports it.',
      409,
    )
  if (wait.reason === 'ahead')
    throw new Problem(
      'The product already names ' +
        wait.release +
        ', which was not approved here. Correct its manifest or the version address first.',
      409,
    )
  throw new Problem(
    wait.reason === 'unset'
      ? 'Set the version address first. Without it BAAG cannot learn which release the product runs.'
      : 'There is no fresh answer from the version address yet. BAAG reads it about once a minute.',
    409,
  )
}
export function mayApprove(p: Project, reading?: Reading) {
  const found = next(p, reading)
  refuse(found)
  return found
}
const saidByStep = ({ step, role, program, task, note, time }: Active): Said => ({
  title: step,
  ...(role && { who: role }),
  ...(program && { program }),
  ...(task && { task }),
  ...(note && { note }),
  time,
})
// With the title that its node has at this moment.
function saidByRun(
  { scheme }: Development,
  { node: id, program, task, result, time, ...run }: Run,
): Said {
  const node = scheme?.nodes.find((n) => n.id === id)
  const who = run.who ?? node?.who
  return {
    ...(node && { title: node.title }),
    ...(who && { who }),
    ...(program && { program }),
    ...(task && { task }),
    ...(result && { note: result }),
    time,
  }
}
// Only for a sending that an earlier version stored: what is there, by its time. Only BAAG calls a
// run broken, and only those of an earlier sending are that by now.
function saidBefore(d: Development): Said[] {
  const runs = (d.runs ?? []).filter((r) => r.state !== 'broken' && r.time >= d.sent!.time)
  const latest = Math.max(...runs.map((r) => r.time))
  const said = runs.filter((r) => r.time === latest).map((r) => saidByRun(d, r))
  return [...said, ...(d.active ? [saidByStep(d.active)] : [])].toSorted((a, b) => b.time - a.time)
}
// Ends the work on the present sending, whoever decides it.
function block(p: Project, release: number, by: Omit<Block, 'said'>) {
  const d = edit(p, release)
  // Read first, because the step and the open runs end here.
  const said = d.sent!.said ?? saidBefore(d)
  d.blocked = { ...by, ...(said.length && { said }) }
  d.blocks = keep(d, 'blocks', [...d.blocks, d.blocked])
  delete d.active
  breakOff(d, by.time)
  const what = by.stopped
    ? local(p, 'Stopped by the owner', 'Остановлен владельцем')
    : local(p, 'Blocked', 'Заблокирован')
  logEvent(p, by.author, what + ' · ' + nameOf({ release, edition: by.edition }))
}
// Nobody builds the release any more, for example after a recovery. The owner decides anew.
export function halt(p: Project, time = Date.now()) {
  for (const d of Object.values(p.development ?? {})) {
    if (d.implemented) continue
    // A blocked one keeps its reason and also waits for the owner.
    if (!d.blocked) keepSent(d)
    delete d.active
    breakOff(d, time)
  }
}
// Keeps the latest ones and counts the others, so that nobody takes the list for all of them.
function keep<T>(d: Development, name: 'blocks' | 'findings', all: T[]) {
  const max = limits[name]
  if (all.length > max) d.older = { ...d.older, [name]: (d.older?.[name] ?? 0) + all.length - max }
  return all.slice(-max)
}
function keepSent(d: Development) {
  if (d.sent) {
    const { said: _, ...sent } = d.sent
    d.earlier = [...(d.earlier ?? []), { ...sent, blocked: !!d.blocked }]
  }
  delete d.sent
}
// An approved release goes into development at once.
export function begin(p: Project, author: string, time: number) {
  const { release, edition } = latest(p)!
  const d = edit(p, release)
  keepSent(d)
  // Each sending has a time of its own. Only here it gets its mark, which reports name.
  d.sent = {
    edition,
    time: Math.max(time, (d.earlier?.at(-1)?.time ?? 0) + 1),
    author,
    mark: uid(),
    reported: false,
    said: [],
  }
  delete d.blocked
  delete d.active
  breakOff(d, time)
}
// The handover that the owner has read about, as the page shows it: by its mark, or by its
// attempt if it was sent before marks existed. A release that was never sent has neither.
const asRead = {
  release: z.number().int().positive(),
  edition: z.number().int().positive(),
  mark: z.string().optional(),
  attempt: z.number().int().positive().optional(),
}
const words = z.string().trim().min(1).max(4000)
export const sending = z.object({ ...asRead, note: words.optional() }).strict()
export const stopping = z.object({ ...asRead, reason: words.optional() }).strict()
// Why the latest release cannot be sent as it is, although its state allows it.
export function sendingWait(p: Project, reading?: Reading) {
  const last = latest(p)
  if (!last) return
  if (!reading) return
  // This number was given away before, so the product can name it also in a new project.
  // Without an address nobody would notice.
  if (reading.state === 'unset') return 'unset' as const
  const reason = unknown(p, last, reading)
  if (reason) return reason
  // The product names a later one that was never approved here, so a next edition is refused too.
  if (next(p, reading).wait?.reason === 'ahead') return 'ahead' as const
  // It is already published. The same number and edition without a mark of this one is something
  // else, and the new sending gets a mark of its own. If the owner has stopped it, nothing was wrong
  // with it, and the next reading after the sending makes it implemented if the product names one of
  // its marks. One from before marks existed gets its first mark only with this sending.
  const { blocked } = recordOf(p, last.release)
  if (!blocked?.stopped && reading.seen && proves(p, p.releases.length, reading.seen))
    return 'named' as const
}
// The owner sends the latest release as it is: a blocked one again, or one that was
// approved before BAAG handed releases over by itself.
export function send(
  p: Project,
  a: Agent,
  x: z.infer<typeof sending>,
  time = Date.now(),
  reading?: Reading,
) {
  ensure(a.channel === 'web' && a.role === 'owner', 'Owner only', 403)
  const last = latest(p)
  ensure(
    last?.release === x.release && last.edition === x.edition,
    'Another release is the latest one now. Refresh the page.',
    409,
  )
  // A block belongs to its handover, and the next one can have another reason. So an answer to an
  // earlier one, that comes late or once more, decides nothing about it.
  const { mark, attempt } = handover(recordOf(p, x.release))
  ensure(
    x.mark === mark && x.attempt === attempt,
    'This release was sent again since you read it. Refresh the page and read its present state.',
    409,
  )
  const state = releaseState(p, x.release)
  ensure(
    state === 'blocked' || (state === 'idle' && !p.releases.at(-1)!.imported),
    'Only a blocked release, or one that was never sent, can be sent',
    409,
  )
  const reason = sendingWait(p, reading)
  if (reason === 'ahead') refuse(next(p, reading))
  else if (reason && reason !== 'named') refuse({ ...last, wait: { reason } })
  ensure(
    !reason,
    'The product already names this release. Correct its manifest, or approve a next edition.',
    409,
  )
  begin(p, a.name, time)
  if (x.note) edit(p, x.release).sent!.note = x.note
  logEvent(p, a.name, local(p, 'Sent to development', 'Отправлен в разработку') + ' · ' + nameOf(last))
}
// The owner stops the release in development, and only the sending that the page showed.
export function stop(p: Project, a: Agent, x: z.infer<typeof stopping>, time = Date.now()) {
  ensure(a.channel === 'web' && a.role === 'owner', 'Owner only', 403)
  const last = latest(p)
  const { mark, attempt } = handover(recordOf(p, x.release))
  ensure(
    last?.release === x.release &&
      last.edition === x.edition &&
      releaseState(p, x.release) === 'development' &&
      x.mark === mark &&
      x.attempt === attempt,
    'Nothing was stopped, because this release was implemented, blocked or sent again since you read it. Refresh the page and read its present state.',
    409,
  )
  const { edition, reason = '' } = x
  block(p, x.release, { edition, reason, stopped: true, author: a.name, time })
}

// Notes for the author do not change what the product must do.
function meaning(n: Item) {
  const { accepted: _, source: __, context: ___, notes: ____, later: _____, ...rest } = n
  return rest
}
export const sameMeaning = (a?: Item, b?: Item) => !!a && !!b && equal(meaning(a), meaning(b))

export type Change = { change: 'added' | 'changed' | 'removed'; item: Item; before?: Item }
// Something planned is not in the product and does not have to be. So a new Planned
// mark takes an item out, and removing the mark brings it in.
export function between(before: Graph, after: Graph): Change[] {
  const old = new Map(before.filter((n) => !n.later).map((n) => [n.id, n]))
  const found: Change[] = []
  for (const item of after) {
    if (item.later) continue
    const was = old.get(item.id)
    old.delete(item.id)
    if (!was) found.push({ change: 'added', item })
    else if (!sameMeaning(was, item)) found.push({ change: 'changed', item, before: was })
  }
  for (const item of old.values()) found.push({ change: 'removed', item })
  return found
}
// The last implemented release before this one. Zero means that nothing was built.
export function builtBefore(p: Project, release: number) {
  for (let n = release - 1; n > 0; n--) if (releaseState(p, n) === 'implemented') return n
  return 0
}
export type Rework = Pick<Item, 'id' | 'kind' | 'title'> & {
  edition: number
  change: Change['change']
}
export function reworked(p: Project, release: number, until = Infinity) {
  const all = editions(p.releases)
  const found = new Map<string, Rework>()
  for (const [i, e] of all.entries())
    if (e.release === release && e.edition > 1 && e.edition <= until)
      for (const { change, item } of between(releaseGraph(p, i), releaseGraph(p, i + 1))) {
        const { id, kind, title } = item
        found.set(id, { id, kind, title, change, edition: e.edition })
      }
  return [...found.values()]
}
export function difference(
  p: Project,
  release: number,
  since = builtBefore(p, release),
  edition?: number,
) {
  const num = approvalOf(p, release, edition)
  const graph = releaseGraph(p, num)
  const from = since && approvalOf(p, since)
  return {
    since: since || null,
    // The name of the approval whose text it is counted from.
    ...(from && { sinceName: releaseName(p, from) }),
    changes: between(from ? releaseGraph(p, from) : [], graph),
    // What the owner corrected in the next editions up to this one, and in which one last.
    reworked: reworked(p, release, edition),
    planned: graph.flatMap((n) => (n.later ? [n.id] : [])),
  }
}
// Examples, terms and actors explain. These have to exist in the product.
const built: Kind[] = ['step', 'rule', 'constraint', 'screen', 'object', 'exchange']
// The edition whose text of an item a task covers. Zero is none. One that was never done is a plan
// and is built from the latest text.
const builtFor = (t: Pick<Task, 'state' | 'edition' | 'unproven'>, item: string) =>
  t.unproven?.includes(item) ? 0 : t.state === 'done' ? (t.edition ?? 1) : Infinity
export function uncovered(changes: Change[], tasks: Task[], reworked: Rework[] = []) {
  // The edition whose text a task of the item knows.
  const known = new Map<string, number>()
  // What is not proven can be in the product all the same, also if its task was dropped or has it no
  // more. A plan that was dropped has built nothing.
  for (const t of tasks)
    for (const i of [...(t.state === 'dropped' ? [] : t.items), ...(t.unproven ?? [])])
      known.set(i, Math.max(known.get(i) ?? 0, builtFor(t, i)))
  const needed = new Map(
    changes.map(({ item: { id, kind } }) => [id, { id, kind, edition: 1 as number }] as const),
  )
  // Also what a next edition took back, because an earlier task can have built it.
  for (const { id, kind, edition } of reworked)
    if (needed.has(id) || known.has(id)) needed.set(id, { id, kind, edition })
  return [...needed.values()].flatMap(({ id, kind, edition }) =>
    built.includes(kind) && (known.get(id) ?? 0) < edition ? [id] : [],
  )
}

const number = z.number().int().min(1).max(limits.tasks)
const about = {
  release: z.number().int().positive(),
  edition: z.number().int().positive(),
  // Which sending the report was written for, as `development` names it: by its mark, or by its
  // attempt if it was sent before marks existed. The mark has no rule of its own, so that every
  // wrong one is refused by accept(), which says to read the release again.
  mark: z.string().optional(),
  attempt: z.number().int().positive().optional(),
}
export const report = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('tasks'),
      ...about,
      tasks: z
        .array(
          z
            .object({
              number,
              title: title.optional(),
              text: z.string().trim().min(1).max(20000).optional(),
              items: z.array(id).max(500).optional(),
              after: z.array(number).max(50).optional(),
              careful: z.boolean().optional(),
              state: z.enum(taskStates).optional(),
              note: z.string().trim().max(4000).optional(),
              version: place.optional(),
              // The state of the task that the report was written for, as `development` names it.
              // Zero is a task that is not there yet.
              rev: z.number().int().min(0).optional(),
            })
            .strict(),
        )
        .min(1)
        .max(limits.tasks),
    })
    .strict(),
  z
    .object({
      op: z.literal('step'),
      ...about,
      step: title,
      role: place.optional(),
      program: place.optional(),
      task: number.optional(),
      note: z.string().trim().min(1).max(1200).optional(),
    })
    .strict(),
  z.object({ op: z.literal('scheme'), ...about, ...schemeReport }).strict(),
  z.object({ op: z.literal('runs'), ...about, ...runsReport }).strict(),
  z
    .object({
      op: z.literal('finding'),
      ...about,
      task: number.optional(),
      level: z.string().trim().min(1).max(90).optional(),
      stops: z.boolean().optional(),
      text: z.string().trim().min(1).max(4000),
    })
    .strict(),
  z
    .object({
      op: z.literal('block'),
      ...about,
      reason: z.string().trim().min(1).max(4000),
      items: z.array(id).max(100).optional(),
    })
    .strict(),
])
export type WorkReport = z.infer<typeof report>

const revOf = (t?: Task) => (t ? (t.rev ?? 1) : 0)
const ended = (state: Task['state']) => state === 'done' || state === 'dropped'
// Whether it is another task now for somebody who works on it, and not only further.
function another(before: Task, now: Omit<Task, 'time' | 'author'>) {
  const { title, text, items, after = [], version } = before
  const goesOn = !ended(before.state) && (now.state === 'working' || now.state === 'checking')
  return (
    !equal(
      [title, text, items, after, version],
      [now.title, now.text, now.items, now.after ?? [], now.version],
    ) ||
    (before.state !== now.state && !goesOn)
  )
}

// Why a report is not about the release as it is in development now.
function outdated(p: Project, x: WorkReport) {
  const last = latest(p)
  if (!last) return 'No releases yet'
  const name = nameOf(last)
  const state = releaseState(p, last.release)
  if (last.release !== x.release || last.edition !== x.edition || state === 'idle')
    return state === 'development' ? name + ' is in development now' : 'Nothing is in development'
  if (state === 'blocked') return name + ' is blocked until the owner decides'
  if (state === 'implemented') return name + ' is implemented'
  // The same edition can be sent again after a block, and a restored studio can give its number
  // to another text. A report that was written for another sending says nothing about this one.
  const { mark, time } = recordOf(p, last.release).sent!
  if (x.mark !== mark)
    return !mark
      ? name + ' has no mark, but the report names one'
      : x.mark === undefined
        ? 'The report does not name the mark of ' + name
        : 'The report names another mark than ' + name
  if (!mark && x.attempt && x.attempt !== time) return name + ' was sent again since'
}
export function accept(p: Project, a: Agent, x: WorkReport, time = Date.now()) {
  ensure(a.works, 'This needs a connection for work', 403)
  // Whoever is refused here works from an old answer. So each of these says what to do.
  const why = outdated(p, x)
  ensure(!why, why + '. Read the release again with development.', 409)
  const d = edit(p, x.release)
  const author = a.name + (a.label ? ' · ' + a.label : '')
  const { changes, reworked } = difference(p, x.release)
  const known = new Set([
    ...releaseGraph(p).map((n) => n.id),
    ...changes.map(({ item }) => item.id),
    ...reworked.map((r) => r.id),
  ])
  const exist = (items: string[] = []) => {
    const lost = items.find((i) => !known.has(i))
    ensure(!lost, 'This release has no item ' + lost, 404)
  }
  const has = (n?: number) =>
    ensure(!n || d.tasks.some((t) => t.number === n), 'There is no task ' + n, 404)
  if (x.op === 'tasks') {
    ensure(new Set(x.tasks.map((t) => t.number)).size === x.tasks.length, 'A task is there twice')
    const tasks = new Map(d.tasks.map((t) => [t.number, t]))
    const corrected = new Map(reworked.map((r) => [r.id, r.edition]))
    for (const { careful, rev, ...sent } of x.tasks) {
      const present = tasks.get(sent.number)
      ensure(
        rev === undefined || rev === revOf(present),
        'Task ' +
          sent.number +
          ' was changed since you read it, so nothing was written. Read the release again with development.',
        409,
      )
      const { careful: was, version, edition, unproven, rev: _, ...before }: Partial<Task> = present ?? {}
      const { version: named, ...merged } = { state: 'planned' as const, ...before, ...sent }
      const { title, text, items } = merged
      ensure(title && text && items, 'A new task needs a title, a text and its items: ' + sent.number)
      exist(sent.items)
      if (!merged.note) delete merged.note
      const own = [...new Set(items)]
      const had = before.items ?? []
      // Nothing leaves this list, or the task, unseen: only a version that is named empties it.
      const open = (more: string[]) => [...new Set([...(unproven ?? []), ...more])]
      // Only a done task has a version, with the edition and the items for which it was named. One
      // that is opened again proves nothing, so each time it becomes done its version is named again.
      const evidence: Pick<Task, 'version' | 'edition' | 'unproven'> = {}
      if (merged.state !== 'done')
        Object.assign(evidence, {
          edition: x.edition,
          // Also an empty list stays, because the task was done and can get items.
          ...(before.state === 'done' || unproven ? { unproven: open([...had, ...own]) } : {}),
        })
      else if (named) Object.assign(evidence, { version: named, edition: x.edition })
      else if (before.state === 'done') {
        const late = open([...had, ...own].filter((i) => !had.includes(i) || !own.includes(i)))
        Object.assign(evidence, {
          ...(version ? { version } : {}),
          ...(edition ? { edition } : {}),
          ...(late.length ? { unproven: late } : {}),
        })
      }
      ensure(
        merged.state !== 'done' || evidence.version,
        'A task that is done needs the version of the code: ' + sent.number,
      )
      const old =
        sent.state === 'done'
          ? own.filter((i) => builtFor({ state: 'done', ...evidence }, i) < (corrected.get(i) ?? 1))
          : []
      ensure(
        !old.length,
        'The version of the code is missing. Task ' +
          sent.number +
          ' has items that are new or were corrected since it was named: ' +
          old.join(', '),
      )
      const now = {
        ...merged,
        title,
        text,
        items: own,
        ...((careful ?? was) ? { careful: true as const } : {}),
        ...evidence,
      }
      tasks.set(sent.number, {
        ...now,
        rev: revOf(present) + Number(!present || another(present, now)),
        time,
        author,
      })
    }
    for (const t of tasks.values())
      ensure(
        (t.after ?? []).every((n) => n !== t.number && tasks.has(n)),
        'A task comes after one that is not there: ' + t.number,
      )
    const all = [...tasks.values()].sort((a, b) => a.number - b.number)
    ensure(
      Buffer.byteLength(JSON.stringify(all)) <= limits.bytes,
      'The tasks of one release take up to 4 MiB',
      413,
    )
    d.tasks = all
  } else if (x.op === 'step') {
    const { op: _, release: __, edition: ___, attempt: ____, mark: _____, ...now } = x
    has(now.task)
    const same =
      d.active &&
      d.active.step === now.step &&
      d.active.role === now.role &&
      d.active.program === now.program &&
      d.active.task === now.task
    d.active = { ...now, since: same ? d.active!.since : time, time, author }
    d.sent!.said = [saidByStep(d.active)]
  } else if (x.op === 'scheme') {
    keepScheme(d, x, author, time)
  } else if (x.op === 'runs') {
    const before = d.runs?.length ? new Set(d.runs.map((r) => r.run)) : undefined
    const told = keepRuns(d, x.runs, { edition: x.edition, author, time })
    // The work has gone on since the single step that was told before.
    if (x.runs.some((r) => !before?.has(r.run))) delete d.active
    d.sent!.said = [...told.map((r) => saidByRun(d, r)), ...(d.active ? [saidByStep(d.active)] : [])]
  } else if (x.op === 'finding') {
    has(x.task)
    const { edition, task, level, stops, text } = x
    const found = {
      edition,
      ...(task ? { task, items: d.tasks.find((t) => t.number === task)!.items } : {}),
      ...(level ? { level } : {}),
      ...(stops === false ? { stops } : {}),
      text,
      author,
      time,
    }
    d.findings = keep(d, 'findings', [...(d.findings ?? []), found])
  } else {
    exist(x.items)
    const { edition, reason, items } = x
    block(p, x.release, { edition, reason, ...(items?.length ? { items } : {}), author, time })
  }
  // Only here every check has passed.
  d.sent!.reported = true
}

// What a report has led to, short enough to stay with it. The same report again gets this and
// not what others have written since.
export function written(p: Project, x: WorkReport) {
  const { state, active, tasks, uncovered } = developmentOf(p, Date.now(), x.release)!
  const rest = { state, ...(active ? { active } : {}) }
  // Only whoever plans asks for what is left, and it can be long.
  if (x.op !== 'tasks') return rest
  const sent = new Set(x.tasks.map((t) => t.number))
  // Their texts are long and known to whoever wrote them.
  const own = tasks.filter((t) => sent.has(t.number)).map(({ text: _, ...t }) => t)
  const whole = { ...rest, ...(own.length ? { tasks: own } : {}), uncovered }
  if (JSON.stringify(whole).length <= 4000) return whole
  // Whoever plans needs all that is still uncovered. Many tasks are told by their number.
  return { ...rest, ...(own.length ? { taskCount: own.length } : {}), uncovered }
}

// The only way to become implemented: the product proves the latest edition.
export function namedBy(p: Project, seen: VersionManifest) {
  const num = editions(p.releases).findLastIndex((e) => e.release === seen.release) + 1
  if (!proves(p, num, seen)) return
  const known = editionOf(p, num)
  return ['idle', 'development'].includes(releaseState(p, known.release)) ? known : undefined
}
export function implement(p: Project, seen: VersionManifest, time: number) {
  const known = namedBy(p, seen)
  if (!known) return false
  const d = edit(p, known.release)
  const { version, commit } = seen
  d.implemented = {
    edition: known.edition,
    time,
    ...(version ? { version } : {}),
    ...(commit ? { commit } : {}),
  }
  delete d.active
  breakOff(d, time)
  logEvent(p, 'BAAG', local(p, 'Implemented', 'Реализован') + ' · ' + nameOf(known))
  return true
}

// A transferred history waits for the decision of the owner here. Until then nobody builds it,
// so a connection for work does not get its text either.
export function handedOver(p: Project, works: boolean | undefined) {
  ensure(
    !works || !p.releases.at(-1)?.imported,
    'The owner has not approved a release here yet. A connection for work gets the text after that.',
    409,
  )
}

// Without the notes about reports. A step or a run would change them between two pages of one state.
const asShown = ({ reported: _, said: __, ...sent }: Sent): Sent => sent
// What everybody in the project can see, in the studio and through MCP.
export function developmentOf(p: Project, now: number, release?: number) {
  const known = release ? editionOf(p, approvalOf(p, release)) : latest(p)
  if (!known) return
  const d = recordOf(p, known.release)
  const { since, sinceName, changes, reworked, planned } = difference(p, known.release)
  const count = (change: Change['change']) => changes.filter((c) => c.change === change).length
  const state = releaseState(p, known.release)
  const open = (d.runs ?? []).filter(isOpen)
  // The last of these words since the release was sent.
  const last = (...said: { time: number }[]) =>
    said.reduce((a, { time }) => (time >= (d.sent?.time ?? Infinity) ? Math.max(a, time) : a), 0)
  const showed = Math.max(d.active?.time ?? 0, last(...(d.runs ?? []), ...(d.scheme ? [d.scheme] : [])))
  // Only who has shown something of the work can go silent, and then every report is news.
  const heard = showed && Math.max(showed, last(...d.tasks, ...(d.findings ?? [])))
  const silent = state === 'development' && heard > 0 && now - heard >= silentAfter
  return {
    ...known,
    name: nameOf(known),
    state,
    imported: !!p.releases[approvalOf(p, known.release) - 1].imported,
    sent: d.sent && asShown(d.sent),
    // A report names it, so that one from before the release was sent again changes nothing.
    ...handover(d),
    earlier: (d.earlier ?? []).map(asShown),
    blocked: d.blocked,
    blocks: d.blocks,
    findings: d.findings ?? [],
    ...(d.older ? { older: d.older } : {}),
    implemented: d.implemented,
    active: d.active && { ...d.active, silent },
    // Who works at this moment. `shownOf` has the scheme and all runs.
    open,
    ...(silent ? { silentSince: heard } : {}),
    tasks: d.tasks.map((t) => ({ ...t, rev: revOf(t) })),
    difference: {
      since,
      ...(sinceName && { sinceName }),
      added: count('added'),
      changed: count('changed'),
      removed: count('removed'),
      reworked: reworked.length,
      planned: planned.length,
    },
    uncovered: state === 'implemented' ? [] : uncovered(changes, d.tasks, reworked),
  }
}
// What the executor shows of its work on a release. It can be large, so it is read on its own.
export function shownOf(p: Project, release: number) {
  const { scheme, runs, taken, older } = recordOf(p, release)
  return {
    scheme,
    schemeTime: scheme?.time,
    runs: runs ?? [],
    taken: taken ?? {},
    older: older?.runs ?? 0,
  }
}
// The project for its other pages, which do not draw it. Without the scheme and the runs they
// cannot see any more whether work was reported, so the sending says it.
export function withoutShown(p: Project): Project {
  if (!p.development) return p
  const brief = Object.entries(p.development).map(([release, d]) => {
    const { scheme: _, runs: __, taken: ___, ...rest } = d
    return [
      release,
      { ...rest, ...(d.sent && { sent: { ...asShown(d.sent), reported: wasReported(d) } }) },
    ] as const
  })
  return { ...p, development: Object.fromEntries(brief) }
}
export type Shown = ReturnType<typeof shownOf>
export type DevelopmentView = NonNullable<ReturnType<typeof developmentOf>>

// The parts that grow with the work, as one sequence for an answer in pages. What is still open
// comes first, so that whoever reads only the first page never takes the release for finished.
export const listNames = ['uncovered', 'tasks', 'earlier', 'blocks', 'findings'] as const
export type Entry = { list: (typeof listNames)[number]; value: unknown }
export function entriesOf(d: Pick<DevelopmentView, (typeof listNames)[number]>): Entry[] {
  const over = (t: Task) => ended(t.state)
  const tasks = [...d.tasks.filter((t) => !over(t)), ...d.tasks.filter(over)]
  return listNames.flatMap((list) =>
    (list === 'tasks' ? tasks : d[list]).map((value) => ({ list, value })),
  )
}
