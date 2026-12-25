// Tries the link in a real Pi Roam with real models: a mistake that was in the product before,
// a question about the specification, harm that a careless developer does, and a restart of
// Pi Roam while an executor works.
//
//   node integrations/pi-roam/trial.ts [checkout of Baag with npm ci done]
//
// It has a Pi Roam of its own, with its own port, sign-in, settings and state, and never touches
// the one that you work with. That Pi Roam runs only during the trial. Its folder stays, so that
// you sign in to a model for the team lead only the first time. The studio is in memory and the
// product is thrown away. The owner of the specification and the first, careless attempt at the
// reminder are played by this script. Everything else is real: one team lead, two runs of Claude
// Code and four of Codex, if nothing has to be done twice.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const repo = resolve(process.argv[2] ?? join(import.meta.dirname, '../..'))
const name = 'roam-trial'
const roam: string[] = JSON.parse(process.env.TRIAL_ROAM ?? '["pi-roam"]')
const pis = process.env.TRIAL_HOME ?? join(homedir(), '.local/share/baag-trial-roam')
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

if (!process.env.TRIAL_CLAUDE && process.env.CLAUDECODE)
  throw Error(
    'This runs inside of Claude Code, which does not let an executor write. Use an ordinary terminal.',
  )

const load = (path: string) => import(pathToFileURL(join(repo, path)).href)
const { fixture } = await load('tests/fixture.ts')
const { studio } = await load('src/studio.ts')
const { uid } = await load('src/graph.ts')
const { apply, publish, ref } = await load('src/workflow.ts')
const { backlog, questionsFromWork } = await load('src/progress.ts')

