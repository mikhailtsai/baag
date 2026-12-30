import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  chownSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, type TestContext } from 'node:test'
import { developmentOf, implement, shownOf } from '../src/development.ts'
import { uid } from '../src/graph.ts'
import { hash } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { type VersionManifest } from '../src/version.ts'
import { apply, initialize, publish, ref, type Agent } from '../src/workflow.ts'
import { fixture } from './fixture.ts'
import { withMark, sendNow as send } from './released.ts'

// What the tests of the container for Pi Roam share. Each of their files runs in a process of
// its own, so that they run side by side.

// Settings of the person who runs the tests are neither read nor changed. In a container of
// the tests Git finds them only in its home.
for (const name of Object.keys(process.env)) if (/^(GIT|XDG)_/.test(name)) delete process.env[name]
process.env.GIT_CONFIG_GLOBAL = '/dev/null'

const missing = ['git', 'bash'].some((name) => spawnSync(name, ['--version']).error)
export const skip = missing && 'This needs git and bash'
// Separate users cannot write into Git, and some programs of these tests do.
export const together =
  skip || (!!process.env.BAAG_TEST_APART && 'A program of this test writes into Git by itself')
export const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
const command = join(import.meta.dirname, '../integrations/pi-roam/plugin/work.ts')

// Both programs are played by this one. It writes down what it was asked, and answers with
// the next line of the plan of the test for this role.
const player = `#!/usr/bin/env node
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs')
const { execSync } = require('node:child_process')
const name = process.argv[1].split('/').at(-1)
const args = process.argv.slice(2)
const prompt = readFileSync(0, 'utf8')
const role = /^You split/.test(prompt)
  ? 'techlead'
  : /^You do one/.test(prompt)
    ? 'developer'
    : /^You accept/.test(prompt)
      ? 'accept'
      : 'tester'
const home = process.env.HOME
const plan = JSON.parse(readFileSync(home + '/plan.json', 'utf8'))
const usage = { input_tokens: 1200, cached_input_tokens: 1000, cache_read_input_tokens: 5000, output_tokens: 34 }
const answers = (answer) => {
  if (name === 'claude') {
    console.log(JSON.stringify({ type: 'system', subtype: 'init' }))
    console.log(JSON.stringify({ type: 'result', result: 'ok', usage, structured_output: answer }))
  } else {
    console.log(JSON.stringify({ type: 'turn.completed', usage }))
    writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(answer))
  }
  process.exit(0)
}
// Only the tests of the acceptance plan it. Everywhere else the tech lead finds nothing.
if (role === 'accept' && plan[0]?.role !== role) answers({ accepted: true, missing: '', tasks: [] })
const next = plan.shift()
writeFileSync(home + '/plan.json', JSON.stringify(plan))
const at = (flag) => args[args.indexOf(flag) + 1]
const schema = name === 'claude' ? at('--json-schema') : readFileSync(at('--output-schema'), 'utf8')
appendFileSync(home + '/asked.jsonl', JSON.stringify({ name, role, args, prompt, schema }) + '\\n')
if (!next || next.role !== role || (next.by && next.by !== name)) {
  console.error('Expected ' + JSON.stringify(next) + ', and got ' + name + ' as ' + role)
  process.exit(9)
}
if (next.run) execSync(next.run, { stdio: 'ignore', shell: 'bash' })
// It ends well and has not answered.
if (next.says) {
  console.log(next.says)
  console.error(next.says + ' too')
  process.exit(0)
}
if (next.fails) {
  if (name === 'claude') console.log(JSON.stringify({ type: 'result', is_error: true, result: next.fails }))
  else console.error('ERROR: ' + next.fails)
  process.exit(1)
}
answers(next.answer)
`
export const plan = (...tasks: object[]) => ({
  role: 'techlead',
  answer: {
    possible: true,
    reason: '',
    items: [],
    tasks: tasks.map((t) => ({ text: 'Do it', after: [], careful: false, ...t })),
  },
})
export const shown = [{ claim: 'It works', command: 'cat app.txt', output: 'As it should be' }]
export const builds = (run: string, more = {}) => ({
  role: 'developer',
  run,
  answer: { done: true, answer: 'Done', proof: shown },
  ...more,
})
export const accepts = (more = {}) => ({
  role: 'tester',
  answer: { accepted: true, careful: false, findings: [] },
  ...more,
})
// `again` counts only if the look begins with earlier findings.
export const finds = (what: string, risk = 'medium', more = {}) => ({
  role: 'tester',
  answer: {
    accepted: false,
    careful: false,
    findings: [
      {
        what,
        way: [{ step: 'Every day', rare: false }],
        how: 'Look',
        risk,
        broken: true,
        old: false,
        noted: false,
        again: true,
        ...more,
      },
    ],
  },
})

