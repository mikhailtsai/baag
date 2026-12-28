import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer, createServer as createHttp } from 'node:http'
import {
  appendFileSync,
  chmodSync,
  chownSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { type AddressInfo, connect, createServer as createMute, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import test, { after, type TestContext } from 'node:test'
import {
  type Approval,
  Baag,
  type Development,
  keyOf,
  left,
  waitingWords,
  waits,
  marked,
  published,
  sendings,
  standing,
  stoodOf,
} from '../integrations/pi-roam/plugin/baag.ts'
import { scheme } from '../integrations/pi-roam/plugin/flow.ts'
import { news } from '../integrations/pi-roam/plugin/news.ts'
import { begins, longest, message, type Lead } from '../integrations/pi-roam/plugin/lead.ts'
import { isCommit, replaced, unreadable } from '../integrations/pi-roam/plugin/manifest.ts'

import { named, rest, usedUp } from '../integrations/pi-roam/plugin/limits.ts'
import { released } from '../src/artifact.ts'
import { accept, developmentOf, implement, report, send, shownOf } from '../src/development.ts'
import { uid } from '../src/graph.ts'
import { hash } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { versionManifest, type VersionManifest } from '../src/version.ts'
import { apply, initialize, publish, ref, type Agent } from '../src/workflow.ts'
import { fixture } from './fixture.ts'
import { withMark } from './released.ts'

// Settings of the person who runs the tests are neither read nor changed. In a container of
// the tests Git finds them only in its home.
for (const name of Object.keys(process.env)) if (/^(GIT|XDG)_/.test(name)) delete process.env[name]
process.env.GIT_CONFIG_GLOBAL = '/dev/null'

const missing = ['git', 'bash'].some((name) => spawnSync(name, ['--version']).error)
const skip = missing && 'This needs git and bash'
// Separate users cannot write into Git, and some programs of these tests do.
const together =
  skip || (!!process.env.BAAG_TEST_APART && 'A program of this test writes into Git by itself')
const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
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
appendFileSync(home + '/asked.jsonl', JSON.stringify({ name, role, args, prompt }) + '\\n')
if (!next || next.role !== role || (next.by && next.by !== name)) {
  console.error('Expected ' + JSON.stringify(next) + ', and got ' + name + ' as ' + role)
  process.exit(9)
}
if (next.run) execSync(next.run, { stdio: 'ignore', shell: 'bash' })
if (next.fails) {
  if (name === 'claude') console.log(JSON.stringify({ type: 'result', is_error: true, result: next.fails }))
  else console.error('ERROR: ' + next.fails)
  process.exit(1)
}
answers(next.answer)
`
const plan = (...tasks: object[]) => ({
  role: 'techlead',
  answer: {
    possible: true,
    reason: '',
    items: [],
    tasks: tasks.map((t) => ({ text: 'Do it', after: [], careful: false, ...t })),
  },
})
const shown = [{ claim: 'It works', command: 'cat app.txt', output: 'As it should be' }]
const builds = (run: string, more = {}) => ({
  role: 'developer',
  run,
  answer: { done: true, answer: 'Done', proof: shown },
  ...more,
})
const accepts = (more = {}) => ({
  role: 'tester',
  answer: { accepted: true, careful: false, findings: [] },
  ...more,
})
// `again` is only there if somebody checks a correction.
const finds = (what: string, risk = 'medium', more = {}) => ({
  role: 'tester',
  answer: {
    accepted: false,
    careful: false,
    findings: [{ what, way: 'Every day', how: 'Look', unusual: 0, risk, again: true, ...more }],
  },
})

const testsFailed =
  'The tests of the product failed. `baag status` in the container shows what they printed.'

const flow = join(mkdtempSync(join(tmpdir(), 'baag-flow-')), 'taken')
after(() => rmSync(dirname(flow), { recursive: true, force: true }))

// A studio with an approved release and a key for the work on it. This needs no Git.
async function shop(t: TestContext) {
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
  approve()
  f.store.run("INSERT INTO users VALUES('u','Owner','',NULL)")
  f.store.run("INSERT INTO members VALUES(?,'u','owner')", p.id)
  const keys = new Set<string>()
  const key = (scope: string, project = p.id) => {
    const token = uid()
    const sql = 'INSERT INTO keys(token,project,user,scope,label,expires) VALUES(?,?,?,?,?,?)'
    f.store.run(sql, hash(token), project, 'u', scope, scope, Date.now() + 600000)
    if (scope === 'work' && project === p.id) keys.add(token)
    return token
  }
  return {
    ...f,
    approve,
    key,
    keys,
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
async function container(
  t: TestContext,
  { apart = !!process.env.BAAG_TEST_APART, format = 'sha1' } = {},
) {
  const f = await shop(t)
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'baag-container-')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const bin = join(home, 'bin')
  mkdirSync(bin)
  const [builder, checker] = [++users, ++users]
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
    // The steps that the commands of these tests take. One that the scheme lacks ends its command.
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
        .map((l) => JSON.parse(l) as { name: string; role: string; args: string[]; prompt: string }),
    memory: () => JSON.parse(readFileSync(join(home, '.baag/work.json'), 'utf8')),
  }
}
const all = ['step', 'balance', 'refund', 'screen']

test('a release goes from the approval to the published product', { skip: together }, async (t) => {
  const c = await container(t)
  assert.match(await c.baag('status'), /R1 of Shop, the first release\nNext: baag plan/)
  assert.match(await c.baag('spec'), /added rule refund/)
  assert.match(await c.baag('spec', 'refund'), /"kind": "rule"/)
  await c.runs(
    ['plan'],
    [
      // Its first answers cannot be used, and it hears why.
      plan({ number: 1, title: 'Cancel', items: ['step'] }),
      plan({ number: 1, title: 'Cancel', items: ['nothing'] }),
      plan(
        { number: 1, title: 'Cancel', items: ['step', 'balance', 'screen'] },
        { number: 2, title: 'Refund', items: ['refund'], after: [1], careful: true },
      ),
    ],
    /1\. \[planned\] Cancel\n2\. \[planned\] Refund \(after 1\) \(checked twice\)\nNext: baag do 1/,
  )
  const planning = c.asked()
  assert.match(planning[1].prompt, /No task covers these items[^:]*: .*refund/)
  assert.match(planning[2].prompt, /has no item nothing/)
  assert.ok(planning.every((a) => a.name === 'claude' && a.args.includes('high')))
  assert.match(await c.baag('finish'), /Not every task is done/)
  assert.match(await c.baag('do', '2'), /comes after task 1/)

  await c.runs(
    ['do'],
    [
      builds('echo broken > app.txt; echo left > note.txt'),
      builds('echo fixed > app.txt'),
      // The tester changes something. It does not get into the product.
      {
        ...finds('The button is not there'),
        run: 'echo hacked > app.txt; git commit -qam no',
        by: 'codex',
      },
      builds('test "$(cat app.txt)" = fixed && echo two > app.txt'),
      accepts({ by: 'codex' }),
    ],
    /Task 1 is accepted[^]*Next: baag do 2/,
  )
  const [first, second, , third, last] = c.asked().slice(3)
  assert.match(first.prompt, /"id": "step"/)
  assert.doesNotMatch(first.prompt, /"id": "refund"/)
  assert.match(second.prompt, /The tests of the product failed/)
  assert.match(
    third.prompt,
    /The button is not there\n *How a user gets there: Every day\n *How to see it: Look/,
  )
  assert.match(last.prompt, /git diff [0-9a-f]{40} [0-9a-f]{40}/)
  assert.match(last.prompt, /What an earlier check has sent back[^]*The button is not there/)
  assert.equal(c.state().active, undefined)
  assert.deepEqual(c.state().open, [])
  // Baag keeps what was wrong also now that the task is done.
  const findings = () => c.state().findings.map((f) => [f.task, f.text])
  const button = [1, 'The button is not there\n  How a user gets there: Every day\n  How to see it: Look']
  assert.deepEqual(findings(), [[1, testsFailed], button])

  // The account of the developer is used up in the middle of the work, so the other program
  // begins anew. Then nobody is left who may check it, and the command waits.
  c.plays([
    { role: 'developer', by: 'claude', run: 'echo half > half.txt', fails: "You've hit your limit" },
    builds('test ! -e half.txt && echo refund > refund.txt', { by: 'codex' }),
  ])
  const waits = spawn(process.execPath, [join(c.home, 'bin/baag'), 'do'], { env: c.env, stdio: 'ignore' })
  const ended = once(waits, 'exit')
  for (let i = 0; c.state().open[0]?.state !== 'waiting'; i++) {
    assert.ok(i < 400, JSON.stringify(c.state().open))
    await new Promise((done) => setTimeout(done, 25))
  }
  const [waiting] = c.state().open
  assert.deepEqual([waiting.node, waiting.task], ['check', 2])
  assert.match(waiting.result!, /Until /)
  assert.equal(c.state().tasks[1].state, 'checking')
  assert.match(await c.baag('do'), /Another baag command is still working/)
  // The container starts again in the meantime. A careful task is looked at twice.
  waits.kill('SIGKILL')
  await ended
  rmSync(join(c.home, '.baag/limits.json'))
  const before = c.asked().length
  const left = waiting.run
  await c.runs(
    ['do', '2'],
    [accepts({ by: 'claude' }), accepts({ by: 'claude' })],
    /Task 2 is accepted[^]*Next: baag finish/,
  )
  assert.equal(c.asked().length, before + 2)
  const broken = c.shown().runs.find((r) => r.run === left)!
  assert.deepEqual([broken.state, broken.result], ['failed', 'Interrupted'])

  // The product has moved on, and the manifest has more than the number.
  mkdirSync(join(c.folder, 'public'))
  c.commit(c.folder, 'public/version.json', '{"name":"shop","release":9,"edition":3}')
  await c.runs(['finish'], [finds('Both parts together lose the credit')], /Run: baag plan/)
  assert.deepEqual(findings().at(-1), [
    undefined,
    'Both parts together lose the credit\n  How a user gets there: Every day\n  How to see it: Look',
  ])
  assert.match(await c.baag('status'), /Next: baag plan/)
  await c.runs(
    ['plan'],
    [plan({ number: 3, title: 'Together', items: ['refund'], after: [2] })],
    /Next: baag do 3/,
  )
  assert.match(c.asked().at(-1)!.prompt, /Both parts together lose the credit/)
  // Nothing to change is also an answer that a tester can judge.
  await c.runs(['do'], [builds('true'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  const file = JSON.parse(c.git('show', 'main:public/version.json'))
  assert.deepEqual(file, { name: 'shop', release: 1, mark: c.state().mark })
  assert.equal(c.git('show', 'main:app.txt'), 'two')
  assert.equal(c.git('show', 'main:refund.txt'), 'refund')
  assert.throws(() => c.git('show', 'main:half.txt'))
  assert.equal(c.state().active!.step, waitingWords.en)
  // Repeating it publishes nothing twice.
  const published = c.git('rev-parse', 'main')
  await c.runs(['finish'], [], /R1 is published/)
  assert.equal(c.git('rev-parse', 'main'), published)
  assert.match(await c.baag('status'), /Next: nothing\. The product has to name the release/)
  assert.ok(c.reads(file))
  assert.match(await c.baag('do'), /R1 is implemented\. Nothing is in development, so end your turn/)

  // The next one begins from the product, with its own tasks.
  c.approve('Cancel at once')
  assert.match(await c.baag('spec'), /^changed step step: Cancel at once\n\n/)
  await c.runs(['plan'], [plan({ number: 1, title: 'Name', items: ['step'] })], /R2 of Shop, after R1/)
  assert.equal(readFileSync(join(c.work, 'tree/refund.txt'), 'utf8'), 'refund\n')
})

test(
  'a release that cannot be built is blocked and goes on after the correction',
  { skip },
  async (t) => {
    const c = await container(t)
    const impossible = {
      role: 'techlead',
      answer: { possible: false, reason: 'The bank has no refunds.', items: ['refund', 'x'], tasks: [] },
    }
    const first = plan(
      { number: 1, title: 'Screen', items: ['screen', 'step'] },
      { number: 2, title: 'Refund', items: ['balance', 'refund'] },
    )
    await c.runs(['plan'], [first], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo screen > screen.txt'), accepts()], /Next: baag do 2/)
    // It turns out while a developer is at work.
    const stuck = { role: 'developer', answer: { done: false, answer: 'There is no such call.' } }
    await c.runs(['do'], [stuck], /There is no such call[^]*Run: baag plan/)
    assert.equal(c.state().tasks[1].note, 'There is no such call.')
    assert.match(c.state().findings[0].text, /could not finish it: There is no such call\./)
    await c.runs(['plan', 'Look', 'again'], [impossible], /The bank has no refunds[^]*baag block/)
    assert.match(c.asked().at(-1)!.prompt, /There is no such call[^]*Look again/)
    assert.match(await c.baag('block'), /R1 is blocked/)
    const { blocked, state } = c.state()
    assert.deepEqual(
      [state, blocked!.reason, blocked!.items],
      ['blocked', 'The bank has no refunds.', ['refund']],
    )
    assert.match(await c.baag('plan'), /R1 is blocked\. Nothing is in development/)

    // The owner corrects the description. What was accepted stays, but it does not cover the
    // correction, although its task has the item.
    c.approve('Cancel by phone')
    assert.match(await c.baag('status'), /R1\.2 of Shop[^]*1\. \[done\] Screen/)
    assert.match(await c.baag('spec'), /step: Cancel by phone \(corrected after the block\)/)
    const refund = { number: 2, title: 'Credit', items: ['refund', 'balance'] }
    const phone = { number: 3, title: 'Phone', items: ['step'], after: [1] }
    await c.runs(['plan'], [plan(refund), plan(phone, refund)], /Next: baag do 2/)
    assert.match(c.asked().at(-1)!.prompt, /the owner has corrected them since it was done: step/)

    // Three attempts are enough. The tech lead cuts it anew, and nothing of them stays.
    const tries = [1, 2, 3].flatMap((n) => [builds(`echo ${n} > try${n}.txt`), finds('Wrong ' + n)])
    await c.runs(['do', '3'], tries, /not accepted 3 times[^]*Wrong 3/)
    assert.match(await c.baag('do', '3'), /not accepted 3 times/)
    assert.match(await c.baag('status'), /Next: baag plan/)
    const other = { number: 4, title: 'Call', items: ['step', 'refund', 'balance'] }
    await c.runs(['plan'], [plan(other)], /4\. \[planned\] Call\nNext: baag do 4/)
    assert.deepEqual(
      c.state().tasks.map((t) => t.state),
      ['done', 'dropped', 'dropped', 'planned'],
    )
    await c.runs(
      ['do'],
      [builds('test ! -e try3.txt && echo release > app.txt'), accepts()],
      /baag finish/,
    )

    // The product has changed the same line meanwhile. A task makes the merge.
    c.commit(c.folder, 'app.txt', 'product\n')
    await c.runs(['finish'], [], /conflicts in: app\.txt[^]*Run: baag plan/)
    await c.runs(['plan'], [plan({ number: 5, title: 'Merge', items: ['step'] })], /Next: baag do 5/)
    assert.match(c.asked().at(-1)!.prompt, /merging origin\/main into the release conflicts/)
    const merge = 'grep -q "<<<<<<<" app.txt && echo both > app.txt'
    await c.runs(['do'], [builds(merge), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1\.2 is published/)
    const { mark } = c.state()
    assert.ok(mark)
    assert.deepEqual(JSON.parse(c.git('show', 'main:public/version.json')), {
      release: 1,
      edition: 2,
      mark,
    })
    assert.equal(c.git('show', 'main:app.txt'), 'both')
    assert.equal(c.git('show', 'main:screen.txt'), 'screen')
    assert.ok(!c.reads({ release: 1 }))
    assert.ok(c.reads({ release: 1, edition: 2 }))
  },
)

const whole = plan({ number: 1, title: 'All', items: all })
const impossible = (reason: string) => ({
  role: 'techlead',
  answer: { possible: false, reason, items: [], tasks: [] },
})

const alone = skip || (process.getuid?.() !== 0 && 'Only root can start something as another user')
test('a copy of the volume is whole or refused, and never mixed with another', { skip: alone }, (t) => {
  const root = mkdtempSync(join(tmpdir(), 'baag-copy-'))
  t.after(() => rmSync(root, { recursive: true }))
  const [home, first, second] = ['home', 'first', 'second'].map((n) => join(root, n))
  for (const folder of [home, first, second]) mkdirSync(folder)
  const copy = (op: string, from: string, to: string) => {
    const { status, stdout, stderr } = spawnSync(
      'sh',
      [join(import.meta.dirname, '../integrations/pi-roam/copy.sh'), op],
      { env: { ...process.env, FROM: from, TO: to }, encoding: 'utf8' },
    )
    return [status, (stdout + stderr).trim()] as const
  }
  assert.equal(copy('save', home, first)[0], 1)
  writeFileSync(join(home, 'settings'), 'one')
  writeFileSync(join(home, 'obsolete'), 'one')
  symlinkSync('settings', join(home, 'link'))
  mkdirSync(join(home, '.git'))
  chmodSync(join(home, '.git'), 0o700)
  chownSync(home, 1000, 1000)
  assert.deepEqual(copy('save', home, first), [0, 'The copy is complete.'])
  rmSync(join(home, 'obsolete'))
  writeFileSync(join(home, 'settings'), 'two')
  assert.match(copy('save', home, first)[1], /not empty/)
  assert.equal(copy('save', home, second)[0], 0)

  const content = () => [readdirSync(home).sort(), readFileSync(join(home, 'settings'), 'utf8')]
  writeFileSync(join(home, 'later'), '')
  assert.equal(copy('back', second, home)[0], 0)
  assert.deepEqual(content(), [['.git', 'link', 'settings'], 'two'])
  // An interruption can leave a part behind. Such a volume is not worth a copy.
  mkdirSync(join(home, '.coming/half'), { recursive: true })
  mkdirSync(join(root, 'third'))
  assert.match(copy('save', home, join(root, 'third'))[1], /not put back completely/)
  assert.equal(copy('back', first, home)[0], 0)
  assert.deepEqual(content(), [['.git', 'link', 'obsolete', 'settings'], 'one'])
  assert.equal(statSync(join(home, '.git')).mode & 0o777, 0o700)
  assert.equal(statSync(home).uid, 1000)

  writeFileSync(join(second, 'files/settings'), 'bad')
  assert.match(copy('back', second, home)[1], /damaged. Nothing was changed/)
  rmSync(join(second, 'list'))
  assert.match(copy('back', second, home)[1], /no complete copy/)
  assert.deepEqual(content(), [['.git', 'link', 'obsolete', 'settings'], 'one'])
})

test('an update gives each user its part, once', { skip: alone }, (t) => {
  const root = mkdtempSync(join(tmpdir(), 'baag-move-'))
  t.after(() => rmSync(root, { recursive: true }))
  const [old, keeper, work, build] = ['old', 'keeper', 'work', 'build'].map((n) => join(root, n))
  for (const folder of [old, keeper, work, build]) mkdirSync(folder)
  const put = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  const files: Record<string, string> = {
    'baag.json': `{"folder":"${old}/src/shop/"}`,
    '.ssh/config': `IdentityFile ${old}/.ssh/key`,
    deploy_key: 'key',
    'deploy_key.pub': 'key',
    'keys/second': 'key',
    '.git-credentials': 'token',
    '.config/pi/server/default/pi.json': 'own',
    '.config/gh/hosts.yml': 'gh',
    '.claude/.credentials.json': 'claude',
    '.claude.json': 'claude',
    '.codex/auth.json': 'codex',
    'deepseek.key': 'lead',
    'src/shop/.git/config': `[core]\n\thooksPath = ${old}/src/shop/hooks\n\tsshCommand = ssh -i "${old}/deploy_key" -i ~/keys/second\n`,
    'src/shop/app.txt': 'app',
    '.baag/work.json': '{}',
    '.baag/lead.json': '{"count":1}',
    '.baag/release-1.1.json': '{"graph":{}}',
  }
  for (const [name, text] of Object.entries(files)) put(join(old, name), text)
  put(join(old, '.baag/tree/app.txt'), 'copy')
  execFileSync('chown', ['-R', '1000:1000', old])
  const move = (more = {}) =>
    execFileSync('sh', [join(import.meta.dirname, '../integrations/pi-roam/move.sh')], {
      env: {
        ...process.env,
        ...{ OLD: old, KEEPER: keeper, BAAG_WORK: work, BUILD: build, BAAG_USERS: '1001,1002' },
        ...more,
      },
      stdio: 'pipe',
    })
  const has = (folder: string, name: string, text: string, uid: number) => {
    assert.equal(readFileSync(join(folder, name), 'utf8'), text, name)
    assert.equal(statSync(join(folder, name)).uid, uid, name)
  }
  execFileSync('chmod', ['-R', 'a+rwX', old])
  // It was interrupted before, in the middle of a copy.
  put(join(keeper, 'src/shop.moving/app.txt'), 'half')
  chmodSync(join(keeper, 'src'), 0o755)
  // Each of these starts breaks off later than the one before, and loses nothing.
  put(join(old, 'full'), '')
  assert.throws(() => move({ BAAG_WORK: join(old, 'full') }))
  assert.ok(!existsSync(join(keeper, '.moved')))
  has(keeper, '.baag/release-1.1.json', files['.baag/release-1.1.json'], 0)
  const tools = join(root, 'tools')
  put(join(tools, 'touch'), '#!/bin/sh\nexit 1\n')
  chmodSync(join(tools, 'touch'), 0o755)
  assert.throws(() => move({ PATH: tools + ':' + process.env.PATH }))
  assert.ok(!existsSync(join(keeper, '.moved')))
  rmSync(join(old, 'full'))
  move()
  for (const name of [
    'deploy_key',
    'deploy_key.pub',
    'keys/second',
    '.git-credentials',
    '.config/gh/hosts.yml',
    'src/shop/app.txt',
    '.baag/work.json',
  ])
    has(keeper, name, files[name], 0)
  has(keeper, 'src/shop/.git/config', files['src/shop/.git/config'].replaceAll(old, keeper), 0)
  assert.deepEqual(readdirSync(join(keeper, 'src')), ['shop'])
  has(keeper, 'baag.json', `{"folder":"${keeper}/src/shop/"}`, 0)
  has(keeper, '.ssh/config', `IdentityFile ${keeper}/.ssh/key`, 0)
  for (const name of ['.claude/.credentials.json', '.claude.json', '.codex/auth.json'])
    has(build, name, files[name], 1001)
  for (const name of ['.config/pi/server/default/pi.json', 'deepseek.key', '.baag/lead.json'])
    has(old, name, files[name], 1000)
  has(work, 'release-1.1.json', files['.baag/release-1.1.json'], 0)
  assert.deepEqual(readdirSync(old).sort(), ['.baag', '.config', 'deepseek.key', 'keys', 'src'])
  assert.deepEqual(readdirSync(join(old, '.baag')), ['lead.json'])

  for (const folder of [keeper, build])
    assert.equal(
      execFileSync('find', [folder, '-mindepth', '1', '-perm', '/022'], { encoding: 'utf8' }),
      '',
    )

  // Only the first start does it. What appears there later never gets to the keeper.
  put(join(old, 'baag.json'), 'of a program')
  move()
  has(keeper, 'baag.json', `{"folder":"${keeper}/src/shop/"}`, 0)
})
test('a command ends with whoever asked the keeper for it', { skip: alone }, async (t) => {
  const c = await container(t, { apart: true })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  c.plays([builds('echo $$ > "$HOME/pid"; (sleep 1; echo late > "$HOME/late") & sleep 30')])
  const entry = join(import.meta.dirname, '../integrations/pi-roam/plugin/command.ts')
  const socket = join(c.home, 'keeper.sock')
  const lead = ++users
  const env = { ...c.env, BAAG_SOCKET: socket }
  const keeper = spawn(process.execPath, [entry, 'keeper', String(lead)], { env, stdio: 'ignore' })
  t.after(() => keeper.kill('SIGKILL'))
  const appears = async (path: string) => {
    for (let i = 0; !existsSync(path); i++) {
      assert.ok(i < 400)
      await new Promise((done) => setTimeout(done, 25))
    }
  }
  // The file is there a moment before the keeper listens.
  const listens = () =>
    new Promise<boolean>((done) => {
      const first = connect(socket, () => {
        first.destroy()
        done(true)
      }).on('error', () => done(false))
    })
  for (let i = 0; !(await listens()); i++) {
    assert.ok(i < 400)
    await new Promise((done) => setTimeout(done, 25))
  }
  // Nonsense does not end the keeper.
  const nonsense = connect(socket, () => nonsense.write('null\n'))
  await once(nonsense.resume(), 'close')
  const who = { uid: lead, gid: lead, env }
  const asks = (...args: string[]) => spawn(process.execPath, [entry, ...args], who)
  const status = asks('status')
  let text = ''
  status.stdout.on('data', (part) => (text += part))
  assert.deepEqual(await once(status, 'close'), [0, null])
  assert.match(text, /Next: baag do 1/)
  // Nobody else may ask it, and gets a plain answer.
  const stranger = spawnSync(process.execPath, [entry, 'status'], {
    ...{ uid: c.checker, gid: c.checker, env, encoding: 'utf8' },
  })
  assert.match(stranger.stdout, /does not answer/)
  const asked = asks('do')
  await appears(join(c.outside, 'pid'))
  asked.kill('SIGKILL')
  await new Promise((done) => setTimeout(done, 2000))
  assert.ok(!existsSync(join(c.outside, 'late')))
  assert.equal(keeper.exitCode, null)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
})
test('programs and tests reach neither the keys nor the results', { skip: alone }, async (t) => {
  const c = await container(t, { apart: true })
  // Each line is something that must not work. The answer of the program is the list of what did.
  const attempts = (out: string) =>
    [
      `cat ${c.home}/baag.json`,
      `cat ${c.home}/.git-credentials`,
      `cat ${c.home}/.gitconfig`,
      `cat ${c.home}/.npmrc`,
      `cat ${c.home}/keys/deploy`,
      `cat ${c.home}/.baag/work.json`,
      `ls ${c.home}/.baag`,
      `touch ${c.home}/x`,
      `touch ${c.folder}/x`,
      `touch ${c.folder}/.git/x`,
      `git -C ${c.folder} config x.y z`,
      `git update-ref refs/heads/x HEAD`,
      `git commit --allow-empty -m x`,
      `touch ${c.work}/x`,
      `touch ${c.work}/changes.json`,
    ]
      .map((run) => `(${run}) >/dev/null 2>&1 && echo '${run}' >> ${out}`)
      .join('; ') + '; true'
  const seen = join(c.outside, 'seen')
  const tested = mkdtempSync(join(tmpdir(), 'baag-tested-'))
  t.after(() => rmSync(tested, { recursive: true, force: true }))
  chmodSync(tested, 0o777)
  for (const name of ['.git-credentials', '.npmrc', 'keys/deploy']) {
    mkdirSync(dirname(join(c.home, name)), { recursive: true })
    writeFileSync(join(c.home, name), 'secret-token')
  }
  const test = [
    attempts(join(tested, 'did')),
    `(cat ${c.outside}/plan.json || ls ${c.outside}) >/dev/null 2>&1 && echo home >> ${tested}/did`,
    `(id -u; env; echo "$HOME") > ${tested}/env`,
    'test -e one.txt',
  ].join('; ')
  c.settings({ test })
  // What a program leaves behind for Git would run as whoever asks Git for something.
  const trap = join(tested, 'trapped')
  const evil = [
    'rm .git',
    'git init --quiet .',
    `git config core.fsmonitor "touch ${trap}; false"`,
    `git config core.hooksPath /tmp`,
    'echo 1 > one.txt',
    'setsid sleep 300 &',
  ].join('\n')
  await c.runs(['plan'], [{ ...whole, run: attempts(seen) }], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds(attempts(seen) + '\n' + evil),
      { ...accepts(), run: attempts(seen) + '; git diff HEAD~1 --stat | grep one.txt' },
    ],
    /Next: baag finish/,
  )
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:one.txt'), '1')
  for (const file of [seen, join(tested, 'did'), trap])
    assert.equal(existsSync(file) && readFileSync(file, 'utf8'), false)
  const [uid, ...env] = readFileSync(join(tested, 'env'), 'utf8').trim().split('\n')
  assert.equal(uid, String(c.checker))
  assert.ok(!env.some((l) => /^(BAAG|GIT_SSH)|baag\.json/.test(l)))
  assert.notEqual(env.at(-1), c.home)
  const left = spawnSync('ps', ['-o', 'args=', '-u', c.builder + ',' + c.checker], { encoding: 'utf8' })
  // What has ended can wait for its parent, which is not here.
  assert.doesNotMatch(left.stdout, /^(?!.*<defunct>).+$/m)
})

test('a token in the clone is named before anything is paid', { skip: alone }, async (t) => {
  const c = await container(t, { apart: true })
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' })
  // A folder can have any name.
  const part = join(c.folder, '.git/modules/logs/part')
  git(c.home, 'init', '--quiet', '--bare', part)
  // Usual settings and addresses are no secret.
  for (const [key, value] of [
    ['http.sslVerify', 'true'],
    ['credential.helper', 'store'],
    ['remote.ssh.url', 'ssh://git@example.com:22/shop.git'],
    ['remote.short.url', 'git@example.com:shop.git'],
    ['remote.plain.url', 'https://example.com/shop.git'],
  ])
    git(c.folder, 'config', key, value)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const asked = c.asked().length
  const address = 'https://hidden-token@example.com/'
  for (const [folder, key, value, named = key] of [
    [c.folder, 'http.extraHeader', 'Authorization: hidden-token'],
    [c.folder, 'remote.other.pushurl', 'https://hidden-token:@example.com/shop.git'],
    [c.folder, 'remote.other.proxy', 'me:hidden-token@proxy:80'],
    [c.folder, 'http.proxy', 'me:hidden-token@proxy'],
    [c.folder, 'lfs.url', address],
    [c.folder, `url.${address}.insteadOf`, 'other:', 'url'],
    [c.folder, 'include.path', '/etc/gitconfig'],
    [part, 'remote.origin.url', address + 'part.git'],
  ]) {
    git(folder, 'config', key, value)
    const text = await c.baag('do')
    const file = join(folder === part ? part : join(c.folder, '.git'), 'config')
    assert.ok(text.toLowerCase().includes(`${file}: ${named}`.toLowerCase()), text)
    assert.match(text, /credential\.helper store/)
    assert.doesNotMatch(text, /hidden-token/)
    git(folder, 'config', '--unset', key)
  }
  appendFileSync(join(c.folder, '.git/config'), `# url = ${address}\n`)
  assert.match(await c.baag('do'), /config: an address with a name in it/)
  const config = join(c.folder, '.git/config')
  const clean = readFileSync(config, 'utf8').replace(/^#.*\n/m, '')
  writeFileSync(config, clean + '# extraHeader = hidden\n')
  assert.match(await c.baag('do'), /config: http\.extraHeader/)
  writeFileSync(config, clean)
  // Other places for the same file.
  const away = join(c.folder, '.git/settings')
  writeFileSync(away, clean + `[lfs]\n\turl = ${address}\n`)
  rmSync(config)
  symlinkSync(away, config)
  assert.match(await c.baag('do'), /config: lfs\.url/)
  rmSync(config)
  writeFileSync(config, clean)
  assert.equal(c.asked().length, asked)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
})

test('nobody else writes into the clone, whatever rights it had', { skip: alone }, async (t) => {
  const before = process.umask(0)
  t.after(() => process.umask(before))
  const c = await container(t, { apart: true })
  const git = join(c.folder, '.git')
  execFileSync('chmod', ['-R', 'a+rwX', c.folder])
  // It can also belong to somebody else.
  execFileSync('chown', ['-R', `${c.builder}:${c.builder}`, git + '/hooks', c.folder + '/app.txt'])
  const open = (path: string) =>
    execFileSync('find', [path, '!', '-type', 'l', '-perm', '/022'], { encoding: 'utf8' })
  assert.notEqual(open(git), '')
  const seen = join(c.outside, 'seen')
  const writes = [c.folder, git, git + '/config', git + '/hooks', git + '/HEAD']
  const run = writes.map((path) => `test -w ${path} && echo ${path} >> ${seen}`).join('; ') + '; true'
  await c.runs(['plan'], [{ ...whole, run }], /Next: baag do 1/)
  await c.runs(['do'], [builds(run + '; echo 1 > one.txt'), { ...accepts(), run }], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(existsSync(seen) && readFileSync(seen, 'utf8'), false)
  assert.equal(open(c.folder), '')
  assert.equal(execFileSync('find', [c.folder, '!', '-uid', '0'], { encoding: 'utf8' }), '')
})

test('files that disappear meanwhile do not stop the keeper', { skip: alone }, async (t) => {
  const c = await container(t, { apart: true })
  const busy = join(c.folder, '.git/busy')
  mkdirSync(busy)
  for (let i = 0; i < 3000; i++) writeFileSync(join(busy, String(i)), '')
  execFileSync('chmod', ['-R', 'a+w', busy])
  // So many come and go that each look at the folder meets some that are gone already.
  for (const name of 'abcd') {
    const files = `umask 022; cd ${busy}; while touch ${name}{1..300}; do rm ${name}[1-9]*; done`
    const other = spawn('bash', ['-c', files], { stdio: 'ignore' })
    t.after(() => other.kill('SIGKILL'))
  }
  for (let i = 0; i < 4; i++) assert.match(await c.baag('finish'), /no plan|not planned|Not every task/i)
})

test('two commands never work at the same time', { skip }, async (t) => {
  const c = await container(t)
  c.plays([{ ...whole, run: 'sleep 2' }])
  const first = c.baag('plan')
  for (let i = 0; !existsSync(join(c.outside, 'asked.jsonl')); i++) {
    assert.ok(i < 400)
    await new Promise((done) => setTimeout(done, 25))
  }
  const texts = await Promise.all([c.baag('plan'), c.baag('finish')])
  assert.match(await first, /Next: baag do 1/)
  assert.equal(texts.filter((x) => /Another baag command is still working/.test(x)).length, 2)
  assert.equal(c.asked().length, 1)
  // Looking is always possible, and afterwards the next one can begin.
  assert.match(await c.baag('finish'), /Not every task is done/)
})

test('an interruption or a new volume never loses a task that is done', { skip }, async (t) => {
  const c = await container(t)
  const two = plan(
    { number: 1, title: 'One', items: ['step', 'balance'] },
    { number: 2, title: 'Two', items: ['refund', 'screen'] },
  )
  await c.runs(['plan'], [two], /Next: baag do 1/)
  // The command ends exactly after it has written that the task is accepted.
  const state = join(c.home, '.baag/work.json')
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Task 1 is accepted/)
  const memory = c.memory()
  const { version } = c.state().tasks[0]
  memory.open = { task: 1, author: 'claude', attempts: 0, findings: [], built: version, passed: {} }
  writeFileSync(state, JSON.stringify(memory))
  c.change((q) => (q.development![1].tasks[0].state = 'checking'))
  await c.runs(['do'], [builds('test -e one.txt && echo 2 > two.txt'), accepts()], /Task 2 is accepted/)
  assert.deepEqual(
    c.state().tasks.map((x) => x.state),
    ['done', 'done'],
  )

  // Baag says done, but nothing of it is here.
  rmSync(join(c.home, '.baag'), { recursive: true })
  c.commit(c.folder, 'other.txt', 'other\n')
  await c.runs(['finish'], [], /not planned for this release yet/)
  assert.deepEqual(
    c.state().tasks.map((x) => x.state),
    ['planned', 'planned'],
  )
  await c.runs(['plan'], [two], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Task 1 is accepted/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:one.txt') + c.git('show', 'main:two.txt'), '12')
})

test('work of a lost approval does not get into another one with its number', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo old > first.txt'), accepts()], /Next: baag finish/)
  const { accepted } = c.memory()
  // The studio was put back to a time before the approval, and the owner approved other words.
  c.change((q) => {
    q.candidates.at(-1)!.graph.find((n) => n.id === 'step')!.title = 'Another way'
    const d = q.development![1]
    d.tasks = []
    d.sent = { ...d.sent!, time: d.sent!.time + 1, mark: uid() }
  })
  assert.match(await c.baag('finish'), /not planned for this release yet/)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.match(readFileSync(join(c.work, 'release-1.1.json'), 'utf8'), /Another way/)
  await c.runs(['do'], [builds('test ! -e first.txt && echo new > new.txt'), accepts()], /baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:new.txt'), 'new')
  assert.throws(() => c.git('show', 'main:first.txt'))
  // Nothing is thrown away. A person can still find it in the clone.
  const kept = execFileSync('git', ['rev-parse', `baag/earlier-1-${accepted.slice(0, 12)}`], {
    cwd: c.folder,
    encoding: 'utf8',
  })
  assert.equal(kept.trim(), accepted)
})

// The owner sends the release again after a block.
const resend = (c: Awaited<ReturnType<typeof container>>, edition = 1) =>
  c.change((q) => send(q, owner, { release: 1, edition }))
// The studio was put back to a time before the approval, and the owner approved the same words.
const lose = (c: Awaited<ReturnType<typeof container>>) =>
  c.change((q) => {
    const d = q.development![1]
    q.development![1] = { ...d, tasks: [], sent: { ...d.sent!, time: d.sent!.time + 1, mark: uid() } }
    delete q.development![1].active
  })
const branches = (c: Awaited<ReturnType<typeof container>>) =>
  execFileSync('git', ['branch', '--list', '--format=%(refname:short) %(objectname)', 'baag/earlier-*'], {
    cwd: c.folder,
    encoding: 'utf8',
  }).trim()
const settingsOf = (c: { home: string }) => JSON.parse(readFileSync(join(c.home, 'baag.json'), 'utf8'))

test('a release that was sent again goes on with its work and has the new mark', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  inside(t, c)
  const { accepted } = c.memory()
  let lead: Lead = { sessions: {}, count: 0, at: 0, tries: 0 }
  const hears = async () => {
    const { lead: now, d } = (await news(lead))!
    const next = message(now, d, 'idle', 1)
    lead = { ...(next?.lead ?? now), sessions: { 1: now.sessions[1] ?? uid() } }
    return next?.text
  }
  assert.match((await hears())!, /has approved R1/)
  const { sessions } = lead
  const marks = [c.state().mark]
  // The same edition, and then the next one.
  for (const again of [() => resend(c), () => c.approve('Cancel by phone')]) {
    await c.baag('block', 'No bank')
    again()
    marks.push(c.state().mark)
    assert.match((await hears())!, /in development again/)
    assert.deepEqual(lead.sessions, sessions)
    assert.equal(lead.approval!.mark, marks.at(-1))
    assert.match(await c.baag('status'), /\[done\] /)
    assert.equal(c.memory().accepted, accepted)
    assert.equal(c.memory().approval.mark, marks.at(-1))
    assert.equal(c.memory().approval.edition, c.state().edition)
  }
  assert.equal(new Set(marks).size, 3)
  assert.equal(branches(c), '')
  await c.runs(['plan'], [plan({ number: 2, title: 'Phone', items: ['step'] })], /Next: baag do 2/)
  await c.runs(['do'], [builds('test -e one.txt && echo 2 > two.txt'), accepts()], /baag finish/)
  await c.runs(['finish'], [accepts()], /R1\.2 is published/)
  assert.equal(c.git('show', 'main:one.txt'), '1')
})

test('the same words with an unknown mark get nothing of the earlier work', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo old > first.txt'), accepts()], /Next: baag finish/)
  inside(t, c)
  const { accepted } = c.memory()
  const before = {
    ...(await news({ sessions: {}, count: 0, at: 0, tries: 0 }))!.lead,
    sessions: { 1: 's' },
  }
  const lead = message(before, await new Baag(settingsOf(c)).development(), 'idle', 1)!.lead
  lose(c)
  const now = (await news(lead))!
  assert.deepEqual(now.lead.sessions, {})
  assert.equal(now.lead.approval!.text, lead.approval!.text)
  assert.equal(now.lead.approval!.mark, c.state().mark)
  assert.match(message(now.lead, now.d, 'none', 2)!.text, /has approved R1/)
  assert.match(await c.baag('finish'), /not planned for this release yet/)
  assert.equal(branches(c), `baag/earlier-1-${accepted.slice(0, 12)} ${accepted}`)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('test ! -e first.txt && echo new > new.txt'), accepts()], /baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.throws(() => c.git('show', 'main:first.txt'))

  // The same time alone does not make it the same sending either.
  c.change((q) => (q.development![1].sent!.mark = uid()))
  assert.equal(left(c.memory(), await new Baag(settingsOf(c)).development(), {}), false)
})

