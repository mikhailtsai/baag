#!/usr/bin/env node
// The link between Baag and the agents on this computer. It asks Baag for
// events, starts executors for single tasks and reports what a tester found.
// It has no dependencies and knows nothing about Pi Roam: server.ts connects
// the two. An agent uses it as a command, see roles/lead.md.
import { execFileSync, spawn } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, uptime } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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
type Task = { title: string; items: string[]; notes?: string; executor?: string; version?: string }
export type Run = {
  id: string
  role: Role
  title: string
  items: string[]
  release: number
  executor: string
  attempt: number
  started: number
  pid?: number
  boot?: number
  folder: string
  branch?: string
  version?: string
  task: string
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

const here = dirname(fileURLToPath(import.meta.url))
export const settingsFile = () => process.env.BAAG_LINK || join(homedir(), '.config/baag/link.json')
const stateRoot = () => process.env.BAAG_LINK_STATE || join(homedir(), '.local/state/baag')
const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8'))
// A power cut leaves either the old file or the new one.
function writeJson(file: string, value: unknown) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file + '.new', JSON.stringify(value, null, 1), { mode: 0o600 })
  renameSync(file + '.new', file)
}
export function settings(name?: string): Settings[] {
  const file = settingsFile()
  if (!existsSync(file)) return []
  if (process.platform !== 'win32' && statSync(file).mode & 0o077)
    throw Error('Other people can read ' + file + '. Run: chmod 600 ' + file)
  const { projects } = readJson<{ projects: Settings[] }>(file)
  for (const p of projects) {
    if (!/^[\w-]{1,60}$/.test(p.name)) throw Error('A project name has letters, digits, - and _ only')
    for (const role of [p.developer, ...(p.tester ? [p.tester] : [])])
      if (!p.executors[role]?.command?.length) throw Error('No executor ' + role + ' in ' + file)
    if (p.tester && !p.keys.check) throw Error('The tester needs a connection of its own: keys.check')
  }
  return name ? projects.filter((p) => p.name === name) : projects
}
// The start of this computer. A process number means nothing after it.
const boot = () => Date.now() - uptime() * 1000
const sameBoot = (then = 0) => Math.abs(then - boot()) < 120000
function endGroup(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal)
  } catch {
    // It has ended in the meantime.
  }
}
function alive(run: Run) {
  // Just being started.
  if (!run.pid) return Date.now() - run.started < 30000
  if (!sameBoot(run.boot)) return false
  try {
    process.kill(run.pid, 0)
    return true
  } catch {
    return false
  }
}
const cut = (text: string, size: number) =>
  text.length > size ? text.slice(0, size) + '\n… (cut, the whole answer is in the file)' : text

export class Link {
  readonly s: Settings
  readonly dir: string
  constructor(s: Settings) {
    this.s = s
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
    if (error || result?.isError) throw Error(text)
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
    return existsSync(dir)
      ? readdirSync(dir)
          .filter((id) => existsSync(join(dir, id, 'run.json')))
          .map((id) => this.run(id))
      : []
  }
  path(id: string, ...more: string[]) {
    return join(this.dir, 'runs', id, ...more)
  }
  run(id: string) {
    const run = readJson<Run>(this.path(id, 'run.json'))
    const result = existsSync(this.path(id, 'result.json'))
      ? readJson<Result>(this.path(id, 'result.json'))
      : undefined
    const state = result ? result.state : alive(run) ? 'working' : 'interrupted'
    return { ...run, result, state: state as Result['state'] | 'working' | 'interrupted' }
  }
  git(folder: string, ...args: string[]) {
    return execFileSync('git', ['-C', folder, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 2 ** 20,
    }).trim()
  }

