// The link between Baag and the agents on this computer. It asks Baag for
// events, starts executors for single tasks and reports what a tester found.
// It has no dependencies and knows nothing about Pi Roam: server.ts connects
// the two, and bin.ts is the command that an agent uses, see roles/lead.md.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  cpSync,
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { homedir, uptime } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Repository, type Copy } from './copies.ts'
import { add, history, type Entry } from './history.ts'
import { rest as resting, usedUp, type Limit } from './limits.ts'
import { planOf, words as planned, type Planned } from './plan.ts'
import { Family, leftovers, named, processes, still, type Left } from './processes.ts'

export type Executor = {
  // Gets the task on its standard input and answers on its standard output.
  command: string[]
  minutes?: number
  // The subscription that it uses up. Left out, nobody else shares it.
  account?: string
}
export type Settings = {
  name: string
  baag: string
  // The repository of the product. Executors never work in it directly.
  folder: string
  // The branch of the product. Left out, it is the one that is open in the folder.
  branch?: string
  // Two connections for work. The second one belongs to the tester alone.
  keys: { work: string; check?: string }
  executors: Record<string, Executor>
  // The first one whose account does not rest gets the work.
  developer: string | string[]
  tester?: string | string[]
  // Who splits a release into tasks. Left out, the team lead does it.
  techlead?: string | string[]
  // Who develops what is risky or was not accepted. Left out, it is `developer`.
  careful?: string | string[]
  // What tests the product. The link runs it before a tester looks at work.
  test?: Executor
  // Executors that work at the same time.
  parallel?: number
  // Starts of one task or check before a person has to look.
  attempts?: number
  // A model for the team lead. Left out, Pi Roam uses its own default.
  lead?: { model?: { provider: string; model: string; thinking: string } }
  // Why it cannot be used. The link finds that out itself.
  wrong?: string
}
type Role = 'developer' | 'tester' | 'techlead'
type Same = 'all' | 'part' | 'unknown' | 'unsure'
// The plan of the whole release, among the plans of single tasks.
const whole = 'the-release'
const list = (names?: string | string[]) => [names ?? []].flat()
type Task = {
  title: string
  items: string[]
  notes?: string
  executor?: string
  version?: string
  // The release that a tester checks. An author always works on the current one.
  release?: number
  // Begins from the product, whatever was done for this task before.
  fresh?: boolean
  // For a check before the merge: the product that the version was put on.
  base?: string
  // The link itself goes on after a limit.
  again?: true
  // It touches money, access or the deletion of data. Nobody takes that back.
  risk?: boolean
  // For a plan: what the techlead gets besides the items, and why its last answer did not do.
  about?: string
  wrong?: string
}
// The event about finished work, as Baag sends it.
// `commit` is what its version names in the repository of the product.
type Done = {
  commit?: string
  num: number
  kind: 'done'
  task: string
  release: number
  items: string[]
  version: string
}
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
  // Items that are not in the release any more, and those that are only planned in it.
  left?: string[]
  later?: string[]
  // The copy as it was in the beginning, and what an earlier attempt left as a commit.
  copy: Copy
  // What the copy was made from, in words.
  from?: string
  kept?: string
  // What the link has saved of this task so far, the latest at the end.
  saved?: Saved[]
  // What the branches of this task had when the copy was made.
  seen?: string[]
  port: number
  task: string
  // Two halves that a tester joins in its answer. Its task has them apart, so a
  // program that only repeats what it was given has not answered.
  halves?: [string, string]
  notes?: string
  // The product without this work, and what tests the version before the tester begins.
  base?: string
  test?: Executor
  // How often the work had to be carried over to a product that contradicted it.
  carried?: number
  // Where the copy of the attempt before is now, if something was only in it.
  place?: string
  // It goes on in the copy of the attempt before.
  on?: true
  // What the history keeps, so that later runs can be compared with this one.
  command?: string
  rules?: string
  // Characters of its prompt, those of related texts, and how many texts did not fit.
  given?: { all: number; related: number; left?: number }
  // The team lead has named the executor, so no other one takes its place.
  named?: true
  // Who has written this work before this run, the last one at the end. See writers().
  authors?: Author[]
  account?: string
  // Its tester may have written it: `all` if its account wrote all of it or the last part,
  // `part` if it wrote an earlier part, and `unknown` if nobody knows any more. With `unsure`
  // nobody knows either, but the settings have no other tester, so its yes is enough.
  same?: Same
  // What the check of the last result found, until there is a new result.
  found?: string
  about?: string
}
type Author = { executor?: string; account?: string }
const checkedBy: Record<Same, string> = {
  all: 'The account that wrote it has also checked it in a new run, because no other one could',
  part: 'An account that has written a part of it has checked it in a new run, because no other one could',
  unknown: 'Nobody knows which account wrote it, so the one that checked it may be the same',
  unsure: 'Nobody knows which account wrote it, so the one that checked it may be the same',
}
// Whether the tester has to say that nothing risky is in the work.
const asked = (same?: Same) => !!same && same !== 'unsure'
const byPerson =
  'it touches money, access or the deletion of data, or that is not sure, and no account is left that surely has written nothing of it. So the person has to look at it and decide.'
type Saved = { commit: string; branch: string }
export type Result = {
  state: 'done' | 'failed' | 'stopped' | 'late'
  text: string
  ended: number
  // The work of a developer in the repository of the product.
  commit?: string
  branch?: string
  // Why the answer of a tester is not about the version that it got.
  changed?: string
  // How the tests failed, and what they did to the files under Git.
  red?: string
  touched?: string
  // The models that the program named itself.
  model?: string
  // What it started and what goes on.
  left?: Left[]
  // This could not be found out.
  unknown?: true
  // Its account is used up. `stopped` if the link does not go on by itself.
  limit?: { account: string; until: number; stopped?: true }
}
type Begun = { pid?: number; keeper?: number; boot: number; born: string; groups?: number[] }
type State = {
  last?: number
  // News for the team lead that Pi Roam has not confirmed yet.
  sending?: { id: string; text: string }
  waiting: string[]
  // Which run of a task a waiting message is about. Once that is history, nobody needs it.
  about?: Record<string, { task: string; run: number }>
  told: Record<string, number>
  sent: number
  project?: string
  session?: string
  // Since when Baag does not answer, and when the team lead heard of what.
  since?: number
  said?: Record<string, number>
  tested?: true
  // Since when the last turn of the team lead is one that broke off, and when it was last woken.
  broken?: { why: string; since: number; woken: number }
  // A check found no difference, and the team lead has not heard yet that everything is
  // confirmed. Then Baag is asked for that, but not every time.
  passed?: true
  asked?: number
}

export const settingsFile = () => process.env.BAAG_LINK || join(homedir(), '.config/baag/link.json')
const stateRoot = () => process.env.BAAG_LINK_STATE || join(homedir(), '.local/state/baag')
const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8'))
// A power cut leaves either the old file or the new one.
function writeJson(file: string, value: unknown, fresh = file + '.new') {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const to = openSync(fresh, 'w', 0o600)
  try {
    writeFileSync(to, JSON.stringify(value, null, 1))
    fsyncSync(to)
  } finally {
    closeSync(to)
  }
  renameSync(fresh, file)
}
// One damaged file says nothing about the others, so it is put aside for a person.
const damaged = '.damaged'
function record<T>(file: string): T | undefined {
  if (!existsSync(file)) return
  try {
    const found = readJson<T>(file)
    if (found && typeof found === 'object') return found
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e
  }
  renameSync(file, file + damaged)
}
// Without these words the programs open the personal connections of the person. One of them
// can be Baag itself, and a tester would then speak there as somebody else. In Codex
// `--disable` also wins over everything that turns a feature on.
const closed: Record<string, string[]> = {
  claude: ['--strict-mcp-config'],
  codex: ['--ignore-user-config', '--disable apps', '--disable plugins'],
}
// Programs that only start another one: their options that take a value, and how many
// words come before that program.
const starters: Record<string, { values?: string[]; words?: number }> = {
  env: { values: ['-u', '--unset', '-C', '--chdir'] },
  npx: { values: ['-p', '--package'] },
  pnpx: { values: ['--package'] },
  bunx: { values: ['-p', '--package'] },
  timeout: { values: ['-s', '--signal', '-k', '--kill-after'], words: 1 },
  gtimeout: { values: ['-s', '--signal', '-k', '--kill-after'], words: 1 },
  nice: { values: ['-n', '--adjustment'] },
  ionice: { values: ['-c', '--class', '-n', '--classdata'] },
  stdbuf: { values: ['-i', '--input', '-o', '--output', '-e', '--error'] },
  time: { values: ['-f', '--format', '-o', '--output'] },
  sudo: { values: ['-u', '--user', '-g', '--group', '-C', '-D', '--chdir'] },
  doas: { values: ['-u', '-C'] },
  caffeinate: { values: ['-t', '-w'] },
  ...Object.fromEntries(
    ['nohup', 'setsid', 'exec', 'command', 'eval', '!', '{', 'if', 'then', 'else', 'do', 'while'].map(
      (w) => [w, {}],
    ),
  ),
}
// These have too many options to know where the inner command begins, so every word counts.
const wrappers =
  /^(bwrap|podman|docker|nerdctl|firejail|flatpak|toolbox|distrobox(-enter)?|nix(-shell)?|systemd-run|unshare|nsenter|chroot|proot|sandbox-exec|ssh|limactl|wsl)$/
// What stands behind these is a name or a folder, never the program. The second take two.
const valued =
  /^(-m|--model|--name|--hostname|-u|--user|--userns|-w|--workdir|--cwd|--chdir|-v|--volume|--mount|--network|--net|--unit|--label|-l|-e|--env|--env-file|--setenv|--unsetenv|--bind|--ro-bind|--dev-bind|--bind-try|--ro-bind-try|--dev-bind-try|--symlink|--tmpfs|--dir|--proc|--dev)$/
const pairs = /^--(ro-bind|bind|dev-bind|ro-bind-try|bind-try|dev-bind-try|symlink|setenv)$/
const programName = (word: string) =>
  word
    .split(/[\\/]/)
    .at(-1)!
    .toLowerCase()
    .replace(/(.)@.*$/, '$1')
    .replace(/\.(exe|cmd|bat|ps1)$/, '')