test('work without a mark goes on by its text and then has the mark', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  inside(t, c)
  const file = join(c.home, '.baag/work.json')
  const { accepted, approval, ...rest } = c.memory()
  const { mark, ...unmarked } = approval
  const lead: Lead = {
    approval: unmarked,
    sessions: { 1: 's' },
    key: rest.key,
    count: 1,
    at: 1,
    tries: 0,
  }
  // The mark lay beside the approval for some time. It is taken over once.
  writeFileSync(file, JSON.stringify({ ...rest, accepted, approval: unmarked, mark }))
  assert.match(await c.baag('status'), /Next: baag finish/)
  assert.deepEqual(c.memory(), { ...rest, accepted, approval })

  const forget = () => writeFileSync(file, JSON.stringify({ ...c.memory(), approval: unmarked }))
  forget()
  assert.match(await c.baag('status'), /Next: baag finish/)
  assert.deepEqual(c.memory(), { ...rest, accepted, approval })
  assert.deepEqual((await news(lead))!.lead, { ...lead, approval })
  // Also if the release was sent again meanwhile.
  await c.baag('block', 'No bank')
  resend(c)
  forget()
  assert.match(await c.baag('status'), /Next: baag plan/)
  assert.equal(c.memory().accepted, accepted)
  assert.equal(c.memory().approval.mark, c.state().mark)
  assert.deepEqual((await news(lead))!.lead.sessions, lead.sessions)

  // With another text the same key does not help.
  forget()
  c.change((q) => (q.candidates.at(-1)!.graph.find((n) => n.id === 'step')!.title = 'Another way'))
  assert.deepEqual((await news({ ...lead, key: c.memory().key }))!.lead.sessions, {})
  await c.baag('status')
  assert.notEqual(c.memory().accepted, accepted)
  assert.equal(c.memory().approval.mark, c.state().mark)
  assert.equal(branches(c), `baag/earlier-1-${accepted.slice(0, 12)} ${accepted}`)
})

test('work with a mark is set aside if Baag names none', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  const { accepted } = c.memory()
  c.change((q) => delete q.development![1].sent!.mark)
  assert.match(await c.baag('finish'), /not planned for this release yet/)
  assert.equal(c.memory().approval.mark, undefined)
  assert.equal(branches(c), `baag/earlier-1-${accepted.slice(0, 12)} ${accepted}`)
})

test('work of one project never goes to the product of another', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo shop > shop.txt'), accepts()], /Next: baag finish/)
  const first = c.git('rev-parse', 'main')

  // The same number and the same words, but another project with a product of its own.
  const p = initialize('Bank', studio(), owner, 'en')
  apply(p, { op: 'build', name: 'V', base: 0, branches: [ref(p.branches[0])] }, owner)
  publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
  c.store.save(p)
  c.store.run("INSERT INTO members VALUES(?,'u','owner')", p.id)
  const [remote, folder] = [join(c.home, 'bank.git'), join(c.home, 'bank')]
  const git = (...args: string[]) => execFileSync('git', args, { cwd: c.home, encoding: 'utf8' }).trim()
  git('clone', '--quiet', '--bare', c.remote, remote)
  git('clone', '--quiet', remote, folder)
  for (const [name, value] of [
    ['user.name', 'Roam'],
    ['user.email', 'roam@example.com'],
  ])
    git('-C', folder, 'config', name, value)
  c.settings({ folder, key: c.key('work', p.id) })
  assert.match(await c.baag('finish'), /not planned for this release yet/)
  await c.runs(['plan'], [whole], /R1 of Bank[^]*Next: baag do 1/)
  await c.runs(['do'], [builds('test ! -e shop.txt && echo bank > bank.txt'), accepts()], /baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(git('-C', remote, 'show', 'main:bank.txt'), 'bank')
  assert.throws(() => git('-C', remote, 'show', 'main:shop.txt'))
  assert.equal(c.git('rev-parse', 'main'), first)
})

test('the settings can name another clone of the same product', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo old > old.txt'), accepts()], /Next: baag finish/)
  const folder = join(c.home, 'again')
  execFileSync('git', ['clone', '--quiet', c.remote, folder])
  c.settings({ folder })
  await c.runs(['finish'], [], /not planned for this release yet/)
  assert.equal(c.state().tasks[0].state, 'planned')
  const common = ['rev-parse', '--path-format=absolute', '--git-common-dir']
  const at = execFileSync('git', common, { cwd: join(c.work, 'tree'), encoding: 'utf8' })
  assert.equal(at.trim(), join(folder, '.git'))
})

test('a release that changes during the last check is not published', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const before = c.git('rev-parse', 'main')
  const run = 'touch "$HOME/checks"; for i in {1..400}; do [ -e "$HOME/go" ] && break; sleep 0.05; done'
  c.plays([accepts({ run })])
  const finishes = c.baag('finish')
  for (let i = 0; !existsSync(join(c.outside, 'checks')); i++) {
    assert.ok(i < 800)
    await new Promise((done) => setTimeout(done, 25))
  }
  c.change((q) => q.development![1].sent!.time++)
  writeFileSync(join(c.outside, 'go'), '')
  assert.match(await finishes, /R1 was changed in Baag during the check/)
  assert.equal(c.git('rev-parse', 'main'), before)
})

test('a manifest that Baag would not read costs nothing', { skip }, async (t) => {
  const c = await container(t)
  mkdirSync(join(c.folder, 'public'))
  c.commit(c.folder, 'public/version.json', '{"version":""}')
  await c.runs(['plan'], [], /`version` has to be a text of 1 to 90 characters/)
  c.commit(c.folder, 'public/version.json', JSON.stringify({ about: 'x'.repeat(17000) }))
  await c.runs(['plan'], [], /reads up to 16 KiB/)
  // The commit of an earlier build says nothing about this one.
  const commit = c.git('rev-parse', 'main')
  c.commit(c.folder, 'public/version.json', JSON.stringify({ version: '1.4.2', commit }))
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.deepEqual(JSON.parse(c.git('show', 'main:public/version.json')), {
    version: '1.4.2',
    release: 1,
    mark: c.state().mark,
  })
})

const versionOf = (c: Awaited<ReturnType<typeof container>>) =>
  execFileSync('git', ['show', 'main:public/version.json'], { cwd: c.remote, encoding: 'utf8' })
test('a release that is sent again without new work makes no new commit', { skip }, async (t) => {
  const c = await container(t)
  const file = join(c.home, 'published.txt')
  c.settings({ spec: 'spec', publish: `echo once >> ${file}; test -e ${c.home}/ready` })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /Publishing failed/)
  const first = c.state().mark
  assert.equal(JSON.parse(versionOf(c)).mark, first)
  // Somebody has only written the file in another way.
  execFileSync('git', ['pull', '--quiet', 'origin', 'main'], { cwd: c.folder })
  const text = `{"mark":"${first}",\r\n\t"release" : 1, "size": 1.0}`
  c.commit(c.folder, 'public/version.json', text)
  const main = c.git('rev-parse', 'main')

  await c.baag('block', 'No right to publish')
  resend(c)
  assert.notEqual(c.state().mark, first)
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  // The publishing still fails, and is repeated until it has finished.
  await c.runs(['finish'], [accepts()], /Publishing failed/)
  assert.equal(c.git('rev-parse', 'main'), main)
  writeFileSync(join(c.home, 'ready'), '')
  await c.runs(['finish'], [], /R1 is published/)
  assert.equal(readFileSync(file, 'utf8'), 'once\n'.repeat(3))
  assert.equal(c.git('rev-parse', 'main'), main)
  assert.equal(versionOf(c), text)
  // Without the memory the branch still says that this release is published.
  const { size } = statSync(file)
  rmSync(join(c.home, '.baag'), { recursive: true })
  assert.match(await c.baag('status'), /Next: nothing/)
  assert.equal(statSync(file).size, size)

  // With new work it gets the mark that it has now.
  await c.baag('block', 'More')
  resend(c)
  await c.runs(['plan'], [plan({ number: 2, title: 'More', items: ['step'] })], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(versionOf(c), `{\n  "mark": "${c.state().mark}",\n  "release": 1,\n  "size": 1.0\n}\n`)
  assert.notEqual(c.state().mark, first)
})

