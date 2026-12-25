// The link between Baag and the agents on this computer. It asks Baag for
// events, starts executors for single tasks and reports what a tester found.
// It has no dependencies and knows nothing about Pi Roam: server.ts connects
// the two, and bin.ts is the command that an agent uses, see roles/lead.md.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, uptime } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export type Executor = {
  // Gets the task on its standard input and answers on its standard output.
  command: string[]
  minutes?: number
}
export type Settings = {
  name: string
  baag: string
  // The checkout of the product. Executors never work in it directly.
  folder: string
  // Two connections for work. The second one belongs to the tester alone.
  keys: { work: string; check?: string }
  executors: Record<string, Executor>
  developer: string
  tester?: string
  // Executors that work at the same time.
  parallel?: number
  // Starts of one task or check before a person has to look.
  attempts?: number
  // A model for the team lead. Left out, Pi Roam uses its own default.
  lead?: { model?: { provider: string; model: string; thinking: string } }
}
type Role = 'developer' | 'tester'
type Task = {
  title: string
  items: string[]
  notes?: string
  executor?: string
  version?: string
  // The release that a tester checks. An author always works on the current one.
  release?: number
}
// The event about finished work, as Baag sends it.
type Done = { num: number; kind: 'done'; task: string; release: number; items: string[]; version: string }
export type Run = {
  id: string
  role: Role
  title: string
  items: string[]
  release: number
  executor: string
  attempt: number
  started: number
  folder: string
  branch?: string
  version?: string
  task: string
  // Two halves that a tester joins in its answer. Its task has them apart, so a
  // program that only repeats what it was given has not answered.
  halves?: [string, string]
}
export type Result = { state: 'done' | 'failed' | 'stopped' | 'late'; text: string; ended: number }
type State = {
  last?: number
  // News for the team lead that Pi Roam has not confirmed yet.
  sending?: { id: string; text: string }
  waiting: string[]
  told: Record<string, number>
  sent: number
  project?: string
  session?: string
}

