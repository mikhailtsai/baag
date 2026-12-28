// The settings of the container and its only connection to Baag. The key can read releases
// and report about the work. It cannot read a draft or change the specification.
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
  roles: Record<Role, Program[]>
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
  return { minutes: 90, ...s, manifest, roles: { ...team, ...s.roles } } as Settings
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
  earlier?: { edition: number; time: number; mark?: string }[]
  active?: { step: string; task?: number }
  blocks: { edition: number; reason: string; items?: string[] }[]
  tasks: Task[]
  difference: { since: number | null; added: number; changed: number; removed: number }
  uncovered: string[]
}
// A state that is too long for one answer comes in pages, each with a part of the lists that
// `total` names. An earlier BAAG does not know them.
type Page = Development & { total?: Record<string, number>; next?: object }
const listNames = ['uncovered', 'tasks', 'earlier', 'blocks', 'findings']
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
  !!m?.pushed && (!s.publish || m.published === m.pushed) && madeFor(m, d)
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
// The same without the memory, which a new volume or another clone does not have: Baag waits
// for the product, and its published branch names this release.
export async function published(
  d: Development,
  s: Pick<Settings, 'folder' | 'branch' | 'manifest'>,
  refresh = false,
) {
  if (d.active?.step !== 'waiting') return false
  // Without an answer of the server the last one counts.
  if (refresh)
    await execute('git', ['fetch', '--quiet', 'origin', s.branch], {
      cwd: s.folder,
      timeout: 60000,
    }).catch(() => {})
  return sendings(d, s).expected('origin/' + s.branch)
}
const inGit = (folder: string) => {
  const git = async (...args: string[]) =>
    (await execute('git', args, { cwd: folder, timeout: 60000 })).stdout.trim()
  // The edition of the release that the version file of a commit names, or 0.
  const named = async (commit: string, manifest: string, wanted: number | null) => {
    try {
      const { release, edition = 1 } = JSON.parse(await git('show', `${commit}:${manifest}`))
      return release === wanted && Number.isInteger(edition) ? (edition as number) : 0
    } catch {
      return 0
    }
  }
  const commits = async (branch: string, manifest: string, time: number) => {
    // Another clock can have written an earlier time into a commit. The others still count.
    const since = `--since-as-filter=${new Date(time).toISOString()}`
    const found = await git('log', '--full-history', '--format=%H', since, branch, '--', manifest)
    return found ? found.split('\n') : []
  }
  return { git, named, commits }
}
// Whether the branch has named the release that Baag waits for, and does not any more.
// Then the product never reports it, and only a person knows if that was meant.
export async function withdrawn(
  d: Development,
  s: Pick<Settings, 'folder' | 'branch' | 'manifest'>,
): Promise<boolean> {
  if (d.active?.step !== 'waiting') return false
  const { git, named, commits } = inGit(s.folder)
  const names = async (commit: string) => (await named(commit, s.manifest, d.release)) === d.edition
  const branch = 'origin/' + s.branch
  const before = await git('rev-parse', branch).catch(() => '')
  try {
    await git('fetch', '--quiet', 'origin', s.branch)
  } catch {
    return false
  }
  if (await names(branch)) return false
  // The branch can also have been put back, and then only the earlier commit names it.
  for (const commit of [before, ...(await commits(branch, s.manifest, d.sent?.time ?? 0))])
    if (commit && (await names(commit))) return true
  return false
}
// The last commit of the branch, as it was fetched last, that named a later edition of the
// release than the branch names now, since the owner first sent the release. Its commits are
// still in the branch then, but what they did is not. The copy of the work can also name it.
export async function undone(
  d: Development,
  s: Pick<Settings, 'folder' | 'branch' | 'manifest'>,
  accepted: string,
): Promise<{ commit: string; stale: boolean } | undefined> {
  const { named, commits } = inGit(s.folder)
  const branch = 'origin/' + s.branch
  // All sendings stay, and a call does not take that many arguments.
  const sent = [...(d.earlier ?? []), ...(d.sent ? [d.sent] : [])]
  const first = sent.reduce((least, { time }) => Math.min(least, time), Infinity)
  const now = await named(branch, s.manifest, d.release)
  for (const commit of await commits(branch, s.manifest, Number.isFinite(first) ? first : 0))
    if ((await named(commit, s.manifest, d.release)) > now)
      return { commit, stale: (await named(accepted, s.manifest, d.release)) > now }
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
  // How long to wait before each further try while Baag does not answer.
  constructor(s: Pick<Settings, 'baag' | 'key'>, waits: number[] = []) {
    this.#s = s
    this.#waits = waits
  }
  async #ask(path: string, body?: object): Promise<any> {
    for (let i = 0; ; i++) {
      let trouble: string
      try {
        const r = await fetch(new URL(path, this.#s.baag), {
          method: body ? 'POST' : 'GET',
          signal: AbortSignal.timeout(60000),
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
  // All of it or an error. A part would look as if the rest of the work was finished.
  async development(): Promise<Development> {
    for (let i = 1; ; i++) {
      const first = await this.call<Page>('development')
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
    return { ...whole, tasks: whole.tasks.toSorted((a, b) => a.number - b.number) }
  }
  // The same intent on every try, so that a lost answer writes nothing twice.
  report = (report: object, intent: string = randomUUID()) =>
    this.call<{ uncovered?: string[] }>('report', { intent, report })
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
