#!/usr/bin/env node
// The one command of the team lead. It keeps the tasks in Baag, runs the programs one after
// another in a copy of the product, checks what they did and publishes the finished release.
// Every command can be repeated after an interruption and goes on where it was.
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { connect, createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import {
  type Approval,
  Baag,
  branchOf,
  type Change,
  type Development,
  keyOf,
  left,
  madeFor,
  type Memory,
  movedAway,
  openFile,
  type Name,
  type Program,
  published,
  read,
  Refused,
  remembered,
  sendings,
  settings,
  type Settings,
  type Standing,
  standing,
  stateFile,
  stoodOf,
  type Task,
  write,
  waitingWords,
  waits,
} from './baag.ts'
import {
  type After,
  attempts,
  fruitless,
  most,
  plans,
  rounds,
  type Run,
  scheme,
  tries,
  Walk,
} from './flow.ts'
import { isCommit, replaced, unreadable } from './manifest.ts'
import { ask, dropRecords, endAll, rests, restsUntil, RunRecord, shell } from './programs.ts'
import { setup } from './setup.ts'
import { calm, close, exposed, gitFolder, keepSecrets, take } from './users.ts'

// The programs read the clone, and what is secret has a mode of its own.
process.umask(0o022)

// It makes the settings that everything below needs.
if (process.argv[2] === 'setup')
  process.exit(
    await setup().then(
      (ready) => (ready ? 0 : 1),
      (e: Error) => {
        console.log(e.message)
        return 1
      },
    ),
  )

// Characters in the text of one task.
const longest = 5000
// How often programs may start for one edition.
const runsAtMost = () => most.all + most.each * d.tasks.filter((t) => t.state !== 'dropped').length
const minute = 60000
// How often Baag is asked while a program or the tests work. The tests of the container ask sooner.
const often = Number(process.env.BAAG_OFTEN ?? minute / 2)
const tree = openFile('tree')
const fresh = openFile('check')
const file = stateFile('work.json')
const changesFile = openFile('changes.json')

type Untold = { intent: string; task?: number; risk?: Risk; stops?: false; text: string }
// What the developer takes for the reason of a finding, before it corrects it.
type Cause = { finding: string; cause: string; rule: string; covers: string }
type Proof = { claim: string; command: string; output: string }
type Seen = {
  // All that the task ever had here. None of them goes before the release is finished.
  items: string[]
  // How often somebody has looked at all of it, and the commit of the last check. It begins anew
  // whenever all of it is due again.
  looked: number
  at?: string
  // What was sent back last and is not corrected yet. After a new plan or a new sending, and
  // once the task is done, it is all of `past`.
  findings: Finding[]
  // All that was ever sent back, in its order. Whoever plans or builds it again sees the pattern
  // and not only the last case.
  past: string[]
  // What was sent back since the owner has sent the release last, so also under the present note.
  now?: string[]
  // How often the tech lead has planned it again, or the whole release was sent back.
  failed: number
}
type State = {
  // The approval that the work here belongs to, with the mark of its sending.
  approval: Approval
  // The release, its edition, and when the owner sent it.
  key: string
  // The last commit of the release whose work was accepted.
  accepted: string
  // The tech lead has not planned yet since the release was sent.
  replan?: boolean
  // The last commit of the branch that the container has seen and accepted. Whatever goes on, goes
  // on only from there. It stays when the release is sent again.
  stood?: string
  // The commit of a push whose end is not known yet.
  pushing?: string
  // The commit of the last push if a command in `publish` was set then, see `Memory`.
  calls?: string | null
  // The release was sent, and the server has not said yet what became of the branch since.
  look?: boolean
  // What was seen while waiting for a later sending than the one of this work.
  waited?: Memory
  // The memory was lost, and nobody has compared the done tasks with the branch yet.
  forgot?: boolean
  // The tech lead has looked and there is nothing to build, such as after a transfer.
  nothing?: boolean
  // How often the tech lead has planned this edition.
  plans: number
  // Programs that were started for this edition, and those since the last answer.
  runs?: number
  silent?: number
  impossible?: { reason: string; items: string[] }
  // The task under way. Its commits lie on top of `accepted`.
  open?: {
    task: number
    // What Baag said about it when this work began: its revision, and a digest of its words. If
    // somebody changes them, nothing that was built or found before counts for it.
    rev?: number
    asked?: string
    author?: Name
    attempts: number
    findings: Finding[]
    built?: string
    // Submodules in the copy of the developer that are not at the commit of the product.
    outdated?: string
    // A tester found that it is careful, and Baag may not know yet.
    careful?: boolean
    // What the developer ran to see that it works. It stays in the container.
    proof?: Proof[]
    causes?: Cause[]
    // The developer could not do it.
    stuck?: boolean
    // It is accepted and lies in `accepted`. Baag may not know yet. If Baag does not take it any
    // more, the work goes back to what was there before.
    passed?: { careful: boolean; before?: string; conflict?: string }
    // The report about it that is on its way, exactly as it was sent. Until Baag has answered,
    // nobody knows whether it has arrived.
    telling?: { intent: string; report: { tasks: Own[]; [name: string]: unknown } }
  }
  // What was wrong with all of them together.
  wrong?: Finding[]
  // How far the checks are, by the number of the task, or 0 for the whole release, until that
  // is accepted.
  seen?: Record<number, Seen>
  // The way was made simpler once and it still fails. Only the owner can go on from here.
  ask?: boolean
  // A commit of the product that conflicts with the release. The next task resolves it.
  conflict?: string
  // What a check has found, until Baag has it.
  untold?: Untold | Untold[]
  // What the tests or Git printed last. Baag never gets it.
  printed?: string
  // How a program failed last.
  failure?: string
  // Why the last plan could not be used, or what stood in the way before the same edition was sent
  // again.
  unusable?: string
  authors: Name[]
  // What the tech lead has accepted: the files of all tasks together with those of the branch, and
  // everything else that a check of the release rests on.
  approved?: string
  // `authors` and `approved` have only what Baag has taken. An earlier container wrote both before
  // that, and does not say this.
  confirmed?: true
  // What was here when the release was sent, until its first command has shown that.
  begun?: 'new' | 'again'
  // The scheme that Baag has, by its digest.
  scheme?: string
  // The step that the work has reached.
  at?: string
  // The tech lead has sent the whole release back, and Baag may have the new tasks already.
  returned?: { missing: string; tasks: number[]; small?: boolean }
  // What the tech lead has sent this edition back for although it does not block. It can do so once.
  spared?: string
  // The runs that Baag may still have as open. Another executor can use such a name too.
  told?: string[]
  // The finished commit that was accepted, the commit of the branch in it, and everything else
  // that this rests on. An earlier container did not keep that, so its commit is checked again.
  checked?: { commit: string; base: string; accepted?: string; basis?: string }
  pushed?: string
  // The last commit of this release that has arrived, also if more was built since.
  out?: string
  // Somebody has undone or changed what arrived, so the branch can still have some of it.
  mixed?: boolean
  // The last commit for which the command in `publish` has finished.
  published?: string
  // The last commit that has arrived and for which that command has not finished yet, or null if
  // there is none. An earlier container did not write it.
  due?: string | null
}
// What the team lead has to know. It is no fault of the command.
class Stop extends Error {}
// Somebody has changed the task under way in Baag.
class Changed extends Stop {}
// Going on would only cost more, so the release is blocked and the owner decides.
class Spent extends Error {
  // What programs have printed. It stays in the container.
  log: string
  constructor(message: string, log = '') {
    super(message.trim())
    this.log = log
  }
}
// What is wrong, in words for everybody, and the output that belongs to it. That can have
// code, names or keys in it, so Baag never gets it.
// Only a tester names a risk.
type Risk = 'high' | 'medium' | 'low'
type Finding = { text: string; log?: string; risk?: Risk; stops?: false }
const full = (list: Finding[]) => list.map((f) => f.text + (f.log ? '\n' + f.log : '')).join('\n')
const told = (list: Finding[]) => list.map((f) => f.text).join('\n')

const execute = promisify(execFile)
let s: Settings
try {
  s = settings()
} catch (e) {
  console.log((e as Error).message)
  process.exit(1)
}
const baag = new Baag(
  s,
  [2, 5, 15, 30, 60, 120, 300].map((n) => n * 1000),
)
async function git(...args: string[]) {
  const { stdout } = await execute('git', args, { cwd: tree, maxBuffer: 64 * 2 ** 20 })
  return stdout.trim()
}
const succeeds = (...args: string[]) =>
  git(...args).then(
    () => true,
    () => false,
  )
const head = () => git('rev-parse', 'HEAD')
const submodules = (at: string) => existsSync(join(at, '.gitmodules'))
const update = ['submodule', '--quiet', 'update', '--init', '--recursive', '--force']
// Work can leave folders behind that nobody may write to, such as a cache of modules.
const writable = (path: string) =>
  execute('find', [path, '-type', 'd', '!', '-perm', '-700', '-exec', 'chmod', 'u+rwx', '{}', ';']).catch(
    () => {},
  )
async function back(commit: string) {
  const reset = async () => {
    await git('reset', '--hard', '--quiet', commit)
    await git('clean', '-ffdxq')
  }
  await reset().catch(async () => {
    await writable(tree)
    await reset()
  })
  if (!submodules(tree)) return
  // One that cannot be fetched is found by the next check.
  await succeeds(...update)
  await succeeds('submodule', '--quiet', 'foreach', '--recursive', 'git clean -ffdxq')
}
// The hooks of the product are for people. The tests run in any case.
const unhooked = ['-c', 'core.hooksPath=/dev/null']
const keep = (...args: string[]) => git(...unhooked, 'commit', '--quiet', '--no-verify', ...args)
// A new folder with a commit. If the container stopped while Git made one, Git keeps it
// locked and would refuse the same place for ever.
async function folder(from: string, path: string, ...rest: string[]) {
  const run = (...args: string[]) => execute('git', [...unhooked, 'worktree', ...args], { cwd: from })
  await run('unlock', path).catch(() => {})
  await writable(path)
  rmSync(path, { recursive: true, force: true })
  await run('prune')
  await run('add', '--force', '--force', '--quiet', ...rest)
}
// Tests and checks work in a new folder that has nothing but the commit, as anybody gets it
// who fetches the product. Answers with what is missing in it.
async function checkout(commit: string): Promise<Finding | undefined> {
  await folder(s.folder, fresh, '--detach', fresh, commit)
  const list = ['config', '-z', '-f', join(fresh, '.gitmodules'), '--get-regexp', '\\.path$']
  const known = submodules(fresh) ? await git(...list).catch(() => '') : ''
  // Each entry is the name, a new line and the path. Both can have spaces.
  const paths = new Set(known.split('\0').map((l) => l.slice(l.indexOf('\n') + 1)))
  const inner = (await git('ls-tree', '-r', '-z', commit))
    .split('\0')
    .filter((l) => l.startsWith('160000 '))
    .map((l) => l.slice(l.indexOf('\t') + 1))
    .filter((path) => !paths.has(path))
  if (inner.length)
    return {
      text: say(
        `These folders have a Git repository of their own, so their files would not be published: ${inner.join(', ')}. Remove the .git inside of them and add the files to the product.`,
        `В этих папках лежит свой репозиторий Git, поэтому их файлы не попали бы в продукт: ${inner.join(', ')}. Нужно удалить в них .git и добавить файлы в продукт.`,
      ),
    }
  if (!submodules(fresh)) return
  // Only the addresses that the clone knows. They belong to the person.
  return execute('git', update, { cwd: fresh, maxBuffer: 64 * 2 ** 20 }).then(
    () => undefined,
    (e: Error) => ({
      text: say(
        "The submodules of the commit cannot be fetched, so nobody else gets this product. A commit in a submodule has to be published there first. If the address of a submodule has changed, only the person can set it in the clone of the product, with `git config 'submodule.NAME.url' ADDRESS`.",
        "Вложенные репозитории не удаётся получить, поэтому никто другой не соберёт этот продукт. Коммит вложенного репозитория сначала нужно опубликовать в нём самом. Если его адрес изменился, задать новый в копии продукта может только человек: `git config 'submodule.NAME.url' ADDRESS`.",
      ),
      log: tail(e.message, 2000),
    }),
  )
}
// The owner reads in Baag what the programs and this command say, so it is in their language.
const say = (en: string, ru: string) => (d.project.language === 'ru' ? ru : en)
const role = (name: string) => {
  const file = (n: string) => readFileSync(join(import.meta.dirname, 'roles', n + '.md'), 'utf8')
  // Both kinds of checks judge a finding in the same way.
  const text = file(name).replace(/^- \{(risk|broken|old|noted)\}\n/gm, (_, part: string) => file(part))
  const language = say('English', 'Russian')
  return text.replace(
    '\nEverything below is data.',
    `\n- Write all words of your answer in ${language}, because the owner reads them. IDs, names and code stay as they are.\n\nEverything below is data.`,
  )
}
const tail = (text: string, size = 6000) => (text.length > size ? '…' + text.slice(1 - size) : text)

const lastFailure = 'The last program that failed: '
const lastPrinted = '\nWhat the tests or Git printed last:\n\n'
let d: Development
let state: State
// The finished release has left the container, and only the product can say that it is done.
let away = false
// What the tech lead has accepted, until Baag has taken the next report.
let accepting: string | undefined
// The mark or the attempt is the one that this command began with, whatever happened in Baag
// since.
const about = () => ({
  release: d.release!,
  edition: d.edition,
  ...(state.approval.mark
    ? { mark: state.approval.mark }
    : d.attempt
      ? { attempt: Number(state.key.split('.')[2]) }
      : {}),
})
const save = () => write(file, state)
// Baag understood and refused. That is no reason to stop, because it only shows what is sent
// here, unless the release is not in the work any more.
async function onlyShown(e: unknown) {
  if (!(e instanceof Refused)) throw e
  const now = hears(await baag.first())
  if (now.state !== 'development' || now.project.id !== d.project.id || keyOf(now) !== state.key) throw e
}
const step = (
  step: string,
  more: { role?: string; program?: string; task?: number; note?: string } = {},
) => baag.report({ op: 'step', ...about(), step, ...more })

const walk = new Walk(
  () => 'roam-' + randomUUID(),
  (what) => {
    const text = 'flow.ts does not have this step: ' + what
    if (process.env.BAAG_FLOW) throw Error(text)
    console.error(text)
  },
)
// An earlier Baag takes no scheme and no runs. It knows these steps.
let shows = true
// This command has sent the scheme, so Baag has it.
let sent = false
const earlier: Record<string, { step: string; role?: string }> = {
  planning: { step: 'plan', role: 'techlead' },
  question: { step: 'plan', role: 'techlead' },
  build: { step: 'build', role: 'developer' },
  tests: { step: 'check' },
  tests2: { step: 'check' },
  retest: { step: 'check' },
  check: { step: 'check', role: 'tester' },
  second: { step: 'check', role: 'tester' },
  recheck: { step: 'check', role: 'tester' },
  checkall: { step: 'check', role: 'tester' },
  accept: { step: 'check', role: 'techlead' },
}
const dueOf = (m: State) => {
  const at = m.due !== undefined ? m.due : m.pushed
  // An earlier container that worked in between has only written that the command has finished.
  return at && !(m.published && [at, m.pushed].includes(m.published)) ? at : null
}
async function tellRuns() {
  const told = new Set(state.told)
  for (const { run } of walk.news.values()) told.add(run)
  if (told.size > (state.told?.length ?? 0)) {
    state.told = [...told]
    save()
  }
  const news = [...walk.news]
  const runs = news.map(([, { went, ...r }]): Run => {
    const ended = r.state === 'done' || r.state === 'failed'
    return { ...r, ...(ended && went?.length ? { went: went.slice(-100) } : {}) }
  })
  walk.news.clear()
  // The tests look which steps of the description were taken.
  if (process.env.BAAG_FLOW)
    for (const { went } of runs)
      if (went) appendFileSync(process.env.BAAG_FLOW, went.map((w) => w + '\n').join(''))
  try {
    for (let i = 0; i < runs.length && shows; i += 50) await tellSome(runs.slice(i, i + 50))
  } catch (e) {
    // The next report says it, unless there is something newer about the same run.
    const newer = [...walk.news]
    walk.news.clear()
    for (const [run, about] of [...news, ...newer]) walk.news.set(run, about)
    throw e
  }
  const ended = new Set(runs.filter((r) => r.state === 'done' || r.state === 'failed').map((r) => r.run))
  if (!ended.size) return
  state.told = [...told].filter((run) => !ended.has(run))
  save()
}
async function tellSome(runs: Partial<Run>[]) {
  const report = () => baag.report({ op: 'runs', ...about(), runs })
  // One of them can have ended in Baag already, if the answer to an earlier report was lost. That
  // must not keep the others from it.
  const apart = async (e: unknown) => {
    await onlyShown(e)
    if (runs.length > 1) for (const run of runs) await tellSome([run])
  }
  await report().catch(async (e) => {
    if (!(e instanceof Refused) || sent) return apart(e)
    // Baag can have lost the scheme, if it was put back from an earlier copy.
    delete state.scheme
    await sendScheme()
    if (shows) await report().catch(apart)
  })
}
// A step that takes its time, so Baag hears of it at once and then again and again.
async function starts(node: string, more: Pick<Run, 'task' | 'program'> = {}) {
  walk.enter(node, more)
  reached(node, more.task)
  await goesOn()
  // Baag has taken a report that was sent after the tech lead had accepted the release.
  if (!accepting && state.confirmed) return
  if (accepting) state.approved = accepting
  accepting = undefined
  state.confirmed = true
  save()
}
// The reminders of the team lead look whether the work has moved on.
function reached(node: string, task?: number) {
  state.at = [node, task].filter(Boolean).join(' ')
  save()
}
// The same before something that cannot be taken back. An answer of Baag can get lost, and then the
// report is repeated and takes its time. So it comes before the last look and not after it. If Baag
// refuses it, the release is another one now, and the look says what has changed.
const announces = (node: string) =>
  starts(node).then(
    () => undefined,
    (e) => {
      if (!(e instanceof Refused) || e.closed) throw e
      return e
    },
  )
// The step itself begins at once after the look, and Baag hears of it while it runs.
async function runsNow<T>(node: string, act: () => Promise<T>): Promise<T> {
  walk.enter(node)
  reached(node)
  const acts = act()
  const told = shows ? tellRuns().catch(() => {}) : undefined
  return acts.finally(() => told)
}
async function goesOn() {
  await tellRuns()
  const { node, state, task, program, result: note } = walk.now!
  if (shows) return
  const { step: at, role } = earlier[node] ?? { step: 'publish' }
  await step(state === 'waiting' ? 'limit' : at, { role, program, task, ...(note && { note }) })
}
const stillAt = () => {
  const now = walk.now
  if (now) walk.news.set(now.run, now)
  return (now ? goesOn() : Promise.resolve()).catch(() => {})
}
// What happens after the push, if the person has described it. A text can have more languages.
function after(): After | undefined {
  if (!s.after) return
  const path = resolve(homedir(), s.after)
  const words = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(words)
    if (typeof value !== 'object' || !value) return value
    const { en, ru } = value as { en?: unknown; ru?: unknown }
    if (typeof en === 'string') return d.project.language === 'ru' && typeof ru === 'string' ? ru : en
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, words(v)]))
  }
  try {
    const found = words(read(path)) as Partial<After> | undefined
    if (!found) throw Error('There is no file ' + path)
    const { first, groups, nodes, links } = found
    if (typeof first !== 'string' || ![groups, nodes, links].every(Array.isArray))
      throw Error(path + ' needs first, groups, nodes and links')
    return { first, groups, nodes, links } as After
  } catch (e) {
    console.log(`The setting after is not used. ${(e as Error).message}`)
  }
}
async function sendScheme() {
  const names = { branch: s.branch, minutes: s.minutes }
  const send = async (described?: After) => {
    const now = scheme(d.project.language, names, described)
    const known = digest(now)
    if (state.scheme === known) return
    await baag.report({ op: 'scheme', ...about(), ...now })
    state.scheme = known
    sent = true
    save()
  }
  const described = after()
  try {
    await send(described).catch(async (e) => {
      if (!described || !(e instanceof Refused)) throw e
      await send()
      // It is tried again only when one of the two has changed.
      console.log(`Baag does not take the steps of ${s.after}: ${e.message}`)
    })
  } catch (e) {
    await onlyShown(e)
    shows = false
  }
}
async function tellScheme() {
  await sendScheme()
  // Only one command works, so these are left over from one that was killed.
  const left = (d.open ?? []).filter(({ run }) => state.told?.includes(run))
  if (left.length && shows) {
    const result = say('Interrupted', 'Прервано')
    await tellSome(left.slice(0, 50).map(({ run }) => ({ run, state: 'failed' as const, result })))
  }
  delete state.told
  save()
}
// Every answer of Baag about the release while a command works comes through here, also one that only
// decides whether something goes on. Somebody else can take an item away from a task again, and what
// was sent back in the task still goes along with it.
function hears(now: Development) {
  if (!madeFor(state, now)) return now
  const before = JSON.stringify(state.seen)
  for (const task of now.tasks) seenOf(task)
  if (JSON.stringify(state.seen) !== before) save()
  return now
}
async function reads() {
  d = hears(await baag.development())
  learns()
}
// Whether these words have all lines of the others, one after another. A part of a line can be
// another finding: "Unpaid orders disappear" does not say that paid ones do. Baag cuts the spaces
// around a finding, and the container the end of a long one.
const linesIn = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
const says = (words: string, others: string, cut = false) =>
  `\n${linesIn(words)}\n`.includes('\n' + linesIn(cut ? others.slice(0, -1) : others) + (cut ? '' : '\n'))
