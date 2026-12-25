import { z } from 'zod'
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
}
// Reading changes nothing, so the same number can be asked for again.
export function newsAfter(p: Project, after: number, limit = 100) {
  const news = (p.news ?? []).filter((n) => n.num > after)
  const events = news.slice(0, limit)
  return {
    release: p.releases.length,
    events,
    last: events.at(-1)?.num ?? after,
    more: news.length > events.length,
  }
}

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
      tasks: z.array(task).min(1).max(200),
    })
    .strict(),
  z
    .object({ op: z.literal('ask'), release: z.number().int().positive(), item: id, question: comment })
    .strict(),
  observation,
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
// A comparison with a draft belongs to the draft. It counts for a release, and a
// connection for work sees it, once the owner has approved exactly that text.
export function approvedStatements(p: Project) {
  const at = texts(p)
  const wording = observedItems(p)
  return (p.observations ?? []).filter((o) => {
    if ('release' in o.at) return true
    const { branch, revision } = o.at
    return p.candidates.some(
      (c) =>
        c.published &&
        c.refs.some((r) => r.id === branch && r.rev >= revision) &&
        sameMeaning(wording(o), at(c.published, o.item)),
    )
  })
}
// Who made each item and which versions they reported. This comes from every
// report, because a task that was dropped or cut differently has the same author.
function handiwork(p: Project, since: (id: string, time: number) => boolean) {
  const made = new Map<string, { by: Set<string>; done: { version: string; time: number }[] }>()
  for (const t of p.tasks ?? [])
    for (const r of t.reports) {
      if (r.state === 'planned' || r.state === 'dropped') continue
      for (const id of r.items) {
        if (!since(id, r.time)) continue
        const found = made.get(id) ?? { by: new Set(), done: [] }
        made.set(id, found)
        found.by.add(t.by)
        if (r.state === 'done') found.done.push({ version: r.version!, time: r.time })
      }
    }
  for (const { done } of made.values()) done.sort((a, b) => a.time - b.time)
  return made
}
type Made = NonNullable<ReturnType<ReturnType<typeof handiwork>['get']>>
// A match says something about one version. It ends when the work is reported done
// for another one, also if the report about the earlier version arrives late.
function outdated(o: Observation, made?: Made) {
  const latest = made?.done.at(-1)
  if (!latest || latest.version === o.version) return false
  return latest.time >= o.time || made!.done.some((d) => d.version === o.version)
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
    // The work was reported done for another version since.
    outdated?: true
    // The connection was reported as compromised after it said this.
    distrusted?: true
  })[]
}
export type TaskView = Omit<Report, 'items'> & {
  number: string
  author: string
  by: string
  silent?: true
  items: { id: string; now: 'same' | 'look' | 'needless' | 'remove' }[]
}