export const testsFailed =
  'The tests of the product failed. `baag status` in the container shows what they printed.'

// The steps that the commands of these tests take. A run of all files can name one file for them,
// see `pi-roam-flow.ts`.
const own = process.env.BAAG_FLOW ? undefined : mkdtempSync(join(tmpdir(), 'baag-flow-'))
const flow = process.env.BAAG_FLOW ?? join(own!, 'taken')
after(() => own && rmSync(own, { recursive: true, force: true }))

// A studio with an approved release and a key for the work on it. This needs no Git.
export async function shop(t: TestContext, approved = true) {
  const f = await fixture()
  t.after(f.close)
  const p = initialize('Shop', studio(), owner, 'en')
  const approve = (title?: string, item = 'step', fields: object = { title }) => {
    const q = title ? f.store.read(p.id) : p
    const base = q.releases.length
    if (title) {
      apply(q, { op: 'branch', name: 'Next', base }, owner)
      const branch = ref(q.branches.at(-1)!)
      apply(q, { op: 'patch', branch, item, fields, note: 'Edit' }, owner)
    }
    const branches = [ref(q.branches.at(-1)!)]
    apply(q, { op: 'build', name: 'V', base, branches }, owner)
    publish(q, q.candidates.at(-1)!, owner, uid(), Date.now())
    f.store.save(q)
  }
  if (approved) approve()
  else f.store.save(p)
  f.store.run("INSERT INTO users VALUES('u','Owner','',NULL)")
  f.store.run("INSERT INTO members VALUES(?,'u','owner')", p.id)
  const keys = new Set<string>()
  const key = (scope: string, project = p.id, label = scope) => {
    const token = uid()
    const sql = 'INSERT INTO keys(token,project,user,scope,label,expires) VALUES(?,?,?,?,?,?)'
    f.store.run(sql, hash(token), project, 'u', scope, label, Date.now() + 600000)
    if (scope === 'work' && project === p.id) keys.add(token)
    return token
  }
  return {
    ...f,
    approve,
    key,
    keys,
    project: () => f.store.read(p.id),
    state: () => developmentOf(f.store.read(p.id), Date.now())!,
    shown: () => shownOf(f.store.read(p.id), f.store.read(p.id).releases.length)!,
    reads: (seen: VersionManifest) => {
      const q = f.store.read(p.id)
      const done = implement(q, withMark(q, seen), Date.now())
      f.store.save(q)
      return done
    },
    change: (run: (q: ReturnType<typeof f.store.read>) => void) => {
      const q = f.store.read(p.id)
      run(q)
      f.store.save(q)
    },
  }
}