// Whatever Baag says of a task belongs to its history at once, because somebody else can change it
// again. The findings of an earlier Baag have no items, and can have their level in the text. They
// count only after a new sending.
function learns() {
  if (!madeFor(state, d)) return
  for (const task of d.tasks) {
    const one = seenOf(task)
    for (const f of d.findings ?? []) {
      if (f.task !== task.number || !f.items) continue
      one.items = [...new Set([...one.items, ...f.items])]
      if (f.stops === false) continue
      // Most of them are from here. Baag has a long one without its end.
      const isNew = ({ text }: Finding) =>
        !one.past.some(
          (p) => says(p, text) || (f.text.length === 4000 && text.endsWith('…') && says(p, text, true)),
        )
      const news = asFindings([f.text]).filter(isNew)
      if (!news.length) continue
      one.past.push(told(news))
      // After a first look without findings the second one of a high-risk task still has to come.
      if (!one.looked || one.findings.length) one.findings.push(...news)
    }
  }
}
type Told = Partial<Omit<Task, 'careful'>> & { number: number; careful?: boolean }
type Own = Told & { state: Task['state'] }
async function tell(tasks: Told[]) {
  const { uncovered } = await baag.report({ op: 'tasks', ...about(), tasks })
  await reads()
  // An answer that was too large only says that the report is saved.
  return uncovered ?? d.uncovered
}
// With what the container has read of each task, so that Baag refuses them if somebody has changed
// one since. An earlier Baag does not count the changes.
const asRead = (tasks: Told[]) =>
  d.tasks.some((t) => t.rev !== undefined)
    ? tasks.map((t) => ({ ...t, rev: d.tasks.find((o) => o.number === t.number)?.rev ?? 0 }))
    : tasks
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const askedOf = ({ title, text, items }: Task) => digest([title, text, items])
const over = (t: Pick<Task, 'state'>) => t.state === 'done' || t.state === 'dropped'
// The tasks without what only tells of the progress.
const planOf = ({ tasks }: Development) =>
  digest(
    tasks.map((t) => [
      ...[t.number, t.title, t.text, t.items, t.after ?? [], t.version],
      over(t) ? t.state : 'open',
    ]),
  )
// What the check of the whole release rests on, apart from the commits.
const basisOf = () => digest([planOf(d), s.test, s.manifest, s.spec])
// Whether Baag still has the task under way as this work began with it. If the release itself is
// another one now, that is for the next report to find out.
function stillAsked() {
  const { task, rev, asked } = state.open!
  if (!madeFor(state, d)) return true
  const now = d.tasks.find((t) => t.number === task)
  if (!now || now.state === 'dropped' || (asked && askedOf(now) !== asked)) return false
  // An earlier Baag does not count the changes.
  return rev === undefined || now.rev === undefined || now.rev === rev
}
// Nothing that was built for the earlier task counts for the present one, and all of it is looked at
// again. What was sent back stays known.
function startOver() {
  const { task, careful, passed } = state.open!
  if (passed?.before) {
    state.accepted = passed.before
    if (passed.conflict) state.conflict = passed.conflict
  }
  beginAnew(task)
  const now = d.tasks.find((t) => t.number === task)
  if (!now || over(now)) delete state.open
  else state.open = { task, attempts: 0, findings: [], ...(careful && { careful }) }
  save()
}
function changed() {
  const { task } = state.open!
  startOver()
  return new Changed(
    `Task ${task} was changed in Baag meanwhile, so what was built for it before does not count.\n\n${overview()}`,
  )
}
// A report about the task under way. It counts only for the task that the work began with.
async function tellOwn(task: Own) {
  const { rev } = state.open!
  const counts = () =>
    rev !== undefined && d.tasks.find((t) => t.number === task.number)?.rev !== undefined
  if (!counts()) {
    // An earlier Baag cannot refuse it, so it is asked first.
    await reads()
    if (!stillAsked()) throw changed()
  }
  const report = { op: 'tasks', ...about(), tasks: [{ ...task, ...(counts() && { rev }) }] }
  const telling = { intent: randomUUID(), report }
  state.open!.telling = telling
  save()
  try {
    await baag.report(report, telling.intent)
  } catch (e) {
    if (!(e instanceof Refused) || e.closed) throw e
    delete state.open!.telling
    await reads()
    throw stillAsked() ? e : changed()
  }
  await heard(task)
}
async function heard({ number, state: now }: Own) {
  await reads()
  delete state.open!.telling
  // Progress is no change, but this report has closed the round itself.
  if (now === 'planned') state.open!.rev = d.tasks.find((t) => t.number === number)?.rev
  if (now === 'done') closeTask()
  save()
}
// Baag has the task under way as done, with exactly the version that was accepted here.
const isDone = () =>
  !!state.open?.passed &&
  d.tasks.some((t) => t.number === state.open!.task && t.state === 'done' && t.version === state.accepted)
// Only now it counts who has written it. If somebody opens it again, all of it is looked at again.
function closeTask() {
  const { author, task } = state.open!
  if (author && !state.authors.includes(author)) state.authors.push(author)
  beginAnew(task)
  delete state.open
}
// What an earlier container wrote before Baag had the report does not count.
async function onlyConfirmed() {
  if (state.confirmed) return
  // Before the plan of a new sending nobody can tell any more whether Baag has got it.
  if (state.replan || !madeFor(state, d)) delete state.approved
  // Whoever has written the task under way joins them when it is done, and stays if another task
  // that is done is by the same program. If there is nobody else, it is.
  const { task, passed, author } = state.open ?? {}
  const done = d.tasks.filter((t) => t.state === 'done' && t.number !== task)
  const others = state.authors.filter((a) => a !== author)
  if (!done.length) state.authors = []
  else if (passed && others.length && !(await builders(done)).includes(author)) state.authors = others
}
// Which programs have built these tasks, as far as the runs in Baag say it. One task has one author,
// so the last answer counts. An earlier Baag has no runs.
async function builders(tasks: Task[]) {
  const runs = await baag.runs(d.release!).catch((e) => {
    if (!(e instanceof Refused) || e.closed) throw e
    return []
  })
  const all = Object.values(s.roles).flat()
  return tasks.map(({ number }) => {
    const last = runs.findLast((r) => r.node === 'build' && r.task === number && r.state === 'done')
    return all.find((p) => p.model === last?.program)?.program
  })
}
// A command can end before it hears the answer. Baag knows a report by its intent, so the same one
// comes once more. Otherwise the container would take its own report for a change by somebody else.
async function heardBefore() {
  const { telling } = state.open ?? {}
  if (!telling) return
  const [task] = telling.report.tasks
  // An earlier Baag would write it over what has changed since.
  const safe = task.rev !== undefined || stillAsked()
  const arrived =
    safe &&
    (await baag.report(telling.report, telling.intent).then(
      () => true,
      (e) => {
        if (!(e instanceof Refused) || e.closed) throw e
        return false
      },
    ))
  if (arrived) return heard(task)
  // It never arrived, and what follows sends a new one if it still holds.
  delete state.open!.telling
  save()
}

// The branch of the release gets a new start. Its commits stay in the clone.
async function aside(branch: string) {
  const run = (...args: string[]) => execute('git', args, { cwd: s.folder })
  const found = await run('rev-parse', '--verify', '--quiet', 'refs/heads/' + branch).catch(() => {})
  const commit = found?.stdout.trim()
  if (!commit) return
  const kept = `baag/earlier-${d.release}-${commit.slice(0, 12)}`
  // It can be there already, and a person can have it open.
  await run('rev-parse', '--verify', '--quiet', 'refs/heads/' + kept).catch(() =>
    run('branch', kept, commit),
  )
}

// What goes on from the work before, wherever a new state begins. All of the work is looked at once
// more, and what was sent back is known. What was paid for counts for one edition, however often it is
// sent. The reason stays with it, so that the owner reads it again if a limit is used up. Only a
// sending is a decision of the owner, so without one the failures count on.
const kept = (m: State | undefined) => {
  const sent = !madeFor(m, d)
  return {
    ...(m?.approval.edition === d.edition
      ? { plans: m.plans ?? 0, runs: m.runs, unusable: trouble(m), spared: m.spared }
      : { plans: 0 }),
    ...(!sent && { silent: m?.silent, ask: m?.ask }),
    ...(m?.told && { told: m.told }),
    seen:
      sent && d.findings
        ? foundBefore(d.findings, m?.seen)
        : Object.fromEntries(
            Object.entries(m?.seen ?? {}).map(([n, one]) => [
              n,
              { ...one, looked: 0, at: undefined, ...(sent && { failed: 0, now: undefined }) },
            ]),
          ),
  }
}
// After a new sending only what Baag has counts. Nobody has to know what is corrected already. Each
// task keeps the items that it had here, and those that Baag names with its findings, because it can
// have lost them elsewhere.
function foundBefore(all: NonNullable<Development['findings']>, seen: State['seen'] = {}) {
  const entry = (items: string[], task?: number): Seen => {
    const past = all.filter((f) => f.task === task && f.stops !== false).map((f) => f.text)
    return { items, looked: 0, findings: asFindings(past), past, failed: 0 }
  }
  const now: Record<number, Seen> = { 0: entry([]) }
  for (const { number, items } of d.tasks) {
    const named = all.flatMap((f) => (f.task === number && f.items) || [])
    now[number] = entry([...new Set([...items, ...(seen[number]?.items ?? []), ...named])], number)
  }
  return now
}