// The commands in a line for a shell, each as its words.
function commands(line: string) {
  const all: string[][] = [[]]
  for (const [part] of line.matchAll(
    /[;&|()`\n]+|(?:"(?:\\[^]|[^"\\])*"|'[^']*'|\\[^]|[^\s;&|()`"'\\])+/g,
  ))
    if (/^[;&|()`\n]/.test(part)) all.push([])
    else all.at(-1)!.push(part.replace(/"((?:\\[^]|[^"\\])*)"|'([^']*)'|\\([^])/g, '$1$2$3'))
  return all.filter((c) => c.length)
}
// Which of the two programs a command starts without the words that it needs.
function personal(command: string[]): string | undefined {
  const [first, ...rest] = command
  if (!first) return
  const name = programName(first)
  const program = name.replace(/^claude-code$/, 'claude')
  if (Object.hasOwn(closed, program)) {
    const end = rest.indexOf('--')
    const line = ` ${rest.slice(0, end < 0 ? undefined : end).join(' ')} `.replaceAll(
      '--disable=',
      '--disable ',
    )
    return closed[program].every((w) => line.includes(` ${w} `)) ? undefined : program
  }
  // A shell takes `A=1` in front of a command as `env` does.
  const inside = (line: string) =>
    commands(line)
      .map((c) => personal(['env', ...c]))
      .find(Boolean)
  if (/^(ba|z|da|k|fi)?sh$|^(pwsh|powershell|cmd)$/.test(name)) {
    // Without this option it runs a script, and that is the business of the person.
    const at = rest.findIndex(
      (w, i) => !(name === 'cmd' ? /^\// : /^[-+]/).test(w) && !/^[-+]\w*o$/i.test(rest[i - 1] ?? ''),
    )
    const line = rest.findIndex((w) => /^(-\w*c|-command|\/[ck])$/i.test(w))
    if (line < 0 || (at >= 0 && at < line)) return
    return inside(
      /^(pwsh|powershell|cmd)$/.test(name) ? rest.slice(line + 1).join(' ') : (rest[line + 1] ?? ''),
    )
  }
  // `npm exec` and its like.
  if (/^(npm|pnpm|yarn|bun)$/.test(name))
    return /^(exec|x|dlx)$/.test(rest[0] ?? '') ? personal(['npx', ...rest.slice(1)]) : undefined
  if (wrappers.test(name)) {
    for (const [i, word] of rest.entries()) {
      if (/\s/.test(word)) {
        const found = inside(word)
        if (found) return found
        continue
      }
      if (valued.test(rest[i - 1] ?? '') || pairs.test(rest[i - 2] ?? '')) continue
      if (name === 'ssh' && word.includes('@')) continue
      // Such as nixpkgs#claude-code or an image with a tag.
      const found = programName(word.replace(/^--(entrypoint|command)=/, '')).replace(/^.*#|:.*$/g, '')
      if (!/^(claude(-code)?|codex)$/.test(found)) continue
      // A name of a container or a computer has the command behind it, and not an option.
      const next = /^--entrypoint/.test(rest[i - 1] ?? '') ? '-' : (rest[i + 1] ?? '-')
      if (!/^-|\s/.test(next) && !(found === 'codex' && /^(exec|e|review|resume)$/.test(next))) continue
      return personal([found, ...rest.slice(rest[i + 1] === '--' ? i + 2 : i + 1)])
    }
    return
  }
  if (!Object.hasOwn(starters, name)) return
  const { values = [], words = 0 } = starters[name]
  let left = words
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]
    const whole = name === 'env' ? /^(-S|--split-string)(=|$)/ : /^(-c|--call)(=|$)/
    if ((name === 'env' || name === 'npx') && whole.test(word))
      return inside(word.includes('=') ? word.slice(word.indexOf('=') + 1) : rest.slice(i + 1).join(' '))
    if (values.includes(word)) i++
    else if (/^-/.test(word) || /^\w+=/.test(word)) continue
    else if (left) left--
    else return personal(rest.slice(i))
  }
}
const texts = (command: unknown) => Array.isArray(command) && command.every((w) => typeof w === 'string')
// What is wrong with the settings of one project. The others go on.
function wrong(p: Settings, file: string) {
  for (const key of Object.values(p.keys ?? {}))
    if (!/^[\w.~+/=-]+$/.test(key))
      return 'A token in ' + file + ' has a character that no token has. Copy it again'
  if (!list(p.developer).length) return 'No `developer` in ' + file
  for (const role of ['tester', 'techlead', 'careful'] as const)
    if (p[role] && !list(p[role]).length) return '`' + role + '` in ' + file + ' names nobody'
  for (const role of [p.developer, p.tester, p.techlead, p.careful].flatMap(list))
    if (!p.executors?.[role]?.command?.length) return 'No executor ' + role + ' in ' + file
  if (p.branch !== undefined && (typeof p.branch !== 'string' || !p.branch || /^refs\//.test(p.branch)))
    return '`branch` in ' + file + ' has to be the name of a branch, such as "main"'
  if (p.test && !p.test.command?.length) return '`test` in ' + file + ' has no command'
  if (p.test && !texts(p.test.command))
    return 'The command of `test` in ' + file + ' has to be a list of texts, also for numbers'
  for (const [executor, { command = [], account }] of Object.entries(p.executors)) {
    if (account !== undefined && !/^[\w-]{1,40}$/.test(account))
      return `The account of ${executor} in ${file} has to be a word of letters, digits, - and _`
    if (!texts(command))
      return `The command of the executor ${executor} in ${file} has to be a list of texts, also for numbers`
    const program = personal(command)
    if (program)
      return `The executor ${executor} in ${file} would get your personal connections, and Baag can be one of them. ${program === 'claude' ? 'Claude Code' : 'Codex'} needs these words in its command, before any \`--\`: ${closed[program].join(' ')}`
  }
  if (!p.keys?.work) return 'keys.work is missing in ' + file
  if (p.tester && !p.keys.check) return 'The tester needs a connection of its own: keys.check'
  if (p.keys.check === p.keys.work)
    return 'keys.work and keys.check are the same. Create a second connection for the tester'
}
// With a name it throws if that project cannot be used. Without one such a project says so
// in `wrong`, because the others can.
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
  const names = projects.map((p) => p.name.toLowerCase())
  if (new Set(names).size < names.length) throw Error('Two projects in ' + file + ' have the same name')
  for (const p of projects) {
    if (!/^[\w-]{1,60}$/.test(p.name)) throw Error('A project name has letters, digits, - and _ only')
    p.wrong = wrong(p, file)
    if (name === p.name && p.wrong) throw Error(p.wrong)
  }
  return name ? projects.filter((p) => p.name === name) : projects
}
// So long Baag may be silent before the team lead hears about it. While something stands
// still, it hears about it again every day.
const patience = 15 * 60000
const day = 24 * 3600000
// So long the next check waits for the team lead to merge what was accepted. Otherwise
// that merge would make it worthless.
const merging = 30 * 60000
// The first pause before a team lead whose turn broke off is woken.
const rest = 5 * 60000
// The start of this computer. A process number means nothing after it.
const starting = 20000
const boot = () => Date.now() - uptime() * 1000
const sameBoot = (then = 0) => Math.abs(then - boot()) < 120000
// A port that nobody uses now, so that two executors do not reach each other.
const freePort = () =>
  new Promise<number>((done, failed) => {
    const server = createServer()
    server.on('error', failed)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => done(port))
    })
  })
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
    if (!unreadable(e)) throw e
    // There is nothing in it but the lock.
    renameSync(file, file + damaged)
    return hold(file, wait)
  }
  return () => db.close()
}
const unreadable = (e: unknown) => /not a database|malformed/i.test((e as Error).message)
function held(file: string) {
  if (!existsSync(file)) return false
  const db = new DatabaseSync(file, { readOnly: true, timeout: 0 })
  try {
    db.prepare('SELECT count(*) FROM sqlite_schema').get()
    return false
  } catch (e) {
    if (/locked|busy/i.test((e as Error).message)) return true
    if (!unreadable(e)) throw e
    return undefined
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
  return { tester: 'check-', developer: 'task-', techlead: 'plan-' }[role] + name
}
// The number in the name of a report. Baag takes only simple characters there and not many.
export function simple(number: string) {
  const name = runId('developer', number).slice('task-'.length)
  if (name.length <= 40) return name
  return name.slice(0, 29) + '-' + createHash('sha256').update(number).digest('hex').slice(0, 10)
}
// A person has to look before this can go on.
export class Stuck extends Error {
  // Stays the same while other programs come and go at the same place.
  readonly place: string
  constructor(message: string, place: string) {
    super(message)
    this.place = place
  }
}
// The link cannot work with such a repository.
export class Unfit extends Error {}
// Baag did not answer. Asking again later can help.
export class Offline extends Error {
  readonly status?: number
  constructor(message: string, status?: number) {
    super(message)
    this.status = status
  }
}
// Every account that could do it is used up.
export class Rests extends Error {}
// Baag understood the request and says no. Asking again gives the same answer.
export class Refused extends Error {}
const cut = (text: string, size: number) =>
  text.length > size ? text.slice(0, size) + '\n… (cut, the whole answer is in the file)' : text

async function ask(url: URL, key: string, body?: object) {
  let r: Response
  try {
    r = await fetch(url, {
      method: body ? 'POST' : 'GET',
      signal: AbortSignal.timeout(30000),
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (r.ok) return await r.json()
  } catch (e) {
    throw new Offline('Baag does not answer at ' + url.origin + ': ' + (e as Error).message)
  }
  const text = (await r.text().catch(() => '')).slice(0, 300)
  throw new Offline('Baag answered ' + r.status + (text ? ': ' + text : ''), r.status)
}

// The links that have worked here, for the case that their settings cannot be read.
export function known(home: string) {
  const root = stateRoot()
  return (existsSync(root) ? readdirSync(root) : [])
    .filter((name) => existsSync(join(root, name, 'state.json')))
    .map((name) => new Link({ name } as Settings, home))
}
export class Link {
  readonly s: Settings
  readonly product: Repository
  readonly dir: string
  // The folder with bin.ts and the roles.
  readonly home: string
  // While the first file is there, the link does nothing but stop its team lead. Then it
  // writes the second one.
  readonly leaving: string
  readonly left: string
  // Tasks whose check waits for an account.
  private idle: string[] = []
  constructor(s: Settings, home: string) {
    this.s = s
    this.home = home
    this.dir = join(stateRoot(), s.name)
    this.leaving = join(this.dir, 'leaving')
    this.left = join(this.dir, 'left')
    this.product = new Repository(s.folder)
  }
  // The second file is there for the case that the first one was damaged. Without the
  // numbers in it news would be lost and a second team lead would appear.
  state(): State {
    const [file, copy] = ['state.json', 'state.copy.json'].map((name) => join(this.dir, name))
    const known = record<State>(file)
    if (known) return known
    const before = record<State>(copy)
    if (!existsSync(file + damaged) && !before) return { waiting: [], told: {}, sent: 0 }
    const text = `The file with the state of this link could not be read. ${before ? 'It goes on from its copy' : 'It starts anew and may repeat itself'}. Read the backlog. The damaged file is ${file}${damaged}.`
    // Pi Roam takes each number only once, so the numbers never start again.
    const state = before ?? { waiting: [], told: {}, sent: Date.now() }
    state.waiting.push(text)
    this.save(state)
    return state
  }
  save(state: State) {
    for (const name of ['state.json', 'state.copy.json']) writeJson(join(this.dir, name), state)
  }
  async call(tool: string, args: unknown = {}, key = this.s.keys.work) {
    const { result, error } = (await ask(new URL('/mcp', this.s.baag), key, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: tool, arguments: args },
    })) as {
      error?: { message: string }
      result?: { isError?: boolean; content: { text: string }[] }
    }
    const text = error?.message ?? result?.content[0]?.text ?? ''
    if (error || result?.isError) throw new Refused(text)
    return JSON.parse(text)
  }
  async events(after: number) {
    return (await ask(new URL('/api/events?after=' + after, this.s.baag), this.s.keys.work)) as {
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
    // The keeper writes the result before it lets go of its lock, so the lock comes first.
    const kept = held(this.path(id, 'keeper.lock')) ?? this.keeps(id)
    const result = record<Result>(this.path(id, 'result.json'))
    // It has a few seconds to begin. Then its keeper holds the lock to its end.
    const begins =
      !existsSync(this.path(id, 'executor.json')) && Date.now() - run.started < starting && !result
    const works = begins || kept
    const state = result ? result.state : works ? 'working' : 'interrupted'
    return { ...run, result, state: state as Result['state'] | 'working' | 'interrupted' }
  }
  // The lock cannot be read. The number of the keeper says less, but enough to wait.
  private keeps(id: string) {
    const about = record<Begun>(this.path(id, 'executor.json'))
    if (!about?.keeper || !sameBoot(about.boot)) return false
    try {
      process.kill(about.keeper, 0)
      return true
    } catch {
      return false
    }
  }

  // The limits belong to the person, so all projects share them.
  private limitFile(account: string) {
    return join(stateRoot(), '.limits', account + '.json')
  }
  account(executor: string) {
    return this.s.executors[executor]?.account ?? executor
  }
  // The rest of this account, if it is not over.
  rests(account: string) {
    const limit = record<Limit>(this.limitFile(account))
    // The clock may have been set back.
    return limit && limit.until > Date.now() && limit.since <= Date.now() ? limit : undefined
  }
  // The accounts of these executors that rest, in words.
  resting(names = Object.keys(this.s.executors)) {
    return [...new Set(names.map((n) => this.account(n)))].flatMap((account) => {
      const limit = this.rests(account)
      return limit ? [`${account} until ${new Date(limit.until).toISOString()}`] : []
    })
  }
  // Which work touches money, access or the deletion of data. Nobody takes that back, so it is
  // kept apart from runs and checks, and later work on the same items is risky too.
  mark(task: string, items: string[]) {
    const file = join(this.dir, 'risky', simple(task) + '.json')
    const before = record<{ items: string[] }>(file)?.items ?? []
    writeJson(file, { task, items: [...new Set([...before, ...items])] })
  }
  risky(task: string, items: string[]): true | undefined {
    const dir = join(this.dir, 'risky')
    const names = existsSync(dir) ? readdirSync(dir) : []
    const found = names
      .filter((n) => n.endsWith('.json'))
      .some((n) => {
        const one = record<{ task: string; items: string[] }>(join(dir, n))
        return !one || one.task === task || one.items.some((i) => items.includes(i))
      })
    // Nobody knows any more what a damaged file was about.
    return found || names.some((n) => n.endsWith(damaged)) || undefined
  }
  private earlier({ id, attempt, started }: Run): Author[] {
    if (attempt < 2) return []
    const past = join(this.dir, 'past', id)
    const runs = (existsSync(past) ? readdirSync(past) : [])
      .flatMap((n) => record<Run>(join(past, n, 'run.json')) ?? [])
      .filter((r) => r.started < started)
    const all = runs.map(({ executor, account }) => ({ executor, account }))
    return runs.length < attempt - 1 ? [{}, ...all] : all
  }
  // Everybody who has written the work of a task up to now. Without a name nobody knows who.
  private writers(task: string, run = this.find(runId('developer', task))): Author[] {
    if (!run) return this.lost(runId('developer', task)) ? [{}] : []
    // An earlier version of the link did not write down who worked on it before.
    const before = run.authors ?? this.earlier(run)
    const { commit } = run.result ?? {}
    // Who has only looked at it is no author.
    if (commit && commit === (run.kept ?? run.copy.commit)) return before
    const { executor, account = this.account(executor) } = run
    return [
      ...before.filter((a) => a.executor !== executor || a.account !== account),
      { executor, account },
    ]
  }
  // The testers whose accounts surely have written nothing of a task, and the other ones.
  private testers(task: string) {
    const all = list(this.s.tester)
    const known = Object.keys(this.s.executors)
    // The settings can have other names now, so the account of that time counts too.
    const authors = this.writers(task).map(({ executor, account }) => [
      ...(executor && known.includes(executor) ? [this.account(executor)] : []),
      ...(account && known.some((n) => this.account(n) === account) ? [account] : []),
    ])
    const unknown = authors.some((a) => !a.length)
    const wrote = new Set(authors.flat())
    const last = authors.at(-1) ?? []
    const foreign = unknown ? [] : all.filter((n) => !wrote.has(this.account(n)))
    const accounts = (names: string[]) => new Set(names.map((n) => this.account(n))).size
    const one = accounts(all) === 1
    // Without another account in the settings the person wants it that way.
    const single = accounts([...all, ...list(this.s.developer), ...list(this.s.careful)]) === 1
    const stranger = one && unknown && !all.some((n) => wrote.has(this.account(n)))
    const mine = (n: string) => last.includes(this.account(n))
    return {
      foreign,
      // Who wrote the last part comes last.
      others: [
        ...all.filter((n) => !foreign.includes(n) && !mine(n)),
        ...all.filter((n) => !foreign.includes(n) && mine(n)),
      ],
      one,
      // Its yes is enough, because nobody else is there to ask.
      enough: single || stranger,
      same: (n: string): Same | undefined =>
        single || foreign.includes(n)
          ? undefined
          : stranger
            ? 'unsure'
            : unknown
              ? 'unknown'
              : mine(n)
                ? 'all'
                : 'part',
    }
  }
  // Who checks a task now. Risky work needs an account that has written nothing of it, or two
  // different ones if there is no such account, or a `person`. `first` has checked it already.
  private examiner(
    task: string,
    items: string[],
    first?: Before['first'],
  ): { executor: string; same?: Same } | 'person' | undefined {
    const { foreign, others, one, enough, same } = this.testers(task)
    const again = (n: string) => n === first?.by || this.account(n) === first?.account
    let all = [...foreign, ...others]
    if (this.risky(task, items) && !enough) {
      if (!foreign.length && one) return 'person'
      if (!foreign.length) all = others.filter((n) => !again(n))
      else if (!first || first.answer.same) all = foreign
    }
    const executor = [...all.filter((n) => !again(n)), ...all.filter(again)].find(
      (n) => !this.rests(this.account(n)),
    )
    if (!executor) return
    const which = same(executor)
    return { executor, ...(which ? { same: which } : {}) }
  }

  // One executor for one task in a copy of its own. The same number goes on in the
  // same copy, and a number that is being worked on is refused.
  async start(role: Role, number: string, task: Partial<Task> & { same?: Same } = {}) {
    const release = hold(join(this.dir, 'starting.lock'))
    if (!release) throw Error('Another executor is just being started. Try again.')
    try {
      return await this.begin(role, number, task)
    } finally {
      release()
    }
  }
  private async begin(role: Role, number: string, given: Partial<Task> & { same?: Same }) {
    const id = runId(role, number)
    const before = this.find(id)
    if (before?.state === 'working') throw Error(number + ' is being worked on already')
    const plan = role === 'developer' ? this.plans()[number] : undefined
    const { title = before?.title ?? plan?.title, items: wanted = before?.items ?? plan?.items } = given
    if (!title || !wanted) throw Error(number + ' is new, so it needs `title` and `items`')
    // What the team lead says at the first start comes on top of the plan.
    const said = before
      ? (given.notes ?? before.notes)
      : [plan?.notes, given.notes].filter(Boolean).join('\n\n') || undefined
    const task: Task = { ...given, title, items: wanted, notes: said }
    if (role === 'techlead')
      task.version = await this.product.commit('refs/heads/' + (await this.branch()))
    if (role === 'developer' && !given.again) this.unplanned(number, wanted)
    if (given.risk) this.mark(number, wanted)
    const risk = this.risky(number, wanted)
    const attempts = this.s.attempts ?? 3
    const last = role === 'developer' ? record<Check>(this.beforeFile(number)) : undefined
    if (last?.before && !last.over)
      throw Error(`The last result of ${number} is being checked. Wait for that, or run stop ${number}.`)
    const returned = last?.before?.run === before?.started ? last?.before?.returned : undefined
    // The product has moved on in the same places. That is not the fault of the author.
    const carried = (before?.carried ?? 0) + (returned?.conflict ? 1 : 0)
    if (returned?.conflict) {
      if (carried > attempts)
        throw Error(
          `The product has contradicted the work of ${number} ${carried} times. Do the tasks that change the same files one after another, or ask the person.`,
        )
      task.fresh = true
    }
    // Nor is it if the account was used up.
    const attempt = (before?.attempt ?? 0) + (returned?.conflict || before?.result?.limit ? 0 : 1)
    if (attempt > attempts)
      throw Error(
        number +
          ' was started ' +
          attempts +
          ' times. Split it, or ask the person. They can raise `attempts` in the settings.',
      )
    if (this.runs().filter((r) => r.state === 'working').length >= (this.s.parallel ?? 2))
      throw Error('Enough executors are working. Wait for one of them.')
    // An attempt that has failed in between does not take it away.
    const findings =
      task.wrong ?? returned?.text ?? (before?.state === 'done' ? undefined : before?.found)
    const careful = role === 'developer' && (risk || (findings && !returned?.conflict)) && this.s.careful
    const all = task.executor ? [task.executor] : list(careful || this.s[role])
    const executor = all.find((n) => !this.rests(this.account(n))) ?? all[0]
    if (!this.s.executors[executor]) {
      const names = Object.keys(this.s.executors).filter(
        (e) =>
          [this.s.developer, this.s.careful].flatMap(list).includes(e) ||
          ![this.s.tester, this.s.techlead].flatMap(list).includes(e),
      )
      throw Error(`No executor ${executor} in the settings. There are: ${names.join(', ')}`)
    }
    const account = this.account(executor)
    if (this.rests(account)) {
      if (role !== 'tester' && !task.again) writeJson(this.refusedFile(), { number, all })
      throw new Rests(
        `Nobody can work on ${number} now, because these accounts are used up: ${this.resting(all).join(', ')}. ` +
          (task.again ? 'It goes on by itself then.' : 'You get a message when you can start it.'),
      )
    }
    // Whoever goes on in the branch of this very task may have it open.
    const mine = 'baag/' + this.s.name + '/' + id
    const own = [mine, ...this.saved(before).map((s) => s.branch)]
    // But a new copy that begins from the product needs the product.
    // Later the person can open something else, so the name is kept and not looked up again.
    let open = role === 'developer' ? await this.product.branch() : ''
    if (role === 'developer' && (task.fresh || !own.includes(open))) open = await this.branch()
    const current: number = (await this.call('backlog', { limit: 1 })).release
    const release = task.release ?? current
    if (release !== current) throw new Refused(newer(release, current))
    const items: Awaited<ReturnType<Link['describe']>>[] = []
    for (const item of task.items) {
      const next = await this.describe(item, release)
      // A plan that nobody can keep in mind is no plan. The rest comes with the next one.
      const size = items.reduce((sum, i) => sum + i.text.length, next.text.length)
      if (number === whole && role === 'techlead' && items.length && size > 150000) break
      items.push(next)
    }
    task.items = task.items.slice(0, items.length)
    const related = await this.related(
      items.flatMap((i) => i.near),
      task.items,
      release,
    )
    const which = (about: 'left' | 'later') => task.items.filter((_, i) => items[i][about])
    const halves: Run['halves'] =
      role !== 'developer' ? [randomBytes(4).toString('hex'), randomBytes(4).toString('hex')] : undefined
    // Two authors never share a copy, and no check meets the product of an earlier one.
    await this.endLeft(id)
    await this.remember(id)
    if (role === 'tester') await this.quiet()
    const folder = join(this.dir, 'trees', id)
    const branch = role === 'developer' ? mine : undefined
    let kept = role === 'developer' ? (before?.result?.commit ?? before?.kept) : undefined
    const saved = this.saved(before)
    let seen = before?.seen ?? []
    let about = before?.from
    let copy = before?.copy
    // A tester always gets exactly the version, without traces of an earlier try.
    if (!branch) this.product.remove(folder)
    // Installed packages, for example, are in no commit. Work that has to be carried over
    // needs a new copy, and nobody has to decide about the old one before that.
    let place = ''
    if (returned?.conflict && existsSync(folder))
      await this.clean(id).catch(async () => (place = await this.away(id)))
    const fresh = !existsSync(folder)
    if (fresh) {
      const from = !branch
        ? { commit: task.version!, name: '' }
        : task.fresh
          ? await this.current(open)
          : await this.base(open, branch, saved, seen)
      const { filters } = await this.product.unfit(from.commit)
      if (filters)
        throw new Unfit(`The repository uses ${filters}. A copy would not have the same files.`)
      copy = await this.product.copy(folder, from.commit, branch)
      about = from.name
      if (branch) seen = await this.tips(branch, saved)
      // The new copy does not have the files of the earlier one. What was kept from
      // that one is in its history or nowhere, so nothing is taken for removed.
      kept = undefined
    } else if (branch) {
      const why = task.fresh
        ? 'A fresh start needs a new copy.'
        : await this.outdated(open, branch, saved, seen, copy?.commit)
      // Whoever leads the task decides what happens to a copy with work in it.
      if (why)
        throw Error(
          `${why} Run clean ${number}, or aside ${number} if clean refuses, and start it again.`,
        )
      copy ??= { folder, commit: '', tree: '' }
    }
    const rules = readFileSync(join(this.home, 'roles', role + '.md'), 'utf8').trim()
    const port = await freePort()
    const test = task.base ? this.s.test : undefined
    const change = task.base
      ? `\n\n## The change\n\nThis version is the product with one change that is not merged yet. The product without it is ${task.base}. To see the change, run: git diff ${task.base} ${task.version}\n\n` +
        (test
          ? `Before you began, this command has passed here: ${test.command.join(' ')}`
          : 'Nobody has run the tests of the repository for this version. Run them yourself.')
      : ''
    const found = findings
      ? `\n\n## ${role === 'techlead' ? 'Why your last answer cannot be used' : 'What the check of the last result found'}\n\n${findings}`
      : ''
    const notes = task.notes ? '\n\n## Notes of the team lead\n\n' + task.notes : ''
    const again =
      (before || this.lost(id)) && role === 'developer'
        ? '\n\n## Earlier attempt\n\nSomeone worked on this task here before and stopped (' +
          (before?.state ?? 'nobody knows how') +
          '). ' +
          (fresh ? 'This copy is a new one.' : 'Look at the state of the files first.')
        : ''
    const modules = branch && copy?.commit ? (await this.product.unfit(copy.commit)).modules : undefined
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
      left: which('left'),
      later: which('later'),
      copy: copy!,
      from: about,
      kept,
      saved,
      seen,
      port,
      task: number,
      halves,
      notes: task.notes,
      base: task.base,
      test,
      ...(carried ? { carried } : {}),
      ...(place ? { place } : {}),
      ...(branch && !fresh ? { on: true } : {}),
      ...(findings ? { found: findings } : {}),
      ...(role === 'developer' && (task.again ? before?.named : task.executor) ? { named: true } : {}),
      ...(role === 'developer' ? { authors: this.writers(number, before) } : {}),
      account,
      ...(given.same ? { same: given.same } : {}),
      ...((task.about ?? before?.about) ? { about: task.about ?? before?.about } : {}),
      command: outline(this.s.executors[executor].command),
      rules: createHash('sha256').update(rules).digest('hex').slice(0, 12),
    }
    if (role === 'developer')
      await this.call('report', {
        intent: ['start', simple(number), release, attempt, run.started].join('-'),
        report: {
          op: 'tasks',
          release,
          tasks: [{ number, title: task.title, items: task.items, state: 'working' }],
        },
      }).catch((e: Error) => {
        // Nobody knows yet what this copy was made from.
        if (fresh) this.product.remove(folder)
        throw e
      })
    const files = {
      'prompt.md':
        rules +
        (role === 'techlead' ? '\n\n# ' : `\n\n# Task ${number}: `) +
        task.title +
        notes +
        (run.about ? '\n\n' + run.about : '') +
        change +
        found +
        again +
        `\n\nIf you start the product, use port ${port}, which nobody else uses. End what you started before you answer.` +
        (modules
          ? `\n\nThe repository has ${modules}. They are empty here, and a change inside of them is not kept. If the task needs one, stop and say so.`
          : '') +
        (asked(given.same) && !task.base
          ? '\n\nThis check may be made with the same model account that wrote the work, because no other one is left. So also say in the block whether that is enough: `"risky": true` if the work touches money, who may see or do what, or the deletion of data, or if you cannot tell. Otherwise `"risky": false`.'
          : '') +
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
        items.map((i) => i.text).join('\n\n') +
        related.text +
        '\n',
    }
    run.given = {
      all: files['prompt.md'].length,
      related: related.text.length,
      ...(related.left ? { left: related.left } : {}),
    }
    this.keepPast(id)
    writeAll(this.path(id), files)
    for (const old of ['stop', 'executor.json']) rmSync(this.path(id, old), { force: true })
    rmSync(this.path(id, 'result.json'), { force: true })
    run.started = Date.now()
    writeJson(this.path(id, 'run.json'), run)
    // Nobody can merge the last result any more.
    if (last?.before) await this.product.drop(this.s.name + '/' + id)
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
      const begun = record<Begun>(this.path(id, 'executor.json'))
      return !!begun && (!begun.pid || !!begun.born)
    }
    while (!known() && !existsSync(this.path(id, 'result.json'))) {
      if (Date.now() - run.started > starting) throw Error('The executor of ' + number + ' did not start')
      await new Promise((r) => setTimeout(r, 50))
    }
    return run
  }
  private saved(run?: Run & { result?: Result }): Saved[] {
    const { commit, branch } = run?.result ?? {}
    return [...(run?.saved ?? []), ...(commit && branch ? [{ commit, branch }] : [])]
  }
  // Whether one of these commits has everything that this one has.
  private async knows(commit: string, all: (string | undefined)[]) {
    for (const one of all) if (one && (await this.product.holds(commit, one))) return true
    return false
  }
  private async tips(branch: string, saved: Saved[]) {
    const names = new Set([branch, ...saved.map((s) => s.branch)])
    return (await Promise.all([...names].map((name) => this.product.tip(name)))).filter(Boolean)
  }
  // Why the copy of the last attempt must not go on, if somebody has decided something
  // about its work since: went on in its branch, or merged it with squash or rebase.
  private async outdated(open: string, branch: string, saved: Saved[], seen: string[], began?: string) {
    const last = saved.at(-1)
    const known = [...saved.map((s) => s.commit), ...seen, began]
    for (const tip of await this.tips(branch, last ? [last] : []))
      if (!(await this.knows(tip, known)))
        return `Somebody has added ${tip} to a branch of this task, and its copy does not have that.`
    if (!last) return
    const merged = (at: string) => this.product.merged(last.commit, at).catch(() => '')
    const now = await this.product.commit('refs/heads/' + open)
    if (await this.product.holds(last.commit, now)) return
    const by = await merged(now)
    // A copy that was made after that goes on.
    if (by && !(began && (await merged(began))))
      return `The last result was merged with squash or rebase, and the copy does not know that: ${by} has it.`
  }
  private async current(open: string) {
    const commit = await this.product.commit('refs/heads/' + open)
    return { commit, name: `the current commit ${commit} of ${this.s.folder}` }
  }
  // Where a new copy begins: from the last result of this task, with what a person has
  // added to it. If that was merged, the product has it already, and an earlier state
  // would undo the rest.
  private async base(open: string, branch: string, saved: Saved[], seen: string[]) {
    const current = await this.current(open)
    const now = current.commit
    const tip = await this.product.tip(branch)
    const last = saved.at(-1)
    // Whoever has changed its branch, also back, wants it that way.
    let from = last && {
      branch: last.branch,
      commit:
        (await this.product.tip(last.branch)) || (await this.product.commit(last.commit).catch(() => '')),
    }
    if (tip && (!from?.commit || (await this.product.holds(from.commit, tip))))
      from = { commit: tip, branch }
    // Results that the link has put next to each other are no surprise.
    else if (tip && !(await this.knows(tip, [from?.commit, now, ...seen, ...saved.map((s) => s.commit)])))
      throw Error(
        `${branch} and ${from!.branch} both have work that the other one does not have. Merge one into the other, or give "fresh": true to begin from the product, and start it again.`,
      )
    if (!from?.commit || (await this.product.holds(from.commit, now))) return current
    const work = `the earlier work ${from.commit} in ${from.branch}`
    let unknown = ''
    const merged = await this.product.merged(from.commit, now).catch((e: Error) => {
      unknown = `. It could not find out whether that was merged with squash or rebase: ${e.message.slice(0, 200)}`
      return false
    })
    return merged
      ? {
          commit: now,
          name: `${current.name}. The link takes ${work} for merged, because ${merged} has it`,
        }
      : { commit: from.commit, name: `${work}, which the link does not find in the product${unknown}` }
  }
  // The keeper of an earlier attempt may have been killed alone, and then its
  // executor still works. Only processes that surely belong to it are ended.
  async endLeft(id: string) {
    const file = this.path(id, 'executor.json')
    const about = record<Begun>(file)
    if (!about?.pid || !about.born || !sameBoot(about.boot)) return
    const all = await processes()
    // Another process may have the number now.
    if (all.get(about.pid)?.born !== about.born) return
    const family = new Family(about.pid, about.groups)
    family.look(all)
    await family.end()
    const left = family.of(await processes())
    if (left.length) throw new Stuck(`${named(left)} of an earlier attempt could not be ended.`, id)
  }
  // Something of an earlier attempt that still runs could answer in place of the version
  // that is checked now. That holds for every project with the same product.
  private async quiet() {
    await processes()
    for (const link of this.neighbours())
      for (const run of link.runs()) {
        if (run.state === 'working') continue
        if (!run.result) await link.endLeft(run.id)
        this.free(await link.leftBy(run), run.id, link)
      }
    // Also what was left by runs that nobody remembers any more.
    for (const link of this.neighbours())
      for (const [id, left] of link.remembered()) {
        const now = await still(left)
        if (!now.length) rmSync(link.leftFile(id), { force: true })
        this.free(now, id, link)
      }
  }
  private free(left: Left[], id: string, link: Link) {
    if (left.length)
      throw new Stuck(
        `${named(left)} was left by ${id} of ${link.s.name} and still runs. It could answer in place of the version to check, so no check begins. Nobody ends it by itself, because it may be yours. End it, and the checks go on. If it is a shell in a terminal, close it.`,
        id + ' of ' + link.s.name,
      )
  }
  private leftBy(run: { folder: string; port?: number; result?: Result }) {
    return run.result && !run.result.unknown
      ? still(run.result.left ?? [])
      : leftovers(run.folder, run.port)
  }
  private leftFile(id: string) {
    return join(this.dir, 'left', id + '.json')
  }
  private remembered() {
    const dir = join(this.dir, 'left')
    const names = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.json')) : []
    return names.map((n) => {
      const id = n.slice(0, -5)
      return [id, record<Left[]>(this.leftFile(id)) ?? []] as const
    })
  }
  // A run is about to be forgotten or to begin anew. What it has left is not, until it
  // has really ended.
  private async remember(id: string) {
    const run = this.find(id) ?? { folder: join(this.dir, 'trees', id) }
    const before = await still(record<Left[]>(this.leftFile(id)) ?? [])
    const more = (await this.leftBy(run)).filter(
      (l) =>
        !before.some((b) =>
          'pid' in l ? 'pid' in b && b.pid === l.pid : 'port' in b && b.port === l.port,
        ),
    )
    if (more.length) writeJson(this.leftFile(id), [...before, ...more])
  }
  private neighbours() {
    const place = (folder: string) => {
      try {
        return realpathSync(folder)
      } catch {
        return folder
      }
    }
    return settings()
      .filter((s) => place(s.folder) === place(this.s.folder))
      .map((s) => new Link(s, this.home))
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
    const near = neighbours(id, links as Linked[], incoming as Linked[])
    const linked = (links as { type: string; to: string; label?: string }[])
      .map((l) => `${l.type} ${l.to}${l.label ? ' (' + l.label + ')' : ''}`)
      .join(', ')
    const whole =
      `## ${id} · ${kind} · ${title}${gone}\n\n${text}${context ? '\n\n' + context : ''}${more}` +
      (linked ? '\n\nLinks: ' + linked : '') +
      examples
        .map((e) => {
          const { links: _l, source: _s, ...about } = e
          return '\n\nExample:\n\n```json\n' + JSON.stringify(about, null, 1) + '\n```'
        })
        .join('')
    return { text: whole, left: release < current, later: !!exact.later, near }
  }
  // The rules and decisions next to the items of a task, so that nobody has to guess why
  // something is as it is, or breaks a rule that the task only touches. A rule can have its
  // reason in a decision of its own, which is one step further.
  private async related(near: Near[], own: string[], release: number) {
    const known = new Map<string, { how: Set<string>; text?: string; title: string }>()
    const read = async (all: Near[], kinds: string[]) => {
      const ways = new Map<string, Set<string>>()
      for (const { id, how } of all)
        if (known.has(id)) known.get(id)!.how.add(how)
        else if (!own.includes(id)) ways.set(id, (ways.get(id) ?? new Set()).add(how))
      const wanted = [...ways.keys()]
      const found: Near[] = []
      for (let i = 0; i < wanted.length; i += 60) {
        const page = await this.call('read_spec', { items: wanted.slice(i, i + 60), release })
        for (const { item, incoming } of page.items) {
          const { id, kind, title, text, links, source: _s, context: _c, ...exact } = item
          if (!kinds.includes(kind)) continue
          const more = Object.keys(exact).length ? '\n\n```json\n' + JSON.stringify(exact) + '\n```' : ''
          known.set(id, {
            how: ways.get(id)!,
            title: `${id} · ${kind} · ${title}`,
            text: text + more,
          })
          if (kind !== 'decision') found.push(...neighbours(id, links, incoming))
        }
      }
      return found
    }
    const further = await read(near, ['rule', 'constraint', 'decision'])
    await read(further, ['decision'])
    const parts: string[] = []
    const left: string[] = []
    let room = 12000
    for (const { how, title, text } of known.values()) {
      const part = `### ${title}\n\nLinks: ${[...how].join(', ')}\n\n${text}`
      if (part.length > room) left.push(`- ${title}. Links: ${[...how].join(', ')}`)
      else {
        parts.push(part)
        room -= part.length
      }
    }
    if (!known.size) return { text: '', left: 0 }
    const all = [
      `\n\n# Related rules and decisions (release ${release})`,
      'They only explain the items above and are approved too. They are no part of this task: do not build them, and give no result for them. If the task cannot be done without breaking one, say so.',
      ...parts,
      ...(left.length
        ? [
            `These are related too, but their texts did not fit. If you need one, say which instead of guessing:\n\n${left.join('\n')}`,
          ]
        : []),
    ]
    return { text: all.join('\n\n'), left: left.length }
  }

  // Stops the executor of a task, or the check of its result.
  stop(number: string) {
    if (number === 'plan') {
      const open = this.runs().filter((r) => r.role === 'techlead' && (r.state === 'working' || waits(r)))
      for (const one of open)
        if (one.state === 'working') writeFileSync(this.path(one.id, 'stop'), '')
        else this.leave(one)
      return open.length ? 'stopping' : 'Nobody plans now.'
    }
    const run = this.run(runId('developer', number))
    const check = this.find(runId('tester', 'before-' + number))
    for (const one of [run, check])
      if (one?.state === 'working') {
        writeFileSync(this.path(one.id, 'stop'), '')
        return 'stopping'
      }
    if (run.result?.limit && !run.result.limit.stopped) {
      this.leave(run)
      return 'It does not go on by itself any more when an account can work again.'
    }
    const file = this.beforeFile(number)
    if (!record<Check>(file) || record<Check>(file)!.over) return run.state
    // It waits, and it could begin in this moment.
    const release = hold(join(this.dir, 'polling.lock'), 5000)
    if (!release) throw Error('The link is busy with it. Try again.')
    try {
      const waiting = record<Check>(file)!
      if (this.find(runId('tester', 'before-' + number))?.state === 'working')
        throw Error('Its check has just begun. Try again.')
      waiting.before!.state = 'open'
      writeJson(file, { ...waiting, over: true })
      return 'Its result is not checked now. Run check ' + number + ' to have it checked.'
    } finally {
      release()
    }
  }
  // The link does not go on with a task that has met a limit.
  private leave(run: ReturnType<Link['run']>) {
    const { limit, ...result } = run.result!
    writeJson(this.path(run.id, 'result.json'), { ...result, limit: { ...limit!, stopped: true } })
  }
  private refusedFile() {
    return join(this.dir, 'refused.json')
  }
  // For the team lead, who must not lose a copy to a start that goes on meanwhile.
  private async between<T>(id: string, act: () => Promise<T>) {
    const release = hold(join(this.dir, 'starting.lock'))
    if (!release) throw Error('An executor is just being started. Try again.')
    try {
      if (this.find(id)?.state === 'working') throw Error('It is being worked on')
      return await act()
    } finally {
      release()
    }
  }
  tidy(id: string) {
    return this.between(id, () => this.clean(id))
  }
  // Moves the copy of a task to a place that the link never looks at again.
  aside(id: string) {
    return this.between(id, () => this.away(id))
  }
  private async away(id: string) {
    const folder = join(this.dir, 'trees', id)
    if (!existsSync(folder)) throw Error('It has no copy')
    await this.endLeft(id)
    await this.remember(id)
    // It could answer in place of another version, and nobody would look for it there.
    const using = await leftovers(folder)
    if (using.length) throw Error(`${named(using)} still uses ${folder}. End it first.`)
    const place = join(this.dir, 'aside', id + '-' + new Date().toISOString().replace(/\D/g, ''))
    mkdirSync(dirname(place), { recursive: true, mode: 0o700 })
    renameSync(folder, place)
    return place
  }
  // Removes the copy of a finished task, if the repository of the product has
  // everything that is in it. It saves nothing itself.
  async clean(id: string) {
    const folder = join(this.dir, 'trees', id)
    if (!existsSync(folder)) return
    await this.endLeft(id)
    await this.remember(id)
    // Nobody works in a copy for a check.
    if (!/^(check|plan)-/.test(id)) {
      const run = this.find(id)
      const found = await this.product.only(
        folder,
        run?.copy?.commit || undefined,
        run?.result?.commit ?? run?.kept,
      )
      if (found)
        throw Error(
          `${folder} stays, because it has ${found}. Save what matters and remove it yourself, or move it away with aside.`,
        )
    }
    this.product.remove(folder)
  }
  // What the team lead sends with `call report`.
  async exact(args: { report?: { tasks?: { state?: string; version?: string }[] } }) {
    for (const t of args.report?.tasks ?? [])
      if (t.state === 'done' && t.version) t.version = await this.product.commit(t.version)
    return args
  }

  // The process that waits for one executor. See start().
  async exec(id: string) {
    const release = hold(this.path(id, 'keeper.lock'), 5000)
    if (!release) throw Error(id + ' has a keeper already')
    const run = readJson<Run>(this.path(id, 'run.json'))
    const result = (await this.tests(run)) ?? (await this.work(run))
    // It works again, whatever was named.
    const limit = this.limitFile(this.account(run.executor))
    if (result.state === 'done' && record<Limit>(limit)?.since! < run.started)
      rmSync(limit, { force: true })
    writeJson(this.path(id, 'result.json'), { ...result, ended: Date.now() } satisfies Result)
    release()
  }
  // The tests of the repository, before a tester begins. Says why it must not begin.
  private async tests(run: Run): Promise<Omit<Result, 'ended'> | undefined> {
    if (!run.test) return
    const { how, ended, left, unknown } = await this.attend(run, run.test, 'tests.txt', 'tests.txt')
    const file = this.path(run.id, 'tests.txt')
    const command = '`' + run.test.command.join(' ') + '`'
    if (ended === 'stopped') return { state: 'stopped', text: 'It was stopped during the tests.' }
    // A server of the tests could answer the tester.
    if (left.length || unknown)
      return {
        state: 'failed',
        text: left.length
          ? `The tests have left something that still runs: ${named(left)}.`
          : 'Nobody can say whether everything that the tests started has ended: ' + unknown,
        ...(left.length ? { left } : { unknown: true }),
      }
    if (how !== 0) {
      const { minutes = 60 } = run.test
      const why = ended === 'late' ? `did not end in ${minutes} minutes` : `ended with ${how}`
      const out = readFileSync(file, 'utf8').trim().slice(-3000)
      return {
        state: 'failed',
        text: '',
        red: `The test command ${command} ${why}. The end of its output:\n\n${out}`,
      }
    }
    const touched = await this.product.changed(run.copy).catch((e: Error) => e.message)
    if (touched)
      return { state: 'failed', text: '', touched: `after the test command ${command} ${touched}` }
  }
  private async work(run: Run): Promise<Omit<Result, 'ended'>> {
    const { id } = run
    const { how, ended, left, unknown } = await this.attend(
      run,
      this.s.executors[run.executor],
      'answer.txt',
      'log.txt',
      'prompt.md',
    )
    const said = answerOf(readFileSync(this.path(id, 'answer.txt'), 'utf8'))
    const log = () => part(this.path(id, 'log.txt'), 6000, true).slice(-1500)
    let state = ended ?? (how === 0 && !said.failed ? 'done' : 'failed')
    let text = said.text || (state === 'done' ? '' : 'Ended with ' + how + '. ' + log())
    const more: Partial<Result> = left.length ? { left } : {}
    // Codex says it at the beginning of its log.
    const logged = part(this.path(id, 'log.txt'), 16000).match(/^model: +([\w.:/-]{1,80})$/m)?.[1]
    const model = said.model ?? logged ?? modelOf(this.s.executors[run.executor].command)
    if (model) more.model = model
    // Claude Code says it as its answer, Codex at the end of its log.
    // Only its last error counts, because the output of commands is there too.
    const error = part(this.path(id, 'log.txt'), 6000, true)
      .trim()
      .split('\n')
      .slice(-5)
      .findLast((l) => /^error:/i.test(l))
    const why = state === 'failed' && usedUp([text.trim().split('\n')[0], error ?? ''])
    if (why) {
      const account = this.account(run.executor)
      const limit = resting(account, why, record<Limit>(this.limitFile(account)), Date.now())
      // Another executor of this account may meet the limit at the same moment.
      const file = this.limitFile(account)
      writeJson(file, limit, `${file}.${process.pid}.new`)
      more.limit = { account, until: limit.until }
    }
    if (left.length) text += `\nIt has left something that still runs: ${named(left)}.`
    if (unknown) more.unknown = true
    if (unknown) text += '\nNobody can say whether everything that it started has ended: ' + unknown
    if (run.role === 'developer') {
      if (said.denied) text += `\nIts settings did not allow it: ${said.denied}.`
      try {
        // The work is kept whatever happened to its author.
        const message = run.title + '\n\nBaag task ' + run.task
        const { inside, ...work } = await this.product.keep(run.folder, run.branch!, message, run.kept)
        Object.assign(more, work)
        if (work.commit === (run.kept ?? run.copy.commit)) {
          text += '\nIt has changed nothing.'
          // It had to write and was not allowed to.
          if (said.denied && state === 'done') state = 'failed'
        }
        if (inside.length)
          text += `\nIt worked in submodules, and nothing of that is in the branch: ${inside.join(', ')}. The files are only in ${run.folder}.`
      } catch (e) {
        state = 'failed'
        text += '\nThe work could not be committed: ' + (e as Error).message
      }
    } else {
      // Another program could have answered it.
      if (left.length || unknown) state = 'failed'
      more.changed = await this.product.changed(run.copy).catch((e: Error) => e.message)
    }
    return { state, text, ...more }
  }
  // Starts a program for a run and waits until it and everything that it started has ended.
  private async attend(run: Run, program: Executor, answer: string, log: string, prompt?: string) {
    const { id } = run
    const { command, minutes = 60 } = program
    const out = openSync(this.path(id, answer), 'w', 0o600)
    const err = log === answer ? out : openSync(this.path(id, log), 'w', 0o600)
    const input = prompt ? openSync(this.path(id, prompt), 'r') : undefined
    let ended: Result['state'] | undefined
    const child = spawn(command[0], command.slice(1), {
      cwd: run.folder,
      detached: true,
      stdio: [input ?? 'ignore', out, err],
      // The executor learns nothing about the link from its surroundings.
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^BAAG_/i.test(k))),
        // Claude Code also opens the connections that the person has on claude.ai.
        ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
      },
    })
    const code = new Promise<number | string>((done) => {
      child.on('error', (e) => done(e.message))
      child.on('exit', (code, signal) => done(code ?? signal ?? 1))
    })
    const about: Begun = { pid: child.pid, keeper: process.pid, boot: boot(), born: '' }
    const file = this.path(id, 'executor.json')
    writeJson(file, about)
    const family = child.pid ? new Family(child.pid) : undefined
    let unknown = ''
    const look = async () => {
      try {
        const all = await processes()
        const before = [...family!.groups].join()
        family!.look(all)
        const born = about.born || all.get(child.pid!)?.born || 'ended'
        if (born === about.born && before === [...family!.groups].join()) return
        Object.assign(about, { born, groups: [...family!.groups] })
        writeJson(file, about)
      } catch (e) {
        unknown = (e as Error).message
        if (!about.born) writeJson(file, Object.assign(about, { born: 'unknown' }))
      }
    }
    const end = (state: Result['state']) => {
      if (ended) return
      ended = state
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 10000).unref()
    }
    // A computer that sleeps does not work, so only the time between two looks counts.
    const pause = 500
    let worked = 0
    let over = false
    const watch = (async () => {
      for (let last = Date.now(); family && !over; last = Date.now()) {
        await look()
        if (existsSync(this.path(id, 'stop'))) end('stopped')
        else if (worked > minutes * 60000) end('late')
        await Promise.race([code, new Promise((r) => setTimeout(r, pause))])
        worked += Math.min(Date.now() - last, 3 * pause)
      }
    })()
    const how = await code
    over = true
    await watch
    // Whatever it started and did not make independent ends with it.
    let left: Left[] = []
    try {
      await family?.end()
      left = [
        ...(family?.of(await processes()) ?? []).map(({ pid, born, name }) => ({ pid, born, name })),
        ...(await leftovers(run.folder, run.port)),
      ].filter(
        (l, i, all) =>
          i === all.findIndex((o) => 'pid' in l && 'pid' in o && o.pid === l.pid) || 'port' in l,
      )
    } catch (e) {
      unknown = (e as Error).message
    }
    for (const f of new Set([out, err, input])) if (f !== undefined) closeSync(f)
    return { how, ended, left, unknown }
  }

  // Everything that waits: events of Baag, finished work and a check that was
  // cut off. The news for the team lead go out through `send`, which has to
  // accept the same id only once.
  async poll(send: Send, lead?: Lead) {
    const release = hold(join(this.dir, 'polling.lock'))
    // Another process does the same right now.
    if (!release) return
    try {
      await this.look(send, lead)
    } finally {
      release()
    }
  }
  private async look(send: Send, lead?: Lead) {
    const state = this.state()
    this.goesOn(state, 'settings')
    // Whatever Baag does, the news from this computer still go out.
    let trouble: Error | undefined
    try {
      await this.hear(state)
      delete state.since
      this.goesOn(state, 'baag')
      trouble = await this.checks(state)
    } catch (e) {
      trouble = e as Error
      this.quietly(state, trouble)
    }
    await this.goOn(state).catch((e: Error) => void (trouble ??= e))
    for (const run of this.runs())
      if (
        run.role !== 'tester' &&
        run.state !== 'working' &&
        !waits(run) &&
        state.told[run.id] !== run.started
      ) {
        if (run.role === 'techlead') {
          await this.arrived(run, state).catch((e: Error) => void (trouble ??= e))
          continue
        }
        // The team lead hears of good work together with the result of its check. Until then
        // it counts as not told, so an earlier version of the link would still say it.
        const check = record<Check>(this.beforeFile(run.task))
        const known = check?.before?.run === run.started
        if (!known) {
          this.wrote(run)
          if (await this.submit(run).catch(() => false)) continue
          this.tell(state, run, this.outcome(run))
        } else if (!check.over) continue
        state.told[run.id] = run.started
      }
    this.damagedRuns(state)
    this.damagedMarks(state)
    const turn = lead && state.session ? await lead(state).catch(() => undefined) : undefined
    if (turn) this.wake(state, turn)
    // Pi Roam would keep a message until the turn has ended, and it could be old by then.
    if (turn === 'busy' && !state.sending) this.save(state)
    else await this.deliver(state, send)
    if (trouble) throw trouble
    if (state.broken) throw Error(brokenOff(state.broken))
  }
  // Tasks whose account was used up go on with the next executor, or when an account can work
  // again. The team lead has nothing to do for that.
  private async goOn(state: State) {
    let stuck = false
    for (const run of this.runs().filter(waits)) {
      const { task, title, executor, started } = run
      const { account, until } = run.result!.limit!
      const time = new Date(until).toISOString()
      const plan = run.role === 'techlead'
      const name = plan ? 'Plan' : 'Task ' + task
      const used = `${name} "${title}": the account ${account} of ${executor} is used up until ${time}. That is no attempt${plan ? '' : ', and the work so far is kept'}. `
      try {
        const next = await this.start(run.role, task, {
          again: true,
          ...(run.named ? { executor } : {}),
        })
        this.wrote(run)
        state.waiting.push(
          (state.told[run.id] === started ? name + ': ' : used) +
            `${next.executor} goes on with it${plan ? '' : ' in the same copy'} now.`,
        )
      } catch (e) {
        const { message } = e as Error
        // It is tried again in a few seconds.
        if (/just being started|^Enough executors/.test(message)) continue
        if (e instanceof Offline) throw e
        if (e instanceof Stuck) {
          stuck = true
          this.stands(state, 'limit ' + e.place, `${used}It does not go on yet: ${message}`)
          continue
        }
        if (!(e instanceof Rests)) {
          this.leave(run)
          state.told[run.id] = started
          state.waiting.push(`${used}It cannot go on by itself: ${message}`)
          continue
        }
        if (state.told[run.id] === started) continue
        const names = run.named
          ? [executor]
          : list(((run.found || this.risky(task, run.items)) && this.s.careful) || this.s[run.role])
        const reason = `The accounts of the executors are used up: ${this.resting(names).join(', ')}`
        const tasks = [{ number: task, title, items: run.items, state: 'waiting', reason }]
        if (!plan)
          await this.call('report', {
            intent: ['rest', simple(task), started].join('-'),
            report: { op: 'tasks', release: run.release, tasks },
            // A newer release says more than this.
          }).catch((e: Error) => {
            if (!(e instanceof Refused)) throw e
          })
        state.told[run.id] = started
        state.waiting.push(
          `${used}${reason}. It goes on by itself then${plan ? '' : ', and Baag shows it as waiting'}. Run stop ${plan ? 'plan' : task} if it should not.` +
            (run.named ? ` You can also start it with another executor.` : ''),
        )
      }
    }
    if (!stuck) this.goesOn(state, 'limit')
    const refused = record<{ number: string; all: string[] }>(this.refusedFile())
    if (refused && refused.all.some((n) => !this.rests(this.account(n)))) {
      rmSync(this.refusedFile(), { force: true })
      state.waiting.push(
        `You can start executors again, such as for ${refused.number === whole ? 'the plan' : 'task ' + refused.number}: an account is not used up any more.`,
      )
    }
  }
  // Pi Roam keeps a message whose turn broke off, for example because the limit of the account
  // is used up, but nobody goes on. The time until the next try doubles, up to a day.
  private wake(state: State, turn: Turn) {
    if (turn === 'busy') return
    if (turn === 'fine') return void delete state.broken
    const now = Date.now()
    const broken = (state.broken ??= { why: '', since: now, woken: now })
    broken.why = turn.broke
    // The clock was set back.
    const ahead = Math.max(0, broken.woken - now)
    broken.since -= ahead
    broken.woken -= ahead
    // Any other news wakes it too.
    const news = state.waiting.length || state.sending
    const pause = Math.min(day, Math.max(rest, broken.woken - broken.since))
    if (!news && now - broken.woken < pause) return
    broken.woken = now
    if (!news)
      state.waiting.push(
        `Your last turn broke off (${broken.why}). Read the backlog and what your executors do, and go on from there.`,
      )
  }
  // Nothing can be asked without settings. The team lead that is known hears why.
  async stopped(e: Error, send: Send) {
    const release = hold(join(this.dir, 'polling.lock'))
    if (!release) return
    try {
      const state = this.state()
      // Nobody was told anything yet.
      if (!state.session) return
      this.stands(
        state,
        'settings',
        `The link does nothing, because its settings cannot be used: ${e.message}. The person has to correct them. Then it goes on by itself.`,
      )
      await this.deliver(state, send)
    } finally {
      release()
    }
  }
  // What the team lead has done itself meanwhile, with `status` for example, is no news.
  private async news(state: State, text: string) {
    const about = state.about?.[text]
    if (!about) return text
    const { task, run } = about
    if (this.find(runId('developer', task))?.started !== run) return
    const { before, over } = record<Check>(this.beforeFile(task)) ?? {}
    if (before?.run !== run) return text
    // It is checked once more, and the end of that is the news.
    if (!over) return
    if (before.state !== 'merged') return text
    // Anybody can merge, but Baag may not have heard of it yet.
    try {
      const done = (await this.reported()).get(task)?.version ?? ''
      if (/^[0-9a-f]{7,64}$/i.test(done) && (await this.product.holds(before.commit!, done))) return
    } catch {
      return text
    }
    return `Task ${task} was merged meanwhile, and Baag has no report about it. Run merge ${task}: it says what is left to report.`
  }
  private async deliver(state: State, send: Send) {
    if (!state.sending) {
      const texts = await Promise.all(state.waiting.map((text) => this.news(state, text)))
      state.waiting = texts.filter((text) => text !== undefined)
    }
    if (!state.sending && state.waiting.length) {
      state.sent++
      state.sending = {
        id: 'baag-' + this.s.name + '-' + state.sent,
        text: this.intro() + state.waiting.join('\n\n'),
      }
      state.waiting = []
      delete state.about
    }
    this.save(state)
    if (state.sending) {
      const kept = await send(state.sending.text, state.sending.id, state)
      this.save({ ...state, ...kept, sending: undefined })
    }
  }
  // Something stands still. The team lead hears it at once or, if it can pass by itself,
  // after a while, and then once a day until it goes on.
  private stands(state: State, reason: string, text: string, since?: number) {
    const said = (state.said ??= {})
    const now = Date.now()
    if (said[reason] ? Math.abs(now - said[reason]) < day : since && Math.abs(now - since) < patience)
      return
    said[reason] = now
    state.waiting.push(text)
  }
  private goesOn(state: State, about: string) {
    for (const reason of Object.keys(state.said ?? {}))
      if (reason.startsWith(about)) delete state.said![reason]
  }
  // A short break of the network is no news. A key that ended is, at once.
  private quietly(state: State, e: Error) {
    const key = keyEnded(e)
    state.since ??= Date.now()
    this.stands(
      state,
      key ? 'baag key' : 'baag',
      `The link gets no news from Baag: ${e.message} It keeps asking and goes on by itself.` +
        (key
          ? ` The person has to create a new key with the same name and enter it as keys.work in ${settingsFile()}.`
          : ''),
      e instanceof Offline && !key ? state.since : undefined,
    )
  }
  private async hear(state: State) {
    if (state.last === undefined) {
      state.last = await this.catchUp()
      state.waiting.push('You are connected to Baag. Read the backlog and go on from there.')
    } else if (this.s.tester && !state.tested) await this.catchUp()
    // Whoever adds a tester later wants the work before it checked too.
    if (this.s.tester) state.tested = true
    else delete state.tested
    this.save(state)
    for (let more = true; more;) {
      const news = await this.events(state.last!)
      for (const e of news.events) {
        if (e.kind !== 'done') state.waiting.push('Baag: ' + JSON.stringify(e))
        // Written before the event counts as seen. Seeing it again changes nothing.
        else if (this.s.tester) await this.expect(e as Done)
      }
      more = news.more && news.last > state.last!
      if (news.events.length) this.save(Object.assign(state, { last: news.last }))
    }
  }
  intro() {
    const command = [process.execPath, join(this.home, 'bin.ts'), this.s.name]
      .map((w) => (/^[\w./-]+$/.test(w) ? w : "'" + w.replaceAll("'", "'\\''") + "'"))
      .join(' ')
    return `Your role is in ${join(this.home, 'roles/lead.md')}. Read it if you have not yet. The command: ${command}\nThe first step is always: ${command} call backlog\n\n`
  }
  private tell(state: State, { task, started }: Run, text: string) {
    state.waiting.push(text)
    state.about = { ...state.about, [text]: { task, run: started } }
  }
  // Said once. The number can be started again and goes on in the same copy.
  damagedRuns(state: State) {
    const dir = join(this.dir, 'runs')
    for (const id of existsSync(dir) ? readdirSync(dir) : [])
      if (id.startsWith('task-') && this.lost(id) && !state.told['damaged ' + id]) {
        state.told['damaged ' + id] = Date.now()
        state.waiting.push(
          `The record of ${id} cannot be read, so nobody knows what it was about and how it ended. Look at the branch baag/${this.s.name}/${id} and at ${join(this.dir, 'trees', id)}. The file is ${this.path(id, 'run.json' + damaged)}.`,
        )
      }
  }
  damagedMarks(state: State) {
    const dir = join(this.dir, 'risky')
    for (const name of existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(damaged)) : [])
      if (!state.told['damaged risky ' + name]) {
        state.told['damaged risky ' + name] = Date.now()
        state.waiting.push(
          `A file that says which work is risky cannot be read, so every task counts as risky now. The person can look at ${join(dir, name)} and remove it.`,
        )
      }
  }
  private planFile() {
    return join(this.dir, 'plans.json')
  }
  // The tasks that a techlead has cut, by their numbers.
  plans() {
    return record<Record<string, Planned>>(this.planFile()) ?? {}
  }
  // Every item that nobody works on, or one task that has to be cut anew.
  async plan(number?: string, notes?: string) {
    if (!this.s.techlead)
      throw Error(`There is no techlead in ${settingsFile()}. Split the release yourself.`)
    const id = runId('techlead', number ?? whole)
    const release = hold(join(this.dir, 'starting.lock'))
    if (!release) throw Error('Another executor is just being started. Try again.')
    try {
      if (this.planning()) throw Error('A plan is being made already. You get a message.')
      // Nothing begins between this and the plan.
      const ask = number ? await this.anew(number) : await this.open()
      await this.forget(id)
      return await this.begin('techlead', number ?? whole, { ...ask, notes })
    } finally {
      release()
    }
  }
  // The plan that is being made or that nobody has heard of yet.
  private planning() {
    const { told } = this.state()
    return this.runs().find(
      (r) => r.role === 'techlead' && (r.state === 'working' || waits(r) || told[r.id] !== r.started),
    )
  }
  // While it is cut anew, nothing may happen to its last result.
  private uncut(number: string) {
    if (this.planning()?.task === number)
      throw Error(
        `${number} is just being cut anew. Wait for the message with the plan, or run stop plan.`,
      )
  }
  // What a techlead is just planning would be done twice.
  private unplanned(number: string, items: string[]) {
    const plan = this.planning()
    const both = items.filter((i) => plan?.items.includes(i))
    if (both.length)
      throw Error(
        `${both.join(', ')} of ${number} ${both.length > 1 ? 'are' : 'is'} just being planned. Wait for the message with the plan, or run stop plan.`,
      )
  }
  private async pages(state?: string) {
    const all: { id: string; title: string; kind: string; state: string; tasks: { number: string }[] }[] =
      []
    for (let next: object | undefined = { state, limit: 200 }; next;) {
      const page = await this.call('backlog', next)
      for (const { tasks, ...item } of page.items) all.push({ ...item, tasks: tasks.latest ?? tasks })
      next = page.next
    }
    return all
  }
  private async open() {
    // Planned but never started: a new plan replaces that.
    const idle = Object.entries(this.plans()).flatMap(([number, { items }]) =>
      this.find(runId('developer', number)) ? [] : items,
    )
    const checked = new Set(this.unfinished().map((b) => b.task))
    const busy = this.runs()
      .filter((r) => r.role === 'developer' && (r.state === 'working' || waits(r) || checked.has(r.task)))
      .flatMap((r) => r.items)
    const all = (await this.pages()).filter(
      ({ id, state }) =>
        !busy.includes(id) &&
        (['free', 'differs', 'remove'].includes(state) || (state === 'open' && idle.includes(id))),
    )
    if (!all.length) throw Error('Every item has a task already, so there is nothing to plan.')
    const some = all.slice(0, 60)
    const rest = all.slice(some.length)
    return {
      title: 'Plan the open items of the release',
      items: some.map((i) => i.id),
      about: rest.length
        ? `## What comes later

These ${rest.length} items are open too. They are planned after this part and are no items of this plan:

${rest
  .slice(0, 300)
  .map((i) => `- ${i.id} · ${i.kind} · ${i.title}`)
  .join('\n')}${rest.length > 300 ? `\n- and ${rest.length - 300} more` : ''}`
        : undefined,
    }
  }
  private async anew(number: string) {
    const run = this.run(runId('developer', number))
    const check = record<Check>(this.beforeFile(number))
    if (run.state === 'working') throw Error(number + ' is being worked on')
    if (waits(run))
      throw Error(`${number} goes on when an account works again. Run stop ${number} first.`)
    if (check && !check.over) throw Error(`The last result of ${number} is being checked`)
    if (check?.before?.state === 'merged') throw Error(`The work of ${number} is in the product already`)
    const { commit, text = '' } = run.result ?? {}
    const found = check?.before?.returned?.text ?? run.found
    return {
      title: `Cut task ${number} anew: ${run.title}`.slice(0, 200),
      items: run.items,
      about: [
        `## What happened so far

Developers started this task ${run.attempt} times, and it was not accepted. Your tasks replace it. Cut it smaller or in another way, and say in the notes what went wrong.`,
        ...(run.notes ? ['Its notes were:', run.notes] : []),
        ...(commit
          ? [
              `The last work is the commit ${commit}. To see it, run: git diff refs/heads/${await this.branch()}...${commit}. Nothing of it is in the product. If a task should take something from there, name the commit in its notes.`,
            ]
          : []),
        ...(found ? ['The last check found:', found] : []),
        ...(text ? ['The last developer said:', cut(text, 3000)] : []),
      ].join('\n\n'),
    }
  }
  // A plan is stored under numbers that nobody has used, and Baag gets it at once.
  private async arrived(run: ReturnType<Link['run']>, state: State) {
    const { id, started, items, release, task: about } = run
    const end = async (text: string) => {
      state.told[id] = started
      state.waiting.push(text)
      this.wrote(run)
      await this.clean(id).catch(() => undefined)
    }
    if (run.state === 'stopped') return end('The plan was stopped.')
    const plan =
      run.state === 'done'
        ? planOf(answered(run.result!.text, run.halves!.join('')), items)
        : `It has ${run.state}: ${cut(run.result?.text ?? '', 1500)}`
    if (typeof plan === 'string') {
      if (run.attempt < 2) {
        const next = await this.start('techlead', about, {
          again: true,
          ...(run.state === 'done' ? { wrong: plan } : {}),
        }).catch((e: Error) => {
          if (/just being started|^Enough executors/.test(e.message) || e instanceof Offline) return
          return e
        })
        if (next instanceof Error) return end(`The plan could not be made: ${plan} ${next.message}`)
        if (next) this.wrote(run)
        return
      }
      return end(
        `The techlead gave no plan that can be used, twice: ${plan} Its answer is in ${this.path(id)}. Split the items yourself.`,
      )
    }
    const all = this.plans()
    let mine = Object.entries(all).filter(([, t]) => t.plan === started)
    if (!mine.length) {
      const used = [
        ...Object.keys(all),
        ...this.runs().flatMap((r) => (r.role === 'developer' ? [r.task] : [])),
        ...(await this.reported()).keys(),
        ...(await this.pages()).flatMap((i) => i.tasks.map((t) => t.number)),
      ]
      const first = Math.max(0, ...used.filter((n) => /^\d{1,9}$/.test(n)).map(Number)) + 1
      mine = plan.tasks.map(({ after, risk: _, ...task }, i) => [
        String(first + i),
        { ...task, after: after.map((n) => String(first + n)), release, plan: started },
      ])
      for (const [i, [number, { items }]] of mine.entries())
        if (plan.tasks[i].risk) this.mark(number, items)
      // Kept before Baag hears it, so that a break in between makes no second numbers.
      writeJson(this.planFile(), { ...all, ...Object.fromEntries(mine) })
    }
    const old = Object.entries(all).filter(
      ([number, t]) =>
        t.plan !== started &&
        !this.find(runId('developer', number)) &&
        (about === whole || about === number),
    )
    const numbers = mine.map(([number]) => number)
    // Baag has to hear the same after a break, when the replaced tasks are gone already.
    const file = this.path(id, 'tasks.json')
    const kept = record<{ started: number; tasks: Task[] }>(file)
    type Task = { number: string; title: string; items: string[]; state: string }
    const fresh: Task[] = [
      ...mine.map(([number, { title, items }]) => ({ number, title, items, state: 'planned' })),
      ...old.map(([number, { title, items }]) => ({ number, title, items, state: 'dropped' })),
      ...(about === whole
        ? []
        : [{ number: about, title: this.run(runId('developer', about)).title, items, state: 'dropped' }]),
    ]
    const tasks = kept?.started === started ? kept.tasks : fresh
    writeJson(file, { started, tasks })
    if (tasks.length)
      try {
        await this.call('report', {
          intent: ['plan', simple(about), started].join('-'),
          report: { op: 'tasks', release, tasks },
        })
      } catch (e) {
        if (!(e instanceof Refused)) throw e
        this.unplan(numbers)
        return end(`Baag did not take the plan: ${e.message} Read the backlog and run plan again.`)
      }
    this.unplan(tasks.flatMap((t) => (t.state === 'dropped' ? [t.number] : [])))
    // Its result waits for nothing any more, so its items can be planned again.
    const check = record<Check>(this.beforeFile(about))
    if (about !== whole && check?.before) {
      check.before.state = 'dropped'
      writeJson(this.beforeFile(about), check)
    }
    const told = mine.map(([number, one]): [string, Planned & { risk?: true }] => [
      number,
      { ...one, risk: this.risky(number, one.items) },
    ])
    await end(planned(told, plan, about === whole ? undefined : about))
  }
  private unplan(numbers: string[]) {
    const all = Object.entries(this.plans()).filter(([number]) => !numbers.includes(number))
    writeJson(this.planFile(), Object.fromEntries(all))
  }
  outcome(run: ReturnType<Link['run']>) {
    return (
      `Task ${run.task} "${run.title}" by ${run.executor}: ${run.state}, attempt ${run.attempt}.` +
      (run.from
        ? run.on
          ? ` It went on in the copy that first began from ${run.from}. The check puts the work together with the product as it is now.`
          : ` Its copy began from ${run.from}.`
        : '') +
      (run.result?.commit
        ? ` Branch ${run.result.branch}, commit ${run.result.commit}, folder ${run.folder}.`
        : ` Its files are only in ${run.folder}.`) +
      (run.state === 'interrupted'
        ? ' The computer or the executor stopped in between. Look at the files. Start it again if work is left, and it goes on there.'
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
    const done = await this.reported(lastEvent)
    for (const e of done.values()) if (e.items.some((i) => open.has(i))) await this.expect(e)
    return lastEvent as number
  }
  // The last word about each task that was reported done.
  private async reported(until = Infinity) {
    const done = new Map<string, Done>()
    for (let after = 0, more = true; more;) {
      const news = await this.events(after)
      for (const e of news.events)
        if (e.kind === 'done' && e.num <= until) done.set((e as Done).task, e as Done)
      more = news.more && news.last > after && after < until
      after = news.last
    }
    return done
  }
  // Baag has no news if the same version is reported done again, so a check that was not
  // made or not decided is asked for here.
  async recheck(number: string, notes?: string, risk?: boolean) {
    if (!this.s.tester) throw Error('There is no tester in ' + settingsFile())
    const work = this.find(runId('developer', number))
    if (risk && work) this.mark(number, work.items)
    if (work?.state === 'working') throw Error(number + ' is being worked on')
    // A merge at the same moment needs the answer that this would replace.
    const queued = await this.between(runId('developer', number), async () => {
      this.uncut(number)
      if (!work || !(await this.unmerged(work))) return false
      const last = record<Check>(this.beforeFile(number))
      if (last && !last.over) throw Error('The check of ' + number + ' is under way')
      this.queue(work, notes)
      return true
    })
    if (queued) return
    const e = (await this.reported()).get(number)
    if (!e && work && !work.result?.commit)
      throw Error(
        `${number} was ${work.state} and has no result that could be checked. Its files are in ${work.folder}. Start it again, and it goes on there.`,
      )
    if (!e) throw Error('Baag knows no news that ' + number + ' is done. Report it done first.')
    const id = runId('tester', String(e.num))
    if (this.find(id)?.state === 'working') throw Error('The check of ' + number + ' is under way')
    await this.forget(id)
    rmSync(join(this.dir, 'checks', e.num + '.json'), { force: true })
    await this.expect(e, true)
  }
  // What an earlier run was asked and has answered, for a person who wants to understand it.
  private keepPast(id: string) {
    const run = record<Run>(this.path(id, 'run.json'))
    if (!run) return
    const past = join(this.dir, 'past', id)
    const place = join(past, String(run.started))
    mkdirSync(place, { recursive: true, mode: 0o700 })
    for (const name of ['run.json', 'result.json', 'prompt.md', 'answer.txt', 'log.txt', 'tests.txt'])
      if (existsSync(this.path(id, name))) cpSync(this.path(id, name), join(place, name))
    for (const old of readdirSync(past).sort().slice(0, -10))
      rmSync(join(past, old), { recursive: true, force: true })
  }
  private async forget(id: string) {
    this.keepPast(id)
    await this.remember(id)
    await this.clean(id)
    rmSync(this.path(id), { recursive: true, force: true })
  }
  // A tester gets every task that was reported done, exactly once.
  async expect(e: Done, anew?: true) {
    const file = join(this.dir, 'checks', e.num + '.json')
    if (existsSync(file)) return
    // check() says so if there is none.
    const commit = await this.product.commit(e.version).catch(() => undefined)
    writeJson(file, { event: { ...e, commit }, anew } satisfies Check)
  }
  private async checks(state: State): Promise<Error | undefined> {
    const dir = join(this.dir, 'checks')
    if (!existsSync(dir) || !this.s.tester) return
    let trouble: Error | undefined
    const waiting: { check: Check; e: Error }[] = []
    let still = false
    this.idle = []
    for (const name of readdirSync(dir).filter((n) => /^(\d+|before-.+)\.json$/.test(n))) {
      const file = join(dir, name)
      const check = record<Check>(file)
      if (!check?.event) {
        state.waiting.push(
          `The record of check ${name.slice(0, -5)} cannot be read, so it is not made. The file is ${file}${damaged}. If the backlog shows work that is reported done and not checked, run check with the number of its task.`,
        )
        if (existsSync(file)) renameSync(file, file + damaged)
        continue
      }
      if (check.over) continue
      // Trouble with one check holds up neither the others nor the messages.
      try {
        const went = check.before
          ? await this.before(state, file, check, check.before)
          : await this.check(state, file, check)
        if (went && check.since) {
          delete check.since
          if (!check.over) writeJson(file, check)
        }
      } catch (e) {
        trouble ??= e as Error
        if (e instanceof Offline || e instanceof Stuck) {
          waiting.push({ check, e })
          if (!check.since) writeJson(file, Object.assign(check, { since: Date.now() }))
        } else this.failed(state, file, check, e as Error)
      }
      still ||= !!check.since && !check.over
    }
    if (this.idle.length)
      this.stands(
        state,
        'rest',
        `Check of task ${this.idle.join(', ')}: it waits, because the accounts of the testers are used up: ${this.resting(list(this.s.tester)).join(', ')}. It goes on by itself.`,
      )
    else this.goesOn(state, 'rest')
    if (state.passed) await this.finished(state).catch((e: Error) => void (trouble ??= e))
    // One reason can hold up many checks and is said once for all of them.
    if (!still) this.goesOn(state, 'check')
    const reasons = new Map<string, typeof waiting>()
    for (const one of waiting) {
      const { e } = one
      const reason = keyEnded(e) ? 'check key' : e instanceof Stuck ? 'check ' + e.place : 'check'
      reasons.set(reason, [...(reasons.get(reason) ?? []), one])
    }
    for (const [reason, all] of reasons) {
      const { e } = all[0]
      const tasks = all.map(({ check }) => check.event.task)
      const named = tasks.slice(0, 5).join(', ') + (all.length > 5 ? ` and ${all.length - 5} more` : '')
      this.stands(
        state,
        reason,
        `Check of task ${named}: ` +
          (reason === 'check key'
            ? `Baag does not take the key of the tester any more (${e.message}). The person has to create a new key with the same name and enter it as keys.check in ${settingsFile()}. Then the checks go on by themselves.`
            : reason === 'check'
              ? `it stands still, because Baag does not take what the tester sends: ${e.message} The link keeps trying.`
              : e.message),
        reason === 'check' ? Math.min(...all.map(({ check }) => check.since!)) : undefined,
      )
    }
    return trouble
  }
  private beforeFile(number: string) {
    return join(this.dir, 'checks', runId('tester', 'before-' + number).slice('check-'.length) + '.json')
  }
  private write(task: string, what: Entry['what'], key: string, note?: string) {
    add(join(this.dir, 'history.jsonl'), { key: [what, task, key].join(' '), task, what, note })
  }
  // How it ended, how long it took and what exactly worked.
  private wrote(run: ReturnType<Link['run']>) {
    const { task, started, state, result, executor, command, rules, given } = run
    const what = ({ developer: 'work', tester: 'check', techlead: 'plan' } as const)[run.role]
    add(join(this.dir, 'history.jsonl'), {
      key: [what, task, started].join(' '),
      task,
      what,
      note: result?.limit ? 'limit' : state,
      minutes: ((result?.ended ?? started) - started) / 60000,
      by: { executor, command, rules, given, model: result?.model },
    })
  }
  history(number?: string) {
    return history(join(this.dir, 'history.jsonl'), number)
  }
  // What only a person or the team lead can say: that a check was wrong or missed something.
  judged(number: string, what: string, note: string) {
    if (what !== 'false' && what !== 'missed') throw Error('Say `false` or `missed`')
    if (!note) throw Error('Say in a few words what it was')
    this.run(runId('developer', number))
    this.write(number, what, String(Date.now()), note)
  }
  // Everything that is known about the last result of a task: the answer and what the checks said.
  result(number: string) {
    const run = this.run(runId('developer', number))
    const dir = join(this.dir, 'checks')
    const names = existsSync(dir) ? readdirSync(dir) : []
    const checks = names
      .flatMap((n) => {
        const { event, said } = record<Check>(join(dir, n)) ?? {}
        return event?.task === number && said && said.at >= run.started ? [said] : []
      })
      .sort((a, b) => a.at - b.at)
    return [run.result?.text ?? run.state, ...checks.map((c) => c.text)].join('\n\n')
  }
  // Results that are being checked or wait to be merged, for `status`.
  unfinished() {
    const dir = join(this.dir, 'checks')
    const names = existsSync(dir) ? readdirSync(dir) : []
    return names
      .filter((n) => /^before-.+\.json$/.test(n))
      .flatMap((n) => {
        const { event, before, over } = record<Check>(join(dir, n)) ?? {}
        if (!before || ['merged', 'dropped'].includes(before.state)) return []
        // The author goes on with it already.
        if (this.find(runId('developer', event!.task))?.started !== before.run) return []
        return [
          { task: event!.task, items: event!.items, ...before, state: over ? before.state : 'waiting' },
        ]
      })
  }
  // The branch that has the product. What is open in the folder can be something else, for
  // example the work of a task, and that would then count as merged.
  private async branch() {
    const open = await this.product.branch()
    const wanted = this.s.branch
    const task = /^baag\/[\w-]+\/(task|check)-/.test(open)
    if (wanted ? open === wanted : open && !task) return open
    if (wanted && !(await this.product.tip(wanted)))
      throw new Stuck(
        `There is no branch ${wanted} in ${this.s.folder}. The person has to correct \`branch\` in ${settingsFile()}.`,
        'branch',
      )
    throw new Stuck(
      `${open ? `The branch ${open} is` : 'No branch is'} open in ${this.s.folder}` +
        (wanted ? `, and the product is in ${wanted}.` : ', so nobody knows where the product is.') +
        ` Open ${wanted ?? 'the branch of the product'} there, and it goes on.`,
      'branch',
    )
  }
  private async unmerged(run: { result?: Result }) {
    const work = run.result?.commit
    if (!work) return false
    const now = await this.product.commit('refs/heads/' + (await this.branch()))
    return !(await this.product.holds(work, now)) && !(await this.product.merged(work, now))
  }
  // Has the work of a developer checked before anybody merges it. Says whether it will be.
  private async submit(run: ReturnType<Link['run']>) {
    if (!this.s.tester || run.state !== 'done') return false
    // Without the branch of the product nobody knows it, and the check says so.
    const waits = await this.unmerged(run).catch((e: Error) => {
      if (e instanceof Stuck) return !!run.result?.commit
      throw e
    })
    if (!waits) return false
    this.queue(run)
    return true
  }
  private queue(run: ReturnType<Link['run']>, more?: string) {
    const { task, items, release, title, started } = run
    const notes = [run.notes, more].filter(Boolean).join('\n\n') || undefined
    writeJson(this.beforeFile(task), {
      event: { num: 0, kind: 'done', task, items, release, version: run.result!.commit! },
      before: { run: started, title, notes, state: 'waiting', moved: 0 },
    } satisfies Check)
  }
  // Goes on with the check of work that is not merged yet: the work together with the
  // product, the tests, the tester and the decision. Says whether it went on.
  private async before(state: State, file: string, check: Check, b: Before): Promise<boolean> {
    const { task, items, version: work } = check.event
    const id = runId('tester', 'before-' + task)
    const name = this.s.name + '/' + runId('developer', task)
    const author = this.find(runId('developer', task))
    const run = b.commit ? this.find(id) : undefined
    if (run?.state === 'working') return false
    const end = async (now: Before['state'], text: string, more: Partial<Before> = {}) => {
      if (now === 'returned' || now === 'open')
        this.write(task, now, [b.run, run?.started].join('-'), cut(text, 500))
      const told = `Check of task ${task}: ${text}`
      if (author) this.tell(state, author, this.outcome(author) + '\n\n' + told)
      else state.waiting.push(told)
      this.save(state)
      Object.assign(b, { state: now, at: Date.now() }, more)
      check.said = { at: Date.now(), text: told }
      check.over = true
      writeJson(file, check)
      if (now !== 'accepted') await this.product.drop(name)
      await this.clean(id)
      return true
    }
    const again = `When this is solved, run check ${task}.`
    const attempts = this.s.attempts ?? 3
    const back = (text: string, conflict?: true) =>
      end(
        'returned',
        `it was not accepted, so do not merge it.\n${text}\n${
          !conflict && (author?.attempt ?? 0) >= attempts
            ? `This was the last of ${attempts} attempts. Split the task, or ask the person.`
            : `Run start ${task}. The developer gets these findings by itself${conflict ? '' : ' and goes on in its copy'}. If you do not agree, ask the person.`
        }`,
        { returned: { text, conflict } },
      )
    if (run?.result) this.wrote({ ...run, task })
    if (run?.state === 'stopped')
      return end('open', `it was stopped. Run check ${task} to have it checked.`)
    if (run) this.doubt(run, task, items)
    const { red, touched, changed } = run?.result ?? {}
    // An answer about a product that has moved on is about something else.
    const branch = await this.branch()
    const now = await this.product.commit('refs/heads/' + branch)
    const release: number = (await this.call('backlog', { limit: 1 })).release
    const moved = !!b.commit && (b.base !== now || b.release !== release)
    if (!moved) {
      if (red)
        return back(
          `The tests failed for the work together with the product at ${b.base}. No tester was started.\n${red}`,
        )
      if (touched)
        return end(
          'open',
          `it was not made, because ${touched}. A tester would not see the version that would be merged. This says nothing about the work. Have the tests or the command corrected, which is \`test\` in ${settingsFile()} and belongs to the person. ${again}`,
        )
      const said =
        run?.state === 'done' ? verdict(run.result!.text, items, run.halves!.join('')) : undefined
      if (said) {
        if (changed)
          return end(
            'open',
            `nothing was decided, because after the check ${changed}. The tester said: ${told(said.found)}. Run check ${task} to have it checked again.`,
          )
        // The answer is kept already, and the link stopped before the next step.
        const first = b.first?.answer.started === run!.started
        const again = async () => {
          await this.forget(id)
          return true
        }
        if (first) return again()
        return this.decide(run!, b, said, !!this.risky(task, items), end, back, (answer) => {
          b.first = answer
          writeJson(file, check)
          return again()
        })
      }
    }
    if (!moved && !run?.result?.limit && (run?.attempt ?? 0) >= attempts)
      return end(
        'open',
        `no usable answer after ${run!.attempt} attempts. The last one: ${run!.result?.text.slice(-600) || run!.state}. See ${this.path(id)}. ${again}`,
      )
    if (moved) {
      // The author has nothing to do with it, so this is no attempt.
      this.write(task, 'moved', [b.run, run?.started, b.base].join('-'))
      if (++b.moved > attempts)
        return end(
          'open',
          `the product or the release has changed ${b.moved} times during the check, so nothing was decided. Run check ${task} when nobody else changes the product.`,
        )
      delete b.commit
      delete b.first
      writeJson(file, check)
    }
    if (this.busy() || this.merging(now) || this.half(now, b)) return false
    const tester = this.examiner(task, items, b.first)
    if (tester === 'person')
      return end(
        'open',
        `${byPerson} If they agree, merge the branch ${author?.result?.branch ?? 'of the task'} as the rules of the repository say and report ${task} done with the commit in \`version\`. The person then says in Baag that its items are met. If not, run start ${task} with what they want as notes. Another check says the same until a tester with another account is in the settings.`,
      )
    if (!tester) {
      this.idle.push(task)
      return false
    }
    if (!b.commit) {
      if (await this.product.holds(work, now))
        return end(
          'open',
          `the product at ${now} has this work already. Report it done if it is not yet.`,
        )
      const joined = await this.product.join(work, now, name, `${b.title}\n\nBaag task ${task}`)
      if (joined.files)
        return back(
          `The product has moved on and contradicts the work in ${joined.files.join(', ')}. The product is at ${now}, and the work is the commit ${work}, which is in this repository. Begin from the product as it is now and carry the work over instead of writing it anew. To see it, run: git diff ${now}...${work}`,
          true,
        )
      const { modules } = await this.product.unfit(joined.commit)
      if (modules)
        return end(
          'open',
          `the repository has ${modules}, which the link does not support, so nothing is checked. The person has to check it and decide about the merge.`,
        )
      await this.forget(id)
      Object.assign(b, { branch, base: now, commit: joined.commit, release })
      writeJson(file, check)
    }
    try {
      await this.start('tester', 'before-' + task, {
        title: `Check task ${task} "${b.title}" before it is merged`,
        items,
        notes: b.notes,
        version: b.commit,
        base: b.base,
        release,
        ...tester,
      })
    } catch (e) {
      if (/just being started/.test((e as Error).message)) return false
      if (e instanceof Refused || e instanceof Unfit) return end('open', `${e.message} ${again}`)
      throw e
    }
    return true
  }
  // Keeps that work is risky as soon as an answer leaves that open, whatever else it says.
  // Later the same tester could say something else.
  private doubt(run: Run & { result?: Result; state: string }, task: string, items: string[]) {
    // Also an answer of a run that failed afterwards.
    const answer = run.result && answered(run.result.text, run.halves!.join(''))
    // Only a clear word says that nothing risky is in it, and only these runs are asked.
    const doubt =
      !!answer && (answer.risky === true || ((asked(run.same) || !!run.base) && answer.risky !== false))
    if (doubt) this.mark(task, items)
    return doubt
  }
  private decide(
    run: Run,
    b: Before,
    { found, harm, remarks }: NonNullable<ReturnType<typeof verdict>>,
    risk: boolean,
    end: (now: Before['state'], text: string, more?: Partial<Before>) => Promise<boolean>,
    back: (text: string) => Promise<boolean>,
    another: (first: NonNullable<Before['first']>) => Promise<boolean>,
  ) {
    const { task, started, left = [], later = [], same } = run
    const { first } = b
    // The settings can have another name for it by now.
    const account = run.account ?? this.account(run.executor)
    remarks = [...(first?.remarks ?? []), ...remarks]
    const number = task.slice('before-'.length)
    const wrong = found.flatMap(({ item, result, note = '' }) => {
      if (left.includes(item))
        return ['matches', 'differs'].includes(result)
          ? [`${item} left the release and has to be removed, but the tester still finds it. ${note}`]
          : []
      if (result === 'gone')
        return later.includes(item) ? [] : [`${item} belongs to the release and is not there. ${note}`]
      return result === 'differs' ? [`${item} differs. ${note}`] : []
    })
    const list = (all: string[]) => all.map((l) => '\n- ' + l.trim()).join('')
    const small = remarks.length ? `\nIt also remarks what holds nothing up:${list(remarks)}` : ''
    if (wrong.length || harm.length)
      return back(
        `The tester looked at the work together with the product at ${b.base}, the commit ${b.commit}, and found:` +
          list([...wrong, ...harm.map((h) => `Harm: ${h.what} To repeat it: ${h.steps}`)]) +
          small,
      )
    const open = found.filter((f) => f.result === 'unknown')
    if (open.length)
      return end(
        'open',
        `it could not be decided for ${open.map((f) => `${f.item} (${f.note ?? ''})`).join(', ')}, so do not merge it. Remove the reason and run check ${number}. With check ${number} '{"notes":"…"}' you can tell the tester how to find out. If that does not help, ask the person.${small}`,
      )
    const answer: Answer = { task, started, left, later, found, ...(same ? { same } : {}) }
    // Money, access and the deletion of data need two testers that know nothing of each other.
    if (!first && risk) return another({ answer, by: run.executor, account, remarks })
    // Baag gets the answer of the one that had the least to do with the work.
    const best = first && same && (same === 'all' || !first.answer.same) ? first.answer : answer
    return end(
      'accepted',
      `it was accepted. ` +
        (first
          ? `Two testers have checked it, ${first.by} and ${run.executor}, ${first.account === account ? `both with the account ${account}, ` : ''}because it touches money, access or the deletion of data, or because that is not sure. `
          : '') +
        (best.same
          ? checkedBy[best.same] +
            (first
              ? '. '
              : ', and says that it touches neither money nor access nor the deletion of data. ')
          : '') +
        (run.test
          ? 'The tests passed, '
          : 'No `test` command is in the settings, so only the tester says how the tests went, ') +
        `every item was found as it should be and no harm was found in the work together with the product at ${b.base}. Run merge ${number} now, which puts it into the branch ${b.branch}, because other checks wait for it.${small}`,
      { answer: best },
    )
  }
  // Something was accepted for the product as it is now and is about to be merged.
  private merging(now: string) {
    return this.neighbours().some((link) =>
      link
        .unfinished()
        .some((b) => b.state === 'accepted' && b.base === now && Math.abs(Date.now() - b.at!) < merging),
    )
  }
  // Another task has one of its two checks, and the second one can begin. Work that is merged in
  // between would move the product, and the first check would have been for nothing.
  private half(now: string, mine: Before) {
    const all = this.neighbours().flatMap((link) =>
      link.unfinished().flatMap((b) => {
        const other = b.run !== mine.run || b.commit !== mine.commit
        return b.state === 'waiting' && b.base === now && other ? [{ link, b }] : []
      }),
    )
    // Its tester has just answered. Whether it needs another one is seen when that is read, at
    // the latest with the next poll.
    if (all.some(({ link, b }) => link.answers(b.task, b.items))) return true
    return all.some(
      ({ link, b }) =>
        b.first &&
        typeof link.examiner(b.task, b.items, b.first) === 'object' &&
        // If two have one, the older goes first.
        !(mine.first && mine.first.answer.started < b.first.answer.started),
    )
  }
  // An answer that can be read and waits for that. Without one the check goes on by itself.
  private answers(task: string, items: string[]) {
    const run = this.s.tester ? this.find(runId('tester', 'before-' + task)) : undefined
    return run?.state === 'done' && !!verdict(run.result!.text, items, run.halves!.join(''))
  }
  // Puts exactly the commit that was accepted into the product.
  merge(number: string) {
    return this.between(runId('developer', number), async () => {
      this.uncut(number)
      const file = this.beforeFile(number)
      const check = record<Check>(file)
      const b = check?.before
      if (!check || !b || this.find(runId('developer', number))?.started !== b.run)
        throw Error(`The last result of ${number} was not checked. Run check ${number}.`)
      if (!check.over) throw Error(`The check of ${number} is not finished. You get a message.`)
      if (b.state !== 'accepted' && b.state !== 'merged')
        throw Error(`The last result of ${number} was not accepted, so it is not merged.`)
      const open = await this.branch()
      // A check that began with an earlier version of the link did not write it down.
      if (open !== (b.branch ??= open))
        throw Error(
          `The work was checked for the branch ${b.branch}, and ${open} is open in ${this.s.folder}. Open ${b.branch} and run merge ${number} again, or run check ${number} to have it checked for ${open}.`,
        )
      // Not HEAD: the person can open the branch of this task meanwhile, which has the work.
      const now = await this.product.commit('refs/heads/' + open)
      const before = await this.product.holds(b.commit!, now)
      if (!before) {
        // It was accepted by an earlier version of the link, or somebody has called it risky since.
        if (!b.first && this.risky(number, check.event.items)) {
          this.queue({ ...this.run(runId('developer', number)), notes: b.notes })
          return `Nothing was merged. The work is risky, and only one tester has checked it. It is checked again by two, and you get a message.`
        }
        const { release } = await this.call('backlog', { limit: 1 })
        if (now !== b.base || release !== b.release) {
          this.write(number, 'moved', [b.run, b.answer!.started, b.base].join('-'))
          this.queue({ ...this.run(runId('developer', number)), notes: b.notes })
          return `Nothing was merged. ${now !== b.base ? `The product is at ${now} now` : `Release ${release} came`}, and the check was about ${now !== b.base ? b.base : 'release ' + b.release}. It is checked again, and you get a message.`
        }
        await this.product.forward(b.commit!, open, now)
      }
      b.state = 'merged'
      writeJson(file, check)
      this.write(number, 'merged', String(b.run))
      await this.product.drop(this.s.name + '/' + runId('developer', number))
      const report = (version: string, release: number, after?: Done) => {
        const { items } = check.event
        const tasks = [{ number, title: b.title, items, state: 'done', version }]
        // Baag knows a word that it has seen and does nothing then.
        const intent = [
          'done',
          simple(number),
          release,
          version.slice(0, 12),
          ...(after ? [after.num] : []),
        ].join('-')
        const all = { intent, report: { op: 'tasks', release, tasks } }
        return `\ncall report '${JSON.stringify(all).replaceAll("'", "'\\''")}'\nThen run clean ${number}.`
      }
      const merged = (after?: Done) =>
        `Merged into the branch ${b.branch}. The product is at ${b.commit}. Report it now, and the answer of the tester goes to Baag for this commit:${report(b.commit!, b.release!, after)}`
      if (!before) return merged()
      // It was merged earlier, and nobody knows whether it was reported.
      const { release } = await this.call('backlog', { limit: 1 })
      const moved = now !== b.commit
      const known = (await this.reported()).get(number)
      if (known && (await this.settled(check.event, known.version, b.commit!, now, release)))
        return `The work is in the branch ${b.branch} already, as ${b.commit}. It was reported done, so nothing is left to report. Run clean ${number}.`
      if (!moved && release === b.release) return merged(known)
      const since = [
        moved && `the product is at ${now} now`,
        release !== b.release && `release ${release} came`,
      ]
      const already = `The work is in the branch ${b.branch} already, as ${b.commit}. Since then ${since.filter(Boolean).join(' and ')}.`
      // A late report would count as the newest word about its items, although later work
      // or the person may have changed them, and Baag takes none for an earlier release.
      return `${already} The answer of the tester was not about that. Report what the product is now, and it is checked there:${report(now, release, known)}`
    })
  }
  // Whether nothing has to be said about this task any more. Something that is confirmed, or
  // has left the release and the product, stays so while the product moves on. But the work
  // must have been in the version that was reported, and not only the work of an earlier start.
  private async settled(
    { task, items }: Done,
    reported: string,
    work: string,
    now: string,
    release: number,
  ) {
    const had = async (version: string) =>
      /^[0-9a-f]{7,64}$/i.test(version) && (await this.product.holds(work, version))
    for (const item of items) {
      const about = await this.call('backlog', { item }).catch((e: Error) => {
        // Any other error says nothing about the item.
        if (e instanceof Refused && e.message.startsWith('Nothing to do for this item')) return
        throw e
      })
      if (!about) {
        if (!(await had(reported))) return false
        continue
      }
      const last = [about.tasks.latest ?? about.tasks].flat().find((t) => t.number === task)
      if (last?.state !== 'done') return false
      if (
        about.state === 'confirmed'
          ? !(await had(last.version))
          : last.release !== release || ![work, now].includes(last.version)
      )
        return false
    }
    return true
  }
  // The answer that a tester gave before the merge, if it is about exactly this report.
  private ready(e: Done): Answer | undefined {
    const file = this.beforeFile(e.task)
    const b = record<Check>(file)?.before
    if (b?.state !== 'merged' || !b.answer || b.commit !== e.commit || b.release !== e.release) return
    const found = b.answer.found.filter((f) => e.items.includes(f.item))
    return e.items.every((i) => found.some((f) => f.item === i)) ? { ...b.answer, found } : undefined
  }
  // Said once, after the last check. Work that goes on can still change the product.
  private async finished(state: State) {
    const dir = join(this.dir, 'checks')
    const open = readdirSync(dir).some((n) => /^\d+\.json$/.test(n) && !record<Check>(join(dir, n))?.over)
    if (open || this.runs().some((r) => r.state === 'working')) return
    const now = Date.now()
    if (state.asked && Math.abs(now - state.asked) < 60000) return
    state.asked = now
    const { confirmed, release, attention, questions } = await this.call('backlog', { limit: 1 })
    // A task that is done stays there if a later one took over its items, and an answered
    // question stays until its branch is closed.
    const tasks: { state: string }[] = attention.tasks
    const asked: { answer?: string }[] = questions.latest ?? questions
    if (!confirmed || tasks.some((t) => t.state !== 'done') || asked.some((q) => !q.answer)) return
    delete state.passed
    delete state.asked
    state.waiting.push(
      `Every item of release ${release} is confirmed, and no check is open. If none of your tasks is open either, tell the person so in one short message.`,
    )
  }
  // Which of these items, that left and may still be there, the backlog has in `remove`.
  // If the tester called one gone earlier, it does not say so any more.
  private async removals(run: Answer, release: number, version: string, still: Statement[]) {
    const kept: string[] = []
    const refused = (e: Error) => {
      if (!(e instanceof Refused)) throw e
    }
    const has = async (item: string) =>
      (await this.call('backlog', { item }).catch(refused))?.state === 'remove'
    for (const [n, { item }] of still.entries()) {
      if (await has(item)) {
        kept.push(item)
        continue
      }
      await this.call(
        'report',
        {
          intent: ['still', run.task, run.started, n].join('-').slice(-60),
          report: { op: 'observe', at: { release }, version, items: [{ item, result: 'unknown' }] },
        },
        this.s.keys.check,
        // Baag refuses it if nobody has said anything about the item.
      ).catch(refused)
      if (await has(item)) kept.push(item)
    }
    return kept
  }
  // Anything that neither a person nor time changes is tried only a few times.
  private failed(state: State, file: string, check: Check, e: Error) {
    if (check.over) return
    const tries = (check.tries ?? 0) + 1
    const over = tries >= (this.s.attempts ?? 3)
    const { before, event } = check
    if (over) {
      const author = before && this.find(runId('developer', event.task))
      state.waiting.push(
        (author ? this.outcome(author) + '\n\n' : '') +
          `Check of task ${event.task}: it could not begin in ${tries} attempts and is not made: ${e.message} When this is solved, run check ${event.task}.`,
      )
      if (before) before.state = 'open'
    }
    this.save(state)
    writeJson(file, { ...check, tries, ...(over ? { over } : {}) })
  }
  // Reports an answer to Baag. Whatever Baag does not take is for the team lead.
  private async observe(state: State, e: Done, answer: Answer) {
    const { num, task, version, release } = e
    // Baag refuses the whole report for a word that does not fit one of the items.
    const { left, later, found } = answer
    const fits = ({ item, result }: Statement) =>
      left?.includes(item) ? result === 'gone' : result !== 'gone' || !left || !!later?.includes(item)
    const known = found.filter((f) => f.result !== 'unknown')
    const said = known.filter(fits).map((f) =>
      answer.same && f.result !== 'differs'
        ? {
            ...f,
            note: [checkedBy[answer.same] + '.', f.note].filter(Boolean).join(' '),
          }
        : f,
    )
    const other = known.filter((f) => !fits(f))
    const still = other.filter((f) => left!.includes(f.item))
    const missing = other.filter((f) => !left!.includes(f.item))
    try {
      if (said.length)
        await this.call(
          'report',
          {
            // The same answer again after a break is the same report.
            intent: ['check', num, answer.started].join('-'),
            report: { op: 'observe', at: { release }, version, items: said },
          },
          this.s.keys.check,
        )
    } catch (e) {
      if (!(e instanceof Refused)) throw e
      return `Baag did not take the answer: ${e.message} The tester said: ${told(found)}. If it still matters, report the task done again for the current release.`
    }
    const kept = still.length ? await this.removals(answer, release, version, still) : []
    const lost = still.filter((f) => !kept.includes(f.item))
    const open = found.filter((f) => f.result === 'unknown')
    const news = [
      open.length &&
        `could not be decided for ${open.map((f) => `${f.item} (${f.note ?? ''})`).join(', ')}.`,
      still.length &&
        `these items left the release, and the tester does not say that they are gone: ${told(still)}. Treat their removal as not done.` +
          (kept.length ? ` The backlog keeps ${kept.join(', ')} in \`remove\`.` : '') +
          (lost.length
            ? ` The backlog does not name ${lost.map((f) => f.item).join(', ')}, because another connection has said that it is gone or nobody has reported it done. So only this message tells you.`
            : ''),
      missing.length &&
        `the tester calls items gone that belong to the release: ${told(missing)}. Baag does not take that word for them, so nothing is recorded about them. Look yourself and run check ${task} again.`,
    ].filter(Boolean)
    if (!news.length && said.every((f) => f.result !== 'differs'))
      Object.assign(state, { passed: true, asked: undefined })
    return news.length ? news.join(' ') : undefined
  }
  private busy() {
    const working = this.runs().filter((r) => r.state === 'working')
    return (
      working.length >= (this.s.parallel ?? 2) ||
      // Two versions of the product at once could answer for each other.
      this.neighbours().some((l) => l.runs().some((r) => r.role === 'tester' && r.state === 'working'))
    )
  }
  // Says whether the check went on.
  private async check(state: State, file: string, check: Check): Promise<boolean> {
    const { num, task, items, version, commit, release } = check.event
    const id = runId('tester', String(num))
    const over = async (text?: string) => {
      if (text) check.said = { at: Date.now(), text: `Check of task ${task}: ${text}` }
      if (check.said) state.waiting.push(check.said.text)
      this.save(state)
      check.over = true
      writeJson(file, check)
      await this.clean(id)
      return true
    }
    const run = this.find(id)
    if (run?.state === 'working') return false
    const doubt = !!run && this.doubt(run, task, items)
    const found =
      run?.state === 'done' ? statements(run.result!.text, items, run.halves!.join('')) : undefined
    // Its yes does not count then for any item, but what it finds wrong does at once.
    const fine = (f: Statement) => f.result === 'matches' || f.result === 'gone'
    if (doubt && asked(run.same) && !run.result!.changed && found?.some(fine)) {
      const wrong = found!.filter((f) => f.result === 'differs')
      if (wrong.length) {
        const text = await this.observe(state, check.event, { ...run!, found: wrong })
        if (text) state.waiting.push(`Check of task ${task}: ${text}`)
        this.save(state)
      }
      check.event.items = items.filter((i) => !wrong.some((f) => f.item === i))
      writeJson(file, check)
      await this.forget(id)
      return true
    }
    if (found && run!.result!.changed)
      // It may have judged something else than the version.
      return over(
        `nothing was decided, because after the check ${run!.result!.changed}. The tester said: ${told(found)}. To have it checked again, run check ${task}.`,
      )
    const answer = found ? { ...run!, found } : run || check.anew ? undefined : this.ready(check.event)
    if (answer) return over(await this.observe(state, check.event, answer))
    if (!run?.result?.limit && (run?.attempt ?? 0) >= (this.s.attempts ?? 3))
      return over(
        `no usable answer after ${run!.attempt} attempts. The last one: ${run!.result?.text.slice(-600) || run!.state}. See ${this.path(id)}`,
      )
    if (this.busy()) return false
    const { foreign, enough } = this.testers(task)
    // There is only one check now, so two accounts that both have written it are not enough.
    const alone = !foreign.length && !enough && this.risky(task, items)
    const tester = alone ? 'person' : this.examiner(task, items)
    if (tester === 'person')
      return over(
        `${byPerson} Then they say in Baag themselves whether its items are met. Another check says the same until a tester with another account is in the settings.`,
      )
    if (!tester) {
      this.idle.push(task)
      return false
    }
    // Baag knows the work by exactly this word. A branch can name something else tomorrow.
    if (!commit) return over(`there is no commit ${version} in ${this.s.folder}. Report the full commit.`)
    if (version.length < 7 || !commit.startsWith(version))
      return over(`${version} is not the name of a commit. Report the full commit.`)
    // They are empty in a copy, and a tester could fill them with another version.
    const { modules } = await this.product.unfit(commit)
    if (modules)
      return over(
        `the repository has ${modules}, which the link does not support, so nothing is checked. The person has to check it.`,
      )
    try {
      await this.start('tester', String(num), {
        title: 'Check task ' + task,
        items,
        version: commit,
        release,
        ...tester,
      })
    } catch (e) {
      // The release has moved on since, or an item is not there any more.
      if (e instanceof Refused || e instanceof Unfit) return over(e.message)
      if (!/just being started/.test((e as Error).message)) throw e
      return false
    }
    return true
  }
}
// How the last turn of the team lead ended. `busy` says nothing about it yet.
export type Turn = { broke: string } | 'busy' | 'fine'
export type Lead = (state: State) => Promise<Turn>
export const brokenOff = ({ why, since }: NonNullable<State['broken']>) =>
  `The team lead stands still since ${new Date(since).toISOString()}, because its turn broke off: ${why}. ` +
  (why === 'no_model' ? 'It has no model. Choose one in' : 'Look at') +
  ' its session in Pi Roam. The link wakes it again.'
export type Send = (text: string, id: string, state: State) => Promise<Partial<State> | void>
// `since` is when it stopped because Baag or something on this computer is in its way.
type Check = {
  // What the team lead was told at the end.
  said?: { at: number; text: string }
  event: Done
  over?: true
  tries?: number
  since?: number
  // Somebody asked for a new answer, so an earlier one does not do.
  anew?: true
  before?: Before
}
// The check of work that is not merged yet.
type Before = {
  // The attempt that made the work.
  run: number
  title: string
  notes?: string
  state: 'waiting' | 'accepted' | 'returned' | 'open' | 'merged' | 'dropped'
  // When it was decided.
  at?: number
  // How often the product has moved on meanwhile.
  moved: number
  // The branch and commit of the product, the work together with it, and the release that it is checked for.
  branch?: string
  base?: string
  commit?: string
  release?: number
  // The answer of the first tester, if there has to be a second one.
  first?: { answer: Answer; by: string; account: string; remarks: string[] }
  returned?: { text: string; conflict?: true }
  answer?: Answer
}
type Answer = Pick<Run, 'task' | 'started' | 'left' | 'later' | 'same'> & { found: Statement[] }
// Its account was used up, and the link goes on with it.
const waits = (run: ReturnType<Link['run']>) =>
  run.role !== 'tester' && !!run.result?.limit && !run.result.limit.stopped
const keyEnded = (e: Error) => e instanceof Offline && [401, 403].includes(e.status!)
const newer = (release: number, current: number) =>
  `release ${current} came after release ${release}, for which it was reported done. Nothing was checked. Look at the task again and report it done for release ${current}.`
function writeAll(dir: string, files: Record<string, string>) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text, { mode: 0o600 })
}
// Plain text, or the JSON of `claude -p --output-format json`.
// A command for the history: the program and the names of its options. Everything else can be
// a secret, in more forms than anybody can list.
export const outline = ([program = '', ...rest]: string[]) =>
  [
    programName(program),
    ...rest.flatMap(
      (w) => w.match(/^--[a-z][a-z-]*(?=$|=)/i)?.[0] ?? w.match(/^-[a-z](?=$|[^-])/i)?.[0] ?? [],
    ),
  ].join(' ')