  // One executor for one task in a checkout of its own. The same number goes on
  // in the same checkout, and a number that is being worked on is refused.
  async start(role: Role, number: string, task: Task) {
    const lock = join(this.dir, 'starting')
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    // A start takes seconds. An older mark was left by a power cut.
    if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > 120000)
      rmSync(lock, { recursive: true })
    try {
      mkdirSync(lock)
    } catch {
      throw Error('Another executor is just being started. Try again.')
    }
    try {
      return await this.begin(role, number, task)
    } finally {
      rmSync(lock, { recursive: true, force: true })
    }
  }
  private async begin(role: Role, number: string, task: Task) {
    const id = (role === 'tester' ? 'check-' : 'task-') + number.replace(/[^\w.-]/g, '_')
    const before = existsSync(this.path(id, 'run.json')) ? this.run(id) : undefined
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
    const { release } = await this.call('backlog', { limit: 1 })
    const parts = []
    for (const item of task.items) parts.push(await this.describe(item, release))
    const folder = join(this.dir, 'trees', id)
    const branch = role === 'developer' ? 'baag/' + id : undefined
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
      before && role === 'developer'
        ? '\n\n## Earlier attempt\n\nSomeone worked on this task here before and stopped (' +
          before.state +
          '). Look at the state of the files first.'
        : ''
    writeAll(this.path(id), {
      'prompt.md':
        readFileSync(join(here, 'roles', role + '.md'), 'utf8').trim() +
        '\n\n# Task ' +
        number +
        ': ' +
        task.title +
        notes +
        again +
        '\n\n# What was approved (release ' +
        release +
        ')\n\n' +
        parts.join('\n\n') +
        '\n',
    })
    // Its keeper may have been killed alone. Two authors never share a checkout.
    const left = this.path(id, 'executor.json')
    if (existsSync(left)) {
      const { pid, boot: then } = readJson<{ pid?: number; boot: number }>(left)
      if (!before?.result && pid && sameBoot(then)) endGroup(pid, 'SIGKILL')
      rmSync(left)
    }
    rmSync(this.path(id, 'result.json'), { force: true })
    rmSync(this.path(id, 'stop'), { force: true })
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
    writeJson(this.path(id, 'run.json'), run)
    // It goes on when Pi Roam restarts, so it is no child of this process.
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'exec', this.s.name, id], {
      detached: true,
      stdio: 'ignore',
      env: process.env,
    })
    child.unref()
    writeJson(this.path(id, 'run.json'), { ...run, pid: child.pid, boot: boot() })
    return run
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
    const examples = []
    for (const l of (incoming as { from: string; type: string }[]).filter((l) => l.type === 'tests'))
      examples.push((await this.call('read_spec', { item: l.from, release })).item)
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
    const run = this.run('task-' + number.replace(/[^\w.-]/g, '_'))
    if (run.state !== 'working') return run.state
    writeFileSync(this.path(run.id, 'stop'), '')
    return 'stopping'
  }
  // Removes the checkout of a finished task. Its branch stays.
  clean(id: string) {
    const folder = join(this.dir, 'trees', id)
    if (existsSync(folder)) this.git(this.s.folder, 'worktree', 'remove', '--force', folder)
  }

  // The process that waits for one executor. See start().
  async exec(id: string) {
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
    })
    writeJson(this.path(id, 'executor.json'), { pid: child.pid, boot: boot() })
    const kill = (signal: NodeJS.Signals) => endGroup(child.pid!, signal)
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
    const code = await new Promise<number | string>((done) => {
      child.on('error', (e) => done(e.message))
      child.on('close', (code, signal) => done(code ?? signal ?? 1))
    })
    clearInterval(watch)
    for (const f of [out, err, input]) closeSync(f)
    const said = answerOf(readFileSync(this.path(id, 'answer.txt'), 'utf8'))
    const log = () => readFileSync(this.path(id, 'log.txt'), 'utf8').slice(-1500)
    let state = ended ?? (code === 0 && !said.failed ? 'done' : 'failed')
    let text = said.text || (state === 'done' ? '' : 'Ended with ' + code + '. ' + log())
    if (run.role === 'developer')
      try {
        // The work is kept whatever happened to its author.
        this.git(run.folder, 'add', '-A')
        if (this.git(run.folder, 'status', '--porcelain'))
          this.git(run.folder, 'commit', '--no-verify', '-qm', run.title + '\n\nBaag task ' + run.task)
      } catch (e) {
        state = 'failed'
        text += '\nThe work could not be committed: ' + (e as Error).message
      }
    writeJson(this.path(id, 'result.json'), { state, text, ended: Date.now() } satisfies Result)
  }

  // Everything that waits: events of Baag, finished work and a check that was
  // cut off. The news for the team lead go out through `send`, which has to
  // accept the same id only once.
  async poll(send: (text: string, id: string, state: State) => Promise<Partial<State> | void>) {
    let state = this.state()
    if (state.last === undefined) {
      const { lastEvent } = await this.call('backlog', { limit: 1 })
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
        else if (this.s.tester) this.expect(e)
      }
      more = news.more && news.last > state.last!
      if (news.events.length) this.save((state = { ...state, last: news.last }))
    }
    await this.checks(state)
    for (const run of this.runs())
      if (run.role === 'developer' && run.state !== 'working' && state.told[run.id] !== run.started) {
        state.told[run.id] = run.started
        state.waiting.push(this.outcome(run))
      }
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
  }
  intro() {
    const command = [process.execPath, fileURLToPath(import.meta.url), this.s.name]
      .map((w) => (/^[\w./-]+$/.test(w) ? w : "'" + w.replaceAll("'", "'\\''") + "'"))
      .join(' ')
    return `Your role is in ${join(here, 'roles/lead.md')}. Read it if you have not yet. The command: ${command}\n\n`
  }
  outcome(run: ReturnType<Link['run']>) {
    const head = run.branch && existsSync(run.folder) ? this.git(run.folder, 'rev-parse', 'HEAD') : ''
    return (
      `Task ${run.task} "${run.title}" by ${run.executor}: ${run.state}, attempt ${run.attempt}.` +
      (head ? ` Branch ${run.branch}, commit ${head}, folder ${run.folder}.` : '') +
      (run.state === 'interrupted'
        ? ' The computer or the executor stopped in between. Look at the branch and start it again if work is left.'
        : '\nIts answer, which is no proof:\n' + cut(run.result!.text, 6000)) +
      `\nFiles: ${this.path(run.id)}`
    )
  }

  // A tester gets every task that was reported done, exactly once.
  expect(e: Record<string, unknown> & { num: number }) {
    const file = join(this.dir, 'checks', e.num + '.json')
    if (!existsSync(file)) writeJson(file, { event: e })
  }
  async checks(state: State) {
    const dir = join(this.dir, 'checks')
    if (!existsSync(dir)) return
    type Check = {
      event: { num: number; task: string; items: string[]; version?: string }
      over?: true
    }
    for (const name of readdirSync(dir).filter((n) => /^\d+\.json$/.test(n))) {
      const check = readJson<Check>(join(dir, name))
      if (check.over) continue
      const { num, task, items, version } = check.event
      const id = 'check-' + num
      const over = (text?: string) => {
        if (text) state.waiting.push(`Check of task ${task}: ${text}`)
        this.save(state)
        writeJson(join(dir, name), { ...check, over: true })
        this.clean(id)
      }
      const run = existsSync(this.path(id, 'run.json')) ? this.run(id) : undefined
      if (run?.state === 'working') continue
      const found = run?.state === 'done' ? statements(run.result!.text, items) : undefined
      if (found) {
        const said = found.filter((f) => f.result !== 'unknown')
        if (said.length)
          await this.call(
            'report',
            {
              // The same answer again after a break is the same report.
              intent: ['check', num, run!.started].join('-'),
              report: { op: 'observe', at: { release: run!.release }, version, items: said },
            },
            this.s.keys.check,
          )
        const open = found.filter((f) => f.result === 'unknown')
        over(
          open.length
            ? 'could not be decided for ' + open.map((f) => `${f.item} (${f.note ?? ''})`).join(', ')
            : undefined,
        )
        continue
      }
      if (!version) {
        over('the report named no version, so there was nothing exact to check. Report the commit.')
        continue
      }
      if ((run?.attempt ?? 0) >= (this.s.attempts ?? 3)) {
        over('no usable answer after ' + run!.attempt + ' attempts. See ' + this.path(id))
        continue
      }
      if (this.runs().filter((r) => r.state === 'working').length >= (this.s.parallel ?? 2)) continue
      try {
        this.git(this.s.folder, 'cat-file', '-e', version + '^{commit}')
      } catch {
        over('there is no commit ' + version + ' in ' + this.s.folder)
        continue
      }
      try {
        await this.start('tester', String(num), { title: 'Check task ' + task, items, version })
      } catch (e) {
        // Part of the task may have left the release since.
        if (/not found/i.test((e as Error).message)) over((e as Error).message)
        else if (!/just being started/.test((e as Error).message)) throw e
      }
    }
  }
}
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
// The tester's last JSON block. Anything but one clear word for each item is no answer.
export function statements(text: string, items: string[]): Statement[] | undefined {
  const blocks = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((m) => m[1])
  try {
    const { items: found } = JSON.parse(blocks.at(-1) ?? text) as { items: Statement[] }
    const by = new Map(found.map((f) => [f.item, f]))
    return items.map((item) => {
      const { result, note } = by.get(item)!
      if (!['matches', 'differs', 'gone', 'unknown'].includes(result)) throw Error('No result')
      if (result === 'differs' && !note?.trim()) throw Error('No note')
      return { item, result, ...(note?.trim() ? { note: note.trim().slice(0, 2000) } : {}) }
    })
  } catch {
    return undefined
  }
}