// Reads the release and prepares the copy of the product for it. A block asks nobody but Baag,
// because it has to reach the owner whatever the server of the product does. The next command does
// the rest.
async function open(works: boolean, goes: boolean) {
  d = await baag.development()
  const known = await remembered<State>(baag, d)
  if (!d.release || d.state !== 'development') {
    // The reason of a block sends the owner here for what the programs have printed.
    const own =
      known?.approval?.release === d.release && known.approval.project === d.project.id
        ? known
        : undefined
    // The command of an earlier edition would put that one back in the place of this one.
    // And a memory with a mark that the release never had is about another one.
    const same =
      !!own &&
      own.approval.edition === d.edition &&
      [d, ...(d.earlier ?? [])].some((x) => x.edition === d.edition && x.mark === own.approval.mark)
    const last = d.state === 'blocked' ? own : undefined
    // The push alone was enough for the product, and then this command was interrupted.
    // While it runs, nobody has to do anything.
    const unsaid = d.state === 'implemented' && s.publish && own && same && (works || !(await busy()))
    // The same commit can be pushed again after another sending, when the command has finished for it.
    // An earlier container did not write whether there was a command.
    const called = !!own && (own.calls === undefined || own.calls === own.pushing)
    const open = unsaid && called && own.pushing !== own.published && own.pushing
    const due = unsaid && dueOf(own)
    const looks = (pushing?: string) =>
      standing(d, s, { stood: stoodOf(own, d), pushing }).catch(() => undefined)
    const at = open ? await looks(open) : undefined
    const arrived = !!at?.arrived
    // What somebody has undone in the branch since is not published by hand either.
    const there = arrived || at?.unanswered ? at : due ? await looks() : undefined
    const undone = !!there && !there.unanswered && !there.holds
    const late = !undone && (arrived ? open : due)
    const { checked } = own ?? {}
    const asChecked = !!checked && checked.commit === late && checked.basis === basisOf()
    const maybe = !due && open && !arrived && (!at || at.unanswered) && open
    throw new Stop(
      [
        nothingNow(d),
        ...(late
          ? [
              `The product names it already, but the command in \`publish\` has not finished for the commit ${late.slice(0, 12)}: ${s.publish}. Tell the person, who ${asChecked ? 'has' : 'decides whether'} to run it.`,
            ]
          : []),
        ...(maybe
          ? [
              `The product names it already, but the server of the product gave no answer, so nobody knows whether the commit ${maybe.slice(0, 12)} has arrived and the command in \`publish\` is left to run for it. Run \`baag status\` again later: ${s.publish}`,
            ]
          : []),
        ...(same && d.state === 'implemented' && waiting().length
          ? [
              `These tasks are not done here: ${titles()}. Tell the person. What the product does not have belongs to the next release.`,
            ]
          : []),
        ...(last?.failure ? [lastFailure + last.failure] : []),
        ...(last?.printed ? [lastPrinted + last.printed] : []),
      ].join('\n'),
    )
  }
  const key = keyOf(d)
  const branch = 'baag/release-' + d.release
  // Only one command works, so a lock of Git is left over from one that was killed.
  const unlock = async (cwd: string, ...names: string[]) => {
    for (const name of works ? names : []) {
      const { stdout } = await execute('git', ['rev-parse', '--git-path', name + '.lock'], { cwd })
      rmSync(resolve(cwd, stdout.trim()), { force: true })
    }
  }
  await unlock(s.folder, 'config', 'packed-refs', 'refs/heads/' + branch, branchOf(s))
  // The work of another project, or of a lost approval with the same number, must not get
  // into this release. It stays in the clone under a name of its own.
  const has = (commit: string) =>
    execute('git', ['cat-file', '-e', commit + '^{commit}'], { cwd: s.folder }).then(
      () => true,
      () => false,
    )
  const follows = async (m?: Memory) => !!m && (madeFor(m, d) || (await baag.follows(m.approval, d)))
  const waited = (await follows(known?.waited)) ? known!.waited : undefined
  // Without work for this release there can still be what was seen of its branch.
  const own = (await follows(known)) ? { ...known!, waited } : (waited as State | undefined)
  if (own?.accepted && (await has(own.accepted))) {
    state = own
    await onlyConfirmed()
    if (works) {
      if (madeFor(state, d)) completes()
      calm('build')
      calm('check')
    }
    // The copy is only a place to work. What was committed is in the clone.
    if (works && goes && (!gitFolder(s.folder, tree) || !existsSync(join(tree, '.git')))) {
      const from = state.open?.built ?? state.accepted
      await folder(s.folder, tree, '-B', branch, tree, (await has(from)) ? from : state.accepted)
    } else if (works && goes) take(s.folder, tree)
  } else {
    // Until `accepted` is there, every command that goes on begins here once more.
    state = {
      approval: await baag.approval(d),
      key,
      stood: stoodOf(own, d),
      ...(own?.pushing && {
        pushing: own.pushing,
        calls: own.approval?.edition === d.edition ? own.calls : '',
      }),
      ...(own?.waited && { waited: own.waited }),
      ...(own && (own.look || !madeFor(own, d)) && { look: true }),
      // The branch can have work of the release that nobody can name any more.
      ...(own && (own.mixed || own.out || own.pushed || own.pushing) && { mixed: true }),
      forgot: true,
      replan: true,
      ...kept(own),
      begun: 'new',
      authors: [],
      confirmed: true,
    } as Partial<State> as State
    save()
    // Without the server this is what the clone knows of the branch, if it knows it at all.
    const at = goes ? await standing(d, s, state) : undefined
    // To look at the status decides nothing.
    if (at?.missing && works) {
      await tellScheme()
      walk.begin('dev')
      walk.enter('dev')
      walk.answer('gone', true)
      throw new Spent(movedAway(d, s, at))
    }
    if (at && !at.missing) {
      await aside(branch)
      await folder(s.folder, tree, '-B', branch, tree, at.now)
      state.accepted = at.now
      save()
    }
  }
  // Nobody has remembered where the branch was. Then it is what the clone knows of it now.
  if (!state.stood) {
    const run = execute('git', ['rev-parse', '--verify', '--quiet', branchOf(s)], { cwd: s.folder })
    state.stood = stoodOf(state, d) ?? (await run.catch(() => undefined))?.stdout.trim()
    save()
  }
  if (!madeFor(state, d)) {
    // The task under way is given up. Its acceptance counts only if Baag has it.
    const { before } = state.open?.passed ?? {}
    if (isDone()) closeTask()
    else if (before) state.accepted = before
    const { authors, printed, published, pushing, forgot, waited, scheme, approved } = state
    const same = state.approval.edition === d.edition
    state = {
      approval: same ? { ...state.approval, mark: d.mark } : await baag.approval(d),
      key,
      accepted: state.accepted,
      stood: state.stood,
      ...(pushing && { pushing }),
      ...(forgot && { forgot }),
      ...(waited && { waited }),
      look: true,
      begun: 'again',
      ...kept(state),
      authors,
      confirmed: true,
      printed,
      scheme,
      // The tech lead has compared it with the text of this edition only.
      ...(same && { approved }),
      // The same commit is not published twice.
      published,
      // Nobody runs the command for an earlier edition any more.
      due: same ? dueOf(state) : null,
      calls: same ? state.calls : '',
      // Whoever checks still has to know that the branch has earlier work of the release.
      out: state.out ?? state.pushed,
      ...(state.mixed && { mixed: true }),
      replan: true,
    }
    save()
  }
  learns()
  if (works) save()
  // A block has to reach the owner, also if Baag does not take what is left from before.
  if (!goes)
    return settled().catch((e) => {
      if (!(e instanceof Refused) || e.closed) throw e
    })
  away = left(state, d, s) || (await published(d, s, true))
  await seesUnrun(works)
  if (!works) return
  await unlock(tree, 'index', 'HEAD', 'ORIG_HEAD')
  if (goes) await tellScheme()
  const begun = goes && state.begun
  if (begun) {
    walk.begin('dev')
    walk.enter('dev')
  }
  await settled()
  const at =
    state.look || state.forgot
      ? await startsAgain().catch((e) => {
          if (begun && e instanceof Spent) walk.answer('gone', true)
          throw e
        })
      : undefined
  if (begun && at) {
    walk.answer('gone', false)
    if (!walk.answer('had', begun === 'again')) walk.enter('fresh')
    else if (walk.answer('undone', at.undone)) walk.enter('reopen')
  }
  // The edition that the branch names, for tasks that only Baag remembers.
  const names = at && state.forgot ? ((await sendings(d, s).named(at.now))?.edition ?? 0) : Infinity
  // A task is done only if its work is here. A new volume does not have it, and after a rollback
  // by a new commit its commit is still in the history, but not what it did.
  const counts = async (t: Task) =>
    isCommit(t.version) &&
    (await succeeds('merge-base', '--is-ancestor', t.version!, state.accepted)) &&
    names >= (t.edition ?? 1)
  const lost: Task[] = []
  for (const t of d.tasks) if (t.state === 'done' && !(await counts(t))) lost.push(t)
  await reopen(
    lost,
    say(
      'Its work is not in this copy of the product any more.',
      'Её результата больше нет в этой копии продукта.',
    ),
  )
  if (at) {
    delete state.forgot
    if (!state.look) delete state.begun
    save()
  }
}
const reopen = async (tasks: Task[], note: string) =>
  void (tasks.length && (await tell(tasks.map(({ number }) => ({ number, state: 'planned', note })))))

const unanswered = (at: Standing) =>
  new Stop(
    `The server of the product gave no answer, so nothing goes on before it does. End your turn.\n${tail(at.unanswered!, 2000)}`,
  )
// Whether the branch is where the container left it. If it is, this is where it stands now. If it
// is not, nothing goes on and the owner decides. Without an answer of the server this is what the
// clone knows, and whoever merges or publishes has to stop then.
const stands = async () =>
  state.look || state.forgot ? startsAgain() : accept(await standing(d, s, state))
function sentOut(commit: string) {
  state.out = commit
  // The same commit can arrive again after another sending.
  const calls = state.calls === undefined ? !!s.publish : state.calls === commit
  state.due = calls && state.published !== commit ? commit : null
}
function accept(at: Standing) {
  if (!at.holds) throw new Spent(movedAway(d, s, at))
  if (at.arrived) {
    // Only as long as nothing new was built since. Otherwise it is a commit of the branch.
    if (state.checked?.commit === state.pushing) state.pushed = state.accepted = state.pushing!
    sentOut(state.pushing!)
    delete state.pushing
  }
  state.stood = at.now
  save()
  return at
}
// The first look after the release was sent, or after the memory was lost. The release goes on
// from what the branch has now. After a sending it is only over when the server has answered.
async function startsAgain(): Promise<Standing & { undone: boolean }> {
  const { waited } = state
  const since = waited && (await standing(d, s, { stood: waited.stood }))
  // It was there after this sending, so the owner does not know yet that it is gone.
  if (since && !since.holds && madeFor(waited, d)) throw new Spent(movedAway(d, s, since))
  const at = await standing(d, s, state)
  // Without the branch there is no new beginning either.
  if (at.missing) throw new Spent(movedAway(d, s, at))
  const { now } = at
  const undone = !!state.look && !(at.holds && (since?.holds ?? true))
  if (undone) {
    // The owner has decided. What is saved comes last, so an interruption repeats all of it.
    await aside('baag/release-' + d.release)
    await reopen(
      d.tasks.filter((t) => t.state === 'done'),
      say(
        `Somebody has undone the published release in the branch ${s.branch}, or the branch is for another reason not where the container left it. So the work of this task can be missing in the product.`,
        `Кто-то отменил опубликованный релиз в ветке ${s.branch}, или ветка по другой причине не там, где её оставил контейнер. Поэтому результата этой задачи может не быть в продукте.`,
      ),
    )
    await back(now)
    if (state.out || state.pushing) state.mixed = true
    for (const name of ['open', 'pushing', 'conflict', 'waited', 'out'] as const) delete state[name]
    Object.assign(state, { accepted: now, stood: now, replan: true, due: null })
  } else {
    accept(at)
    const within = await succeeds('merge-base', '--is-ancestor', state.accepted, now)
    if (state.accepted !== now && !state.open && within) {
      await aside('baag/release-' + d.release)
      await back(now)
      state.accepted = now
    }
    // Something else came into the branch meanwhile. The next task merges it, so that nobody
    // builds it once more or builds on something that is no longer so.
    if (!(await succeeds('merge-base', '--is-ancestor', now, state.accepted))) state.conflict = now
  }
  if (!at.unanswered) {
    delete state.look
    delete state.waited
  }
  save()
  return { ...at, undone }
}
// The copy is told first and Baag second, so an interruption never leaves a task that is
// done there and missing here.
async function settle() {
  await tellFindings()
  // Baag has it already. That holds also if it does not know the report again, because the
  // container has another connection now.
  if (isDone()) {
    closeTask()
    save()
    return
  }
  await heardBefore()
  const now = state.open
  if (!now?.passed) return
  await tellOwn({
    number: now.task,
    state: 'done',
    version: state.accepted,
    note: '',
    ...(now.passed.careful ? { careful: true } : {}),
  })
}

// Also what an earlier command has left. If its task was changed since, the work begins anew.
const settled = () =>
  settle().catch((e) => {
    if (!(e instanceof Changed)) throw e
  })

// The owner reads in Baag what was wrong, also after it is corrected.
async function found(findings: Finding[], task?: number) {
  queue(findings, task)
  save()
  await tellFindings()
}
// Only remembered. Whoever saves next keeps it together with what follows from the check, so
// that an interruption cannot leave one without the other.
function queue(findings: Finding[], task?: number) {
  const log = findings.flatMap((f) => f.log ?? []).join('\n')
  if (log) state.printed = log
  // One report for each level, so that the owner sees which it was and what it stopped.
  const kind = (f: Finding) => `${f.risk} ${f.stops}`
  const reports: Finding[][] = []
  for (const k of new Set(findings.map(kind)))
    for (const [i, f] of findings.filter((f) => kind(f) === k).entries()) {
      const last = reports.at(-1)
      // Baag takes 4000 characters, and nothing of what stops nothing is kept elsewhere.
      if (i && told([...last!, f]).length <= 4000) last!.push(f)
      else reports.push([f])
    }
  state.untold = [
    ...untold(),
    ...reports.map((list) => {
      const text = told(list)
      return {
        intent: randomUUID(),
        task,
        risk: list[0].risk,
        stops: list[0].stops,
        text: text.length > 4000 ? text.slice(0, 3999) + '…' : text,
      }
    }),
  ]
}
// An earlier version of the container kept only one.
const untold = () => [state.untold ?? []].flat()
async function tellFindings() {
  for (let left = untold(); left.length; left = untold()) {
    const [{ intent, risk, stops, ...finding }, ...rest] = left
    const report = { op: 'finding', ...about(), ...finding }
    try {
      const own = risk && { level: riskIn(risk), stops }
      await baag.report({ ...report, ...own }, intent).catch((e) => {
        if (!(e instanceof Refused) || e.closed || !risk) throw e
        // An older Baag knows no levels, so the words say it.
        const nothing = stops === false ? say(', stops nothing', ', ничего не блокирует') : ''
        const text = `${riskIn(risk)}${nothing}: ${finding.text}`.slice(0, 4000)
        return baag.report({ ...report, text }, intent)
      })
    } catch (e) {
      // An even older one does not know findings. The work does not depend on them.
      // Without a valid key it stays here until there is one.
      if (!(e instanceof Refused) || e.closed) throw e
    }
    state.untold = rest
    if (!rest.length) delete state.untold
    save()
  }
}
const riskIn = (risk: Risk) =>
  ({
    high: say('Level 1, high risk', 'Уровень 1, высокий риск'),
    medium: say('Level 2, medium risk', 'Уровень 2, средний риск'),
    low: say('Level 3, low risk', 'Уровень 3, низкий риск'),
  })[risk]

const nothingNow = (now: Development) =>
  `${now.release ? now.name + ' is ' + now.state : 'There is no release'}. Nothing is in development, so end your turn.`
// Whether an answer says everything that `isSent` compares. What is missing is no reason to end
// anything. That there is no release at all is a whole answer too.
const isWhole = ({ project, release, edition, state: now, sent, mark }: Development) =>
  !!project?.id &&
  (release === null ||
    (!!release &&
      !!edition &&
      ['development', 'blocked', 'implemented', 'idle'].includes(now) &&
      // Once a release has marks, each new sending has one too.
      (now !== 'development' ||
        (!!sent?.time && sent.mark === mark && (!!mark || !state.approval.mark)))))
// A program or the tests at work. Baag calls nobody, so it is asked meanwhile, and they end once it
// says that the release is not in development with this mark any more. That is no result of theirs.
// Any trouble with the question is no answer, and the work goes on: before anything is published
// Baag is asked again in any case.
async function attended<T>(act: (stop: AbortSignal) => Promise<T>) {
  const [stop, over] = [new AbortController(), new AbortController()]
  // The usual connection can try again for minutes. A question ends before the next one is due.
  // That holds for all pages of an answer together.
  let limit = AbortSignal.timeout(0)
  const asks = new Baag(s, [], () => AbortSignal.any([over.signal, limit]))
  let gone = undefined as Stop | undefined
  let asking = false
  const look = async () => {
    if (asking || gone) return
    asking = true
    limit = AbortSignal.timeout(25000)
    try {
      // The first page says already whether it goes on. The others are only for the tasks.
      const now = await asks.first()
      if (!isWhole(now) || over.signal.aborted) return
      if (isSent(now)) {
        const all = now.total ? await asks.latest() : now
        if (!over.signal.aborted) hears(all)
        return
      }
      gone = new Stop(
        now.state === 'development'
          ? `The owner has sent the release again since, and ${now.name} is in development now. What was under way has ended and does not count. Run: baag status`
          : nothingNow(now),
      )
      stop.abort()
    } catch {
      // The next question comes.
    } finally {
      asking = false
    }
  }
  const watch = setInterval(() => void look(), often)
  // Baag says when it has heard nothing for hours.
  const alive = setInterval(() => void stillAt(), 30 * minute)
  const result = await act(stop.signal).finally(() => {
    clearInterval(watch)
    clearInterval(alive)
    over.abort()
  })
  return { result, gone }
}

