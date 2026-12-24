import test from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { websiteHandler, checkWebsite, websiteOrigin } from '../src/website.ts'
import assert from 'node:assert/strict'
import { readArtifact } from '../scripts/artifact.ts'
import { sourceKey } from '../src/delivery/repository.ts'
import { studio } from '../src/studio.ts'
import { uid } from '../src/graph.ts'
import { Store, hash } from '../src/store.ts'
import { apply, initialize, ref, publish, type Agent } from '../src/workflow.ts'
import { releasePlan, validatePlan, type Harness } from '../src/delivery/plan.ts'
import { control, status, readRun } from '../src/delivery/control.ts'
import { applyAllocation } from '../src/delivery/usage.ts'
import { records, recordAction } from '../src/delivery/records.ts'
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
function fixture(graph = studio()) {
  const store = new Store(':memory:')
  const p = project(graph)
  store.save(p)
  let now = Date.now()
  const act = (cmd: Control, a = owner) => store.tx(() => control(store, p, a, cmd, now))
  const state = () => store.tx(() => status(store, p, true, now))
  function worker(
    harness: Harness = 'local',
    machine: string = uid(),
    auto = true,
    resources?: string[],
    repository?: Profile['repository'],
  ) {
    const profile: Profile = {
      machine,
      name: harness,
      harness,
      version: '1',
      ...(resources ? { resources } : {}),
      ...(repository ? { repository } : {}),
    }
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
test('owner commits to one repository revision and one list of files across builders', () => {
  const f = fixture()
  const m = {
    name: 'Lessons',
    base: 'b'.repeat(40),
    files: [{ path: 'public/index.html', digest: hash('base') }],
  }
  const builder = f.worker('local', uid(), true, undefined, m)
  const browser = f.worker('browser')
  const other = f.worker('local', uid(), true, undefined, { ...m, base: 'c'.repeat(40) })
  const assigned = [builder.id, browser.id]
  const plan = f.state().plan!
  assert.throws(() => f.worker('browser', uid(), true, undefined, m))
  assert.throws(() => f.start(assigned))
  const cmd = {
    op: 'launch',
    engine: 'local',
    plan: plan.id,
    assigned,
    source: sourceKey(m),
    consent: true,
    maxStarts: plan.tasks.length * 3,
  } as const
  assert.throws(() => f.act({ ...cmd, source: hash('unknown') }))
  assert.throws(() => f.act({ ...cmd, assigned: [...assigned, other.id] }))
  assert.throws(() => f.act({ ...cmd, assigned: [browser.id] }))
  f.act(cmd)
  assert.deepEqual(f.state().run?.repository, m)
  assert.equal(status(f.store, f.p, false, f.now()).run?.repository, undefined)
  assert.throws(() =>
    builder.send({ op: 'poll', profile: { ...builder.profile, repository: other.profile.repository } }),
  )
  assert.equal(other.poll().lease, undefined)
  assert.ok(builder.poll().lease)
  f.store.db.close()
})
test('R3 plan owns every domain item once and supplies shared actors as context, rejecting dependency cycles', () => {
  const p = project(readArtifact('spec/approved/R3.json').graph)
  const plan = releasePlan(p)
  const tasks = plan.tasks
  assert.equal(plan.total, 360)
  const briefs = tasks.slice(0, -2)
  const owned = briefs.flatMap((t) => t.items)
  assert.equal(owned.length, 344)
  assert.equal(new Set(owned).size, 344)
  assert.equal(new Set([...owned, ...briefs.flatMap((t) => t.context ?? [])]).size, 360)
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
function installedFixture(graph = studio()) {
  const f = fixture(graph)
  const compiler = f.worker()
  const browser = f.worker('browser')
  function build() {
    f.start([compiler.id, browser.id])
    for (const task of f.state().plan!.tasks) {
      const cli = task.phase === 'verify' ? browser : compiler
      const lease = cli.poll().lease!
      const input = cli.send({ op: 'start', lease }).input!
      assert.notEqual(input.phase, 'deploy')
      if (input.phase === 'deploy') throw Error('Unapproved deployment')
      cli.send({
        op: 'finish',
        lease,
        clean: true,
        output:
          input.phase === 'verify'
            ? {
                digest: hash(input.html),
                checks: input.checks.map((c) => ({ key: c.key, observed: c.expected })),
              }
            : example(input),
      })
    }
  }
  function next(fields: { title?: string; later?: true } = {}) {
    const p = f.p
    const base = p.releases.length
    apply(p, { op: 'branch', name: 'Next', base }, owner)
    const b = p.branches.at(-1)!
    apply(
      p,
      {
        op: 'patch',
        branch: ref(b),
        item: 'refund',
        fields: { title: 'Policy ' + base, ...fields },
        note: 'Edit',
      },
      owner,
    )
    apply(p, { op: 'build', base, name: 'Next', branches: [ref(b)] }, owner)
    publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
    f.store.save(p)
    build()
  }
  function cmd(op: 'install' | 'observe' | 'rollback' = 'install') {
    const s = f.state().site
    const { plan, digest } = (op === 'install' ? s.proposal : op === 'observe' ? s.current : s.previous)!
    return {
      op,
      revision: s.revision,
      observer: browser.id,
      until: f.now() + 300000,
      plan,
      digest,
      recover: true,
    } as const
  }
  function inspect(fail = false) {
    const lease = browser.poll().lease!
    const input = browser.send({ op: 'start', lease }).input!
    assert.ok(input.phase === 'verify')
    const proof = {
      digest: hash(input.html),
      checks: input.checks.map((c) => ({ key: c.key, observed: c.expected })),
    }
    const finish: Command = fail
      ? { op: 'finish', lease, clean: true, failure: 'test' }
      : { op: 'finish', lease, clean: true, output: proof }
    assert.throws(() =>
      browser.send({ op: 'finish', lease, clean: true, output: { ...proof, digest: 'other' } }),
    )
    const receipt = browser.send(finish)
    assert.deepEqual(browser.send(finish), receipt)
  }
  build()
  return { ...f, compiler, browser, cmd, inspect, next }
}
test('a release cannot publish on its own and the same installation command cannot replace a newer one', (t) => {
  const f = installedFixture()
  t.after(() => f.store.db.close())
  const request = f.cmd()
  assert.equal(f.state().site.state, 'empty')
  assert.throws(() => f.act(request, { ...owner, channel: 'mcp' }))
  assert.throws(() => f.act({ ...request, until: f.now() }))
  assert.throws(() => f.act({ ...request, digest: hash('other') }))
  assert.throws(() => f.act({ ...request, observer: f.compiler.id }))
  assert.equal(f.state().site.history.length, 0)
  f.act(request)
  assert.equal(f.state().site.state, 'checking')
  assert.throws(() => f.act(request))
  f.inspect()
  assert.equal(f.state().site.state, 'confirmed')
  assert.throws(() => f.act(request))
  f.next()
  assert.equal(f.state().site.current?.release, 1)
  f.act(f.cmd())
  f.inspect(true)
  assert.equal(f.state().site.state, 'recovering')
  assert.equal(f.state().site.current?.release, 1)
  f.inspect()
  assert.equal(f.state().site.state, 'restored')
  assert.equal(f.state().site.current?.release, 1)
  assert.equal(f.state().plan!.release, 2)
  f.act(f.cmd())
  f.inspect()
  assert.equal(f.state().site.current?.release, 2)
  f.act(f.cmd('rollback'))
  f.inspect()
  assert.equal(f.state().site.current?.release, 1)
  assert.equal(f.state().site.state, 'restored')
  assert.equal(f.state().history.length, 2)
})
test('lost post-install response restores the safe pointer without claiming health, and the late runner cannot mark it live', (t) => {
  const f = installedFixture()
  t.after(() => f.store.db.close())
  f.act(f.cmd())
  f.inspect()
  f.next()
  f.act(f.cmd())
  const lease = f.browser.poll().lease!
  f.browser.send({ op: 'start', lease })
  f.tick(60001)
  assert.equal(f.state().site.state, 'unknown')
  assert.equal(f.state().site.current?.release, 1)
  assert.throws(() => f.browser.send({ op: 'finish', lease, clean: true, failure: 'lost' }))
  assert.throws(() => f.act(f.cmd()))
  f.browser.send({ op: 'clean', lease })
  f.browser.poll()
  f.act(f.cmd('observe'))
  f.inspect()
  assert.equal(f.state().site.state, 'confirmed')
  f.tick(86400000)
  assert.equal(f.state().site.state, 'stale')
  f.store.run("UPDATE installed_packages SET body='drift'")
  assert.equal(f.state().site.state, 'unknown')
  assert.equal(f.state().site.reason, 'drift')
  const s = f.state().site
  f.act({ op: 'withdraw', revision: s.revision, digest: s.current!.digest })
  assert.equal(f.state().site.state, 'empty')
})
test('local status and application both close if stored criteria drift but the bytes still match', (t) => {
  const f = installedFixture()
  t.after(() => f.store.db.close())
  f.act(f.cmd())
  f.inspect()
  assert.equal(f.state().site.state, 'confirmed')
  f.store.run(
    "UPDATE delivery_runs SET body=json_set(body,'$.plan.checks[0].expected','unreviewed term')",
  )
  assert.throws(() => records(f.store, f.p, owner, f.now()))
  const site = f.state().site
  assert.equal(site.reason, 'drift')
  assert.equal(site.state, 'unknown')
  assert.equal(site.history[0].reason, 'drift')
  assert.equal(f.state().site.revision, site.revision)
  assert.throws(() => f.act(f.cmd('observe')))
})

test('a substitute browser, a wrong key or a revoked observer cannot continue a publication', (t) => {
  const f = installedFixture()
  t.after(() => f.store.db.close())
  const spare = f.worker('browser')
  f.act(f.cmd())
  assert.equal(spare.poll().status, 'idle')
  const lease = f.browser.poll().lease!
  assert.throws(() => spare.send({ op: 'start', lease }))
  f.act({ op: 'revoke', runner: f.browser.id })
  assert.equal(f.state().site.state, 'empty')
  assert.throws(() => f.browser.send({ op: 'start', lease }))
})

test('a design question can only target a scoped item, creates one draft on replay, and never becomes the brief', (t) => {
  const f = fixture()
  t.after(() => f.store.db.close())
  const w = f.worker('pi')
  const plan = f.state().plan!
  f.act({
    op: 'launch',
    assigned: [w.id],
    engine: 'pi',
    plan: plan.id,
    maxStarts: plan.tasks.length,
    consent: true,
  })
  const lease = w.poll().lease!
  w.send({ op: 'start', lease })
  const ask = (item: string) =>
    w.send({
      op: 'finish',
      lease,
      clean: true,
      output: JSON.stringify({
        clarification: { item, question: 'Should a delayed confirmation change the refund?' },
      }),
    })
  assert.throws(() => ask('absent'))
  assert.deepEqual(ask('refund'), ask('refund'))
  const project = f.store.read(f.p.id)
  assert.equal(project.branches.length, 2)
  const b = project.branches.at(-1)!
  assert.equal(b.versions.at(-1)?.questions[0].item, 'refund')
  assert.deepEqual(b.versions.at(-1)?.graph, project.candidates[0].graph)
  assert.equal(project.releases.length, 1)
  assert.equal(f.state().jobs![0].question?.branch, b.id)
  assert.equal(w.poll().status, 'idle')
})
test('a configured secret marker cannot leak into results, audit or retries', (t) => {
  const f = fixture()
  t.after(() => f.store.db.close())
  const save = process.env.BAAG_BLOCKED_OUTPUT
  const marker = uid()
  process.env.BAAG_BLOCKED_OUTPUT = marker
  t.after(() => {
    if (save === undefined) delete process.env.BAAG_BLOCKED_OUTPUT
    else process.env.BAAG_BLOCKED_OUTPUT = save
  })
  const w = f.worker()
  f.start([w.id])
  const lease = w.poll().lease!
  w.send({ op: 'start', lease })
  w.send({ op: 'finish', lease, clean: true, output: 'example ' + marker })
  assert.equal(f.state().jobs![0].failure, 'sensitive')
  assert.equal(w.poll().status, 'idle')
  for (const table of ['delivery_results', 'delivery_runs', 'delivery_log', 'projects'])
    assert.ok(!JSON.stringify(f.store.all('SELECT * FROM ' + table)).includes(marker))
})
test('AC52 checks the boundary again at confirmation, isolates accounts and rejects a quote after a switch', (t) => {
  const f = installedFixture()
  t.after(() => f.store.db.close())
  f.store.run("INSERT INTO users VALUES(?,?,'x',NULL)", owner.user, owner.name)
  f.act(f.cmd())
  f.inspect()
  const revision = f.state().site.revision
  const act = (c: Parameters<typeof recordAction>[3], a = owner) =>
    f.store.tx(() => recordAction(f.store, f.p, a, c, f.now()))
  const booking = act({ op: 'book', rule: 'refund', starts: f.now() + 120 * 60000, revision }).id!
  const first = act({ op: 'quote', booking })
  assert.equal(first.terms?.credit, 1)
  f.tick(60000)
  assert.throws(() => act({ op: 'confirm', booking, quote: first.quote! }))
  const second = act({ op: 'quote', booking })
  assert.equal(second.terms?.credit, 0)
  assert.throws(() => act({ op: 'quote', booking }, { ...owner, user: uid() }))
  assert.throws(() => act({ op: 'confirm', booking, quote: second.quote! }, { ...owner, role: 'viewer' }))
  assert.equal(act({ op: 'confirm', booking, quote: second.quote! }).final?.credit, 0)
  const next = act({ op: 'book', rule: 'refund', starts: f.now() + 180 * 60000, revision }).id!
  const q = act({ op: 'quote', booking: next }).quote!
  f.browser.poll()
  f.act(f.cmd('observe'))
  f.inspect()
  assert.throws(() => act({ op: 'confirm', booking: next, quote: q }))
  const current = act({ op: 'quote', booking: next }).quote!
  for (let i = 0; i < 2; i++)
    assert.equal(act({ op: 'confirm', booking: next, quote: current }).final?.credit, 1)
  assert.equal(records(f.store, f.p, owner, f.now()).balance, 1)
})
test('PL1 a planned rule never decides in a running application, and marking a built rule removes it', (t) => {
  const graph = studio()
  // A complete second policy with its own examples, described for next year.
  const vip = graph.flatMap((n) =>
    n.id === 'refund' || n.sample?.rule === 'refund'
      ? [
          {
            ...structuredClone(n),
            id: 'vip-' + n.id,
            title: 'VIP ' + n.title,
            links: n.links.map((l) => (l.to === 'refund' ? { ...l, to: 'vip-refund' } : l)),
            ...(n.sample ? { sample: { ...n.sample, rule: 'vip-refund' } } : {}),
          },
        ]
      : [],
  )
  // Checks outside the policy, so that something can be built without it.
  const spare = {
    id: 'spare',
    kind: 'example' as const,
    title: 'Class started',
    text: 'The customer is late.',
    context: '',
    source: '',
    links: [{ type: 'tests' as const, to: 'step' }],
    choices: [
      { label: 'Cancel', outcome: 'Too late to cancel', source: 'step' },
      { label: 'Come anyway', outcome: 'The booking stays', source: 'step' },
    ],
  }
  const f = installedFixture([...graph, spare, ...vip.map((n) => ({ ...n, later: true as const }))])
  t.after(() => f.store.db.close())
  f.store.run("INSERT INTO users VALUES(?,?,'x',NULL)", owner.user, owner.name)
  f.act(f.cmd())
  f.inspect()
  const list = () => records(f.store, f.p, owner, f.now())
  const act = (c: Parameters<typeof recordAction>[3]) =>
    f.store.tx(() => recordAction(f.store, f.p, owner, c, f.now()))
  const book = (rule: string) =>
    act({ op: 'book', rule, starts: f.now() + 180 * 60000, revision: f.state().site.revision })
  assert.deepEqual(
    list().tables.map((r) => r.rule),
    ['refund'],
  )
  assert.throws(() => book('vip-refund'))
  assert.equal(list().items.length, 0)
  const booking = book('refund').id!

  // The policy leaves the product. Its open booking can earn nothing any more.
  f.browser.poll()
  f.next({ later: true })
  assert.deepEqual(f.state().plan!.removed, [
    { id: 'refund', title: 'Class credit refund', kind: 'removed' },
  ])
  f.act(f.cmd())
  f.inspect()
  assert.deepEqual(list().tables, [])
  assert.throws(() => act({ op: 'quote', booking }))
  assert.throws(() => book('refund'))
  assert.equal(list().balance, 0)
})
test('AC44 project allocation covers simultaneous offers, retries, repeated events and late service updates', (t) => {
  const f = fixture()
  t.after(() => f.store.db.close())
  const p = f.p
  const before = {
    event: uid(),
    sequence: 1,
    from: f.now() - 1,
    until: f.now() + 86400000,
    name: 'Test',
    included: 1,
    parallel: 1,
  }
  const apply = (data: unknown) => applyAllocation(f.store, p.id, data, f.now())
  assert.equal(apply(before), 'applied')
  const w = f.worker(),
    b = f.worker('browser')
  f.start([w.id, b.id])
  const offer = w.poll()
  assert.equal(f.state().usage!.held, 1)
  assert.throws(() => apply({ ...before, event: uid(), sequence: 2, included: 3 }))
  const lease = offer.lease!
  for (let i = 0; i < 2; i++) w.send({ op: 'start', lease })
  assert.equal(f.state().usage!.used, 1)
  assert.equal(f.state().usage!.held, 0)
  const result = { op: 'finish', lease, clean: true, output: 'brief' } as const
  assert.deepEqual(w.send(result), w.send(result))
  assert.equal(w.poll().status, 'idle')
  assert.equal(f.state().usage!.cause, 'emptyBudget')
  assert.equal(f.state().events.filter((e) => e.action === 'emptyBudget').length, 1)
  assert.equal(apply({ ...before, event: uid(), sequence: 3, included: 3 }), 'applied')
  assert.equal(apply(before), 'duplicate')
  assert.throws(() => apply({ ...before, event: uid(), sequence: 2 }))
  assert.throws(() => apply({ ...before, included: 4 }))
  assert.equal(f.state().usage!.remaining, 2)
  assert.equal(w.poll().status, 'offer')
  f.tick(15001)
  assert.equal(f.state().usage!.remaining, 2)
  assert.equal(f.state().usage!.held, 0)
})
test('an installation cannot use the last start if its rollback would be left unverified', (t) => {
  const f = installedFixture()
  t.after(() => f.store.db.close())
  f.act(f.cmd())
  f.inspect()
  f.next()
  const from = f.now() + 1
  f.tick(1)
  const policy = {
    event: uid(),
    sequence: 1,
    from,
    until: from + 86400000,
    name: 'Safety',
    included: 1,
    parallel: 1,
  }
  applyAllocation(f.store, f.p.id, policy, f.now())
  assert.throws(() => f.act(f.cmd()))
  assert.equal(f.state().site.current?.release, 1)
  assert.equal(f.state().usage!.held, 0)
  applyAllocation(f.store, f.p.id, { ...policy, event: uid(), sequence: 2, included: 2 }, f.now())
  f.act(f.cmd())
  assert.equal(f.state().usage!.held, 2)
  f.inspect(true)
  assert.equal(f.state().usage!.held, 1)
  f.inspect()
  assert.equal(f.state().usage!.used, 2)
  assert.equal(f.state().site.state, 'restored')
})

test('AC27 and AC50 shared named capacity is all or nothing across machines and held through quarantine', (t) => {
  const f = fixture(readArtifact('spec/approved/R3.json').graph)
  t.after(() => f.store.db.close())
  const a = f.worker('local', uid(), true, ['chrome', 'storage'])
  const b = f.worker('local', uid(), true, ['storage', 'gpu'])
  const c = f.worker('local', uid(), true, ['gpu'])
  f.start([a.id, b.id, c.id])
  const first = a.poll()
  assert.ok(first.lease)
  a.send({ op: 'start', lease: first.lease })
  assert.equal(b.poll().status, 'idle')
  assert.throws(() => b.send({ op: 'poll', profile: { ...b.profile, resources: ['other'] } }))
  const third = c.poll()
  assert.equal(third.status, 'offer')
  assert.equal(f.store.all('select * from resource_slots').length, 3)
  f.tick(60001)
  assert.equal(b.poll().status, 'idle')
  assert.equal(f.store.all('select * from resource_slots').length, 2)
  a.send({ op: 'clean', lease: first.lease })
  assert.equal(f.store.all('select * from resource_slots').length, 0)
  assert.equal(b.poll().status, 'offer')
  assert.equal(f.store.all('select * from resource_slots').length, 2)
})

test('AC49 planner and reviewer outages are distinct and withhold both offers and unstarted work', (t) => {
  const old = process.env.BAAG_PLANNING
  const f = fixture()
  t.after(() => {
    if (old === undefined) delete process.env.BAAG_PLANNING
    else process.env.BAAG_PLANNING = old
    f.store.db.close()
  })
  const w = f.worker()
  const plan = f.state().plan!
  const launch = {
    op: 'launch',
    engine: 'local',
    assigned: [w.id],
    plan: plan.id,
    maxStarts: plan.tasks.length,
    consent: true,
  } as const
  const tryLaunch = () => f.act({ ...launch, assigned: [...launch.assigned] })
  process.env.BAAG_PLANNING = 'off'
  assert.equal(f.state().planReview.state, 'plannerUnavailable')
  assert.equal(f.state().plan, undefined)
  assert.throws(tryLaunch, /Planner unavailable/)
  assert.equal(w.poll().status, 'idle')
  assert.equal(f.store.read(f.p.id).releases.length, 1)
  process.env.BAAG_PLANNING = 'preview'
  assert.equal(f.state().plan!.id, plan.id)
  assert.equal(f.state().planReview.state, 'reviewUnavailable')
  assert.throws(tryLaunch, /review unavailable/i)
  assert.equal(f.state().run, undefined)
  assert.equal(w.poll().status, 'idle')
  process.env.BAAG_PLANNING = 'local'
  tryLaunch()
  const lease = w.poll().lease!
  process.env.BAAG_PLANNING = 'preview'
  assert.equal(w.poll().status, 'idle')
  assert.throws(() => w.send({ op: 'start', lease }), /review unavailable/i)
  assert.equal(f.state().jobs![0].attempts, 0)
  process.env.BAAG_PLANNING = 'local'
  assert.equal(w.send({ op: 'start', lease }).status, 'active')
  process.env.BAAG_PLANNING = 'off'
  assert.equal(w.send({ op: 'finish', lease, clean: true, output: 'ok' }).status, 'received')
  assert.equal(w.poll().status, 'idle')
  process.env.BAAG_PLANNING = 'local'
  assert.equal(w.poll().status, 'offer')
})

test('AC21 changes to removed scope, cross-area links, cases or added task rights prevent assignment', (t) => {
  const f = fixture()
  t.after(() => f.store.db.close())
  const w = f.worker()
  f.start([w.id])
  const original = readRun(f.store, f.p.id)!
  const corrupt = (edit: (plan: typeof original.plan) => void, issue: string) => {
    const copy = structuredClone(original)
    edit(copy.plan)
    f.store.run('UPDATE delivery_runs SET body=? WHERE id=?', JSON.stringify(copy), copy.id)
    assert.deepEqual(f.state().planReview, { state: 'rejected', issue })
    assert.equal(w.poll().status, 'idle')
    assert.equal(f.store.get('SELECT lease FROM runner_slots'), undefined)
  }
  corrupt((p) => p.removed.push({ id: 'extra', title: 'Extra', kind: 'removed' }), 'removals')
  corrupt((p) => p.cross.push({ from: 'unknown', type: 'ref', to: 'refund' }), 'scope')
  corrupt((p) => (p.checks[0].expected = 'unreviewed'), 'criteria')
  corrupt((p) => Object.assign(p.tasks[0], { permission: 'extra' }), 'scope')
  corrupt((p) => p.tasks[0].requires.push('build'), 'dependencies')
  corrupt((p) => (p.id = uid()), 'source')
})
test('only a distinct product origin may serve published files', () => {
  const base = new URL('https://studio.private.test')
  assert.equal(websiteOrigin('https://school.private.test', base).hostname, 'school.private.test')
  for (const invalid of [
    'https://studio.private.test:8011',
    'https://site.studio.private.test',
    'https://private.test',
    'http://127.0.0.1:7411',
    'https://user@product.test',
    'https://product.test/path',
  ])
    assert.throws(() => websiteOrigin(invalid, base))
})
test('static publication is independently authorized, observed, rolled back and withdrawn without publishing another version', async (t) => {
  const f = installedFixture()
  t.after(() => f.store.db.close())
  let endpoint: ReturnType<typeof websiteHandler>
  const server = createServer((req, res) => endpoint(req, res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const url = websiteOrigin('http://127.0.0.1:' + addr.port, new URL('http://localhost:7410'))
  const origin = url.origin
  f.store.website = { project: f.p.id, origin }
  endpoint = websiteHandler(f.store, url)
  const read = (path = '/') => fetch(origin + path)
  const open = () => {
    const s = f.state().site
    return {
      op: 'publishSite',
      origin,
      revision: f.state().website!.revision,
      stage: s.revision,
      digest: s.current!.digest,
    } as const
  }
  f.act(f.cmd())
  assert.throws(() => f.act(open()))
  f.inspect()
  assert.equal((await read()).status, 404)
  const first = open()
  assert.throws(() => f.act(first, { ...owner, role: 'editor' }))
  assert.throws(() => f.act({ ...first, origin: 'https://unrelated.test' }))
  assert.throws(() => f.act({ ...first, digest: hash('other') }))
  assert.throws(() => f.act({ ...first, stage: first.stage + 1 }))
  f.act(first)
  assert.throws(() => f.act(first))
  assert.equal(f.state().website!.state, 'waiting')
  await checkWebsite(f.store, url, addr.port)
  f.tick(1000)
  assert.equal(f.state().website!.state, 'serving')
  const page = await read()
  assert.equal(page.status, 200)
  assert.equal(page.headers.get('set-cookie'), null)
  assert.equal(hash(await page.text()), first.digest)
  for (const path of ['/api/me', '/api/health', '/mcp', '/.git/config', '/private.txt'])
    assert.equal((await read(path)).status, 404)
  assert.equal((await fetch(origin, { method: 'POST' })).status, 404)
  f.next()
  f.act(f.cmd())
  assert.equal(hash(await (await read()).text()), first.digest)
  f.inspect()
  const second = open()
  f.act(second)
  const next = f.state().website!
  assert.equal(next.state, 'waiting')
  assert.equal(hash(await (await read()).text()), second.digest)
  f.act({ op: 'revertSite', origin, digest: next.previous!.digest, revision: next.revision })
  assert.equal(hash(await (await read()).text()), first.digest)
  assert.equal(f.state().site.current?.release, 2)
  const current = f.state().website!
  f.act({ op: 'unpublishSite', digest: current.withdraw!, origin, revision: current.revision })
  assert.equal((await read()).status, 404)
  f.act(open())
  f.store.run("UPDATE websites SET current='corrupt'")
  assert.equal(f.state().website!.state, 'corrupt')
  assert.equal((await read()).status, 404)
  const bad = f.state().website!
  f.act({ op: 'unpublishSite', digest: bad.withdraw!, origin, revision: bad.revision })
  assert.equal(f.state().website!.state, 'empty')
})