// Which model the command names, also inside of a line for a shell.
// With -m, a number such as 512m or 2gb is the memory of a container.
export function modelOf(command: string[]) {
  const line = command.join(' ')
  const short = /\bcodex\b/.test(line) ? '|-m' : ''
  return line.match(
    new RegExp(
      `(?:^|\\s)(?:--model${short})[ =]["']?(?!\\d+[bkmg]{0,2}(?:["'\\s]|$))(\\w[\\w.:/[\\]-]{0,79})(?=["']?(?:\\s|$))`,
    ),
  )?.[1]
}
// The beginning or the end of a file that can be too long for one text.
function part(path: string, size: number, end = false) {
  const file = openSync(path, 'r')
  try {
    const bytes = Buffer.alloc(size)
    const from = end ? Math.max(0, fstatSync(file).size - size) : 0
    return bytes.toString('utf8', 0, readSync(file, bytes, 0, size, from))
  } finally {
    closeSync(file)
  }
}
type Linked = { type: string; to?: string; from?: string; label?: string }
type Near = { id: string; how: string }
// What an item is linked with in both directions, and how. Its examples come with it.
const neighbours = (id: string, links: Linked[], incoming: Linked[]): Near[] => {
  const how = (from: string, { type, label }: Linked, to: string) =>
    `${from} ${type} ${to}${label ? ` (${label})` : ''}`
  return [
    ...links.map((l) => ({ id: l.to!, how: how(id, l, l.to!) })),
    ...incoming.filter((l) => l.type !== 'tests').map((l) => ({ id: l.from!, how: how(l.from!, l, id) })),
  ]
}
export function answerOf(out: string): {
  text: string
  failed: boolean
  denied?: string
  model?: string
} {
  try {
    const last = JSON.parse(out)
    if (typeof last?.result === 'string') {
      const all: { tool_name: string; tool_input?: Record<string, unknown> }[] = Array.isArray(
        last.permission_denials,
      )
        ? last.permission_denials
        : []
      const named = all.map(({ tool_name, tool_input: { file_path, command } = {} }) =>
        `${tool_name} ${file_path ?? command ?? ''}`.trim().slice(0, 200),
      )
      const denied = [...new Set(named)].slice(0, 5).join(', ')
      const model = Object.keys(last.modelUsage ?? {}).join(', ')
      return {
        text: last.result,
        failed: !!last.is_error,
        ...(denied && { denied }),
        ...(model && { model }),
      }
    }
    if (last?.is_error) return { text: JSON.stringify(last).slice(0, 1500), failed: true }
  } catch {
    // It is text.
  }
  return { text: out.trim(), failed: false }
}
const told = (all: Statement[]) =>
  all.map((f) => f.item + ' ' + f.result + (f.note ? ' (' + f.note + ')' : '')).join(', ')
