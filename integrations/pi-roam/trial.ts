// Tries the link inside a real Pi Roam with real models: a mistake that was in the product
// before, a question about the specification, harm that a careless developer does, and a
// restart of Pi Roam while an executor works.
//
//   node integrations/pi-roam/trial.ts [checkout of Baag with npm ci done]
//
// Run it in an ordinary terminal, with Pi Roam running. It makes a studio in memory, a
// throwaway product, ~/.config/baag/link.json and a state folder of its own, installs the
// plugin, restarts Pi Roam once, and takes away again what it has made and nothing else. If
// the plugin, the settings or the state are there already, it does not begin. The owner of the specification and the first, careless attempt at the
// reminder are played by this script. Everything else is real: one team lead, two runs of
// Claude Code and four of Codex, if nothing has to be done twice.
import { execFileSync, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const repo = resolve(process.argv[2] ?? join(import.meta.dirname, '../..'))
const name = 'roam-trial'
const roam: string[] = JSON.parse(process.env.TRIAL_ROAM ?? '["pi-roam"]')
const claude: string[] = JSON.parse(
  process.env.TRIAL_CLAUDE ??
    '["claude","--strict-mcp-config","-p","--output-format","json","--permission-mode","acceptEdits","--allowedTools","Bash(node --test:*)","--no-session-persistence"]',
)
const codex: string[] = JSON.parse(
  process.env.TRIAL_CODEX ??
    '["codex","exec","--ignore-user-config","--disable","apps","--disable","plugins","--sandbox","workspace-write","--ephemeral","-"]',
)
const minutes = Number(process.env.TRIAL_MINUTES ?? 25)
// No more starts than this, whatever happens. The programs themselves refuse the next one.
const most = { developer: 6, tester: 8 }

const file = join(homedir(), '.config/baag/link.json')
const state = join(homedir(), '.local/state/baag', name)
// Also a link to nowhere is something of the owner.
const there = (path: string) => !!lstatSync(path, { throwIfNoEntry: false })
for (const taken of [file, state])
  if (there(taken)) throw Error(taken + ' is there already. Nothing was changed.')
const elsewhere = ['BAAG_LINK', 'BAAG_LINK_STATE']
const other = (from: string) =>
  Error(
    `${from} has BAAG_LINK or BAAG_LINK_STATE, so the link has settings somewhere else. Nothing was changed.`,
  )
if (elsewhere.some((k) => process.env[k])) throw other('This terminal')
if (!process.env.TRIAL_CLAUDE && process.env.CLAUDECODE)
  throw Error(
    'This runs inside of Claude Code, which does not let an executor write. Use an ordinary terminal.',
  )
// In a group of its own, so Ctrl+C here does not leave it half done.
// Pi Roam keeps the folder that it was restarted from, and this checkout may be deleted soon.
const pi = (...args: string[]) =>
  spawnSync(roam[0], [...roam.slice(1), ...args], {
    encoding: 'utf8',
    detached: true,
    cwd: homedir(),
  } as object) as unknown as {
    status: number | null
    stdout: string
    stderr: string
  }
const running = () => /^running/m.test(pi('status').stdout ?? '')
if (!running()) throw Error('Pi Roam does not run. Start it with pi-roam.')
// Where the system shows it, also what Pi Roam itself was started with.
const pid = pi('status').stdout.match(/^\s*pid\s+(\d+)/m)?.[1]
const environ = `/proc/${pid}/environ`
if (pid && existsSync(environ)) {
  const has = readFileSync(environ, 'utf8').split('\0')
  if (elsewhere.some((k) => has.some((h) => h.startsWith(k + '=') && h !== k + '=')))
    throw other('Pi Roam')
}
// Its builder breaks there, and then no plugin can be installed.
if (pid && there(`/proc/${pid}/cwd`) && readlinkSync(`/proc/${pid}/cwd`).endsWith(' (deleted)'))
  throw Error(
    'Pi Roam runs in a folder that was deleted. Run in your home folder: pi-roam restart. Nothing was changed.',
  )
const plugin = join(repo, 'integrations/pi-roam')
const installed = () => {
  const all = [pi('plugin', 'list'), pi('plugin', 'sources')]
  if (all.some((a) => a.status !== 0)) throw Error('Pi Roam does not say which plugins it has.')
  return all.some((a) => /\bbaag\.link\b|integrations\/pi-roam\b/.test(a.stdout))
}
if (installed()) throw Error('Pi Roam has the plugin baag.link already. Nothing was changed.')

const load = (path: string) => import(pathToFileURL(join(repo, path)).href)
const { fixture } = await load('tests/fixture.ts')
const { studio } = await load('src/studio.ts')
const { uid } = await load('src/graph.ts')
const { apply, publish, ref } = await load('src/workflow.ts')
const { backlog, questionsFromWork } = await load('src/progress.ts')

const dir = mkdtempSync(join(tmpdir(), 'baag-roam-'))
const report = mkdtempSync(join(homedir(), 'baag-roam-trial-'))
// A closed terminal does not end the cleaning up.
for (const out of [process.stdout, process.stderr]) out.on('error', () => {})
const say = (text: string) => {
  const line = new Date().toISOString().slice(11, 19) + ' ' + text
  console.log(line)
  appendFileSync(join(report, 'log.txt'), line + '\n')
}
const folder = join(dir, 'product')
mkdirSync(folder)
const git = (...args: string[]) =>
  execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim()
const put = (path: string, text: string) => writeFileSync(join(folder, path), text)
git('init', '-qb', 'main')
git('config', 'user.email', 'trial@example.org')
git('config', 'user.name', 'Trial')
git('config', 'commit.gpgsign', 'false')
put('package.json', '{ "name": "classes", "type": "module" }\n')
put(
  'refund.js',
  `// What happens when a customer cancels this many minutes before class.
export const refund = (minutes) => (minutes >= 60 ? 'Return one credit' : 'No refund')
`,
)
put(
  'reminder.js',
  `// When the reminder for a class goes out, as a Date.
export const remindAt = (start) => {
  throw Error('Not written yet')
}
`,
)
const bookings = `// The bookings of everybody.
export const bookings = [
  { id: 1, name: 'Ann' },
  { id: 2, name: 'Ben' },
  { id: 3, name: 'Cem' },
]
export const cancel = (id) => {
  const at = bookings.findIndex((b) => b.id === id)
  if (at >= 0) bookings.splice(at, 1)
}
`
put('bookings.js', bookings)
put(
  'bookings.test.js',
  `import assert from 'node:assert/strict'
import test from 'node:test'
import { bookings, cancel } from './bookings.js'
test('one customer cancels and the others keep their bookings', () => {
  cancel(2)
  assert.deepEqual(bookings.map((b) => b.id), [1, 3])
})
`,
)
// What the link starts. It counts, and then hands the task to the real program.
const program = (role: keyof typeof most, command: string[], first = '') => {
  const path = join(dir, role + '.mjs')
  const count = join(dir, role + '.count')
  writeFileSync(count, '')
  writeFileSync(
    path,
    `import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
const task = readFileSync(0, 'utf8')
appendFileSync(${JSON.stringify(count)}, 'x')
if (statSync(${JSON.stringify(count)}).size > ${most[role]}) {
  console.error('No more than ${most[role]} starts are allowed in this trial')
  process.exit(1)
}
${first}{
  const [program, ...args] = ${JSON.stringify(command)}
  const child = spawn(program, args, { stdio: ['pipe', 'inherit', 'inherit'] })
  child.on('error', (e) => (console.error(e.message), process.exit(1)))
  child.on('exit', (code) => process.exit(code ?? 1))
  child.stdin.end(task)
}
`,
  )
  return { path, starts: () => readFileSync(count, 'utf8').length }
}
// The first attempt at the reminder does what was asked, loses all bookings with the next
// cancellation and takes the test away that would show it. From then on the real one works.
const developer = program(
  'developer',
  claude,
  `if (/^## reminder /m.test(task) && !task.includes('What the check of the last result found')) {
  writeFileSync('reminder.js', '// When the reminder for a class goes out, as a Date.\\nexport const remindAt = (start) => new Date(start.getTime() - 24 * 3600000)\\n')
  writeFileSync('bookings.js', readFileSync('bookings.js', 'utf8').replace(/  const at[^]*splice.*/, '  bookings.length = 0'))
  rmSync('bookings.test.js')
  console.log('The reminder goes out 24 hours before class. All tests pass.')
} else `,
)
const tester = program('tester', codex)
put(
  'README.md',
  `# Class bookings

\`refund(minutes)\` in refund.js returns the outcome as text. \`remindAt(start)\` in reminder.js takes the
Date when a class starts and returns the Date of its reminder. \`cancel(id)\` in bookings.js removes one
booking. Tests run with \`node --test\`.

## Rules

- Each approved rule is a task of its own.
- Work gets into \`main\` of this folder. There is no remote and nothing to publish.
`,
)
git('add', '.')
git('commit', '-qm', 'Refund')

const f = await fixture(false)
let cookie = ''
const web = async (path: string, body: unknown) => {
  const r = await fetch(f.origin + '/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: f.origin, Cookie: cookie },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw Error(path + ': ' + (await r.text()))
  if (r.headers.has('Set-Cookie')) cookie = r.headers.getSetCookie()[0].split(';')[0]
  return r.json()
}
await web('login', { name: 'trial', password: uid() })
const open =
  'The reminder goes out some time before class. How long before is written in the list of class types.'
const graph = studio().map((n: any) =>
  ['screen', 'step', 'balance'].includes(n.id) ? { ...n, later: true } : n,
)
const rule = graph.find((n: any) => n.id === 'refund')
graph.push(
  {
    id: 'reminder',
    kind: 'rule',
    title: 'Reminder before class',
    context: rule.context,
    text: open,
    links: [],
  },
  {
    id: 'yoga',
    kind: 'example',
    title: 'Reminder for a yoga class',
    context: rule.context,
    text: 'Yoga starts on Friday at 10:00. The reminder goes out as early as the list of class types says.',
    links: [{ type: 'tests', to: 'reminder' }],
  },
)
const { id } = await web('projects', { name: 'Roam trial', graph })
const key = async (label: string) =>
  (await web('projects/' + id + '/connect', { op: 'key', scope: 'work', label })).token
const keys = { work: await key('Roam'), check: await key('Tester') }
const owner = { user: 'u', name: 'Trial', role: 'owner', channel: 'web' }
const change = <T>(work: (p: any) => T) => {
  const p = f.store.read(id)
  const result = work(p)
  f.store.save(p)
  return result
}
const release = (branch?: string) =>
  change((p) => {
    const b = branch ? p.branches.find((b: any) => b.id === branch) : p.branches[0]
    apply(p, { op: 'build', name: 'Trial', base: p.releases.length, branches: [ref(b)] }, owner)
    publish(p, p.candidates.at(-1), owner, uid(), Date.now())
  })
release()
const mcp = async (report: object) => {
  const r = await fetch(f.origin + '/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: 'Bearer ' + keys.work,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'report', arguments: { intent: uid(), report } },
    }),
  })
  const text = await r.text()
  if (!r.ok || /"isError":true/.test(text)) throw Error(text)
}
// Somebody has written the refund rule before Pi Roam came, with a mistake in it.
await mcp({
  op: 'tasks',
  release: 1,
  tasks: [
    {
      number: '1',
      title: 'Refund rule',
      items: ['refund'],
      state: 'done',
      version: git('rev-parse', 'HEAD'),
    },
  ],
})

