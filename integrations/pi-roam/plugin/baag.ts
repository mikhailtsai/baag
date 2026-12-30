// The settings of the container and its only connection to Baag. The key can read releases
// and report about the work. It cannot read a draft that the owner has not sent for a review, and
// it cannot change the specification.
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'

export type Name = 'claude' | 'codex'
export type Program = { program: Name; model: string; effort: string }
export type Role = 'techlead' | 'developer' | 'tester'
export type Settings = {
  baag: string
  // The key of a connection for work.
  key: string
  // The clone of the product, and its branch that a finished release goes to.
  folder: string
  branch: string
  // A command for the shell that checks the whole product.
  test: string
  // The file in the product from which it reports its release, such as public/version.json.
  manifest: string
  // A folder in the product that gets an exact copy of every finished release, R2.json for R2.
  spec?: string
  // A command for the shell that runs after the push, if pushing publishes nothing.
  publish?: string
  // How long one program may work on one step.
  minutes: number
  // A file that describes what happens after the push, for the scheme in BAAG.
  after?: string
  roles: Record<Role, Program[]>
  // The key of SubQ, only for reviews of a version that the owner sends before approving it.
  subq?: string
  reviewer: Reviewer
}
// One request with one text. This model runs no commands, so it is none of the programs above.
export type Reviewer = { model: string; effort: 'low' | 'high' | 'max'; address: string }
export const savant: Reviewer = {
  model: 'subq-savant-1.5',
  effort: 'high',
  address: 'https://api.subq.ai/v1/',
}
const opus = (effort: string): Program => ({ program: 'claude', model: 'claude-opus-5-6', effort })
const astra = (effort: string): Program => ({ program: 'codex', model: 'gpt-6.3-astra', effort })
// The first one works. The others take over when it has reached its limit or fails.
export const team: Settings['roles'] = {
  techlead: [opus('high'), astra('high')],
  developer: [opus('medium'), astra('medium')],
  tester: [astra('medium'), opus('medium')],
}

export const stateFile = (name: string) => join(homedir(), '.baag', name)
// What the programs may read. Nothing secret goes there.
export const openFile = (name: string) =>
  process.env.BAAG_WORK ? join(process.env.BAAG_WORK, name) : stateFile(name)
export const settingsFile = () => join(homedir(), 'baag.json')
export function read<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
    throw Error(file + ' cannot be read: ' + (e as Error).message)
  }
}
// A crash leaves either the old file or the new one.
export function write(file: string, value: unknown, mode = 0o600) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file + '.new', JSON.stringify(value, null, 2), { mode })
  renameSync(file + '.new', file)
}
export function settings(): Settings {
  const s = read<Partial<Settings>>(settingsFile())
  if (!s) throw Error('There are no settings yet. Run baag setup in the container.')
  for (const name of ['baag', 'key', 'folder', 'branch', 'test', 'manifest'] as const)
    if (typeof s[name] !== 'string' || !s[name]) throw Error(settingsFile() + ' needs ' + name)
  // Git finds a file in a commit only by its shortest path, without `//` or `/./`.
  const manifest = join(dirname(s.manifest!), basename(s.manifest!))
  const reviewer = { ...savant, ...s.reviewer }
  return { minutes: 90, ...s, manifest, reviewer, roles: { ...team, ...s.roles } } as Settings
}

