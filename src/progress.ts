import { z } from 'zod'
import { contents, withContents } from './contents.ts'
import { ensure, groupItems, id, title, uid, type Graph, type Item, type Kind } from './graph.ts'
import { comment, observation, type Observation } from './observation.ts'
import { observedItems, sameMeaning } from './product.ts'
import {
  apply,
  carried,
  find,
  head,
  logEvent,
  ref,
  releaseGraph,
  type Agent,
  type Project,
  type Question,
} from './workflow.ts'

// What is still to be done in the current release. BAAG derives it from the
// release and from what others report. It never plans, assigns or repeats work.
export const obligations: Kind[] = ['step', 'rule', 'constraint', 'screen', 'object', 'exchange']
export const silentAfter = 24 * 3600000
const taskStates = ['planned', 'working', 'waiting', 'done', 'dropped'] as const
type TaskState = (typeof taskStates)[number]
const number = z.string().trim().min(1).max(120)
export type Report = {
  state: TaskState
  time: number
  release: number
  title: string
  items: string[]
  // Why the task waits.
  reason?: string
  // The commit or build that contains the work.
  version?: string
  // Where the executor keeps the task itself. BAAG never opens it.
  link?: string
}
// The number belongs to the executor. The last report is the current state.
export type Task = { number: string; by: string; author: string; reports: Report[] }
type NewsBody =
  | { kind: 'release'; release: number; changed: number }
  | { kind: 'answer'; question: string; item: string; body: string; answer: string }
  | { kind: 'closed'; question: string; item: string; release: number }
  | { kind: 'done'; release: number; task: string; by: string; items: string[]; version: string }
  | { kind: 'differs'; items: string[]; version: string }
export type News = NewsBody & { num: number; time: number; author: string }

export function announce(p: Project, author: string, body: NewsBody, time = Date.now()) {
  p.news ??= []
  // The clock keeps the numbers growing after a recovery from an older copy, so
  // nobody who remembers a number from before it misses what happens next.
  p.news.push({ num: Math.max((p.news.at(-1)?.num ?? 0) + 1, time), time, author, ...body })
  // What connections report can grow without end, so the oldest of it leaves. The
  // backlog still knows its result.
  let room = 50000
  const old = p.news.findLastIndex((n) => 'items' in n && (room -= n.items.length + 1) < 0)
  if (old >= 0) p.news = p.news.filter((n, i) => i > old || !('items' in n))
}
// Reading changes nothing, so the same number can be asked for again.
type Told = { releases: { length: number }; news?: News[] }
export function newsAfter(p: Told, after: number, limit = 100) {
  const news = (p.news ?? []).filter((n) => n.num > after)
  // An event about finished work can name hundreds of items.
  let room = 5000
  const long = news.findIndex((n, i) => i > 0 && 'items' in n && (room -= n.items.length) < 0)
  const events = news.slice(0, long < 0 ? limit : Math.min(long, limit))
  return {
    release: p.releases.length,
    events,
    last: events.at(-1)?.num ?? after,
    more: news.length > events.length,
  }
}

const mentions = (all: { items: string[] }[]) => all.reduce((n, { items }) => n + items.length, 0)
const task = z
  .object({
    number,
    title,
    items: z.array(id).min(1).max(500),
    state: z.enum(taskStates),
    reason: comment.optional(),
    version: title.optional(),
    link: z
      .url({ protocol: /^https?$/ })
      .max(800)
      .optional(),
  })
  .strict()
  .refine((t) => t.state !== 'waiting' || t.reason, 'Say what the task waits for')
  .refine((t) => t.state !== 'done' || t.version, 'Say which version contains the work')
export const report = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('tasks'),
      release: z.number().int().positive(),
      tasks: z
        .array(task)
        .min(1)
        .max(200)
        .refine((all) => mentions(all) <= 5000, 'One report can name up to 5000 items'),
    })
    .strict(),
  z
    .object({ op: z.literal('ask'), release: z.number().int().positive(), item: id, question: comment })
    .strict(),
  observation,
  contents,
])
export type WorkReport = z.infer<typeof report>

