import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { control, readRun, status } from '../src/delivery/control.ts'
import type { Harness } from '../src/delivery/harness.ts'
import type { Command, Control, Input } from '../src/delivery/protocol.ts'
import { proof } from '../src/delivery/results.ts'
import { receive } from '../src/delivery/worker-api.ts'
import { uid } from '../src/graph.ts'
import { identity, pairing, signer } from '../src/runner/client.ts'
import { examine, perform, probe } from '../src/runner/harness.ts'
import { hash, Store } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { apply, initialize, publish, ref, type Agent } from '../src/workflow.ts'
import { invite, polling, uninvited } from './enroll.ts'

const origin = 'http://localhost:7410'
const owner: Agent = { channel: 'web', role: 'owner', name: 'Owner', user: 'o' }
const commit = 'c'.repeat(40)
const built = { reference: { kind: 'commit', id: commit }, summary: 'Cancellation page' }

// One program plays both roles, as a team's own image would.
function program(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'baag-own-'))
  const file = join(dir, 'agent.mjs')
  const prior = { ...process.env }
  t.after(() => {
    for (const key of ['BAAG_RUNNER_COMMAND', 'TEAM_KEY', 'OWN_MODE'])
      if (prior[key] === undefined) delete process.env[key]
      else process.env[key] = prior[key]
    rmSync(dir, { recursive: true, force: true })
  })
  writeFileSync(
    file,
    `#!${process.execPath}
import { readFileSync, readdirSync } from 'node:fs'
if (process.argv[2] === '--version') {
  console.log('team-agent 2.1')
  process.exit()
}
const task = JSON.parse(readFileSync(0, 'utf8'))
const mode = process.env.OWN_MODE
const say = (value) => console.log(JSON.stringify(value))
if (task.format !== 'baag-task-1' || readdirSync('.').length) process.exit(2)
if (Object.keys(process.env).some((k) => k.startsWith('BAAG_')) || !process.env.TEAM_KEY) process.exit(3)
if (mode === 'crash') process.exit(1)
if (mode === 'text') console.log('All done!')
else if (mode === 'hang') setInterval(() => {}, 1000)
else if (task.phase === 'design')
  say(mode === 'ask' ? { clarification: { item: task.items[0].id, question: 'Which currency?' } } : { brief: 'Brief for ' + task.area })
else if (task.phase === 'build') say(${JSON.stringify(built)})
else {
  if (task.result.reference.id !== '${commit}') process.exit(4)
  const checks = task.checks.map((c) => ({ key: c.key, passed: true }))
  if (mode === 'proof') checks[0].evidence = 'Shown: One credit returned'
  if (mode === 'twice') checks.unshift({ ...checks[0], passed: false })
  if (mode === 'again') checks.push(checks[0])
  if (mode === 'skip') checks.pop()
  if (mode === 'extra') checks.push({ key: 'invented', passed: true })
  if (mode === 'fail') checks[0] = { ...checks[0], passed: false, evidence: 'Shown: No refund' }
  say({ checks })
}
`,
  )
  chmodSync(file, 0o700)
  process.env.BAAG_RUNNER_COMMAND = file
  process.env.TEAM_KEY = 'only-for-the-program'
  return {
    file,
    mode: (value?: string) => {
      if (value) process.env.OWN_MODE = value
      else delete process.env.OWN_MODE
    },
  }
}
function studioWith() {
  const store = new Store(':memory:')
  const p = initialize('Lessons', studio(), owner)
  apply(p, { op: 'build', branches: [ref(p.branches[0])], name: 'Initial', base: 0 }, owner)
  publish(p, p.candidates[0], owner, uid(), Date.now())
  store.save(p)
  let now = Date.now()
  const act = (cmd: Control) => store.tx(() => control(store, p, owner, cmd, now))
  const state = () => store.tx(() => status(store, p, true, now))
  let count = 0
  function worker(harness: Harness, minutes?: number) {
    const key = identity()
    const sign = signer(origin, p.id, key)
    const profile = {
      machine: uid(),
      name: harness + '-' + ++count,
      harness,
      version: 'team-agent 2.1',
      ...(minutes ? { minutes } : {}),
    }
    const send = (cmd: Command) => receive(store, origin, sign(cmd, now), now)
    const poll = polling(send, profile)
    send(pairing(key, profile, invite(act, profile.name)))
    uninvited(store, p.id, hash(key.key))
    act({ op: 'admit', runner: hash(key.key), code: key.code })
    const take = () => {
      const { lease } = poll()
      assert.ok(lease, harness + ' has no task')
      return { lease, input: send({ op: 'start', lease }).input! }
    }
    // The runner itself: take one task, start the program, send its answer.
    async function work() {
      const { lease, input } = take()
      const { clean, ...answer } = await perform(
        harness,
        profile.version,
        undefined,
        input,
        AbortSignal.timeout(10000),
      )
      return send({ op: 'finish', lease, clean, ...answer })
    }
    return { id: hash(key.key), poll, take, send, work }
  }
  function launch(assigned: string[]) {
    const plan = state().plan!
    act({
      op: 'launch',
      engine: 'agent',
      assigned,
      plan: plan.id,
      maxStarts: plan.tasks.length * 3,
      consent: true,
    })
  }
  function next() {
    apply(p, { op: 'branch', name: 'Next', base: 1 }, owner)
    const branch = p.branches.at(-1)!
    const fields = { title: 'Next policy' }
    apply(p, { op: 'patch', branch: ref(branch), item: 'refund', fields, note: 'Next' }, owner)
    apply(p, { op: 'build', branches: [ref(branch)], name: 'Next', base: 1 }, owner)
    publish(p, p.candidates.at(-1)!, owner, uid(), now)
    store.save(p)
  }
  return { store, p, act, state, worker, launch, next, tick: (ms: number) => (now += ms) }
}
const buildTask: Input = {
  phase: 'build',
  name: 'Lessons',
  lang: 'en',
  briefs: ['One page.'],
  removed: [],
  checks: [{ item: 'a', title: 'Demo', label: 'Click', expected: 'Done', source: 'a', key: 'case-1' }],
}
const verifyTask: Input = { phase: 'verify', checks: buildTask.checks, html: JSON.stringify(built) }
const run = (harness: Harness, input: Input, ms = 10000) =>
  perform(harness, 'team-agent 2.1', undefined, input, AbortSignal.timeout(ms))

