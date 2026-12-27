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
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import {
  type Approval,
  Baag,
  type Change,
  type Development,
  keyOf,
  left,
  openFile,
  type Name,
  type Program,
  published,
  read,
  Refused,
  settings,
  type Settings,
  stateFile,
  type Task,
  write,
  undone,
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
import { isCommit, unreadable } from './manifest.ts'
import { ask, dropRecords, endAll, keepRecord, rests, restsUntil, shell } from './programs.ts'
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
const tree = openFile('tree')
const fresh = openFile('check')
const file = stateFile('work.json')
const changesFile = openFile('changes.json')

type Untold = { intent: string; task?: number; risk?: Risk; stops?: false; text: string }
type Proof = { claim: string; command: string; output: string }
type Seen = {
  items: string[]
  // How often somebody has looked at all of it, and the commit of the last check.
  looked: number
  at?: string
  // What was sent back last and is not corrected yet.
  findings: Finding[]
  // All that was ever sent back, in its order. Whoever plans or builds it again sees the pattern
  // and not only the last case.
  past: string[]
  // How often the tech lead has planned it again, or the whole release was sent back.
  failed: number
}
type State = {
  // The approval that the work here belongs to.
  approval: Approval
  // The release, its edition, and when the owner sent it.
  key: string
  // The last commit of the release whose work was accepted.
  accepted: string
  // The tech lead has not planned yet since the release was sent.
  replan?: boolean
  // The release was sent, and nobody has looked yet at what the branch has done to it since.
  look?: boolean
  // The tech lead has looked and there is nothing to build, such as after a transfer.
  nothing?: boolean
  plans: number
  // Programs that were started, and those since the last answer.
  runs?: number
  silent?: number
  impossible?: { reason: string; items: string[] }
  // The task under way. Its commits lie on top of `accepted`.
  open?: {
    task: number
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
    // The developer could not do it.
    stuck?: boolean
    // It is accepted and lies in `accepted`. Baag may not know yet.
    passed?: { careful: boolean }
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
  // Why the last plan could not be used.
  unusable?: string
  authors: Name[]
  // The commit of all tasks that the tech lead has accepted.
  approved?: string
  // What was here when the release was sent, until its first command has shown that.
  begun?: 'new' | 'again'
  // The scheme that Baag has, by its digest.
  scheme?: string
  // The finished commit that was accepted, and the commit of the branch in it.
  checked?: { commit: string; base: string }
  pushed?: string
  published?: boolean
}
// What the team lead has to know. It is no fault of the command.
class Stop extends Error {}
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
  const text = readFileSync(join(import.meta.dirname, 'roles', name + '.md'), 'utf8')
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
// The attempt is the one that this command began with, whatever happened in Baag since.
const about = () => ({
  release: d.release!,
  edition: d.edition,
  ...(d.attempt ? { attempt: Number(state.key.split('.')[2]) } : {}),
})
const save = () => write(file, state)
// Baag understood and refused. That is no reason to stop, because it only shows what is sent
// here, unless the release is not in the work any more.
async function onlyShown(e: unknown) {
  if (!(e instanceof Refused)) throw e
  const now = await baag.development()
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
const earlier: Record<string, { step: string; role?: string }> = {
  planning: { step: 'plan', role: 'techlead' },
  question: { step: 'plan', role: 'techlead' },
  build: { step: 'build', role: 'developer' },
  tests: { step: 'check' },
  retest: { step: 'check' },
  check: { step: 'check', role: 'tester' },
  second: { step: 'check', role: 'tester' },
  recheck: { step: 'check', role: 'tester' },
  recheckall: { step: 'check', role: 'tester' },
  checkall: { step: 'check', role: 'tester' },
  accept: { step: 'check', role: 'techlead' },
}
async function tellRuns() {
  const runs = [...walk.news.values()].map(({ went, ...r }): Run => {
    const ended = r.state === 'done' || r.state === 'failed'
    return { ...r, ...(ended && went?.length ? { went: went.slice(-100) } : {}) }
  })
  walk.news.clear()
  // The tests look which steps of the description were taken.
  if (process.env.BAAG_FLOW)
    for (const { went } of runs)
      if (went) appendFileSync(process.env.BAAG_FLOW, went.map((w) => w + '\n').join(''))
  if (shows)
    for (let i = 0; i < runs.length; i += 50)
      await baag.report({ op: 'runs', ...about(), runs: runs.slice(i, i + 50) }).catch(onlyShown)
}
// A step that takes its time, so Baag hears of it at once and then again and again.
async function starts(node: string, more: Pick<Run, 'task' | 'program'> = {}) {
  walk.enter(node, more)
  await goesOn()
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
async function tellScheme() {
  const names = { branch: s.branch, minutes: s.minutes }
  const send = async (described?: After) => {
    const now = scheme(d.project.language, names, described)
    const digest = createHash('sha256').update(JSON.stringify(now)).digest('hex')
    if (state.scheme === digest) return
    await baag.report({ op: 'scheme', ...about(), ...now })
    state.scheme = digest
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
  // Only one command works, so these are left over from one that was killed.
  const left = (d.open ?? []).filter(({ run }) => run.startsWith('roam-'))
  if (!left.length || !shows) return
  const result = say('Interrupted', 'Прервано')
  const runs = left.slice(0, 50).map(({ run }) => ({ run, state: 'failed', result }))
  await baag.report({ op: 'runs', ...about(), runs }).catch(onlyShown)
}
async function tell(tasks: (Partial<Omit<Task, 'careful'>> & { number: number; careful?: boolean })[]) {
  const { uncovered } = await baag.report({ op: 'tasks', ...about(), tasks })
  d = await baag.development()
  return uncovered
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

async function remembered() {
  const known = read<State>(file)
  const before = known as { release?: number } | undefined
  if (!known || known.approval || before?.release !== d.release) return known
  const { release, ...rest } = known as State & { release: number }
  const key = release + '.' + known.key
  const approval = await baag.earlier(key, d)
  if (!approval) return known
  const now = { ...rest, approval, key }
  write(file, now)
  return now
}
// Reads the release and prepares the copy of the product for it. Only a command that goes on
// with the work needs the branch of the product for that. A block has to reach the owner also
// if the server does not answer, and the next command looks then.
async function open(works: boolean, goes: boolean) {
  d = await baag.development()
  const known = await remembered()
  if (!d.release || d.state !== 'development') {
    const ended = `${d.release ? d.name + ' is ' + d.state : 'There is no release'}. Nothing is in development, so end your turn.`
    // The reason of a block sends the owner here for what the programs have printed.
    const last =
      d.state === 'blocked' &&
      known?.approval?.release === d.release &&
      known.approval.project === d.project.id
        ? known
        : undefined
    throw new Stop(
      [
        ended,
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
  await unlock(
    s.folder,
    'config',
    'packed-refs',
    'refs/heads/' + branch,
    'refs/remotes/origin/' + s.branch,
  )
  // The work of another project, or of a lost approval with the same number, must not get
  // into this release. It stays in the clone under a name of its own.
  const same = known?.key === key && known.approval?.project === d.project.id
  const has = (commit: string) =>
    execute('git', ['cat-file', '-e', commit + '^{commit}'], { cwd: s.folder }).then(
      () => true,
      () => false,
    )
  if (known && (await has(known.accepted)) && (same || (await baag.follows(known.approval, d)))) {
    state = known
    if (works) {
      calm('build')
      calm('check')
    }
    // The copy is only a place to work. What was committed is in the clone.
    if (works && (!gitFolder(s.folder, tree) || !existsSync(join(tree, '.git')))) {
      const from = state.open?.built ?? state.accepted
      await folder(s.folder, tree, '-B', branch, tree, (await has(from)) ? from : state.accepted)
    } else if (works) take(s.folder, tree)
  } else {
    const approval = await baag.approval(d)
    await execute('git', ['fetch', '--quiet', 'origin', s.branch], { cwd: s.folder })
    await aside(branch)
    await folder(s.folder, tree, '-B', branch, tree, 'origin/' + s.branch)
    const accepted = await head()
    state = { approval, key, accepted, begun: 'new', replan: true, plans: 0, authors: [] }
    state.look = true
    save()
  }
  if (state.key !== key) {
    const { accepted, authors, open, untold, printed, seen, scheme, approved } = state
    const same = state.approval.edition === d.edition
    // The same edition without a word of the owner: a task that is built and waits for its
    // check goes on there. Anything else is a matter for the tech lead.
    const goesOn = same && !d.sent?.note && !state.replan && open?.built
    state = {
      approval: same ? state.approval : await baag.approval(d),
      key,
      accepted,
      look: true,
      begun: 'again',
      plans: 0,
      authors,
      printed,
      scheme,
      // The tech lead has compared it with the text of this edition only.
      ...(same && { approved }),
      // The owner has decided, so everything is counted anew. What was wrong is still known.
      seen: Object.fromEntries(
        Object.entries(seen ?? {}).map(([n, one]) => [
          n,
          { ...one, looked: 0, at: undefined, failed: 0 },
        ]),
      ),
      ...(same && { untold }),
      ...(goesOn ? { open } : { replan: true }),
    }
    save()
  }
  away = left(state, d, s) || (await published(d, s, true))
  if (!works) return
  await unlock(tree, 'index', 'HEAD', 'ORIG_HEAD')
  if (goes) await tellScheme()
  const begun = goes && state.begun
  if (begun) {
    walk.begin('dev')
    walk.enter('dev')
    if (!walk.answer('had', begun === 'again')) walk.enter('fresh')
  }
  await settle()
  const look = goes && state.look
  const undid = look && (await startsAgain())
  if (begun) delete state.begun
  if (look && begun === 'again') {
    if (walk.answer('undone', !!undid)) walk.enter('reopen')
    else walk.answer('same', !!state.open?.built && !state.replan)
  }
  const undoes = async (t: Task) =>
    !!undid && isCommit(t.version) && (await succeeds('merge-base', '--is-ancestor', t.version!, undid))
  // A task is done only if its work is here. A new volume does not have it.
  const lost: Task[] = []
  for (const t of d.tasks)
    if (
      t.state === 'done' &&
      ((await undoes(t)) ||
        !(
          isCommit(t.version) &&
          (await succeeds('merge-base', '--is-ancestor', t.version!, state.accepted))
        ))
    )
      lost.push(t)
  if (lost.length)
    await tell(
      lost.map(({ number }) => ({
        number,
        state: 'planned',
        note: undid
          ? say(
              `The branch ${s.branch} has undone the published release, so its work can be missing in the product.`,
              `В ветке ${s.branch} опубликованный релиз отменили, поэтому её результата может не быть в продукте.`,
            )
          : say(
              'Its work is not in this copy of the product any more.',
              'Её результата больше нет в этой копии продукта.',
            ),
      })),
    )
  if (look) {
    delete state.look
    save()
  }
}
// The release was sent, so it goes on from what the branch has now. Work that was published
// and then undone there would look as if it was still in the product, until the branch is
// merged at the end and takes it out. Answers with the commit that was undone, if there is one.
async function startsAgain() {
  // Git looks for the history of this file.
  inside('manifest', s.manifest)
  await git('fetch', '--quiet', 'origin', s.branch)
  const now = await git('rev-parse', 'origin/' + s.branch)
  const within = (commit: string) => succeeds('merge-base', '--is-ancestor', state.accepted, commit)
  const undid = await undone(d, s, state.accepted)
  const stale = !!undid && (undid.stale || (await within(undid.commit)))
  if (state.accepted !== now && (stale || (!state.open && (await within(now))))) {
    await aside('baag/release-' + d.release)
    await back(now)
    state.accepted = now
  }
  // Something else came into the branch meanwhile. The next task merges it, so that nobody
  // builds it once more or builds on something that is no longer so.
  if (!undid && !(await succeeds('merge-base', '--is-ancestor', now, state.accepted)))
    state.conflict = now
  if (stale) {
    delete state.open
    state.replan = true
  }
  save()
  return undid?.commit
}
// The copy is told first and Baag second, so an interruption never leaves a task that is
// done there and missing here.
async function settle() {
  await tellFindings()
  const now = state.open
  if (!now?.passed) return
  await tell([
    {
      number: now.task,
      state: 'done',
      version: state.accepted,
      note: '',
      ...(now.passed.careful ? { careful: true } : {}),
    },
  ])
  delete state.open
  save()
}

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
    // Counted before it starts, so that no way to end can hide it.
    const [runs, silent] = [(state.runs ?? 0) + 1, (state.silent ?? 0) + 1]
    const about = say(`${d.name} is not finished`, `${d.name} не закончен`)
    if (walk.answer('ten', silent > fruitless))
      throw new Spent(
        say(
          `${about}: programs were started ${fruitless} times in a row and gave no answer. Often one is not signed in, or its account does not allow it. \`baag status\` in the container says what they printed. Send the release again when they work.`,
          `${about}: программы запускались ${fruitless} раз подряд и не дали ответа. Часто в одной из них не выполнен вход или этого не позволяет её подписка. Что они вывели, показывает \`baag status\` в контейнере. Отправьте релиз снова, когда они заработают.`,
        ),
        [...failed.values()].join('\n') || state.failure,
      )
    if (walk.answer('many', runs > runsAtMost()))
      throw new Spent(
        say(
          `${about}, although programs were already started ${runs - 1} times for it. ${trouble()}`,
          `${about}, хотя программы запускались для него уже ${runs - 1} раз. ${trouble()}`,
        ),
        full(state.wrong ?? state.open?.findings ?? []),
      )
    Object.assign(state, { runs, silent })
    save()
    await begin?.(next)
    walk.say({ state: 'open', program: next.model, result: undefined })
    await goesOn()
    // Baag says when it has heard nothing for hours.
    const alive = setInterval(() => void stillAt(), 30 * minute)
    const result = await ask<T>(next, prompt, schema, cwd, s.minutes).finally(() => clearInterval(alive))
    if (cwd === tree) take(s.folder, tree)
    keepRecord(walk.now!.run, `${prompt}\n\n---\n\n${result.log ?? ''}`)
    walk.say({ tokens: result.tokens })
    if (!walk.answer('replied', 'answer' in result)) walk.answer('limited', 'limit' in result)
    if ('limit' in result) {
      // The account did not let it work.
      Object.assign(state, { runs: runs - 1, silent: silent - 1 })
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
type Acceptance = { accepted: boolean; missing: string; tasks: Plan['tasks'] }
const acceptance = object({ accepted: { type: 'boolean' }, missing: text, tasks: written })
async function plan(note: string) {
  if (state.impossible) {
    walk.come('agree')
    walk.answer('right', false)
  }
  walk.come('leadplan')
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
          'Corrected by the owner after a block',
          `A task that was done for an earlier edition does not cover these. Also undo what it built, if a correction took it back.\n\n${JSON.stringify(reworked, null, 1)}`,
        )
      : '') +
    (d.blocks.length ? data('Why the release was blocked before', d.blocks) : '') +
    (d.tasks.length ? data('The tasks so far', d.tasks) : '') +
    (state.open
      ? data(`What was found wrong with task ${state.open.task}`, full(state.open.findings))
      : '') +
    (state.wrong ? data('What was found wrong with the whole release', full(state.wrong)) : '') +
    pastOf(Object.values(state.seen ?? {})) +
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
    if (walk.answer('six', state.plans >= plans))
      throw new Spent(
        say(
          `The tech lead has planned ${d.name} ${plans} times, and it still could not be finished. ${trouble()}`,
          `Техлид планировал ${d.name} уже ${plans} раз, но закончить его не удалось. ${trouble()}`,
        ),
        full(state.wrong ?? state.open?.findings ?? []),
      )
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
    const nothing = !list.length && !finished.length && !d.uncovered.length
    if (!list.length && ((!finished.length && !nothing) || state.wrong)) {
      unusable(say('There are no tasks', 'Нет ни одной задачи'))
      continue
    }
    try {
      const uncovered = list.length ? await tell(list) : d.uncovered
      if (uncovered.length) {
        unusable(
          say(
            'No task covers these items, or the owner has corrected them since it was done: ',
            'Эти пункты не входят ни в одну задачу, или владелец исправил их после того, как она была готова: ',
          ) + uncovered.join(', '),
        )
        continue
      }
    } catch (e) {
      unusable((e as Error).message)
      continue
    }
    delete state.open
    // The open tasks are built from the start, so somebody has to look at all of it again.
    for (const [number, one] of Object.entries(state.seen ?? {}))
      if (Number(number)) Object.assign(one, { looked: 0, at: undefined })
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
    if (answer.tasks.length)
      for (const name of ['pushed', 'published', 'checked'] as const) delete state[name]
    save()
    return overview()
  }
  walk.answer('bad', true)
  throw new Stop('The tech lead gave no usable plan. ' + wrong + '\n\nRun: baag plan')
}
// What stands in the way, in the words of whoever found it last.
const trouble = () =>
  state.impossible?.reason ||
  told(state.wrong ?? []) ||
  told(state.open?.findings ?? []) ||
  state.unusable ||
  ''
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
// Nothing is built or published while the tech lead has to look at it first.
function ready() {
  if (state.impossible)
    throw new Stop('The tech lead says that it cannot be built as described. ' + overview())
  if (state.wrong)
    throw new Stop(`The release as a whole was not accepted:\n\n${full(state.wrong)}\n\nRun: baag plan`)
  if (state.replan) throw new Stop('The tasks are not planned for this release yet. Run: baag plan')
}

// The next one whose earlier tasks are done.
const waiting = () => d.tasks.filter((t) => t.state !== 'done' && t.state !== 'dropped')
const nextTask = () =>
  waiting().find((t) =>
    (t.after ?? []).every((n) => d.tasks.find((o) => o.number === n)?.state === 'done'),
  )
type Verdict = {
  accepted: boolean
  careful: boolean
  findings: {
    what: string
    way: string
    how: string
    unusual: number
    risk: Risk
    again?: boolean
  }[]
}
const finding = {
  what: text,
  way: text,
  how: text,
  unusual: { type: 'integer' },
  risk: { type: 'string', enum: ['high', 'medium', 'low'] },
}
const verdict = (more = {}) =>
  object({
    accepted: { type: 'boolean' },
    careful: { type: 'boolean' },
    findings: list(object({ ...finding, ...more })),
  })
// The items that the task does not have any more, because the tech lead has dropped or changed
// it. What is known about them goes along with them.
const moved = (number: number, items: string[]) => {
  const own = d.tasks.find((t) => t.number === number && t.state !== 'dropped')?.items ?? []
  return items.filter((i) => !own.includes(i))
}
// What is known about this task, also from others that had its items before.
const known = (task?: Task) =>
  Object.entries(state.seen ?? {})
    .filter(
      ([key, { items }]) =>
        Number(key) === (task?.number ?? 0) ||
        (task && moved(Number(key), items).some((i) => task.items.includes(i))),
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
const pastOf = (seen: Seen[]) => {
  const past = seen.flatMap((one) => one.past)
  return past.length
    ? data('All that was sent back so far, in its order', past.map((p, i) => `${i + 1}. ${p}`).join('\n'))
    : ''
}
// Accepted, so nobody has to look at it again, except for items that others still have to build.
function corrected(task?: Task) {
  const all = state.seen ?? {}
  if (!task) delete all[0]
  else
    for (const [key, entry] of Object.entries(all)) {
      const number = Number(key)
      if (!number) continue
      const gone = moved(number, entry.items)
      entry.items =
        number === task.number
          ? gone
          : entry.items.filter((i) => !(gone.includes(i) && task.items.includes(i)))
      if (!entry.items.length) delete all[number]
    }
}
// A tester never judges what its own program has written. All of the work is looked at once, and
// twice if it is careful. The first look knows what was sent back before, the second does not.
// Every other check only asks whether the findings are corrected and whether that broke
// something, so the work cannot be sent back for a new rare case each time.
async function judge(programs: Program[], input: string, commit: string, task?: Task, proof?: Proof[]) {
  const one = seenOf(task)
  let careful = !!task?.careful
  for (let begun = false; ; begun = true) {
    const narrow = one.looked > 0 && one.findings.length > 0
    const enough = !narrow && one.looked >= (careful ? 2 : 1)
    if (!begun && !walk.answer(task ? 'narrow' : 'back', narrow) && task)
      walk.answer('first', one.looked > 0)
    if (walk.at === 'big') walk.answer('big', !enough)
    if (enough) break
    const [node, serves] = task
      ? narrow
        ? ['recheck', 'fixed']
        : one.looked
          ? ['second', 'risk2']
          : ['check', 'risk']
      : narrow
        ? ['recheckall', 'mended']
        : ['checkall', 'good']
    const before = narrow ? one.findings : one.looked ? [] : known(task).flatMap((k) => k.findings)
    // Whatever a check changes counts for nothing.
    const begin = async () => void (await checkout(commit))
    const prompt =
      role(narrow ? 'recheck' : 'tester') +
      input +
      // It names what was corrected, so a fresh look does not get it.
      data(
        'The proof of the developer',
        proof?.length && (narrow || !one.looked)
          ? proof
          : narrow
            ? 'There is none. Repeat the steps of each finding yourself.'
            : 'There is none for you. Try every part of the description yourself.',
      ) +
      (before.length ? data('What an earlier check has sent back', full(before)) : '') +
      (narrow && one.at ? data('What has changed since that check', `git diff ${one.at} ${commit}`) : '')
    const { answer } = await work<Verdict>(
      node,
      programs,
      task?.number,
      prompt,
      verdict(narrow ? { again: { type: 'boolean' } } : {}),
      begin,
      fresh,
    )
    // Two things that hardly ever happen do not come together in real use, whatever harm it is.
    const findings = answer.findings.map((f): Finding => {
      // What was serious enough to be sent back stays so until it is corrected.
      const still = narrow && f.again
      const rare = f.unusual > 1 || f.risk === 'low'
      const risk = !rare ? f.risk : still ? 'medium' : 'low'
      const stops = still || risk === 'high' || (risk === 'medium' && !narrow)
      const text = `${f.what}\n  ${say('How a user gets there', 'Как до этого доходит')}: ${f.way}\n  ${say('How to see it', 'Как увидеть')}: ${f.how}`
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
    walk.answer(serves, narrow ? !refused : refused)
    if (refused) {
      // A refusal without a reason does not replace what was found before.
      if (serious.length) one.findings = serious
      else if (!narrow) one.looked--
      const unnamed = say(
        'The tester did not accept it and named no reason.',
        'Проверяющий не принял работу и не назвал причину.',
      )
      return {
        careful: careful || (!!task && answer.careful),
        findings: serious.length ? serious : [{ text: unnamed }],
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
  corrected(task)
  return { careful, findings: [] }
}
async function tests(commit: string, task?: number) {
  await starts(task ? 'tests' : 'retest', { task })
  const passed = (yes: boolean) => {
    walk.say({ result: yes ? say('Passed', 'Прошли') : say('Failed', 'Не прошли') })
    return walk.answer(task ? 'pass' : 'repass', yes)
  }
  const missing = await checkout(commit)
  if (missing) {
    passed(false)
    return missing
  }
  const alive = setInterval(() => void stillAt(), 30 * minute)
  const { code, out, err, late } = await shell(
    ['bash', '-c', s.test],
    fresh,
    s.minutes,
    '',
    'check',
  ).finally(() => clearInterval(alive))
  keepRecord(walk.now!.run, `${s.test}\n\n${out}\n${err}`)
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

// Git belongs to the keeper, so it begins the merge, and the developer edits the files.
async function conflicts() {
  if (!state.conflict || (await succeeds('merge-base', '--is-ancestor', state.conflict, 'HEAD'))) return
  await succeeds(...unhooked, 'merge', '--no-commit', '--no-ff', '--quiet', state.conflict)
}
async function build(number?: number) {
  ready()
  const under = state.open
  if (under?.stuck)
    throw new Stop(`Task ${under.task} is not done. ${full(under.findings)}\n\nRun: baag plan`)
  // Every attempt counts, so another task cannot come in between.
  if (under && number && number !== under.task)
    throw new Stop(`Task ${under.task} is under way. Run: baag do ${under.task}`)
  walk.come('leaddo')
  number ??= under?.task
  const task = number ? d.tasks.find((t) => t.number === number) : nextTask()
  if (!task) {
    if (number) throw new Stop('There is no task ' + number)
    if (waiting().length) {
      walk.answer('halfway', false)
      walk.answer('ready', false)
    }
    return waiting().length
      ? 'Every open task waits for another one. Run: baag plan'
      : 'No task is open. Run: baag finish'
  }
  if (task.state === 'done' || task.state === 'dropped')
    throw new Stop(`Task ${task.number} is ${task.state}`)
  const early = (task.after ?? []).find((n) => d.tasks.find((t) => t.number === n)?.state !== 'done')
  if (early) throw new Stop(`Task ${task.number} comes after task ${early}`)
  const now = (state.open ??= { task: task.number, attempts: 0, findings: [] })
  if (now.careful) task.careful = true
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
  const rejected = async (findings: Finding[]) => {
    now.attempts++
    now.findings = findings
    const one = seenOf(task)
    one.past.push(told(findings))
    // One new plan can make it simpler. After that only the owner can go on.
    if (now.attempts === attempts) {
      if (known(task).some((k) => k.failed)) state.ask = true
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
      await tell([{ number: task.number, state: 'working', ...(now.careful && { careful: true }) }])
      const begin = async (p: Program) => {
        // One task has one author, so that the other program can check it.
        const same = now.author === p.program
        await back(same ? 'HEAD' : state.accepted)
        if (!same) Object.assign(seenOf(task), { looked: 0, at: undefined })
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
      const { answer } = await work<{ done: boolean; answer: string; proof?: Proof[] }>(
        'build',
        order,
        task.number,
        prompt,
        object({
          done: { type: 'boolean' },
          answer: text,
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
        await tell([{ number: task.number, state: 'planned', note: answer.answer.slice(0, 4000) }])
        return `Task ${task.number} is not done. The developer says:\n\n${answer.answer}\n\nThe tech lead has to change the tasks. Run: baag plan`
      }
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
      now.built = await head()
      now.proof = answer.proof?.map((p) => ({ ...p, output: tail(p.output, 2000) }))
      save()
    }
    await tell([{ number: task.number, state: 'checking' }])
    // Work that was built before the branch has moved on does not have it. The next task merges it.
    const merged = !!state.conflict && (await within(now.built))
    const failure = await tests(now.built, task.number)
    const result = failure
      ? { careful: !!task.careful, findings: [failure] }
      : await judge(
          s.roles.tester.filter((p) => p.program !== now.author),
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
          task,
          now.proof,
        )
    if (result.careful) now.careful = task.careful = true
    if (!result.findings.length) {
      now.passed = { careful: !!task.careful }
      state.accepted = now.built
      if (merged) delete state.conflict
      if (!state.authors.includes(now.author!)) state.authors.push(now.author!)
      save()
      walk.enter('ok', { task: task.number })
      await settle()
      walk.answer('left', waiting().length > 0)
      return `Task ${task.number} is accepted.\n\n${overview()}`
    }
    await rejected(result.findings)
  }
  const note = full(now.findings)
  await tell([
    {
      number: task.number,
      state: 'planned',
      note: tail(told(now.findings), 4000),
      ...(now.careful && { careful: true }),
    },
  ])
  return `Task ${task.number} was not accepted ${attempts} times. The last findings:\n\n${note}\n\nThe tech lead has to change the tasks. Run: baag plan`
}

// The branch can have the finished commit although nobody said so: the connection or the
// command ended between the push and its answer.
async function arrived() {
  const commit = state.checked?.commit
  if (!commit || !(await succeeds('merge-base', '--is-ancestor', commit, 'origin/' + s.branch)))
    return false
  state.pushed = state.accepted = commit
  save()
  return true
}
// The whole release was not accepted. After the third time only the owner can go on.
function sentBack(findings: Finding[]) {
  const one = seenOf()
  one.past.push(told(findings))
  if (++one.failed >= attempts) state.ask = true
}
const notAccepted = (missing: string) =>
  say('Accepting the release: ', 'Приёмка релиза: ') + missing.trim()
// The tech lead looks at all tasks together. Answers with what comes next, if something is missing.
async function accept(): Promise<string | undefined> {
  let wrong = ''
  for (let i = 0; i < rounds; i++) {
    const commit = state.accepted
    // Without a common beginning the merge says what is wrong.
    const from = await git('merge-base', commit, 'origin/' + s.branch).catch(() => 'origin/' + s.branch)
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
        pastOf(state.seen?.[0] ? [state.seen[0]] : []) +
        data('All that was built', `git diff ${from} ${commit}\n\nThe tests pass: ${s.test}`) +
        (await description()) +
        (wrong && data('Your last answer could not be used', wrong)),
      acceptance,
      async () => void (await checkout(commit)),
      fresh,
    )
    if (answer.accepted) {
      state.approved = commit
      save()
      walk.say({ result: say('Accepted', 'Принято') })
      walk.answer('fit', true)
      return
    }
    // This is a return of the whole release, like one of the tester. After the third one only
    // the owner can go on, so nobody builds these tasks any more.
    if (answer.missing.trim() && seenOf().failed + 1 >= attempts) {
      const missing = [{ text: notAccepted(answer.missing) }]
      walk.say({ result: say('Not accepted', 'Не принято') })
      walk.answer('fit', false)
      walk.answer('enough', true)
      sentBack(missing)
      state.wrong = missing
      await found(missing)
      return `The release as a whole was not accepted:\n\n${full(missing)}\n\nThe tech lead has to ask the owner. Run: baag plan`
    }
    // New tasks are a plan too, and it was paid for.
    state.plans++
    save()
    if (state.plans > plans)
      throw new Spent(
        say(
          `The tech lead has planned ${d.name} ${plans} times, and something is still missing. ${answer.missing}`,
          `Техлид планировал ${d.name} уже ${plans} раз, но чего-то всё ещё не хватает. ${answer.missing}`,
        ),
      )
    wrong = await more(answer)
    if (wrong) {
      walk.say({ result: say('The answer could not be used', 'Ответ не подошёл') })
      continue
    }
    walk.say({ result: say('New tasks: ', 'Новых задач: ') + answer.tasks.length })
    walk.answer('fit', false)
    walk.answer('enough', false)
    const missing = [{ text: notAccepted(answer.missing) }]
    sentBack(missing)
    for (const name of ['checked', 'nothing'] as const) delete state[name]
    save()
    await found(missing)
    return `The tech lead has not accepted the release:\n\n${answer.missing}\n\n${overview()}`
  }
  walk.end({ state: 'failed', result: say('The answer could not be used', 'Ответ не подошёл') })
  throw new Stop(`The tech lead could not accept the release. ${wrong}\n\nRun: baag finish`)
}
// Writes the tasks of the tech lead, or says why they cannot be used.
async function more({ tasks, missing }: Acceptance) {
  if (!tasks.length || !missing.trim())
    return say(
      'If the release is not accepted, `missing` and at least one task are needed.',
      'Если релиз не принят, нужны `missing` и хотя бы одна задача.',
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
  try {
    await tell(tasks.map((t) => ({ ...t, state: 'planned' as const })))
  } catch (e) {
    if (!(e instanceof Refused)) throw e
    return e.message
  }
  return ''
}
async function finish(): Promise<string> {
  ready()
  if (waiting().length || (!d.tasks.length && !state.nothing))
    throw new Stop('Not every task is done. ' + overview())
  if (d.uncovered.length) throw new Stop('No task covers ' + d.uncovered.join(', ') + '. Run: baag plan')
  walk.come('leadfin')
  write(changesFile, (await baag.changes()).changes, 0o644)
  const known = !!state.pushed || !!state.nothing || state.approved === state.accepted
  if (!walk.answer('seen', known)) {
    const more = await accept()
    if (more) return more
  }
  for (let i = 0; i < tries || state.pushed; i++) {
    if (!state.pushed) {
      await back(state.accepted)
      await git('fetch', '--quiet', 'origin', s.branch)
      if (walk.answer('there', await arrived())) continue
      const base = await git('rev-parse', 'origin/' + s.branch)
      // The same parts, put together once more, would be another commit. If the push was
      // refused, the one that was checked is published and nobody pays for it again.
      const again = state.checked?.base === base && state.checked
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
        walk.enter('stamp')
        const way = await ownFiles()
        if (!walk.answer('files', !way) && way) {
          await back(state.accepted)
          state.wrong = [way]
          await found(state.wrong)
          return way.text + '\n\nRun: baag plan'
        }
        if (!(await succeeds('diff', '--cached', '--quiet')))
          await keep('-m', `Name ${d.name} in the version manifest`)
      }
      const commit = await head()
      if (!again) {
        const failure = await tests(commit)
        const only = state.authors.length === 1 && state.authors[0]
        const { findings } = failure
          ? { findings: [failure] }
          : await judge(
              s.roles.tester.filter((p) => p.program !== only),
              data(
                'The whole release',
                `Every task of ${d.name} was checked on its own. Check now that they work together, that nothing that worked before is broken, and that every change of the description is in the product. The changes with their approved text are in the file ${changesFile}.`,
              ) +
                data(
                  'The change',
                  `git diff ${base} ${commit}\n\nAll tests have just passed on exactly this version, so do not run all of them again: ${s.test}`,
                ) +
                (await description()),
              commit,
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
        state.checked = { commit, base }
        delete state.wrong
        save()
        await tellFindings()
      }
      // The check can take hours. Only what the owner still wants to have is published.
      const now = await baag.development()
      if (
        !walk.answer(
          'still',
          now.state === 'development' && now.project.id === d.project.id && keyOf(now) === state.key,
        )
      )
        throw new Stop(`${d.name} was changed in Baag during the check. Run: baag status`)
      walk.enter('push')
      const refused = await git('push', '--quiet', 'origin', `${commit}:refs/heads/${s.branch}`).then(
        () => undefined,
        (e: Error) => e,
      )
      if (refused) {
        await git('fetch', '--quiet', 'origin', s.branch)
        if (walk.answer('pushed', await arrived())) continue
        // Somebody was faster. Everything is put together and checked again.
        const behind = !(await succeeds('merge-base', '--is-ancestor', 'origin/' + s.branch, 'HEAD'))
        if (walk.answer('moved', behind)) {
          walk.answer('five', i + 1 >= tries)
          continue
        }
        throw new Stop(
          `git push to ${s.branch} was refused. Tell the person and end your turn.\n${tail(refused.message, 2000)}`,
        )
      }
      walk.answer('pushed', true)
      state.pushed = state.accepted = commit
      save()
    } else if (walk.at !== 'cmd') walk.answer('there', true)
    if (walk.answer('cmd', !!s.publish && !state.published) && s.publish) {
      await starts('publish')
      const missing = await checkout(state.pushed)
      if (missing) walk.answer('published', false)
      if (missing) throw new Stop(full([missing]))
      const { code, out, err } = await shell(['bash', '-c', s.publish], fresh, s.minutes)
      if (!walk.answer('published', code === 0))
        throw new Stop(
          `Publishing failed (${s.publish}). Tell the person and end your turn.\n${tail(out + '\n' + err)}`,
        )
      state.published = true
      save()
    }
    walk.enter('wait')
    walk.pass('reads')
    walk.end()
    await tellRuns()
    const note = say('Published as ', 'Опубликован как ') + state.pushed.slice(0, 12)
    await step(say(waitingWords.en, waitingWords.ru), { note }).catch(async (e) => {
      if (!(e instanceof Refused)) throw e
      // An earlier Baag knows only this word for it.
      await step(waitingWords.old, { note })
    })
    return `${d.name} is published. Baag marks it as implemented when the product itself names it. End your turn.`
  }
  throw new Stop(`The branch ${s.branch} moves on faster than it can be checked. End your turn.`)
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
  // Nothing is built yet, so the release starts from the product as it is now. The owner can
  // have corrected there what was refused here before.
  if (!built && !state.open) {
    await git('fetch', '--quiet', 'origin', s.branch)
    const now = await git('rev-parse', 'origin/' + s.branch)
    if (await succeeds('merge-base', '--is-ancestor', state.accepted, now)) {
      await back(now)
      state.accepted = now
      save()
    }
  }
  const files = [['manifest', s.manifest] as const, ...(s.spec ? [['spec', copied()] as const] : [])]
  for (const [name, file] of files) {
    inside(name, file)
    if (await succeeds('check-ignore', '--quiet', file))
      throw wrong('is ignored by Git, so it would not be published', name)
  }
  // Once something is built, a developer can correct this, and `finish` says it if nobody has.
  const way = !built && (await ownFiles())
  await back(await head())
  if (way) throw new Stop(full([way]) + '\nTell the person and end your turn.')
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
function put(file: string, text: (before: string | undefined) => string | Finding): Finding | undefined {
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
}
// The number is written here and by nobody else, exactly as Baag compares it. Baag would not
// read a file with another mistake in it, and the release would wait for ever.
const manifest = () =>
  put(s.manifest, (text = '{}') => {
    let known
    try {
      known = JSON.parse(text)
    } catch {}
    if (typeof known !== 'object' || !known || Array.isArray(known))
      return {
        text: say(
          `The container writes the number of the release into ${s.manifest}. So this file has to be a JSON object.`,
          `Контейнер записывает в ${s.manifest} номер релиза. Поэтому в этом файле должен быть объект JSON.`,
        ),
      }
    const { edition: _, ...before } = known
    // It names an earlier build. No file can name the commit that it is in.
    if (isCommit(before.commit)) delete before.commit
    const now = { ...before, release: d.release, ...(d.edition > 1 ? { edition: d.edition } : {}) }
    const finished = JSON.stringify(now, null, 2) + '\n'
    const wrong = unreadable(finished)
    if (wrong === 'version')
      return {
        text: say(
          `Baag does not read ${s.manifest} as it is: \`version\` has to be a text of 1 to 90 characters without control characters, or not be there.`,
          `Baag не прочитает ${s.manifest} в таком виде: \`version\` должно быть текстом от 1 до 90 символов без управляющих символов, или этого поля не должно быть.`,
        ),
      }
    if (wrong)
      return {
        text: say(
          `Baag does not read ${s.manifest} as it is: it reads up to 16 KiB, and this file is larger.`,
          `Baag не прочитает ${s.manifest} в таком виде: он читает до 16 КиБ, а этот файл больше.`,
        ),
      }
    return finished
  })
// The approved text goes into the product with the release that was built from it. It comes
// from Baag and not from the file that the programs read, which they could have changed.
const copied = () => join(s.spec!, `R${d.release}.json`)
async function copy() {
  if (!s.spec) return
  const text = JSON.stringify(await baag.file(d.release!, d.edition), null, 2) + '\n'
  return put(copied(), () => text)
}
// Both files, as Git publishes them.
async function ownFiles(): Promise<Finding | undefined> {
  const way = manifest() ?? (await copy())
  if (way) return way
  for (const file of [s.manifest, ...(s.spec ? [copied()] : [])]) {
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
}

async function block(reason: string) {
  const known = state.impossible
  if (known) {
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
  const mark = (t: Task) =>
    `${t.number}. [${t.state}] ${t.title}${t.after?.length ? ' (after ' + t.after.join(', ') + ')' : ''}${t.careful ? ' (checked twice)' : ''}`
  const next = state.impossible
    ? 'baag block, or baag plan "what the tech lead did not know"'
    : state.replan || (!d.tasks.length && !state.nothing) || d.uncovered.length || state.wrong
      ? 'baag plan'
      : state.open?.stuck || (state.open?.attempts ?? 0) >= attempts
        ? 'baag plan'
        : state.open || nextTask()
          ? 'baag do ' + (state.open?.task ?? nextTask()!.number)
          : waiting().length
            ? 'baag plan'
            : 'baag finish'
  return [
    `${d.name} of ${d.project.name}, ${d.difference.since ? 'after R' + d.difference.since : 'the first release'}`,
    ...d.tasks.filter((t) => t.state !== 'dropped').map(mark),
    ...(state.failure ? [lastFailure + state.failure] : []),
    `Next: ${away && waits(d) ? 'nothing. The product has to name the release. End your turn.' : next}`,
  ].join('\n')
}
// With the output that Baag does not get.
const status = () => overview() + (state.printed ? '\n' + lastPrinted + state.printed : '')
async function show(ids: string[]) {
  const { changes, reworked } = await baag.changes()
  const line = ({ change, item }: Change) =>
    `${change} ${item.kind} ${item.id}: ${item.title}${reworked.some((r) => r.id === item.id) ? ' (corrected after the block)' : ''}`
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

// Only one command works at a time. The system gives this name to one program and takes it
// back when that ends, however it ends. No file can stay behind.
async function alone() {
  const only = createServer()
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
    only.listen('\0baag ' + homedir(), done)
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
  block: () => block(args.join(' ').trim()),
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
      const now = await baag.development()
      if (now.release && now.state !== 'development')
        return `${now.name} is ${now.state}. Nothing is in development, so end your turn.`
    }
  } catch (other) {
    return `It did not work: ${e.message}\n${(other as Error).message}`
  }
  return e instanceof Stop ? e.message : 'It did not work: ' + (e.stack ?? e)
}