const last = (t: Task) => t.reports.at(-1)!
// The items of a release by ID. Each release is searched once.
function texts(p: Project) {
  const known = new Map<number, Map<string, Item>>()
  return (release: number, item: string) => {
    let items = known.get(release)
    if (!items) known.set(release, (items = new Map(releaseGraph(p, release).map((n) => [n.id, n]))))
    return items.get(item)
  }
}
const counts = (n: Item) => obligations.includes(n.kind) && !n.later
const trusted = (p: Project, by: string | undefined, time: number) =>
  !by || time > (p.distrusted?.[by] ?? 0)
// A copy does not know what happened after it: which connection was compromised
// and who worked on what. So no connection confirms anything until the owner has
// allowed it again, and what it said before that is only shown.
const suspended = (p: Project, by: string | undefined, time: number) =>
  !!by && !!p.recovered && !(time > (p.allowed?.[by] ?? Infinity))
export const reliable = (p: Project, { by, time }: { by?: string; time: number }) =>
  trusted(p, by, time) && !suspended(p, by, time)
export const reliableContents = (p: Project) => (p.contents ?? []).filter((c) => reliable(p, c))
// A comparison with a draft belongs to the draft. It counts for a release, and a
// connection for work sees it, once the owner has approved exactly that text.
function releasing(p: Project) {
  const at = texts(p)
  const wording = observedItems(p)
  return (o: Observation) => {
    if ('release' in o.at) return o.at.release
    const { branch, revision } = o.at
    return p.candidates.find(
      (c) =>
        c.published &&
        c.refs.some((r) => r.id === branch && r.rev >= revision) &&
        sameMeaning(wording(o), at(c.published, o.item)),
    )?.published
  }
}
function released(p: Project) {
  const release = releasing(p)
  return (p.observations ?? []).flatMap((o): Said[] => {
    const found = release(o)
    return found ? [{ ...o, release: found }] : []
  })
}
type Said = Observation & { release: number }
export const approvedStatements = (p: Project): Observation[] => released(p)
// Which connection ever reported a task about which item, whatever its state. This
// record only grows. Nothing that happens to a task, an item or a release takes a
// connection out of it, because a check by an author must never look independent.
function note(p: Project, by: string, items: Iterable<string>) {
  p.worked ??= {}
  p.worked[by] = [...new Set([...(p.worked[by] ?? []), ...items])]
}
function authors(p: Project) {
  const found = new Map<string, Set<string>>()
  const add = (by: string, items: string[]) => {
    for (const id of items) {
      const known = found.get(id)
      if (known) known.add(by)
      else found.set(id, new Set([by]))
    }
  }
  for (const [by, items] of Object.entries(p.worked ?? {})) add(by, items)
  for (const t of p.tasks ?? []) for (const r of t.reports) add(t.by, r.items)
  return found
}
// What an older copy cannot know comes from the current studio, as far as it can
// still be read. The owner decides about the rest, see suspended().
export function carryOver(p: Project, current: Project | undefined, now: number) {
  for (const from of [p, ...(current ? [current] : [])]) {
    for (const [by, items] of Object.entries(from.worked ?? {})) note(p, by, items)
    for (const t of from.tasks ?? []) note(p, t.by, new Set(t.reports.flatMap((r) => r.items)))
  }
  for (const [by, time] of Object.entries(current?.distrusted ?? {}))
    p.distrusted = { ...p.distrusted, [by]: Math.max(time, p.distrusted?.[by] ?? 0) }
  p.recovered = now
  delete p.allowed
}
export function allow(p: Project, connection: string, now = Date.now()) {
  ensure(p.recovered, 'Object not found', 404)
  p.allowed = { ...p.allowed, [connection]: now }
}
export const waits = (p: Project, connection: string) => !!p.recovered && !p.allowed?.[connection]

// Everything that was ever reported done about each item: when each version was, and
// the last one. Nothing is left out, whoever reported it and whatever happened since,
// because a version that is forgotten would let an older check count again.
type Made = { last: Report; at: Map<string, number> }
function handiwork(p: Project) {
  const made = new Map<string, Made>()
  for (const t of p.tasks ?? [])
    for (const r of t.reports)
      if (r.state === 'done')
        for (const id of r.items) {
          let known = made.get(id)
          if (!known) made.set(id, (known = { last: r, at: new Map() }))
          if (r.time >= known.last.time) known.last = r
          if (!(known.at.get(r.version!)! > r.time)) known.at.set(r.version!, r.time)
        }
  return made
}

