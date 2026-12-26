#!/usr/bin/env node
// The one command of the team lead. It keeps the tasks in Baag, runs the programs one after
// another in a copy of the product, checks what they did and publishes the finished release.
// Every command can be repeated after an interruption and goes on where it was.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import {
  Baag,
  type Change,
  type Development,
  type Name,
  type Program,
  read,
  type Role,
  settings,
  type Settings,
  stateFile,
  type Task,
  write,
} from './baag.ts'
import { ask, endAll, rests, restsUntil, shell } from './programs.ts'

const attempts = 3
const plans = 6
const minute = 60000
const tree = stateFile('tree')
const file = stateFile('work.json')
const lock = stateFile('lock')
const changesFile = stateFile('changes.json')

type State = {
  release: number
  // The edition, and when the owner sent it.
  key: string
  // The last commit of the release whose work was accepted.
  accepted: string
  // Tasks that were done before this edition. They do not cover what it changed.
  before: number[]
  plans: number
  impossible?: { reason: string; items: string[] }
  // The task under way. Its commits lie on top of `accepted`.
  open?: { task: number; author?: Name; attempts: number; findings: string[]; built?: string }
  // What was wrong with all of them together.
  wrong?: string
  authors: Name[]
  checked?: string
  pushed?: string
  published?: boolean
}
// What the team lead has to know. It is no fault of the command.
class Stop extends Error {}

const execute = promisify(execFile)
const s: Settings = settings()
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
async function back(commit: string) {
  await git('reset', '--hard', '--quiet', commit)
  await git('clean', '-fdq')
}
const role = (name: string) => readFileSync(join(import.meta.dirname, 'roles', name + '.md'), 'utf8')
const tail = (text: string, size = 6000) => (text.length > size ? '…' + text.slice(-size) : text)

let d: Development
let state: State
const about = () => ({ release: d.release!, edition: d.edition })
const save = () => write(file, state)
const step = (
  step: string,
  more: { role?: string; program?: string; task?: number; note?: string } = {},
) => baag.report({ op: 'step', ...about(), step, ...more })
async function tell(tasks: (Partial<Omit<Task, 'careful'>> & { number: number; careful?: boolean })[]) {
  const { uncovered } = await baag.report({ op: 'tasks', ...about(), tasks })
  d = await baag.development()
  return uncovered
}

// Reads the release and prepares the copy of the product for it.
async function open() {
  d = await baag.development()
  if (!d.release || d.state !== 'development')
    throw new Stop(
      `${d.release ? d.name + ' is ' + d.state : 'There is no release'}. Nothing is in development, so end your turn.`,
    )
  const key = `${d.edition}.${d.sent?.time}`
  const known = read<State>(file)
  if (known?.release === d.release && existsSync(join(tree, '.git'))) state = known
  else {
    await execute('git', ['fetch', '--quiet', 'origin', s.branch], { cwd: s.folder })
    // The commits of an earlier release stay on its branch.
    rmSync(tree, { recursive: true, force: true })
    await execute('git', ['worktree', 'prune'], { cwd: s.folder })
    const place = ['-B', 'baag/release-' + d.release, tree, 'origin/' + s.branch]
    await execute('git', ['worktree', 'add', '--quiet', ...place], { cwd: s.folder })
    state = { release: d.release, key, accepted: await head(), before: [], plans: 0, authors: [] }
    save()
  }
  if (state.key !== key) {
    const { release, accepted, authors } = state
    const before = d.tasks.filter((t) => t.state === 'done').map((t) => t.number)
    state = { release, key, accepted, before, plans: 0, authors }
    save()
  }
}