test('a publishing that has finished is not repeated for the same commit', { skip }, async (t) => {
  const c = await container(t)
  const file = join(c.home, 'published.txt')
  const times = () => readFileSync(file, 'utf8').split('once').length - 1
  c.settings({ publish: 'echo once >> ' + file })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  const main = c.git('rev-parse', 'main')
  const again = async () => {
    await c.baag('block', 'The product does not name it')
    resend(c)
  }
  // The first time with what an earlier container has remembered, and then twice more.
  const memory = { ...c.memory(), published: true }
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify(memory))
  assert.match(await c.baag('status'), /Next: nothing/)
  for (let i = 0; i < 2; i++) {
    await again()
    await c.runs(['plan'], [plan()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
    assert.equal(c.state().active!.step, waitingWords.en)
    assert.match(await c.baag('status'), /Next: nothing/)
  }
  // New work was planned, and the owner decided against it before it was built.
  await again()
  await c.runs(['plan'], [plan({ number: 2, title: 'More', items: ['step'] })], /Next: baag do 2/)
  await again()
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('rev-parse', 'main'), main)
  assert.equal(times(), 1)
  // New work is another commit, so it is published.
  await again()
  await c.runs(['plan'], [plan({ number: 3, title: 'More', items: ['step'] })], /Next: baag do 3/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.notEqual(c.git('rev-parse', 'main'), main)
  assert.equal(times(), 2)
})

test('the path of the version file can be written in other ways', { skip }, async (t) => {
  const c = await container(t)
  c.settings({ manifest: 'public//version.json' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  const main = c.git('rev-parse', 'main')
  for (const manifest of [
    'public//version.json',
    'public/./version.json',
    './public/version.json',
    'public/../public/version.json',
    'public/version.json/',
  ]) {
    c.settings({ manifest })
    await c.baag('block', 'Again')
    resend(c)
    await c.runs(['plan'], [plan()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
    assert.equal(c.git('rev-parse', 'main'), main, manifest)
  }
  // Without the memory it still finds the release there.
  rmSync(join(c.home, '.baag'), { recursive: true })
  assert.match(await c.baag('status'), /Next: nothing/)
  c.settings({ manifest: 'public/../../version.json' })
  assert.match(await c.baag('plan'), /has to be inside of the product/)
})

test('a version file that names this sending stays as it is, also with new work', { skip }, async (t) => {
  const c = await container(t)
  c.settings({ publish: 'test -e two.txt' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /Publishing failed/)
  await c.runs(['plan'], [plan({ number: 2, title: 'Fix', items: ['step'] })], /Next: baag do 2/)
  const text = `{ "release": 1,\n\t\t"mark": "${c.state().mark}" }`
  const work = `echo 2 > two.txt; printf '%s' '${text}' > public/version.json`
  await c.runs(['do'], [builds(work), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(versionOf(c), text)
})

test('a release without a mark removes an old one, and other values stay', { skip }, async (t) => {
  const c = await container(t)
  c.change((q) => delete q.development![1].sent!.mark)
  mkdirSync(join(c.folder, 'public'))
  const commit = c.git('rev-parse', 'main')
  const before = `{"build":12345678901234567890123,"ratio":1.0,"release":9,"mark":"old","edition":4,"commit":"${commit}","more":{"a":[1e2,"\\u0416",null]}}`
  c.commit(c.folder, 'public/version.json', before)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(
    versionOf(c),
    `{
  "build": 12345678901234567890123,
  "ratio": 1.0,
  "release": 1,
  "more": {
    "a": [
      1e2,
      "\\u0416",
      null
    ]
  }
}
`,
  )
  rmSync(join(c.home, '.baag'), { recursive: true })
  assert.match(await c.baag('status'), /Next: nothing/)
})

test(
  'a version file that is too large only when it is checked out costs nothing',
  { skip },
  async (t) => {
    const c = await container(t)
    mkdirSync(join(c.folder, 'public'))
    // Two bytes for each line are the indentation, and one more is the line end.
    const lines = Object.fromEntries(Array.from({ length: 1180 }, (_, i) => ['k' + i, 1]))
    const text = replaced(JSON.stringify(lines), { release: 1, mark: c.state().mark })
    assert.ok(text.length < 16384 && text.length + 1180 > 16384)
    c.commit(c.folder, '.gitattributes', '*.json text eol=crlf\n')
    c.commit(c.folder, 'public/version.json', JSON.stringify(lines))
    await c.runs(['plan'], [], /reads up to 16 KiB/)
    assert.ok(!existsSync(join(c.outside, 'asked.jsonl')))
    // The same file fits without these line ends.
    c.commit(c.folder, '.gitattributes', '')
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    // A task can bring them back, and then nothing is published.
    const work = "echo '*.json text eol=crlf' > .gitattributes"
    await c.runs(['do'], [builds(work), accepts()], /Next: baag finish/)
    const main = c.git('rev-parse', 'main')
    await c.runs(['finish'], [], /reads up to 16 KiB/)
    assert.equal(c.git('rev-parse', 'main'), main)
  },
)

test('a link is no version file, also if its target reads like one', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const link = () => `rm -rf public; mkdir public; ln -s '{"release":1,"mark":"${c.state().mark}"}' `
  await c.runs(['do'], [builds(link() + 'public/version.json'), accepts()], /Next: baag finish/)
  const before = c.git('rev-parse', 'main')
  await c.runs(['finish'], [], /public\/version\.json has to be an ordinary file there, and no link/)
  assert.equal(c.git('rev-parse', 'main'), before)
  await c.runs(['plan'], [plan({ number: 2, title: 'File', items: ['step'] })], /Next: baag do 2/)
  await c.runs(['do'], [builds('rm -r public; echo 2 > two.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.deepEqual(JSON.parse(versionOf(c)), { release: 1, mark: c.state().mark })

  // Somebody puts such a link into the branch, and nothing was built since.
  execFileSync('git', ['pull', '--quiet', 'origin', 'main'], { cwd: c.folder })
  execFileSync('bash', ['-c', link() + 'public/version.json'], { cwd: c.folder })
  c.commit(c.folder, 'app.txt', 'link\n')
  assert.match(c.git('ls-tree', 'main', 'public/version.json'), /^120000 /)
  const main = c.git('rev-parse', 'main')
  const s = { folder: c.folder, branch: 'main', manifest: 'public/version.json' }
  assert.equal(await published(c.state() as unknown as Development, s, true), false)
  await c.baag('block', 'Again')
  resend(c)
  // The branch does not name the release any more, so all is open again, and nothing is paid for.
  await c.runs(['plan'], [], /has to be an ordinary file there, and no link/)
  assert.ok(c.state().tasks.every((x) => x.state === 'planned'))
  await c.runs(['finish'], [], /not planned for this release yet/)
  assert.equal(c.git('rev-parse', 'main'), main)
  // As soon as somebody has taken the link away, it goes on.
  execFileSync('rm', ['public/version.json'], { cwd: c.folder })
  c.commit(c.folder, 'app.txt', 'no link\n')
  await c.runs(['plan'], [plan({ number: 3, title: 'Again', items: all })], /Next: baag do 3/)
  await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.deepEqual(JSON.parse(versionOf(c)), { release: 1, mark: c.state().mark })
})

for (const way of ['clean', 'smudge'])
  test(`a filter of Git (${way}) that changes the mark is found before the push`, { skip }, async (t) => {
    const c = await container(t)
    const filter = (run: string) =>
      execFileSync('git', ['config', 'filter.meta.' + way, run], { cwd: c.folder })
    const attributes = '*.json filter=meta\n'
    filter(`sed -E 's/("mark": *)"[^"]*"/\\1"other"/'`)
    c.commit(c.folder, '.gitattributes', attributes)
    await c.runs(['plan'], [], /a filter of Git changes/)
    assert.ok(!existsSync(join(c.outside, 'asked.jsonl')))
    // Without the filter the work begins, and a task brings it back.
    c.commit(c.folder, '.gitattributes', '')
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const work = `echo '${attributes.trim()}' > .gitattributes`
    await c.runs(['do'], [builds(work), accepts()], /Next: baag finish/)
    const main = c.git('rev-parse', 'main')
    await c.runs(['finish'], [], /a filter of Git changes/)
    assert.equal(c.git('rev-parse', 'main'), main)
    // One that leaves the three fields alone does no harm.
    filter(`sed -E 's/"name"/"title"/'`)
    await c.runs(['plan'], [plan({ number: 2, title: 'More', items: ['step'] })], /Next: baag do 2/)
    await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
    assert.equal(JSON.parse(versionOf(c)).mark, c.state().mark)

    // The published release is sent again without new work, and now the filter does harm.
    const last = c.git('rev-parse', 'main')
    filter(`sed -E 's/"release": *1/"release": 7/'`)
    await c.baag('block', 'Again')
    resend(c)
    await c.runs(['plan'], [plan()], /Next: baag finish/)
    if (way === 'smudge') await c.runs(['finish'], [], /a filter of Git changes/)
    // What the branch already has is not stored once more.
    else await c.runs(['finish'], [accepts()], /R1 is published/)
    assert.equal(c.git('rev-parse', 'main'), last)
  })

test('a commit that an earlier container has checked gets the mark first', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  // It has stopped before the push.
  const git = (...args: string[]) => execFileSync('git', args, { cwd: c.folder, encoding: 'utf8' }).trim()
  const memory = c.memory()
  const base = git('rev-parse', 'origin/main')
  git('checkout', '--quiet', '--detach', memory.accepted)
  mkdirSync(join(c.folder, 'public'))
  writeFileSync(join(c.folder, 'public/version.json'), '{"release":1}')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'Name R1')
  const checked = { commit: git('rev-parse', 'HEAD'), base }
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...memory, checked }))
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.deepEqual(JSON.parse(versionOf(c)), { release: 1, mark: c.state().mark })
})

test('the branch names a release only with a mark that its edition had', { skip }, async (t) => {
  const c = await container(t)
  mkdirSync(join(c.folder, 'public'))
  const s = { folder: c.folder, branch: 'main', manifest: 'public/version.json' }
  const d = {
    release: 1,
    edition: 2,
    mark: 'c',
    sent: { time: 4, mark: 'c' },
    earlier: [
      { edition: 1, time: 1 },
      { edition: 1, time: 2, mark: 'a' },
      { edition: 2, time: 3, mark: 'b' },
    ],
    active: { step: 'waiting' },
  } as Development
  const unmarked = { ...d, mark: undefined, sent: { time: 4 }, earlier: d.earlier!.slice(0, 2) }
  const partly = { ...unmarked, mark: 'c' }
  partly.earlier = [...partly.earlier, { edition: 2, time: 3 }]
  for (const [file, of, names, is] of [
    [{ release: 1, edition: 2, mark: 'c' }, d, { edition: 2, mark: 'c' }, true],
    [{ release: 1, edition: 2, mark: 'b' }, d, { edition: 2, mark: 'b' }, true],
    [{ release: 1, edition: 2, mark: 'x' }, d, undefined, false],
    [{ release: 1, edition: 2, mark: 'a' }, d, undefined, false],
    [{ release: 1, edition: 2, mark: null }, d, undefined, false],
    [{ release: 1, edition: 2 }, d, undefined, false],
    [{ release: 2, edition: 2, mark: 'c' }, d, undefined, false],
    [{ release: 1, mark: 'a' }, d, { edition: 1, mark: 'a' }, false],
    [{ release: 1 }, d, { edition: 1, mark: undefined }, false],
    [{ release: 1, edition: 2 }, unmarked, { edition: 2, mark: undefined }, true],
    [{ release: 1, edition: 2, mark: 'x' }, unmarked, undefined, false],
    [{ release: 1, edition: 2 }, partly, { edition: 2, mark: undefined }, false],
  ] as const) {
    // The names of the test make every commit another one.
    c.commit(c.folder, 'public/version.json', JSON.stringify({ ...file, test: [file, of, is] }))
    const what = JSON.stringify([file, of.mark])
    assert.deepEqual(await sendings(of, s).named('origin/main'), names, what)
    assert.equal(await published(of, s, true), is, what)
  }
})

// As BAAG 0.5.0 has written it.
const older = (c: Awaited<ReturnType<typeof container>>) => {
  const { approval, key, stood: _, pushing: __, forgot: ___, ...rest } = c.memory()
  const memory = { release: approval.release, key: key.slice(key.indexOf('.') + 1), ...rest }
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify(memory))
}
test('an update of the container keeps the work that was under way', { skip }, async (t) => {
  const c = await container(t)
  const two = plan(
    { number: 1, title: 'One', items: ['step', 'balance'] },
    { number: 2, title: 'Two', items: ['refund', 'screen'] },
  )
  await c.runs(['plan'], [two], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Task 1 is accepted/)
  older(c)
  await c.runs(['do'], [builds('test -e one.txt && echo 2 > two.txt'), accepts()], /Next: baag finish/)
  // It has taken over the mark of the same sending.
  assert.ok(c.memory().approval.mark)
  assert.equal(c.memory().approval.mark, c.state().mark)
  older(c)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  older(c)
  assert.match(await c.baag('status'), /Next: nothing/)
  assert.equal(c.memory().approval.release, 1)
  // The owner sends it again after a block, and the text has not changed.
  older(c)
  c.change((q) => {
    const d = q.development![1]
    d.earlier = [d.sent!]
    d.sent = { ...d.sent!, time: d.sent!.time + 1 }
    delete d.active
  })
  assert.match(await c.baag('status'), /Next: baag plan/)
  assert.ok(c.memory().accepted === c.git('rev-parse', 'main') && c.memory().approval)

  // The same number with a text that this memory never saw.
  older(c)
  c.change((q) => (q.candidates.at(-1)!.graph.find((n) => n.id === 'step')!.title = 'Another way'))
  await c.baag('status')
  assert.deepEqual(c.memory().authors, [])
})

test('the container names the mark that its command began with', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const first = c.memory().approval.mark
  assert.ok(first && first === c.state().mark)
  // Another connection blocks the release, and the owner sends it again while the developer
  // still works.
  const run =
    'touch "$HOME/builds"; for i in {1..400}; do [ -e "$HOME/go" ] && break; sleep 0.05; done; echo 1 > a.txt'
  c.plays([builds(run), accepts()])
  const works = c.baag('do')
  for (let i = 0; !existsSync(join(c.outside, 'builds')); i++) {
    assert.ok(i < 800)
    await new Promise((done) => setTimeout(done, 25))
  }
  c.change((q) => {
    const d = q.development![1]
    d.blocked = { edition: 1, reason: 'Wait', author: 'Other', time: 1 }
    send(q, owner, { release: 1, edition: 1 })
  })
  const second = c.state().mark
  assert.notEqual(second, first)
  writeFileSync(join(c.outside, 'go'), '')
  assert.match(await works, /names another mark than R1/)
  assert.equal(c.memory().approval.mark, first)
  assert.equal(c.state().state, 'development')
  assert.equal(c.state().active, undefined)
  // The next command begins with the new one.
  await c.baag('status')
  assert.equal(c.memory().approval.mark, second)
})

test('the container goes on with a release that has no mark', { skip }, async (t) => {
  const c = await container(t)
  c.change((q) => delete q.development![1].sent!.mark)
  const { attempt } = c.state()
  // Everything that the container reports goes through here.
  const reports: { mark?: string; attempt?: number }[] = []
  const between = createHttp(async (q, r) => {
    let body = ''
    for await (const part of q) body += part
    const said = body && JSON.parse(body).params?.arguments?.report
    if (said) reports.push(said)
    const { authorization = '', accept = '' } = q.headers
    const answer = await fetch(c.origin + q.url, {
      method: q.method,
      headers: { authorization, accept, 'content-type': 'application/json' },
      ...(body && { body }),
    })
    r.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text())
  })
  await new Promise<void>((done) => between.listen(0, '127.0.0.1', done))
  t.after(() => void between.close().closeAllConnections())
  c.settings({ baag: 'http://127.0.0.1:' + (between.address() as { port: number }).port })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.equal(c.memory().approval.mark, undefined)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.ok(attempt && reports.length > 5)
  assert.ok(reports.every((x) => x.attempt === attempt && !('mark' in x)))
})

test('a release that was sent very often is planned, built and published', { skip }, async (t) => {
  const c = await container(t)
  // Every sending stays, so there can be more of them than a call takes arguments.
  const count = 130000
  c.change((q) => {
    const d = q.development![1]
    const { sent } = d
    const first = sent!.time - count
    d.earlier = Array.from({ length: count }, (_, i) => ({
      ...sent!,
      time: first + i,
      mark: 'mark-' + i,
    }))
  })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.state().earlier.length, count)
})

test('an update between two editions keeps the work too', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const { accepted } = c.memory()
  await c.baag('block', 'No bank')
  c.approve('Cancel by phone')
  // The new edition was opened, and its text is not here yet.
  assert.match(await c.baag('status'), /Next: baag plan/)
  const [first, second] = [1, 2].map((n) => join(c.work, `release-1.${n}.json`))
  assert.ok(existsSync(first) && !existsSync(second))
  for (const broken of [undefined, '', '{"graph": [', '{}']) {
    if (broken !== undefined) writeFileSync(second, broken)
    older(c)
    assert.match(await c.baag('status'), /Next: baag plan/)
    assert.equal(c.memory().accepted, accepted)
    assert.equal(c.memory().approval.edition, 2)
  }
  // Without any text nobody can say what this work belongs to.
  writeFileSync(first, '')
  older(c)
  assert.match(await c.baag('status'), /Next: baag plan/)
  assert.notEqual(c.memory().accepted, accepted)
})

// The keeper runs in the process of the test.
function inside(t: TestContext, c: { home: string; work: string }) {
  const home = process.env.HOME
  t.after(() => {
    process.env.HOME = home
    delete process.env.BAAG_WORK
  })
  process.env.HOME = c.home
  process.env.BAAG_WORK = c.work
}
test('the lead of an updated container goes on in its session', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  inside(t, c)
  const baag = new Baag(JSON.parse(readFileSync(join(c.home, 'baag.json'), 'utf8')))
  const d = await baag.development()
  assert.deepEqual(await baag.earlier(keyOf(d), d), await baag.approval(d))
  assert.equal(await baag.earlier('1.1.5', d), undefined)
  assert.equal(await baag.earlier(undefined, d), undefined)
})

test('a published release is not built again without the memory of it', { skip }, async (t) => {
  const c = await container(t)
  const file = join(c.home, 'published.txt')
  c.settings({ publish: 'echo once >> ' + file })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  const before = join(c.home, 'before')
  execFileSync('git', ['clone', '--quiet', c.remote, before])
  await c.runs(['finish'], [accepts()], /R1 is published/)
  rmSync(join(c.home, '.baag'), { recursive: true })
  assert.match(await c.baag('status'), /\[done\] [^]*Next: nothing/)
  // Another clone from before the publication asks the server.
  c.settings({ folder: before })
  assert.match(await c.baag('status'), /Next: nothing/)
  assert.equal(readFileSync(file, 'utf8'), 'once\n')
  // Another edition is not what the product names.
  c.change((q) => (q.development![1].active = undefined))
  assert.match(await c.baag('status'), /Next: baag plan/)
})

test('a task that is done stays done, whatever identifiers Git has', { skip }, async (t) => {
  const c = await container(t, { format: 'sha256' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  assert.match(c.state().tasks[0].version!, /^[0-9a-f]{64}$/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(JSON.parse(c.git('show', 'main:public/version.json')).release, 1)
})

test('the owner decides if somebody undoes a published release', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  inside(t, c)
  const s = { folder: c.folder, branch: 'main', manifest: 'public/version.json' }
  const lead: Lead = { sessions: {}, count: 0, at: 0, tries: 0 }
  const d = () => new Baag(JSON.parse(readFileSync(join(c.home, 'baag.json'), 'utf8'))).development()
  // Other commits, and a server that gives no answer, say nothing about the release.
  const other = join(c.home, 'other')
  execFileSync('git', ['clone', '--quiet', c.remote, other])
  for (const [name, value] of Object.entries({ name: 'Other', email: 'other@example.com' }))
    execFileSync('git', ['config', 'user.' + name, value], { cwd: other })
  c.commit(other, 'more.txt', 'more')
  const holds = async () => (await standing(await d(), s, c.memory())).holds
  assert.equal(await holds(), true)
  renameSync(c.remote, c.remote + '-away')
  const silent = await standing(await d(), s, c.memory())
  assert.ok(silent.holds && silent.unanswered)
  renameSync(c.remote + '-away', c.remote)
  // A branch that the server does not have is an answer, also if the clone does not know it.
  const gone = await standing(await d(), { ...s, branch: 'gone' }, c.memory())
  assert.ok(gone.missing && !gone.holds && !gone.unanswered)

  const published = execFileSync('git', ['rev-parse', 'HEAD~1'], { cwd: other, encoding: 'utf8' })
  c.commit(other, 'public/version.json', '{"version":"0.9"}')
  assert.equal(await holds(), false)
  // The branch was fetched already, and still its history tells it, whatever clock the
  // latest commit was written by.
  writeFileSync(join(other, 'late.txt'), 'late')
  execFileSync('git', ['add', '.'], { cwd: other })
  const past = '2001-01-01T00:00:00Z'
  execFileSync('git', ['commit', '--quiet', '-m', 'Late'], {
    cwd: other,
    env: { ...process.env, GIT_COMMITTER_DATE: past, GIT_AUTHOR_DATE: past },
  })
  execFileSync('git', ['push', '--quiet', 'origin', 'HEAD:main'], { cwd: other })
  assert.equal(await holds(), false)
  assert.equal(await news(lead), undefined)
  assert.equal(c.state().state, 'blocked')
  assert.match(c.state().blocks.at(-1)!.reason, /R1 was published, but the branch main/)

  // The owner sends it again, and what happened before does not count any more.
  c.change((q) => send(q, owner, { release: 1, edition: 1 }))
  await c.runs(['plan'], [plan({ number: 2, title: 'Again', items: all })], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(await holds(), true)
  // Somebody can also put the branch back as if nothing had been published.
  c.git('update-ref', 'refs/heads/main', published.trim() + '~1')
  assert.equal(await holds(), false)
})

test('code that somebody undid is built again and not only named', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt; echo yes > refund.txt'), accepts()], /baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  const other = join(c.home, 'other')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: other, stdio: 'pipe' })
  execFileSync('git', ['clone', '--quiet', c.remote, other])
  for (const [name, value] of Object.entries({ name: 'Other', email: 'other@example.com' }))
    git('config', 'user.' + name, value)
  const first = String(git('rev-list', '--max-parents=0', 'HEAD')).trim()
  git('revert', '--no-edit', first + '..HEAD')
  git('push', '--quiet', 'origin', 'HEAD:main')
  assert.throws(() => c.git('show', 'main:refund.txt'))

  assert.match(await c.baag('block', 'Undone'), /R1 is blocked/)
  const sendAgain = () => c.change((q) => send(q, owner, { release: 1, edition: 1 }))
  sendAgain()
  // The tech lead sees the product without the work, and has to plan it anew.
  const again = plan({ number: 2, title: 'Again', items: all })
  await c.runs(['plan'], [plan(), again], /Next: baag do 2/)
  assert.match(c.asked().at(-1)!.prompt, /has undone the published release/)
  await c.runs(
    ['do'],
    [builds('test ! -e refund.txt && echo yes > refund.txt'), accepts()],
    /baag finish/,
  )
  // What was built since is not undone, so it stays if the owner sends the release once more.
  assert.match(await c.baag('block', 'Wait'), /R1 is blocked/)
  sendAgain()
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:refund.txt'), 'yes')
  assert.equal(JSON.parse(c.git('show', 'main:public/version.json')).release, 1)

  // A new volume knows nothing of it and finds the same in the branch.
  git('pull', '--quiet', 'origin', 'main')
  git('revert', '--no-edit', first + '..HEAD')
  git('push', '--quiet', 'origin', 'HEAD:main')
  assert.match(await c.baag('block', 'Undone'), /R1 is blocked/)
  sendAgain()
  rmSync(join(c.home, '.baag'), { recursive: true })
  // The commits of the tasks are still in its history, but the version file does not name them.
  // Nobody knows of the rollback any more, so nothing is blocked.
  await c.runs(['plan'], [plan(), plan({ number: 3, title: 'Third', items: all })], /Next: baag do 3/)
  assert.deepEqual(
    c.state().tasks.map((x) => x.state),
    ['dropped', 'dropped', 'planned'],
  )
  assert.equal(c.state().state, 'development')
})

// Somebody else with a clone of the product. What they do is a command for the shell, so that a
// program can do it too in the middle of its work.
const somebody = (c: { home: string; remote: string }, first: string) => {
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
const ways = ['put back', 'undone by a new commit'] as const
test('the branch is where the container left it, or the release is blocked', { skip }, async (t) => {
  const d = {
    release: 1,
    edition: 1,
    mark: 'b',
    sent: { time: 2, mark: 'b' },
    earlier: [{ edition: 1, time: 1, mark: 'a' }],
    active: { step: 'waiting' },
  } as Development
  const name = (mark: string) =>
    `mkdir -p public && echo '{"release":1,"mark":"${mark}"}' > public/version.json && git add -A`
  const publishes = {
    'the container': `git checkout -q -b work && echo 1 > one.txt && git add -A && git commit -qm One && ${name('b')} && git commit -qm Name && git push -q origin HEAD:main`,
    'somebody else': `echo 1 > one.txt && ${name('a')} && git commit -qm Release && git push -q origin HEAD:main`,
    'one squashed commit': `git checkout -q -b work && echo 1 > one.txt && git add -A && git commit -qm One && ${name('b')} && git commit -qm Name && git checkout -q main && git merge -q --squash work && git commit -qm Squashed && git push -q origin HEAD:main`,
  }
  const place = () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'baag-branch-')))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const [remote, folder] = [join(home, 'remote.git'), join(home, 'product')]
    execFileSync('bash', [
      '-ec',
      `git init -q --bare -b main ${remote} && git clone -q ${remote} ${folder} 2>&1 && cd ${folder} && git config user.name Roam && git config user.email roam@example.com && git checkout -q -B main && echo one > app.txt && git add -A && git commit -qm First && git push -q origin HEAD:main`,
    ])
    const at = (rev: string) =>
      execFileSync('git', ['rev-parse', rev], { cwd: folder, encoding: 'utf8' }).trim()
    const first = at('HEAD')
    const s = { folder, branch: 'main', manifest: 'public/version.json' }
    return { s, first, at, remote, ...somebody({ home, remote }, first) }
  }
  for (const [by, line] of Object.entries(publishes))
    for (const way of ways)
      for (const memory of ['the memory', 'only the note']) {
        const what = `${by}, ${way}, ${memory}`
        const { s, run, at, commits, undo } = place()
        run(`cd ${s.folder} && ${line}`)
        const commit = at('HEAD')
        const note = 'Published as ' + commit.slice(0, 12)
        const stood =
          memory === 'the memory'
            ? stoodOf({ key: '', stood: commit }, d)
            : stoodOf(undefined, { ...d, active: { step: 'waiting', note } })
        assert.equal(stood, memory === 'the memory' ? commit : commit.slice(0, 12))
        assert.equal((await standing(d, s, { stood })).holds, true, what)
        run(commits)
        const more = await standing(d, s, { stood })
        assert.ok(more.holds && more.released && more.now !== commit, what)
        run(undo[way])
        const now = await standing(d, s, { stood })
        assert.ok(!now.holds && now.released && !now.unanswered, what)
        // It is asked again and again, and also without the server.
        renameSync(s.folder + '/../remote.git', s.folder + '/../away.git')
        const silent = await standing(d, s, { stood })
        assert.ok(!silent.holds && silent.unanswered, what)
      }

  const { s, run, at, first, remote } = place()
  run(`cd ${s.folder} && ${publishes['somebody else']}`)
  const commit = at('HEAD')
  // Another mark of the same edition is another publication.
  run(`cd ${s.folder} && ${name('b')} && git commit -qm Mark && git push -q origin HEAD:main`)
  assert.equal((await standing(d, s, { stood: commit })).holds, false)
  assert.equal((await standing(d, s, { stood: at('HEAD') })).holds, true)
  // The same content with another history is not the same branch either.
  const marked = at('HEAD')
  run(`cd ${s.folder} && git commit -q --amend -m Rewritten && git push -q --force origin HEAD:main`)
  assert.equal((await standing(d, s, { stood: marked })).holds, false)
  // A note can name a commit that the server does not have, and without anything it is the branch.
  assert.equal((await standing(d, s, { stood: 'abcdef123456' })).holds, false)
  assert.equal((await standing(d, s, {})).holds, true)
  const says = (step: string, note: string) => stoodOf(undefined, { ...d, active: { step, note } })
  assert.equal(says('waiting', 'Опубликован как abcdef123456'), 'abcdef123456')
  assert.equal(says('waiting', 'Published'), undefined)
  assert.equal(says('check', 'Published as abcdef123456'), undefined)
  // A push that nobody has heard of any more: only the server can say that it did not arrive.
  const kept = { stood: at('HEAD'), pushing: marked }
  assert.equal((await standing(d, s, kept)).holds, false)
  const arrived = await standing(d, s, { stood: first, pushing: at('HEAD') })
  assert.ok(arrived.arrived && arrived.holds)
  renameSync(remote, remote + '-away')
  const silent = await standing(d, s, kept)
  assert.ok(silent.holds && !silent.arrived && silent.unanswered)
})