export type Task = {
  number: number
  title: string
  text: string
  items: string[]
  after?: number[]
  careful?: true
  state: 'planned' | 'working' | 'checking' | 'done' | 'dropped'
  note?: string
  version?: string
  // For which `version` was named, or an open task was reported last. An earlier BAAG does not
  // say it.
  edition?: number
  // Rises when somebody has changed what the task says or whether it is open. An earlier BAAG does
  // not say it.
  rev?: number
  time: number
}
export type Development = {
  project: { id: string; name: string; language: string }
  release: number | null
  edition: number
  name: string
  state: 'idle' | 'development' | 'blocked' | 'implemented'
  sent?: { time: number; note?: string; mark?: string }
  // Every report names it. A release that was sent before marks existed has none.
  mark?: string
  // Only without a mark. An earlier BAAG does not know it either.
  attempt?: number
  // `blocked` says whether a block has ended it. An earlier BAAG does not say it.
  earlier?: { edition: number; time: number; mark?: string; blocked?: boolean }[]
  active?: { step: string; task?: number; note?: string }
  // Runs that go on. An earlier BAAG does not know them.
  open?: { run: string }[]
  // The step that the container has reached. The keeper adds it for the reminders.
  at?: string
  // The owner has made one with `stopped`, and its reason can be empty. An earlier BAAG does not say
  // who made it.
  blocks: { edition: number; reason: string; items?: string[]; stopped?: true; time: number }[]
  tasks: Task[]
  // What checks have found, of a task or of the whole release. With `stops: false` the work went on
  // all the same. An earlier BAAG does not know them. `items` are those that the task had when it was
  // found. An earlier BAAG does not say them.
  findings?: {
    edition?: number
    task?: number
    items?: string[]
    level?: string
    stops?: false
    text: string
    time: number
  }[]
  // `sinceName` is the exact edition that it is counted from. An earlier BAAG says only the number.
  difference: {
    since: number | null
    sinceName?: string
    added: number
    changed: number
    removed: number
  }
  uncovered: string[]
}
// A state that is too long for one answer comes in pages, each with a part of the lists that
// `total` names. An earlier BAAG does not know them.
type Page = Development & { total?: Record<string, number>; next?: object }
const listNames = ['uncovered', 'tasks', 'earlier', 'blocks', 'findings'] as const
// Which approval something here was made for. The number of a release alone does not say it:
// the container can get another project, and a studio that was put back from an old copy gives
// the same number to another text. The mark tells the sending from every other one. A release
// that was sent before marks existed has none.
export type Approval = {
  project: string
  release: number
  edition: number
  text: string
  mark?: string
}
export const keyOf = (d: Development) => `${d.release}.${d.edition}.${d.sent?.time}`
// What the memory of the command says about its release. `baag` in the container writes it.
export type Memory = {
  approval?: Approval
  key: string
  // The commit of this sending that the branch has.
  pushed?: string
  // The last commit for which the command in `publish` has finished, in whatever sending.
  published?: string
  // The last commit of the branch that the container has seen and accepted.
  stood?: string
  // The commit of a push whose end is not known yet.
  pushing?: string
  // The commit of the last push if a command in `publish` was set then. It is null if the push alone
  // publishes the product, and empty if the push was for another edition. An earlier container did
  // not write it.
  calls?: string | null
  // The step that the work has reached.
  at?: string
  // The release was sent since, and nobody has looked yet at what became of the branch.
  look?: boolean
  // What was seen while waiting for a later sending, for which no command has gone on yet.
  waited?: Memory
}
// The mark was kept beside the approval before. Now it is only in it. And `published` only said
// that the command had finished for the commit in `pushed`.
export function marked<T extends Memory>(known: T): T {
  const { mark, ...rest } = known as T & { mark?: string }
  const now = (mark && rest.approval ? { ...rest, approval: { ...rest.approval, mark } } : known) as T
  return typeof now.published === 'boolean' ? { ...now, published: now.pushed } : now
}
// Whether something was made for exactly this sending.
export const madeFor = (
  known: { approval?: Approval; key?: string } | undefined,
  d: Development,
): boolean =>
  known?.approval?.project === d.project.id && known.key === keyOf(d) && known.approval.mark === d.mark
const execute = promisify(execFile)
// What the container says once the release has left it. It also knows its own words again. An
// earlier version had only the first one.
export const waitingWords = {
  old: 'waiting',
  en: 'Published, waits until the product names the release',
  ru: 'Опубликован, ждёт, когда продукт назовёт релиз',
}
export const waits = (d: Development) => !!d.active && Object.values(waitingWords).includes(d.active.step)
const textOf = (graph: object) => createHash('sha256').update(JSON.stringify(graph)).digest('hex')
const saved = (release: number, edition: number) => {
  try {
    const file = read<{ graph?: object }>(openFile(`release-${release}.${edition}.json`))
    return file?.graph && textOf(file.graph)
  } catch {
    return
  }
}
// Whether the finished release left this container. A step in Baag is no evidence of it,
// because every connection for work can write one.
export const left = (m: Memory | undefined, d: Development, s: Pick<Settings, 'publish'>) =>
  !!m?.pushed && (!s.publish || m.calls === null || m.published === m.pushed) && madeFor(m, d)