// One role does one step. If a program has reached its limit or fails, the next one takes
// over. If all of them rest, the command waits here.
async function work<T>(
  who: Role,
  programs: Program[],
  where: { step: string; task?: number },
  prompt: string,
  schema: object,
  begin?: (p: Program) => Promise<void>,
): Promise<{ answer: T; by: Name }> {
  if (!programs.length)
    throw new Stop(
      'No program is left that may do this: a check needs one that has not written the work.',
    )
  const failed = new Map<Program, string>()
  for (;;) {
    const left = programs.filter((p) => !failed.has(p))
    if (!left.length)
      throw new Stop(
        `No program could do the step. Tell the person what is wrong and end your turn. Often a program is not signed in.\n${[...failed.values()].join('\n')}`,
      )
    const next = left.find((p) => !restsUntil(p.program, Date.now()))
    if (!next) {
      const until = Math.min(...left.map((p) => restsUntil(p.program, Date.now()) || Date.now()))
      const note = 'Until ' + new Date(until).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
      await step('limit', { role: who, task: where.task, note })
      await new Promise((done) =>
        setTimeout(done, Math.min(15 * minute, Math.max(1000, until - Date.now()))),
      )
      continue
    }
    await begin?.(next)
    const now = { task: where.task, role: who, program: next.model }
    await step(where.step, now)
    // Baag says when it has heard nothing for hours.
    const alive = setInterval(() => void step(where.step, now).catch(() => {}), 30 * minute)
    const result = await ask<T>(next, prompt, schema, tree, s.minutes).finally(() => clearInterval(alive))
    if ('answer' in result) return { answer: result.answer, by: next.program }
    if ('limit' in result) rests(next.program, result.limit, Date.now())
    else failed.set(next, result.failed)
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
  const path = stateFile(`release-${d.release}.${d.edition}.json`)
  if (!existsSync(path)) write(path, await baag.file(d.release!, d.edition))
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
const planned = object({
  possible: { type: 'boolean' },
  reason: text,
  items: list(text),
  tasks: list(
    object({
      number: { type: 'integer' },
      title: text,
      text,
      items: list(text),
      after: list({ type: 'integer' }),
      careful: { type: 'boolean' },
    }),
  ),
})
const parts = ['step', 'rule', 'constraint', 'screen', 'object', 'exchange']
async function plan(note: string) {
  if (state.plans >= plans)
    throw new Stop(
      `The tech lead has planned this edition ${plans} times already. Block it and explain what stands in the way: baag block "…"`,
    )
  const { changes, reworked } = await baag.changes()
  write(changesFile, changes)
  const finished = d.tasks.filter((t) => t.state === 'done')
  const kinds = new Map(changes.map(({ item }) => [item.id, item.kind]))
  // What the owner corrected needs work, also if a task before the block covered the item.
  const corrected = reworked.filter((id) => parts.includes(kinds.get(id) ?? ''))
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
    (d.edition > 1 ? data('Corrected by the owner after the block', reworked) : '') +
    (d.blocks.length ? data('Why the release was blocked before', d.blocks) : '') +
    (d.tasks.length ? data('The tasks so far', d.tasks) : '') +
    (state.open ? data(`What was found wrong with task ${state.open.task}`, state.open.findings) : '') +
    (state.wrong ? data('What was found wrong with the whole release', state.wrong) : '') +
    (note ? data('A note of the team lead', note) : '') +
    (await description())
  // The rest of the unfinished task goes. The tech lead has its findings.
  let wrong = ''
  for (let i = 0; i < 3; i++) {
    await back(state.accepted)
    const { answer } = await work<Plan>(
      'techlead',
      s.roles.techlead,
      { step: 'plan' },
      prompt + (wrong && data('Your last answer could not be used', wrong)),
      planned,
    )
    await back(state.accepted)
    if (!answer.possible) {
      const known = new Set(changes.map(({ item }) => item.id))
      state.impossible = {
        reason: answer.reason.slice(0, 4000) || 'The tech lead gave no reason.',
        items: answer.items.filter((i) => known.has(i)).slice(0, 100),
      }
      save()
      return `The tech lead says that ${d.name} cannot be built as described:\n\n${state.impossible.reason}\n\nIf that is right, run: baag block\nIf you have something that it did not know, run: baag plan "what it did not know"`
    }
    wrong = check(answer.tasks, finished, corrected)
    if (wrong) continue
    const listed = new Set(answer.tasks.map((t) => t.number))
    const dropped = d.tasks.filter(
      (t) => t.state !== 'done' && t.state !== 'dropped' && !listed.has(t.number),
    )
    if (!answer.tasks.length && !dropped.length) {
      wrong = 'There are no tasks'
      continue
    }
    try {
      const uncovered = await tell([
        ...answer.tasks.map((t) => ({ ...t, state: 'planned' as const, note: '' })),
        ...dropped.map(({ number }) => ({ number, state: 'dropped' as const })),
      ])
      if (uncovered.length) {
        wrong = 'No task covers these items: ' + uncovered.join(', ')
        continue
      }
    } catch (e) {
      wrong = (e as Error).message
      continue
    }
    delete state.open
    delete state.impossible
    delete state.wrong
    state.plans++
    save()
    return overview()
  }
  throw new Stop('The tech lead gave no usable plan. ' + wrong)
}
function check(tasks: Plan['tasks'], finished: Task[], corrected: string[]) {
  const done = new Set(finished.map((t) => t.number))
  const numbers = tasks.map((t) => t.number)
  if (new Set(numbers).size < numbers.length) return 'Two tasks have the same number'
  const taken = numbers.find((n) => done.has(n))
  if (taken) return `Task ${taken} is done and stays as it is. Use a new number.`
  // Tasks go one after another, so the order of the list has to work.
  const ready = new Set(done)
  for (const t of tasks) {
    const early = t.after.find((n) => !ready.has(n))
    if (early !== undefined) return `Task ${t.number} comes before task ${early}, on which it rests`
    ready.add(t.number)
  }
  const covered = new Set([
    ...tasks.flatMap((t) => t.items),
    ...finished.filter((t) => !state.before.includes(t.number)).flatMap((t) => t.items),
  ])
  const left = corrected.filter((i) => !covered.has(i))
  return left.length ? 'No new task covers what the owner has corrected: ' + left.join(', ') : ''
}

// The next one whose earlier tasks are done.
const waiting = () => d.tasks.filter((t) => t.state !== 'done' && t.state !== 'dropped')
const nextTask = () =>
  waiting().find((t) =>
    (t.after ?? []).every((n) => d.tasks.find((o) => o.number === n)?.state === 'done'),
  )
type Verdict = { accepted: boolean; careful: boolean; findings: { what: string; how: string }[] }
const verdict = object({
  accepted: { type: 'boolean' },
  careful: { type: 'boolean' },
  findings: list(object({ what: text, how: text })),
})
// A tester never judges what its own program has written.
async function judge(programs: Program[], prompt: string, commit: string, task?: Task) {
  let looks = task?.careful ? 2 : 1
  let careful = !!task?.careful
  for (let i = 0; i < looks; i++) {
    const where = { step: 'check', task: task?.number }
    const { answer } = await work<Verdict>('tester', programs, where, prompt, verdict).finally(() =>
      // Whatever a check has changed counts for nothing.
      back(commit),
    )
    if (!answer.accepted || answer.findings.length)
      return {
        careful,
        findings: answer.findings.length
          ? answer.findings.map((f) => `${f.what}\n  How to see it: ${f.how}`)
          : ['The tester did not accept it and named no reason.'],
      }
    // The tester sees more than the plan knew.
    if (task && answer.careful) [looks, careful] = [2, true]
  }
  return { careful, findings: [] }
}
async function tests() {
  await step('check', { note: 'Runs the tests' })
  const { code, out, err, late } = await shell(['bash', '-c', s.test], tree, s.minutes)
  if (code === 0) return ''
  return `The tests failed (${s.test})${late ? ' and did not end in time' : ''}:\n${tail(out + '\n' + err)}`
}

async function build(number?: number) {
  const task = number ? d.tasks.find((t) => t.number === number) : nextTask()
  if (!task) {
    if (number) throw new Stop('There is no task ' + number)
    return waiting().length
      ? 'Every open task waits for another one. Run: baag plan'
      : 'No task is open. Run: baag finish'
  }
  if (task.state === 'done' || task.state === 'dropped')
    throw new Stop(`Task ${task.number} is ${task.state}`)
  const early = (task.after ?? []).find((n) => d.tasks.find((t) => t.number === n)?.state !== 'done')
  if (early) throw new Stop(`Task ${task.number} comes after task ${early}`)
  // Another task was begun and not accepted. Its commits do not get into this one.
  if (state.open?.task !== task.number) state.open = { task: task.number, attempts: 0, findings: [] }
  const now = state.open
  save()
  const { changes } = await baag.changes()
  const items = changes.filter(({ item }) => task.items.includes(item.id))
  const rest = await description()
  const input =
    data('The task', { number: task.number, title: task.title, text: task.text }) +
    data('The approved text of its items', items)
  while (now.attempts < attempts) {
    if (!now.built) {
      await tell([{ number: task.number, state: 'working' }])
      const begin = async (p: Program) => {
        // One task has one author, so that the other program can check it.
        const same = now.author === p.program
        await back(same ? 'HEAD' : state.accepted)
        now.author = p.program
        save()
      }
      const prompt =
        role('developer') +
        input +
        (now.findings.length ? data('What a check has found', now.findings) : '') +
        rest
      // Whoever has begun the task goes on with it.
      const order = s.roles.developer.toSorted(
        (a, b) => Number(b.program === now.author) - Number(a.program === now.author),
      )
      const { answer } = await work<{ done: boolean; answer: string }>(
        'developer',
        order,
        { step: 'build', task: task.number },
        prompt,
        object({ done: { type: 'boolean' }, answer: text }),
        begin,
      )
      if (!answer.done) {
        now.findings = ['The developer could not finish it: ' + answer.answer]
        await tell([{ number: task.number, state: 'planned', note: answer.answer.slice(0, 4000) }])
        save()
        return `Task ${task.number} is not done. The developer says:\n\n${answer.answer}\n\nThe tech lead has to change the tasks. Run: baag plan`
      }
      await git('add', '-A')
      if (
        !(await succeeds('diff', '--cached', '--quiet')) ||
        existsSync(resolve(tree, await git('rev-parse', '--git-path', 'MERGE_HEAD')))
      )
        await git(
          'commit',
          '--quiet',
          '--no-verify',
          '-m',
          task.title,
          '-m',
          `Baag ${d.name}, task ${task.number}`,
        )
      now.built = await head()
      save()
    }
    await tell([{ number: task.number, state: 'checking' }])
    await back(now.built)
    const failure = await tests()
    await back(now.built)
    const result = failure
      ? { careful: !!task.careful, findings: [failure] }
      : await judge(
          s.roles.tester.filter((p) => p.program !== now.author),
          role('tester') +
            input +
            data('The change', `git diff ${state.accepted} ${now.built}\n\nThe tests pass: ${s.test}`) +
            rest,
          now.built,
          task,
        )
    if (result.careful && !task.careful) task.careful = true
    if (!result.findings.length) {
      await tell([
        {
          number: task.number,
          state: 'done',
          version: now.built,
          note: '',
          ...(task.careful ? { careful: true as const } : {}),
        },
      ])
      state.accepted = now.built
      if (!state.authors.includes(now.author!)) state.authors.push(now.author!)
      delete state.open
      save()
      return `Task ${task.number} is accepted.\n\n${overview()}`
    }
    now.attempts++
    now.findings = result.findings
    delete now.built
    save()
  }
  const note = now.findings.join('\n')
  await tell([{ number: task.number, state: 'planned', note: tail(note, 4000) }])
  return `Task ${task.number} was not accepted ${attempts} times. The last findings:\n\n${note}\n\nThe tech lead has to change the tasks. Run: baag plan`
}

async function finish(): Promise<string> {
  if (waiting().length || !d.tasks.length) throw new Stop('Not every task is done. ' + overview())
  if (d.uncovered.length) throw new Stop('No task covers ' + d.uncovered.join(', ') + '. Run: baag plan')
  write(changesFile, (await baag.changes()).changes)
  for (let i = 0; i < 5; i++) {
    if (!state.pushed) {
      await step('publish')
      await back(state.accepted)
      await git('fetch', '--quiet', 'origin', s.branch)
      if (!(await succeeds('merge', '--no-edit', '--quiet', 'origin/' + s.branch))) {
        const files = await git('diff', '--name-only', '--diff-filter=U')
        await back(state.accepted)
        state.wrong = `The branch ${s.branch} has moved on, and merging origin/${s.branch} into the release conflicts in: ${files.replaceAll('\n', ', ')}. A task has to make that merge.`
        save()
        return state.wrong + '\n\nRun: baag plan'
      }
      manifest()
      await git('add', '-A', '--', s.manifest)
      if (!(await succeeds('diff', '--cached', '--quiet')))
        await git('commit', '--quiet', '--no-verify', '-m', `Name ${d.name} in the version manifest`)
      const commit = await head()
      if (state.checked !== commit) {
        const failure = await tests()
        await back(commit)
        const only = state.authors.length === 1 && state.authors[0]
        const { findings } = failure
          ? { findings: [failure] }
          : await judge(
              s.roles.tester.filter((p) => p.program !== only),
              role('tester') +
                data(
                  'The whole release',
                  `Every task of ${d.name} was checked on its own. Check now that they work together, that nothing that worked before is broken, and that every change of the description is in the product. The changes with their approved text are in the file ${changesFile}.`,
                ) +
                data('The change', `git diff origin/${s.branch} ${commit}\n\nThe tests pass: ${s.test}`) +
                (await description()),
              commit,
            )
        if (findings.length) {
          await back(state.accepted)
          state.wrong = findings.join('\n')
          save()
          return `The release as a whole was not accepted:\n\n${state.wrong}\n\nThe tech lead has to make tasks of it. Run: baag plan`
        }
        state.checked = commit
        delete state.wrong
        save()
      }
      await step('publish')
      if (!(await succeeds('push', '--quiet', 'origin', `HEAD:refs/heads/${s.branch}`))) {
        await git('fetch', '--quiet', 'origin', s.branch)
        // Somebody was faster. Everything is put together and checked again.
        if (!(await succeeds('merge-base', '--is-ancestor', 'origin/' + s.branch, 'HEAD'))) continue
        throw new Stop(`git push to ${s.branch} was refused. Tell the person and end your turn.`)
      }
      state.pushed = state.accepted = commit
      save()
    }
    if (s.publish && !state.published) {
      const { code, out, err } = await shell(['bash', '-c', s.publish], tree, s.minutes)
      if (code !== 0)
        throw new Stop(
          `Publishing failed (${s.publish}). Tell the person and end your turn.\n${tail(out + '\n' + err)}`,
        )
      state.published = true
      save()
    }
    await step('waiting', { note: `Published as ${state.pushed.slice(0, 12)}` })
    return `${d.name} is published. Baag marks it as implemented when the product itself names it. End your turn.`
  }
  throw new Stop(`The branch ${s.branch} moves on faster than it can be checked. End your turn.`)
}
// The number is written here and by nobody else, exactly as Baag compares it.
function manifest() {
  const path = join(tree, s.manifest)
  const { edition: _, ...before } = read<Record<string, unknown>>(path) ?? {}
  mkdirSync(dirname(path), { recursive: true })
  const now = { ...before, release: d.release, ...(d.edition > 1 ? { edition: d.edition } : {}) }
  writeFileSync(path, JSON.stringify(now, null, 2) + '\n')
}

async function block(reason: string) {
  const known = state.impossible
  if (!reason && !known)
    throw new Stop('Say why: baag block "what cannot be built and what it would take"')
  await baag.report({
    op: 'block',
    ...about(),
    reason: reason || known!.reason,
    ...(known?.items.length ? { items: known.items } : {}),
  })
  return `${d.name} is blocked. The owner decides now. End your turn. You get a message when it goes on.`
}

function overview() {
  const mark = (t: Task) =>
    `${t.number}. [${t.state}] ${t.title}${t.after?.length ? ' (after ' + t.after.join(', ') + ')' : ''}${t.careful ? ' (checked twice)' : ''}`
  const next = state.impossible
    ? 'baag block, or baag plan "what the tech lead did not know"'
    : !d.tasks.length || d.uncovered.length || state.wrong
      ? 'baag plan'
      : state.open &&
          (state.open.attempts >= attempts || !waiting().some((t) => t.number === state.open!.task))
        ? 'baag plan'
        : nextTask()
          ? 'baag do ' + nextTask()!.number
          : waiting().length
            ? 'baag plan'
            : 'baag finish'
  return [
    `${d.name} of ${d.project.name}, ${d.difference.since ? 'after R' + d.difference.since : 'the first release'}`,
    ...d.tasks.filter((t) => t.state !== 'dropped').map(mark),
    `Next: ${d.active?.step === 'waiting' ? 'nothing. The product has to name the release. End your turn.' : next}`,
  ].join('\n')
}
async function show(ids: string[]) {
  const { changes, reworked } = await baag.changes()
  const line = ({ change, item }: Change) =>
    `${change} ${item.kind} ${item.id}: ${item.title}${reworked.includes(item.id) ? ' (corrected after the block)' : ''}`
  if (!ids.length)
    return changes.map(line).join('\n') + '\n\nThe full text of some of them: baag spec ID ID'
  const found = changes.filter(({ item }) => ids.includes(item.id))
  return found.length ? JSON.stringify(found, null, 1) : 'This release does not change them.'
}

const usage = `baag status              the release, its tasks and what comes next
baag spec [ID ...]       what the release changes, or the full text of some items
baag plan ["note"]       the tech lead reads the code and writes or changes the tasks
baag do [number]         one task: a developer builds it, the tests run, a tester checks it
baag finish              puts everything together, checks it once more and publishes it
baag block ["reason"]    the release cannot be built as described, and the owner decides`

// Only one command works at a time. After a restart of the container the number of a
// program can belong to another one, so its name counts too.
function alone() {
  const pid = read<number>(lock)
  let other = ''
  try {
    if (pid && pid !== process.pid) other = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
  } catch {
    // It has ended.
  }
  if (other.includes('work.ts'))
    throw new Stop(
      'Another baag command is still working. Wait until it has ended, and do not start a second one.',
    )
  write(lock, process.pid)
  process.on('exit', () => {
    endAll()
    rmSync(lock, { force: true })
  })
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => process.exit(1))
}

const [name = '', ...args] = process.argv.slice(2)
const commands: Record<string, () => Promise<string> | string> = {
  status: overview,
  spec: () => show(args),
  plan: () => plan(args.join(' ').trim()),
  do: () => build(args[0] ? Number(args[0]) : undefined),
  finish,
  block: () => block(args.join(' ').trim()),
}
if (!Object.hasOwn(commands, name)) console.log(usage)
else
  try {
    if (name !== 'status' && name !== 'spec') alone()
    process.chdir(homedir())
    await open()
    console.log(await commands[name]())
  } catch (e) {
    console.log(e instanceof Stop ? e.message : 'It did not work: ' + ((e as Error).stack ?? e))
    process.exitCode = 1
  }