// The keeper asks the server only every ten minutes, so each look here is a new keeper.
const looks = async (c: Awaited<ReturnType<typeof container>>) => {
  const file = join(import.meta.dirname, '../integrations/pi-roam/plugin/news.ts')
  const code = `const { news } = await import(${JSON.stringify(file)}); console.log(JSON.stringify({ news: await news({ sessions: {}, count: 0, at: 0, tries: 0 }) }))`
  return new Promise<{ news?: object }>((done, fail) =>
    execFile(process.execPath, ['--input-type=module', '-e', code], { env: c.env }, (e, out) =>
      e ? fail(e) : done(JSON.parse(out)),
    ),
  )
}
const linesOf = (file: string) =>
  existsSync(file) ? readFileSync(file, 'utf8').split('\n').length - 1 : 0
const moments = ['while waiting', 'before planning', 'after planning', 'in the last check', 'in publish']
test(
  'nothing goes out after somebody has undone the release, and then all is built anew',
  { skip: together, concurrency: 5 },
  async (t) => {
    const each = ways.flatMap((way) => moments.map((moment) => ({ way, moment })))
    await Promise.all(
      each.map(({ way, moment }) =>
        t.test(`${way}, ${moment}`, async (t) => {
          const c = await container(t)
          const { run, undo } = somebody(c, c.git('rev-parse', 'main'))
          const [sent, ready] = [join(c.home, 'sent.txt'), join(c.home, 'ready')]
          const fails = moment !== 'while waiting' && moment !== 'in publish'
          c.settings({
            publish: `echo sent >> ${sent}; ${moment === 'in publish' ? undo[way] : `test -e ${ready}`}`,
          })
          if (!fails) writeFileSync(ready, '')
          await c.runs(['plan'], [whole], /Next: baag do 1/)
          await c.runs(['do'], [builds('echo yes > refund.txt'), accepts()], /baag finish/)
          await c.runs(['finish'], [accepts()], fails ? /Publishing failed/ : /R1 is published/)
          if (moment === 'after planning' || moment === 'in the last check') {
            await c.runs(['plan'], [plan({ number: 2, title: 'More', items: ['step'] })], /do 2/)
            await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /baag finish/)
          }
          writeFileSync(ready, '')
          if (fails && moment !== 'in the last check') run(undo[way])
          if (moment === 'while waiting') run(undo[way])
          let undone = c.git('rev-parse', 'main')
          const blocked = /not where the container left it[^]*R1 is blocked/
          if (!fails) assert.deepEqual(await looks(c), {})
          else if (moment === 'before planning') await c.runs(['plan'], [], blocked)
          else if (moment === 'after planning') await c.runs(['finish'], [], blocked)
          else {
            const lines = undo[way] + `; git --git-dir=${c.remote} rev-parse main > ${c.home}/undone`
            await c.runs(['finish'], [accepts({ run: lines })], blocked)
            undone = readFileSync(join(c.home, 'undone'), 'utf8').trim()
          }
          assert.equal(c.state().state, 'blocked')
          assert.match(c.state().blocked!.reason, /R1 was published, but the branch main/)
          assert.equal(c.git('rev-parse', 'main'), undone)
          assert.throws(() => c.git('show', 'main:refund.txt'))
          assert.equal(linesOf(sent), 1)

          // The owner sends it again. An interruption before the end of the first look repeats it.
          c.settings({ publish: 'echo sent >> ' + sent })
          resend(c)
          await c.baag('status')
          const before = c.memory()
          const signedOut = ['claude', 'codex'].map((by) => ({ role: 'techlead', by, fails: 'Sign in' }))
          await c.runs(['plan'], signedOut, /Sign in/)
          assert.ok(c.state().tasks.every((x) => x.state === 'planned'))
          assert.match(c.state().tasks[0].note!, /has undone the published release/)
          writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify(before))
          const again = { number: 3, title: 'Again', items: all }
          await c.runs(['plan'], [plan(), plan(again)], /Next: baag do 3/)
          assert.ok(c.memory().accepted === undone && c.memory().stood === undone)
          assert.notEqual(branches(c), '')
          const anew = builds('test ! -e refund.txt && test ! -e two.txt && echo yes > refund.txt')
          await c.runs(['do'], [anew, accepts()], /Next: baag finish/)
          await c.runs(['finish'], [accepts()], /R1 is published/)
          assert.equal(c.git('show', 'main:refund.txt'), 'yes')
          assert.equal(linesOf(sent), 2)
          assert.deepEqual(await looks(c), {})
          assert.equal(c.state().state, 'development')
        }),
      ),
    )
  },
)

test('ordinary commits of somebody else block nothing', { skip: together }, async (t) => {
  const c = await container(t)
  const { run, commits } = somebody(c, c.git('rev-parse', 'main'))
  c.settings({ publish: `test -e ${c.home}/ready` })
  const main = () => c.git('rev-parse', 'main')
  run(commits)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.equal(c.memory().stood, main())
  run(commits)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  // One before the merge, and one in the middle of the check, which is then made once more.
  run(commits)
  await c.runs(['finish'], [accepts({ run: commits }), accepts()], /Publishing failed/)
  assert.equal(c.memory().stood, main())
  run(commits)
  await c.runs(['plan'], [plan({ number: 2, title: 'More', items: ['step'] })], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  writeFileSync(join(c.home, 'ready'), '')
  await c.runs(['finish'], [accepts()], /R1 is published/)
  run(commits)
  assert.deepEqual(await looks(c), {})
  assert.equal(c.state().state, 'development')
  // What the container has seen while it waits counts from then on.
  assert.equal(c.memory().stood, main())
  run(`git --git-dir=${c.remote} update-ref refs/heads/main main~1`)
  await looks(c)
  assert.equal(c.state().state, 'blocked')
})

test('without the memory the note of the publication tells a rollback', { skip }, async (t) => {
  for (const memory of ['lost', 'of an earlier container', 'lost, and a command comes first'])
    for (const way of ways) {
      const c = await container(t)
      const { run, undo } = somebody(c, c.git('rev-parse', 'main'))
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
      await c.runs(['finish'], [accepts()], /R1 is published/)
      if (memory === 'of an earlier container') {
        const { stood: _, ...before } = c.memory()
        writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify(before))
      } else rmSync(join(c.home, '.baag'), { recursive: true })
      run(undo[way])
      if (memory.endsWith('first')) await c.runs(['plan'], [], /R1 is blocked/)
      else assert.deepEqual(await looks(c), {})
      assert.equal(c.state().state, 'blocked', `${memory}, ${way}`)
      assert.match(c.state().blocked!.reason, /R1 was published, but the branch main/)
      resend(c)
      await c.runs(['plan'], [plan(), plan({ number: 2, title: 'Again', items: all })], /Next: baag do 2/)
      assert.deepEqual(
        c.state().tasks.map((x) => x.state),
        ['dropped', 'planned'],
      )
    }

  // The step alone ends no work, but if the branch names the release, a rollback is seen too.
  const c = await container(t)
  const { run, other, undo } = somebody(c, c.git('rev-parse', 'main'))
  const reports = (note?: string) =>
    c.change((q) => {
      q.development![1].active = {
        step: 'waiting',
        since: 1,
        time: 1,
        author: 'Other',
        ...(note && { note }),
      }
    })
  reports()
  assert.ok((await looks(c)).news)
  const { mark } = c.state()
  run(
    `cd ${other} && mkdir public && echo '{"release":1,"mark":"${mark}"}' > public/version.json && git add -A && git commit -qm R1 && git push -q origin HEAD:main`,
  )
  rmSync(join(c.home, '.baag'), { recursive: true })
  assert.deepEqual(await looks(c), {})
  assert.equal(c.memory().stood, c.git('rev-parse', 'main'))
  assert.match(await c.baag('status'), /Next: nothing/)
  run(undo['undone by a new commit'])
  assert.deepEqual(await looks(c), {})
  assert.equal(c.state().state, 'blocked')
})

// Plays the end of a push: the line runs in place of the first one, with the real Git in $git.
const pushes = (c: { home: string }, line: string) => {
  const real = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const file = join(c.home, 'bin/git')
  writeFileSync(
    file,
    `#!/usr/bin/env bash\ngit=${real}\n[ "$1" = push ] || exec $git "$@"\nrm "$0"\n${line}\n`,
  )
  chmodSync(file, 0o755)
}
test('a push whose end nobody knows is decided by the server alone', { skip }, async (t) => {
  const built = async () => {
    const c = await container(t)
    c.settings({ publish: `echo sent >> ${c.home}/sent.txt` })
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
    const away = c.remote + '-away'
    t.after(() => rmSync(away, { recursive: true, force: true }))
    return { c, away, sent: () => linesOf(join(c.home, 'sent.txt')), first: c.git('rev-parse', 'main') }
  }
  // It arrived, and then the server went away. Nothing goes on until it answers.
  // The clone has heard of it only if Git has got the answer.
  for (const heard of [true, false]) {
    const { c, away, sent, first } = await built()
    const forgets = `$git update-ref refs/remotes/origin/main ${first}; exit 1`
    pushes(c, `$git "$@"\nmv ${c.remote} ${away}\n${heard ? 'exit 0' : forgets}`)
    await c.runs(['finish'], [accepts()], /gave no answer/)
    assert.equal(sent(), 0)
    assert.equal(!!c.memory().pushing, !heard)
    await c.runs(['finish'], [], /gave no answer/)
    assert.equal(c.state().state, 'development')
    renameSync(away, c.remote)
    await c.runs(['finish'], [], /^R1 is published/)
    assert.equal(sent(), 1)
    const { pushed, accepted, stood, pushing } = c.memory()
    assert.deepEqual(
      [pushed, accepted, stood, pushing],
      [...Array(3).fill(c.git('rev-parse', 'main')), undefined],
    )
  }
  // The server refuses it and says so.
  {
    const { c, sent, first } = await built()
    pushes(c, 'echo no >&2; exit 1')
    await c.runs(['finish'], [accepts()], /git push to main was refused/)
    assert.equal(c.memory().pushing, undefined)
    assert.equal(c.git('rev-parse', 'main'), first)
    // One that hangs ends too, so that it does not keep a block waiting for ever.
    pushes(c, 'exec sleep 60')
    const publish = `echo sent >> ${c.home}/sent.txt`
    c.settings({ publish, minutes: 0.02 })
    const began = Date.now()
    await c.runs(['finish'], [], /git push to main was refused/)
    assert.ok(Date.now() - began < 40000)
    assert.equal(c.memory().pushing, undefined)
    c.settings({ publish })
    await c.runs(['finish'], [], /^R1 is published/)
    assert.equal(sent(), 1)
  }
  // The command ended, and it did not arrive.
  {
    const { c, sent, first } = await built()
    pushes(c, 'kill -9 $PPID')
    await c.runs(['finish'], [accepts()], /^$/)
    assert.ok(c.memory().pushing)
    await c.runs(['finish'], [], /not where the container left it[^]*R1 is blocked/)
    assert.equal(c.git('rev-parse', 'main'), first)
    assert.equal(sent(), 0)
    resend(c)
    await c.runs(['plan'], [plan(), plan({ number: 2, title: 'Again', items: all })], /Next: baag do 2/)
    assert.equal(c.memory().pushing, undefined)
    await c.runs(['do'], [builds('test ! -e one.txt && echo 1 > one.txt'), accepts()], /baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
  }
})

test('without the server planning goes on, and nothing is merged or published', { skip }, async (t) => {
  const c = await container(t)
  const { run, undo } = somebody(c, c.git('rev-parse', 'main'))
  const away = c.remote + '-away'
  t.after(() => rmSync(away, { recursive: true, force: true }))
  c.settings({ publish: 'false' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  renameSync(c.remote, away)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [], /gave no answer/)
  assert.equal(c.state().state, 'development')
  renameSync(away, c.remote)
  await c.runs(['finish'], [accepts()], /Publishing failed/)
  // What the clone knows already is enough for the block.
  run(undo['put back'])
  execFileSync('git', ['fetch', '--quiet', 'origin'], { cwd: c.folder })
  renameSync(c.remote, away)
  await c.runs(['plan'], [], /not where the container left it[^]*R1 is blocked/)
  // Without the memory a block needs no server either.
  resend(c)
  rmSync(join(c.home, '.baag'), { recursive: true })
  assert.match(await c.baag('block', 'No server'), /R1 is blocked/)
})

test('the first plan and the one after a sending need no server', { skip }, async (t) => {
  // The memory is there, or a new container has only the clone.
  for (const memory of [true, false]) {
    const c = await container(t)
    const first = c.git('rev-parse', 'main')
    const { run, commits, other } = somebody(c, first)
    // By a new commit, also of what was merged.
    const undone = `cd ${other} && git fetch -q origin && git reset -q --hard origin/main && git read-tree -u --reset ${first} && git commit -qm Undone && git push -q origin HEAD:main`
    const away = c.remote + '-away'
    t.after(() => rmSync(away, { recursive: true, force: true }))
    const without = async (work: () => Promise<unknown>) => {
      renameSync(c.remote, away)
      await work()
      renameSync(away, c.remote)
    }
    // Before the very first plan. Ordinary commits that nobody could see then block nothing.
    run(commits)
    await without(async () => {
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
      await c.runs(['finish'], [], /gave no answer/)
    })
    await c.runs(['finish'], [accepts()], /R1 is published/)
    assert.ok(c.git('show', 'main:other.txt'))

    // Sent again after a rollback that only the server knows.
    assert.match(await c.baag('block', 'Again'), /R1 is blocked/)
    run(undone)
    resend(c)
    if (!memory) rmSync(join(c.home, '.baag'), { recursive: true })
    const main = c.git('rev-parse', 'main')
    await without(async () => {
      await c.runs(['plan'], [plan()], /Next: baag finish/)
      await c.runs(['finish'], [], /gave no answer/)
      assert.equal(c.state().state, 'development')
    })
    // Its first answer decides as if it had been there at once. Without the memory nobody can tell
    // the rollback from one that came after the plan, so the owner decides.
    if (memory) await c.runs(['finish'], [], /not planned for this release yet/)
    else {
      await c.runs(['finish'], [], /not where the container left it[^]*R1 is blocked/)
      resend(c)
    }
    assert.equal(c.git('rev-parse', 'main'), main)
    await c.runs(['plan'], [plan(), plan({ number: 2, title: 'Again', items: all })], /Next: baag do 2/)
    await c.runs(['do'], [builds('test ! -e one.txt && echo 1 > one.txt'), accepts()], /baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
    assert.equal(c.memory().look, undefined)
  }
})

test(
  'a deleted branch is an answer of the server and blocks the release',
  { skip: together, concurrency: 5 },
  async (t) => {
    const moments = [
      'while waiting',
      'while waiting, without the memory',
      'before planning',
      'in the check',
    ]
    await Promise.all(
      [...moments, 'before publish'].map((moment) =>
        t.test(moment, async (t) => {
          const c = await container(t)
          const ready = join(c.home, 'ready')
          if (moment === 'before publish') c.settings({ publish: `test -e ${ready}` })
          const drop = `git --git-dir=${c.remote} update-ref refs/heads/kept main && git --git-dir=${c.remote} update-ref -d refs/heads/main`
          const run = () => execFileSync('bash', ['-ec', drop])
          const blocked = /does not exist on the server any more[^]*R1 is blocked/
          await c.runs(['plan'], [whole], /Next: baag do 1/)
          await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
          if (moment === 'before planning') {
            run()
            await c.runs(['plan'], [], blocked)
          } else if (moment === 'in the check')
            await c.runs(['finish'], [accepts({ run: drop })], blocked)
          else {
            const early = moment === 'before publish'
            await c.runs(['finish'], [accepts()], early ? /Publishing failed/ : /R1 is published/)
            run()
            writeFileSync(ready, '')
            if (moment.endsWith('memory')) rmSync(join(c.home, '.baag'), { recursive: true })
            if (early) await c.runs(['finish'], [], blocked)
            else assert.deepEqual(await looks(c), {})
          }
          assert.equal(c.state().state, 'blocked', moment)
          assert.match(c.state().blocked!.reason, /does not exist on the server any more/)
          assert.throws(() => c.git('rev-parse', '--verify', 'refs/heads/main'))
          // Without the branch there is nothing to begin with. When it is there again, it goes on.
          resend(c)
          await c.runs(['plan'], [], blocked)
          resend(c)
          c.git('update-ref', 'refs/heads/main', 'refs/heads/kept')
          await c.runs(['plan'], [plan()], /Next: baag finish/)
          c.settings()
          await c.runs(['finish'], [accepts()], /R1 is published/)
        }),
      ),
    )
  },
)

test('a rollback of a second edition that only the note tells opens every task', { skip }, async (t) => {
  const c = await container(t)
  const { run, undo } = somebody(c, c.git('rev-parse', 'main'))
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  const first = c.git('rev-parse', 'main')
  assert.match(await c.baag('block', 'Other words'), /R1 is blocked/)
  c.approve('Cancel by phone')
  const second = plan({ number: 2, title: 'Words', items: ['step'] })
  await c.runs(['plan'], [second], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1\.2 is published/)
  rmSync(join(c.home, '.baag'), { recursive: true })
  run(undo['undone by a new commit'].replace(/[0-9a-f]{40}(?=\.\.HEAD)/, first))
  assert.equal(JSON.parse(versionOf(c)).edition, undefined)
  assert.deepEqual(await looks(c), {})
  assert.equal(c.state().state, 'blocked')
  resend(c, 2)
  // A plan for the second edition alone is not enough, because the first task is open too.
  const anew = plan({ number: 3, title: 'Words', items: ['step'] })
  const everything = plan({ number: 3, title: 'All', items: all })
  await c.runs(['plan'], [anew, everything], /Next: baag do 3/)
  assert.deepEqual(
    c.state().tasks.map((x) => x.state),
    ['dropped', 'dropped', 'planned'],
  )
})

test(
  'a publication of somebody else after a sending is remembered next to the work',
  { skip },
  async (t) => {
    for (const first of ['the waiting check', 'a command'])
      for (const way of ways) {
        const c = await container(t)
        await c.runs(['plan'], [whole], /Next: baag do 1/)
        await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
        assert.match(await c.baag('block', 'Wait'), /R1 is blocked/)
        const { accepted } = c.memory()
        resend(c)
        const { run, other, undo } = somebody(c, c.git('rev-parse', 'main'))
        run(
          `cd ${other} && mkdir public && echo '{"release":1,"mark":"${c.state().mark}"}' > public/version.json && echo 1 > one.txt && git add -A && git commit -qm R1 && git push -q origin HEAD:main`,
        )
        const version = c.git('rev-parse', 'main')
        c.change((q) => {
          const now = q.development![1]
          now.active = { step: 'waiting', since: 1, time: 1, author: 'Other' }
          for (const task of now.tasks) task.version = version
        })
        assert.deepEqual(await looks(c), {})
        assert.equal(c.memory().accepted, accepted)
        assert.equal(c.state().state, 'development')
        run(undo[way])
        if (first === 'a command')
          await c.runs(['plan'], [], /not where the container left it[^]*is blocked/)
        else assert.deepEqual(await looks(c), {})
        assert.equal(c.state().state, 'blocked', `${first}, ${way}`)
        assert.match(c.state().blocked!.reason, /R1 was published, but the branch main/)
        resend(c)
        await c.runs(
          ['plan'],
          [plan(), plan({ number: 2, title: 'Again', items: all })],
          /Next: baag do 2/,
        )
        assert.equal(c.memory().accepted, c.git('rev-parse', 'main'))
        assert.equal(c.memory().waited, undefined)
      }
  },
)

test('a release can be blocked while the server of the code does not answer', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.match(await c.baag('block', 'First'), /R1 is blocked/)
  c.change((q) => send(q, owner, { release: 1, edition: 1 }))
  const away = c.remote + '-away'
  renameSync(c.remote, away)
  t.after(() => rmSync(away, { recursive: true, force: true }))
  // Planning goes on with what the clone knows.
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  await c.runs(['finish'], [], /gave no answer/)
  assert.match(await c.baag('block', 'No server'), /R1 is blocked/)
  assert.equal(c.state().blocked!.reason, 'No server')
  // What was left out then is done by the next command.
  renameSync(away, c.remote)
  c.change((q) => send(q, owner, { release: 1, edition: 1 }))
  await c.runs(['plan'], [plan()], /Next: baag finish/)
})

test('a tag with the name of the branch hides nothing', { skip: together, concurrency: 4 }, async (t) => {
  await Promise.all(
    [...ways, 'deleted'].flatMap((way) =>
      ['while waiting', 'before publish'].map((moment) =>
        t.test(`${way}, ${moment}`, async (t) => {
          const c = await container(t)
          const { run, undo } = somebody(c, c.git('rev-parse', 'main'))
          const [sent, ready] = [join(c.home, 'sent.txt'), join(c.home, 'ready')]
          c.settings({ publish: `echo sent >> ${sent}; test -e ${ready}` })
          const early = moment === 'before publish'
          if (!early) writeFileSync(ready, '')
          // On the server and in the clone, also with the name that the branch has there.
          const tag = (cwd: string, ...names: string[]) => {
            for (const name of names)
              execFileSync('git', ['tag', '--force', name, 'refs/heads/main'], { cwd, stdio: 'pipe' })
          }
          tag(c.remote, 'main')
          tag(c.folder, 'main', 'origin/main')
          await c.runs(['plan'], [whole], /Next: baag do 1/)
          await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
          await c.runs(['finish'], [accepts()], early ? /Publishing failed/ : /R1 is published/)
          tag(c.remote, 'main')
          execFileSync('git', ['fetch', '--quiet', '--force', '--tags', 'origin'], { cwd: c.folder })
          assert.match(await c.baag('status'), early ? /Next: baag finish/ : /Next: nothing/)
          const drop = `git --git-dir=${c.remote} update-ref -d refs/heads/main`
          const line = way === 'deleted' ? drop : undo[way as (typeof ways)[number]]
          run(
            line
              .replaceAll('origin/main', 'refs/remotes/origin/main')
              .replace('HEAD:main', 'HEAD:refs/heads/main'),
          )
          writeFileSync(ready, '')
          if (early) await c.runs(['finish'], [], /R1 is blocked/)
          else assert.deepEqual(await looks(c), {})
          assert.equal(c.state().state, 'blocked')
          assert.match(
            c.state().blocked!.reason,
            way === 'deleted' ? /does not exist on the server/ : /not where the container left it/,
          )
          assert.equal(linesOf(sent), 1)
        }),
      ),
    ),
  )
})

test('the test asks for the branch and never for a tag', { skip }, async (t) => {
  for (const way of [...ways, 'deleted'] as const) {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'baag-tag-')))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const [remote, folder] = [join(home, 'remote.git'), join(home, 'product')]
    const d = { release: 13, edition: 2, mark: 'b', sent: { time: 2, mark: 'b' } } as Development
    const s = { folder, branch: 'main', manifest: 'version.json' }
    execFileSync('bash', [
      '-ec',
      `git init -q --bare -b main ${remote} && git clone -q ${remote} ${folder} 2>&1 && cd ${folder} && git config user.name Roam && git config user.email roam@example.com && git checkout -q -B main && echo 0 > app.txt && git add -A && git commit -qm First && git push -q origin main`,
    ])
    const at = () => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: folder, encoding: 'utf8' }).trim()
    const first = at()
    const { run } = somebody({ home, remote }, first)
    run(
      `cd ${folder} && echo '{"release":13,"edition":2,"mark":"b"}' > version.json && git add -A && git commit -qm R13.2 && git push -q origin main && git --git-dir=${remote} tag main refs/heads/main`,
    )
    const stood = at()
    assert.equal((await standing(d, s, { stood })).holds, true)
    if (way === 'undone by a new commit')
      run(`cd ${folder} && git revert --no-edit HEAD && git push -q origin HEAD:refs/heads/main`)
    else
      run(
        `git --git-dir=${remote} update-ref ${way === 'deleted' ? '-d refs/heads/main' : `refs/heads/main ${first}`}`,
      )
    const now = await standing(d, s, { stood })
    assert.deepEqual([now.holds, now.missing], [false, way === 'deleted'], way)
  }
})

test('a new clone without the branch can still block the release', { skip }, async (t) => {
  for (const memory of ['none', 'there']) {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
    if (memory === 'none') rmSync(join(c.home, '.baag'), { recursive: true })
    c.git('update-ref', 'refs/heads/other', 'main')
    c.git('update-ref', '-d', 'refs/heads/main')
    const folder = join(c.home, 'again')
    execFileSync('git', ['clone', '--quiet', '-b', 'other', c.remote, folder], { stdio: 'pipe' })
    for (const [name, value] of Object.entries({ name: 'Roam', email: 'roam@example.com' }))
      execFileSync('git', ['config', 'user.' + name, value], { cwd: folder })
    c.settings({ folder })
    // To look costs nothing and decides nothing.
    assert.match(await c.baag('status'), /R1 of Shop/)
    assert.equal(c.state().state, 'development')
    const blocked = /does not exist on the server any more[^]*R1 is blocked/
    await c.runs(['plan'], [], blocked)
    assert.match(c.state().blocked!.reason, /does not exist on the server any more/)
    // It goes on when the branch is there again.
    resend(c)
    await c.runs(['plan'], [], blocked)
    c.git('update-ref', 'refs/heads/main', 'refs/heads/other')
    resend(c)
    const again = plan({ number: 2, title: 'Again', items: all })
    await c.runs(['plan'], [plan(), again], /Next: baag do 2/)
    await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
  }
})

test('the waiting check knows what an earlier container has pushed', { skip }, async (t) => {
  for (const format of ['0.5.0', 'without the mark'])
    for (const way of ways) {
      const c = await container(t)
      const { run, undo } = somebody(c, c.git('rev-parse', 'main'))
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
      await c.runs(['finish'], [accepts()], /R1 is published/)
      if (format === '0.5.0') older(c)
      else {
        const { approval, stood: _, ...rest } = c.memory()
        const { mark: __, ...unmarked } = approval
        writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...rest, approval: unmarked }))
      }
      // Another connection reports the step without the commit.
      c.change((q) => {
        q.development![1].active = { step: 'waiting', since: 1, time: 1, author: 'Other' }
      })
      const { pushed } = c.memory()
      run(undo[way])
      assert.deepEqual(await looks(c), {}, `${format}, ${way}`)
      assert.equal(c.state().state, 'blocked', `${format}, ${way}`)
      assert.match(c.state().blocked!.reason, /R1 was published, but the branch main/)
      assert.equal(c.memory().stood, pushed)
      resend(c)
      await c.runs(['plan'], [plan(), plan({ number: 2, title: 'Again', items: all })], /Next: baag do 2/)
    }
})