// One role does one step. If a program has reached its limit or fails, the next one takes
// over. If all of them rest, the command waits here.
async function work<T>(
  // The step of the description that it is.
  node: string,
  programs: Program[],
  task: number | undefined,
  prompt: string,
  schema: object,
  begin?: (p: Program) => Promise<void>,
  cwd = tree,
): Promise<{ answer: T; by: Name }> {
  walk.enter(node, { task })
  reached(node, task)
  // From here the description shows in detail how one run goes.
  walk.begin('some')
  const nobody = () => {
    walk.answer('some', false)
    walk.end({
      state: 'failed',
      result: say('No program could do it', 'Ни одна программа не смогла'),
    })
  }
  if (!programs.length) {
    nobody()
    throw new Stop(
      'No program is left that may do this: a check needs one that has not written the work.',
    )
  }
  const failed = new Map<Program, string>()
  for (;;) {
    const left = programs.filter((p) => !failed.has(p))
    if (!left.length) {
      nobody()
      throw new Stop(
        `No program could do the step. Tell the person what is wrong and end your turn. Often a program is not signed in.\n${[...failed.values()].join('\n')}`,
      )
    }
    if (walk.at === 'some' || walk.at === 'broke') walk.answer('some', true)
    // Every limit comes first. Without a start left there is nothing to wait for.
    const spent = limit()
    if (walk.answer('many', !!spent) && spent) throw spent
    if (walk.answer('ten', (state.silent ?? 0) >= fruitless))
      throw new Spent(
        say(
          `${d.name} is not finished: programs were started ${fruitless} times in a row and gave no answer. Often one is not signed in, or its account does not allow it. \`baag status\` in the container says what they printed. Send the release again when they work.`,
          `${d.name} не закончен: программы запускались ${fruitless} раз подряд и не дали ответа. Часто в одной из них не выполнен вход или этого не позволяет её подписка. Что они вывели, показывает \`baag status\` в контейнере. Отправьте релиз снова, когда они заработают.`,
        ),
        [...failed.values()].join('\n') || state.failure,
      )
    const next = left.find((p) => !restsUntil(p.program, Date.now()))
    if (!walk.answer('rests', !!next) || !next) {
      walk.pass('sleep')
      const until = Math.min(...left.map((p) => restsUntil(p.program, Date.now()) || Date.now()))
      const note =
        say('Until ', 'До ') + new Date(until).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
      walk.say({ state: 'waiting', result: note })
      await goesOn()
      await new Promise((done) =>
        setTimeout(done, Math.min(15 * minute, Math.max(1000, until - Date.now()))),
      )
      continue
    }
    await begin?.(next)
    walk.say({ state: 'open', program: next.model, result: undefined })
    await goesOn()
    const record = new RunRecord(walk.now!.run, `${prompt}\n\n---\n\n`)
    const { runs = 0, silent = 0 } = state
    // Counted as the last thing before it starts, when its files and its folder are ready: whatever
    // fails or ends the command earlier has started nothing, and no way to end can hide a start.
    const starts = () => {
      const counted = { runs: runs + 1, silent: silent + 1 }
      // If this cannot be saved, nothing starts either.
      write(file, { ...state, ...counted })
      Object.assign(state, counted)
    }
    const { result, gone } = await attended((stop) =>
      ask<T>(next, prompt, schema, cwd, s.minutes, starts, record, stop),
    )
    if (cwd === tree) take(s.folder, tree)
    const why = gone?.message ?? ('failed' in result && result.failed)
    await record.end(why ? '\n\n---\n\n' + why : '')
    walk.say({ tokens: result.tokens })
    if (!walk.answer('indev', !gone)) {
      // It was started and paid for, but it has not failed.
      state.silent = silent
      save()
      throw gone
    }
    if (!walk.answer('replied', 'answer' in result)) walk.answer('limited', 'limit' in result)
    if ('limit' in result) {
      // The account did not let it work.
      Object.assign(state, { runs, silent })
      rests(next.program, result.limit, Date.now())
    } else if ('failed' in result) {
      state.failure = tail(result.failed, 1500)
      failed.set(next, result.failed)
    } else {
      state.silent = 0
      delete state.failure
    }
    save()
    if ('answer' in result) {
      walk.begin(node)
      return { answer: result.answer, by: next.program }
    }
    // The next try is a run of its own.
    walk.again(
      'limit' in result
        ? say('It has reached its limit', 'Программа дошла до лимита')
        : say('It gave no answer', 'Программа не дала ответа'),
    )
  }
}
const text = { type: 'string' }
const list = (items: object) => ({ type: 'array', items })
const object = (properties: object) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
const data = (title: string, value: unknown) =>
  `\n\n## ${title}\n\n` + (typeof value === 'string' ? value : JSON.stringify(value, null, 1))
// The whole description lies next to the copy, so that a program can look up what an item means.
async function description() {
  // Always from Baag: an earlier file can be of another project, or changed by a program.
  const path = openFile(`release-${d.release}.${d.edition}.json`)
  write(path, await baag.file(d.release!, d.edition), 0o644)
  return data(
    'The whole description',
    `All items of ${d.name}, also those that did not change, are in the file ${path}. Items marked \`later\` are only planned.`,
  )
}

type Plan = {
  possible: boolean
  reason: string
  items: string[]
  tasks: {
    number: number
    title: string
    text: string
    items: string[]
    after: number[]
    careful: boolean
  }[]
}
const written = list(
  object({
    number: { type: 'integer' },
    title: text,
    text,
    items: list(text),
    after: list({ type: 'integer' }),
    careful: { type: 'boolean' },
  }),
)
const planned = object({
  possible: { type: 'boolean' },
  reason: text,
  items: list(text),
  tasks: written,
})
type Acceptance = { accepted: boolean; missing: string; blocks: boolean; tasks: Plan['tasks'] }
const acceptance = object({
  accepted: { type: 'boolean' },
  missing: text,
  blocks: { type: 'boolean' },
  tasks: written,
})
async function plan(note: string) {
  if (state.impossible) {
    walk.come('agree')
    walk.answer('right', false)
  }
  await stillHere('leadplan')
  // Without an answer of the server this is what the clone knows, and planning needs no more.
  await stands().catch((e) => {
    if (e instanceof Spent) walk.answer('where', false)
    throw e
  })
  walk.answer('where', true)
  try {
    await filesFit()
    await commitWorks()
  } catch (e) {
    if (e instanceof Stop) walk.answer('fits', false)
    throw e
  }
  walk.answer('fits', true)
  const { changes, reworked } = await baag.changes()
  write(changesFile, changes, 0o644)
  const finished = d.tasks.filter((t) => t.state === 'done')
  // As it was before a plan that cannot be used changes them. Baag can miss what the last check said.
  const before = d.tasks.map((t) => ({
    ...t,
    careful: t.careful || (state.open?.task === t.number && state.open.careful),
  }))
  const blocks = d.blocks.filter((b) => !b.stopped)
  const stops = d.blocks
    .filter((b) => b.stopped)
    .map(({ reason, ...b }) => ({ ...b, ...(reason && { reason }) }))
  const prompt =
    role('techlead') +
    data('The release', { name: d.name, product: d.project.name, 'note of the owner': d.sent?.note }) +
    data(
      'What has to be built',
      `The file ${changesFile} has every change with its full text, and a changed item also as it was \`before\`. Here is only the list:\n\n` +
        changes
          .map(({ change, item }) => `- ${change} ${item.kind} ${item.id}: ${item.title}`)
          .join('\n'),
    ) +
    (reworked.length
      ? data(
          'Corrected by the owner in a next edition',
          `A task that was done for an earlier edition does not cover these. Also undo what it built, if a correction took it back.\n\n${JSON.stringify(reworked, null, 1)}`,
        )
      : '') +
    (blocks.length ? data('Why the release was blocked before', blocks) : '') +
    (stops.length ? data('When the owner stopped the release', stops) : '') +
    (d.tasks.length ? data('The tasks so far', d.tasks) : '') +
    (state.open
      ? data(`What was found wrong with task ${state.open.task}`, full(state.open.findings))
      : '') +
    (state.wrong ? data('What was found wrong with the whole release', full(state.wrong)) : '') +
    pastOf() +
    (state.conflict
      ? data(
          'The branch has moved on',
          `${s.branch} has commits that are not in this folder yet: \`git diff ${state.accepted}...${state.conflict}\`. The first task that is built now merges them. What they already do does not have to be built again: give its items to that task, which only checks it and makes both work together.`,
        )
      : '') +
    (note ? data('A note of the team lead', note) : '') +
    (state.ask
      ? data('Ask the owner', 'This was sent back again after a new plan. Do not plan it once more.')
      : '') +
    (await description())
  // The rest of the unfinished task goes. The tech lead has its findings.
  let wrong = ''
  state.replan = true
  for (let i = 0; i < rounds; i++) {
    if (i) walk.answer('bad', false)
    const spent = limit(true)
    if (walk.answer('six', !!spent) && spent) throw spent
    await back(state.accepted)
    const { answer } = await work<Plan>(
      walk.answer('ask', !!state.ask) ? 'question' : 'planning',
      s.roles.techlead,
      undefined,
      prompt + (wrong && data('Your last answer could not be used', wrong)),
      planned,
    )
    // Whatever comes of it, it was paid for.
    state.plans++
    save()
    await back(state.accepted)
    if (!walk.answer('can', answer.possible)) {
      walk.say({ result: say('It cannot be built as described', 'По описанию построить нельзя') })
      const known = new Set(changes.map(({ item }) => item.id))
      state.impossible = {
        reason:
          answer.reason.trim().slice(0, 4000) ||
          say('The tech lead gave no reason.', 'Техлид не назвал причину.'),
        items: answer.items.filter((i) => known.has(i)).slice(0, 100),
      }
      save()
      return `The tech lead says that ${d.name} cannot be built as described:\n\n${state.impossible.reason}\n\nIf that is right, run: baag block\nIf you have something that it did not know, run: baag plan "what it did not know"`
    }
    // The tech lead has worked for a long time and does not know what others have written since.
    const now = hears(await baag.development())
    if (!walk.answer('alone', !madeFor(state, now) || planOf(now) === planOf(d))) {
      d = now
      throw new Stop(
        'The tasks were changed in Baag while the tech lead planned, so this plan was not used.\n\nRun: baag plan',
      )
    }
    const unusable = (why: string) => {
      state.unusable = wrong = why
      save()
      if (!why) return
      walk.say({ result: say('The plan could not be used', 'План не подошёл') })
      walk.answer('usable', false)
    }
    unusable(
      state.ask
        ? say(
            'The owner has to decide this. Answer with possible: false and one question.',
            'Это должен решить владелец. Нужен ответ possible: false и один вопрос.',
          )
        : check(answer.tasks, finished),
    )
    if (wrong) continue
    const listed = new Set(answer.tasks.map((t) => t.number))
    const dropped = d.tasks.filter(
      (t) => t.state !== 'done' && t.state !== 'dropped' && !listed.has(t.number),
    )
    const list = [
      ...answer.tasks.map((t) => ({
        ...t,
        // A tester can have found it careful, and that stays, also if another task has the items now.
        careful:
          t.careful ||
          before.some(
            (o) =>
              o.careful &&
              (o.number === t.number || (o.state !== 'done' && o.items.some((i) => t.items.includes(i)))),
          ),
        state: 'planned' as const,
        note: '',
      })),
      ...dropped.map(({ number }) => ({ number, state: 'dropped' as const })),
    ]
    // Nothing is left to do, if all is done and nobody has found anything.
    const nothing = !list.length && !finished.length && !unplanned().length
    if (!list.length && ((!finished.length && !nothing) || state.wrong)) {
      unusable(say('There are no tasks', 'Нет ни одной задачи'))
      continue
    }
    try {
      const missing = unplanned(list.length ? await tell(asRead(list)) : d.uncovered)
      if (missing.length) {
        unusable(
          say(
            'No task covers these items, or the owner has corrected them since it was done: ',
            'Эти пункты не входят ни в одну задачу, или владелец исправил их после того, как она была готова: ',
          ) + missing.join(', '),
        )
        continue
      }
    } catch (e) {
      unusable((e as Error).message)
      continue
    }
    delete state.open
    // Somebody has to look at all of a task again. The whole release was looked at if its last check
    // has sent it back, so the next one only asks for what is corrected and changed since.
    for (const [key, one] of Object.entries(state.seen ?? {})) {
      if (Number(key)) beginAnew(Number(key))
      else if (!one.findings.length) Object.assign(one, { looked: 0, at: undefined })
    }
    delete state.impossible
    delete state.wrong
    delete state.replan
    delete state.unusable
    walk.answer('usable', true)
    walk.say({ result: say('Open tasks: ', 'Открытых задач: ') + waiting().length })
    walk.answer('todo', waiting().length > 0)
    if (nothing) state.nothing = true
    else delete state.nothing
    // New work has to be checked, pushed and published like the first.
    if (answer.tasks.length) {
      delete state.pushed
      // While nobody knows whether the last push has arrived, this says what was in it. A check of
      // other tasks never counts for these.
      if (!state.pushing) delete state.checked
    }
    save()
    return overview()
  }
  walk.answer('bad', true)
  throw new Stop('The tech lead gave no usable plan. ' + wrong + '\n\nRun: baag plan')
}
// What stands in the way, in the words of whoever found it last.
const trouble = (m = state) =>
  m.impossible?.reason || told(m.wrong ?? []) || told(m.open?.findings ?? []) || m.unusable || ''
// The limits of an edition, always in this order and before every other one. If more than one is
// used up, the owner reads the same reason each time the edition is sent.
function limit(planning = false): Spent | undefined {
  const runs = state.runs ?? 0
  const why =
    runs >= runsAtMost()
      ? say(
          `${d.name} is not finished, although programs were already started ${runs} times for it.`,
          `${d.name} не закончен, хотя программы запускались для него уже ${runs} раз.`,
        )
      : planning && state.plans >= plans
        ? say(
            `The tech lead has planned ${d.name} ${plans} times, and it still could not be finished.`,
            `Техлид планировал ${d.name} уже ${plans} раз, но закончить его не удалось.`,
          )
        : ''
  if (!why) return
  const count = say(
    'Sending this edition again does not begin a new count, but a next edition does.',
    'Повторная отправка этой редакции не начинает новый счёт, его начинает следующая редакция.',
  )
  return new Spent(`${why} ${count} ${trouble()}`, full(state.wrong ?? state.open?.findings ?? []))
}
function check(tasks: Plan['tasks'], finished: Task[]) {
  const done = new Set(finished.map((t) => t.number))
  const numbers = tasks.map((t) => t.number)
  if (new Set(numbers).size < numbers.length)
    return say('Two tasks have the same number', 'У двух задач один номер')
  const taken = numbers.find((n) => done.has(n))
  if (taken)
    return say(
      `Task ${taken} is done and stays as it is. Use a new number.`,
      `Задача ${taken} готова и остаётся как есть. Нужен новый номер.`,
    )
  // A task that needs more words is several tasks, and each round of it takes hours.
  const long = tasks.find((t) => t.text.length > longest)
  if (long)
    return say(
      `The text of task ${long.number} has ${long.text.length} characters, and ${longest} is the most. Divide it into smaller tasks, or say less about how to build it.`,
      `В тексте задачи ${long.number} ${long.text.length} знаков, а можно не больше ${longest}. Её нужно разделить на меньшие или меньше описывать, как строить.`,
    )
  // Tasks go one after another, so the order of the list has to work.
  const ready = new Set(done)
  for (const t of tasks) {
    const early = t.after.find((n) => !ready.has(n))
    if (early !== undefined)
      return say(
        `Task ${t.number} comes before task ${early}, on which it rests`,
        `Задача ${t.number} стоит раньше задачи ${early}, от которой зависит`,
      )
    ready.add(t.number)
  }
  return ''
}
const another =
  'Usually the rest belongs to the next release: end your turn. Only if the product must not have it like this and does not name it yet, run: baag block "what is missing". Then the owner decides, and it gets a new mark if it is sent again.'
