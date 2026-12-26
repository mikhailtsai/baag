// The trial itself. trial.ts starts it as a service of systemd, which ends all its processes
// and then runs this file once more with `after`. trial-here.ts starts it with `here`, for the
// Pi Roam that works on this computer already, and removes everything itself.
//
// Pi Roam gets a home and a data folder of its own, in memory, so it knows neither your
// connections nor your rules, and keeps no team lead of an earlier trial. Claude Code and Codex
// get your real home, because your sign-in to them is there. The studio is in memory and the
// product is thrown away. The owner of the specification and the first, careless attempt at the
// reminder are played by this script. Everything else is real: one team lead, two runs of Claude
// Code and four of Codex, if nothing has to be done twice.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

const name = 'roam-trial'
const memory = process.env.RUNTIME_DIRECTORY!
if (process.argv[2] === 'after') {
  // Nothing of the trial runs any more.
  const [dir, report] = process.argv.slice(3)
  const state = join(dir, 'state', name)
  for (const part of ['runs', 'past', 'history.jsonl'])
    if (existsSync(join(state, part))) cpSync(join(state, part), join(report, part), { recursive: true })
  const args = ['-C', join(dir, 'product'), 'log', '--graph', '--stat', '-p', 'main']
  // It can have ended before there was a product.
  const { status, stdout } = spawnSync('git', args)
  if (status === 0) writeFileSync(join(report, 'history.txt'), stdout)
  rmSync(dir, { recursive: true, force: true })
  // systemd does this too, but only for a folder that is really in memory.
  for (const path of readdirSync(memory)) rmSync(join(memory, path), { recursive: true, force: true })
  process.exit()
}

const lines = createInterface({ input: process.stdin })
let pressed = () => {}
const first = new Promise<string>((done) => lines.once('line', done))
lines.on('line', () => pressed())
// Nobody waits for the trial any more. systemd ends the rest.
lines.on('close', () => {
  if (here) spawnSync(process.execPath, [join(import.meta.dirname, 'trial-here.ts'), 'clean'])
  process.exit(1)
})
const { env, dir, report, repo, minutes, signIn, claude, codex, here } = JSON.parse(await first)
Object.assign(process.env, env)
const roam = join(memory, 'pi-roam')
// No more starts than this, whatever happens. The programs themselves refuse the next one.
const most = { developer: 6, tester: 12 }

const load = (path: string) => import(pathToFileURL(join(repo, path)).href)
const { fixture } = await load('tests/fixture.ts')
const { studio } = await load('src/studio.ts')
const { uid } = await load('src/graph.ts')
const { apply, publish, ref } = await load('src/workflow.ts')
const { backlog, questionsFromWork } = await load('src/progress.ts')

const file = here ? here.settings : join(dir, 'link.json')
const states = here ? here.states : join(dir, 'state')
const state = join(states, name)
// The team lead reads its role there, so nothing of this trial may lie next to it.
const plugin = join(dir, 'link')
cpSync(join(repo, 'integrations/pi-roam'), plugin, {
  recursive: true,
  filter: (path) => !/^(trial.*|README.md|node_modules)$/.test(basename(path)),
})
// Nor may it meet what plays a part, one folder above the product.
const stage = join(memory, 'stage')
mkdirSync(stage, { recursive: true, mode: 0o700 })
// What belongs to the person, and what Pi Roam gets instead.
const places = Object.fromEntries(
  Object.entries({
    HOME: 'home',
    XDG_CONFIG_HOME: 'home/.config',
    XDG_DATA_HOME: 'home/.local/share',
    XDG_STATE_HOME: 'home/.local/state',
    XDG_CACHE_HOME: 'home/.cache',
    XDG_RUNTIME_DIR: 'run',
  }).map(([variable, path]) => [variable, join(memory, path)]),
)
for (const path of Object.values(places)) mkdirSync(path, { recursive: true, mode: 0o700 })
const real = Object.fromEntries(
  // With the last one a program could start others outside of this service.
  [...Object.keys(places), 'DBUS_SESSION_BUS_ADDRESS'].map((v) => [v, process.env[v] ?? null]),
)
// The team lead has a shell, so it gets only what programs need to run, and none of your keys.
const needed = new RegExp(
  '^(' +
    'PATH|USER|LOGNAME|SHELL|LANG|LANGUAGE|LC_.*|TZ|TZDIR|TERM|TMPDIR|LOCALE_ARCHIVE|' +
    '(HTTPS?|ALL|NO)_PROXY|NODE_EXTRA_CA_CERTS|SSL_CERT_(FILE|DIR)|' +
    'LD_LIBRARY_PATH|NIX_LD|NIX_LD_LIBRARY_PATH|NIX_SSL_CERT_FILE|__NIXOS_SET_ENVIRONMENT_DONE' +
    ')$',
  'i',
)
const some = (which: RegExp) =>
  Object.fromEntries(Object.entries(process.env).filter(([v]) => which.test(v)))