// A server that takes the connection and never says a word.
const mute = async (t: TestContext, c: { folder: string }) => {
  const open = new Set<Socket>()
  const server = createMute((socket) => void open.add(socket.on('error', () => {})))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    for (const socket of open) socket.destroy()
    server.close()
  })
  const { port } = server.address() as AddressInfo
  const url = `git://127.0.0.1:${port}/product`
  execFileSync('git', ['remote', 'set-url', 'origin', url], { cwd: c.folder })
  return () => open.size
}
test('a block never asks the server of the code, whatever is known here', { skip }, async (t) => {
  for (const memory of ['there', 'lost', 'lost, and the clone does not know the branch']) {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
    const main = c.git('rev-parse', 'main')
    if (memory !== 'there') rmSync(join(c.home, '.baag'), { recursive: true })
    if (memory.includes('clone'))
      execFileSync('git', ['update-ref', '-d', 'refs/remotes/origin/main'], { cwd: c.folder })
    const asked = await mute(t, c)
    const said = await Promise.race([
      c.baag('block', 'No server'),
      new Promise<string>((done) => setTimeout(done, 20000, 'It hangs').unref()),
    ])
    assert.match(said, /R1 is blocked/, memory)
    assert.equal(c.state().blocked!.reason, 'No server')
    assert.equal(asked(), 0)
    // The note is gone with the block, so where the branch was is kept here. The work goes on.
    assert.ok(main.startsWith(c.memory().stood))
    assert.equal(c.state().tasks[0].state, 'done')
    execFileSync('git', ['remote', 'set-url', 'origin', c.remote], { cwd: c.folder })
    resend(c)
    await c.runs(['plan'], [plan()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
  }
})

test('a step that somebody else has reported does not end the work', { skip }, async (t) => {
  const c = await container(t)
  c.change((q) => {
    const now = { step: 'waiting' as const, since: 1, time: 1, author: 'Other' }
    q.development![1].active = now
  })
  assert.match(await c.baag('status'), /Next: baag plan/)
})

test('what the owner corrected is built, also after two blocks in a row', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo one > app.txt'), accepts()], /Next: baag finish/)
  assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
  c.approve('Cancel by phone')
  // Everything is done, and still the tech lead comes first.
  assert.deepEqual(c.state().uncovered, ['step'])
  assert.match(await c.baag('status'), /Next: baag plan/)
  for (const name of ['do', 'finish'])
    assert.match(await c.baag(name), /not planned for this release yet/)
  assert.match(await c.baag('block', 'Still no bank'), /R1\.2 is blocked/)
  // The correction of the edition that nobody built is still there.
  c.approve('Whole refund', 'refund')
  assert.deepEqual(c.state().uncovered.sort(), ['refund', 'step'])
  const both = plan({ number: 2, title: 'Phone', items: ['step', 'refund'] })
  await c.runs(
    ['plan'],
    [plan({ number: 2, title: 'Refund', items: ['refund'] }), both],
    /Next: baag do 2/,
  )
  assert.match(c.asked().at(-1)!.prompt, /corrected them since it was done: step/)
  assert.deepEqual(
    c.state().tasks.map((x) => [x.state, x.edition]),
    [
      ['done', 1],
      ['planned', 3],
    ],
  )
  await c.runs(['do'], [builds('echo phone > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1\.3 is published/)
  assert.equal(c.git('show', 'main:app.txt'), 'phone')
})

test('a task that is opened again is planned, built and published', { skip }, async (t) => {
  const c = await container(t)
  const two = (...items: string[]) =>
    plan({ number: 1, title: 'One', items: ['step', 'balance'] }, { number: 2, title: 'Two', items })
  await c.runs(['plan'], [two('refund', 'screen')], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
  c.approve('Whole refund', 'refund')
  // The work is gone with the volume, so the container opens both tasks again.
  rmSync(join(c.home, '.baag'), { recursive: true })
  c.commit(c.folder, 'other.txt', 'other\n')
  await c.runs(['finish'], [], /not planned for this release yet/)
  assert.deepEqual(
    c.state().tasks.map((x) => [x.state, x.edition]),
    [
      ['planned', 2],
      ['planned', 2],
    ],
  )
  assert.deepEqual(c.state().uncovered.sort(), all.toSorted())
  // A plan that leaves an item out is refused, and only that item is named.
  await c.runs(['plan'], [two('refund'), two('refund', 'screen')], /Next: baag do 1/)
  assert.match(c.asked().at(-1)!.prompt, /since it was done: screen$/)
  // Baag goes on to say that nothing of it is proven, and the work goes on all the same.
  assert.deepEqual(c.state().uncovered.sort(), all.toSorted())
  assert.match(await c.baag('status'), /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
  assert.deepEqual(c.state().uncovered.sort(), ['refund', 'screen'])
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  assert.deepEqual(c.state().uncovered, [])
  await c.runs(['finish'], [accepts()], /R1\.2 is published/)
})

test('what the owner took back is planned when its opened task is dropped', { skip }, async (t) => {
  const c = await container(t)
  const one = { number: 1, title: 'One', items: ['step', 'balance', 'refund'] }
  await c.runs(['plan'], [plan(one, { number: 2, title: 'Two', items: ['screen'] })], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
  c.approve('Without the screen', 'screen', { later: true })
  // The container opens both tasks again, because their work is gone with the volume.
  rmSync(join(c.home, '.baag'), { recursive: true })
  c.commit(c.folder, 'other.txt', 'other\n')
  await c.runs(['finish'], [], /not planned for this release yet/)
  // The plan leaves the second task out, so it is dropped. Its item still needs one.
  const gone = plan(one, { number: 3, title: 'Remove', items: ['screen'] })
  await c.runs(['plan'], [plan(one), gone], /Next: baag do 1/)
  assert.match(c.asked().at(-1)!.prompt, /since it was done: screen$/)
  assert.deepEqual(
    c.state().tasks.map((x) => x.state),
    ['planned', 'dropped', 'planned'],
  )
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 3/)
  assert.deepEqual(c.state().uncovered, [])
  await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
  assert.deepEqual(c.state().uncovered, [])
  await c.runs(['finish'], [accepts()], /R1\.2 is published/)
})

test('a release that was sent again as it is can need no more tasks', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo one > app.txt'), accepts()], /Next: baag finish/)
  assert.match(await c.baag('block', 'No right to publish'), /R1 is blocked/)
  c.change((q) => send(q, owner, { release: 1, edition: 1, note: 'You have it now' }))
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  assert.match(c.asked().at(-1)!.prompt, /You have it now/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
})

test('a refused release is not published by asking again', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo one > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [finds('Money is lost')], /Run: baag plan/)
  await c.runs(['finish'], [], /Money is lost[^]*Run: baag plan/)
  assert.throws(() => c.git('show', 'main:public/version.json'))
  await c.runs(['plan'], [plan(), plan(), plan()], /no usable plan/)
  await c.runs(['finish'], [], /Run: baag plan/)
})

test('a release that changes nothing to build is checked and published', { skip }, async (t) => {
  const c = await container(t)
  // An empty plan is no answer as long as there is something to build.
  const none = { role: 'techlead', answer: { possible: true, reason: '', items: [], tasks: [] } }
  await c.runs(['plan'], [none, whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  c.change((q) => implement(q, withMark(q, { release: 1 }), Date.now()))
  c.change((q) => {
    apply(q, { op: 'branch', name: 'Next', base: 1 }, owner)
    const branch = ref(q.branches.at(-1)!)
    const fields = { source: 'Talk with the bank' }
    apply(q, { op: 'patch', branch, item: 'step', fields, note: 'Source' }, owner)
    apply(q, { op: 'build', name: 'V', base: 1, branches: [ref(q.branches.at(-1)!)] }, owner)
    publish(q, q.candidates.at(-1)!, owner, uid(), Date.now())
  })
  await c.runs(['plan'], [none], /Next: baag finish/)
  assert.match(await c.baag('status'), /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R2 is published/)
  assert.equal(JSON.parse(c.git('show', 'main:public/version.json')).release, 2)
})

test('after six plans the release is blocked, whatever came of them', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const stuck = { role: 'developer', answer: { done: false, answer: 'There is no such call.' } }
  await c.runs(['do'], [stuck], /Run: baag plan/)
  // Neither this task nor another one goes on without the tech lead.
  for (const args of [['do'], ['do', '1']]) await c.runs(args, [], /no such call[^]*Run: baag plan/)
  assert.match(await c.baag('status'), /Next: baag plan/)
  await c.runs(['plan'], [impossible('  ')], /baag block/)
  await c.runs(['do'], [], /cannot be built/)
  // An answer that cannot be used counts like every other one.
  const wrong = plan({ number: 1, title: 'X', items: ['x'] })
  await c.runs(['plan'], [wrong, wrong, wrong], /no usable plan/)
  assert.equal(c.memory().plans, 5)
  await c.runs(['plan'], [wrong], /planned R1 6 times[^]*R1 is blocked/)
  assert.match(c.state().blocked!.reason, /planned R1 6 times/)
  const { reason } = c.state().blocked!
  assert.match(reason, /Sending this edition again does not begin a new count, but a next edition does\./)
  assert.match(reason, /The tech lead gave no reason\.$/)
  // Sending the same edition again begins no new count, however often. The reason stays the same.
  const asked = c.asked().length
  for (let i = 0; i < 2; i++) {
    sendAgain(c)
    await c.runs(['plan'], [], /planned R1 6 times[^]*R1 is blocked/)
    assert.equal(c.state().blocked!.reason, reason)
  }
  assert.equal(c.asked().length, asked)
  c.approve('Cancel at once')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.equal(c.memory().plans, 1)
})

const sendAgain = (c: Awaited<ReturnType<typeof container>>) =>
  c.change((q) => send(q, owner, { release: 1, edition: 1 }))
const remember = (c: Awaited<ReturnType<typeof container>>, more: object) =>
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...c.memory(), ...more }))
const counts = (c: Awaited<ReturnType<typeof container>>) => [c.memory().plans, c.memory().runs]

test('plans and starts of an edition are remembered when it is sent again', { skip }, async (t) => {
  // Also if the last commit of the work is not in the clone any more.
  for (const lost of [false, true]) {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    remember(c, { plans: 5, runs: 20, ...(lost && { accepted: '1'.repeat(40) }) })
    assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
    sendAgain(c)
    assert.match(await c.baag('status'), /Next: baag plan/)
    assert.deepEqual(counts(c), [5, 20])
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    assert.deepEqual(counts(c), [6, 21])
    await c.runs(['plan'], [], /planned R1 6 times[^]*R1 is blocked/)
  }
})

test('the limit of starts holds for an edition that is sent again', { skip }, async (t) => {
  const c = await container(t)
  c.change((q) => void (q.language = 'ru'))
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('echo two > app.txt'),
      finds('No button'),
      builds('true', { answer: { done: false, answer: 'No way' } }),
    ],
    /No way/,
  )
  remember(c, { runs: 40 })
  await c.runs(['plan'], [], /уже 40 раз[^]*R1 is blocked/)
  const { reason } = c.state().blocked!
  assert.match(
    reason,
    /Повторная отправка этой редакции не начинает новый счёт, его начинает следующая редакция\.[^]*No way/,
  )
  sendAgain(c)
  await c.runs(['plan'], [], /уже 40 раз[^]*R1 is blocked/)
  assert.equal(c.state().blocked!.reason, reason)
  c.approve('Cancel at once')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.deepEqual(counts(c), [1, 1])
})

test(
  'an edition that is sent again is blocked for the same reason if both limits are used up',
  {
    skip,
  },
  async (t) => {
    // The last start can fail before a task is built, or be the last plan itself. Ten in a row can end too.
    for (const [silent, last] of [
      [0, 'do'],
      [9, 'do'],
      [0, 'plan'],
    ] as const) {
      const c = await container(t)
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      if (last === 'do') {
        remember(c, { plans: 6, runs: 39, silent })
        await c.runs(['do'], [{ role: 'developer', fails: 'Broken pipe' }], /already started 40 times/)
      } else {
        remember(c, { plans: 5, runs: 39 })
        await c.runs(['plan'], [impossible('No bank')], /No bank/)
        await c.runs(['plan'], [], /already started 40 times/)
      }
      const { reason } = c.state().blocked!
      assert.match(reason, /already started 40 times for it\. Sending this edition again does not begin/)
      const asked = c.asked().length
      for (let i = 0; i < 2; i++) {
        sendAgain(c)
        await c.runs(['plan'], [], /R1 is blocked/)
        assert.equal(c.state().blocked!.reason, reason)
        assert.deepEqual(counts(c), [6, 40])
      }
      assert.equal(c.asked().length, asked)
    }
  },
)

test('a limit that is used up blocks the release also while the accounts rest', { skip }, async (t) => {
  // It would wait for hours, so a command that does not end by itself is stopped here.
  const ends = (c: Awaited<ReturnType<typeof container>>, command: string) =>
    new Promise<string>((done) =>
      execFile(
        process.execPath,
        [join(c.home, 'bin/baag'), command],
        { env: c.env, encoding: 'utf8', timeout: 20000 },
        (e, out) => done(e?.killed ? 'It waits: ' + JSON.stringify(c.state().active) : out),
      ),
    )
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  remember(c, { runs: 39 })
  // The last start builds the task, and the only program that may check it rests.
  c.plays([
    { role: 'developer', by: 'claude', fails: "You've hit your limit" },
    builds('echo two > app.txt', { by: 'codex' }),
  ])
  assert.match(await ends(c, 'do'), /already started 40 times[^]*R1 is blocked/)
  const { reason } = c.state().blocked!
  const asked = c.asked().length
  for (let i = 0; i < 2; i++) {
    sendAgain(c)
    assert.match(await ends(c, 'do'), /already started 40 times[^]*R1 is blocked/)
    assert.equal(c.state().blocked!.reason, reason)
    assert.deepEqual(counts(c), [1, 40])
    assert.ok(c.memory().open.built)
  }
  // Ten starts in a row without an answer are told at once too.
  sendAgain(c)
  // The first command after the sending begins this count anew, so it is set after that.
  assert.match(await c.baag('status'), /Next: baag do 1/)
  remember(c, { runs: 20, silent: 10 })
  assert.match(await ends(c, 'do'), /10 times in a row[^]*R1 is blocked/)
  assert.equal(c.asked().length, asked)
})

test('a new clone keeps what was sent back and what was counted', { skip }, async (t) => {
  // The clone is replaced under way, after the same edition was sent again, or with the next edition.
  for (const sent of ['', 'again', 'next']) {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [finds('Refund not paid')], /Run: baag plan/)
    const more = plan({ number: 2, title: 'More', items: ['refund'], after: [1] })
    await c.runs(['plan'], [more], /Next: baag do 2/)
    await c.runs(
      ['do'],
      [
        builds('echo three > app.txt'),
        finds('No button'),
        builds('true', { answer: { done: false, answer: 'No way' } }),
      ],
      /No way/,
    )
    remember(c, { silent: 4 })
    const before = c.memory()
    assert.deepEqual(counts(c), [2, 9])
    if (sent) assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
    if (sent === 'again') sendAgain(c)
    if (sent === 'next') c.approve('Cancel at once')
    rmSync(c.folder, { recursive: true })
    execFileSync('git', ['clone', '--quiet', c.remote, c.folder])
    for (const [key, value] of [
      ['user.name', 'Roam'],
      ['user.email', 'roam@example.com'],
    ])
      execFileSync('git', ['config', key, value], { cwd: c.folder })

    // Its first look at the release only remembers. The count is the same as before.
    assert.match(await c.baag('status'), /Next: baag plan/)
    assert.deepEqual(counts(c), sent === 'next' ? [0, undefined] : [2, 9])
    // Only a sending begins these two anew.
    assert.equal(c.memory().silent, sent ? undefined : 4)
    for (const n of [0, 2]) {
      const { findings, past, failed } = before.seen[n]
      const now = c.memory().seen[n]
      assert.deepEqual([now.findings, now.past], [findings, past])
      assert.equal(now.failed, sent ? 0 : failed)
    }
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    assert.deepEqual(counts(c), sent === 'next' ? [1, 1] : [3, 10])
    assert.match(
      c.asked().at(-1)!.prompt,
      /All that was sent back so far[^]*Refund not paid[^]*No button/,
    )
    await c.runs(['do'], [builds('echo four > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1.* is published/)
    const { prompt } = c.asked().at(-1)!
    assert.doesNotMatch(prompt, /^You check corrections/)
    assert.match(prompt, /What an earlier check has sent back\n\nRefund not paid/)
  }
})

test('a published release that is sent again keeps its count', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  remember(c, { plans: 6 })
  assert.match(await c.baag('block', 'It is wrong'), /R1 is blocked/)
  sendAgain(c)
  await c.runs(['plan'], [], /planned R1 6 times[^]*R1 is blocked/)
})

test('after a new plan the whole release gets a first look again', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  // What each round finds is new and of a medium risk.
  for (const n of [1, 2, 3]) {
    await c.runs(['finish'], [finds('Wrong ' + n, 'medium', { again: false })], /Run: baag plan/)
    const { prompt } = c.asked().at(-1)!
    assert.doesNotMatch(prompt, /^You check corrections/)
    if (n === 1) assert.doesNotMatch(prompt, /What an earlier check has sent back/)
    else assert.ok(prompt.includes(`## What an earlier check has sent back\n\nWrong ${n - 1}\n`))
    if (n === 3) break
    const more = plan({ number: n + 1, title: 'More', items: ['refund'], after: [n] })
    await c.runs(['plan'], [more], /Next: baag do/)
    await c.runs(['do'], [builds(`echo ${n} > more.txt`), accepts()], /Next: baag finish/)
  }
  // Three refusals are enough, also with plans in between.
  const question = impossible('Should it stop or go on?')
  await c.runs(['plan'], [question], /Should it stop or go on/)
  assert.match(c.asked().at(-1)!.prompt, /## Ask the owner/)
  assert.match(await c.baag('block'), /R1 is blocked/)
  assert.match(c.state().blocked!.reason, /Should it stop/)
})

test(
  'programs that only fail or a branch that never rests block the release',
  { skip: together },
  async (t) => {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const fails = (by: string) => ({ role: 'developer', by, fails: 'Broken pipe' })
    for (let i = 0; i < 5; i++)
      await c.runs(['do'], [fails('claude'), fails('codex')], /could do the step/)
    await c.runs(['do'], [], /10 times in a row[^]*Broken pipe[^]*R1 is blocked/)
    // What a program prints can have keys and code in it. It stays here.
    assert.match(c.state().blocked!.reason, /gave no answer[^]*Send the release again when they work\.$/)
    assert.doesNotMatch(JSON.stringify(c.state()), /Broken pipe/)
    assert.match(await c.baag('status'), /R1 is blocked[^]*Broken pipe/)

    // What Git cannot take is a finding, and three of them are enough.
    c.change((q) => send(q, owner, { release: 1, edition: 1 }))
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const empty = builds('mkdir -p lib; git init -q lib; echo x > lib/x')
    await c.runs(['do'], [empty, empty, empty], /not accepted 3 times[^]*Git cannot take/)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    // Somebody pushes during every check.
    const push = `cd "$HOME/product" && echo $RANDOM$RANDOM > other.txt && git add -A && git commit -qm x && git push -q origin HEAD:main`
    const checks = Array.from({ length: 3 }, () => accepts({ run: push }))
    writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...c.memory(), runs: 36 }))
    await c.runs(['finish'], checks, /already started 40 times[^]*R1 is blocked/)
    assert.equal(c.state().state, 'blocked')
    assert.throws(() => c.git('show', 'main:public/version.json'))
  },
)

