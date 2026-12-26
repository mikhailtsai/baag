// The settings of the container and its only connection to Baag. The key can read releases
// and report about the work. It cannot read a draft or change the specification.
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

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
export function write(file: string, value: unknown) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file + '.new', JSON.stringify(value, null, 2), { mode: 0o600 })
  renameSync(file + '.new', file)
}
export function settings(): Settings {
  const s = read<Partial<Settings>>(settingsFile())
  if (!s) throw Error('There are no settings yet. Run baag setup in the container.')
  for (const name of ['baag', 'key', 'folder', 'branch', 'test', 'manifest'] as const)
    if (typeof s[name] !== 'string' || !s[name]) throw Error(settingsFile() + ' needs ' + name)
  return { minutes: 90, ...s, roles: { ...team, ...s.roles } } as Settings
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
  project: { name: string; language: string }
  release: number | null
  edition: number
  name: string
  state: 'idle' | 'development' | 'blocked' | 'implemented'
  sent?: { time: number; note?: string }
  active?: { step: string; task?: number }
  blocks: { edition: number; reason: string; items?: string[] }[]
  tasks: Task[]
  difference: { since: number | null; added: number; changed: number; removed: number }
  uncovered: string[]
}
export type Change = {
  change: 'added' | 'changed' | 'removed'
  item: { id: string; kind: string; title: string; text: string }
  before?: object
}
export type Rework = { id: string; kind: string; title: string; change: string; edition: number }

// Baag understood and says no. Asking again gives the same answer.
export class Refused extends Error {}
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
        if (r.status < 500 && r.status !== 429) throw new Refused(`Baag answered ${r.status}: ${text}`)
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
  development = () => this.call<Development>('development')
  // The same intent on every try, so that a lost answer writes nothing twice.
  report = (report: object, intent: string = randomUUID()) =>
    this.call<{ uncovered: string[] }>('report', { intent, report })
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
}