export const settingsFile = () => process.env.BAAG_LINK || join(homedir(), '.config/baag/link.json')
const stateRoot = () => process.env.BAAG_LINK_STATE || join(homedir(), '.local/state/baag')
const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8'))
// A power cut leaves either the old file or the new one.
function writeJson(file: string, value: unknown) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const to = openSync(file + '.new', 'w', 0o600)
  try {
    writeFileSync(to, JSON.stringify(value, null, 1))
    fsyncSync(to)
  } finally {
    closeSync(to)
  }
  renameSync(file + '.new', file)
}
// One damaged file says nothing about the others, so it is put aside for a person.
const damaged = '.damaged'
function record<T>(file: string): T | undefined {
  if (!existsSync(file)) return
  try {
    return readJson<T>(file)
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e
    renameSync(file, file + damaged)
  }
}
export function settings(name?: string): Settings[] {
  const file = settingsFile()
  if (!existsSync(file)) return []
  if (process.platform !== 'win32' && statSync(file).mode & 0o077)
    throw Error('Other people can read ' + file + '. Run: chmod 600 ' + file)
  let projects: Settings[]
  try {
    projects = readJson<{ projects: Settings[] }>(file).projects
  } catch {
    // The message of the parser would show a part of the file, and it has keys.
    throw Error(file + ' is not valid JSON')
  }
  for (const p of projects) {
    for (const key of Object.values(p.keys))
      if (!/^[\w.~+/=-]+$/.test(key))
        throw Error('A token in ' + file + ' has a character that no token has. Copy it again')
    if (!/^[\w-]{1,60}$/.test(p.name)) throw Error('A project name has letters, digits, - and _ only')
    for (const role of [p.developer, ...(p.tester ? [p.tester] : [])])
      if (!p.executors[role]?.command?.length) throw Error('No executor ' + role + ' in ' + file)
    if (p.tester && !p.keys.check) throw Error('The tester needs a connection of its own: keys.check')
    if (p.keys.check === p.keys.work)
      throw Error('keys.work and keys.check are the same. Create a second connection for the tester')
  }
  return name ? projects.filter((p) => p.name === name) : projects
}
// The start of this computer. A process number means nothing after it.
const starting = 20000
const boot = () => Date.now() - uptime() * 1000
const sameBoot = (then = 0) => Math.abs(then - boot()) < 120000
function endGroup(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal)
  } catch {
    // It has ended in the meantime.
  }
}
// Who a process is, not only its number, because numbers are used again.
function birth(pid: number) {
  try {
    return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return ''
  }
}
const groupExists = (pid: number) => {
  try {
    process.kill(-pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}
// The system itself drops this lock when its process ends in any way. So it is
// never left behind by a power cut and never taken from someone who still works.
function hold(file: string, wait = 0): (() => void) | undefined {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(file, { timeout: wait })
  try {
    db.exec('BEGIN EXCLUSIVE')
  } catch (e) {
    db.close()
    if (/locked|busy/i.test((e as Error).message)) return
    throw e
  }
  return () => db.close()
}
function held(file: string) {
  if (!existsSync(file)) return false
  const db = new DatabaseSync(file, { readOnly: true, timeout: 0 })
  try {
    db.prepare('SELECT count(*) FROM sqlite_schema').get()
    return false
  } catch (e) {
    if (/locked|busy/i.test((e as Error).message)) return true
    throw e
  } finally {
    db.close()
  }
}
// One folder and one branch for one number, also on a disk that does not tell
// capital letters apart.
export function runId(role: Role, number: string) {
  const plain = /^[a-z0-9][a-z0-9_-]{0,59}$/.test(number) && !/-[0-9a-f]{10}$/.test(number)
  const name = plain
    ? number
    : number
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .slice(0, 40) +
      '-' +
      createHash('sha256').update(number).digest('hex').slice(0, 10)
  return (role === 'tester' ? 'check-' : 'task-') + name
}
// Baag understood the request and says no. Asking again gives the same answer.
export class Refused extends Error {}
const cut = (text: string, size: number) =>
  text.length > size ? text.slice(0, size) + '\n… (cut, the whole answer is in the file)' : text

export class Link {
  readonly s: Settings
  readonly dir: string
  // The folder with bin.ts and the roles.
  readonly home: string
  constructor(s: Settings, home: string) {
    this.s = s
    this.home = home
    this.dir = join(stateRoot(), s.name)
  }
  state(): State {
    const file = join(this.dir, 'state.json')
    return existsSync(file) ? readJson<State>(file) : { waiting: [], told: {}, sent: 0 }
  }
  save(state: State) {
    writeJson(join(this.dir, 'state.json'), state)
  }
  async call(tool: string, args: unknown = {}, key = this.s.keys.work) {
    const r = await fetch(new URL('/mcp', this.s.baag), {
      method: 'POST',
      signal: AbortSignal.timeout(30000),
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: tool, arguments: args },
      }),
    })
    if (!r.ok) throw Error('Baag answered ' + r.status + ': ' + (await r.text()).slice(0, 300))
    const { result, error } = (await r.json()) as {
      error?: { message: string }
      result?: { isError?: boolean; content: { text: string }[] }
    }
    const text = error?.message ?? result?.content[0]?.text ?? ''
    if (error || result?.isError) throw new Refused(text)
    return JSON.parse(text)
  }
  async events(after: number) {
    const r = await fetch(new URL('/api/events?after=' + after, this.s.baag), {
      signal: AbortSignal.timeout(30000),
      headers: { Authorization: 'Bearer ' + this.s.keys.work },
    })
    if (!r.ok) throw Error('Baag answered ' + r.status + ' to the question about events')
    return (await r.json()) as {
      release: number
      last: number
      more: boolean
      events: ({ num: number; kind: string } & Record<string, unknown>)[]
    }
  }

  runs() {
    const dir = join(this.dir, 'runs')
    return existsSync(dir) ? readdirSync(dir).flatMap((id) => this.find(id) ?? []) : []
  }
  path(id: string, ...more: string[]) {
    return join(this.dir, 'runs', id, ...more)
  }
  run(id: string) {
    const run = this.find(id)
    if (!run)
      throw Error('Nothing is known about ' + id + (this.lost(id) ? ', its record is damaged' : ''))
    return run
  }
  lost(id: string) {
    return existsSync(this.path(id, 'run.json' + damaged))
  }
  find(id: string) {
    const run = record<Run>(this.path(id, 'run.json'))
    if (!run) return
    const result = record<Result>(this.path(id, 'result.json'))
    // It has a few seconds to begin. Then its keeper holds the lock to its end.
    const begins =
      !existsSync(this.path(id, 'executor.json')) && Date.now() - run.started < starting && !result
    const works = begins || held(this.path(id, 'keeper.lock'))
    const state = result ? result.state : works ? 'working' : 'interrupted'
    return { ...run, result, state: state as Result['state'] | 'working' | 'interrupted' }
  }
  git(folder: string, ...args: string[]) {
    return this.exactly(folder, ...args).trim()
  }
  // A name can begin or end with a space.
  exactly(folder: string, ...args: string[]) {
    return execFileSync('git', ['-C', folder, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 2 ** 20,
    })
  }

  // One executor for one task in a checkout of its own. The same number goes on
  // in the same checkout, and a number that is being worked on is refused.
  async start(role: Role, number: string, task: Task) {
    const release = hold(join(this.dir, 'starting.lock'))
    if (!release) throw Error('Another executor is just being started. Try again.')
    try {
      return await this.begin(role, number, task)
    } finally {
      release()
    }
  }
  private async begin(role: Role, number: string, task: Task) {
    const id = runId(role, number)
    const before = this.find(id)
    if (before?.state === 'working') throw Error(number + ' is being worked on already')
    const attempt = (before?.attempt ?? 0) + 1
    const attempts = this.s.attempts ?? 3
    if (attempt > attempts)
      throw Error(
        number + ' was started ' + attempts + ' times. Ask the person before you go on, or split it.',
      )
    if (this.runs().filter((r) => r.state === 'working').length >= (this.s.parallel ?? 2))
      throw Error('Enough executors are working. Wait for one of them.')
    const executor = task.executor ?? this.s[role]!
    if (!this.s.executors[executor]) throw Error('No executor ' + executor + ' in the settings')
    const current: number = (await this.call('backlog', { limit: 1 })).release
    const release = task.release ?? current
    if (release !== current) throw new Refused(newer(release, current))
    const parts: string[] = []
    for (const item of task.items) parts.push(await this.describe(item, release))
    const halves: Run['halves'] =
      role === 'tester' ? [randomBytes(4).toString('hex'), randomBytes(4).toString('hex')] : undefined
    // Two authors never share a checkout.
    this.endLeft(id)
    const folder = join(this.dir, 'trees', id)
    const branch = role === 'developer' ? 'baag/' + id : undefined
    // A tester always gets exactly the version, without traces of an earlier try.
    if (role === 'tester') this.clean(id)
    if (!existsSync(folder)) {
      this.git(this.s.folder, 'worktree', 'prune')
      const how = !branch
        ? ['--detach', folder, task.version!]
        : this.git(this.s.folder, 'branch', '--list', branch)
          ? [folder, branch]
          : ['-b', branch, folder, 'HEAD']
      this.git(this.s.folder, 'worktree', 'add', ...how)
    }
    const notes = task.notes ? '\n\n## Notes of the team lead\n\n' + task.notes : ''
    const again =
      (before || this.lost(id)) && role === 'developer'
        ? '\n\n## Earlier attempt\n\nSomeone worked on this task here before and stopped (' +
          (before?.state ?? 'nobody knows how') +
          '). Look at the state of the files first.'
        : ''
    const run: Run = {
      id,
      role,
      title: task.title,
      items: task.items,
      release,
      executor,
      attempt,
      started: Date.now(),
      folder,
      branch,
      version: task.version,
      task: number,
      halves,
    }
    if (role === 'developer')
      await this.call('report', {
        intent: ['start', id, release, attempt, run.started].join('-'),
        report: {
          op: 'tasks',
          release,
          tasks: [{ number, title: task.title, items: task.items, state: 'working' }],
        },
      })
    writeAll(this.path(id), {
      'prompt.md':
        readFileSync(join(this.home, 'roles', role + '.md'), 'utf8').trim() +
        '\n\n# Task ' +
        number +
        ': ' +
        task.title +
        notes +
        again +
        (halves
          ? '\n\nThe `check` of your answer is ' +
            halves[0] +
            ' and ' +
            halves[1] +
            ' written together as one word.'
          : '') +
        '\n\n# What was approved (release ' +
        release +
        ')\n\n' +
        parts.join('\n\n') +
        '\n',
    })
    rmSync(this.path(id, 'stop'), { force: true })
    rmSync(this.path(id, 'result.json'), { force: true })
    run.started = Date.now()
    writeJson(this.path(id, 'run.json'), run)
    // It goes on when Pi Roam restarts, so it is no child of this process.
    const child = spawn(process.execPath, [join(this.home, 'bin.ts'), 'exec', this.s.name, id], {
      detached: true,
      stdio: 'ignore',
      env: process.env,
    })
    child.on('error', () => {})
    child.unref()
    // The next start may come only when this one can be seen.
    const known = () => {
      const file = this.path(id, 'executor.json')
      if (!existsSync(file)) return false
      const { pid, born } = readJson<{ pid?: number; born: string }>(file)
      return !pid || !!born
    }
    while (!known() && !existsSync(this.path(id, 'result.json'))) {
      if (Date.now() - run.started > starting) throw Error('The executor of ' + number + ' did not start')
      await new Promise((r) => setTimeout(r, 50))
    }
    return run
  }
  // The keeper of an earlier attempt may have been killed alone, and then its
  // executor still works. Only a process that is surely this one is ended.
  endLeft(id: string) {
    const file = this.path(id, 'executor.json')
    if (!existsSync(file)) return
    const { pid, boot: then, born } = readJson<{ pid?: number; boot: number; born: string }>(file)
    if (pid && sameBoot(then) && groupExists(pid)) {
      const now = birth(pid)
      if (now && now === born) endGroup(pid, 'SIGKILL')
      // Without a known start nobody can say that it is another process.
      else if (!now || !born)
        throw Error(
          `Processes of an earlier attempt may still work in ${join(this.dir, 'trees', id)}. Look at process group ${pid}, end it and try again.`,
        )
    }
    rmSync(file)
  }
  // The full text of an item with the examples that test it.
  async describe(id: string, current: number) {
    let release = current
    const read = async (): Promise<{ item: Record<string, unknown>; incoming: unknown }> =>
      this.call('read_spec', { item: id, release }).catch((e: Error) => {
        // What left the release still has its last text.
        if (!/not found/i.test(e.message) || !--release) throw e
        return read()
      })
    const { item, incoming } = await read()
    const gone =
      release < current ? `\n\n**This left the release. It should no longer be in the product.**` : ''
    const tests = (incoming as { from: string; type: string }[]).flatMap((l) =>
      l.type === 'tests' ? [l.from] : [],
    )
    const examples: Record<string, unknown>[] = []
    for (let i = 0; i < tests.length; i += 60) {
      const page = await this.call('read_spec', { items: tests.slice(i, i + 60), release })
      for (const { item } of page.items) examples.push(item)
    }
    const { id: _, kind, title, text, links, context, source, ...exact } = item
    const more = Object.keys(exact).length
      ? '\n\n```json\n' + JSON.stringify(exact, null, 1) + '\n```'
      : ''
    const linked = (links as { type: string; to: string; label?: string }[])
      .map((l) => `${l.type} ${l.to}${l.label ? ' (' + l.label + ')' : ''}`)
      .join(', ')
    return (
      `## ${id} · ${kind} · ${title}${gone}\n\n${text}${context ? '\n\n' + context : ''}${more}` +
      (linked ? '\n\nLinks: ' + linked : '') +
      examples
        .map((e) => {
          const { links: _l, source: _s, ...about } = e
          return '\n\nExample:\n\n```json\n' + JSON.stringify(about, null, 1) + '\n```'
        })
        .join('')
    )
  }
  stop(number: string) {
    const run = this.run(runId('developer', number))
    if (run.state !== 'working') return run.state
    writeFileSync(this.path(run.id, 'stop'), '')
    return 'stopping'
  }
  // Removes the checkout of a finished task, if the repository of the product has
  // everything that is in it. It saves nothing itself.
  clean(id: string) {
    const folder = join(this.dir, 'trees', id)
    if (!existsSync(folder)) return
    this.endLeft(id)
    if (id.startsWith('check-')) {
      // Nobody works in a checkout for a check, and the computer can have gone off
      // while it was being made. So whatever is left of it goes.
      try {
        this.git(this.s.folder, 'worktree', 'remove', '--force', folder)
      } catch {
        rmSync(folder, { recursive: true, force: true })
        this.git(this.s.folder, 'worktree', 'prune')
      }
      return
    }
    if (!this.own(folder)) throw Error(folder + ' is no checkout any more. Look at it yourself.')
    const found = this.only(folder)
    if (found)
      throw Error(`${folder} stays, because it has ${found}. Save what matters and remove it yourself.`)
    this.git(this.s.folder, 'worktree', 'remove', folder)
  }
  // What would be lost with a checkout. Without -z Git writes other names than ASCII
  // in a form of its own.
  only(folder: string) {
    const list = (...args: string[]) =>
      this.exactly(folder, ...args)
        .split('\0')
        .filter(Boolean)
    const named = (paths: string[]) =>
      paths.slice(0, 3).join(', ') + (paths.length > 3 ? ` and ${paths.length - 3} more` : '')
    const files = list('ls-files', '-z', '--stage', '-v')
    const at = (line: string) => line.slice(line.indexOf('\t') + 1)
    // A repository inside has its own history, whatever Git says about its files.
    const inner = files
      .filter((l) => /^\S 160000 /.test(l))
      .map(at)
      .filter((path) => {
        const inside = join(folder, path)
        return existsSync(inside) && (!statSync(inside).isDirectory() || readdirSync(inside).length)
      })
    if (inner.length) return 'another repository in ' + named(inner)
    // Git was told not to look at these.
    const hidden = files
      .filter((l) => /^[a-zS]/.test(l))
      .map(at)
      .filter((path) => existsSync(join(folder, path)))
    if (hidden.length) return 'files that Git does not compare: ' + named(hidden)
    const left = list(
      'status',
      '--porcelain=v1',
      '-z',
      '--no-renames',
      '--untracked-files=all',
      '--ignored',
    )
    if (left.length) return 'files that are in no commit: ' + named(left.map((l) => l.slice(3)))
    let head: string
    try {
      head = this.git(folder, 'rev-parse', '--verify', 'HEAD')
    } catch {
      return 'no commit'
    }
    if (
      !this.git(
        folder,
        'for-each-ref',
        '--count=1',
        '--contains',
        head,
        'refs/heads',
        'refs/tags',
        'refs/remotes',
      )
    )
      return 'the commit ' + head + ', which is in no branch'
  }
  // An executor can remove or damage its checkout. Then Git would answer about a
  // repository around it.
  own(folder: string) {
    try {
      return this.git(folder, 'rev-parse', '--show-toplevel') === realpathSync(folder)
    } catch {
      return false
    }
  }
  keep(run: Run) {
    const { folder } = run
    const branch = run.branch!
    if (!this.own(folder)) throw Error(folder + ' is no checkout any more. Look at it yourself.')
    // Git keeps at most the number of a repository inside of this one, not its files.
    const inner = [
      ...this.exactly(folder, 'ls-files', '-z', '--stage')
        .split('\0')
        .flatMap((l) => (l.startsWith('160000 ') ? [l.slice(l.indexOf('\t') + 1)] : [])),
      // It lists one that is new by its folder, and otherwise only files.
      ...this.exactly(folder, 'ls-files', '-z', '--others', '--exclude-standard')
        .split('\0')
        .flatMap((l) => (l.endsWith('/') ? [l.slice(0, -1)] : [])),
    ].filter((path) => statSync(join(folder, path, '.git'), { throwIfNoEntry: false })?.isDirectory())
    if (inner.length)
      throw Error(`${folder} has another repository in ${inner.join(', ')}. Move it away first.`)
    this.git(folder, 'add', '-A')
    if (this.git(folder, 'status', '--porcelain'))
      this.git(folder, 'commit', '--no-verify', '-qm', run.title + '\n\nBaag task ' + run.task)
    // The executor can have left its branch. What it made there gets a name too.
    const head = this.git(folder, 'rev-parse', 'HEAD')
    const holds = (a: string, b: string) => {
      try {
        this.git(folder, 'merge-base', '--is-ancestor', a, b)
        return true
      } catch {
        return false
      }
    }
    const ref = 'refs/heads/' + branch
    if (holds(head, ref)) return
    this.git(folder, 'update-ref', holds(ref, head) ? ref : ref + '-' + head.slice(0, 12), head)
  }
  // A branch moves on. Reports and checks name the commit itself.
  commit(version: string) {
    try {
      return this.git(this.s.folder, 'rev-parse', '--verify', '--end-of-options', version + '^{commit}')
    } catch {
      throw Error('there is no commit ' + version + ' in ' + this.s.folder)
    }
  }
  // What the team lead sends with `call report`.
  exact(args: { report?: { tasks?: { state?: string; version?: string }[] } }) {
    for (const t of args.report?.tasks ?? [])
      if (t.state === 'done' && t.version) t.version = this.commit(t.version)
    return args
  }

  // The process that waits for one executor. See start().
  async exec(id: string) {
    const release = hold(this.path(id, 'keeper.lock'), 5000)
    if (!release) throw Error(id + ' has a keeper already')
    const run = readJson<Run>(this.path(id, 'run.json'))
    const { command, minutes = 60 } = this.s.executors[run.executor]
    const out = openSync(this.path(id, 'answer.txt'), 'w', 0o600)
    const err = openSync(this.path(id, 'log.txt'), 'w', 0o600)
    const input = openSync(this.path(id, 'prompt.md'), 'r')
    let ended: Result['state'] | undefined
    const child = spawn(command[0], command.slice(1), {
      cwd: run.folder,
      detached: true,
      stdio: [input, out, err],
      // The executor learns nothing about the link from its surroundings.
      env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^BAAG_/i.test(k))),
    })
    const code = new Promise<number | string>((done) => {
      child.on('error', (e) => done(e.message))
      child.on('close', (code, signal) => done(code ?? signal ?? 1))
    })
    // The number comes first, because the question about the start takes a moment.
    const about = { pid: child.pid, keeper: process.pid, boot: boot(), born: '' }
    writeJson(this.path(id, 'executor.json'), about)
    if (child.pid) writeJson(this.path(id, 'executor.json'), { ...about, born: birth(child.pid) })
    const kill = (signal: NodeJS.Signals) => child.pid && endGroup(child.pid, signal)
    const end = (state: Result['state']) => {
      if (ended) return
      ended = state
      kill('SIGTERM')
      setTimeout(() => kill('SIGKILL'), 10000).unref()
    }
    const watch = setInterval(() => {
      if (existsSync(this.path(id, 'stop'))) end('stopped')
      else if (Date.now() - run.started > minutes * 60000) end('late')
    }, 500)
    const how = await code
    clearInterval(watch)
    for (const f of [out, err, input]) closeSync(f)
    const said = answerOf(readFileSync(this.path(id, 'answer.txt'), 'utf8'))
    const log = () => readFileSync(this.path(id, 'log.txt'), 'utf8').slice(-1500)
    let state = ended ?? (how === 0 && !said.failed ? 'done' : 'failed')
    let text = said.text || (state === 'done' ? '' : 'Ended with ' + how + '. ' + log())
    if (run.role === 'developer')
      try {
        // The work is kept whatever happened to its author.
        this.keep(run)
      } catch (e) {
        state = 'failed'
        text += '\nThe work could not be committed: ' + (e as Error).message
      }
    writeJson(this.path(id, 'result.json'), { state, text, ended: Date.now() } satisfies Result)
    release()
  }

  // Everything that waits: events of Baag, finished work and a check that was
  // cut off. The news for the team lead go out through `send`, which has to
  // accept the same id only once.
  async poll(send: (text: string, id: string, state: State) => Promise<Partial<State> | void>) {
    const release = hold(join(this.dir, 'polling.lock'))
    // Another process does the same right now.
    if (!release) return
    try {
      await this.look(send)
    } finally {
      release()
    }
  }
  private async look(send: (text: string, id: string, state: State) => Promise<Partial<State> | void>) {
    let state = this.state()
    if (state.last === undefined) {
      const lastEvent = await this.catchUp()
      state = {
        ...state,
        last: lastEvent,
        waiting: ['You are connected to Baag. Read the backlog and go on from there.'],
      }
      this.save(state)
    }
    for (let more = true; more;) {
      const news = await this.events(state.last!)
      for (const e of news.events) {
        if (e.kind !== 'done') state.waiting.push('Baag: ' + JSON.stringify(e))
        // Written before the event counts as seen. Seeing it again changes nothing.
        else if (this.s.tester) this.expect(e as Done)
      }
      more = news.more && news.last > state.last!
      if (news.events.length) this.save((state = { ...state, last: news.last }))
    }
    // Trouble with one check holds up neither the others nor the messages.
    const trouble = await this.checks(state)
    for (const run of this.runs())
      if (run.role === 'developer' && run.state !== 'working' && state.told[run.id] !== run.started) {
        state.told[run.id] = run.started
        state.waiting.push(this.outcome(run))
      }
    this.damagedRuns(state)
    if (!state.sending && state.waiting.length) {
      state.sent++
      state.sending = {
        id: 'baag-' + this.s.name + '-' + state.sent,
        text: this.intro() + state.waiting.join('\n\n'),
      }
      state.waiting = []
    }
    this.save(state)
    if (state.sending) {
      const kept = await send(state.sending.text, state.sending.id, state)
      this.save({ ...state, ...kept, sending: undefined })
    }
    if (trouble) throw trouble
  }
  intro() {
    const command = [process.execPath, join(this.home, 'bin.ts'), this.s.name]
      .map((w) => (/^[\w./-]+$/.test(w) ? w : "'" + w.replaceAll("'", "'\\''") + "'"))
      .join(' ')
    return `Your role is in ${join(this.home, 'roles/lead.md')}. Read it if you have not yet. The command: ${command}\n\n`
  }
  // Said once. The number can be started again and goes on in the same checkout.
  damagedRuns(state: State) {
    const dir = join(this.dir, 'runs')
    for (const id of existsSync(dir) ? readdirSync(dir) : [])
      if (id.startsWith('task-') && this.lost(id) && !state.told['damaged ' + id]) {
        state.told['damaged ' + id] = Date.now()
        state.waiting.push(
          `The record of ${id} cannot be read, so nobody knows what it was about and how it ended. Look at the branch baag/${id} and at ${join(this.dir, 'trees', id)}. The file is ${this.path(id, 'run.json' + damaged)}.`,
        )
      }
  }
  outcome(run: ReturnType<Link['run']>) {
    let head = ''
    try {
      if (run.branch && this.own(run.folder)) head = this.git(run.folder, 'rev-parse', '--verify', 'HEAD')
    } catch {
      // It began a branch without a commit.
    }
    return (
      `Task ${run.task} "${run.title}" by ${run.executor}: ${run.state}, attempt ${run.attempt}.` +
      (head ? ` Branch ${run.branch}, commit ${head}, folder ${run.folder}.` : '') +
      (run.state === 'interrupted'
        ? ' The computer or the executor stopped in between. Look at the branch and start it again if work is left.'
        : '\nIts answer, which is no proof:\n' + cut(run.result?.text ?? '', 6000)) +
      `\nFiles: ${this.path(run.id)}`
    )
  }

  // Work that was reported done before this link existed has to be checked too.
  async catchUp() {
    const { lastEvent } = await this.call('backlog', { limit: 1 })
    if (!this.s.tester) return lastEvent as number
    const open = new Set<string>()
    for (const state of ['done', 'own'])
      for (let next: object | undefined = { state, limit: 200 }; next;) {
        const page = await this.call('backlog', next)
        for (const { id } of page.items as { id: string }[]) open.add(id)
        next = page.next
      }
    // Only the last word about each task counts.
    const done = new Map<string, Done>()
    for (let after = 0, more = true; more;) {
      const news = await this.events(after)
      for (const e of news.events)
        if (e.kind === 'done' && e.num <= lastEvent) done.set((e as Done).task, e as Done)
      more = news.more && news.last > after && after < lastEvent
      after = news.last
    }
    for (const e of done.values()) if (e.items.some((i) => open.has(i))) this.expect(e)
    return lastEvent as number
  }
  // A tester gets every task that was reported done, exactly once.
  expect(e: Done) {
    const file = join(this.dir, 'checks', e.num + '.json')
    if (existsSync(file)) return
    let version = e.version
    try {
      version = this.commit(version)
    } catch {
      // checks() says so when it comes to it.
    }
    writeJson(file, { event: { ...e, version } })
  }
  async checks(state: State): Promise<Error | undefined> {
    const dir = join(this.dir, 'checks')
    if (!existsSync(dir)) return
    let trouble: Error | undefined
    for (const name of readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)))
      try {
        await this.check(state, join(dir, name))
      } catch (e) {
        trouble ??= e as Error
      }
    return trouble
  }
  private async check(state: State, file: string) {
    const check = readJson<{ event: Done; over?: true }>(file)
    if (check.over) return
    const { num, task, items, version, release } = check.event
    const id = runId('tester', String(num))
    const over = (text?: string) => {
      if (text) state.waiting.push(`Check of task ${task}: ${text}`)
      this.save(state)
      writeJson(file, { ...check, over: true })
      this.clean(id)
    }
    const run = this.find(id)
    if (run?.state === 'working') return
    const found =
      run?.state === 'done' ? statements(run.result!.text, items, run.halves!.join('')) : undefined
    if (found) {
      const said = found.filter((f) => f.result !== 'unknown')
      try {
        if (said.length)
          await this.call(
            'report',
            {
              // The same answer again after a break is the same report.
              intent: ['check', num, run!.started].join('-'),
              report: { op: 'observe', at: { release }, version, items: said },
            },
            this.s.keys.check,
          )
      } catch (e) {
        if (!(e instanceof Refused)) throw e
        const what = said.map((f) => f.item + ' ' + f.result + (f.note ? ' (' + f.note + ')' : ''))
        return over(
          `Baag did not take the answer: ${e.message} The tester said: ${what.join(', ')}. If it still matters, report the task done again for the current release.`,
        )
      }
      const open = found.filter((f) => f.result === 'unknown')
      return over(
        open.length
          ? 'could not be decided for ' + open.map((f) => `${f.item} (${f.note ?? ''})`).join(', ')
          : undefined,
      )
    }
    if ((run?.attempt ?? 0) >= (this.s.attempts ?? 3))
      return over('no usable answer after ' + run!.attempt + ' attempts. See ' + this.path(id))
    if (this.runs().filter((r) => r.state === 'working').length >= (this.s.parallel ?? 2)) return
    try {
      this.commit(version)
    } catch (e) {
      return over((e as Error).message + '. Report the full commit.')
    }
    try {
      await this.start('tester', String(num), { title: 'Check task ' + task, items, version, release })
    } catch (e) {
      // The release has moved on since, or an item is not there any more.
      if (e instanceof Refused) over(e.message)
      else if (!/just being started/.test((e as Error).message)) throw e
    }
  }
}
const newer = (release: number, current: number) =>
  `release ${current} came after release ${release}, for which it was reported done. Nothing was checked. Look at the task again and report it done for release ${current}.`