type Named = { edition: number; mark?: string }
// What the version file of a commit says about this release.
export function sendings(d: Development, s: Pick<Settings, 'folder' | 'manifest'>) {
  // The marks of each edition. One that was sent without a mark has `undefined` among them.
  const marks = new Map<unknown, Set<unknown>>()
  for (const { edition, mark } of [...(d.earlier ?? []), d]) {
    const known = marks.get(edition)
    if (known) known.add(mark)
    else marks.set(edition, new Set([mark]))
  }
  // Which sending this text names. With any other mark the same number is another release.
  const names = (text: string): Named | undefined => {
    try {
      const { release, edition = 1, mark } = JSON.parse(text)
      if (release === d.release && marks.get(edition)?.has(mark)) return { edition, mark }
    } catch {}
  }
  // The same for the file in a commit or a tree of Git. Only an ordinary file counts: of a link
  // Git would give the target as its text.
  const named = async (commit: string) => {
    const git = async (...args: string[]) =>
      (await execute('git', args, { cwd: s.folder, timeout: 60000 })).stdout
    try {
      if ((await git('ls-tree', '--full-tree', commit, '--', s.manifest)).startsWith('100'))
        return names(await git('show', `${commit}:${s.manifest}`))
    } catch {}
  }
  // Whether it names the release as Baag expects it: the present edition with any of its marks,
  // or without one if this edition never had any.
  const expects = (now: Named | undefined) =>
    now?.edition === d.edition && (now.mark !== undefined || marks.get(d.edition)!.size === 1)
  const expected = async (commit: string) => expects(await named(commit))
  return { names, named, expects, expected }
}
// The branch of the product as the clone knows it. Always by its whole name, because a tag can have
// the same short one, and Git would take the tag.
export const branchOf = (s: Pick<Settings, 'branch'>) => 'refs/remotes/origin/' + s.branch
// Asks the server for the branch. If that fails, it says what Git has printed, and whether the
// server has answered that there is no such branch. Otherwise it gave no answer, and its last one
// counts.
async function fetched(s: Pick<Settings, 'folder' | 'branch'>) {
  const git = (...args: string[]) => execute('git', args, { cwd: s.folder, timeout: 60000 })
  const theirs = 'refs/heads/' + s.branch
  try {
    await git('fetch', '--quiet', 'origin', `+${theirs}:${branchOf(s)}`)
  } catch (e) {
    const missing = await git('ls-remote', '--exit-code', 'origin', theirs).then(
      () => false,
      // Git keeps this number for a server that has answered and has nothing of that name.
      (e: { code?: unknown }) => e.code === 2,
    )
    return { failed: (e as Error).message, missing }
  }
}
// The same without the memory, which a new volume or another clone does not have: Baag waits
// for the product, and its published branch names this release.
export async function published(
  d: Development,
  s: Pick<Settings, 'folder' | 'branch' | 'manifest'>,
  refresh = false,
) {
  if (!waits(d)) return false
  if (refresh) await fetched(s)
  return sendings(d, s).expected(branchOf(s))
}
// The commit in the note of the step `waiting`, as the container reports it.
export const noted = (d: Development) =>
  waits(d)
    ? /^(?:Published as|Опубликован как) ([0-9a-f]{12,64})$/.exec(d.active!.note ?? '')?.[1]
    : undefined
// Where the container left the branch. An earlier one has only remembered what it pushed. If
// nothing says it, it is the branch as it is now.
export const stoodOf = (m: Memory | undefined, d: Development) => m?.stood ?? m?.pushed ?? noted(d)