export type Progress = 'differs' | 'confirmed' | 'own' | 'free' | 'open' | 'done' | 'remove'
export type Obligation = {
  id: string
  kind: Kind
  title: string
  state: Progress
  tasks: { number: string; by: string }[]
  // Who said what about exactly this text, the latest last.
  statements: (Pick<Observation, 'author' | 'by' | 'time' | 'version' | 'note'> & {
    result: Observation['result']
    // The work was last reported done for another version or release.
    outdated?: true
    // The difference that makes the item differ.
    holds?: true
    // The connection was reported as compromised after it said this.
    distrusted?: true
    // The studio was restored from a copy since, and the owner has to allow it again.
    suspended?: true
  })[]
}
export type TaskView = Omit<Report, 'items'> & {
  number: string
  author: string
  by: string
  silent?: true
  items: { id: string; now: 'same' | 'look' | 'needless' | 'remove' }[]
}

// For a project that is only read. One answer serves everybody who asks in the same
// minute, because deriving it takes a while in a project with much work.
const prepared = new WeakMap<Project, { minute: number; list: Backlog }>()
export function preparedBacklog(p: Readonly<Project>, now: number): Backlog {
  const minute = Math.floor(now / 60000)
  const known = prepared.get(p)
  if (known?.minute === minute) return known.list
  const list = backlog(p, now)
  prepared.set(p, { minute, list })
  return list
}
// The versions that finished the work on an item. Every task that covers it has to be done,
// and so has whatever was reported about it last, by any task: about this text, by a
// connection that is trusted. Work on another text, a dropped task or a stolen key in
// between leaves a doubt, and then there is no answer.
function lastReports(p: Project) {
  const latest = new Map<string, { by: string; report: Report }[]>()
  for (const { by, reports } of p.tasks ?? [])
    for (const report of reports)
      for (const id of report.items) {
        const known = latest.get(id)
        const time = known?.[0].report.time ?? -1
        if (report.time > time) latest.set(id, [{ by, report }])
        else if (report.time === time) known!.push({ by, report })
      }
  return latest
}
export function backlog(p: Project, now: number) {
  const release = p.releases.length
  const graph = releaseGraph(p)
  const current = new Map(graph.filter(counts).map((n) => [n.id, n]))
  const at = texts(p)
  const observations = released(p)
  const said = groupItems(observations, (o) => [o.item])
  // What was taken out of the product starts again from nothing if it returns.
  const removed = new Map<string, number>()
  for (const o of observations) if (o.result === 'gone' && reliable(p, o)) removed.set(o.item, o.time)
  const since = (id: string, time: number) => time > (removed.get(id) ?? 0)
  const made = handiwork(p)
  const by = authors(p)
  const wording = observedItems(p)
  const covering = new Map<string, Task[]>()
  const naming = new Map<string, Task[]>()
  const keep = (to: Map<string, Task[]>, id: string, t: Task) => {
    const known = to.get(id)
    if (known) known.push(t)
    else to.set(id, [t])
  }
  // Many tasks can name the same item, so each text is compared once.
  const compared = new Map<string, boolean>()
  const unchanged = (num: number, item: Item) => {
    const key = num + '/' + item.id
    let same = compared.get(key)
    if (same === undefined) {
      const then = at(num, item.id)
      // A task about something planned was about taking it out.
      same = !!then && !then.later && sameMeaning(then, item)
      compared.set(key, same)
    }
    return same
  }
  const tasks: TaskView[] = []
  for (const t of p.tasks ?? []) {
    const { items, ...about } = last(t)
    tasks.push({
      number: t.number,
      author: t.author,
      by: t.by,
      ...about,
      ...(about.state === 'working' && now - about.time >= silentAfter ? { silent: true } : {}),
      items: items.map((id) => {
        const item = current.get(id)
        if (about.state !== 'dropped') keep(naming, id, t)
        if (!item) return { id, now: about.state === 'done' ? 'remove' : 'needless' }
        const same = unchanged(about.release, item)
        if (same && about.state !== 'dropped' && since(id, about.time)) keep(covering, id, t)
        return { id, now: same ? 'same' : 'look' }
      }),
    })
  }
  const list: Obligation[] = []
  const newest = lastReports(p)
  const finished = new Map<string, string[] | undefined>()
  const earlier = (o: Said) => {
    const latest = made.get(o.item)?.last
    return !!latest && (latest.version !== o.version || latest.release !== o.release)
  }
  const about = (o: Said) => {
    const { author, time, version, note, result, by } = o
    return {
      author,
      ...(by ? { by } : {}),
      time,
      version,
      ...(note ? { note } : {}),
      result,
      ...(result === 'matches' && earlier(o) ? { outdated: true as const } : {}),
      ...(trusted(p, by, time) ? {} : { distrusted: true as const }),
      ...(suspended(p, by, time) ? { suspended: true as const } : {}),
    }
  }
  for (const n of current.values()) {
    const statements = (said.get(n.id) ?? []).filter(
      (o) => since(n.id, o.time) && sameMeaning(wording(o), n),
    )
    const mine = covering.get(n.id) ?? []
    if (mine.length && mine.every((t) => last(t).state === 'done')) {
      const work = [...mine.map((t) => ({ by: t.by, report: last(t) })), ...newest.get(n.id)!]
      const certain = work.every(
        ({ by, report: r }) =>
          r.state === 'done' && unchanged(r.release, n) && reliable(p, { by, time: r.time }),
      )
      finished.set(n.id, certain ? work.map(({ report }) => report.version!) : undefined)
    }
    const weighed = weigh(p, statements, made.get(n.id), by.get(n.id))
    list.push({
      id: n.id,
      kind: n.kind,
      title: n.title,
      state: stateOfItem(statements, mine, weighed, made.get(n.id)),
      tasks: mine.map(({ number, by }) => ({ number, by })),
      statements: statements.map((o, i) => ({
        ...about(o),
        ...(i === weighed.differs ? { holds: true as const } : {}),
      })),
    })
  }
  for (const [id, n] of built(p, current)) {
    const mine = naming.get(id) ?? []
    list.push({
      id,
      kind: n.kind,
      title: n.title,
      state: 'remove',
      tasks: mine.map(({ number, by }) => ({ number, by })),
      statements: (said.get(id) ?? []).map(about),
    })
  }
  const totals: Record<Progress, number> = {
    differs: 0,
    free: 0,
    remove: 0,
    open: 0,
    done: 0,
    own: 0,
    confirmed: 0,
  }
  for (const o of list) totals[o.state]++
  return {
    release,
    totals,
    // Only a release with something to do can be confirmed.
    confirmed: list.length > 0 && totals.confirmed === list.length,
    planned: graph.filter((n) => obligations.includes(n.kind) && n.later).length,
    obligations: list,
    finished,
    tasks,
    questions: questionsFromWork(p),
  }
}
// Rule BK1. The state is derived again each time from what was reported about this
// text, the latest last. Nothing is stored that a later report could raise. An item can
// have thousands of reports, so each list is gone through once.
function weigh(p: Project, statements: Observation[], made?: Made, authors?: Set<string>) {
  const matches = statements.map((o) => o.result === 'matches' && !!o.by && reliable(p, o))
  const checks = (i: number) => matches[i] && !authors?.has(statements[i].by!)
  const done = (version: string) => made?.at.get(version)
  // The last match of each connection, which takes back what it said itself. The order of
  // versions is known only once one was reported done.
  const own = (o: Observation) => (made ? o.by + '\0' + o.version : o.by!)
  const taken = new Map<string, number>()
  let newest = -1
  for (const [i, o] of statements.entries()) {
    if (o.result === 'matches' && o.by) taken.set(own(o), i)
    if (checks(i)) newest = Math.max(newest, done(o.version) ?? -1)
  }
  // The last difference that ends the matches before it.
  let against = -1
  let after = -1
  for (let i = statements.length - 1; i >= 0; i--) {
    const o = statements[i]
    if (checks(i)) after = Math.max(after, done(o.version) ?? -1)
    // Whoever saw it, a difference calls for a look, unless it was a stolen key. Only the
    // same connection can take it back. If another one finds a match in the same version,
    // the two disagree, and it must not matter who was first.
    if (o.result !== 'differs' || !trusted(p, o.by, o.time)) continue
    if (o.by && taken.get(own(o))! > i) continue
    const time = done(o.version)
    const ended = time === undefined ? after > o.time : newest > time
    if (!ended) return { differs: i, matches, checks, against }
    if (time === undefined || time >= made!.last.time) against = Math.max(against, i)
  }
  return { differs: -1, matches, checks, against }
}
// The difference that still counts among statements about one text, the latest last.
// Everybody who shows a state asks here, so that two pages never disagree.
export function differences(p: Project) {
  let known: { made: Map<string, Made>; by: Map<string, Set<string>> } | undefined
  const release = releasing(p)
  return <T extends Observation>(statements: T[]): T | undefined => {
    if (!statements.some((o) => o.result === 'differs')) return
    known ??= { made: handiwork(p), by: authors(p) }
    const { item } = statements[0]
    const holds = (all: T[]) => all[weigh(p, all, known!.made.get(item), known!.by.get(item)).differs]
    // What was compared with a draft ends nothing that was found in a release.
    return holds(statements.filter(release)) ?? holds(statements)
  }
}
function stateOfItem(
  statements: Said[],
  tasks: Task[],
  { differs, matches, checks, against }: ReturnType<typeof weigh>,
  made?: Made,
): Progress {
  if (differs >= 0) return 'differs'
  // It is about the result that was reported last: one release, and so one text, and
  // one version of the product.
  const counts = statements.flatMap((o, i) =>
    matches[i] &&
    i > against &&
    (!made || (o.release === made.last.release && o.version === made.last.version))
      ? [i]
      : [],
  )
  if (counts.some(checks)) return 'confirmed'
  if (counts.length) return 'own'
  if (!tasks.length) return 'free'
  return tasks.some((t) => last(t).state !== 'done') ? 'open' : 'done'
}
// Items that were made and are not wanted any more, with their last text. The
// latest word decides: a statement that the product no longer does it ends this.
function built(p: Project, current: Map<string, Item>) {
  const at = texts(p)
  // Done about something that had left already means that it was taken out.
  const wanted = (release: number, id: string) => {
    const item = at(release, id)
    return !!item && !item.later
  }
  const made = new Map<string, number>()
  const gone = new Map<string, number>()
  const latest = (to: Map<string, number>, id: string, time: number) =>
    to.set(id, Math.max(time, to.get(id) ?? 0))
  for (const t of p.tasks ?? [])
    for (const r of t.reports)
      if (r.state === 'done')
        for (const id of r.items) if (wanted(r.release, id)) latest(made, id, r.time)
  for (const o of approvedStatements(p))
    if (o.result === 'gone' && reliable(p, o)) latest(gone, o.item, o.time)
    else if (o.result === 'matches' && trusted(p, o.by, o.time)) latest(made, o.item, o.time)
  const left = new Map<string, Item>()
  const open = [...made].filter(
    ([id, time]) => !current.has(id) && !(gone.has(id) && gone.get(id)! >= time),
  )
  for (const [id] of open) {
    const text = lastText(p, id)
    if (text && obligations.includes(text.kind)) left.set(id, text)
  }
  return left
}
function lastText(p: Project, id: string) {
  for (let num = p.releases.length; num > 0; num--) {
    const found = releaseGraph(p, num).find((n) => n.id === id)
    if (found) return found
  }
}
// An item that an executor may name: wanted now, or made and not wanted any more.
function reachable(p: Project) {
  const current = new Map(
    releaseGraph(p)
      .filter(counts)
      .map((n) => [n.id, n]),
  )
  const left = built(p, current)
  return (id: string) => current.has(id) || left.has(id)
}
export function questionsFromWork(p: Project) {
  type Asked = {
    id: string
    item: string
    body: string
    author: string
    answer?: string
    branch?: string
  }
  // A question about a planned item is in several branches, or for a while only in
  // the release that left it open.
  const found = new Map<string, Asked>()
  const add = ({ id, item, body, author, answer }: Question, branch?: string) => {
    const known = found.get(id)
    if (known && (known.answer || !answer)) return
    found.set(id, {
      id,
      item,
      ...(branch ? { branch } : {}),
      body,
      author,
      ...(answer ? { answer } : {}),
    })
  }
  for (const b of p.branches)
    if (b.state === 'open') for (const q of head(b).questions) if (q.from) add(q, b.id)
  for (const q of carried(p)) if (q.from && !found.has(q.id)) add(q)
  return [...found.values()]
}