type Statement = { item: string; result: 'matches' | 'differs' | 'gone' | 'unknown'; note?: string }
// The blocks of a text and where each one ends. A note can have three backticks itself,
// so only a line of its own ends a block.
function blocks(text: string) {
  const all: { label: string; body: string; end: number }[] = []
  let open: { ticks: string; label: string; from: number } | undefined
  let at = 0
  for (const line of text.split('\n')) {
    const next = at + line.length + 1
    const [, ticks, label] = line.match(/^\s*(`{3,})([^`]*)$/) ?? []
    if (!open && ticks) open = { ticks, label: label.trim().toLowerCase(), from: next }
    else if (open && ticks?.startsWith(open.ticks) && !label.trim()) {
      all.push({ label: open.label, body: text.slice(open.from, at), end: next })
      open = undefined
    }
    at = next
  }
  if (open) all.push({ label: open.label, body: text.slice(open.from), end: text.length })
  return all
}
// The answer of a tester is the last JSON block, with the word that only its own answer
// can have. If that one cannot be read there is no answer: an earlier one can be a draft
// that says the opposite.
function answered(text: string, check: string): Record<string, unknown> | undefined {
  const last = blocks(text).findLast(
    ({ label, body }) => /^json/.test(label) || body.includes(check) || body.includes('"items"'),
  )
  // Something after it speaks as the answer too.
  if (last && text.slice(last.end).includes(check)) return
  try {
    const answer = JSON.parse(last?.body ?? text)
    if (answer?.check === check) return answer
  } catch {
    // Nobody can read it.
  }
}
// Nor is there an answer if it says two things about an item.
export function statements(text: string, items: string[], check: string): Statement[] | undefined {
  try {
    const found = answered(text, check)!.items as Statement[]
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
type Harm = { what: string; steps: string }
// Before the merge a tester also names harm, or says with an empty list that it found
// none. Harm that nobody can repeat holds nothing up.
export function verdict(text: string, items: string[], check: string) {
  const found = statements(text, items, check)
  const { harm, remarks = [], risky } = answered(text, check) ?? {}
  if (!found || !Array.isArray(harm) || !Array.isArray(remarks)) return
  const word = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 1200) : '')
  const all = harm.map((h) => ({ what: word(h?.what), steps: word(h?.steps) }))
  if (all.some((h) => !h.what)) return
  return {
    found,
    harm: all.filter((h) => h.steps) as Harm[],
    remarks: [...all.filter((h) => !h.steps).map((h) => h.what), ...remarks.map(word)].filter(Boolean),
    // Only a clear word says that nothing risky is in it.
    ...(risky === false ? { safe: true } : {}),
  }
}