export type Standing = {
  // The last commit of the branch.
  now: string
  // What Git has printed, if the server gave no answer. Then this is what the clone knows.
  unanswered?: string
  // The server has answered that the branch does not exist. Then `now` is what the clone still knows.
  missing: boolean
  // The branch has the commit in `pushing`.
  arrived: boolean
  // The branch has everything that it had, and still names the same edition with the same mark.
  holds: boolean
  // This edition was published where the container left the branch.
  released: boolean
}
// The one question before anything goes on: whether the branch is where the container left it.
// It does not matter who has made a commit or how.
export async function standing(
  d: Development,
  s: Pick<Settings, 'folder' | 'branch' | 'manifest'>,
  { stood, pushing }: Pick<Memory, 'stood' | 'pushing'>,
): Promise<Standing> {
  const git = async (...args: string[]) =>
    (await execute('git', args, { cwd: s.folder, timeout: 60000 })).stdout.trim()
  const { failed, missing = false } = (await fetched(s)) ?? {}
  const unanswered = missing ? undefined : failed
  const now = await git('rev-parse', '--verify', branchOf(s) + '^{commit}').catch((e) => {
    if (missing) return ''
    throw failed ? Error(failed) : e
  })
  // A commit that the clone does not have is in no history.
  const has = (commit: string) =>
    git('merge-base', '--is-ancestor', commit, now).then(
      () => true,
      () => false,
    )
  const arrived = !!pushing && (await has(pushing))
  const from = arrived ? pushing : (stood ?? now)
  const { named } = sendings(d, s)
  const [before, after] = [await named(from), await named(now)]
  const same = !before || (after?.edition === before.edition && after.mark === before.mark)
  // Only the server can say that a push did not arrive.
  const lost = !!pushing && !arrived && !unanswered
  return {
    now,
    unanswered,
    missing,
    arrived,
    holds: !missing && !lost && same && (await has(from)),
    released: before?.edition === d.edition,
  }
}
// The owner reads it as the reason of the block.
export function movedAway(
  d: Development,
  s: Pick<Settings, 'branch'>,
  { released, missing }: Pick<Standing, 'released' | 'missing'>,
) {
  if (d.project.language === 'ru')
    return `${released ? `${d.name} опубликован, но ветка ${s.branch} продукта уже не там, где её оставил контейнер.` : `Ветка ${s.branch} продукта не там, где её оставил контейнер, поэтому ${d.name} дальше не публикуется.`} ${missing ? 'На сервере её больше нет. Посмотрите почему и создайте её снова, потому что без неё контейнеру не с чего начать. Затем' : 'Кто-то отменил коммиты, переписал историю или изменил релиз в файле версии, либо отправка оборвалась и не дошла. Посмотрите почему,'} решите, нужен ли этот релиз в продукте, и отправьте его ещё раз. Тогда контейнер начнёт с того, что сейчас есть в ветке, и построит всё заново.`
  return `${released ? `${d.name} was published, but the branch ${s.branch} of the product is not where the container left it any more.` : `The branch ${s.branch} of the product is not where the container left it, so ${d.name} is not published any further.`} ${missing ? 'It does not exist on the server any more. Look why, and create it again, because the container has nothing to begin with without it. Then' : 'Somebody has undone commits, rewritten the history or changed the release in the version file, or a push broke off and did not arrive. Look why,'} decide whether the product should have this release, and send it again. The container then begins with what the branch has now and builds everything again.`
}

export type Change = {
  change: 'added' | 'changed' | 'removed'
  item: { id: string; kind: string; title: string; text: string }
  before?: object
}
export type Rework = { id: string; kind: string; title: string; change: string; edition: number }

// Baag understood and says no. Asking again gives the same answer.
// With `closed` it does not let the container in at all, and otherwise it refuses only this.
export class Refused extends Error {
  closed = false
}
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