// The only changes that a connection for work can make.
export function accept(p: Project, x: WorkReport, a: Agent, now = Date.now()) {
  ensure(a.works && a.connection, 'This needs a connection for work', 403)
  const by = a.connection
  const author = a.name + ' · ' + a.label
  const local = (en: string, ru: string) => (p.language === 'en' ? en : ru)
  ensure(p.releases.length, 'No releases yet', 409)
  ensure(
    !p.releases.at(-1)!.imported,
    'This release came from another installation. The owner has to approve a release here first.',
    409,
  )
  if (x.op === 'observe') ensure('release' in x.at, 'Compare the product with a release', 403)
  // What a build contains does not depend on the current release.
  if (x.op === 'contents') {
    const { commit, contains } = x
    p.contents = withContents(p.contents, { commit, contains, by, author, time: now })
    logEvent(p, author, local('Contents of a build', 'Состав сборки') + ' · ' + commit.slice(0, 12))
    contain(p, by)
    shorten(p, author)
    return { commit }
  }
  const release = x.op === 'observe' ? (x.at as { release: number }).release : x.release
  ensure(
    release === p.releases.length,
    'Release ' + p.releases.length + ' is the current one. Read the backlog and report again.',
    409,
  )
  if (x.op === 'observe') {
    const id = apply(p, x, { ...a, role: 'editor' })
    contain(p, by)
    shorten(p, author)
    return { id }
  }
  if (x.op === 'ask') {
    const item = releaseGraph(p).find((n) => n.id === x.item)
    ensure(item, 'Item not found in this version: ' + x.item, 404)
    // The same words about a text that changed since are a new question.
    const at = texts(p)
    const same = questionsFromWork(p).find(
      (q) =>
        q.item === x.item &&
        q.body === x.question &&
        sameMeaning(at(q.branch ? find(p.branches, q.branch).base : x.release, x.item), item),
    )
    if (same) return { id: same.id, ...(same.branch ? { branch: same.branch } : {}) }
    const asked = p.branches.flatMap((b) =>
      b.state === 'open' ? head(b).questions.filter((q) => q.from === by && !q.answer) : [],
    )
    ensure(
      new Set(asked.map((q) => q.id)).size < 100,
      'A hundred questions of this connection wait for an answer already',
      409,
    )
    const asker: Agent = { ...a, role: 'editor' }
    const branch = apply(
      p,
      { op: 'branch', name: ('R' + x.release + ' · ' + item.title).slice(0, 160), base: x.release },
      asker,
    )
    const b = p.branches.find((b) => b.id === branch)!
    apply(p, { op: 'question', branch: ref(b), item: x.item, body: x.question }, asker)
    const question = head(b).questions.at(-1)!
    question.from = by
    contain(p, by)
    shorten(p, author)
    return { id: question.id, branch }
  }
  ensure(new Set(x.tasks.map((t) => t.number)).size === x.tasks.length, 'Duplicate change to one task')
  const allowed = reachable(p)
  p.tasks ??= []
  const numbers = new Map(p.tasks.map((t) => [t.number, t]))
  for (const { number, ...t } of x.tasks) {
    ensure(new Set(t.items).size === t.items.length, 'Duplicate item in task ' + number)
    // A task may keep naming what left the release, so that it can be closed.
    const known = numbers.get(number)
    ensure(!known || known.by === by, 'Another connection reports task ' + number, 403)
    const earlier = new Set(known ? last(known).items : [])
    for (const item of t.items)
      ensure(allowed(item) || earlier.has(item), 'Nothing to do for this item: ' + item, 404)
    const next: Report = { ...t, release: x.release, time: now }
    const before = known && last(known)
    // Sending the same result again is not news. One more item is.
    if (
      t.state === 'done' &&
      !(
        before?.state === 'done' &&
        before.version === t.version &&
        before.release === x.release &&
        t.items.every((i) => before.items.includes(i))
      )
    )
      announce(
        p,
        author,
        { kind: 'done', release, task: number, by, items: t.items, version: t.version! },
        now,
      )
    if (known) known.reports.push(next)
    else p.tasks.push({ number, by, author, reports: [next] })
  }
  note(
    p,
    by,
    x.tasks.flatMap((t) => t.items),
  )
  logEvent(p, author, local('Tasks reported', 'Сообщение о задачах') + ' · ' + x.tasks.length)
  contain(p, by)
  shorten(p, author)
  const { totals, obligations } = backlog(p, now)
  return {
    id: uid(),
    totals,
    unplanned: obligations
      .filter((o) => o.state === 'free')
      .slice(0, 100)
      .map(({ id, title }) => ({ id, title })),
  }
}
// One connection must not fill the project or make every page of it slow. Close to
// the limit the earlier states of its tasks leave, except the versions that were
// reported done, and checks of earlier versions. Who worked on what is kept apart and stays.
export const connectionLimits = { bytes: 16 * 2 ** 20, items: 100000, log: 1000 }
// About as many bytes as it takes in the project. This is asked with every report, and
// writing thousands of them out each time would take longer than everything else.
function size(value: object): number {
  let bytes = 2
  for (const [key, v] of Object.entries(value))
    bytes +=
      key.length +
      4 +
      (typeof v === 'string' ? Buffer.byteLength(v) : v && typeof v === 'object' ? size(v) : 12)
  return bytes
}
export function contain(p: Project, by: string) {
  const mine = () => (p.tasks ?? []).filter((t) => t.by === by)
  const fits = () => {
    let items = 0
    let bytes = 0
    for (const t of mine())
      for (const r of t.reports) {
        items += r.items.length
        bytes += size(r)
      }
    for (const o of [...(p.observations ?? []), ...(p.contents ?? [])]) if (o.by === by) bytes += size(o)
    return items <= connectionLimits.items && bytes <= connectionLimits.bytes
  }
  if (!fits()) {
    for (const t of mine()) t.reports = t.reports.filter((r) => r.state === 'done' || r === last(t))
    forget(p, by)
    ensure(
      fits(),
      'This connection has reported as much as BAAG keeps for one connection. Use one with another name.',
      413,
    )
  }
}
// Matches with versions before the last one say nothing about the present. The latest of
// each item stays, because it also says that the item was made. A difference always
// stays, since the executor may go back to its version. So forgetting can call for
// another look, but it never confirms anything.
export function forget(p: Project, by: string) {
  const made = handiwork(p)
  const release = releasing(p)
  const latest = new Map<string, Observation>()
  // Each draft can still be approved.
  const about = (o: Observation) =>
    o.item + ('branch' in o.at && !release(o) ? ' ' + o.at.branch + ' ' + o.at.revision : '')
  for (const o of p.observations ?? []) if (o.by === by && o.result === 'matches') latest.set(about(o), o)
  p.observations = p.observations?.filter(
    (o) =>
      o.by !== by ||
      o.result !== 'matches' ||
      latest.get(about(o)) === o ||
      made.get(o.item)?.last.version === o.version,
  )
}
function shorten(p: Project, author: string) {
  let room = connectionLimits.log
  p.events = p.events.filter((e) => e.actor !== author || room-- > 0)
}
// What a compromised connection stated until now stays readable and counts no more.
export function distrust(p: Project, connection: string, now = Date.now()) {
  p.distrusted = { ...p.distrusted, [connection]: now }
}
export const reported = (p: Project, connection: string) =>
  [...(p.tasks ?? []), ...(p.observations ?? []), ...(p.contents ?? [])].some((x) => x.by === connection)
// The owner closes what nobody can report about any more.
export function dropTasks(p: Project, by: string, a: Agent, now = Date.now()) {
  ensure(
    p.tasks?.some((t) => t.by === by),
    'Object not found',
    404,
  )
  for (const t of p.tasks ?? [])
    if (t.by === by && !['done', 'dropped'].includes(last(t).state))
      t.reports.push({ ...last(t), state: 'dropped', time: now })
  logEvent(p, a.name, p.language === 'en' ? 'Tasks dropped' : 'Задачи сняты')
}
export type Backlog = ReturnType<typeof backlog>
export const changedIn = (before: Graph, after: Graph) => {
  const old = new Map(before.map((n) => [n.id, n]))
  const kept = new Set(after.map((n) => n.id))
  return (
    after.filter((n) => !sameMeaning(old.get(n.id), n) || old.get(n.id)!.later !== n.later).length +
    before.filter((n) => !kept.has(n.id)).length
  )
}