const usage = `link.ts <project> <command>

  call <tool> [json]     a tool of Baag: backlog, read_spec, report, product, events, requirements
  start <number> [json]  starts an executor: {"title", "items", "notes"?, "executor"?}
  status                 what the executors do
  result <number>        the whole answer of a finished task
  stop <number>          stops the executor of a task
  clean <number>         removes the checkout of a task, its branch stays

The JSON can also come on standard input: use - for it.`
export async function command([name, op, ...args]: string[]): Promise<string> {
  const [found] = name ? settings(name) : []
  if (!found)
    return (
      usage +
      '\n\nProjects: ' +
      settings()
        .map((s) => s.name)
        .join(', ')
    )
  const link = new Link(found)
  const json = (v?: string) => (v ? JSON.parse(v === '-' ? readFileSync(0, 'utf8') : v) : {})
  const id = 'task-' + (args[0] ?? '').replace(/[^\w.-]/g, '_')
  if (op === 'call') return JSON.stringify(await link.call(args[0], json(args[1])), null, 1)
  if (op === 'start') {
    const run = await link.start('developer', args[0], json(args[1]))
    return `Started ${run.executor} for ${run.task}, attempt ${run.attempt}. You get a message when it ends.`
  }
  if (op === 'status')
    return (
      link
        .runs()
        .map((r) => `${r.id} · ${r.state} · ${r.executor} · attempt ${r.attempt} · ${r.title}`)
        .join('\n') || 'No executor was started yet.'
    )
  if (op === 'result') return link.run(id).result?.text ?? link.run(id).state
  if (op === 'stop') return link.stop(args[0])
  if (op === 'clean') {
    if (link.run(id).state === 'working') throw Error('It is being worked on')
    link.clean(id)
    return 'Removed'
  }
  return usage
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args[0] === 'exec') await new Link(settings(args[1])[0]).exec(args[2])
  else
    await command(args).then(console.log, (e: Error) => {
      console.error(e.message)
      process.exitCode = 1
    })
}