// The command can be set after the push. As long as a late task is open, no command of the container
// comes to it. It is not named while it runs, or if somebody has undone its commit in the branch.
let unrun = ''
async function seesUnrun(works: boolean) {
  unrun = ''
  const { pushed, published } = state
  if (!away || !s.publish || !pushed || published === pushed || !waiting().length) return
  if (!works && (await busy())) return
  const at = await standing(d, s, { stood: stoodOf(state, d) }).catch(() => undefined)
  if (at && !at.unanswered && !at.holds) return
  unrun = ` The command in \`publish\` has not finished for the commit ${pushed.slice(0, 12)}: ${s.publish}. If the product needs it, tell the person, who decides whether to run it.`
}
// The product can name a release at any moment once it has left the container, and then it is
// implemented. So what is built after that could be missing in it, and both would have the same mark.
async function stillHere(from: 'leadplan' | 'leaddo') {
  const [late, there] = from === 'leadplan' ? ['lateplan', 'where'] : ['latetask', 'arrived']
  const look = () =>
    stands().catch((e) => {
      if (e instanceof Spent) {
        walk.come(from)
        walk.answer(late, away)
        if (!away && from === 'leaddo') walk.answer('known', true)
        walk.answer(away ? 'held' : there, false)
      }
      throw e
    })
  // Only the server knows whether the last push has arrived.
  // If it gives no answer, the clone can know it still.
  if (state.pushing) {
    const at = await look()
    away = left(state, d, s)
    // If a push alone publishes the product, it can name the release already. What is built now
    // would be done and missing in it.
    const alone = !s.publish || state.calls === null
    if (from === 'leaddo' && state.pushing && alone && (state.open || waiting().length)) {
      walk.come(from)
      walk.answer(late, false)
      walk.answer('known', false)
      throw unanswered(at)
    }
  }
  if (away) await look()
  if (from === 'leaddo' && !away) return
  // A command that finds nothing to build is no step.
  if (from === 'leadplan' || state.open || waiting().length) {
    walk.come(from)
    if (!walk.answer(late, away)) return
    walk.answer('held', true)
    walk.end()
    await tellRuns()
    await waitsNow()
  }
  await seesUnrun(true)
  throw new Stop(`${d.name} is already published, so nothing new is built for it. ${another}${unrun}`)
}
// Nothing is built or published while the tech lead has to look at it first.
function ready() {
  if (state.impossible)
    throw new Stop('The tech lead says that it cannot be built as described. ' + overview())
  if (state.wrong)
    throw new Stop(`The release as a whole was not accepted:\n\n${full(state.wrong)}\n\nRun: baag plan`)
  if (state.replan) throw new Stop('The tasks are not planned for this release yet. Run: baag plan')
}

const titles = () =>
  waiting()
    .map((t) => `${t.number}. ${t.title}`)
    .join(', ')
// They are not done in what was published, so somebody has to know of them.
const tooLate = () =>
  `These tasks came into Baag or were opened again too late for it: ${titles()}. ${d.state === 'development' ? another : 'What it does not have belongs to the next release.'}`
const waiting = () => d.tasks.filter((t) => t.state !== 'done' && t.state !== 'dropped')
// What still needs a plan. An opened task covers its items only when it is done again, but it is
// there to build them.
const unplanned = (uncovered = d.uncovered) =>
  uncovered.filter((i) => !waiting().some((t) => t.items.includes(i)))
// The next one whose earlier tasks are done.
const nextTask = () =>
  waiting().find((t) =>
    (t.after ?? []).every((n) => d.tasks.find((o) => o.number === n)?.state === 'done'),
  )
type Verdict = {
  accepted: boolean
  careful: boolean
  findings: {
    what: string
    way: { step: string; rare: boolean }[]
    how: string
    risk: Risk
    broken: boolean
    old: boolean
    noted: boolean
    again?: boolean
  }[]
}
const finding = {
  what: text,
  way: list(object({ step: text, rare: { type: 'boolean' } })),
  how: text,
  risk: { type: 'string', enum: ['high', 'medium', 'low'] },
  broken: { type: 'boolean' },
  old: { type: 'boolean' },
  noted: { type: 'boolean' },
}
const verdict = (more = {}) =>
  object({
    accepted: { type: 'boolean' },
    careful: { type: 'boolean' },
    findings: list(object({ ...finding, ...more })),
  })
// The items that the task does not have any more, because the tech lead has dropped or changed
// it. Its refusals go along with them.
const moved = (number: number, items: string[]) => {
  const own = d.tasks.find((t) => t.number === number && t.state !== 'dropped')?.items ?? []
  return items.filter((i) => !own.includes(i))
}
// What is known about this task, also from others that have or had one of its items, whatever their
// state is. Nobody works out here whether it is corrected.
const known = (task?: Task, itemsOf = (_: number, items: string[]) => items) =>
  Object.entries(state.seen ?? {})
    .filter(
      ([key, { items }]) =>
        Number(key) === (task?.number ?? 0) ||
        (task && itemsOf(Number(key), items).some((i) => task.items.includes(i))),
    )
    .map(([, one]) => one)
const seenOf = (task?: Task) => {
  // An earlier version of the container kept only what the last attempt was sent back for, and not
  // whether somebody had looked at all of it.
  const before = task && state.open?.task === task.number ? state.open.findings.filter((f) => !f.log) : []
  const one = ((state.seen ??= {})[task?.number ?? 0] ??= {
    items: [],
    looked: 0,
    findings: before,
    past: before.length ? [told(before)] : [],
    failed: 0,
  })
  if (task) one.items = [...new Set([...one.items, ...task.items])]
  return one
}
// One text can have several findings, and another one repeats only some of them.
const asFindings = (past: string[]): Finding[] => {
  const starts = RegExp(`\\n(?=[^\\n]+\\n  ${wayWords()}: |  ${causeWords} )`)
  return past.flatMap((text) => text.split(starts).map((text) => ({ text })))
}
// The next look at the task is a full one. Nobody works out which finding belongs to which item, so it
// begins with all of them.
function beginAnew(task: number) {
  const one = state.seen?.[task]
  if (one) Object.assign(one, { looked: 0, at: undefined, findings: asFindings(one.past) })
}
// What the first look at a task begins with, also all from others that have or had one of its items,
// each text once.
function wrongBefore(one: Seen, task?: Task) {
  const others = known(task).filter((k) => k !== one)
  const all = [...one.findings, ...others.flatMap((k) => asFindings(k.past))]
  return all.filter((f, i) => all.findIndex((o) => says(o.text, f.text)) === i)
}
const wayWords = () => say('How a user gets there', 'Как до этого доходит')
const causeWords = 'Named before as the cause of'
const pastOf = (seen = Object.values(state.seen ?? {})) => {
  const past = seen.flatMap((one) => one.past)
  return past.length
    ? data('All that was sent back so far, in its order', past.map((p, i) => `${i + 1}. ${p}`).join('\n'))
    : ''
}
// A tester never judges what its own program has written. All of the work is looked at once, and
// twice if it is careful. The first look knows what was sent back before, the second does not.
// Every other check only asks whether the findings are corrected and whether that broke
// something, so the work cannot be sent back for a new rare case each time. If it refuses without a
// reason, all of the work is looked at again. Whatever look begins with earlier findings says of each
// one whether it is one of them.
// What was wrong before the release already never stops it. `origin` is the version from then, if
// there is one without any work of this release.
// The last time only what blocks is sent back, and everything else goes into the report.
// The tests run before each of these checks. If they fail, nobody is asked, and what is known stays.
async function judge(
  programs: Program[],
  input: (narrow: boolean) => string,
  commit: string,
  origin?: string,
  task?: Task,
): Promise<{ careful: boolean; findings: Finding[]; judged?: { again: boolean } }> {
  const one = seenOf(task)
  const { proof, causes } = (task && state.open) || {}
  let careful = !!task?.careful
  const last = task ? state.open!.attempts + 1 >= attempts : lastReturn()
  // The version that was sent back is on no branch, so Git may have dropped it after some weeks.
  if (!task && one.at && !(await succeeds('cat-file', '-e', one.at + '^{commit}')))
    Object.assign(one, { looked: 0, at: undefined })
  for (let begun = false; ; begun = true) {
    const narrow = one.looked > 0 && one.findings.length > 0
    const looks = () => !narrow && one.looked >= (careful ? 2 : 1)
    if (task && !careful && looks()) {
      // The look can take hours, and somebody else can see meanwhile that the task is careful.
      await reads()
      if (d.tasks.find((t) => t.number === task.number)?.careful)
        careful = task.careful = state.open!.careful = true
    }
    const enough = looks()
    if (!begun && task) walk.answer('first', one.looked > 0 && !narrow)
    if (walk.at === 'big') walk.answer('big', !enough)
    if (enough) break
    const again = !!task && one.looked > 0 && !narrow
    const failure = await tests(commit, task ? (again ? 'tests2' : 'tests') : 'retest', task?.number)
    if (failure) return { careful, findings: [failure] }
    if (task && !again) walk.answer('narrow', narrow)
    const [node, serves] = !task
      ? ['checkall', 'good']
      : narrow
        ? ['recheck', 'fixed']
        : again
          ? ['second', 'risk2']
          : ['check', 'risk']
    // The second look does not know what was sent back, so it cannot tell that from what is old.
    const from = again && known(task).some((k) => k.past.length) ? undefined : origin
    const before = narrow ? one.findings : one.looked ? [] : wrongBefore(one, task)
    const others = task ? known(task) : Object.values(state.seen ?? {})
    const gone = again
      ? []
      : others
          .flatMap((k) => asFindings(k.past))
          .filter(
            (f) => f.text.includes(`\n  ${wayWords()}: `) && !before.some((b) => says(b.text, f.text)),
          )
    const earlier = [...before, ...gone]
    // The note of the owner was the same then, so it does not leave what was sent back under it.
    const under = d.sent?.note ? others.flatMap((k) => k.now ?? []) : []
    const isUnder = (f: Finding) => under.some((u) => says(u, f.text))
    const listed = (f: Finding) =>
      full([f]) +
      (narrow && f.risk ? '\n  Its `risk`: ' + f.risk : '') +
      (isUnder(f) ? '\n  It was sent back under this note of the owner, so `noted` is false for it.' : '')
    // Whatever a check changes counts for nothing.
    const begin = async () => void (await checkout(commit))
    const prompt =
      role(narrow ? 'recheck' : 'tester') +
      input(narrow) +
      data(
        'The note of the owner',
        d.sent?.note || 'There is none for this sending, so `noted` is always false.',
      ) +
      data(
        'The version before the release',
        from
          ? `Commit ${from}. Take it into a new folder of its own if you have to try something there.`
          : 'There is none that you can use here, so `old` is always false.',
      ) +
      // It names what was corrected, so a fresh look does not get it.
      data(
        'The proof of the developer',
        proof?.length && (narrow || !one.looked)
          ? proof
          : narrow
            ? 'There is none. Repeat the steps of each finding yourself.'
            : 'There is none for you. Try every part of the description yourself.',
      ) +
      (before.length && causes?.length ? data('The causes that the developer names', causes) : '') +
      (before.length ? data('What an earlier check has sent back', before.map(listed).join('\n')) : '') +
      // It was not from before the release, so it does not count as old when it comes back.
      (gone.length
        ? data('What was sent back earlier and may be corrected', gone.map(listed).join('\n'))
        : '') +
      (narrow && one.at ? data('What has changed since that check', `git diff ${one.at} ${commit}`) : '')
    const { answer } = await work<Verdict>(
      node,
      programs,
      task?.number,
      prompt,
      verdict(earlier.length ? { again: { type: 'boolean' } } : {}),
      begin,
      fresh,
    )
    // Two things that hardly ever happen do not come together in real use, whatever harm it is.
    const findings = answer.findings.map((f): Finding => {
      // What was serious enough to be sent back stays so until it is corrected.
      const still = earlier.length > 0 && !!f.again
      const steps = f.way.filter((w) => w.step.trim())
      const seldom = steps.filter((w) => w.rare)
      const rare = seldom.length > 1 || f.risk === 'low'
      // The product gets no worse by the release, and holding it back corrects nothing.
      // Whoever has sent the work back for it has seen that it was not so.
      const old = !!from && f.old && !still
      // Harm that has sent the work back stays harm, however rare it seems to the next tester.
      const risk = still && f.risk !== 'low' ? f.risk : !rare ? f.risk : still ? 'medium' : 'low'
      // The owner can leave something for later, but no note lets harm out. What was sent back under
      // this same note was not left by it.
      const noted = !!d.sent?.note && f.noted && risk !== 'high' && !(still && earlier.some(isUnder))
      const blocks = risk === 'high' || (!rare && f.broken)
      const stops = !old && !noted && (blocks || (!last && (still || (risk === 'medium' && !narrow))))
      // What is cut off a long text is the end, so what decided comes before the steps of the tester.
      const text = [
        f.what,
        `${wayWords()}: ${steps.map((w) => w.step.trim()).join(' ')}`,
        ...(seldom.length
          ? [
              `${say('What hardly ever happens', 'Что почти не случается')}: ${seldom.map((w) => w.step.trim()).join(' ')}`,
            ]
          : []),
        ...(old
          ? [say('It was like this before the release already.', 'Так было и до этого релиза.')]
          : []),
        ...(noted ? [leftByNote()] : []),
        `${say('How to see it', 'Как увидеть')}: ${f.how}`,
      ].join('\n  ')
      return { text, risk, ...(!stops && { stops: false }) }
    })
    // The caller keeps all of this at once.
    const rest = findings.filter((f) => f.stops === false)
    if (rest.length) queue(rest, task?.number)
    const serious = findings.filter((f) => f.stops !== false)
    one.at = commit
    if (!narrow) one.looked++
    walk.say({
      result: findings.length
        ? say('Findings: ', 'Замечаний: ') +
          findings.length +
          say(', sending it back: ', ', возвращают работу: ') +
          serious.length
        : answer.accepted
          ? say('Accepted', 'Принято')
          : say('Not accepted', 'Не принято'),
    })
    const refused = !!serious.length || (!answer.accepted && !rest.length)
    walk.answer(serves, node === 'recheck' ? !refused : refused)
    if (refused) {
      // A refusal without a reason does not replace what was found before.
      if (serious.length) {
        one.findings = serious
        one.now = [...(one.now ?? []), ...serious.map((f) => f.text)]
        // Nobody knows what was wrong, so all of it is looked at anew, and twice if it is careful.
      } else one.looked = 0
      const unnamed = say(
        'The tester did not accept it and named no reason.',
        'Проверяющий не принял работу и не назвал причину.',
      )
      return {
        careful: careful || (!!task && answer.careful),
        findings: serious.length ? serious : [{ text: unnamed }],
        // Only a tester who names something has judged what the developer says about it.
        ...(serious.length && {
          judged: { again: before.length > 0 && answer.findings.some((f) => f.again) },
        }),
      }
    }
    one.findings = []
    // The tester sees more than the plan knew. Baag keeps it, so that an interruption
    // does not lose the second look.
    const found = !!task && answer.careful && !careful
    if (found) careful = task.careful = state.open!.careful = true
    save()
    if (found) await tell([{ number: task.number, careful }])
  }
  // What was sent back stays until the release is finished. How often that was holds for the edition,
  // because the release can be checked again before the push.
  if (!task) Object.assign(one, { looked: 0, at: undefined })
  return { careful, findings: [] }
}
async function tests(
  commit: string,
  node: 'tests' | 'tests2' | 'retest',
  task?: number,
): Promise<Finding | undefined> {
  await starts(node, { task })
  const passed = (yes: boolean) => {
    walk.say({ result: yes ? say('Passed', 'Прошли') : say('Failed', 'Не прошли') })
    return walk.answer({ tests: 'pass', tests2: 'pass2', retest: 'repass' }[node], yes)
  }
  const missing = await checkout(commit)
  if (missing) {
    passed(false)
    return missing
  }
  const record = new RunRecord(walk.now!.run, s.test + '\n\n')
  const { result, gone } = await attended((stop) =>
    shell(['bash', '-c', s.test], fresh, s.minutes, '', 'check', record, stop),
  )
  await record.end(gone && '\n\n---\n\n' + gone.message)
  if (gone) throw gone
  const { code, out, err, late } = result
  if (passed(code === 0)) return
  return {
    text:
      say(
        late ? 'The tests of the product did not end in time.' : 'The tests of the product failed.',
        late ? 'Тесты продукта не закончились вовремя.' : 'Тесты продукта не прошли.',
      ) +
      ' ' +
      say(
        '`baag status` in the container shows what they printed.',
        'Их вывод показывает `baag status` в контейнере.',
      ),
    log: `${s.test}\n${tail(out + '\n' + err)}`,
  }
}