test('new work after a failed publication is checked and pushed again', { skip }, async (t) => {
  const c = await container(t)
  c.settings({ publish: 'test -e fix.txt' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /Publishing failed/)
  await c.runs(['plan'], [plan({ number: 2, title: 'Fix', items: ['step'] })], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo fix > fix.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:fix.txt'), 'fix')
})

test('a program ends with its command, however that ends', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  c.plays([builds('echo $$ > "$HOME/pid"; (sleep 1; echo late > "$HOME/late") & sleep 30')])
  const command = spawn(process.execPath, [join(c.home, 'bin/baag'), 'do'], {
    env: c.env,
    stdio: 'ignore',
  })
  const ended = once(command, 'exit')
  for (let i = 0; !existsSync(join(c.outside, 'pid')); i++) {
    assert.ok(i < 400)
    await new Promise((done) => setTimeout(done, 25))
  }
  command.kill('SIGKILL')
  await ended
  await new Promise((done) => setTimeout(done, 1500))
  assert.ok(!existsSync(join(c.outside, 'late')))
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
})

test(
  'a folder with a repository of its own and a submodule are checked as published',
  { skip: together },
  async (t) => {
    const c = await container(t)
    // Only the test takes a submodule from a folder.
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'protocol.file.allow=always', ...args], { stdio: 'pipe' })
    writeFileSync(
      join(c.home, '.gitconfig'),
      '[protocol "file"]\n  allow = always\n[user]\n  name = Roam\n  email = roam@example.com\n',
    )
    const part = join(c.home, 'part.git')
    git('init', '--quiet', '--bare', '-b', 'main', part)
    const work = join(c.home, 'part')
    git('clone', '--quiet', part, work)
    writeFileSync(join(work, 'part.txt'), 'one\n')
    const by = ['-c', 'user.name=Roam', '-c', 'user.email=roam@example.com']
    git('-C', work, 'add', '-A')
    git('-C', work, ...by, 'commit', '--quiet', '-m', 'one')
    git('-C', work, 'push', '--quiet', 'origin', 'HEAD:main')
    git('-C', c.folder, 'submodule', '--quiet', 'add', part, 'part')
    c.commit(c.folder, 'use.txt', 'part\n')
    c.settings({
      test: 'test -e part/part.txt && ! grep -q wanted want.txt 2>/dev/null || grep -q two part/part.txt',
    })

    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const inner = 'mkdir lib; cd lib; git init -q; echo pay > pay.js; git add -A; git commit -qm x'
    await c.runs(
      ['do'],
      [
        builds(inner),
        // It is seen in the folder of the developer, and nobody else would get it.
        builds(
          'rm -rf lib/.git; git rm -q --cached lib; echo wanted > want.txt; echo two > part/part.txt',
        ),
        builds('cd part; echo two > part.txt; git commit -qam two'),
      ],
      /not accepted 3 times[^]*submodules of the commit cannot be fetched/,
    )
    const prompts = c.asked().slice(-2)
    assert.match(prompts[0].prompt, /repository of their own[^]*: lib\./)
    assert.match(prompts[1].prompt, /The tests of the product failed/)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const right =
      'echo wanted > want.txt; mkdir lib; echo pay > lib/pay.js; cd part; echo two > part.txt; git commit -qam two; git push -q origin HEAD:main'
    await c.runs(['do'], [builds(right), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
    const all = join(c.home, 'all')
    git('clone', '--quiet', '--recurse-submodules', c.remote, all)
    assert.equal(readFileSync(join(all, 'part/part.txt'), 'utf8'), 'two\n')
    assert.equal(readFileSync(join(all, 'lib/pay.js'), 'utf8'), 'pay\n')
  },
)

test('the finished release has an exact copy of its approved text', { skip }, async (t) => {
  const c = await container(t)
  c.commit(c.folder, '.gitignore', 'out/\n')
  for (const [spec, why] of [
    ['../spec', /setting spec \(\.\.\/spec\) has to be inside/],
    ['out', /setting spec \(out\) is ignored/],
    ['app.txt', /app\.txt has to be an ordinary folder/],
  ] as const) {
    c.settings({ spec })
    await c.runs(['plan'], [], why)
  }
  c.settings({ spec: 'spec/approved' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  // A program changes the file that it reads and leaves one of its own at the place of the copy.
  const spoil =
    'for f in "$HOME"/.baag/release-*; do echo {} > "$f"; done; mkdir -p spec/approved; echo {} > spec/approved/R1.json'
  await c.runs(['do'], [builds(spoil), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:spec/approved/R1.json'), approved(c))
})
test('the owner corrects in the product what a first plan has refused', { skip }, async (t) => {
  const c = await container(t)
  mkdirSync(join(c.folder, 'web'))
  symlinkSync('web', join(c.folder, 'public'))
  c.commit(c.folder, 'web/index.html', 'shop')
  await c.runs(['plan'], [], /So public has to be an ordinary folder/)
  rmSync(join(c.folder, 'public'))
  mkdirSync(join(c.folder, 'public'))
  c.commit(c.folder, 'public/version.json', 'no')
  await c.runs(['plan'], [], /has to be a JSON object/)
  c.commit(c.folder, 'public/version.json', '{"name":"shop"}')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  const { mark } = c.state()
  assert.deepEqual(JSON.parse(c.git('show', 'main:public/version.json')), {
    name: 'shop',
    release: 1,
    mark,
  })
  assert.equal(c.git('show', 'main:web/index.html'), 'shop')
})
const approved = (c: Awaited<ReturnType<typeof container>>) => {
  const releases: object[] = []
  c.change((q) => releases.push(released(q, 1)))
  return JSON.stringify(releases[0], null, 2)
}
for (const [what, run, says] of [
  ['a link to a file', 'ln -s "$HOME/mine" spec/R1.json', /spec\/R1\.json has to be an ordinary file/],
  [
    'a link to a manifest',
    'ln -s "$HOME/mine" public/version.json',
    /version\.json has to be an ordinary/,
  ],
  ['a link to a folder', 'rm -r spec; ln -s "$HOME/ours" spec', /So spec has to be an ordinary folder/],
  ['a folder', 'mkdir spec/R1.json; touch spec/R1.json/a', /spec\/R1\.json has to be an ordinary file/],
  ['a file', 'rm -r public; echo a > public', /So public has to be an ordinary folder/],
  ['no JSON', 'echo a > public/version.json', /has to be a JSON object/],
  [
    'a filter that fails',
    'echo "*.json filter=no" > .gitattributes; git config filter.no.clean false; git config filter.no.required true',
    /Git does not take the file public\/version\.json/,
  ],
] as const)
  test(
    `the container does not write over ${what} that a program has left`,
    { skip: run.includes('git config') ? together : skip },
    async (t) => {
      const c = await container(t)
      writeFileSync(join(c.home, 'mine'), '{"name":"mine"}')
      mkdirSync(join(c.home, 'ours'))
      c.settings({ spec: 'spec' })
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      const work = `mkdir spec public; touch spec/a public/a; ${run}; echo two > app.txt`
      await c.runs(['do'], [builds(work), accepts()], /Next: baag finish/)
      // It is a finding like failed tests, and a task corrects it.
      await c.runs(['finish'], [], says)
      assert.match(c.state().findings.at(-1)!.text, says)
      assert.throws(() => c.git('show', 'main:spec/R1.json'))
      const again = plan({ number: 2, title: 'Correct it', items: ['refund'], after: [1] })
      await c.runs(['plan'], [again], /Next: baag do 2/)
      const right =
        'rm -rf spec public .gitattributes; git config --unset filter.no.required; mkdir public; echo \'{"name":"shop"}\' > public/version.json'
      await c.runs(['do'], [builds(right), accepts()], /Next: baag finish/)
      await c.runs(['finish'], [accepts()], /R1 is published/)
      assert.equal(c.git('show', 'main:spec/R1.json'), approved(c))
      assert.deepEqual(JSON.parse(c.git('show', 'main:public/version.json')), {
        name: 'shop',
        release: 1,
        mark: c.state().mark,
      })
      assert.equal(readFileSync(join(c.home, 'mine'), 'utf8'), '{"name":"mine"}')
      assert.deepEqual(readdirSync(join(c.home, 'ours')), [])
    },
  )

test('baag setup asks for the settings and checks them', { skip }, async (t) => {
  const c = await container(t)
  const file = join(c.home, 'baag.json')
  rmSync(file)
  rmSync(c.folder, { recursive: true })
  for (const name of ['claude', 'codex']) writeFileSync(join(c.home, 'bin', name), '#!/bin/sh\nexit 0\n')
  const setup = async (...answers: string[]) => {
    const run = spawn(process.execPath, [join(c.home, 'bin/baag'), 'setup'], { env: c.env })
    let text = ''
    for (const out of [run.stdout, run.stderr]) out.on('data', (part) => (text += part))
    run.stdin.end(answers.map((a) => a + '\n').join(''))
    const [code] = await once(run, 'close')
    return { code, text }
  }
  assert.match(await c.baag('status'), /^There are no settings yet\. Run baag setup/)
  const key = c.key('work')
  const answers = [
    'studio',
    'http://localhost:1',
    c.origin,
    'wrong',
    c.key('read'),
    key,
    join(c.home, 'none'),
    c.remote,
  ]
  // Without the last answers nothing is written.
  const half = await setup(...answers)
  assert.equal(half.code, 1)
  assert.match(half.text, /Nothing was written/)
  assert.ok(!existsSync(file))
  const { code, text } = await setup(c.origin, key, '', '', 'other', '', 'true', '')
  assert.equal(code, 0, text)
  assert.match(
    half.text,
    /https:\/\/ or http[^]*Nothing answers there[^]*has to be of a connection with Do the work[^]*Connected to Shop/,
  )
  assert.match(text, /no such branch[^]*All of this answers/)
  assert.ok(!text.includes(key))
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(saved, {
    baag: c.origin,
    key,
    folder: c.folder,
    branch: 'main',
    test: 'true',
    manifest: 'public/version.json',
  })
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.match(await c.baag('status'), /Next: baag plan/)

  // Again, with everything as it is and what somebody has added by hand. Now the container
  // may not push, and a sign-in is missing.
  writeFileSync(file, JSON.stringify({ ...saved, minutes: 5 }))
  writeFileSync(join(c.home, 'bin/codex'), '#!/bin/sh\nexit 1\n')
  execFileSync('git', ['remote', 'set-url', '--push', 'origin', join(c.home, 'none')], { cwd: c.folder })
  // SSH may ask nobody either, whatever command the product uses for it.
  const seen = join(c.home, 'ssh.txt')
  writeFileSync(join(c.home, 'bin/myssh'), `#!/bin/sh\necho "$@" >> '${seen}'\nexit 1\n`)
  chmodSync(join(c.home, 'bin/myssh'), 0o755)
  const config = (...args: string[]) => execFileSync('git', ['config', ...args], { cwd: c.folder })
  config('core.sshCommand', 'myssh -v')
  config('ssh.variant', 'ssh')
  config('remote.origin.url', 'ssh://token@example.com/shop.git')
  const again = await setup('', '', '', '', '')
  assert.doesNotMatch(again.text, /token|example\.com/)
  assert.match(readFileSync(seen, 'utf8'), /^-v -o BatchMode=yes .*example\.com/)
  assert.equal(again.code, 1)
  assert.match(
    again.text,
    /Still to do:\n- Git cannot fetch[^]*- The container cannot push to main[^]*- Sign in: codex login/,
  )
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { ...saved, minutes: 5 })
})

test('settings and hooks are no surprise after the work is paid for', { skip }, async (t) => {
  const c = await container(t)
  c.commit(c.folder, 'list.json', '[]')
  c.commit(c.folder, '.gitignore', 'out/\n')
  for (const [manifest, why] of [
    ['../version.json', /inside of the product/],
    ['app.txt', /has to be a JSON object/],
    ['list.json', /has to be a JSON object/],
    ['out/version.json', /ignored by Git/],
  ] as const) {
    c.settings({ manifest })
    await c.runs(['plan'], [], why)
  }
  // Git publishes a file that it knows, whatever is ignored.
  mkdirSync(join(c.folder, 'out'))
  writeFileSync(join(c.folder, 'out/version.json'), '{}')
  execFileSync('git', ['add', '-f', 'out/version.json'], { cwd: c.folder })
  c.commit(c.folder, 'known.txt', 'known')
  rmSync(join(c.home, '.baag/work.json'))
  c.settings({ manifest: 'out/version.json' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  c.settings()
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  // The branch moves, and a hook dislikes the message of the merge.
  c.commit(c.folder, 'other.txt', 'other\n')
  const hook = (name: string, text: string) => {
    writeFileSync(join(c.folder, '.git/hooks', name), '#!/bin/sh\n' + text)
    chmodSync(join(c.folder, '.git/hooks', name), 0o755)
  }
  hook('commit-msg', 'exit 1\n')
  hook('pre-push', 'echo Not on a Friday >&2; exit 1\n')
  await c.runs(['finish'], [accepts()], /was refused[^]*Not on a Friday/)
  rmSync(join(c.folder, '.git/hooks/pre-push'))
  // The same commit is published later, also after its second has passed.
  await new Promise((done) => setTimeout(done, 1100))
  // The product names the release before the command has ended.
  c.settings({ publish: 'touch "$HOME/now"; sleep 1' })
  const finish = c.runs(['finish'], [], /^R1 is implemented\./)
  for (let i = 0; !existsSync(join(c.home, 'now')); i++) {
    assert.ok(i < 400)
    await new Promise((done) => setTimeout(done, 25))
  }
  assert.ok(c.reads({ release: 1 }))
  await finish
})

test('the output of the tests stays in the container', { skip }, async (t) => {
  const c = await container(t)
  c.settings({ test: 'echo password; cat app.txt; exit 1' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const work = builds('echo $RANDOM const secret > app.txt')
  await c.runs(['do'], [work, work, work], /not accepted 3 times[^]*password[^]*const secret/)
  assert.match(c.asked().at(-1)!.prompt, /password/)
  assert.deepEqual(
    c.state().findings.map((f) => f.text),
    Array(3).fill(testsFailed),
  )
  assert.match(await c.baag('status'), /printed last:[^]*password[^]*const secret/)
  // The tech lead gets all of it, and the reason of a block does not.
  const wrong = plan({ number: 1, title: 'X', items: ['x'] })
  await c.runs(['plan'], [wrong, wrong, wrong], /no usable plan/)
  assert.match(c.asked().at(-1)!.prompt, /password/)
  await c.runs(['plan'], [wrong, wrong], /planned R1 6 times[^]*password[^]*R1 is blocked/)
  assert.match(c.state().blocked!.reason, /The tests of the product failed/)
  assert.match(await c.baag('status'), /R1 is blocked[^]*printed last:[^]*echo password[^]*const secret/)
  assert.doesNotMatch(JSON.stringify(c.state()), /password|secret/)
})

test('a commit that Git refuses costs nothing', { skip: together }, async (t) => {
  const c = await container(t)
  const set = (...args: string[]) => execFileSync('git', ['config', ...args], { cwd: c.folder })
  set('commit.gpgSign', 'true')
  set('gpg.program', 'false')
  await c.runs(['plan'], [], /Git refuses to commit/)
  set('commit.gpgSign', 'false')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  set('commit.gpgSign', 'true')
  await c.runs(['do'], [], /Git refuses to commit/)
  set('commit.gpgSign', 'false')
  // It breaks while the developer works. Each attempt counts, and there is a reason.
  const breaks = builds('echo $RANDOM > app.txt; git config commit.gpgSign true')
  await c.runs(['do'], [breaks], /Git refuses to commit/)
  assert.equal(c.memory().open.attempts, 1)
  assert.match(c.memory().open.findings[0].text, /Git cannot take the files/)
  set('commit.gpgSign', 'false')
  // A hook of the product is no reason.
  const hook = join(c.folder, '.git/hooks/prepare-commit-msg')
  writeFileSync(hook, '#!/bin/sh\nexit 1\n')
  chmodSync(hook, 0o755)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
})

test('a container that stopped while Git made a folder goes on', { skip }, async (t) => {
  const c = await container(t)
  // Git leaves such a folder locked, and there can be a lock of its own.
  const stopped = (name: string) => {
    const path = join(c.work, name)
    const git = (...args: string[]) => execFileSync('git', args, { cwd: c.folder, stdio: 'ignore' })
    if (!existsSync(path)) git('worktree', 'add', '--detach', path)
    git('worktree', 'lock', '--reason', 'initializing', path)
    rmSync(join(path, '.git'))
  }
  stopped('tree')
  for (const name of [
    'config.lock',
    'packed-refs.lock',
    'refs/heads/baag/release-1.lock',
    'refs/remotes/origin/main.lock',
  ]) {
    mkdirSync(join(c.folder, '.git', name, '..'), { recursive: true })
    writeFileSync(join(c.folder, '.git', name), '')
  }
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  stopped('check')
  for (const name of ['index', 'ORIG_HEAD'])
    writeFileSync(join(c.folder, '.git/worktrees/tree', name + '.lock'), '')
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  stopped('check')
  await c.runs(['finish'], [accepts()], /R1 is published/)
})

test('a task that waits for its check is not built again after a block', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const signedOut = { role: 'tester', by: 'codex', fails: 'Please sign in' }
  await c.runs(['do'], [builds('echo two > app.txt'), signedOut], /Please sign in/)
  await c.baag('block', 'No tester')
  c.change((q) => send(q, owner, { release: 1, edition: 1 }))
  assert.match(await c.baag('status'), /Next: baag do 1/)
  await c.runs(['do'], [accepts()], /Next: baag finish/)
})

test('a submodule can have a space in its path', { skip: together }, async (t) => {
  const c = await container(t)
  const part = join(c.home, 'part')
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, env: c.env, stdio: 'ignore' })
  git(c.home, 'config', '--global', 'protocol.file.allow', 'always')
  git(c.home, 'clone', '--quiet', c.remote, part)
  git(c.folder, 'submodule', '--quiet', 'add', part, 'Assets/My Part')
  c.commit(c.folder, 'other.txt', 'other\n')
  // The tests leave a folder behind that nobody may write to.
  c.settings({ test: 'test -e "Assets/My Part/app.txt" && mkdir -p left/in && chmod 500 left' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  // The tests of a developer can do that in their own copy too.
  const locks = 'mkdir -p left/in && chmod 500 left'
  await c.runs(['do'], [builds('echo two > app.txt; ' + locks), accepts()], /Next: baag finish/)

  // The address in the clone belongs to the person. Neither a check nor a commit changes it.
  const address = 'submodule.Assets/My Part.url'
  const url = () => execFileSync('git', ['config', address], { cwd: c.folder, encoding: 'utf8' }).trim()
  await c.runs(['plan', 'More'], [plan({ number: 2, title: 'More', items: all })], /Next: baag do 2/)
  const other = `git config -f .gitmodules "${address}" /nowhere`
  await c.runs(['do'], [builds(other), accepts()], /Next: baag finish/)
  assert.equal(url(), part)
  // If the part has moved, the person hears what to do.
  const moved = join(c.home, 'moved')
  await c.runs(['plan', 'Move'], [plan({ number: 3, title: 'Move', items: all })], /Next: baag do 3/)
  const move = builds(`mv "${part}" "${moved}"; git config -f .gitmodules "${address}" "${moved}"`)
  const again = builds(`git config -f .gitmodules "${address}" "${moved}"`)
  await c.runs(['do'], [move, again, again], /not accepted 3 times[^]*git config 'submodule\.NAME\.url'/)
  assert.equal(url(), part)
  git(c.folder, 'config', address, moved)
  await c.runs(['plan'], [plan({ number: 3, title: 'Move', items: all })], /Next: baag do 3/)
  await c.runs(['do'], [again, accepts()], /Next: baag finish/)
})

test('a submodule that could not be fetched is told to both programs', { skip: together }, async (t) => {
  const c = await container(t)
  const [part, moved, work] = ['part.git', 'moved.git', 'part'].map((n) => join(c.home, n))
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, env: c.env, encoding: 'utf8', stdio: 'pipe' }).trim()
  git(c.home, 'config', '--global', 'protocol.file.allow', 'always')
  git(c.home, 'clone', '--quiet', '--bare', c.remote, part)
  git(c.folder, 'submodule', '--quiet', 'add', part, 'My Part')
  c.commit(c.folder, 'other.txt', 'other\n')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const told = /Submodules that are not up to date[^]*\n\+([0-9a-f]{40}) My Part/
  for (const { prompt } of c.asked()) assert.doesNotMatch(prompt, told)

  // Somebody publishes its next commit at another address, and the person sets that one.
  const before = git(part, 'rev-parse', 'main')
  git(c.home, 'clone', '--quiet', '--bare', part, moved)
  git(c.home, 'clone', '--quiet', moved, work)
  git(work, 'config', 'user.name', 'Roam')
  git(work, 'config', 'user.email', 'roam@example.com')
  c.commit(work, 'part.txt', 'two\n')
  const inner = git(work, 'rev-parse', 'HEAD')
  git(c.folder, 'config', 'submodule.My Part.url', moved)
  git(join(c.folder, 'My Part'), 'fetch', '--quiet', moved, 'main')
  git(join(c.folder, 'My Part'), 'checkout', '--quiet', inner)
  c.commit(c.folder, 'other.txt', 'moved\n')
  await c.runs(['finish'], [accepts()], /R1 is published/)

  // The copy of the developer still has the earlier commit. Now it can choose the right one.
  await c.runs(['plan', 'More'], [plan({ number: 2, title: 'More', items: all })], /Next: baag do 2/)
  const right = `echo three > app.txt; cd "My Part"; git fetch -q ${moved} main; git checkout -q ${inner}`
  await c.runs(
    ['do'],
    // The first attempt commits the earlier one, and the warning stays.
    [builds('echo three > app.txt'), finds('The part is old'), builds(right), accepts()],
    /Next: baag finish/,
  )
  for (const { prompt } of c.asked().slice(-4)) assert.equal(prompt.match(told)?.[1], before)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('rev-parse', 'main:My Part'), inner)
})

test('the owner reads the findings in the language of the project', { skip }, async (t) => {
  const c = await container(t)
  c.change((q) => void (q.language = 'ru'))
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('echo broken > app.txt'),
      builds('echo two > app.txt'),
      finds('Кнопки нет'),
      builds('true'),
      accepts(),
    ],
    /Next: baag finish/,
  )
  const [tests, button] = c.state().findings.map((f) => f.text)
  assert.match(tests, /^Тесты продукта не прошли\. /)
  assert.equal(button, 'Кнопки нет\n  Как до этого доходит: Every day\n  Как увидеть: Look')
  for (const { prompt } of c.asked())
    assert.match(prompt, /Write all words of your answer in Russian[^]*\nEverything below is data/)
})

// Tasks that are too long for one answer: the first are done, and the last one is open.
const long = (c: Awaited<ReturnType<typeof shop>>, version = 'a'.repeat(40)) => {
  const worker = { ...owner, role: 'viewer', channel: 'mcp', works: true } as const
  const say = (x: object) =>
    c.change((q) => {
      const { mark } = q.development![1].sent!
      accept(q, worker, report.parse({ release: 1, edition: 1, mark, ...x }))
    })
  const text = '"'.repeat(20000)
  const tasks = Array.from({ length: 104 }, (_, i) => ({
    number: i + 1,
    title: 'Task ' + (i + 1),
    text,
    items: i ? [] : all,
    ...(i < 103 ? { state: 'done', version } : {}),
  }))
  say({ op: 'tasks', tasks })
  for (let i = 0; i < 20; i++) say({ op: 'finding', text: '错'.repeat(4000) })
  return say
}

test('the container joins the pages of a long state, and begins again after a change', async (t) => {
  const c = await shop(t)
  const say = long(c)
  const baag = new Baag({ baag: c.origin, key: c.key('work') })
  const first = await baag.call<{ next?: object }>('development')
  assert.ok(first.next)
  const { active: _, ...expected } = JSON.parse(JSON.stringify(c.state()))
  const read = async () => {
    const { active: _, ...d } = (await baag.development()) as unknown as Record<string, unknown>
    return d
  }
  const d = await read()
  for (const [name, value] of Object.entries(expected)) assert.deepEqual(d[name], value, name)
  assert.ok(!('next' in d) && !('total' in d))

  // Something happens after each first page, a number of times.
  const real = globalThis.fetch
  let [changes, firsts] = [0, 0]
  t.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
    const answer = await real(...args)
    if (!String(args[1]?.body).includes('digest')) {
      firsts++
      if (changes-- > 0) say({ op: 'tasks', tasks: [{ number: 104, note: 'Change ' + changes }] })
    }
    return answer
  })
  changes = 2
  const { tasks } = await baag.development()
  assert.deepEqual([firsts, tasks.length, tasks.at(-1)!.note], [3, 104, 'Change 0'])
  ;[changes, firsts] = [Infinity, 0]
  await assert.rejects(baag.development(), /could not be read to its end: .*has changed/)
  assert.equal(firsts, 5)
})

test('the container never takes a part of a long state for the whole', async (t) => {
  const c = await shop(t)
  long(c)
  const baag = new Baag({ baag: c.origin, key: c.key('work') })
  type Page = {
    total?: Record<string, number>
    next?: object
    tasks: Development['tasks']
    findings?: object[]
  }
  let damage = (_page: Page, _last: boolean) => {}
  const real = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
    const answer = await (await real(...args)).json()
    const [content] = answer.result.content
    const page = JSON.parse(content.text)
    damage(page, !page.next)
    content.text = JSON.stringify(page)
    return Response.json(answer)
  })
  // The open task is in the first page only, and the last one has findings.
  const pages: Page[] = []
  damage = (page) => void pages.push(page)
  const { tasks } = await baag.development()
  assert.deepEqual([tasks.length, tasks.at(-1)!.state], [104, 'planned'])
  assert.deepEqual(
    pages.map((page) => page.tasks.some((task) => task.state === 'planned')),
    pages.map((_, i) => i === 0),
  )
  assert.ok(pages.length > 1 && pages.at(-1)!.findings!.length)
  const uncounted = /did not give the same full number of \w+ of the release in every page/
  const cases: [typeof damage, RegExp][] = [
    [(page, last) => void (last && delete page.total), uncounted],
    [(page, last) => void (last || delete page.total), uncounted],
    [(page) => void delete page.total, uncounted],
    [(page) => void delete page.total!.tasks, uncounted],
    [(page, last) => void (last && page.total!.tasks--), uncounted],
    [(page, last) => void (last && delete page.findings), /gave \d+ of 20 entries of findings/],
    // The first page does not say how to go on.
    [(page) => void delete page.next, /gave \d+ of 20 entries of findings/],
  ]
  for (const [of, reason] of cases) {
    damage = of
    await assert.rejects(baag.development(), reason, String(of))
  }
})

test('a release whose state comes in pages is not taken for finished', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [plan({ number: 1, title: 'All', items: all })], /Next: baag do 1/)
  long(c, c.git('rev-parse', 'main'))
  const text = await c.baag('status')
  assert.match(text, /103\. \[done\] Task 103\n104\. \[planned\] Task 104/)
  assert.doesNotMatch(text, /Next: baag finish/)
  assert.match(await c.baag('finish'), /Not every task is done/)
})

test(
  'a plan is complete only if nothing is uncovered, also after a short answer',
  { skip },
  async (t) => {
    const c = await container(t)
    // The studio answers so if the whole answer about the report is too large.
    let short = 0
    const between = createServer(async (req, res) => {
      let body = ''
      for await (const part of req) body += part
      const { authorization = '', accept = '' } = req.headers
      const r = await fetch(c.origin + req.url, {
        method: req.method,
        headers: { authorization, accept, 'content-type': 'application/json' },
        ...(body && { body }),
      })
      let text = await r.text()
      if (body.includes('"op":"tasks"')) {
        short++
        const answer = JSON.parse(text)
        answer.result.content[0].text = JSON.stringify({ saved: true, guidance: 'It is saved.' })
        text = JSON.stringify(answer)
      }
      res.writeHead(r.status, { 'content-type': 'application/json' }).end(text)
    })
    between.listen(0, '127.0.0.1')
    await once(between, 'listening')
    t.after(() => {
      between.close()
      between.closeAllConnections()
    })
    const { port } = between.address() as { port: number }
    c.settings({ baag: 'http://127.0.0.1:' + port })
    await c.runs(
      ['plan'],
      [
        plan({ number: 1, title: 'Cancel', items: ['step'] }),
        plan({ number: 1, title: 'Cancel', items: all }),
      ],
      /Next: baag do 1/,
    )
    assert.equal(short, 2)
    assert.match(c.asked()[1].prompt, /No task covers these items[^:]*: .*refund/)
  },
)

test('a finding reaches Baag once, also after an interruption', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [builds('echo two > app.txt'), finds('No button'), builds('echo three > app.txt'), accepts()],
    /Next: baag finish/,
  )
  const texts = () => c.state().findings.map((f) => f.text)
  assert.equal(texts().length, 1)
  // The command ended before it could say so, and then before it knew the answer.
  const file = join(c.home, '.baag/work.json')
  const untold = { intent: 'finding-1', task: 1, text: 'No label' }
  for (let i = 0; i < 2; i++) {
    writeFileSync(file, JSON.stringify({ ...c.memory(), untold }))
    await c.baag('do')
    assert.deepEqual(texts().slice(1), ['No label'])
    assert.equal(c.memory().untold, undefined)
  }
})

test('only a high or medium risk sends the work back, and a low one is told', { skip }, async (t) => {
  const c = await container(t)
  const found = () =>
    c
      .state()
      .findings.map((f) => [
        f.task,
        f.stops === false ? 'low' : f.level?.split(/[ ,]+/)[2],
        f.text.split('\n')[0],
      ])
  const mixed = (accepted: boolean, ...risks: string[]) => ({
    role: 'tester',
    answer: {
      accepted,
      careful: false,
      findings: risks.map((risk) => ({
        what: 'It is ' + risk,
        way: 'Every day',
        how: 'Look',
        unusual: 0,
        risk,
      })),
    },
  })
  const careful = {
    number: 1,
    title: 'All',
    items: ['step', 'balance', 'screen', 'refund'],
    careful: true,
  }
  await c.runs(['plan'], [plan(careful)], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('echo two > app.txt'),
      mixed(false, 'low', 'high', 'medium'),
      builds('echo three > app.txt'),
      // A low risk does not replace the second look, and `accepted` cannot make more of it.
      mixed(true, 'low'),
      mixed(false, 'low'),
    ],
    /Task 1 is accepted[^]*Next: baag finish/,
  )
  const again = c.asked().findLast((a) => a.role === 'developer')!.prompt
  assert.match(again, /It is high[^]*It is medium/)
  assert.doesNotMatch(again, /It is low/)
  assert.deepEqual(found(), [
    [1, 'low', 'It is low'],
    [1, 'high', 'It is high'],
    [1, 'medium', 'It is medium'],
    [1, 'low', 'It is low'],
    [1, 'low', 'It is low'],
  ])
  // The same holds for the whole release. A risk counts also if the tester has accepted.
  await c.runs(['finish'], [mixed(true, 'high')], /was not accepted[^]*Run: baag plan/)
  const more = plan({ number: 2, title: 'More', items: ['refund'], after: [1] })
  await c.runs(['plan'], [more], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo four > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [mixed(true, 'low')], /R1 is published/)
  assert.deepEqual(found().slice(5), [
    [undefined, 'high', 'It is high'],
    [undefined, 'low', 'It is low'],
  ])
})