// Users that nobody else has, also no other test, because the command ends all that they run.
// Only root can start something as another one, as in the image.
let users = 100000 + (process.pid % 30000) * 1000
export const newUser = () => ++users
export async function container(
  t: TestContext,
  { apart = !!process.env.BAAG_TEST_APART, format = 'sha1', approved = true } = {},
) {
  const f = await shop(t, approved)
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'baag-container-')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const bin = join(home, 'bin')
  mkdirSync(bin)
  const [builder, checker] = [newUser(), newUser()]
  // What the programs see of the container. In the image each user has a home.
  const outside = apart ? join(home, 'build') : home
  const work = apart ? join(home, 'work') : join(home, '.baag')
  if (apart) {
    chmodSync(home, 0o711)
    for (const path of [outside, work]) mkdirSync(path)
    chownSync(outside, builder, builder)
    chmodSync(outside, 0o700)
  }
  // The image has the command under this name.
  symlinkSync(command, join(bin, 'baag'))
  for (const name of ['claude', 'codex']) {
    writeFileSync(join(bin, name), player)
    chmodSync(join(bin, name), 0o755)
  }
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const remote = join(home, 'remote.git')
  const folder = join(home, 'product')
  git(home, 'init', '--quiet', '--bare', '-b', 'main', '--object-format=' + format, remote)
  // Git before 2.41 does not ask an empty remote for its format.
  execFileSync('git', ['clone', '--quiet', remote, folder], {
    env: { ...process.env, GIT_DEFAULT_HASH: format },
    stdio: 'pipe',
  })
  git(folder, 'config', 'user.name', 'Roam')
  git(folder, 'config', 'user.email', 'roam@example.com')
  const commit = (cwd: string, name: string, text: string) => {
    writeFileSync(join(cwd, name), text)
    git(cwd, 'add', '-A')
    git(cwd, 'commit', '--quiet', '-m', name)
    git(cwd, 'push', '--quiet', 'origin', 'HEAD:main')
  }
  git(folder, 'checkout', '--quiet', '-B', 'main')
  commit(folder, 'app.txt', 'one\n')
  const settings = (more = {}) =>
    writeFileSync(
      join(home, 'baag.json'),
      JSON.stringify({
        baag: f.origin,
        key: f.key('work'),
        folder,
        branch: 'main',
        test: '! grep -rq broken --include=*.txt .',
        manifest: 'public/version.json',
        ...more,
      }),
    )
  settings()
  // In the image of the container they are set for its own users.
  const { BAAG_USERS: _, BAAG_WORK: __, GIT_CONFIG_GLOBAL: ___, ...outer } = process.env
  const env = {
    ...outer,
    // A step that the scheme lacks ends its command.
    BAAG_FLOW: flow,
    HOME: home,
    PATH: bin + ':' + process.env.PATH,
    ...(apart && {
      BAAG_USERS: builder + ',' + checker,
      BAAG_WORK: work,
      BAAG_BUILD_HOME: outside,
      // Without folders that belong to one user alone.
      PATH: [bin, dirname(process.execPath), '/usr/local/bin', '/usr/bin', '/bin'].join(':'),
    }),
  }
  const baag = (...args: string[]) =>
    new Promise<string>((done) =>
      execFile(process.execPath, [join(bin, 'baag'), ...args], { env, encoding: 'utf8' }, (_, out, err) =>
        done(out + err.replaceAll(/^.*Warning.*$|^\(Use .*$/gm, '').trim()),
      ),
    )
  const plays = (answers: object[]) => {
    writeFileSync(join(outside, 'plan.json'), JSON.stringify(answers))
    if (apart) chownSync(join(outside, 'plan.json'), builder, builder)
  }
  return {
    ...f,
    plays,
    home,
    folder,
    outside,
    work,
    builder,
    checker,
    remote,
    git: (...args: string[]) => git(remote, ...args),
    commit,
    settings,
    baag,
    env,
    // Runs a command with exactly these answers of the programs.
    async runs(args: string[], answers: object[], says: RegExp) {
      plays(answers)
      // Baag takes 60 reports in a minute from one key. Real programs need longer for that many.
      const file = join(home, 'baag.json')
      const now = JSON.parse(readFileSync(file, 'utf8'))
      if (f.keys.has(now.key)) writeFileSync(file, JSON.stringify({ ...now, key: f.key('work') }))
      const text = await baag(...args)
      assert.match(text, says)
      assert.deepEqual(JSON.parse(readFileSync(join(outside, 'plan.json'), 'utf8')), [], text)
      return text
    },
    asked: () =>
      readFileSync(join(outside, 'asked.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map(
          (l) =>
            JSON.parse(l) as {
              name: string
              role: string
              args: string[]
              prompt: string
              schema: string
            },
        ),
    memory: () => JSON.parse(readFileSync(join(home, '.baag/work.json'), 'utf8')),
  }
}
export const all = ['step', 'balance', 'refund', 'screen']

export const whole = plan({ number: 1, title: 'All', items: all })

// The owner sends the release again after a block.
export const resend = (c: Awaited<ReturnType<typeof container>>, edition = 1) =>
  c.change((q) => send(q, owner, { release: 1, edition }))
export const branches = (c: Awaited<ReturnType<typeof container>>) =>
  execFileSync('git', ['branch', '--list', '--format=%(refname:short) %(objectname)', 'baag/earlier-*'], {
    cwd: c.folder,
    encoding: 'utf8',
  }).trim()
export const settingsOf = (c: { home: string }) =>
  JSON.parse(readFileSync(join(c.home, 'baag.json'), 'utf8'))

export const versionOf = (c: Awaited<ReturnType<typeof container>>) =>
  execFileSync('git', ['show', 'main:public/version.json'], { cwd: c.remote, encoding: 'utf8' })

// As BAAG 0.5.0 has written it.
export const older = (c: Awaited<ReturnType<typeof container>>) => {
  const { approval, key, stood: _, pushing: __, forgot: ___, ...rest } = c.memory()
  const memory = { release: approval.release, key: key.slice(key.indexOf('.') + 1), ...rest }
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify(memory))
}

// The keeper runs in the process of the test.
export function inside(t: TestContext, c: { home: string; work: string }) {
  const home = process.env.HOME
  t.after(() => {
    process.env.HOME = home
    delete process.env.BAAG_WORK
  })
  process.env.HOME = c.home
  process.env.BAAG_WORK = c.work
}