const dir = mkdtempSync(join(tmpdir(), 'baag-roam-'))
const file = join(dir, 'link.json')
const states = join(dir, 'state')
const state = join(states, name)
const plugin = join(repo, 'integrations/pi-roam')
// Every call says which Pi Roam is meant. It has a group of its own, so Ctrl+C here does not leave
// it half done, and a folder that stays, because Pi Roam keeps the one that it was started from.
const pi = (...args: string[]) => {
  const all = [...roam.slice(1), '--dir', pis, ...args]
  const env = { ...process.env, BAAG_LINK: file, BAAG_LINK_STATE: states }
  const options = { encoding: 'utf8', detached: true, cwd: homedir(), env }
  const { status, stdout, stderr, error } = spawnSync(roam[0], all, options as { encoding: 'utf8' })
  return { ok: status === 0, said: `${stdout ?? ''}${stderr ?? ''}${error?.message ?? ''}` }
}
const running = () => /^running/m.test(pi('status').said)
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
let began = Date.now()
// An earlier trial that was killed had it in another folder.
const unplug = () => {
  const { said } = pi('plugin', 'sources', '--json')
  for (const [, path] of said.matchAll(/"([^"]*\/integrations\/pi-roam)"/g)) pi('plugin', 'remove', path)
}
// What the link knows about its team lead.
const lead = (): { session?: string; broken?: { why: string } } => {
  try {
    return JSON.parse(readFileSync(join(state, 'state.json'), 'utf8'))
  } catch {
    return {}
  }
}
const enter = async () => {
  const pressed = new Promise((done) => process.stdin.once('data', done))
  while (!trouble && !(await Promise.race([pressed, new Promise((r) => setTimeout(r, 300))])));
  process.stdin.pause()
}
const settle = async () => {
  // A start that was under way can still show up.
  for (let i = 0; i < 60; i++) {
    for (const run of runs().filter((r) => r.works))
      writeFileSync(join(state, 'runs', run.id, 'stop'), '')
    if (i > 2 && !runs().some((r) => r.works)) return
    await new Promise((r) => setTimeout(r, 1000))
  }
  const left = runs().filter((r) => r.works)
  if (left.length) throw Error(`${left.map((r) => r.id)} could not be stopped. See ${state}`)
}
// The team lead must not go on spending when this script is killed.
const guard = () => {
  const code = `const { spawnSync } = require('node:child_process')
const [parent, program, ...args] = process.argv.slice(1)
const end = Date.now() + ${(minutes + 5) * 60000}
setInterval(() => {
  try {
    process.kill(Number(parent), 0)
    if (Date.now() < end) return
  } catch {}
  spawnSync(program, args)
  process.exit()
}, 2000)`
  const args = [String(process.pid), roam[0], ...roam.slice(1), '--dir', pis, 'stop']
  const child = spawn(process.execPath, ['-e', code, ...args], {
    detached: true,
    stdio: 'ignore',
    cwd: homedir(),
  })
  child.unref()
  return child
}
const signedIn = join(pis, 'signed-in-for-the-trial')
let watcher: ReturnType<typeof guard> | undefined
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(signal, () => (trouble ||= 'Stopped by hand'))
try {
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
  mkdirSync(pis, { recursive: true, mode: 0o700 })
  // One that was left behind has the settings of an earlier trial.
  if (running() && !pi('stop').ok) throw Error('The Pi Roam of an earlier trial does not stop')
  watcher = guard()
  const started = pi('start')
  if (!started.ok) throw Error('Pi Roam did not start: ' + started.said)
  if (!model && !existsSync(signedIn)) {
    if (!process.stdin.isTTY)
      throw Error('The first trial needs a terminal, because you have to sign in once.')
    const link = started.said.match(/https?:\/\/\S+/)?.[0]
    console.log(
      `\nThis trial has a Pi Roam of its own, and it needs a model for the team lead. Only this first time:\n\n  1. Open ${link}\n  2. Sign in to a model provider and choose a default model.\n  3. Come back and press Enter.\n`,
    )
    await enter()
    if (trouble) throw Error(trouble)
  }
  // Only now, so that nothing begins before.
  writeFileSync(file, settings, { mode: 0o600 })
  unplug()
  const install = pi('plugin', 'install', plugin, '--yes')
  if (!install.ok) throw Error('The plugin was not installed: ' + install.said)
  pi('plugin', 'on', 'baag.link')
  watcher.kill()
  watcher = guard()
  began = Date.now()
  say('Everything is connected. The team lead begins within ten seconds.')
  let last = ''
  let quiet = 0
  let told = 0
  let broke = ''
  const starts = new Set<string>()
  const ends = Date.now() + minutes * 60000
  while (!trouble) {
    if (Date.now() > ends) trouble = `Not finished after ${minutes} minutes`
    const { session, broken } = lead()
    if (!session && Date.now() - began > 60000)
      trouble = 'The link has no team lead after a minute. See ' + join(pis, 'logs')
    if (broken && broken.why !== broke) say(`A turn of the team lead broke off: ${(broke = broken.why)}`)
    if (broken?.why === 'no_model') {
      rmSync(signedIn, { force: true })
      trouble = 'The team lead has no model. Run this again, sign in and choose a default model.'
    }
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
          const again = pi('restart')
          if (!again.ok) trouble = 'Pi Roam did not start again: ' + again.said
          else say('Pi Roam is back')
        }
      }
    const events = happened()
    for (const e of events.slice(told)) say(`${e.what}: task ${e.task}${e.note ? '\n' + e.note : ''}`)
    told = events.length
    seen.returned ||= events.some((e) => e.what === 'returned' && /bookings|cancel/i.test(e.note ?? ''))
    seen.merged = events.filter((e) => e.what === 'merged').length >= 2
    if (developer.starts() > most.developer || tester.starts() > most.tester) trouble = 'Too many starts'
    seen.asked ||= now.questions.length > 0
    // The team lead has a model that works.
    if (seen.asked) writeFileSync(signedIn, '')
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
  // First the team lead, because it would start others.
  await step('Pi Roam', () => {
    if (running()) {
      unplug()
      pi('stop')
    }
    if (running())
      throw Error('it still runs. Stop it with: ' + [...roam, '--dir', pis, 'stop'].join(' '))
    watcher?.kill()
  })
  await step('The executors', settle)
  await step('The report', () => {
    for (const part of ['runs', 'history.jsonl'])
      if (existsSync(join(state, part)))
        cpSync(join(state, part), join(report, part), { recursive: true })
  })
  await step('The report', () =>
    writeFileSync(join(report, 'history.txt'), git('log', '--graph', '--stat', '-p', 'main')),
  )
  await step('The number of starts', () => {
    const line = (role: keyof typeof most, count: number) =>
      `${role} ${Math.min(count, most[role])} of ${most[role]} at most` +
      (count > most[role] ? ` and ${count - most[role]} refused` : '')
    say(`Starts: ${line('developer', developer.starts())}, ${line('tester', tester.starts())}`)
  })
  // What still works needs its folder.
  if (!runs().some((r) => r.works))
    await step('The product', () => rmSync(dir, { recursive: true, force: true }))
  await step('The studio', () => f.close())
}
say(`Minutes: ${Math.ceil((Date.now() - began) / 60000)}`)
say(trouble ? 'FAILED: ' + trouble : 'PASSED')
say('What the executors were told and answered is in ' + report)
process.exit(trouble ? 1 : 0)