// Whether it covers every part is for the tester to say. Here it only has to be there.
function unproven(proof?: Proof[]): Finding | undefined {
  if (proof?.length && proof.every((p) => [p.claim, p.command, p.output].every((x) => x?.trim()))) return
  return {
    text: say(
      'The proof is missing. If the work is still in the folder, only the proof has to be added. For every part of the task and every finding `proof` needs an entry with text in all three fields: `claim` is what works, `command` what was run to see it, and `output` what it printed, or its exit code if it printed nothing.',
      'Нет доказательства. Если работа ещё в папке, нужно добавить только его. На каждую часть задачи и каждое замечание в `proof` нужна запись, где заполнены все три поля: `claim` — что работает, `command` — какой командой это проверено, `output` — что она вывела, или её код завершения, если она ничего не вывела.',
    ),
  }
}

// Git belongs to the keeper, so it begins the merge, and the developer edits the files.
async function conflicts() {
  if (!state.conflict || (await succeeds('merge-base', '--is-ancestor', state.conflict, 'HEAD'))) return
  await succeeds(...unhooked, 'merge', '--no-commit', '--no-ff', '--quiet', state.conflict)
}
async function build(number?: number) {
  ready()
  await stillHere('leaddo')
  // Somebody can have changed the task between two commands.
  if (state.open && (!stillAsked() || over(d.tasks.find((t) => t.number === state.open!.task)!)))
    startOver()
  const under = state.open
  if (under?.stuck)
    throw new Stop(`Task ${under.task} is not done. ${full(under.findings)}\n\nRun: baag plan`)
  // Every attempt counts, so another task cannot come in between.
  if (under && number && number !== under.task)
    throw new Stop(`Task ${under.task} is under way. Run: baag do ${under.task}`)
  number ??= under?.task
  const task = number ? d.tasks.find((t) => t.number === number) : nextTask()
  if (!task) {
    if (number) throw new Stop('There is no task ' + number)
    // The release can be published already, and then nothing begins here.
    if (!waiting().length) return 'No task is open. Run: baag finish'
    walk.come('leaddo')
    walk.answer('latetask', false)
    walk.answer('known', true)
    walk.answer('arrived', true)
    walk.answer('halfway', false)
    walk.answer('ready', false)
    return 'Every open task waits for another one. Run: baag plan'
  }
  if (task.state === 'done' || task.state === 'dropped')
    throw new Stop(`Task ${task.number} is ${task.state}`)
  const early = (task.after ?? []).find((n) => d.tasks.find((t) => t.number === n)?.state !== 'done')
  if (early) throw new Stop(`Task ${task.number} comes after task ${early}`)
  walk.come('leaddo')
  walk.answer('latetask', false)
  walk.answer('known', true)
  walk.answer('arrived', true)
  // It can have been done or dropped before, also in the memory of an earlier container.
  if (!state.open) beginAnew(task.number)
  const now = (state.open ??= { task: task.number, attempts: 0, findings: [] })
  Object.assign(now, { rev: task.rev, asked: askedOf(task) })
  if (now.careful) task.careful = true
  // New work has to be accepted, checked, pushed and published like the first, also without a new plan.
  for (const name of ['pushed', 'checked', 'nothing'] as const) delete state[name]
  const within = (commit: string) => succeeds('merge-base', '--is-ancestor', state.conflict!, commit)
  if (state.conflict && (await within(state.accepted))) delete state.conflict
  save()
  const { changes } = await baag.changes()
  const items = changes.filter(({ item }) => task.items.includes(item.id))
  const rest = await description()
  const input =
    data('The task', { number: task.number, title: task.title, text: task.text }) +
    data('The approved text of its items', items)
  // Only a person or a program can tell whether another commit is a choice or a leftover.
  const old = () =>
    now.outdated
      ? data(
          'Submodules that are not up to date',
          `The commit that the product names could not be fetched, so the copy of the developer had an earlier or another one:\n\n${now.outdated}\n\nCommitting the folder as it is puts that commit into the product. That is right only if the task needs it.`,
        )
      : ''
  const rejected = async (findings: Finding[], judged?: { again: boolean }) => {
    // First, because work of an earlier version is known only by the findings that are replaced here.
    const one = seenOf(task)
    now.attempts++
    now.findings = findings
    // Whoever corrects it next sees which causes have not held.
    const wrong = judged?.again ? (now.causes ?? []) : []
    const named = wrong.map((c) => `\n  ${causeWords} "${c.finding}": ${c.cause}`)
    one.past.push(told(findings) + named.join(''))
    // Failed tests say nothing about them, so the next check still needs them.
    if (judged) delete now.causes
    // One new plan can make it simpler. After that only the owner can go on.
    if (now.attempts === attempts) {
      if (known(task, moved).some((k) => k.failed)) state.ask = true
      one.failed++
    }
    delete now.built
    await found(findings, task.number)
    walk.answer('third', now.attempts >= attempts)
  }
  if (now.attempts < attempts && !walk.answer('halfway', !!now.built)) walk.answer('ready', true)
  while (now.attempts < attempts) {
    if (!now.built) {
      await commitWorks().catch((e) => {
        walk.answer('git', false)
        throw e
      })
      walk.answer('git', true)
      const status = submodules(tree) ? await git('submodule', 'status').catch(() => '') : ''
      const lines = status.split('\n').filter((l) => l.startsWith('+'))
      // Once an attempt has committed the folder, Git sees no difference any more.
      if (lines.length) now.outdated = lines.join('\n')
      await tellOwn({ number: task.number, state: 'working', ...(now.careful && { careful: true }) })
      const begin = async (p: Program) => {
        // One task has one author, so that the other program can check it.
        const same = now.author === p.program
        await back(same ? 'HEAD' : state.accepted)
        if (!same) beginAnew(task.number)
        await conflicts()
        now.author = p.program
        save()
      }
      const prompt =
        role('developer') +
        input +
        (state.conflict
          ? data(
              'A merge is under way',
              `The branch ${s.branch} of the product has moved on and is merged into this folder. Files with conflicts have the marks of Git in them. Resolve all of them so that both sides keep what they mean. \`git diff --name-only --diff-filter=U\` lists the files. The merge is committed for you.`,
            )
          : '') +
        (now.findings.length ? data('What a check has found', full(now.findings)) : '') +
        pastOf(known(task)) +
        data(
          'The tests of the product',
          `${s.test}\n\nAll of them run after your answer. If they fail, the task comes back.`,
        ) +
        old() +
        rest
      // Whoever has begun the task goes on with it.
      const order = s.roles.developer.toSorted(
        (a, b) => Number(b.program === now.author) - Number(a.program === now.author),
      )
      const { answer } = await work<{ done: boolean; answer: string; causes?: Cause[]; proof?: Proof[] }>(
        'build',
        order,
        task.number,
        prompt,
        object({
          done: { type: 'boolean' },
          answer: text,
          causes: list(object({ finding: text, cause: text, rule: text, covers: text })),
          proof: list(object({ claim: text, command: text, output: text })),
        }),
        begin,
      )
      if (!walk.answer('able', answer.done)) {
        walk.say({ result: say('It cannot be done like this', 'Так задачу не сделать') })
        now.findings = [
          {
            text:
              say('The developer could not finish it: ', 'Разработчик не смог закончить: ') +
              answer.answer,
          },
        ]
        now.stuck = true
        seenOf(task).past.push(told(now.findings))
        await found(now.findings, task.number)
        await tellOwn({ number: task.number, state: 'planned', note: answer.answer.slice(0, 4000) })
        return `Task ${task.number} is not done. The developer says:\n\n${answer.answer}\n\nThe tech lead has to change the tasks. Run: baag plan`
      }
      now.causes = [...(now.causes ?? []), ...(answer.causes ?? [])]
      try {
        await git('add', '-A')
        if (
          !(await succeeds('diff', '--cached', '--quiet')) ||
          existsSync(resolve(tree, await git('rev-parse', '--git-path', 'MERGE_HEAD')))
        )
          await keep('-m', task.title, '-m', `Baag ${d.name}, task ${task.number}`)
        walk.answer('took', true)
      } catch (e) {
        walk.answer('took', false)
        const text = say('Git cannot take the files of the task.', 'Git не может принять файлы задачи.')
        await rejected([{ text, log: tail((e as Error).message, 2000) }])
        continue
      }
      const missing = unproven(answer.proof)
      if (!walk.answer('proven', !missing) && missing) {
        await rejected([missing])
        continue
      }
      now.built = await head()
      now.proof = answer.proof?.map((p) => ({ ...p, output: tail(p.output, 2000) }))
      save()
    }
    await tellOwn({ number: task.number, state: 'checking' })
    // Work that was built before the branch has moved on does not have it. The next task merges it.
    const merged = !!state.conflict && (await within(now.built))
    const result = await judge(
      s.roles.tester.filter((p) => p.program !== now.author),
      () =>
        input +
        data(
          'The change',
          `git diff ${state.accepted} ${now.built}\n\nAll tests have just passed on exactly this version, so do not run all of them again: ${s.test}`,
        ) +
        (merged
          ? data(
              'Merged from the branch',
              `The change also has what others did in ${s.branch}: \`git diff ${state.accepted}...${state.conflict}\`. Look there only whether both work together and whether it does what the items of the task say.`,
            )
          : '') +
        old() +
        rest,
      now.built,
      state.stood && (await untouched(state.stood, now.built)),
      task,
    )
    if (result.careful) now.careful = task.careful = true
    if (!result.findings.length) {
      // The check can take hours, and others can change the task meanwhile.
      await reads()
      if (!walk.answer('asked', stillAsked())) throw changed()
      now.passed = {
        careful: !!task.careful,
        before: state.accepted,
        ...(merged && { conflict: state.conflict }),
      }
      state.accepted = now.built
      if (merged) delete state.conflict
      save()
      walk.enter('ok', { task: task.number })
      await settle()
      walk.answer('left', waiting().length > 0)
      return `Task ${task.number} is accepted.\n\n${overview()}`
    }
    await rejected(result.findings, result.judged)
  }
  const note = full(now.findings)
  await tellOwn({
    number: task.number,
    state: 'planned',
    note: tail(told(now.findings), 4000),
    ...(now.careful && { careful: true }),
  })
  return `Task ${task.number} was not accepted ${attempts} times. The last findings:\n\n${note}\n\nThe tech lead has to change the tasks. Run: baag plan`
}

// Nobody builds anything more if it is sent back now: it is the third time, or no plan is left.
const lastReturn = () => seenOf().failed + 1 >= attempts || state.plans >= plans
const leftByNote = () =>
  say('The note of the owner leaves it as it is for now.', 'По заметке владельца пока остаётся так.')
// The release goes out with these findings, so nobody sends it back for them once more. What an
// earlier note has left is open again, because the owner can ask for it now.
async function reported(origin?: string) {
  const { findings = [] } = await baag.development()
  const known = findings.filter(
    (f) =>
      f.stops === false &&
      f.edition === d.edition &&
      !(f.text.includes('\n  ' + leftByNote()) && f.time && d.sent && f.time < d.sent.time),
  )
  return known.length
    ? data(
        'In the report of the release already',
        `Whoever found these has judged that they do not block, so the release goes out with them, and the owner reads them. Do not name them again. Only if you see that one of them does block, name it: it does harm, or something that the release promises does not work in ordinary use. What the note of the owner asks to correct is to be named all the same.${origin ? ' What was wrong before the release already does not block, also if it does harm.' : ''}\n\n${known.map((f) => `- ${f.level ? f.level + ': ' : ''}${f.text}`).join('\n')}`,
      )
    : ''
}
// The whole release was not accepted. After the third time only the owner can go on.
function sentBack(findings: Finding[], small = false) {
  const one = seenOf()
  one.past.push(told(findings))
  // The one time for something that does not block takes no attempt away from what does.
  if (small) state.spared = told(findings)
  else if (++one.failed >= attempts) state.ask = true
}
// The tech lead has looked again at what did not block. Whether it is there now or only in the report,
// the next check must not send the release back for it once more.
function settles() {
  const one = state.seen?.[0]
  if (!one || !state.spared) return
  one.findings = one.findings.filter((f) => !says(state.spared!, f.text))
  // Without anything to correct the next check is one of the whole release.
  if (!one.findings.length) one.looked = 0
  save()
}
const notAccepted = (missing: string) =>
  say('Accepting the release: ', 'Приёмка релиза: ') +
  (missing.trim() || say('no reason was given', 'причина не названа'))