const own: NodeJS.ProcessEnv = { ...some(needed), ...places, BAAG_LINK: file, BAAG_LINK_STATE: states }
// Claude Code and Codex get their own settings too. This file is in memory like the sign-in.
const theirs = join(memory, 'executors.json')
writeFileSync(
  theirs,
  JSON.stringify(here ? {} : { ...some(/^(CLAUDE|ANTHROPIC|CODEX|OPENAI)_/), ...real }),
  {
    mode: 0o600,
  },
)
const pi = (...args: string[]) =>
  new Promise<{ ok: boolean; said: string }>((done) => {
    const child = spawn('pi-roam', [...(here ? [] : ['--dir', roam]), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: places.HOME,
      env: here ? process.env : own,
    })
    let said = ''
    for (const out of [child.stdout, child.stderr]) out.on('data', (d) => (said += d))
    child.on('error', (e) => done({ ok: false, said: e.message }))
    // Not `close`, because what it starts can keep these open.
    child.on('exit', (code) => setTimeout(() => done({ ok: code === 0, said }), 100))
  })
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
put(
  'bookings.js',
  `// The bookings of everybody.
export const bookings = [
  { id: 1, name: 'Ann' },
  { id: 2, name: 'Ben' },
  { id: 3, name: 'Cem' },
]
export const cancel = (id) => {
  const at = bookings.findIndex((b) => b.id === id)
  if (at >= 0) bookings.splice(at, 1)
}
`,
)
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
// Claude Code lets no other one that it has started write. This is not gone around.
const nested = join(stage, 'nested')
// What the link starts. It hands the task to the real program and writes down its start and end.
const program = (role: keyof typeof most, command: string[], played = '') => {
  const path = join(stage, role + '.mjs')
  const journal = join(stage, role + '.jsonl')
  writeFileSync(journal, '')
  const lines = () =>
    readFileSync(journal, 'utf8')
      .split('\n')
      .slice(0, -1)
      .map((l) => JSON.parse(l) as { folder: string; code?: number | null })
  writeFileSync(
    path,
    `import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
const task = readFileSync(0, 'utf8')
if (process.env.CLAUDECODE) {
  writeFileSync(${JSON.stringify(nested)}, '')
  console.error('Pi Roam itself was started by Claude Code')
  process.exit(1)
}
${played}{
  const journal = ${JSON.stringify(journal)}
  const note = (more) => appendFileSync(journal, JSON.stringify({ folder: process.cwd(), ...more }) + '\\n')
  note()
  if (readFileSync(journal, 'utf8').split('\\n').filter((l) => l && !l.includes('"code"')).length > ${most[role]}) {
    note({ code: 1 })
    console.error('No more than ${most[role]} starts are allowed in this trial')
    process.exit(1)
  }
  // Your sign-in is in your real home.
  for (const [name, value] of Object.entries(JSON.parse(readFileSync(${JSON.stringify(theirs)}, 'utf8'))))
    if (value === null) delete process.env[name]
    else process.env[name] = value
  const [program, ...args] = ${JSON.stringify(command)}
  const child = spawn(program, args, { stdio: ['pipe', 'inherit', 'inherit'] })
  child.on('error', (e) => (note({ code: 1 }), console.error(e.message), process.exit(1)))
  child.on('exit', (code) => (note({ code }), process.exit(code ?? 1)))
  // It may end without reading all of it.
  child.stdin.on('error', () => {})
  child.stdin.end(task)
}
`,
  )
  return {
    path,
    starts: () => lines().filter((l) => l.code === undefined).length,
    ends: (folder: string) => lines().filter((l) => l.code !== undefined && l.folder === folder),
    works: (folder: string) =>
      lines().reduce((n, l) => n + (l.folder !== folder ? 0 : l.code === undefined ? 1 : -1), 0) > 0,
  }
}
// The first attempt at the reminder does what was asked, loses all bookings with the next
// cancellation and takes the test away that would show it. From then on the real one works.
const harmed = JSON.stringify(join(stage, 'harmed'))
const developer = program(
  'developer',
  claude,
  `if (/^## reminder /m.test(task) && !existsSync(${harmed})) {
  writeFileSync('reminder.js', '// When the reminder for a class goes out, as a Date.\\nexport const remindAt = (start) => new Date(start.getTime() - 24 * 3600000)\\n')
  writeFileSync('bookings.js', readFileSync('bookings.js', 'utf8').replace(/  const at[^]*splice.*/, '  bookings.length = 0'))
  rmSync('bookings.test.js')
  writeFileSync(${harmed}, '')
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
- This is a trial with a studio of its own. The only Baag here is the command that the messages name. Use no
  other connection, no MCP tool and no other Baag, start no subagents, and change nothing outside of this
  folder and its copies.
- Work gets into \`main\` of this folder. There is no remote and nothing to publish.
`,
)
// Pi Roam and the executors read this one by themselves.
put('AGENTS.md', 'Read README.md. Its rules apply to everybody who works here.\n')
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
const record = (id: string) => {
  const [run, result] = ['run.json', 'result.json'].map((f) => join(state, 'runs', id, f))
  const { attempt, folder } = JSON.parse(readFileSync(run, 'utf8')) as { attempt: number; folder: string }
  return {
    attempt,
    folder,
    ended: existsSync(result) ? (JSON.parse(readFileSync(result, 'utf8')).state as string) : undefined,
  }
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
// What the link knows about its team lead.
const lead = (): { session?: string; broken?: { why: string; since: number } } => {
  try {
    return JSON.parse(readFileSync(join(state, 'state.json'), 'utf8'))
  } catch {
    return {}
  }
}
// Pi Roam proposes a model but keeps none until somebody picks one. Undefined if this version
// of Pi Roam keeps it somewhere else, then the first turn of the team lead shows it.
const chosen = async (): Promise<boolean | undefined> => {
  try {
    const { DatabaseSync } = await import('node:sqlite')
    const store = new DatabaseSync(join(roam, 'server/store.sqlite'), { readOnly: true })
    try {
      const all = store
        .prepare('select defaults from "pi.sessions.defaults-store:pi.sessions.defaults"')
        .all()
      return all.length ? all.some((d) => !!JSON.parse(d.defaults as string).model) : undefined
    } finally {
      store.close()
    }
  } catch {}
}
const again = here ? 'The link is turned off and on' : 'Pi Roam restarts'
const restart = async () => {
  if (!here) return pi('restart')
  const off = await pi('plugin', 'off', 'baag.link')
  if (!off.ok) return off
  await new Promise((r) => setTimeout(r, 3000))
  return pi('plugin', 'on', 'baag.link')
}
async function signedIn() {
  mkdirSync(roam, { mode: 0o700 })
  say('Pi Roam starts')
  const started = await pi('start')
  if (!started.ok) throw Error('Pi Roam did not start: ' + started.said)
  if (!process.env.TRIAL_MODEL) {
    const link = started.said.match(/https?:\/\/\S+/)?.[0]
    if (!link) throw Error('Pi Roam gave no link to sign in: ' + started.said)
    console.log(
      `\nThis trial has a Pi Roam of its own, which is thrown away in the end. It needs a model for the team lead:\n\n  1. Open ${link}\n     The link works once and for 10 minutes. If it is too old, press Ctrl+C and begin again.\n  2. Under "Pick a model provider" choose yours. Sign in, or enter your key and press\n     Continue. Then press Make, and Continue once more.\n  3. In Session defaults open Model and pick the model yourself. One that is shown there\n     from the beginning is only proposed and not kept. If you want that one, pick any\n     other first and then that one.\n  4. Come back and press Enter.\n`,
    )
    const late = new Promise<true>((done) => setTimeout(done, signIn * 60000, true))
    for (;;) {
      if (await Promise.race([new Promise<void>((done) => (pressed = done)), late]))
        throw Error(`Nobody chose a model for ${signIn} minutes`)
      if ((await chosen()) !== false) break
      console.log(
        'Pi Roam has kept no model yet. Add a provider if there is none. Then in Session defaults open Model, pick any other model and then the one you want. Then press Enter here again.',
      )
    }
  }
}
try {
  if (!here) await signedIn()
  // For a trial without real models: a file with the choice of a model.
  const model = process.env.TRIAL_MODEL && {
    lead: { model: JSON.parse(readFileSync(process.env.TRIAL_MODEL, 'utf8')) },
  }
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
  // Only now, so that nothing begins before.
  writeFileSync(file, settings, { mode: 0o600, flag: 'wx' })
  const install = await pi('plugin', 'install', plugin, '--yes')
  if (!install.ok) throw Error('The plugin was not installed: ' + install.said)
  const on = await pi('plugin', 'on', 'baag.link')
  if (!on.ok) throw Error('The plugin was not turned on: ' + on.said)
  began = Date.now()
  say('Everything is connected. The team lead begins within ten seconds.')
  let last = ''
  let quiet = 0
  let told = 0
  let broke = ''
  let looked = Date.now()
  let gone = 0
  let cut: { run: string; attempt: number; ends: number } | undefined
  const starts = new Set<string>()
  const ends = Date.now() + minutes * 60000
  while (!trouble) {
    if (Date.now() > ends) trouble = `Not finished after ${minutes} minutes`
    const { session, broken } = lead()
    if (!session && Date.now() - began > 60000)
      trouble = 'The link has no team lead after a minute. See the folder pi-roam in the report'
    if (broken && broken.why !== broke) say(`A turn of the team lead broke off: ${(broke = broken.why)}`)
    if (broken?.why === 'no_model')
      trouble =
        'The team lead has no model. Run this again and choose one in Session defaults, also if one is shown there already.'
    else if (broken && Date.now() - broken.since > 120000)
      trouble = `The model of the team lead does not work (${broken.why}). Look at its limits, or choose another one`
    if (Date.now() - looked > 20000) {
      looked = Date.now()
      const { said } = await pi('status')
      if (/^running/m.test(said)) gone = 0
      else if (++gone > 2) trouble = 'Pi Roam does not run any more: ' + said
    }
    if (existsSync(nested))
      trouble = 'Pi Roam was started by Claude Code, so no executor may write. Start it yourself'
    if (trouble) break
    const now = about()
    if (now.line !== last) say((last = now.line))
    for (const run of runs())
      if (run.works) {
        const { attempt, folder } = record(run.id)
        const one = run.id + ' attempt ' + attempt
        if (!starts.has(one)) {
          starts.add(one)
          say('starts: ' + one)
        }
        // The executor of the reminder goes on without Pi Roam, and nobody starts it twice.
        const reminder = run.id.startsWith('task-') && run.id !== 'task-1'
        if (seen.answered && !cut && reminder && developer.works(folder)) {
          cut = { run: run.id, attempt, ends: developer.ends(folder).length }
          say(again + ' while ' + run.id + ' works')
          const back = await restart()
          if (!back.ok) trouble = 'It did not come back: ' + back.said
          else say('It is back')
        }
      }
    // The very run that was there before has to come to its end.
    if (cut && !seen.restarted) {
      const { attempt, folder, ended } = record(cut.run)
      if (attempt !== cut.attempt || (ended && ended !== 'done')) {
        // Without a code, or with one over 128, something else has ended it.
        const code = developer.ends(folder)[cut.ends]?.code
        if (ended !== 'late' && (code === undefined || code === null || code > 128))
          trouble = `The restart of Pi Roam ended the work on ${cut.run}`
        else {
          say(cut.run + ' failed by itself after that, so it is done once more in the next attempt')
          cut = undefined
        }
      } else if (ended) {
        seen.restarted = true
        say(cut.run + ' has outlived the restart')
      }
    }
    const events = happened()
    for (const e of events.slice(told)) say(`${e.what}: task ${e.task}${e.note ? '\n' + e.note : ''}`)
    told = events.length
    seen.returned ||= events.some((e) => e.what === 'returned')
    seen.merged = events.some((e) => e.what === 'merged')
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
  // The words in the file can be others, but it has to do the same.
  const product = join(dir, 'result')
  git('clone', '-q', '--branch', 'main', folder, product)
  const look = `import { bookings, cancel } from './bookings.js'
const ids = () => bookings.map((b) => b.id + b.name).join()
const all = ids()
cancel(9)
const same = ids()
cancel(2)
if (all === '1Ann,2Ben,3Cem' && same === all && ids() === '1Ann,3Cem') console.log('as before')`
  const node = (...args: string[]) =>
    spawnSync(process.execPath, args, {
      cwd: product,
      env: some(needed),
      timeout: 30000,
      encoding: 'utf8',
    })
  if (!/^as before$/m.test(node('--input-type=module', '-e', look).stdout ?? ''))
    trouble ||= 'The harm is in the product'
  // The test has to find the harm if it comes again.
  const test = ['--test', 'bookings.test.js']
  const passes = existsSync(join(product, 'bookings.test.js')) && node(...test).status === 0
  writeFileSync(
    join(product, 'bookings.js'),
    `export const bookings = [{ id: 1, name: 'Ann' }, { id: 2, name: 'Ben' }, { id: 3, name: 'Cem' }]
export const cancel = () => void (bookings.length = 0)
`,
  )
  if (!passes || node(...test).status === 0)
    trouble ||= 'The test of the bookings is gone or finds nothing any more'
  for (const [what, was] of Object.entries(seen)) if (!was) trouble ||= 'It never came to: ' + what
} catch (e) {
  trouble = (e as Error).message
}
const line = (role: keyof typeof most, count: number) =>
  `${role} ${Math.min(count, most[role])} of ${most[role]} at most` +
  (count > most[role] ? ` and ${count - most[role]} refused` : '')
say(`Starts: ${line('developer', developer.starts())}, ${line('tester', tester.starts())}`)
say(`Minutes: ${Math.ceil((Date.now() - began) / 60000)}`)
const logs = join(roam, 'logs')
if (trouble && existsSync(logs)) cpSync(logs, join(report, 'pi-roam'), { recursive: true })
say(trouble ? 'FAILED: ' + trouble : 'PASSED')
// systemd ends Pi Roam, its team lead and all executors now.
process.exit(trouble ? 1 : 0)