function writeAll(dir: string, files: Record<string, string>) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text, { mode: 0o600 })
}
// Plain text, or the JSON of `claude -p --output-format json`.
export function answerOf(out: string): { text: string; failed: boolean } {
  try {
    const last = JSON.parse(out)
    if (typeof last?.result === 'string') return { text: last.result, failed: !!last.is_error }
    if (last?.is_error) return { text: JSON.stringify(last).slice(0, 1500), failed: true }
  } catch {
    // It is text.
  }
  return { text: out.trim(), failed: false }
}
type Statement = { item: string; result: 'matches' | 'differs' | 'gone' | 'unknown'; note?: string }
// The tester's JSON block with the word that only its own answer can have. Anything
// but one clear word for each item is no answer: if it says two things about an
// item, nobody can tell which one it means.
export function statements(text: string, items: string[], check: string): Statement[] | undefined {
  const answers = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].flatMap((m) => {
    try {
      const block = JSON.parse(m[1])
      return [block]
    } catch {
      return []
    }
  })
  try {
    const found = (answers.length ? answers : [JSON.parse(text)]).flatMap((b) =>
      b?.check === check && Array.isArray(b.items) ? (b.items as Statement[]) : [],
    )
    const by = new Map(found.map((f) => [f.item, f]))
    for (const f of found)
      if (f.result !== by.get(f.item)!.result) throw Error('Two answers about ' + f.item)
    return items.map((item) => {
      const { result, note } = by.get(item)!
      if (!['matches', 'differs', 'gone', 'unknown'].includes(result)) throw Error('No result')
      if (result === 'differs' && !note?.trim()) throw Error('No note')
      return { item, result, ...(note?.trim() ? { note: note.trim().slice(0, 1200) } : {}) }
    })
  } catch {
    return undefined
  }
}