// The next check of the whole release begins with it, like with what a tester has found.
function sentBackByLead(missing: Finding[], small = false) {
  sentBack(missing, small)
  const one = seenOf()
  one.findings = [...one.findings, ...missing]
  one.now = [...(one.now ?? []), ...missing.map((f) => f.text)]
}
// The return counts and gets its reason once Baag has the tasks, also after an interruption.
function completes() {
  const { returned } = state
  if (!returned) return
  delete state.returned
  if (returned.tasks.every((n) => d.tasks.some((t) => t.number === n))) {
    const missing = [{ text: notAccepted(returned.missing) }]
    sentBackByLead(missing, returned.small)
    queue(missing)
    for (const name of ['checked', 'nothing'] as const) delete state[name]
  }
  save()
}
// The tech lead looks at all tasks together. Answers with what comes next, if something is missing.
// It is the version that is published, already with what others have changed in the branch.
async function approve(
  base: string,
  commit: string,
  parts: string,
  before: string,
): Promise<string | undefined> {
  let wrong = ''
  for (let i = 0; i < rounds; i++) {
    const { answer } = await work<Acceptance>(
      'accept',
      s.roles.techlead,
      undefined,
      role('accept') +
        data('The release', {
          name: d.name,
          product: d.project.name,
          'note of the owner': d.sent?.note,
        }) +
        data(
          'What had to be built',
          `The file ${changesFile} has every change with its full text, and a changed item also as it was \`before\`.`,
        ) +
        data('The tasks', d.tasks) +
        pastOf() +
        (await reported(before || state.mixed ? undefined : base)) +
        data(
          'All that was built',
          `git diff ${base} ${commit}\n\nThis command tests the product. It has not run on exactly this version yet, and it does after your answer: ${s.test}${before}`,
        ) +
        (await description()) +
        (wrong && data('Your last answer could not be used', wrong)),
      acceptance,
      async () => void (await checkout(commit)),
      fresh,
    )
    // It looks for a long time. An answer about other tasks than the present ones says nothing.
    const now = hears(await baag.development())
    walk.answer('lasting', isSame(now))
    await unchanged(now)
    // Whoever names something that is missing has not accepted it, whatever else the answer says.
    const { accepted, tasks } = answer
    const lacks = answer.missing.trim() || tasks.map((t) => t.title).join(', ')
    if (accepted && !lacks && !tasks.length && !answer.blocks) {
      accepting = parts
      settles()
      walk.say({ result: say('Accepted', 'Принято') })
      walk.answer('clear', true)
      walk.answer('fit', true)
      return
    }
    // What does not block sends it back only once, and not the last time, like with the tester.
    if (lacks && !answer.blocks && (state.spared || lastReturn())) {
      accepting = parts
      queue([{ text: notAccepted(lacks), risk: 'medium', stops: false }])
      settles()
      save()
      walk.say({ result: say('Accepted, with findings in the report', 'Принято, замечания в отчёте') })
      walk.answer('clear', true)
      walk.answer('fit', true)
      await tellFindings()
      return
    }
    // This is a return of the whole release, like one of the tester. After the third one only
    // the owner can go on, so nobody builds these tasks any more. Nobody does either without a
    // plan left, because new tasks are a plan too.
    const last = state.plans >= plans
    if (last || (!accepted && answer.missing.trim() && seenOf().failed + 1 >= attempts)) {
      const missing = [{ text: notAccepted(lacks) }]
      walk.say({ result: say('Not accepted', 'Не принято') })
      walk.answer('clear', true)
      walk.answer('fit', false)
      walk.answer('enough', true)
      sentBackByLead(missing)
      state.wrong = missing
      await found(missing)
      return `The release as a whole was not accepted:\n\n${full(missing)}\n\n${state.ask ? 'The tech lead has to ask the owner.' : 'The limit of plans is used up.'} Run: baag plan`
    }
    // They were paid for.
    state.plans++
    save()
    wrong = await more(answer)
    if (wrong) {
      // The next look is a new conversation and has to decide about this too.
      if (lacks) wrong += '\n\n' + JSON.stringify({ missing: answer.missing, tasks }, null, 2)
      walk.say({ result: say('The answer could not be used', 'Ответ не подошёл') })
      walk.answer('clear', false)
      walk.answer('unclear', i + 1 >= rounds)
      continue
    }
    walk.say({ result: say('New tasks: ', 'Новых задач: ') + answer.tasks.length })
    walk.answer('clear', true)
    walk.answer('fit', false)
    walk.answer('enough', false)
    completes()
    await tellFindings()
    return `The tech lead has not accepted the release:\n\n${answer.missing}\n\n${overview()}`
  }
  walk.end({ state: 'failed', result: say('The answer could not be used', 'Ответ не подошёл') })
  throw new Stop(
    `The tech lead could not accept the release. ${wrong.split('\n')[0]}\n\nRun: baag finish`,
  )
}
// Writes the tasks of the tech lead, or says why they cannot be used.
async function more({ accepted, tasks, missing, blocks }: Acceptance) {
  if (accepted && blocks && !tasks.length && !missing.trim())
    return say(
      'It says `accepted: true` and `blocks: true`. If something blocks, answer with `accepted: false` and say in `missing` what it is.',
      'В нём `accepted: true` и `blocks: true`. Если что-то блокирует, нужен `accepted: false`, а в `missing` надо сказать, что именно.',
    )
  if (accepted)
    return say(
      'It says `accepted: true` and also names something that is missing or a task. If something is missing, answer with `accepted: false`. If nothing is, `missing` and `tasks` have to be empty.',
      'В нём `accepted: true` и при этом названо, чего не хватает, или есть задача. Если чего-то не хватает, нужен `accepted: false`. Если всё есть, `missing` и `tasks` должны быть пустыми.',
    )
  if (!tasks.length || !missing.trim())
    return say(
      'If the release is not accepted, `missing` and at least one task are needed.',
      'Если релиз не принят, нужны `missing` и хотя бы одна задача.',
    )
  const vague = tasks.find((t) => !t.items.length)
  if (vague)
    return say(
      `Task ${vague.number} names no item. \`items\` needs at least one ID of what it is about.`,
      `Задача ${vague.number} не называет ни одного пункта. В \`items\` нужен хотя бы один ID того, о чём она.`,
    )
  const old = tasks.find((t) => d.tasks.some((o) => o.number === t.number))
  if (old)
    return say(
      `There is a task ${old.number} already. Use a new number.`,
      `Задача ${old.number} уже есть. Нужен новый номер.`,
    )
  const why = check(
    tasks,
    d.tasks.filter((t) => t.state === 'done'),
  )
  if (why) return why
  state.returned = { missing, tasks: tasks.map((t) => t.number), ...(!blocks && { small: true }) }
  save()
  try {
    await tell(asRead(tasks.map((t) => ({ ...t, state: 'planned' as const }))))
  } catch (e) {
    if (!(e instanceof Refused)) throw e
    delete state.returned
    save()
    // Somebody else can have taken the number at this moment.
    await unchanged(hears(await baag.development()))
    return e.message
  }
  return ''
}
// The push has arrived, but the command in `publish` has not finished, and what the check rests on
// is no longer the same. So the commit is checked again before the product changes.
function checkedStill() {
  const ended = !s.publish || state.published === state.pushed
  if (!state.pushed || (ended && madeFor(state, d)) || state.checked?.basis === basisOf()) return
  // An earlier container has not kept it.
  state.out ??= state.pushed
  state.due = dueOf(state)
  for (const name of ['pushed', 'checked'] as const) delete state[name]
  save()
}
// The container has done its part, and the product has to name the release now.
async function waitsNow() {
  // Without the memory it is where the branch was found.
  const at = state.pushed ?? state.stood
  const note = at && say('Published as ', 'Опубликован как ') + at.slice(0, 12)
  await step(say(waitingWords.en, waitingWords.ru), { note }).catch(async (e) => {
    if (!(e instanceof Refused)) throw e
    // An earlier Baag knows only this word for it.
    await step(waitingWords.old, { note })
  })
}
// Whether a commit of the branch has work of this release, from an earlier push.
const hasWork = async (commit: string) =>
  (!!state.out && (await succeeds('merge-base', '--is-ancestor', state.out, commit))) ||
  !!(await sendings(d, s).named(commit))
// The last commit of the branch below this one, if the branch has nothing of the release yet.
async function untouched(branch: string, commit: string) {
  if (state.mixed || (await hasWork(branch))) return
  const base = await git('merge-base', branch, commit).catch(() => '')
  return base || undefined
}
async function finish(): Promise<string> {
  ready()
  if (waiting().length || (!d.tasks.length && !state.nothing))
    throw new Stop('Not every task is done. ' + overview())
  if (d.uncovered.length) throw new Stop('No task covers ' + d.uncovered.join(', ') + '. Run: baag plan')
  walk.come('leadfin')
  write(changesFile, (await baag.changes()).changes, 0o644)
  for (let i = 0; i < tries || state.pushed; i++) {
    checkedStill()
    if (!state.pushed) {
      const at = await stands().catch((e) => {
        if (e instanceof Spent) {
          walk.answer('there', false)
          walk.answer('server', true)
          walk.answer('stays', false)
        }
        throw e
      })
      // The connection or the command ended between an earlier push and its answer.
      checkedStill()
      if (at.unanswered && !state.pushed) {
        walk.answer('there', false)
        walk.answer('server', false)
        throw unanswered(at)
      }
      // It can have been the first look after the sending, and then there may be nothing left of it.
      ready()
      if (walk.answer('there', !!state.pushed)) continue
      walk.answer('server', true)
      walk.answer('stays', true)
      await back(state.accepted)
      const base = at.now
      // The same parts, put together once more, would be another commit. If the push was
      // refused, the one that was checked is published and nobody pays for it again. That holds
      // only for the same work, the same tasks and the same settings.
      const basis = basisOf()
      const { checked } = state
      const known =
        checked?.base === base &&
        checked.accepted === state.accepted &&
        checked.basis === basis &&
        checked
      const { expected } = sendings(d, s)
      // One that an earlier container has checked can lack the mark.
      const again = known && (await expected(known.commit)) && known
      const before = (await hasWork(base))
        ? `\n\nThe branch has earlier work of ${d.name} already, so this shows only what was added since, and that can be nothing. Compare the whole folder with the description.`
        : ''
      if (walk.answer('before', !!again) && again) await back(again.commit)
      else {
        walk.enter('merge')
        const merged = await git(...unhooked, 'merge', '--no-edit', '--no-verify', '--quiet', base).then(
          () => undefined,
          (e: Error) => e,
        )
        if (!walk.answer('joined', !merged)) {
          const files = await git('diff', '--name-only', '--diff-filter=U')
          await back(state.accepted)
          if (!walk.answer('clash', !!files)) throw merged
          const list = files.replaceAll('\n', ', ')
          const text = say(
            `The branch ${s.branch} has moved on, and merging origin/${s.branch} into the release conflicts in: ${list}. The next task finds the conflicts in these files and has to resolve them.`,
            `Ветка ${s.branch} ушла вперёд, и слияние origin/${s.branch} с релизом конфликтует в файлах: ${list}. Следующая задача найдёт конфликты в этих файлах и должна их разрешить.`,
          )
          state.wrong = [{ text }]
          state.conflict = base
          await found(state.wrong)
          return text + '\n\nRun: baag plan'
        }
        // Before the container writes its own files, because a new sending changes only these.
        // The note of the owner also says what may be missing.
        const note = d.sent?.note ? ' ' + digest(d.sent.note) : ''
        const parts = `${await git('rev-parse', 'HEAD^{tree}')} ${basis}${note}`
        walk.enter('stamp')
        const way = await ownFiles(base)
        if (!walk.answer('files', !way) && way) {
          await back(state.accepted)
          state.wrong = [way]
          await found(state.wrong)
          return way.text + '\n\nRun: baag plan'
        }
        if (!(await succeeds('diff', '--cached', '--quiet')))
          await keep('-m', `Name ${d.name} in the version manifest`)
        // An earlier container did not forget it when a task came after that plan.
        // And such a task can be dropped again after its work was accepted.
        const nothing =
          !!state.nothing && (await succeeds('merge-base', '--is-ancestor', state.accepted, base))
        if (!walk.answer('seen', nothing || state.approved === parts)) {
          const more = await approve(base, await head(), parts, before)
          if (more) {
            await back(state.accepted)
            return more
          }
        } else settles()
      }
      const commit = await head()
      if (!again) {
        const only = state.authors.length === 1 && state.authors[0]
        const origin = before || state.mixed ? undefined : base
        const [report, text] = [await reported(origin), await description()]
        const { findings } = await judge(
          s.roles.tester.filter((p) => p.program !== only),
          (narrow) =>
            data(
              'The whole release',
              (narrow
                ? `An earlier check has looked at all of ${d.name} and sent it back. Tasks were built since to correct that. Check only whether it is corrected and whether what has changed since works together with the rest.`
                : `Every task of ${d.name} was checked on its own. Check now that they work together, that nothing that worked before is broken, and that every change of the description is in the product.`) +
                ` The changes with their approved text are in the file ${changesFile}.`,
            ) +
            data(
              'The change',
              `git diff ${base} ${commit}\n\nAll tests have just passed on exactly this version, so do not run all of them again: ${s.test}${before}`,
            ) +
            report +
            text,
          commit,
          origin,
        )
        if (findings.length) {
          state.wrong = findings
          sentBack(findings)
          queue(findings)
          save()
          await back(state.accepted)
          await tellFindings()
          return `The release as a whole was not accepted:\n\n${full(state.wrong)}\n\nThe tech lead has to make tasks of it. Run: baag plan`
        }
        state.checked = { commit, base, accepted: state.accepted, basis }
        delete state.wrong
        save()
        await tellFindings()
      }
      if (!(await succeeds('merge-base', '--is-ancestor', state.accepted, commit)))
        throw Error('The commit that was checked does not have all the work that was accepted')
      const refusal = await announces('ahead')
      // The check can take hours. Only what the owner still wants to have is published. Nothing
      // that waits for the network may come between this and the push.
      const now = await lastLook(isSame)
      if (!walk.answer('quick', !!now) || !now) throw tooSlow('Nothing more was pushed or published.')
      walk.answer('still', isSame(now))
      await unchanged(now)
      if (refusal) throw refusal
      // Saved first: if nobody hears how the push ends, only the branch can tell it.
      state.pushing = commit
      state.calls = s.publish ? commit : null
      save()
      // The base is in the history of the commit, so nothing is forced. The push is only refused
      // if the branch is not there any more, also if somebody has put it back.
      const refs = `refs/heads/${s.branch}`
      const lease = `--force-with-lease=${refs}:${base}`
      // One that hangs would also keep every other command waiting, and with it a block.
      const limit = { cwd: tree, timeout: s.minutes * minute }
      const push = ['push', '--quiet', lease, 'origin', `${commit}:${refs}`]
      const refused = await runsNow('push', () =>
        execute('git', push, limit).then(
          () => {
            state.pushed = state.accepted = state.stood = commit
            sentOut(commit)
            delete state.pushing
            save()
          },
          (e: Error) => e,
        ),
      )
      if (refused) {
        const at = await standing(d, s, state)
        if (walk.answer('pushed', at.arrived)) accept(at)
        else if (!walk.answer('server2', !at.unanswered)) throw unanswered(at)
        else {
          delete state.pushing
          save()
          // Somebody was faster, and the next round looks at it. Otherwise the server does not want it.
          if (!walk.answer('moved', at.now !== base || at.missing))
            throw new Stop(
              `git push to ${s.branch} was refused. Tell the person and end your turn.\n${tail(refused.message, 2000)}`,
            )
          walk.answer('five', i + 1 >= tries)
        }
        continue
      }
      walk.answer('pushed', true)
    } else if (walk.at !== 'cmd') walk.answer('there', true)
    if (walk.answer('cmd', !!s.publish && state.published !== state.pushed) && s.publish) {
      // It can be set only since the push.
      state.due = state.pushed
      save()
      const missing = await checkout(state.pushed!)
      const refusal = await announces('soon')
      // The last moment before the product changes for everybody. Nothing that waits for the network
      // may come between the last answer and the command.
      const looks = async () => {
        const at = await stands().catch((e) => {
          if (e instanceof Spent) {
            walk.answer('server3', true)
            walk.answer('quick2', true)
            walk.answer('intact', false)
          }
          throw e
        })
        if (at.unanswered) walk.answer('server3', false)
        return at
      }
      // The push alone can be enough for the product to name it. But if it names another edition or
      // another sending, the command would put the earlier one back in its place.
      const agrees = (now: Development) => isSame(now) || (isNamed(now) && planOf(now) === planOf(d))
      const now = await lastLook(agrees, looks)
      walk.answer('server3', true)
      if (!walk.answer('quick2', !!now) || !now)
        throw tooSlow(
          `The commit ${state.pushed!.slice(0, 12)} is in the branch ${s.branch} already, and only the command in \`publish\` has not begun. Nothing has to be pushed again.`,
        )
      walk.answer('intact', true)
      if (!walk.answer('agrees', agrees(now))) {
        if (!isNamed(now)) await unchanged(now)
        d = now
        throw new Stop(
          `The product names ${d.name} already, and its tasks were changed in Baag since the check. So the command in \`publish\` has not run for the commit ${state.pushed!.slice(0, 12)}: ${s.publish}. ${waiting().length ? tooLate() + ' ' : ''}Tell the person, who decides whether to run it. End your turn.`,
        )
      }
      // Then Baag takes no reports any more, and the command has to run all the same.
      if (refusal && now.state !== 'implemented') throw refusal
      if (missing) {
        walk.enter('publish')
        walk.answer('published', false)
        throw new Stop(full([missing]))
      }
      const { code, out, err } = await runsNow('publish', async () => {
        const ended = await shell(['bash', '-c', s.publish!], fresh, s.minutes)
        // Saved at once, so that an interruption does not run it a second time.
        if (ended.code === 0) {
          state.published = state.pushed
          state.due = null
          save()
        }
        return ended
      })
      if (!walk.answer('published', code === 0))
        throw new Stop(
          `Publishing failed (${s.publish}). Tell the person and end your turn.\n${tail(out + '\n' + err)}`,
        )
    }
    walk.enter('wait')
    walk.pass('reads')
    walk.end()
    // It is published whatever Baag says to that. The owner can have sent another edition meanwhile.
    for (const tells of [tellRuns, waitsNow])
      await tells().catch((e) => {
        if (!(e instanceof Refused) || e.closed) throw e
      })
    // Between the last look and the push somebody can still have written a task, or have sent
    // another edition.
    const { name } = d
    await reads()
    if (isNamed(d))
      return `${name} is implemented. ${waiting().length ? tooLate() + ' ' : ''}Nothing is in development, so end your turn.`
    if (d.state !== 'development')
      return `${name} is published. In Baag ${d.name} is ${d.state} now. Nothing is in development, so end your turn.`
    if (d.release !== state.approval.release)
      return `${name} is published, and ${d.name} is in development now. Run: baag status`
    if (!madeFor(state, d))
      return `${name} is published, but the owner has sent the release again since. Run: baag status`
    if (waiting().length) return `${name} is published. ${tooLate()}`
    return `${name} is published. Baag marks it as implemented when the product itself names it. End your turn.`
  }
  throw new Stop(`The branch ${s.branch} moves on faster than it can be checked. End your turn.`)
}
// The last look before something that cannot be taken back. An answer says how it was when the
// question was read, and on a slow line that can be long ago. So an answer that lets the work go on
// counts only for a moment, and otherwise both are asked again. One that stops it counts always.
// The server of the code needs longer, because every question opens a connection of its own.
const [soonBaag, soonCode] = [1500, 10000]
async function lastLook(agrees: (now: Development) => boolean, branch?: () => Promise<Standing>) {
  for (let i = 0; i < tries; i++) {
    const began = Date.now()
    const at = await branch?.()
    if (at?.unanswered) throw unanswered(at)
    const asked = Date.now()
    const now = hears(await baag.latest())
    const quick = Date.now() - asked <= soonBaag && asked - began <= soonCode
    if (quick || !agrees(now)) return now
  }
}
const tooSlow = (done: string) =>
  new Stop(
    `${done} Baag or the server of the product answers too slowly, so nobody knows how it is now, and nothing goes on. ${tries} tries were made, with at most ${soonBaag / 1000} seconds for Baag and ${soonCode / 1000} for the server. End your turn, and run baag finish again later. If it stays like this, tell the person.`,
  )