export function backlog(p: Project, now: number) {
  const release = p.releases.length
  const graph = releaseGraph(p)
  const current = new Map(graph.filter(counts).map((n) => [n.id, n]))
  const at = texts(p)
  const observations = approvedStatements(p)
  const said = groupItems(observations, (o) => [o.item])
  // What was taken out of the product starts again from nothing if it returns.
  const removed = new Map<string, number>()
  for (const o of observations)
    if (o.result === 'gone' && trusted(p, o.by, o.time)) removed.set(o.item, o.time)
  const since = (id: string, time: number) => time > (removed.get(id) ?? 0)
  const made = handiwork(p, since)
  const wording = observedItems(p)
  const covering = new Map<string, Task[]>()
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
        if (!item) return { id, now: about.state === 'done' ? 'remove' : 'needless' }
        const same = sameMeaning(at(about.release, id), item)
        if (same && about.state !== 'dropped' && since(id, about.time))
          covering.set(id, [...(covering.get(id) ?? []), t])
        return { id, now: same ? 'same' : 'look' }
      }),
    })
  }
  const list: Obligation[] = []
  const about = (o: Observation) => {
    const { author, time, version, note, result, by } = o
    return {
      author,
      ...(by ? { by } : {}),
      time,
      version,
      ...(note ? { note } : {}),
      result,
      ...(result === 'matches' && outdated(o, made.get(o.item)) ? { outdated: true as const } : {}),
      ...(trusted(p, by, time) ? {} : { distrusted: true as const }),
    }
  }
  for (const n of current.values()) {
    const statements = (said.get(n.id) ?? []).filter(
      (o) => since(n.id, o.time) && sameMeaning(wording(o), n),
    )
    const mine = covering.get(n.id) ?? []
    list.push({
      id: n.id,
      kind: n.kind,
      title: n.title,
      state: stateOfItem(
        statements.filter((o) => trusted(p, o.by, o.time)),
        mine,
        made.get(n.id),
      ),
      tasks: mine.map(({ number, by }) => ({ number, by })),
      statements: statements.map(about),
    })
  }
  for (const [id, n] of built(p, current)) {
    const mine = (p.tasks ?? []).filter((t) => last(t).items.includes(id) && last(t).state !== 'dropped')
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
    tasks,
    questions: questionsFromWork(p),
  }
}
// A later difference cancels the matches before it. One match by a connection
// that never worked on the item is enough for an independent confirmation. A
// statement without a connection cannot be told from one of the author.
function stateOfItem(statements: Observation[], tasks: Task[], made?: Made): Progress {
  if (statements.at(-1)?.result === 'differs') return 'differs'
  const matches = statements
    .slice(statements.findLastIndex((o) => o.result === 'differs') + 1)
    .filter((o) => o.by && !outdated(o, made))
  if (matches.length) {
    const authors = new Set([...tasks.map((t) => t.by), ...(made?.by ?? [])])
    return matches.some((o) => !authors.has(o.by!)) ? 'confirmed' : 'own'
  }
  if (!tasks.length) return 'free'
  return tasks.some((t) => last(t).state !== 'done') ? 'open' : 'done'
}
// Items that were made and are not wanted any more, with their last text. The
// latest word decides: a statement that the product no longer does it ends this.
function built(p: Project, current: Map<string, Item>) {
  const made = new Map<string, number>()
  const gone = new Map<string, number>()
  const note = (to: Map<string, number>, id: string, time: number) =>
    to.set(id, Math.max(time, to.get(id) ?? 0))
  for (const t of p.tasks ?? [])
    for (const r of t.reports) if (r.state === 'done') for (const id of r.items) note(made, id, r.time)
  for (const o of approvedStatements(p))
    if (!trusted(p, o.by, o.time)) continue
    else if (o.result === 'gone') note(gone, o.item, o.time)
    else if (o.result === 'matches') note(made, o.item, o.time)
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
  if (x.op === 'observe') ensure('release' in x.at, 'Compare the product with a release', 403)
  const release = x.op === 'observe' ? (x.at as { release: number }).release : x.release
  ensure(
    release === p.releases.length,
    'Release ' + p.releases.length + ' is the current one. Read the backlog and report again.',
    409,
  )
  if (x.op === 'observe') return { id: apply(p, x, { ...a, role: 'editor' }) }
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
    return { id: question.id, branch }
  }
  ensure(new Set(x.tasks.map((t) => t.number)).size === x.tasks.length, 'Duplicate change to one task')
  const allowed = reachable(p)
  p.tasks ??= []
  for (const { number, ...t } of x.tasks) {
    ensure(new Set(t.items).size === t.items.length, 'Duplicate item in task ' + number)
    // A task may keep naming what left the release, so that it can be closed.
    const known = p.tasks.find((k) => k.number === number)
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
  logEvent(p, author, local('Tasks reported', 'Сообщение о задачах') + ' · ' + x.tasks.length)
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
// What a compromised connection stated until now stays readable and counts no more.
export function distrust(p: Project, connection: string, now = Date.now()) {
  p.distrusted = { ...p.distrusted, [connection]: now }
}
export const reported = (p: Project, connection: string) =>
  [...(p.tasks ?? []), ...(p.observations ?? [])].some((x) => x.by === connection)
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