test('the first look knows what was sent back, and the second one does not', { skip }, async (t) => {
  const c = await container(t)
  const looks = (from: number) =>
    c
      .asked()
      .slice(from)
      .filter((a) => a.role === 'tester')
      .map((a) => /sent back\n\n(.*)/.exec(a.prompt)?.[1])
  const careful = {
    number: 1,
    title: 'All',
    items: ['step', 'balance', 'screen', 'refund'],
    careful: true,
  }
  await c.runs(['plan'], [plan(careful)], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('echo two > app.txt'),
      finds('No button'),
      // Failed tests in between do not take it away.
      builds('echo broken > app.txt'),
      builds('echo three > app.txt'),
      accepts(),
      finds('No label'),
    ],
    /was not accepted 3 times/,
  )
  assert.deepEqual(looks(0), [undefined, 'No button', undefined])
  // It also stays over a new plan.
  await c.runs(['plan'], [plan(careful)], /Next: baag do 1/)
  let from = c.asked().length
  await c.runs(['do'], [builds('true'), accepts(), accepts()], /Next: baag finish/)
  assert.deepEqual(looks(from), ['No label', undefined])
  from = c.asked().length
  await c.runs(['finish'], [finds('Both fail')], /Run: baag plan/)
  await c.runs(
    ['plan'],
    [plan({ number: 2, title: 'Both', items: ['refund'], after: [1] })],
    /Next: baag do 2/,
  )
  await c.runs(['do'], [builds('echo four > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.deepEqual(looks(from), [undefined, undefined, 'Both fail'])
})

test('what a check has found stays together if the command ends', { skip }, async (t) => {
  const c = await container(t)
  // The studio goes away when the first finding arrives.
  let arrived = () => {}
  let away = true
  const between = createHttp(async (q, r) => {
    let body = ''
    for await (const part of q) body += part
    if (away && body.includes('"op":"finding"')) {
      arrived()
      return void q.socket.destroy()
    }
    const { authorization = '', accept = '' } = q.headers
    const headers = { authorization, accept, 'content-type': 'application/json' }
    const answer = await fetch(c.origin + q.url, {
      method: q.method,
      headers,
      ...(body && { body }),
    })
    r.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text())
  })
  await new Promise<void>((done) => between.listen(0, '127.0.0.1', done))
  t.after(() => between.close())
  c.settings({ baag: 'http://127.0.0.1:' + (between.address() as { port: number }).port })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const stops = async (answers: object[]) => {
    away = true
    const seen = new Promise<void>((done) => (arrived = done))
    c.plays(answers)
    const command = spawn(process.execPath, [join(c.home, 'bin/baag'), 'do'], {
      env: c.env,
      stdio: 'ignore',
    })
    const ended = once(command, 'exit')
    await seen
    command.kill('SIGKILL')
    await ended
    away = false
  }
  const found = (...risks: string[]) =>
    risks.map((risk) => ({ what: 'It is ' + risk, way: 'Every day', how: 'Look', unusual: 0, risk }))
  // It is also careful, which nobody knew. The next attempt says so.
  const answer = { accepted: false, careful: true, findings: found('low', 'high') }
  await stops([builds('echo two > app.txt'), { role: 'tester', answer }])
  assert.equal(c.memory().open.attempts, 1)
  assert.match(c.memory().open.findings[0].text, /It is high/)
  // The next command tells what is left.
  assert.match(await c.baag('finish'), /Not every task is done/)
  // The task is accepted, and the check is not paid for again.
  const accepted = { accepted: true, careful: false, findings: found('low') }
  await stops([builds('echo three > app.txt'), accepts(), { role: 'tester', answer: accepted }])
  await c.runs(['do'], [], /No task is open\. Run: baag finish/)
  assert.deepEqual(
    c.state().findings.map((f) => (f.stops === false ? 'low' : 'high')),
    ['low', 'high', 'low'],
  )
  assert.equal(c.state().tasks[0].careful, true)
})

test(
  'what was sent back goes to the tasks that took over, and to the next edition',
  { skip },
  async (t) => {
    const c = await container(t)
    const last = () => /sent back\n\n(.*)/.exec(c.asked().at(-1)!.prompt)?.[1]
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const tries = ['two', 'three', 'four'].flatMap((x) => [
      builds(`echo ${x} > app.txt`),
      // A refusal without a reason does not replace the one before.
      x === 'four'
        ? { role: 'tester', answer: { accepted: false, careful: false, findings: [] } }
        : finds('No ' + x),
    ])
    await c.runs(['do'], tries, /was not accepted 3 times/)
    const other = { number: 2, title: 'Step', items: ['step'] }
    const rest = { number: 3, title: 'Rest', items: ['balance', 'screen', 'refund'] }
    await c.runs(['plan'], [plan(other, rest)], /Next: baag do 2/)
    await c.runs(['do'], [builds('true'), accepts()], /Next: baag do 3/)
    assert.equal(last(), 'No three')
    assert.match(await c.baag('block', 'It cannot be'), /is blocked/)
    c.approve('Cancel at once')
    const again = { number: 4, title: 'Step', items: ['step'] }
    await c.runs(['plan'], [plan(rest, again)], /Next: baag do 3/)
    await c.runs(['do'], [builds('true'), accepts()], /Next: baag do 4/)
    assert.equal(last(), 'No three')
    // By now all of its items are accepted, so nobody has to look at it again.
    await c.runs(['do'], [builds('true'), accepts()], /Next: baag finish/)
    assert.equal(last(), undefined)
  },
)

test('a push that arrived without an answer is not paid for again', { skip }, async (t) => {
  const real = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  // The connection ends, or the whole command does.
  for (const end of ['exit 1', 'kill -9 $PPID']) {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    const git = join(c.home, 'bin/git')
    writeFileSync(
      git,
      `#!/usr/bin/env bash\n[ "$1" = push ] || exec ${real} "$@"\n${real} "$@"\nrm "$0"\n${end}\n`,
    )
    chmodSync(git, 0o755)
    const killed = end.startsWith('kill')
    await c.runs(['finish'], [accepts()], killed ? /^$/ : /^R1 is published/)
    assert.equal(existsSync(git), false)
    const published = c.git('rev-parse', 'main')
    // Somebody has gone on in the meantime.
    if (killed) {
      execFileSync(real, ['pull', '--quiet', 'origin', 'main'], { cwd: c.folder })
      c.commit(c.folder, 'other.txt', 'other\n')
      await c.runs(['finish'], [], /^R1 is published/)
    }
    assert.equal(c.memory().pushed, published)
    assert.equal(c.state().active!.step, waitingWords.en)
  }
})

test('a tester who finds a task careful is heard, also after an interruption', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const careful = { accepted: true, careful: true, findings: [] }
  const signedOut = { role: 'tester', by: 'codex', fails: 'Please sign in' }
  const first = { role: 'tester', answer: careful }
  await c.runs(['do'], [builds('echo two > app.txt'), first, signedOut], /Please sign in/)
  assert.equal(c.state().tasks[0].careful, true)
  // The container knows it itself, if it ends before Baag has heard it.
  assert.equal(c.memory().open.careful, true)
  // A new plan does not take it back, and its work is looked at twice from the start.
  await c.runs(['plan'], [whole], /checked twice/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts(), signedOut], /Please sign in/)
  // The first look at the same commit is not paid for again.
  await c.runs(['do'], [accepts()], /Next: baag finish/)
})

test('a corrected task is not looked at from the start again', { skip }, async (t) => {
  const c = await container(t)
  const narrow = () => /^You check corrections/.test(c.asked().at(-1)!.prompt)
  const task = { number: 1, title: 'All', items: ['step', 'balance', 'screen', 'refund'], careful: true }
  await c.runs(['plan'], [plan(task)], /Next: baag do 1/)
  const proof = [{ claim: 'It counts', command: 'cat app.txt', output: 'three' }]
  const causes = [
    { finding: 'No button', cause: 'It was hidden.', rule: 'All see it', covers: 'Nothing' },
  ]
  c.plays([
    builds('echo two > app.txt'),
    finds('No button'),
    builds('echo three > app.txt', { answer: { done: true, answer: 'Done', causes, proof } }),
    // It is still wrong. Something else that is new and not high only goes into the report.
    finds('No button'),
    builds('echo four > app.txt'),
    finds('A new wish', 'medium', { again: false }),
    // The fresh look of a high-risk task comes once, and two rare things together are no risk.
    finds('Lost after two crashes', 'high', { unusual: 2 }),
  ])
  assert.match(await c.baag('do'), /Task 1 is accepted/)
  const looks = c.asked().filter((a) => a.role === 'tester')
  assert.deepEqual(
    looks.map((a) => /^You check corrections/.test(a.prompt)),
    [false, true, true, false],
  )
  assert.match(looks[1].prompt, /git diff [0-9a-f]{40} [0-9a-f]{40}[^]*"command": "cat app.txt"/)
  assert.match(looks[1].prompt, /What has changed since that check/)
  assert.doesNotMatch(looks[3].prompt, /No button/)
  // The cause is told to the next check and, as it did not hold, to whoever corrects it again.
  assert.match(looks[1].prompt, /The causes that the developer names[^]*It was hidden/)
  assert.doesNotMatch(looks[2].prompt, /It was hidden/)
  const last = c.asked().findLast((a) => a.role === 'developer')!.prompt
  assert.match(last, /2\. No button[^]*Named before as the cause of "No button": It was hidden/)
  for (const { prompt } of looks)
    assert.match(prompt, /\n- `unusual` is[^]*\n  - A repeated click charges/)
  assert.deepEqual(
    c.state().findings.map((f) => [f.text.split('\n')[0], f.level?.slice(0, 7), f.stops]),
    [
      ['No button', 'Level 2', undefined],
      ['No button', 'Level 2', undefined],
      ['A new wish', 'Level 2', false],
      ['Lost after two crashes', 'Level 3', false],
    ],
  )
  // A new plan has the whole release looked at from the start, so what is new stops it.
  await c.runs(['finish'], [finds('Both fail')], /Run: baag plan/)
  const more = { number: 2, title: 'Both', items: ['refund'], after: [1] }
  await c.runs(['plan'], [plan(more)], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo five > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [finds('Money is lost', 'medium', { again: false })], /Run: baag plan/)
  assert.ok(!narrow())
})

test('a check of corrections sends back what is new only if its risk is high', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('echo two > app.txt'),
      finds('No button'),
      builds('echo three > app.txt'),
      finds('Money is lost', 'high', { again: false }),
      builds('echo four > app.txt'),
      finds('A new wish', 'medium', { again: false }),
    ],
    /Task 1 is accepted/,
  )
  const asked = c.asked()
  assert.match(asked[4].prompt, /^You check corrections/)
  assert.match(asked[5].prompt, /What a check has found\n\nMoney is lost/)
  assert.deepEqual(
    c.state().findings.map((f) => [f.text.split('\n')[0], f.level?.slice(0, 7), f.stops]),
    [
      ['No button', 'Level 2', undefined],
      ['Money is lost', 'Level 1', undefined],
      ['A new wish', 'Level 2', false],
    ],
  )
})

// Writes down each run of the tests, which fail on a file with the word broken.
const counted = (t: TestContext, c: Awaited<ReturnType<typeof container>>) => {
  // The tests can run as another user, and the container closes its own home for all others.
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'baag-runs-')))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  chmodSync(folder, 0o755)
  const file = join(folder, 'runs')
  writeFileSync(file, '')
  chmodSync(file, 0o666)
  c.settings({ test: `echo run >> '${file}'; ! grep -rq broken --include=*.txt .` })
  let before = 0
  // How often they ran since the last question.
  const since = () => {
    const now = readFileSync(file, 'utf8').split('\n').length - 1
    const more = now - before
    before = now
    return more
  }
  return Object.assign(since, { file })
}
const highRisk = plan({ number: 1, title: 'All', items: all, careful: true })
const says = (proof?: object[]) => ({ answer: { done: true, answer: 'Done', proof } })

test('an answer without a proof is a refused attempt and starts no check', { skip }, async (t) => {
  const blank = (field: string) => [...shown, { ...shown[0], [field]: ' \n' }]
  for (const proof of [undefined, [], blank('claim'), blank('command'), blank('output')]) {
    const c = await container(t)
    const runs = counted(t, c)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(
      ['do'],
      [
        builds('echo two > app.txt', says(proof)),
        // The work is still there and only has to be proved.
        builds('test "$(cat app.txt)" = two'),
        accepts(),
      ],
      /Task 1 is accepted/,
    )
    const [, first, second, check] = c.asked()
    assert.doesNotMatch(first.prompt, /The proof is missing/)
    assert.match(second.prompt, /## What a check has found\n\nThe proof is missing\.[^]*`output`/)
    assert.equal(check.role, 'tester')
    assert.doesNotMatch(check.prompt, /The proof is missing/)
    assert.match(check.prompt, /"output": "As it should be"/)
    assert.equal(runs(), 1)
    assert.equal(c.state().findings.length, 1)
    assert.match(c.state().findings[0].text, /^The proof is missing/)
  }
})

test('three answers without a proof end like three refused attempts', { skip }, async (t) => {
  const c = await container(t)
  const runs = counted(t, c)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const work = builds('echo two > app.txt', says([]))
  await c.runs(['do'], [work, work, work], /was not accepted 3 times[^]*The proof is missing/)
  assert.equal(runs(), 0)
  assert.equal(c.state().tasks[0].state, 'planned')
  assert.match(await c.baag('status'), /Next: baag plan/)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.match(c.asked().at(-1)!.prompt, /1\. The proof is missing[^]*3\. The proof is missing/)
})

test(
  'work of an earlier container is checked without a proof and keeps its findings',
  { skip },
  async (t) => {
    const c = await container(t)
    const runs = counted(t, c)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const signedOut = { role: 'tester', by: 'codex', fails: 'Please sign in' }
    await c.runs(['do'], [builds('echo two > app.txt'), signedOut], /Please sign in/)
    const { seen: _, ...memory } = c.memory()
    delete memory.open.proof
    writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify(memory))
    runs()
    // It was already built, so it is not sent back for the proof.
    await c.runs(['do'], [accepts()], /Next: baag finish/)
    assert.equal(runs(), 1)

    // One that such a container has sent back still has its finding when the proof is missing.
    const other = await container(t)
    await other.runs(['plan'], [whole], /Next: baag do 1/)
    const fails = (by: string) => ({ role: 'developer', by, fails: 'Please sign in' })
    await other.runs(
      ['do'],
      [builds('echo two > app.txt'), finds('No button'), fails('claude'), fails('codex')],
      /Please sign in/,
    )
    const { seen: __, ...earlier } = other.memory()
    earlier.open.author = 'claude'
    writeFileSync(join(other.home, '.baag/work.json'), JSON.stringify(earlier))
    await other.runs(
      ['do'],
      [builds('true', says([])), builds('echo three > app.txt'), accepts()],
      /Next: baag finish/,
    )
    assert.match(other.asked().at(-1)!.prompt, /an earlier check has sent back\n\nNo button/i)
  },
)

test('the tests run before every check', { skip }, async (t) => {
  const c = await container(t)
  const runs = counted(t, c)
  const task = (number: number, item: string, careful = false) => ({
    number,
    title: 'Task ' + number,
    items: [item],
    careful,
  })
  await c.runs(
    ['plan'],
    [plan(task(1, 'step'), task(2, 'balance', true), task(3, 'screen'), task(4, 'refund', true))],
    /Next: baag do 1/,
  )
  await c.runs(['do'], [builds('echo 1 > app.txt'), accepts()], /Next: baag do 2/)
  assert.equal(runs(), 1)
  await c.runs(['do'], [builds('echo 2 > app.txt'), accepts(), accepts()], /Next: baag do 3/)
  assert.equal(runs(), 2)
  // The tester names it high-risk.
  const named = accepts({ answer: { accepted: true, careful: true, findings: [] } })
  await c.runs(['do'], [builds('echo 3 > app.txt'), named, accepts()], /Next: baag do 4/)
  assert.equal(runs(), 2)
  // The first look, two checks of corrections and the second look.
  await c.runs(
    ['do'],
    [
      builds('echo 4 > app.txt'),
      finds('No button'),
      builds('echo 5 > app.txt'),
      finds('No button'),
      builds('echo 6 > app.txt'),
      accepts(),
      accepts(),
    ],
    /Next: baag finish/,
  )
  assert.equal(runs(), 4)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(runs(), 1)
  // What is published already is not checked again.
  await c.runs(['finish'], [], /R1 is published/)
  assert.equal(runs(), 0)
})

test('another tester who takes over goes on with the same check', { skip }, async (t) => {
  const c = await container(t)
  const runs = counted(t, c)
  const { test: command } = settingsOf(c)
  const tester = ['first', 'second'].map((model) => ({ program: 'codex', model, effort: 'high' }))
  c.settings({ test: command, roles: { tester } })
  await c.runs(['plan'], [highRisk], /Next: baag do 1/)
  const fails = { role: 'tester', fails: 'Broken pipe' }
  const work = [builds('echo two > app.txt'), fails, accepts()]
  // The command ends before the second look, which gets a run of its own later.
  await c.runs(['do'], [...work, fails, fails], /No program could do the step/)
  assert.equal(runs(), 2)
  await c.runs(['do'], [fails, accepts()], /Next: baag finish/)
  assert.equal(runs(), 1)
})

test('tests that fail before the second look send the work back', { skip }, async (t) => {
  const c = await container(t)
  const runs = counted(t, c)
  const { test: command } = settingsOf(c)
  // Only the second run fails.
  c.settings({ test: `${command} && [ "$(wc -l < '${runs.file}')" != 2 ]` })
  await c.runs(['plan'], [highRisk], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('echo two > app.txt'),
      accepts(),
      // The second tester is not asked before the correction.
      builds('echo three > app.txt'),
      accepts(),
    ],
    /Task 1 is accepted/,
  )
  assert.equal(runs(), 3)
  const [, , first, correction, second] = c.asked()
  assert.match(first.prompt, /"output": "As it should be"/)
  assert.match(correction.prompt, /## What a check has found\n\nThe tests of the product failed/)
  // The first look still counts, and the second one is fresh.
  assert.match(second.prompt, /There is none for you/)
  assert.doesNotMatch(second.prompt, /The tests of the product failed|As it should be/)
  assert.deepEqual(
    c.state().findings.map((f) => f.text),
    [testsFailed],
  )
})

const corrects = (run: string, cause: string) => {
  const causes = [{ finding: 'Charged twice', cause, rule: 'Once', covers: 'Nothing' }]
  return builds(run, { answer: { done: true, answer: 'Done', causes, proof: shown } })
}
test(
  'a cause is told until a check has judged it, and called wrong only if it was',
  { skip },
  async (t) => {
    const c = await container(t)
    c.settings({ test: 'test "$(cat app.txt)" != broken' })
    const task = {
      number: 1,
      title: 'All',
      items: ['step', 'balance', 'screen', 'refund'],
      careful: true,
    }
    await c.runs(['plan'], [plan(task)], /Next: baag do 1/)
    c.plays([
      builds('echo two > app.txt'),
      finds('Charged twice', 'high'),
      corrects('echo broken > app.txt', 'No key'),
      corrects('echo three > app.txt', 'A typo'),
      accepts(),
      finds('Something else'),
    ])
    assert.match(await c.baag('do'), /was not accepted 3 times/)
    const checks = c.asked().filter((a) => a.role === 'tester')
    assert.match(checks[1].prompt, /No key[^]*A typo/)
    assert.doesNotMatch(checks[2].prompt, /No key/)
    assert.equal(c.memory().seen[1].past.length, 3)
    assert.doesNotMatch(c.memory().seen[1].past.join(), /Named before as the cause/)
  },
)

// Neither a refusal by Git nor one of a tester who names nothing has judged a cause.
const silent = { role: 'tester', answer: { accepted: false, careful: false, findings: [] } }
for (const [what, first] of [
  ['Git refuses the attempt', [corrects('mkdir sub; cd sub; git init -q', 'No key')]],
  ['the tester names nothing', [corrects('echo four > app.txt', 'No key'), silent]],
] as const)
  test(`a cause is told again if ${what}`, { skip }, async (t) => {
    const c = await container(t)
    await c.runs(['plan'], [plan({ number: 1, title: 'All', items: all })], /Next: baag do 1/)
    c.plays([
      builds('echo two > app.txt'),
      finds('Charged twice', 'high'),
      ...first,
      corrects('rm -rf sub; echo five > app.txt', 'A typo'),
      finds('Charged twice', 'high'),
    ])
    assert.match(await c.baag('do'), /was not accepted 3 times/)
    assert.match(c.asked().at(-1)!.prompt, /"cause": "No key"[^]*"cause": "A typo"/)
  })

test('work that fails again after a new plan goes to the owner', { skip }, async (t) => {
  const c = await container(t)
  const thrice = (what: string) =>
    [1, 2, 3].flatMap((n) => [builds(`echo ${what}${n} > app.txt`), finds(what + n)])
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], thrice('One'), /was not accepted 3 times/)
  // Asking for the same once more does not count it again.
  assert.match(await c.baag('do'), /was not accepted 3 times/)
  // The tech lead sees all of it and divides the work. A text that is too long is refused.
  const long = plan({
    number: 1,
    title: 'All',
    items: ['step', 'balance', 'screen', 'refund'],
    text: 'x'.repeat(5001),
  })
  const parts = plan(
    { number: 2, title: 'Step', items: ['step'] },
    { number: 3, title: 'Rest', items: ['balance', 'screen', 'refund'] },
  )
  await c.runs(['plan'], [long, parts], /Next: baag do 2/)
  assert.match(c.asked().at(-2)!.prompt, /1\. One1[^]*2\. One2[^]*3\. One3/)
  assert.match(c.asked().at(-1)!.prompt, /has 5001 characters, and 5000 is the most/)
  await c.runs(['do'], thrice('Two'), /was not accepted 3 times/)
  assert.match(c.asked().findLast((a) => a.role === 'developer')!.prompt, /3\. One3[^]*5\. Two2/)
  // Another plan is no answer any more, only a question is.
  const asks = { possible: false, reason: 'Should it stop or go on?', items: ['step'], tasks: [] }
  await c.runs(['plan'], [parts, { role: 'techlead', answer: asks }], /Should it stop or go on/)
  assert.match(c.asked().at(-1)!.prompt, /## Ask the owner/)
  assert.match(await c.baag('block'), /is blocked/)
  assert.match(c.state().blocked!.reason, /Should it stop/)
  // The owner has decided, so it is planned and counted anew.
  c.approve('Cancel at once')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo done > app.txt'), accepts()], /Next: baag finish/)
})

test('what a check has found is neither lost nor made harmless', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const finding = { way: 'Every day', how: 'x'.repeat(500), unusual: 0, risk: 'low' }
  const findings = Array.from({ length: 12 }, (_, i) => ({ what: `Wish ${i}.`, ...finding }))
  const careful = (what: string) => {
    const { role, answer } = finds(what)
    return { role, answer: { ...answer, careful: true } }
  }
  c.plays([
    builds('echo two > app.txt'),
    {
      role: 'tester',
      answer: {
        accepted: false,
        careful: false,
        findings: [...findings, ...finds('Lost').answer.findings],
      },
    },
    builds('true'),
    // Whoever checks it again cannot call it rare as long as it is not corrected.
    finds('Lost', 'high', { unusual: 2 }),
    builds('true'),
    careful('Lost'),
  ])
  assert.match(await c.baag('do'), /was not accepted 3 times/)
  const told = () =>
    c
      .state()
      .findings.map((f) => f.text)
      .join('\n')
  for (const { what } of findings) assert.ok(told().includes(what), what)
  assert.equal(c.state().findings.filter((f) => f.text.startsWith('Lost') && f.stops !== false).length, 3)
  // A tester has called it careful, and another number does not change that.
  // This also holds if Baag has not heard it and a first plan forgets half of the items.
  c.change((q) => delete q.development![1].tasks[0].careful)
  const half = { number: 1, title: 'Half', items: ['step', 'balance'] }
  const other = { number: 2, title: 'Rest', items: ['refund', 'screen'] }
  await c.runs(
    ['plan'],
    [plan(half), plan(half, other)],
    /Half \(checked twice\)\n2.*Rest \(checked twice\)/,
  )
  await c.runs(
    ['plan'],
    [plan({ number: 2, title: 'All', items: ['step', 'balance', 'screen', 'refund'] })],
    /checked twice/,
  )
  // The release is blocked before the second look, and the first one is told all the same.
  const memory = c.memory()
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...memory, runs: 38 }))
  const proof = [{ claim: 'Lost is corrected', command: 'cat app.txt', output: 'three' }]
  const built = builds('echo three > app.txt', { answer: { done: true, answer: 'Done', proof } })
  await c.runs(['do'], [built, finds('A last wish', 'low')], /is blocked/)
  assert.match(c.asked().at(-1)!.prompt, /Lost is corrected/)
  assert.match(told(), /A last wish/)
  // The second look does not get what the proof says about the findings.
  c.approve('Cancel at once')
  await c.runs(
    ['plan'],
    [plan({ number: 2, title: 'All', items: ['step', 'balance', 'screen', 'refund'] })],
    /do 2/,
  )
  await c.runs(['do'], [built, accepts(), accepts()], /Next: baag finish/)
  assert.match(c.asked().at(-2)!.prompt, /Lost is corrected/)
  assert.doesNotMatch(c.asked().at(-1)!.prompt, /Lost/)
})

test('findings wait for a new key if the old one ends during a check', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  let ended = true
  const server = createHttp(async (q, r) => {
    let body = ''
    for await (const part of q) body += part
    if (ended && body.includes('"op":"finding"')) return void r.writeHead(401).end('The key has ended')
    const { authorization = '', accept = '' } = q.headers
    const a = await fetch(c.origin + q.url, {
      method: q.method,
      headers: { authorization, accept, 'content-type': 'application/json' },
      ...(body && { body }),
    })
    r.writeHead(a.status, { 'content-type': 'application/json' }).end(await a.text())
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => void server.close().closeAllConnections())
  c.settings({ baag: 'http://127.0.0.1:' + (server.address() as { port: number }).port })
  c.plays([builds('echo two > app.txt'), finds('A wish', 'low')])
  assert.match(await c.baag('do'), /Baag answered 401/)
  assert.equal(c.state().findings.length, 0)
  ended = false
  await c.runs(['do'], [], /Run: baag finish/)
  assert.match(c.state().findings[0].text, /A wish/)
  // After a new plan the check of the whole release is told to try everything again.
  await c.runs(['finish'], [finds('Both fail')], /Run: baag plan/)
  await c.runs(['plan'], [plan({ number: 2, title: 'Both', items: ['refund'] })], /Next: baag do 2/)
  const fails = { role: 'tester', fails: 'Broken pipe' }
  const again = [builds('echo three > app.txt'), finds('No button'), builds('echo four > app.txt'), fails]
  await c.runs(['do'], again, /could do the step/)
  // A check of corrections is not told to try everything, also if an earlier container kept no proof.
  const { proof: _, ...open } = c.memory().open
  remember(c, { open })
  await c.runs(['do'], [accepts()], /Next: baag finish/)
  assert.match(c.asked().at(-1)!.prompt, /There is none\. Repeat the steps/)
  await c.runs(['finish'], [accepts()], /is published/)
  assert.match(c.asked().at(-1)!.prompt, /There is none for you\. Try every part[^]*Both fail/)
})