// Plays the end of a push: the line runs in place of the first one, with the real Git in $git.
export const pushes = (c: { home: string }, line: string, command = 'push') => {
  const real = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const file = join(c.home, 'bin/git')
  writeFileSync(
    file,
    `#!/usr/bin/env bash\ngit=${real}\n[ "$1" = ${command} ] || exec $git "$@"\nrm "$0"\n${line}\n`,
  )
  chmodSync(file, 0o755)
}
// Somebody else with a clone of the product. What they do is a command for the shell, so that a
// program can do it too in the middle of its work.
export const somebody = (c: { home: string; remote: string }, first: string) => {
  const other = join(c.home, 'somebody')
  execFileSync('git', ['clone', '--quiet', c.remote, other])
  for (const [name, value] of Object.entries({ name: 'Other', email: 'other@example.com' }))
    execFileSync('git', ['config', 'user.' + name, value], { cwd: other })
  const latest = `cd ${other} && git fetch -q origin && git reset -q --hard origin/main`
  const run = (line: string) => execFileSync('bash', ['-ec', line], { stdio: 'pipe', encoding: 'utf8' })
  return {
    other,
    run,
    commits: `${latest} && echo $RANDOM$RANDOM >> other.txt && git add -A && git commit -qm Other && git push -q origin HEAD:main`,
    undo: {
      'put back': `git --git-dir=${c.remote} update-ref refs/heads/main ${first}`,
      'undone by a new commit': `${latest} && git revert --no-edit ${first}..HEAD && git push -q origin HEAD:main`,
    },
  }
}
export const ways = ['put back', 'undone by a new commit'] as const

// The keeper asks the server only every ten minutes, so each look here is a new keeper.
export const looks = async (c: Awaited<ReturnType<typeof container>>) => {
  const file = join(import.meta.dirname, '../integrations/pi-roam/plugin/news.ts')
  const code = `const { news } = await import(${JSON.stringify(file)}); console.log(JSON.stringify({ news: await news({ sessions: {}, count: 0, at: 0, tries: 0 }) }))`
  return new Promise<{ news?: object }>((done, fail) =>
    execFile(process.execPath, ['--input-type=module', '-e', code], { env: c.env }, (e, out) =>
      e ? fail(e) : done(JSON.parse(out)),
    ),
  )
}
export const linesOf = (file: string) =>
  existsSync(file) ? readFileSync(file, 'utf8').split('\n').length - 1 : 0
export const remember = (c: Awaited<ReturnType<typeof container>>, more: object) =>
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...c.memory(), ...more }))

type Container = Awaited<ReturnType<typeof container>>
// What was sent back in a task stays with all items that the task had then, also once it is done. If
// somebody opens it again, it gets a full look with all of that.
export const stays = (c: Container) => {
  const { seen } = c.memory()
  const { findings, tasks } = c.state()
  const back = findings.filter((f) => f.task && f.stops !== false)
  assert.ok(back.length)
  for (const { task, text, items = [] } of back) {
    const one = seen[task!]
    assert.ok(one.past.join('\n').includes(text), text)
    for (const item of items) assert.ok(one.items.includes(item), item)
    if (tasks.find((t) => t.number === task)!.state !== 'done') continue
    assert.deepEqual([one.looked, one.at], [0, undefined])
    const said = one.findings.map((f: { text: string }) => f.text)
    assert.equal(said.join('\n'), one.past.join('\n'))
  }
}
// A program that waits until the test lets it go on, and what the test does meanwhile.
export const waits =
  'touch "$HOME/waits"; for i in {1..400}; do [ -e "$HOME/go" ] && break; sleep 0.05; done; rm -f "$HOME/waits" "$HOME/go"'
export async function during(c: Container, args: string[], answers: object[], act: () => Promise<void>) {
  c.plays(answers)
  const command = c.baag(...args)
  for (let i = 0; !existsSync(join(c.outside, 'waits')); i++) {
    assert.ok(i < 800, 'No program waits')
    await new Promise((done) => setTimeout(done, 25))
  }
  await act()
  writeFileSync(join(c.outside, 'go'), '')
  return command
}
// What stands between the container and Baag. `act` can answer in the place of Baag, or change its
// answer.
type Task = { number: number; state?: string; rev?: number }
type Report = { op: string; tasks?: Task[]; runs?: { node: string; state: string }[] }
export async function between(
  t: TestContext,
  c: Container,
  act: (
    tasks: Task[],
    pass: () => Promise<{ status: number; text: string }>,
    report: Report | undefined,
    called: { offset?: number },
  ) => Promise<{
    status: number
    text: string
  }>,
  more: object = {},
) {
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    const called = body && JSON.parse(body)
    const headers = Object.fromEntries(
      Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length'].includes(k)),
    ) as Record<string, string>
    const report = called?.params?.arguments?.report as Report | undefined
    const pass = async () => {
      const r = await fetch(c.origin + req.url, { method: req.method, headers, ...(body && { body }) })
      return { status: r.status, text: await r.text() }
    }
    const answer = await act(report?.tasks ?? [], pass, report, called?.params?.arguments ?? {}).catch(
      (e) => {
        // Whoever asked has gone meanwhile, and the test and its Baag can have ended too.
        if (!res.destroyed) throw e
      },
    )
    if (!answer) return
    const { status, text } = answer
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(text)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => server.close())
  c.settings({ ...more, baag: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })
}