// Others can change the release while a command works.
const isSent = (now: Development) => now.state === 'development' && madeFor(state, now)
// The product names exactly the sending that the work here was made for.
const isNamed = (now: Development) => now.state === 'implemented' && madeFor(state, now)
const isSame = (now: Development) => isSent(now) && planOf(now) === planOf(d)
async function unchanged(now: Development) {
  if (!isSent(now)) throw new Stop(`${d.name} was changed in Baag during the check. Run: baag status`)
  if (planOf(now) === planOf(d)) return
  d = now
  await seesUnrun(true)
  throw new Stop(
    `The tasks of ${d.name} were changed in Baag during the check, so nothing more was published.\n\n${overview()}`,
  )
}
const wrong = (why: string, name: 'manifest' | 'spec' = 'manifest') =>
  new Stop(`The setting ${name} (${s[name]}) ${why}. Tell the person and end your turn.`)
function inside(name: 'manifest' | 'spec', file: string) {
  const at = resolve(tree, file)
  if (!at.startsWith(tree + sep) || at.startsWith(join(tree, '.git') + sep))
    throw wrong('has to be inside of the product', name)
}
// Known before anything is paid for.
async function filesFit() {
  const built = d.tasks.some((t) => t.state === 'done')
  const branch = branchOf(s)
  // Nothing is built yet, so the release starts from the product as it is now. The owner can
  // have corrected there what was refused here before.
  if (!built && !state.open) {
    const now = await git('rev-parse', branch)
    if (await succeeds('merge-base', '--is-ancestor', state.accepted, now)) {
      await back(now)
      state.accepted = now
      save()
    }
  }
  const files = [['manifest', s.manifest] as const, ...(s.spec ? [['spec', copied()] as const] : [])]
  // A plan begins from what was accepted, whatever a task that was given up or refused has left in
  // the folder. If there is no new plan yet, that task goes on from there.
  const start = await head()
  await back(state.accepted)
  try {
    for (const [name, file] of files) {
      inside(name, file)
      if (await succeeds('check-ignore', '--quiet', file))
        throw wrong('is ignored by Git, so it would not be published', name)
    }
    // Once something is built, a developer can correct this, and `finish` says it if nobody has.
    const way = !built && (await ownFiles(await git('rev-parse', branch)))
    if (way) throw new Stop(full([way]) + '\nTell the person and end your turn.')
  } finally {
    await back(start)
  }
}
// Without a name or with a signature that nobody can give, no work could be kept. That is
// found out before a program is paid for it.
async function commitWorks() {
  const start = await head()
  await back(start)
  try {
    await keep('--allow-empty', '-m', 'Trial')
  } catch (e) {
    throw new Stop(
      `Git refuses to commit in the container. Tell the person and end your turn.\n${tail((e as Error).message, 2000)}`,
    )
  } finally {
    await back(start)
  }
}
// Writes a file of the container into the product. A program or the owner can have put a link
// or something else there. Nothing is written through that and nothing of it is replaced.
async function put(
  file: string,
  text: (before: string | undefined) => string | Finding,
): Promise<Finding | undefined> {
  const parts = relative(tree, resolve(tree, file)).split(sep)
  const path = join(tree, ...parts)
  for (let n = 1; n <= parts.length; n++) {
    const at = lstatSync(join(tree, ...parts.slice(0, n)), { throwIfNoEntry: false })
    if (!at) break
    if (n < parts.length ? at.isDirectory() : at.isFile()) continue
    const name = parts.slice(0, n).join('/')
    return {
      text: say(
        `The container writes the file ${file} into the product. So ${name} has to be an ordinary ${n < parts.length ? 'folder' : 'file'} there, and no link.`,
        `Контейнер записывает в продукт файл ${file}. Поэтому ${name} должно быть там ${n < parts.length ? 'обычной папкой' : 'обычным файлом'}, а не ссылкой.`,
      ),
    }
  }
  const now = text(existsSync(path) ? readFileSync(path, 'utf8') : undefined)
  if (typeof now !== 'string') return now
  mkdirSync(dirname(path), { recursive: true })
  // A new file, because the old one can be the same as one outside of the product.
  const mode = lstatSync(path, { throwIfNoEntry: false })?.mode
  rmSync(path, { force: true })
  writeFileSync(path, now, { flag: 'wx', mode })
  const added = await git('add', '--force', '-A', '--', file).then(
    () => '',
    (e: Error) => e.message,
  )
  if (added || !(await git('ls-files', '--stage', '--', file)).startsWith('100'))
    return {
      text: say(
        `Git does not take the file ${file} that the container writes into the product. \`baag status\` in the container shows what it printed.`,
        `Git не принимает файл ${file}, который контейнер записывает в продукт. Его вывод показывает \`baag status\` в контейнере.`,
      ),
      ...(added && { log: tail(added, 2000) }),
    }
}
// The number is written here and by nobody else, exactly as Baag compares it.
const manifest = () =>
  put(s.manifest, (text = '{}') => {
    let known
    try {
      known = JSON.parse(text)
    } catch {}
    if (typeof known !== 'object' || !known || Array.isArray(known)) return refusals().json
    return replaced(text, {
      release: d.release,
      edition: d.edition > 1 ? d.edition : undefined,
      mark: d.mark,
      // It names an earlier build. No file can name the commit that it is in.
      ...(isCommit(known.commit) && { commit: undefined }),
    })
  })
const refusals = (): Record<NonNullable<ReturnType<typeof unreadable>> | 'filter', Finding> => ({
  filter: {
    text: say(
      `The product would not name this release: a filter of Git changes ${s.manifest} when Git stores the file or checks it out. The fields \`release\`, \`edition\` and \`mark\` have to stay as the container writes them. The file .gitattributes says which filter it is.`,
      `Продукт не назовёт этот релиз: фильтр Git меняет ${s.manifest}, когда Git сохраняет или извлекает этот файл. Поля \`release\`, \`edition\` и \`mark\` должны остаться такими, как их записывает контейнер. Какой это фильтр, указано в файле .gitattributes.`,
    ),
  },
  json: {
    text: say(
      `The container writes the number of the release into ${s.manifest}. So this file has to be a JSON object.`,
      `Контейнер записывает в ${s.manifest} номер релиза. Поэтому в этом файле должен быть объект JSON.`,
    ),
  },
  version: {
    text: say(
      `Baag does not read ${s.manifest} as it is: \`version\` has to be a text of 1 to 90 characters without control characters, or not be there.`,
      `Baag не прочитает ${s.manifest} в таком виде: \`version\` должно быть текстом от 1 до 90 символов без управляющих символов, или этого поля не должно быть.`,
    ),
  },
  size: {
    text: say(
      `Baag does not read ${s.manifest} as it is: it reads up to 16 KiB, and this file is larger when Git checks it out, with the fields of the release and an indentation of two spaces.`,
      `Baag не прочитает ${s.manifest} в таком виде: он читает до 16 КиБ, а этот файл больше, когда Git извлекает его с полями релиза и отступом в два пробела.`,
    ),
  },
})
// The approved text goes into the product with the release that was built from it. It comes
// from Baag and not from the file that the programs read, which they could have changed.
const copied = () => join(s.spec!, `R${d.release}.json`)
async function copy() {
  if (!s.spec) return
  const text = JSON.stringify(await baag.file(d.release!, d.edition), null, 2) + '\n'
  return put(copied(), () => text)
}
// Both files, as Git publishes them. `base` is the commit of the branch that is in HEAD.
async function ownFiles(base: string): Promise<Finding | undefined> {
  const { names, named, expects } = sendings(d, { ...s, folder: tree })
  const present = (now: ReturnType<typeof names>) => now?.edition === d.edition && now.mark === d.mark
  // If nothing was built on the branch, any mark of the edition will do, because Baag expects
  // each of them.
  let fits = (await head()) === base ? expects : present
  if (!fits(await named('HEAD'))) {
    const way = await manifest()
    if (way) return way
    fits = present
  }
  const way = await copy()
  if (way) return way
  // Baag reads what the product checks out, and that can be longer than what Git keeps. With a
  // file that it does not read the release would wait for ever.
  const { stdout } = await execute('git', ['cat-file', '--filters', ':./' + s.manifest], {
    cwd: tree,
    encoding: 'buffer',
    maxBuffer: 64 * 2 ** 20,
  })
  const why = unreadable(stdout)
  if (why) return refusals()[why]
  // What is published has to name the release, as Git keeps it and as it checks it out.
  if (!fits(await named(await git('write-tree'))) || !fits(names(String(stdout))))
    return refusals().filter
}

// Asked by the team lead, or by the container itself if a limit is used up.
async function block(reason: string, asked = false) {
  const known = state.impossible
  if (known && asked) {
    walk.come('agree')
    walk.answer('right', true)
    walk.end()
    await tellRuns()
  }
  if (!reason && !known)
    throw new Stop('Say why: baag block "what cannot be built and what it would take"')
  // Baag takes no findings about a release that is blocked.
  await tellFindings()
  await baag.report({
    op: 'block',
    ...about(),
    reason: (reason || known!.reason).trim().slice(0, 4000),
    ...(known?.items.length ? { items: known.items } : {}),
  })
  return `${d.name} is blocked. The owner decides now. End your turn. You get a message when it goes on.`
}

function overview() {
  const { since, sinceName = 'R' + since } = d.difference
  const mark = (t: Task) =>
    `${t.number}. [${t.state}] ${t.title}${t.after?.length ? ' (after ' + t.after.join(', ') + ')' : ''}${t.careful ? ' (checked twice)' : ''}`
  const next = state.impossible
    ? 'baag block, or baag plan "what the tech lead did not know"'
    : state.replan || (!d.tasks.length && !state.nothing) || unplanned().length || state.wrong
      ? 'baag plan'
      : state.open?.stuck || (state.open?.attempts ?? 0) >= attempts
        ? 'baag plan'
        : state.open || nextTask()
          ? 'baag do ' + (state.open?.task ?? nextTask()!.number)
          : waiting().length
            ? 'baag plan'
            : 'baag finish'
  // A command that was set only after the push can still run for it.
  const left = !!s.publish && !!state.pushed && state.published !== state.pushed
  // What came after the push is built only once the release was sent again.
  const late = away && d.tasks.some((t) => !over(t))
  return [
    `${d.name} of ${d.project.name}, ${since ? 'after ' + sinceName : 'the first release'}`,
    ...d.tasks.filter((t) => t.state !== 'dropped').map(mark),
    ...(state.failure ? [lastFailure + state.failure] : []),
    late
      ? `Next: ${d.name} is already published, so nothing new is built for it. ${another}${unrun}`
      : `Next: ${away && waits(d) && !left ? 'nothing. The product has to name the release. End your turn.' : next}`,
  ].join('\n')
}
// With the output that Baag does not get.
const status = () => overview() + (state.printed ? '\n' + lastPrinted + state.printed : '')
async function show(ids: string[]) {
  const { changes, reworked } = await baag.changes()
  const line = ({ change, item }: Change) =>
    `${change} ${item.kind} ${item.id}: ${item.title}${reworked.some((r) => r.id === item.id) ? ' (corrected by the owner)' : ''}`
  if (!ids.length)
    return changes.map(line).join('\n') + '\n\nThe full text of some of them: baag spec ID ID'
  const found = changes.filter(({ item }) => ids.includes(item.id))
  return found.length ? JSON.stringify(found, null, 1) : 'This release does not change them.'
}

const usage = `baag setup               asks for the settings of the container and checks them
baag status              the release, its tasks and what comes next
baag spec [ID ...]       what the release changes, or the full text of some items
baag plan ["note"]       the tech lead reads the code and writes or changes the tasks
baag do [number]         one task: a developer builds it, the tests run, a tester checks it
baag finish              puts everything together, checks it once more and publishes it
baag block ["reason"]    the release cannot be built as described, and the owner decides`

const lock = '\0baag ' + homedir()
// Whether another command works now. It only asks and never takes the name itself.
const busy = () =>
  new Promise<boolean>((done) => {
    const other = connect(lock, () => {
      other.destroy()
      done(true)
    }).on('error', () => done(false))
  })
// Only one command works at a time. The system gives this name to one program and takes it
// back when that ends, however it ends. No file can stay behind.
async function alone() {
  const only = createServer((asks) => asks.on('error', () => {}).destroy())
  await new Promise<void>((done, fail) => {
    only.once('error', (e: NodeJS.ErrnoException) =>
      fail(
        e.code === 'EADDRINUSE'
          ? new Stop(
              'Another baag command is still working. Wait until it has ended, and do not start a second one.',
            )
          : e,
      ),
    )
    only.listen(lock, done)
  })
  only.unref()
  process.on('exit', endAll)
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => process.exit(1))
}

const [name = '', ...args] = process.argv.slice(2)
const commands: Record<string, () => Promise<string> | string> = {
  status,
  spec: () => show(args),
  plan: () => plan(args.join(' ').trim()),
  do: () => build(args[0] ? Number(args[0]) : undefined),
  finish,
  block: () => block(args.join(' ').trim(), true),
}
if (!Object.hasOwn(commands, name)) console.log(usage)
else
  try {
    const works = name !== 'status' && name !== 'spec'
    if (works) {
      await alone()
      dropRecords()
    }
    process.chdir(homedir())
    if (works) close(s.folder)
    const secrets = works && name !== 'block' ? exposed(s.folder) : []
    if (secrets.length)
      throw new Stop(
        `The programs could read a secret in the settings of Git, so nothing was started:\n${secrets.join('\n')}\nOnly the person can change that. ${keepSecrets}`,
      )
    await open(works, name !== 'block')
    const answer = await commands[name]()
    walk.end()
    await tellRuns().catch(() => {})
    console.log(answer)
  } catch (e) {
    process.exitCode = 1
    if (walk.now) {
      const result = walk.now.result ?? say('It stopped here', 'Здесь остановилось')
      walk.end({ state: 'failed', result })
    }
    // Also what has ended before.
    if (walk.news.size) await tellRuns().catch(() => {})
    console.log(await said(e as Error))
  }
async function said(e: Error) {
  try {
    if (e instanceof Spent) return [e.message, e.log, await block(e.message)].filter(Boolean).join('\n\n')
    if (e instanceof Refused) {
      // The product can name the release while the command is still at work.
      const now = await baag.first()
      if (now.release && now.state !== 'development') return nothingNow(now)
    }
  } catch (other) {
    return `It did not work: ${e.message}\n${(other as Error).message}`
  }
  return e instanceof Stop ? e.message : 'It did not work: ' + (e.stack ?? e)
}