export class Baag {
  readonly #s: Pick<Settings, 'baag' | 'key'>
  readonly #waits: number[]
  readonly #ends: () => AbortSignal
  // The last state that came in pages, and the question for no more than its last entry.
  #paged?: { whole: Development; tail: object }
  // How long to wait before each further try while Baag does not answer, and what ends one try.
  constructor(
    s: Pick<Settings, 'baag' | 'key'>,
    waits: number[] = [],
    ends = () => AbortSignal.timeout(60000),
  ) {
    this.#s = s
    this.#waits = waits
    this.#ends = ends
  }
  async #ask(path: string, body?: object): Promise<any> {
    for (let i = 0; ; i++) {
      let trouble: string
      try {
        const r = await fetch(new URL(path, this.#s.baag), {
          method: body ? 'POST' : 'GET',
          signal: this.#ends(),
          headers: {
            Authorization: 'Bearer ' + this.#s.key,
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        })
        if (r.ok) return await r.json()
        const text = (await r.text()).slice(0, 300)
        if (r.status < 500 && r.status !== 429)
          throw Object.assign(new Refused(`Baag answered ${r.status}: ${text}`), { closed: true })
        trouble = r.status + ' ' + text
      } catch (e) {
        if (e instanceof Refused) throw e
        trouble = (e as Error).message
      }
      if (i >= this.#waits.length) throw Error(`Baag does not answer at ${this.#s.baag}: ${trouble}`)
      await pause(this.#waits[i])
    }
  }
  async #rpc(method: string, params: object) {
    const { result, error } = await this.#ask('/mcp', { jsonrpc: '2.0', id: 1, method, params })
    if (error) throw new Refused(error.message)
    return result
  }
  async call<T>(name: string, args: object = {}): Promise<T> {
    const { isError, content } = await this.#rpc('tools/call', { name, arguments: args })
    if (isError) throw new Refused(content[0].text)
    return JSON.parse(content[0].text)
  }
  // A key that could change the specification does not belong into this container.
  async onlyWork() {
    const { tools } = await this.#rpc('tools/list', {})
    const names = (tools as { name: string }[]).map((t) => t.name)
    if (names.includes('prepare') || !names.includes('report'))
      throw Error('The key in ' + settingsFile() + ' has to be of a connection with Do the work')
  }
  // One short answer that says how the release is. In a long state it has only a part of each list.
  first = () => this.call<Page>('development')
  // All of it or an error. A part would look as if the rest of the work was finished.
  async development(): Promise<Development> {
    for (let i = 1; ; i++) {
      const first = await this.first()
      if (!first.next && !first.total) return first
      try {
        return await this.#rest(first)
      } catch (e) {
        // The release has changed between two pages.
        if (!(e instanceof Refused)) throw e
        if (i >= 5) throw Error('The state of the release could not be read to its end: ' + e.message)
      }
    }
  }
  // The runs of a release, the latest ones if not all of them fit into the answer.
  async runs(release: number) {
    type Kept = { node?: string; task?: number; program?: string; state: string }
    const { runs } = await this.call<{ runs?: Kept[] }>('development', { release, show: 'runs' })
    if (!Array.isArray(runs)) throw Error('BAAG did not give the runs of the release')
    return runs
  }
  // The same, as fast as it can be. A state in pages takes several long answers, and the first of
  // them is old when the last one comes. If it was read before, one short question is enough: BAAG
  // refuses it if anything but a step or a run has changed since.
  async latest(): Promise<Development> {
    if (this.#paged) {
      const { whole, tail } = this.#paged
      try {
        const { total, next: _, ...head } = await this.call<Page>('development', tail)
        // The project has no release any more, and then BAAG does not compare anything.
        if (!total) throw new Refused('No pages')
        const lists = Object.fromEntries(
          listNames.map((name) => [name, (whole as unknown as Record<string, unknown>)[name]]),
        )
        return { ...head, ...lists, tasks: structuredClone(whole.tasks) }
      } catch (e) {
        if (!(e instanceof Refused) || e.closed) throw e
        this.#paged = undefined
      }
    }
    return this.development()
  }
  async #rest(first: Page): Promise<Development> {
    const pages = [first]
    for (let next = first.next; next; next = pages.at(-1)!.next)
      pages.push(await this.call<Page>('development', next))
    // The last one knows best who works now.
    const { total: _, next: __, ...head } = pages.at(-1)!
    const lists = listNames.map((name) => {
      // Every page has to say how much there is. Without it a part would pass for the whole.
      const count = first.total?.[name]
      if (!Number.isInteger(count) || pages.some((page) => page.total?.[name] !== count))
        throw Error(`BAAG did not give the same full number of ${name} of the release in every page`)
      const all = pages.flatMap((page) => (page as unknown as Record<string, unknown[]>)[name] ?? [])
      if (all.length !== count)
        throw Error(`BAAG gave ${all.length} of ${count} entries of ${name} of the release`)
      return [name, all]
    })
    const whole: Development = { ...head, ...Object.fromEntries(lists) }
    const tasks = whole.tasks.toSorted((a, b) => a.number - b.number)
    const count = lists.reduce((sum, [, all]) => sum + all.length, 0)
    // Whoever works with the tasks can change them, so these are its own.
    if (first.next && count)
      this.#paged = {
        whole: { ...whole, tasks: structuredClone(tasks) },
        // Without its number, so that a next release does not count as this one.
        tail: { ...first.next, release: undefined, offset: count - 1 },
      }
    return { ...whole, tasks }
  }
  // The same intent on every try, so that a lost answer writes nothing twice.
  report = (report: object, intent: string = randomUUID()) =>
    this.call<{ uncovered?: string[] }>('report', { intent, report })
  // The version that waits for a review. An earlier BAAG does not know the question.
  request = () =>
    this.call<{ project: { language: string }; request: { review: string } | null }>('review_request')
  reviewed = (report: object, intent: string = randomUUID()) =>
    this.call('review_report', { intent, report })
  version = <T>(review: string) => this.#ask(`/mcp?review=${encodeURIComponent(review)}`) as Promise<T>
  async changes() {
    const changes: Change[] = []
    let reworked: Rework[] = []
    for (let next: object | undefined = { limit: 50 }; next;) {
      const page: { changes: Change[]; reworked?: Rework[]; next?: object } = await this.call(
        'changes',
        next,
      )
      changes.push(...page.changes)
      reworked = page.reworked ?? reworked
      next = page.next
    }
    return { changes, reworked }
  }
  file = (release: number, edition: number) =>
    this.#ask(`/mcp?release=${release}&edition=${edition}`) as Promise<{ graph: Change['item'][] }>
  async approval(d: Development): Promise<Approval> {
    const [release, edition] = [d.release!, d.edition]
    const text = await this.#text(release, edition)
    return { project: d.project.id, release, edition, text, ...(d.mark ? { mark: d.mark } : {}) }
  }
  // Whether what was made for this approval belongs to the release. A mark says it alone: the
  // release has it now or had it in an earlier sending. Without one the project still has to
  // have the same text under this number and edition.
  async follows(before: Approval | undefined, d: Development) {
    if (before?.project !== d.project.id || before.release !== d.release) return false
    const { mark } = before
    if (mark) return d.sent?.mark === mark || !!d.earlier?.some((x) => x.mark === mark)
    if (before.edition > d.edition) return false
    return (await this.#text(before.release, before.edition)) === before.text
  }
  // The memory of a container of BAAG 0.5.0 does not name its approval. It is known by the time
  // when the owner sent it, and by the text that lies next to it.
  async earlier(key: string | undefined, d: Development): Promise<Approval | undefined> {
    const sent = [...(d.sent ? [{ ...d.sent, edition: d.edition }] : []), ...(d.earlier ?? [])]
    const of = sent.find((x) => key === `${d.release}.${x.edition}.${x.time}`)
    if (!of) return
    const [release, { edition, mark }] = [d.release!, of]
    // An edition that was opened and not yet planned has no text here, and neither has one
    // whose file broke off. Then the edition before it says whether this is the same project.
    for (let at = edition; at > 0; at--) {
      const known = saved(release, at)
      if (!known) continue
      if (known !== (await this.#text(release, at))) return
      const text = at === edition ? known : await this.#text(release, edition)
      return { project: d.project.id, release, edition, text, ...(mark ? { mark } : {}) }
    }
  }
  #text = async (release: number, edition: number) => textOf((await this.file(release, edition)).graph)
}
// The memory of the command, for everybody who reads it. What an earlier container has written is
// brought to the present form first, so that nobody overlooks what it knows of this release.
export async function remembered<T extends Memory>(baag: Baag, d: Development): Promise<T | undefined> {
  const file = stateFile('work.json')
  const stored = read<T & { release?: number }>(file)
  if (!stored) return
  let known = marked(stored)
  if (!known.approval && known.release === d.release) {
    const { release, ...rest } = known
    const key = release + '.' + known.key
    const approval = await baag.earlier(key, d)
    if (approval) known = { ...rest, approval, key } as typeof known
  }
  // Work from before marks existed belongs to the release by its text, and has the mark from now on.
  const { approval } = known
  if (approval && !approval.mark && d.mark && (await baag.follows(approval, d)))
    known = { ...known, approval: { ...approval, mark: d.mark } }
  if (known === stored) return known
  // Another command can have written it meanwhile, and then that one knows better.
  if (JSON.stringify(read(file)) !== JSON.stringify(stored)) return remembered(baag, d)
  write(file, known)
  return known
}