test('an own agent builds and a separate own checker verifies the reference it returned', async (t) => {
  const own = program(t)
  assert.equal(await probe('agent'), 'team-agent 2.1')
  const f = studioWith()
  t.after(() => f.store.db.close())
  const agent = f.worker('agent')
  const checker = f.worker('checker')
  const browser = f.worker('browser')
  assert.throws(() => f.launch([agent.id, browser.id]), 'a browser cannot check a reference')
  f.launch([agent.id, checker.id])
  const builds = f.state().plan!.tasks.filter((x) => x.phase !== 'verify')
  for (const _ of builds) await agent.work()
  assert.equal(f.state().run?.state, 'running')
  assert.deepEqual(f.state().run?.result, built)
  assert.equal(browser.poll().lease, undefined)
  const evidence = () => proof(f.store, readRun(f.store, f.p.id, 1)!).examples.map((c) => c.evidence)
  assert.throws(evidence, /Verify the build first/)
  own.mode('proof')
  await checker.work()
  const s = f.state()
  assert.equal(s.run?.state, 'verified')
  assert.deepEqual(s.run?.result, built)
  // Everyone in the project sees what confirmed each example.
  const shown = s.plan!.checks.map((_, i) => (i ? undefined : 'Shown: One credit returned'))
  assert.deepEqual(evidence(), shown)
  // A later release does not hide it.
  f.next()
  assert.equal(f.state().run, undefined)
  assert.deepEqual(evidence(), shown)
  // There is no package to install: the source never reached the studio.
  assert.equal(s.site.proposal, undefined)
  assert.equal(s.running.state, 'unset')
})
test('without a checker the build waits, because an author never confirms its own work', async (t) => {
  program(t)
  const f = studioWith()
  t.after(() => f.store.db.close())
  const agent = f.worker('agent')
  f.launch([agent.id])
  for (const x of f.state().plan!.tasks) if (x.phase !== 'verify') await agent.work()
  assert.equal(agent.poll().lease, undefined)
  assert.equal(f.state().run?.state, 'running')
  assert.equal(f.state().jobs?.at(-1)?.status, 'queued')
})
test('a failed example returns to the agent with the evidence of the checker', async (t) => {
  const own = program(t)
  const f = studioWith()
  t.after(() => f.store.db.close())
  const agent = f.worker('agent')
  const checker = f.worker('checker')
  f.launch([agent.id, checker.id])
  for (const x of f.state().plan!.tasks) if (x.phase !== 'verify') await agent.work()
  own.mode('fail')
  await checker.work()
  own.mode()
  assert.notEqual(f.state().run?.state, 'verified')
  f.tick(600000)
  checker.poll()
  const { input } = agent.take()
  assert.ok(input.phase === 'build')
  assert.equal(input.repair?.finding.evidence, 'Shown: No refund')
  assert.deepEqual(JSON.parse(input.repair!.previous), built)
})
test('an open business question from an own agent becomes a question in the specification', async (t) => {
  const own = program(t)
  const f = studioWith()
  t.after(() => f.store.db.close())
  const agent = f.worker('agent')
  const checker = f.worker('checker')
  f.launch([agent.id, checker.id])
  own.mode('ask')
  await agent.work()
  const saved = f.store.read(f.p.id)
  assert.equal(saved.branches.at(-1)?.versions.at(-1)?.questions[0]?.body, 'Which currency?')
  assert.equal(saved.releases.length, 1)
})
test('a verdict must name every example once, and any other answer fails the attempt', async (t) => {
  const own = program(t)
  assert.deepEqual(await run('checker', verifyTask), {
    clean: true,
    output: { digest: hash(verifyTask.html), checks: [{ key: 'case-1', passed: true }] },
  })
  for (const mode of ['skip', 'extra', 'twice', 'again', 'text']) {
    own.mode(mode)
    assert.deepEqual(await run('checker', verifyTask), { clean: true, failure: 'invalid' }, mode)
  }
  own.mode('text')
  assert.deepEqual(await run('agent', buildTask), { clean: true, failure: 'invalid' })
  own.mode('crash')
  assert.deepEqual(await run('agent', buildTask), { clean: true, failure: 'tool' })
  own.mode('hang')
  assert.deepEqual(await run('agent', buildTask, 700), { clean: true, failure: 'timeout' })
  own.mode()
  // The roles do not mix.
  assert.deepEqual(await run('agent', verifyTask), { clean: true, failure: 'tool' })
  assert.deepEqual(await run('checker', buildTask), { clean: true, failure: 'tool' })
})
test('only the operator names the program, by an absolute path to an executable file', async (t) => {
  const own = program(t)
  for (const value of ['', 'node', './agent.mjs', tmpdir(), own.file + '-missing']) {
    process.env.BAAG_RUNNER_COMMAND = value
    await assert.rejects(probe('agent'), value)
  }
  process.env.BAAG_RUNNER_COMMAND = own.file
  chmodSync(own.file, 0o600)
  await assert.rejects(probe('checker'))
})
test('the check of an own program covers its version, its container and what it leaves behind', async (t) => {
  const own = program(t)
  const line = 'team-agent 2.1'
  const inside = existsSync('/.dockerenv') || existsSync('/run/.containerenv')
  const isolation = inside ? 'verified' : 'unknown'
  const kubernetes = process.env.KUBERNETES_SERVICE_HOST
  delete process.env.KUBERNETES_SERVICE_HOST
  t.after(() => {
    if (kubernetes) process.env.KUBERNETES_SERVICE_HOST = kubernetes
    else delete process.env.KUBERNETES_SERVICE_HOST
  })
  const good = { compatibility: 'verified', tools: 'verified', isolation, cleanup: 'verified' }
  assert.deepEqual(await examine('agent', line, true), { ...good, resources: 'verified' })
  assert.deepEqual(await examine('checker', line, false), { ...good, resources: 'unknown' })
  assert.equal((await examine('agent', 'team-agent 2.0', true)).compatibility, 'failed')
  process.env.KUBERNETES_SERVICE_HOST = '10.0.0.1'
  assert.equal((await examine('agent', line, true)).isolation, 'verified')
  const source = readFileSync(own.file, 'utf8')
  // A program that leaves a process running is stopped and gets no work.
  writeFileSync(own.file, '#!/bin/sh\nsleep 60 >/dev/null 2>&1 &\necho "' + line + '"\n')
  const messy = await examine('agent', line, true)
  assert.equal(messy.tools, 'verified')
  assert.equal(messy.cleanup, 'failed')
  writeFileSync(own.file, '#!/bin/sh\nexit 3\n')
  assert.equal((await examine('agent', line, true)).tools, 'failed')
  writeFileSync(own.file, source)
})
test('an own agent gets the time its operator allows, a built-in client cannot ask for more', (t) => {
  program(t)
  const f = studioWith()
  t.after(() => f.store.db.close())
  assert.throws(() => f.worker('local', 60))
  assert.throws(() => f.worker('agent', 241))
  const agent = f.worker('agent', 60)
  const checker = f.worker('checker')
  assert.equal(f.state().runners.find((r) => r.id === agent.id)?.minutes, 60)
  f.launch([agent.id, checker.id])
  const { lease } = agent.take()
  // The last renewal ends exactly with the allowed hour.
  for (let i = 0; i < 119; i++) {
    f.tick(30000)
    agent.send({ op: 'renew', lease })
  }
  f.tick(30000)
  assert.throws(() => agent.send({ op: 'renew', lease }))
})
