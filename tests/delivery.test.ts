import test from 'node:test'
import assert from 'node:assert/strict'
import { readArtifact } from '../scripts/artifact.ts'
import { studio } from '../src/studio.ts'
import { uid } from '../src/graph.ts'
import { Store, hash } from '../src/store.ts'
import { apply, initialize, ref, publish, type Agent } from '../src/workflow.ts'
import { releasePlan, validatePlan, type Harness } from '../src/delivery/plan.ts'
import { control, status, readRun } from '../src/delivery/control.ts'
import { artifact, receive } from '../src/delivery/worker-api.ts'
import { matches, type Profile } from '../src/delivery/dispatch.ts'
import type { Control, Command } from '../src/delivery/protocol.ts'
import { identity, signer, pairing } from '../src/runner/client.ts'
import { example } from '../src/runner/site.ts'

const origin = 'http://localhost:7410'
const owner: Agent = { channel: 'web', role: 'owner', name: 'Owner', user: 'o' }
function project(graph = studio()) {
  const p = initialize('Training', graph, owner)
  apply(p, { op: 'build', branches: [ref(p.branches[0])], name: 'Initial', base: 0 }, owner)
  publish(p, p.candidates[0], owner, uid(), Date.now())
  return p
}
function fixture() {
  const store = new Store(':memory:')
  const p = project()
  store.save(p)
  let now = Date.now()
  const act = (cmd: Control, a = owner) => store.tx(() => control(store, p, a, cmd, now))
  const state = () => store.tx(() => status(store, p, true, now))
  function worker(harness: Harness = 'local', machine: string = uid(), auto = true) {
    const profile: Profile = { machine, name: harness, harness, version: '1' }
    const key = identity()
    const id = hash(key.key)
    const sign = signer(origin, p.id, key)
    const send = (cmd: Command) => receive(store, origin, sign(cmd, now), now)
    const poll = () => send({ op: 'poll', profile })
    const paired = send(pairing(key, profile))
    assert.equal(paired.status, 'pending')
    const admit: Control = { op: 'admit', runner: id, code: key.code }
    if (auto) act(admit)
    return { poll, send, id, key, profile, sign, admit }
  }
  function start(assigned: string[], retry = true) {
    const plan = state().plan!
    return act({
      op: 'launch',
      engine: 'local',
      assigned,
      plan: plan.id,
      maxStarts: plan.tasks.length * (retry ? 3 : 1),
      consent: true,
    })
  }
  return { store, p, act, state, start, worker, tick: (n: number) => (now += n), now: () => now }
}
test('R3 dry plan covers every item exactly once, rejects cycles and retains the distinction between unknown and empty', () => {
  const p = project(readArtifact('spec/approved/R3.json').graph)
  const plan = releasePlan(p)
  const tasks = plan.tasks
  assert.equal(plan.total, 360)
  assert.equal(tasks.slice(0, -2).flatMap((t) => t.items).length, 360)
  assert.ok(plan.cross.length > 100)
  assert.equal(plan.difference, undefined)
  assert.ok(plan.checks.length >= 14)
  tasks[0].requires = ['build']
  assert.throws(() => validatePlan(p.candidates[0].graph, tasks, plan.checks))
  tasks[0].requires = []
  tasks[0].items.pop()
  assert.throws(() => validatePlan(p.candidates[0].graph, tasks, plan.checks))
})
test('each numeric check references the example and rule used to verify it', () => {
  const p = project()
  const plan = releasePlan(p)
  const samples = p.candidates[0].graph.filter((n) => n.sample)
  assert.ok(samples.length > 1)
  for (const example of samples) {
    const c = plan.checks.find((c) => c.sample === example.id)
    assert.equal(c?.source, example.sample!.rule)
    assert.equal(c?.expected, example.sample!.expected)
    assert.ok(!plan.uncovered.includes(example.id))
    assert.ok(plan.tasks.at(-1)?.items.includes(example.id))
  }
  plan.tasks.at(-1)!.items = plan.tasks.at(-1)!.items.filter((id) => id !== samples[0].id)
  assert.throws(() => validatePlan(p.candidates[0].graph, plan.tasks, plan.checks))
})
test('owner authorization, expiry, origin and signature bind a runner to one project and one session', (t) => {
  const f = fixture()
  t.after(() => f.store.db.close())
  const w = f.worker('local', uid(), false)
  assert.equal(w.poll().status, 'pending')
  assert.deepEqual(status(f.store, f.p, false, f.now()).runners, [])
  assert.throws(() => f.act(w.admit, { ...owner, channel: 'mcp' }))
  assert.throws(() => f.act(w.admit, { ...owner, role: 'editor' }))
  const req = w.sign({ op: 'poll', profile: w.profile }, f.now())
  assert.throws(() => receive(f.store, origin + '0', req, f.now()))
  assert.throws(() => receive(f.store, origin, { ...req, session: uid() }, f.now()))
  receive(f.store, origin, req, f.now())
  assert.throws(() => receive(f.store, origin, req, f.now()))
  f.act(w.admit)
  assert.throws(() => f.act(w.admit))
  assert.equal(w.poll().status, 'idle')
  const other = signer(origin, f.p.id, w.key)
  assert.throws(() =>
    receive(f.store, origin, other({ op: 'poll', profile: w.profile }, f.now()), f.now()),
  )
  assert.throws(() => w.send({ op: 'poll', profile: { ...w.profile, harness: 'claude' } }))
  const exp = f.worker('pi', uid(), false)
  f.tick(600000)
  assert.throws(() => f.act(exp.admit))
})
test('local release, scoped tasks, two harnesses, independent browser evidence and idempotent receipts', (t) => {
  const f = fixture()
  t.after(() => f.store.db.close())
  const w = f.worker()
  const b = f.worker('browser', w.profile.machine)
  const extra = f.worker('local')
  assert.equal(w.poll().status, 'idle')
  assert.equal(b.poll().status, 'idle')
  f.start([w.id, b.id])
  assert.throws(() => f.start([w.id]))
  assert.equal(extra.poll().status, 'idle')
  const plan = f.state().plan!
  for (const task of plan.tasks) {
    const active = task.phase === 'verify' ? b : w
    const proposal = active.poll()
    assert.equal(proposal.status, 'offer')
    assert.equal(proposal.input, undefined)
    assert.equal((active === b ? w : b).poll().status, 'idle')
    const lease = proposal.lease!
    const start = active.send({ op: 'start', lease })
    assert.deepEqual(start, active.send({ op: 'start', lease }))
    const input = start.input!
    assert.equal(input.phase, task.phase)
    const output =
      input.phase === 'verify'
        ? {
            digest: hash(input.html),
            checks: input.checks.map((c) => ({ key: c.key, observed: c.expected })),
          }
        : example(input)
    if (input.phase === 'verify') {
      assert.throws(() =>
        active.send({
          op: 'finish',
          lease,
          clean: true,
          output: { digest: hash(input.html), checks: [] },
        }),
      )
      assert.throws(() => artifact(f.store, readRun(f.store, f.p.id)!))
    }
    const finish = { op: 'finish', lease, output, clean: true } as const
    const receipt = active.send(finish)
    assert.ok(receipt.receipt)
    assert.deepEqual(active.send(finish), receipt)
    assert.throws(() => active.send({ ...finish, output: 'different' }))
  }
  assert.ok(f.state().jobs?.every((j) => j.status === 'done' && j.attempts === 1))
  assert.equal(f.state().run?.state, 'verified')
  assert.match(artifact(f.store, readRun(f.store, f.p.id)!), /^<!doctype html>/)
  assert.equal(f.p.releases[0].mode, 'spec')
  assert.equal(f.store.read(f.p.id).releases.length, 1)
})
test('offers expire after 15 s, presence does not extend 60 s leases and a lost machine stays reserved', (t) => {
  const f = fixture()
  t.after(() => f.store.db.close())
  const w = f.worker()
  f.start([w.id])
  const first = w.poll()
  f.tick(15000)
  assert.throws(() => w.send({ op: 'start', lease: first.lease! }))
  assert.equal(f.state().jobs![0].attempts, 0)
  const second = w.poll()
  const lease = second.lease!
  w.send({ op: 'start', lease })
  assert.notEqual(lease, first.lease)
  f.tick(45000)
  assert.equal(f.state().runners[0].online, false)
  assert.equal(w.poll().status, 'active')
  f.tick(15000)
  assert.throws(() => w.send({ op: 'renew', lease }))
  const state = f.state()
  assert.equal(state.runners[0].quarantine, lease)
  assert.equal(state.jobs![0].attempts, 1)
  f.tick(30000)
  assert.equal(w.poll().status, 'idle')
  w.send({ op: 'clean', lease })
  const third = w.poll()
  assert.equal(third.status, 'offer')
  assert.throws(() => w.send({ op: 'finish', lease, output: 'stale', clean: true }))
  w.send({ op: 'start', lease: third.lease! })
  w.send({ op: 'finish', lease: third.lease!, failure: 'lost', clean: true })
  f.tick(120000)
  assert.equal(w.poll().status, 'idle')
  assert.equal(f.state().jobs![0].status, 'stopped')
})
test('a new release supersedes a running order and never authorizes its replacement', (t) => {
  const f = fixture()
  t.after(() => f.store.db.close())
  const w = f.worker()
  f.start([w.id])
  const lease = w.poll().lease!
  w.send({ op: 'start', lease })
  const p = f.p
  apply(p, { op: 'branch', name: 'Two', base: 1 }, owner)
  const b = p.branches[1]
  apply(
    p,
    { op: 'patch', branch: ref(b), item: 'refund', fields: { title: 'Other' }, note: 'Edit' },
    owner,
  )
  apply(p, { op: 'build', base: 1, branches: [ref(b)], name: 'Two' }, owner)
  publish(p, p.candidates[1], owner, uid(), Date.now())
  f.store.save(p)
  assert.throws(() => w.send({ op: 'finish', lease, output: 'late', clean: true }))
  assert.equal(w.poll().status, 'idle')
  assert.equal(f.state().run, undefined)
  assert.equal(f.state().history[0].state, 'superseded')
  assert.equal(f.state().plan!.changes.length, 1)
  assert.equal(f.state().plan!.difference, undefined)
})
test('a failed browser case returns the exact source for correction and preserves attempts across the retry', (t) => {
  const f = fixture()
  t.after(() => f.store.db.close())
  const w = f.worker('pi')
  const b = f.worker('browser')
  const plan = f.state().plan!
  f.act({
    op: 'launch',
    engine: 'pi',
    assigned: [w.id, b.id],
    plan: plan.id,
    maxStarts: plan.tasks.length * 3,
    consent: true,
  })
  const original = '<!doctype html><html>first</html>'
  for (const task of plan.tasks.slice(0, -1)) {
    const lease = w.poll().lease!
    w.send({ op: 'start', lease })
    w.send({ op: 'finish', lease, clean: true, output: task.id === 'build' ? original : 'brief' })
  }
  const lease = b.poll().lease!
  b.send({ op: 'start', lease })
  const finding = { key: 'case-1', width: 390, reason: 'layout' } as const
  b.send({ op: 'finish', lease, clean: true, failure: 'test', finding })
  assert.equal(w.poll().status, 'idle')
  f.tick(30000)
  const correction = w.poll().lease!
  const { input } = w.send({ op: 'start', lease: correction })
  assert.ok(input?.phase === 'build')
  assert.deepEqual(input.repair, { finding, previous: original })
  const html = '<!doctype html><html>second</html>'
  w.send({ op: 'finish', lease: correction, clean: true, output: html })
  const again = b.poll().lease!
  const changed = b.send({ op: 'start', lease: again }).input
  assert.ok(changed?.phase === 'verify')
  assert.equal(changed.html, html)
  const report = {
    digest: hash(html),
    checks: plan.checks.map((c) => ({ key: c.key, observed: c.expected })),
  }
  b.send({ op: 'finish', lease: again, clean: true, output: report })
  assert.equal(artifact(f.store, readRun(f.store, f.p.id)!), html)
  assert.deepEqual(
    f.state().jobs!.map((j) => j.attempts),
    [1, 2, 2],
  )
})
test('a single start policy cannot retry one task using the budget of a different task', (t) => {
  const f = fixture()
  t.after(() => f.store.db.close())
  const w = f.worker()
  f.start([w.id], false)
  const lease = w.poll().lease!
  w.send({ op: 'start', lease })
  w.send({ op: 'finish', lease, clean: true, failure: 'tool' })
  f.tick(30000)
  assert.equal(w.poll().status, 'idle')
  const state = f.state()
  assert.equal(state.jobs![0].status, 'limit')
  const run = state.run!
  f.act({ op: 'pause', run: run.id, revision: 1 })
  assert.throws(() => f.act({ op: 'resume', run: run.id, revision: 1, maxStarts: 9 }))
  f.act({ op: 'resume', run: run.id, revision: 2, maxStarts: 9 })
  assert.equal(w.poll().status, 'offer')
  assert.equal(f.state().jobs![0].attempts, 1)
})
test('a revoked worker loses its active task and cannot free an unconfirmed slot by reconnecting', (t) => {
  const f = fixture()
  t.after(() => f.store.db.close())
  const w = f.worker()
  f.start([w.id])
  const lease = w.poll().lease!
  w.send({ op: 'start', lease })
  f.act({ op: 'revoke', runner: w.id })
  assert.throws(() => w.send({ op: 'finish', lease, clean: true, output: 'late' }))
  assert.throws(() => w.send(pairing(w.key, w.profile)))
  assert.equal(f.state().runners[0].quarantine, lease)
  assert.throws(() => f.act({ op: 'clear', runner: w.id, lease: uid() }))
  f.act({ op: 'clear', runner: w.id, lease })
  assert.deepEqual(f.state().runners, [])
})
test('lease admission truth table includes clock rollback, exact expiry and every identity mismatch', () => {
  const lease = {
    id: 'grant',
    machine: 'host',
    runner: 'worker',
    session: 'session',
    issued: 100,
    expires: 200,
    generation: 3,
  }
  let accepted = 0
  for (const phase of ['ready', 'pending', 'revoked', 'draining'] as const)
    for (const now of [99, 100, 199, 200, 201])
      for (let mask = 0; mask < 16; mask++) {
        const runner = {
          id: mask & 1 ? 'other' : 'worker',
          machine: mask & 2 ? 'other' : 'host',
          session: mask & 4 ? 'other' : 'session',
          phase,
        }
        const valid = matches(lease, runner, mask & 8 ? 'other' : 'grant', now)
        assert.equal(
          valid,
          (phase === 'ready' || phase === 'draining') && (now === 100 || now === 199) && mask === 0,
        )
        if (valid) accepted++
      }
  assert.equal(accepted, 4)
})