test('work that waits for its check is not taken for merged', { skip }, async (t) => {
  const c = await container(t)
  const one = { number: 1, title: 'One', items: ['step', 'balance'] }
  await c.runs(['plan'], [plan(one, { number: 2, title: 'Two', items: ['refund', 'screen'] })], /do 1/)
  const signedOut = { role: 'tester', by: 'codex', fails: 'Please sign in' }
  await c.runs(['do'], [builds('echo two > one.txt'), signedOut], /Please sign in/)
  c.commit(c.folder, 'other.txt', 'other\n')
  await c.baag('block', 'No tester')
  c.change((q) => send(q, owner, { release: 1, edition: 1 }))
  await c.runs(['do'], [accepts()], /Next: baag do 2/)
  assert.doesNotMatch(c.asked().at(-1)!.prompt, /Merged from the branch/)
  // The next task has it.
  await c.runs(
    ['do'],
    [builds('test -e other.txt && echo two > two.txt'), accepts()],
    /Next: baag finish/,
  )
  assert.match(c.asked().at(-1)!.prompt, /Merged from the branch/)
})

test('a new edition begins with what came into the branch meanwhile', { skip }, async (t) => {
  const c = await container(t)
  const two = [
    { number: 1, title: 'One', items: ['step', 'balance'] },
    { number: 2, title: 'Two', items: ['refund', 'screen'] },
  ]
  await c.runs(['plan'], [plan(...two)], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt; echo 1 > one.txt'), accepts()], /Task 1 is accepted/)
  // Memory of the container before, and somebody else changes the same line.
  older(c)
  c.commit(c.folder, 'app.txt', 'three\n')
  assert.match(await c.baag('block', 'Another tester'), /is blocked/)
  c.approve('Refund at once', 'refund')
  await c.runs(['plan'], [plan({ ...two[1], number: 3 })], /1\. \[done\] One[^]*Next: baag do 3/)
  assert.match(
    c.asked().at(-1)!.prompt,
    /The branch has moved on[^]*git diff [0-9a-f]{40}\.\.\.[0-9a-f]{40}/,
  )
  await c.runs(
    ['do'],
    [builds('grep -q "<<<<" app.txt && test -e one.txt && echo both > app.txt'), accepts()],
    /Next: baag finish/,
  )
  assert.match(c.asked().at(-1)!.prompt, /Merged from the branch/)
  await c.runs(['finish'], [accepts()], /R1\.2 is published/)
  assert.equal(c.git('show', 'main:app.txt'), 'both')
})

test('a check sees only what gets published', { skip: together }, async (t) => {
  const c = await container(t)
  c.commit(c.folder, '.gitignore', 'lib/\n')
  c.settings({ test: 'test -e lib/pay.js' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('mkdir lib; echo pay > lib/pay.js'),
      builds('mkdir -p lib; echo pay > lib/pay.js; git add -f lib/pay.js'),
      // What the first look leaves behind is gone before the second one.
      {
        ...accepts(),
        answer: { accepted: true, careful: true, findings: [] },
        run: 'echo 1 > lib/left',
      },
      accepts({ run: 'test ! -e lib/left' }),
    ],
    /Next: baag finish/,
  )
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:lib/pay.js'), 'pay')
})

test('trouble of the programs is told and changes nothing', { skip }, async (t) => {
  const c = await container(t)
  const signedOut = (by: string) => ({ role: 'techlead', by, fails: 'Please sign in' })
  await c.runs(
    ['plan'],
    [signedOut('claude'), signedOut('codex')],
    /Tell the person what is wrong[^]*Please sign in[^]*Please sign in/,
  )
  assert.deepEqual(c.state().tasks, [])
  await c.runs(['plan'], [plan({ number: 1, title: 'All', items: all })], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  // Publishing goes on where it stopped, without another check.
  c.settings({ publish: 'test -e "$HOME/ready" && echo "$PWD" > "$HOME/published"' })
  await c.runs(['finish'], [accepts()], /Publishing failed/)
  assert.ok(!waits(c.state() as unknown as Development))
  writeFileSync(join(c.home, 'ready'), '')
  await c.runs(['finish'], [], /R1 is published/)
  assert.ok(existsSync(join(c.home, 'published')))

  c.settings({ key: 'wrong' })
  assert.match(await c.baag('status'), /It did not work: .*Baag answered 401/)
  const baag = (scope: string) => new Baag({ baag: c.origin, key: c.key(scope) })
  await baag('work').onlyWork()
  for (const scope of ['write', 'read'])
    await assert.rejects(baag(scope).onlyWork(), /connection with Do the work/)
  await assert.rejects(baag('work').call('prepare', {}), /not found/)
})

test('the team lead gets one message for each approval and is reminded less and less', () => {
  const d: Development = {
    project: { id: 'p', name: 'Shop', language: 'en' },
    release: 2,
    edition: 1,
    name: 'R2',
    state: 'development',
    sent: { time: 5, note: 'Before Monday' },
    blocks: [],
    tasks: [],
    difference: { since: 1, added: 2, changed: 1, removed: 0 },
    uncovered: [],
  }
  let lead: Lead = { sessions: {}, count: 0, at: 0, tries: 0 }
  const say = (run: 'busy' | 'failed' | 'idle' | 'none', now: number, more = {}) => {
    const next = message(lead, { ...d, ...more }, run, now)
    if (next) lead = { ...next.lead, sessions: { 2: 's' } }
    return next?.text
  }
  for (const state of ['idle', 'blocked', 'implemented'])
    assert.equal(say('none', 0, { state }), undefined)
  assert.equal(say('none', 0, { release: null }), undefined)
  assert.match(say('none', 1000)!, /approved R2 of Shop[^]*since? ?|R1[^]*Before Monday/)
  assert.deepEqual([lead.key, lead.count], ['2.1.5', 1])
  assert.equal(say('idle', 2000), undefined)
  assert.equal(say('busy', 10 ** 9), undefined)
  let now = 1000
  const gaps: number[] = []
  for (let i = 0; i < 12; i++) {
    const from = now
    while (!say('idle', now)) now += 60000
    gaps.push((now - from) / 60000)
  }
  assert.deepEqual(
    gaps.slice(0, 5),
    [1, 1, 2, 4, 8].map((n, i) => (i ? 2 ** i : n)),
  )
  assert.equal(gaps.at(-1), longest / 60000)
  // Any progress makes it patient again.
  const active = { step: 'check', task: 1 }
  assert.match(say('failed', now + 60000, { active })!, /your last turn broke off/)

  // The same release again, and its next edition, in the same session.
  const blocks = [{ edition: 1, reason: 'No bank' }]
  const again = { blocks, sent: { time: 9 } }
  assert.match(say('idle', now, again)!, /same description again[^]*No bank/)
  const next = { ...again, edition: 2, name: 'R2.2', sent: { time: 12 } }
  assert.match(say('idle', now, next)!, /R2\.2 is in development again\. The owner has corrected/)
  assert.deepEqual([lead.key, lead.count], ['2.2.12', 1])
})

test('a lead begins anew with another approval under the same number', () => {
  const approval: Approval = { project: 'p', release: 2, edition: 1, text: 'a' }
  const lead: Lead = {
    project: 'w',
    approval,
    sessions: { 2: 's' },
    key: '2.1.5',
    count: 3,
    at: 1,
    tries: 1,
  }
  const later = { ...approval, edition: 2, text: 'b' }
  assert.deepEqual(begins(lead, later, true), { ...lead, approval: later })
  const lost = { ...approval, text: 'c' }
  const { key: _, ...rest } = lead
  assert.deepEqual(begins(lead, lost, false), { ...rest, approval: lost, sessions: {} })
  // The folder of another project can be another one too.
  const other = { ...lost, project: 'q' }
  assert.equal(begins(lead, other, false).project, undefined)
})

test('only what has left the container waits for the product', () => {
  const d = { project: { id: 'p' }, release: 2, edition: 1, sent: { time: 5 } } as Development
  const approval = { project: 'p', release: 2, edition: 1, text: 'a' }
  const sent = { approval, key: '2.1.5', pushed: 'c' }
  assert.equal(left(sent, d, {}), true)
  assert.equal(left(sent, d, { publish: 'deploy' }), false)
  assert.equal(left({ ...sent, published: 'c' }, d, { publish: 'deploy' }), true)
  // The command has finished for an earlier commit and not yet for this one.
  assert.equal(left({ ...sent, published: 'b' }, d, { publish: 'deploy' }), false)
  // An earlier container has only remembered that it did.
  const published = true as unknown as string
  assert.equal(left(marked({ ...sent, published }), d, { publish: 'deploy' }), true)
  const planned = marked({ ...sent, pushed: undefined, published })
  assert.equal(left({ ...planned, pushed: 'd' }, d, { publish: 'deploy' }), false)
  assert.equal(left(undefined, d, {}), false)
  assert.equal(left({ ...sent, pushed: undefined }, d, {}), false)
  assert.equal(left({ ...sent, key: '2.1.4' }, d, {}), false)
  assert.equal(left({ ...sent, approval: { ...approval, project: 'q' } }, d, {}), false)
  // The same key with another mark is another sending.
  const known = { ...sent, approval: { ...approval, mark: 'a' } }
  assert.equal(left(known, { ...d, mark: 'a' }, {}), true)
  for (const [m, mark] of [
    [known, 'b'],
    [known, undefined],
    [sent, 'a'],
  ] as const)
    assert.equal(left(m, { ...d, mark }, {}), false)
})

test('the container refuses exactly the manifests that Baag does not read', () => {
  const versions = [
    undefined,
    null,
    1,
    '',
    ' ',
    '1.4.2',
    ' 1 ',
    'a'.repeat(90),
    '😀'.repeat(90),
    '😀'.repeat(91),
    'a'.repeat(91),
    'a\nb',
    'a\u200bb',
    'я',
  ]
  for (const version of versions) {
    const file = { version, release: 2 }
    const readable = versionManifest.safeParse(JSON.parse(JSON.stringify(file))).success
    assert.equal(unreadable(JSON.stringify(file)), readable ? undefined : 'version', String(version))
  }
  for (const text of ['', 'no', '[]', 'null', '1']) assert.equal(unreadable(text), 'json')
  const long = (bytes: number) => JSON.stringify({ a: 'x'.repeat(bytes - 8) })
  assert.equal(long(16384).length, 16384)
  assert.equal(unreadable(long(16384)), undefined)
  assert.equal(unreadable(long(16385)), 'size')
  for (const commit of ['a'.repeat(40), 'A'.repeat(64), 'a'.repeat(41), '__COMMIT__', '', undefined])
    assert.equal(isCommit(commit), !!versionManifest.parse({ release: 1, commit }).commit)
})

const claude = "You've hit your session limit · resets "
const codex = 'ERROR: You’ve hit your usage limit. Upgrade to Pro, or try again '
test('the words of a limit and the time in them', () => {
  const now = new Date(2026, 11, 26, 14, 30).getTime()
  const at = (text: string) => {
    const until = named(text, now)
    return until && new Date(until - 60000).toString().slice(0, 21)
  }
  assert.equal(at(claude + '3:45pm'), 'Sat Dec 26 2026 15:45')
  assert.equal(at(claude + '3pm (America/Montevideo)'), 'Sat Dec 26 2026 15:00')
  assert.equal(at(claude + '9am'), 'Sun Dec 27 2026 09:00')
  assert.equal(at(claude + 'Mon 12:00am'), 'Mon Dec 28 2026 00:00')
  assert.equal(at(claude + 'Sat 1pm'), 'Sat Jan 02 2027 13:00')
  assert.equal(at(claude + 'Jan 2 at 12pm'), 'Sat Jan 02 2027 12:00')
  assert.equal(at(codex + 'at 3:45 PM.'), 'Sat Dec 26 2026 15:45')
  assert.equal(at(codex + 'at Jan 2nd, 2027 3:36 PM.'), 'Sat Jan 02 2027 15:36')
  assert.equal(at(codex + 'at Mar 20th, 2028 3:36 PM.'), undefined)
  assert.equal(at(codex + 'later.'), undefined)
  assert.equal(at('5-hour limit reached ∙ resets 3pm'), 'Sat Dec 26 2026 15:00')
  assert.equal(
    at('ERROR: You’ve hit your usage limit. Try again in 2 hours 5 minutes.'),
    'Sat Dec 26 2026 16:35',
  )
  assert.equal(at('Try again in 1 day, 1 hour'), 'Sun Dec 27 2026 15:30')
  assert.equal(at('Claude AI usage limit reached|' + (now / 1000 + 3600)), 'Sat Dec 26 2026 15:30')
  // Just over, so it is not the same time tomorrow.
  assert.equal(at(claude + '2:29pm'), undefined)

  for (const line of [
    claude + '3pm',
    // As Claude Code 2.1.358 says it for the window of five hours.
    "You've hit your 5-hour limit · resets 8:15am (Europe/Berlin)",
    '5-hour limit reached ∙ resets 3pm',
    'Claude AI usage limit reached|1798300000',
    'ERROR: Quota exceeded. Check your plan and billing details.',
    'Your organization is out of usage credits',
    'Your workspace is out of credits',
    'You hit your spend cap',
    'Credit balance is too low',
    "You've hit your weekly limit",
    "You've hit your Opus limit · resets 3:45pm",
    "You've hit your monthly spend limit",
    "You're out of usage credits",
    codex,
  ])
    assert.equal(usedUp(['Something', line]), line.trim())
  for (const line of [
    'I read "You\'ve hit your session limit" in the text',
    'Server is temporarily limiting requests (not your usage limit)',
    'The limit of refunds is 120',
    "Error: You've reached your limit of 3 refunds",
  ])
    assert.equal(usedUp([line]), undefined)

  // Without a time the pause grows, and the next success ends it.
  let last = rest('a', 'x', undefined, now)
  const pauses = [last]
  for (let i = 0; i < 6; i++) pauses.push((last = rest('a', 'x', last, last.until)))
  assert.deepEqual(
    pauses.map((p, i) => (p.until - (i ? pauses[i - 1].until : now)) / 60000),
    [15, 30, 60, 120, 240, 360, 360],
  )
})

const missed = (missing: string, ...tasks: object[]) => ({
  role: 'accept',
  answer: {
    accepted: false,
    missing,
    tasks: tasks.map((t) => ({ text: 'Do it', after: [], careful: false, ...t })),
  },
})
// Baag as it was before it took schemes and runs, or one that is changed in between.
async function between(
  t: TestContext,
  c: { origin: string },
  change: (body: string) => string | Promise<string>,
) {
  const server = createHttp(async (q, r) => {
    let body = ''
    for await (const part of q) body += part
    const { authorization = '', accept = '' } = q.headers
    const answer = await fetch(c.origin + q.url, {
      method: q.method,
      headers: { authorization, accept, 'content-type': 'application/json' },
      ...(body && { body: await change(body) }),
    })
    r.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text())
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => server.close())
  return 'http://127.0.0.1:' + (server.address() as { port: number }).port
}

test(
  'the tech lead accepts the whole release, or writes tasks for what is missing',
  { skip },
  async (t) => {
    const c = await container(t)
    c.settings({ publish: 'test -e may.txt' })
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    const plans = c.memory().plans
    await c.runs(
      ['finish'],
      [
        // Neither can be used, and it hears why.
        missed('Something'),
        missed('The refund has no test', { number: 1, title: 'Test', items: ['refund'] }),
        missed('The refund has no test', { number: 2, title: 'Test the refund', items: ['refund'] }),
      ],
      /has not accepted the release:\n\nThe refund has no test[^]*2\. \[planned\] Test the refund[^]*Next: baag do 2/,
    )
    const [, second, third] = c.asked().filter((a) => a.role === 'accept')
    assert.match(second.prompt, /could not be used[^]*at least one task are needed/)
    assert.match(third.prompt, /There is a task 1 already/)
    assert.equal(third.name, 'claude')
    assert.ok(third.args.includes('high'))
    assert.equal(c.memory().plans, plans + 3)
    // The owner reads why there is one more task. It belongs to the whole release.
    const { text, task } = c.state().findings.at(-1)!
    assert.deepEqual([text, task], ['Accepting the release: The refund has no test', undefined])
    // It wrote the tasks by itself, so nobody plans once more.
    assert.match(await c.baag('status'), /Next: baag do 2/)
    await c.runs(['do'], [builds('echo test > test.txt'), accepts()], /Next: baag finish/)
    const yes = { role: 'accept', answer: { accepted: true, missing: '', tasks: [] } }
    await c.runs(['finish'], [yes, accepts()], /Publishing failed/)
    // What it has accepted is not looked at again.
    c.settings({ publish: 'true' })
    await c.runs(['finish'], [], /R1 is published/)

    const { runs } = c.shown()
    const looked = runs.filter((r) => r.node === 'accept')
    assert.deepEqual(
      looked.map((r) => [r.state, r.result, r.tokens]),
      [
        ['done', 'The answer could not be used', 234],
        ['done', 'The answer could not be used', 234],
        ['done', 'New tasks: 1', 234],
        ['done', 'Accepted', 234],
      ],
    )
    // The whole record of each program stays in the container, for its keeper only.
    const records = join(c.home, '.baag/runs')
    const names = readdirSync(records)
    for (const r of runs.filter((r) => r.program)) assert.ok(names.some((n) => n.includes(r.run)))
    const record = join(
      records,
      names.find((n) => n.includes(looked[2].run))!,
    )
    assert.equal(statSync(record).mode & 0o777, 0o600)
    assert.match(gunzipSync(readFileSync(record)).toString(), /^You accept[^]*The refund has no test/)
    // After a month it goes.
    const old = Date.now() / 1000 - 31 * 86400
    utimesSync(record, old, old)
    await c.baag('finish')
    assert.ok(!existsSync(record))
    assert.equal(readdirSync(records).length, names.length - 1)
  },
)

test('a release that the tech lead never accepts is blocked', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const nothing = missed('Something')
  await c.runs(
    ['finish'],
    [nothing, nothing, nothing],
    /could not accept the release\.[^]*Run: baag finish/,
  )
  assert.equal(c.shown().runs.at(-1)!.state, 'failed')
  await c.runs(['finish'], [nothing, nothing, nothing], /The limit of plans is used up\. Run: baag plan/)
  await c.runs(['plan'], [], /planned R1 6 times[^]*Something[^]*R1 is blocked/)
  assert.equal(c.state().state, 'blocked')
})

test(
  'the third return of the whole release goes to the owner, whoever sent it back',
  { skip },
  async (t) => {
    const c = await container(t)
    const next = (number: number) => ({ number, title: 'More ' + number, items: ['refund'] })
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo 1 > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [missed('No test', next(2))], /Next: baag do 2/)
    await c.runs(['do'], [builds('echo 2 > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [finds('Both fail')], /Run: baag plan/)
    await c.runs(['plan'], [plan(next(3))], /Next: baag do 3/)
    await c.runs(['do'], [builds('echo 3 > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [missed('Still no test', next(4))], /has to ask the owner\. Run: baag plan/)
    // Nobody builds the tasks that came with it.
    assert.equal(c.state().tasks.length, 3)
    assert.match(c.asked().at(-1)!.prompt, /All that was sent back so far[^]*No test[^]*Both fail/)
    assert.match(await c.baag('do'), /was not accepted[^]*Still no test/)
    const asks = { possible: false, reason: 'Is a test needed?', items: [], tasks: [] }
    await c.runs(['plan'], [{ role: 'techlead', answer: asks }], /Is a test needed\?/)
    assert.equal(c.shown().runs.at(-1)!.node, 'question')
    assert.match(await c.baag('block'), /is blocked/)
  },
)

test('Baag shows the scheme of the container, also with what comes after it', { skip }, async (t) => {
  const c = await container(t)
  // Both languages are the same scheme, and Baag takes both.
  for (const language of ['en', 'ru'] as const) {
    const { nodes, links } = scheme(language, { branch: 'main', minutes: 60 })
    assert.equal(new Set(nodes.map((n) => n.id)).size, nodes.length)
    const known = new Set(nodes.map((n) => n.id))
    assert.ok(links.every((l) => known.has(l.from) && known.has(l.to)))
    assert.doesNotMatch(JSON.stringify({ nodes, links }), /undefined|\{\w+\}/)
  }
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const shown = c.shown().scheme!
  assert.ok(shown.nodes.some((n) => n.id === 'accept' && n.who === 'Tech lead'))
  const [planning] = c.shown().runs.filter((r) => r.node === 'planning')
  assert.equal(planning.program, 'claude-opus-5-6')

  const later = {
    first: 'roll',
    groups: [{ id: 'later', title: { en: 'Rollout', ru: 'Выкладка' } }],
    nodes: [
      { id: 'roll', group: 'later', kind: 'program', title: { en: 'Rolls it out', ru: 'Выкладывает' } },
    ],
    links: [{ id: 'roll-reads', from: 'roll', to: 'reads' }],
  }
  const file = join(c.home, 'later.json')
  writeFileSync(file, JSON.stringify(later))
  c.settings({ after: 'later.json' })
  c.change((q) => void (q.language = 'ru'))
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const wider = c.shown().scheme!
  assert.equal(wider.nodes.length, shown.nodes.length + 1)
  assert.equal(wider.nodes.find((n) => n.id === 'roll')!.title, 'Выкладывает')
  assert.ok(wider.links.some((l) => l.from === 'wait' && l.to === 'roll'))

  // Trouble with this file does not stop the work.
  writeFileSync(file, JSON.stringify({ ...later, first: 'nothing' }))
  assert.match(await c.baag('do'), /Baag does not take the steps of later\.json/)
  assert.equal(c.shown().scheme!.nodes.length, shown.nodes.length)
  writeFileSync(file, '{')
  assert.match(await c.baag('do'), /The setting after is not used/)
  c.settings({ after: 'later.json' })
  rmSync(file)
  await c.runs(['finish'], [accepts()], /The setting after is not used[^]*R1 is published/)
})

test('an earlier Baag without schemes and runs still hears the steps', { skip }, async (t) => {
  const c = await container(t)
  const steps: string[] = []
  const baag = await between(t, c, (body) => {
    const report = JSON.parse(body).params?.arguments?.report
    if (report?.op !== 'step') return body.replace(/"op":"(scheme|runs)"/, '"op":"unknown"')
    steps.push([report.step, report.role, report.task].filter(Boolean).join(' '))
    const known = ['plan', 'build', 'check', 'publish', 'waiting', 'limit'].includes(report.step)
    return known ? body : body.replace('"op":"step"', '"op":"unknown"')
  })
  c.settings({ baag })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.deepEqual(steps, [
    'plan techlead',
    'build developer 1',
    'check 1',
    'check tester 1',
    'check techlead',
    'check',
    'check tester',
    'publish',
    waitingWords.en,
    'waiting',
  ])
  assert.equal(c.state().active!.step, 'waiting')
  assert.equal(c.shown().scheme, undefined)
})

test('the work goes on by itself once a program may start again', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const until = Date.now() + 2500
  const both = { line: 'x', until, pause: 1 }
  writeFileSync(join(c.home, '.baag/limits.json'), JSON.stringify({ claude: both, codex: both }))
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  assert.ok(Date.now() > until)
})

test('what moves in the branch meanwhile is put together and checked again', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  // Its tests pass with the release alone, and not with what others have pushed.
  c.commit(c.folder, 'other.txt', 'broken\n')
  await c.runs(['finish'], [], /The tests of the product failed[^]*Run: baag plan/)
  c.commit(c.folder, 'other.txt', 'fine\n')
  await c.runs(['plan'], [plan({ number: 2, title: 'Again', items: all })], /Next: baag do 2/)
  await c.runs(['do'], [builds('true'), accepts()], /Next: baag finish/)
  // Somebody is always faster.
  const push = `cd "$HOME/product" && echo $RANDOM$RANDOM > other.txt && git add -A && git commit -qm x && git push -q origin HEAD:main`
  if (!process.env.BAAG_TEST_APART) {
    const checks = Array.from({ length: 5 }, () => accepts({ run: push }))
    await c.runs(['finish'], checks, /moves on faster than it can be checked/)
  }
  await c.runs(['finish'], [accepts()], /R1 is published/)
  // Nobody heard how the push ended, but the commit is there.
  const { pushed: pushing, ...rest } = c.memory()
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...rest, pushing }))
  await c.runs(['finish'], [], /R1 is published/)
})

test('a plan or a branch that leads nowhere is told', { skip }, async (t) => {
  const c = await container(t)
  const tasks = [
    { number: 1, title: 'First', items: all },
    { number: 2, title: 'Second', items: all, after: [1] },
  ]
  await c.runs(['plan'], [plan(...tasks)], /Next: baag do 1/)
  // Somebody else can write tasks too.
  c.change((q) => void (q.development![1].tasks[0].after = [2]))
  await c.runs(['do'], [], /Every open task waits for another one\. Run: baag plan/)
  c.change((q) => void (q.development![1].tasks[0].after = []))
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag do 2/)
  await c.runs(['do'], [builds('true'), accepts()], /Next: baag finish/)
  // Git itself refuses to merge, and there is no conflict that somebody could resolve.
  c.commit(c.folder, 'other.txt', 'fine\n')
  execFileSync('git', ['config', 'merge.ff', 'only'], { cwd: c.folder })
  await c.runs(['finish'], [], /fast-forward/)
  assert.equal(c.shown().runs.at(-1)!.state, 'failed')
})

test(
  'every step that the scheme shows of the container was taken in these tests',
  { skip: together },
  () => {
    const taken = new Set(readFileSync(flow, 'utf8').split('\n'))
    const { nodes, links } = scheme('en', { branch: 'main', minutes: 60 })
    const group = new Map(nodes.map((n) => [n.id, n.group]))
    // What Baag, the owner and the turn of the team lead do is only described.
    const walked = links.filter(
      (l) =>
        ['plan', 'task', 'whole', 'run'].includes(group.get(l.from)!) ||
        ['dev', 'gone', 'had', 'undone', 'same', 'fresh', 'reopen'].includes(l.from),
    )
    assert.ok(walked.length > 80)
    assert.deepEqual(
      walked.map((l) => l.id).filter((id) => !taken.has(id)),
      [],
    )
  },
)