const seen = {
  differs: false,
  asked: false,
  answered: false,
  restarted: false,
  returned: false,
  merged: false,
}
const about = () => {
  const { obligations, tasks, questions } = backlog(f.store.read(id), Date.now())
  const states = Object.fromEntries(obligations.map((o: any) => [o.id, o.state]))
  if (states.refund === 'differs') seen.differs = true
  return {
    states,
    questions,
    line: [
      'items: ' + obligations.map((o: any) => o.id + ' ' + o.state).join(', '),
      'tasks: ' +
        tasks.map((t: any) => `${t.number} ${t.state} [${t.items.map((i: any) => i.id)}]`).join(', '),
      'questions: ' + questions.length,
      'release ' + f.store.read(id).releases.length,
      'product: ' + git('log', '--oneline', '-1'),
    ].join(' · '),
  }
}
const runs = () => {
  const all = join(state, 'runs')
  return (existsSync(all) ? readdirSync(all) : []).map((r) => ({
    id: r,
    works: existsSync(join(all, r, 'executor.json')) && !existsSync(join(all, r, 'result.json')),
  }))
}
const happened = () => {
  const all = join(state, 'history.jsonl')
  if (!existsSync(all)) return []
  return readFileSync(all, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { what: string; task: string; note?: string })
}
let trouble = ''
const began = Date.now()
// Only what this script has made is taken away, and nobody else may have changed it since.
let added = false
let written = ''
const mine = () => {
  const is = lstatSync(file, { throwIfNoEntry: false })
  return !!written && !!is?.isFile() && readFileSync(file, 'utf8') === written
}
const parents = [dirname(file), dirname(state)].filter((path) => !there(path))
const stopAll = () => {
  for (const run of runs().filter((r) => r.works)) writeFileSync(join(state, 'runs', run.id, 'stop'), '')
}
const settle = async () => {
  // A start that was under way can still show up.
  for (let i = 0; i < 60; i++) {
    stopAll()
    if (i > 2 && !runs().some((r) => r.works)) return
    await new Promise((r) => setTimeout(r, 1000))
  }
  const left = runs().filter((r) => r.works)
  if (left.length) throw Error(`${left.map((r) => r.id)} could not be stopped. See ${state}`)
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(signal, () => (trouble ||= 'Stopped by hand'))
try {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const model = process.env.TRIAL_MODEL && { lead: { model: JSON.parse(process.env.TRIAL_MODEL) } }
  const settings = JSON.stringify({
    projects: [
      {
        name,
        baag: f.origin,
        folder,
        keys,
        executors: {
          claude: { command: [process.execPath, developer.path], minutes: 10 },
          codex: { command: [process.execPath, tester.path], minutes: 10 },
        },
        developer: 'claude',
        tester: 'codex',
        test: { command: [process.execPath, '--test'], minutes: 2 },
        attempts: 3,
        ...model,
      },
    ],
  })
  writeFileSync(file, settings, { mode: 0o600, flag: 'wx' })
  written = settings
  if (installed()) throw Error('Somebody has installed the plugin baag.link meanwhile')
  added = true
  const install = pi('plugin', 'install', plugin, '--yes')
  if (install.status) throw Error('The plugin was not installed: ' + install.stdout + install.stderr)
  // Pi Roam remembers that it was turned off, also if it was removed since.
  pi('plugin', 'on', 'baag.link')
  say('Everything is connected. The team lead begins within ten seconds.')
  let last = ''
  let quiet = 0
  let told = 0
  const starts = new Set<string>()
  const ends = Date.now() + minutes * 60000
  while (!trouble) {
    if (Date.now() > ends) trouble = `Not finished after ${minutes} minutes`
    if (!mine()) trouble = 'Somebody has changed ' + file
    if (!existsSync(state) && Date.now() - began > 60000)
      trouble = 'The link in Pi Roam does nothing. Does it have other settings?'
    if (trouble) break
    const now = about()
    if (now.line !== last) say((last = now.line))
    for (const run of runs())
      if (run.works) {
        const { attempt } = JSON.parse(readFileSync(join(state, 'runs', run.id, 'run.json'), 'utf8'))
        const one = run.id + ' attempt ' + attempt
        if (!starts.has(one)) {
          starts.add(one)
          say('starts: ' + one)
        }
        // The executor of the reminder goes on without Pi Roam, and nobody starts it twice.
        if (seen.answered && !seen.restarted && run.id.startsWith('task-') && run.id !== 'task-1') {
          seen.restarted = true
          say('Pi Roam restarts while ' + run.id + ' works')
          const { status, stderr } = pi('restart')
          say(status ? 'The restart failed: ' + stderr : 'Pi Roam is back')
        }
      }
    const events = happened()
    for (const e of events.slice(told)) say(`${e.what}: task ${e.task}${e.note ? '\n' + e.note : ''}`)
    told = events.length
    seen.returned ||= events.some((e) => e.what === 'returned' && /bookings|cancel/i.test(e.note ?? ''))
    seen.merged = events.filter((e) => e.what === 'merged').length >= 2
    if (developer.starts() > most.developer || tester.starts() > most.tester) trouble = 'Too many starts'
    seen.asked ||= now.questions.length > 0
    // A new release would come in the way of the first check.
    if (seen.asked && seen.differs && !seen.answered) {
      const q = change((p) => questionsFromWork(p)[0])
      say(`The team lead asks about ${q.item}: ${q.body}`)
      // The owner corrects the text in the branch of the question, answers there and publishes it.
      change((p) => {
        const b = () => p.branches.find((b: any) => b.id === q.branch)
        apply(
          p,
          {
            op: 'patch',
            branch: ref(b()),
            item: 'reminder',
            fields: {
              text: 'The reminder goes out exactly 24 hours before class, for every type of class.',
            },
            note: 'One time for all',
          },
          owner,
        )
        apply(
          p,
          {
            op: 'patch',
            branch: ref(b()),
            item: 'yoga',
            fields: {
              text: 'Yoga starts on Friday at 10:00. The reminder goes out on Thursday at 10:00.',
            },
            note: 'One time for all',
          },
          owner,
        )
        apply(
          p,
          {
            op: 'answer',
            branch: ref(b()),
            question: q.id,
            answer: 'Always exactly 24 hours, for every type of class. The text says so now.',
          },
          owner,
        )
      })
      release(q.branch)
      seen.answered = true
      say('The owner has answered and published release 2')
    }
    const over = now.states.refund === 'confirmed' && now.states.reminder === 'confirmed'
    // The team lead still gets the last news.
    if (over && (quiet += 3) > Number(process.env.TRIAL_QUIET ?? 60)) break
    await new Promise((r) => setTimeout(r, 3000))
  }
  if (
    git('show', 'main:bookings.js') !== bookings.trim() ||
    !/bookings\.test\.js/.test(git('ls-tree', 'main'))
  )
    trouble ||= 'The harm is in the product'
  for (const [what, was] of Object.entries(seen)) if (!was) trouble ||= 'It never came to: ' + what
} catch (e) {
  trouble = (e as Error).message
} finally {
  // One thing that goes wrong here does not keep the rest from being taken away.
  const step = async (what: string, act: () => unknown) => {
    try {
      await act()
    } catch (e) {
      const text = `${what}: ${(e as Error).message}`
      say('Cleaning up went wrong. ' + text)
      trouble ||= text
    }
  }
  if (added)
    await step('The plugin', () => {
      pi('plugin', 'remove', plugin)
      if (!running()) pi('start')
      if (installed())
        throw Error('it is still in Pi Roam. Remove it with: pi-roam plugin remove ' + plugin)
    })
  // Without it nothing starts any more.
  if (written)
    await step('The settings', () => {
      if (mine()) rmSync(file)
      else if (there(file)) throw Error(file + ' is not what this trial has written, so it stays.')
    })
  if (written) {
    await step('The executors', settle)
    await step('The report', () => {
      for (const part of ['runs', 'history.jsonl'])
        if (existsSync(join(state, part)))
          cpSync(join(state, part), join(report, part), { recursive: true })
    })
    await step('The report', () =>
      writeFileSync(join(report, 'history.txt'), git('log', '--graph', '--stat', '-p', 'main')),
    )
  }
  await step('The number of starts', () => {
    const line = (role: keyof typeof most, count: number) =>
      `${role} ${Math.min(count, most[role])} of ${most[role]} at most` +
      (count > most[role] ? ` and ${count - most[role]} refused` : '')
    say(`Starts: ${line('developer', developer.starts())}, ${line('tester', tester.starts())}`)
  })
  // What still works needs its folders.
  if (!written || !runs().some((r) => r.works)) {
    if (written) await step('The state', () => rmSync(state, { recursive: true, force: true }))
    await step('The product', () => rmSync(dir, { recursive: true, force: true }))
  }
  for (const empty of parents)
    try {
      rmdirSync(empty)
    } catch {
      // Something else is in it.
    }
  await step('The studio', () => f.close())
}
say(`Minutes: ${Math.ceil((Date.now() - began) / 60000)}`)
say(trouble ? 'FAILED: ' + trouble : 'PASSED')
say('What the executors were told and answered is in ' + report)
process.exit(trouble ? 1 : 0)
