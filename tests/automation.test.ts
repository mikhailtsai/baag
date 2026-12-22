import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createServer, type RequestListener } from 'node:http'
import { once } from 'node:events'
import { uid } from '../src/graph.ts'
import { hash, Store } from '../src/store.ts'
import { apply, initialize, publish, ref } from '../src/workflow.ts'
import { studio } from '../src/studio.ts'
import { control, readRun, status } from '../src/delivery/control.ts'
import { resetAccount } from '../src/recovery.ts'
import { maintainAutomation, queueRelease } from '../src/delivery/automation.ts'
import { receive } from '../src/delivery/worker-api.ts'
import { identity, pairing, signer } from '../src/runner/client.ts'
import { perform, probe } from '../src/runner/harness.ts'
import { deployGitlab } from '../src/runner/gitlab.ts'
import { example } from '../src/runner/site.ts'
import { assets } from '../src/delivery/publication.ts'
import type { Profile } from '../src/delivery/dispatch.ts'
import type { AutomationSettings, Command, Control } from '../src/delivery/protocol.ts'

function setup(file = ':memory:', apps = false) {
  let db = new Store(file),
    now = Date.now()
  const a = { channel: 'web', role: 'owner', name: 'Owner', user: uid() } as const
  const p = initialize('Lessons', studio(), a)
  const pid = p.id,
    origin = 'http://localhost:7410'
  db.save(p)
  db.run('INSERT INTO users VALUES(?,?,?,NULL)', a.user, a.name, 'unused')
  db.run('INSERT INTO members VALUES(?,?,?)', pid, a.user, 'owner')
  const act = (cmd: Control) => db.tx(() => control(db, p, a, cmd, now))
  const state = () => db.tx(() => status(db, p, true, now))
  const tick = (ms = 1) => maintainAutomation(db, (now += ms))
  const worker = (kind: Profile['harness'], target?: Profile['target']) => {
    const cred = identity(),
      sign = signer(origin, pid, cred)
    const profile = {
      machine: uid(),
      harness: kind,
      name: kind,
      version: '1',
      ...(apps && kind !== 'devops' ? { app: true as const } : {}),
      ...(target ? { target } : {}),
    }
    const send = (cmd: Command) => receive(db, origin, sign(cmd, now), now)
    const id = hash(cred.key),
      poll = () => send({ op: 'poll', profile })
    send(pairing(cred, profile))
    act({ op: 'admit', runner: id, code: cred.code })
    poll()
    const start = () => {
      const lease = poll().lease!
      assert.ok(lease, kind + ': no lease')
      const input = send({ op: 'start', lease }).input!
      return {
        lease,
        input,
        finish: (output: unknown) => send({ op: 'finish', lease, clean: true, output }),
      }
    }
    return { id, send, poll, start }
  }
  const builder = worker('local'),
    browser = worker('browser')
  const local = { kind: 'studio' as const, origin: 'http://127.0.0.1:7411' }
  db.website = { project: pid, origin: local.origin }
  const settings: AutomationSettings = {
    instructions: 'Use Spanish labels',
    builders: [builder.id],
    browsers: [browser.id],
    destination: local,
  }
  const enable = (s = settings) =>
    act({ op: 'automate', consent: true, revision: state().automation.revision, settings: s })
  const release = () =>
    db.tx(() => {
      const base = p.releases.length
      if (base) {
        apply(p, { op: 'branch', name: 'Next', base }, a)
        apply(
          p,
          {
            op: 'patch',
            branch: ref(p.branches.at(-1)!),
            item: 'refund',
            fields: { title: 'Policy ' + base },
            note: 'Next',
          },
          a,
        )
      }
      apply(p, { op: 'build', name: 'Lesson', base, branches: [ref(p.branches.at(-1)!)] }, a)
      publish(p, p.candidates.at(-1)!, a, uid(), now)
      queueRelease(db, p, a, status(db, p, true, now).automation.revision, now)
      db.save(p)
    })
  const build = () => {
    tick()
    for (const task of state().plan!.tasks) {
      const { input, finish } = (task.phase === 'verify' ? browser : builder).start()
      if (input.phase === 'verify') {
        finish({
          digest: hash(input.html),
          checks: input.checks.map((c) => ({ key: c.key, observed: c.expected })),
        })
      } else {
        assert.ok(input.phase !== 'deploy')
        assert.equal(input.instructions, settings.instructions)
        finish(example(input))
      }
    }
    tick()
  }
  const install = () => {
    const { input, finish } = browser.start()
    assert.equal(input.phase, 'verify')
    finish({
      digest: hash(input.html),
      checks: input.checks.map((c) => ({ key: c.key, observed: c.expected })),
    })
    tick()
  }
  return {
    get db() {
      return db
    },
    p,
    owner: a,
    worker,
    act,
    tick,
    release,
    enable,
    settings,
    build,
    install,
    state,
    builder,
    browser,
    restart: () => {
      const site = db.website
      db.db.close()
      db = new Store(file)
      db.website = site
    },
    time: () => now,
  }
}
test('application delivery requires a matching project, actual destination and compatible runners', (t) => {
  for (const compatible of [false, true]) {
    const f = setup(':memory:', compatible)
    t.after(() => f.db.db.close())
    const target = { projectId: f.p.id, service: uid(), origin: 'http://127.0.0.1:7420' }
    assert.throws(() => f.worker('devops', { ...target, projectId: uid() }))
    assert.throws(() => f.worker('devops', { ...target, origin: 'https://other.project.test' }))
    const dev = f.worker('devops', target)
    const s = { ...f.settings, destination: { kind: 'service' as const, runner: dev.id, target } }
    assert.throws(() =>
      f.enable({ ...s, destination: { ...s.destination, target: { ...target, service: uid() } } }),
    )
    if (!compatible) assert.throws(() => f.enable(s))
    else f.enable(s)
    assert.equal(f.state().automation.enabled, compatible)
  }
})
test('owner enables before R1, the job survives restarts, publishes only after two checks and reports live only after observation', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cycle-')),
    f = setup(join(root, 'data.sqlite'))
  t.after(() => {
    f.db.db.close()
    rmSync(root, { recursive: true, force: true })
  })
  assert.throws(() => f.enable({ ...f.settings, browsers: [f.builder.id] }))
  assert.throws(() =>
    control(
      f.db,
      f.p,
      { ...f.owner, channel: 'mcp' },
      { op: 'automate', revision: 0, settings: f.settings, consent: true },
      f.time(),
    ),
  )
  f.enable()
  assert.equal(f.state().automation.enabled, true)
  f.release()
  f.restart()
  f.tick()
  f.restart()
  f.build()
  assert.equal(assets(f.db), undefined)
  assert.equal(f.state().site.state, 'checking')
  f.restart()
  f.install()
  const web = assets(f.db)!
  assert.equal(web.release, 1)
  assert.equal(f.state().automation.cycle?.stage, 'observe')
  f.db.website!.observation = { revision: web.revision, time: f.time(), ok: true }
  f.tick()
  assert.equal(f.state().automation.cycle?.stage, 'live')
  assert.equal(f.state().history.length, 1)
  f.release()
  f.build()
  assert.equal(assets(f.db)?.release, 1)
  f.install()
  assert.equal(assets(f.db)?.release, 2)
  assert.equal(f.state().history.length, 2)
  assert.equal(f.state().website?.previous?.release, 1)
})
test('failure on the installed copy keeps the last good website and retry does not repeat development', (t) => {
  const f = setup()
  t.after(() => f.db.db.close())
  f.enable()
  f.release()
  f.build()
  f.install()
  const web = assets(f.db)!
  f.db.website!.observation = { revision: web.revision, time: f.time(), ok: true }
  f.tick()
  assert.ok(f.state().automation.observed)
  f.release()
  f.build()
  const { lease } = f.browser.start()
  f.browser.send({ op: 'finish', lease, clean: true, failure: 'test' })
  f.install() // Verify the recovered previous installation.
  assert.equal(f.state().site.state, 'restored')
  assert.equal(f.state().automation.cycle?.reason, 'installationFailed')
  assert.equal(assets(f.db)?.release, 1)
  f.act({ op: 'retryDelivery', release: 2, revision: 1 })
  f.tick()
  f.install()
  assert.equal(assets(f.db)?.release, 2)
  assert.deepEqual(
    f.state().jobs?.map((j) => j.attempts),
    [1, 1, 1],
  )
})
test('a browser removed from rotation at release can return to its approved role without a new order', (t) => {
  const f = setup()
  t.after(() => f.db.db.close())
  f.enable()
  f.act({ op: 'drain', runner: f.browser.id })
  f.release()
  f.tick()
  const running = f.state().run!
  assert.ok(!running.assigned.includes(f.browser.id))
  f.act({ op: 'enable', runner: f.browser.id })
  f.tick()
  assert.ok(f.state().run?.assigned.includes(f.browser.id))
  f.build()
  f.install()
  assert.equal(assets(f.db)?.release, 1)
  assert.equal(f.state().history.length, 1)
})
test('only future releases are authorized and stopping prevents further assignments', (t) => {
  const f = setup()
  t.after(() => f.db.db.close())
  f.release()
  f.enable()
  f.tick()
  assert.equal(readRun(f.db, f.p.id), undefined)
  f.release()
  f.tick(50000)
  f.tick()
  assert.equal(f.state().automation.cycle?.reason, 'needBuilder')
  f.act({ op: 'stopAutomation', release: 2, revision: 1 })
  assert.equal(f.builder.poll().status, 'idle')
  assert.equal(f.state().run?.state, 'paused')
  f.release()
  f.tick()
  assert.equal(readRun(f.db, f.p.id, 3), undefined)
})

test('only an owner can replace a missing runner, account recovery invalidates active leases and future authorization', async (t) => {
  const f = setup()
  t.after(() => f.db.db.close())
  f.enable()
  f.release()
  f.tick()
  const replacement = f.worker('local')
  f.act({ op: 'revoke', runner: f.builder.id })
  f.tick()
  const status = f.state().automation
  assert.equal(status.roles.build, 'missing')
  assert.equal(status.cycle?.reason, 'needBuilder')
  const pair = { from: f.builder.id, to: replacement.id }
  assert.deepEqual(status.replacements, [pair])
  const cmd = { op: 'replaceRunner' as const, revision: 1, release: 1, ...pair }
  assert.throws(() => f.act({ ...cmd, to: f.browser.id }))
  assert.throws(() => control(f.db, f.p, { ...f.owner, role: 'editor' }, cmd, f.time()))
  f.act(cmd)
  assert.throws(() => f.act(cmd))
  const started = replacement.start()
  assert.equal(started.input.phase, 'design')
  await resetAccount(f.db, f.owner.name, uid())
  assert.equal(f.state().automation.enabled, false)
  assert.equal(f.state().run?.state, 'paused')
  assert.throws(() => started.finish('stale'))
  assert.equal(replacement.poll().status, 'idle')
})
test('when planning is unavailable a release waits without losing the order or granting work to an unselected runner', (t) => {
  const prior = process.env.BAAG_PLANNING
  const f = setup()
  t.after(() => {
    f.db.db.close()
    if (prior === undefined) delete process.env.BAAG_PLANNING
    else process.env.BAAG_PLANNING = prior
  })
  const standby = f.worker('local'),
    extra = f.worker('local')
  f.enable({ ...f.settings, builders: [f.builder.id, standby.id] })
  process.env.BAAG_PLANNING = 'off'
  f.release()
  f.tick()
  assert.equal(f.state().automation.cycle?.reason, 'plannerUnavailable')
  assert.equal(standby.poll().status, 'idle')
  f.act({ op: 'drain', runner: f.builder.id })
  process.env.BAAG_PLANNING = 'local'
  f.tick()
  assert.ok(f.state().backlog?.plan)
  assert.equal(f.state().backlog?.ready, undefined)
  assert.equal(standby.poll().status, 'idle')
  f.tick()
  assert.equal(extra.poll().status, 'idle')
  assert.equal(standby.start().input.phase, 'design')
})
async function endpoint(handler: RequestListener) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return {
    port: address.port,
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
test('GitLab 403 resumes only deployment, lost acknowledgement and stale site never duplicate a commit', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'baag-gitlab-'))
  const f = setup()
  const prior = process.env.BAAG_DEPLOY_CONFIG
  const token = uid(),
    tokenFile = join(root, 'token')
  let denied = true,
    stored = '',
    serving = false,
    commits = 0,
    leaked = false
  const api = await endpoint(async (req, res) => {
    assert.equal(req.headers['private-token'], token)
    if (denied) {
      res.writeHead(403).end('private error ' + token)
      return
    }
    if (req.method === 'GET') {
      if (!stored) {
        res.writeHead(404).end()
        return
      }
      res.end(
        JSON.stringify({
          content: Buffer.from(stored).toString('base64'),
          last_commit_id: 'f'.repeat(40),
          encoding: 'base64',
        }),
      )
      return
    }
    assert.equal(req.url, '/api/v4/projects/123/repository/files/baag-release.json')
    let data = ''
    for await (const chunk of req) data += chunk
    const body = JSON.parse(data)
    assert.equal(body.branch, 'release')
    if (stored) assert.equal(body.last_commit_id, 'f'.repeat(40))
    commits++
    stored = body.content
    const dir = join(root, 'build' + commits)
    mkdirSync(dir)
    writeFileSync(join(dir, 'baag-release.json'), stored)
    execFileSync(process.execPath, [resolve('examples/gitlab-pages/publish.mjs')], {
      cwd: dir,
      env: { BAAG_PROJECT: f.p.id },
    })
    if (commits === 1) req.socket.destroy()
    else res.writeHead(200).end()
  })
  const product = await endpoint((req, res) => {
    if (req.headers['private-token']) leaked = true
    if (!serving) {
      res.writeHead(404).end()
      return
    }
    res.end(
      readFileSync(
        join(root, 'build' + commits, 'public', req.url === '/' ? 'index.html' : 'baag-version.json'),
      ),
    )
  })
  t.after(() => {
    api.close()
    product.close()
    f.db.db.close()
    if (prior === undefined) delete process.env.BAAG_DEPLOY_CONFIG
    else process.env.BAAG_DEPLOY_CONFIG = prior
    rmSync(root, { recursive: true, force: true })
  })
  const target = {
    host: 'http://localhost:' + api.port,
    origin: 'http://127.0.0.1:' + product.port,
    project: 123,
    branch: 'release',
  }
  process.env.BAAG_DEPLOY_CONFIG = join(root, 'config.json')
  writeFileSync(process.env.BAAG_DEPLOY_CONFIG, JSON.stringify({ tokenFile, target }))
  writeFileSync(tokenFile, token, { mode: 0o600 })
  let devops = f.worker('devops', target)
  const outsider = f.worker('devops', target)
  const check = () =>
    execFileSync(process.execPath, ['src/runner/client.ts', 'devops', '--check'], {
      encoding: 'utf8',
      stdio: 'pipe',
    })
  assert.ok(!check().includes(token))
  const refs = [
    { key: 'build', revision: 1 },
    { key: 'verify', revision: 1 },
    { key: 'publish', revision: 1 },
  ]
  for (const [i, agent] of refs.entries()) {
    f.act({
      op: 'saveAgent',
      revision: 0,
      profile: {
        key: agent.key,
        label: agent.key,
        priority: 10,
        areas: [],
        skills: [],
        instructions: '',
        tags: [],
        machines: [[f.builder.id], [f.browser.id], [devops.id, outsider.id]][i],
        client: i === 0 ? 'local' : i === 1 ? 'browser' : 'devops',
        operations: i === 0 ? ['build', 'design'] : i === 1 ? ['verify'] : ['deploy'],
      },
    })
  }
  f.enable({ ...f.settings, agents: refs, destination: { kind: 'gitlab', runner: devops.id, target } })
  f.release()
  f.build()
  assert.equal(devops.poll().status, 'idle')
  f.install()
  assert.equal(outsider.poll().status, 'idle')
  const send = async () => {
    const { lease, input } = devops.start()
    assert.equal(input.phase, 'deploy')
    const result = await perform(
      'devops',
      await probe('devops'),
      undefined,
      input,
      AbortSignal.timeout(10000),
    )
    const packet = { op: 'finish' as const, lease, ...result }
    const receipt = devops.send(packet)
    assert.deepEqual(devops.send(packet), receipt)
    assert.ok(!JSON.stringify(f.state()).includes(token))
    return f.state().automation.cycle
  }
  assert.equal((await send())?.reason, 'gitlabDenied')
  assert.deepEqual(f.state().automation.cycle?.agent, refs[2])
  assert.equal(commits, 0)
  denied = false
  f.tick(60001)
  assert.equal((await send())?.reason, 'gitlabUnavailable')
  assert.equal(commits, 1)
  f.tick(300001)
  assert.equal((await send())?.reason, 'siteUnconfirmed')
  assert.equal(commits, 1)
  assert.equal(devops.poll().status, 'idle')
  const wrong = f.worker('devops', { ...target, project: 999 })
  const change = {
    op: 'replaceRunner' as const,
    from: devops.id,
    to: outsider.id,
    revision: 1,
    release: 1,
  }
  assert.throws(() => f.act({ ...change, to: wrong.id }))
  f.act(change)
  assert.equal(devops.poll().status, 'idle')
  devops = outsider
  assert.equal((await send())?.reason, 'siteUnconfirmed')
  f.act({ op: 'retryDelivery', revision: 2, release: 1 })
  serving = true
  assert.equal((await send())?.stage, 'live')
  assert.equal(commits, 1)
  const trace = f.state().automation.cycle?.history
  assert.deepEqual(
    trace?.map((h) => h.failure),
    ['gitlabDenied', 'gitlabUnavailable', 'siteUnconfirmed', 'siteUnconfirmed', undefined],
  )
  assert.ok(trace?.at(-1)?.digest)
  assert.equal(leaked, false)
  assert.deepEqual(
    f.state().jobs?.map((j) => j.attempts),
    [1, 1, 1],
  )
  f.builder.poll()
  f.browser.poll()
  f.release()
  f.build()
  f.install()
  assert.equal((await send())?.stage, 'live')
  assert.equal(commits, 2)
  assert.equal(f.state().automation.observed, true)
  const bundle = JSON.parse(stored)
  const dry = { phase: 'deploy' as const, target, bundle }
  assert.deepEqual(
    await deployGitlab({ ...dry, target: { ...target, branch: 'other' } }, AbortSignal.timeout(2000)),
    { failure: 'deployConfig' },
  )
  const foreign = JSON.stringify({ ...bundle, project: uid() })
  stored = foreign
  assert.deepEqual(await deployGitlab(dry, AbortSignal.timeout(2000)), { failure: 'gitlabConflict' })
  assert.equal(commits, 2)
  f.tick(86400001)
  assert.equal(f.state().automation.observed, false)
})

test('an owner can prepare and independently accept the backlog before provisioning any capacity', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'baag-review-'))
  const f = setup(join(root, 'test.sqlite'))
  t.after(() => {
    f.db.db.close()
    rmSync(root, { recursive: true, force: true })
  })
  for (const runner of f.state().runners) f.act({ op: 'revoke', runner: runner.id })
  const mode = { op: 'backlogPolicy', mode: 'manual', revision: 0 } as const
  for (const actor of [
    { ...f.owner, role: 'editor' as const },
    { ...f.owner, channel: 'mcp' as const },
  ]) {
    assert.throws(() => control(f.db, f.p, actor, mode, f.time()))
  }
  f.act(mode)
  assert.throws(() => f.act(mode))
  f.release()
  const b = f.state().backlog!
  assert.ok(b.plan)
  const accept = { op: 'acceptBacklog', plan: b.plan, revision: 1 } as const
  assert.throws(() => f.act(accept))
  f.restart()
  f.tick()
  assert.equal(f.state().backlog?.review?.state, 'checked')
  assert.equal(f.state().backlog?.ready, undefined)
  const next = { op: 'prepareBacklog' as const, revision: 1, candidate: f.state().candidate! }
  f.act(next)
  assert.throws(() => f.act(next))
  f.tick()
  assert.throws(() => f.act(accept))
  assert.throws(() => f.act({ ...accept, revision: 2, plan: hash('other') }))
  f.act({ ...accept, revision: 2 })
  assert.throws(() => f.act({ ...accept, revision: 2 }))
  assert.equal(f.state().backlog?.ready?.by, 'Owner')
  f.act({ ...mode, mode: 'automatic', revision: 1 })
  f.release()
  assert.equal(f.state().backlog?.ready, undefined)
  f.tick()
  f.restart()
  const s = f.state()
  assert.equal(s.backlog?.history.length, 3)
  assert.equal(s.backlog?.ready?.by, 'local-v1')
  assert.equal(s.run, undefined)
  assert.equal(s.runners.length, 0)
  assert.equal(s.automation.enabled, false)
})

test('a single-use invitation binds one key, expires, and confers no authority to execute', (t) => {
  const f = setup()
  t.after(() => f.db.db.close())
  const token = hash(uid())
  const installed = [{ key: 'host', version: '1', digest: hash('Approved skill') }]
  const slug = 'local-dev-runner'
  const invite = { op: 'inviteRunner' as const, slug, tags: ['dev'], digest: hash(token) }
  const origin = 'http://localhost:7410'
  const join = (secret?: string, name = slug) => {
    const client = identity(),
      send = signer(origin, f.p.id, client)
    const profile = {
      harness: 'pi' as const,
      account: 'team-dev',
      installed,
      version: '1',
      name,
      machine: uid(),
      capacity: { cpu: 1, memoryMiB: 512 },
    }
    const post = (msg: Command) => receive(f.db, origin, send(msg, f.time()), f.time())
    post(pairing(client, profile, secret))
    return { id: hash(client.key), code: client.code, post, poll: () => post({ op: 'poll', profile }) }
  }
  f.act(invite)
  assert.throws(() => f.act(invite))
  assert.throws(() => join())
  assert.throws(() => join(hash('other')))
  assert.throws(() => join(token, 'other'))
  const r = join(token)
  assert.equal(f.state().invitations.length, 0)
  assert.throws(() => join(token))
  assert.equal(r.poll().status, 'pending')
  f.act({ op: 'admit', runner: r.id, code: r.code })
  assert.equal(r.poll().status, 'idle')
  const machine = f.state().runners.find((x) => x.id === r.id)!
  assert.deepEqual(machine.tags, ['dev'])
  assert.equal(machine.capacity?.memoryMiB, 512)
  assert.ok(!JSON.stringify(f.state()).includes(token))
  f.act({ ...invite, slug: 'expired', digest: hash(hash('long')) })
  f.tick(600001)
  assert.throws(() => join(hash('long'), 'expired'))
  f.release()
  const plan = f.state().plan!
  const launch: Control = {
    op: 'launch',
    plan: plan.id,
    engine: 'pi',
    consent: true,
    maxStarts: plan.tasks.length,
    assigned: [r.id],
  }
  assert.throws(() => f.act(launch))
  const profile = {
    key: 'developer',
    account: 'team-dev',
    installed,
    client: 'pi' as const,
    label: 'Developer',
    priority: 10,
    areas: [],
    machines: [r.id],
    tags: ['dev'],
    operations: ['design' as const, 'build' as const],
    instructions: 'Allowed instructions',
    skills: [{ key: 'docs', version: '1', body: 'Only diagrams' }],
  }
  const save = { op: 'saveAgent' as const, revision: 0, profile }
  assert.throws(() => f.act({ ...save, profile: { ...profile, account: 'other' } }))
  assert.throws(() =>
    f.act({ ...save, profile: { ...profile, installed: [{ ...installed[0], version: '2' }] } }),
  )
  assert.throws(() => f.act({ ...save, profile: { ...profile, tags: ['prod'] } }))
  assert.throws(() => f.act({ ...save, profile: { ...profile, operations: ['deploy'] } }))
  f.act(save)
  assert.throws(() => f.act(save))
  const ref = { key: profile.key, revision: 1 }
  assert.throws(() => f.act({ ...launch, agents: [ref] }))
  const qa = { key: 'tester', revision: 1 }
  f.act({
    op: 'saveAgent',
    revision: 0,
    profile: {
      ...profile,
      key: qa.key,
      account: undefined,
      installed: undefined,
      label: 'Tester',
      client: 'browser',
      tags: [],
      machines: [f.browser.id],
      operations: ['verify'],
      instructions: '',
      skills: [],
    },
  })
  f.act({ ...launch, assigned: [r.id, f.browser.id], agents: [ref, qa] })
  f.act({ ...save, revision: 1, profile: { ...profile, instructions: 'Future only' } })
  const before = f.state()
  assert.deepEqual(before.jobs?.[0].agent, ref)
  assert.equal(before.jobs?.[0].placement, 'offline')
  assert.ok(!JSON.stringify(status(f.db, f.p, false, f.time())).includes('Allowed instructions'))
  const offer = r.poll()
  assert.equal(offer.status, 'offer')
  const { input, installed: chosen } = r.post({ op: 'start', lease: offer.lease! })
  assert.deepEqual(chosen, installed)
  assert.ok(input?.phase === 'design')
  assert.match(input.instructions!, /Allowed instructions\n\nSkill docs @ 1\nOnly diagrams/)
  assert.doesNotMatch(input.instructions!, /Future only/)
  f.act({ op: 'revokeAgent', agent: ref })
  assert.equal(f.state().run?.state, 'paused')
  assert.throws(() => r.post({ op: 'renew', lease: offer.lease! }))
  assert.equal(r.poll().status, 'idle')
  const resume = { op: 'resume' as const, run: before.run!.id, revision: f.state().run!.revision }
  assert.throws(() => f.act(resume))
  f.act({ ...resume, agents: [{ ...ref, revision: 2 }, qa] })
  assert.equal(f.state().jobs?.[0].agent?.revision, 2)
  assert.ok(f.state().runners.find((x) => x.id === r.id)?.quarantine)
})

test('automation assigns versioned agents before polling and verifies the submitted artifact independently', (t) => {
  const f = setup()
  t.after(() => f.db.db.close())
  const refs = [
    { key: 'builder', revision: 1 },
    { key: 'qa', revision: 1 },
  ]
  for (const [i, agent] of refs.entries()) {
    f.act({
      op: 'saveAgent',
      revision: 0,
      profile: {
        key: agent.key,
        label: agent.key,
        priority: 10,
        areas: [],
        skills: [],
        instructions: '',
        tags: [],
        machines: [i ? f.browser.id : f.builder.id],
        client: i ? 'browser' : 'local',
        operations: i ? ['verify'] : ['build', 'design'],
      },
    })
  }
  assert.throws(() => f.enable({ ...f.settings, agents: refs.slice(0, 1) }))
  f.enable({ ...f.settings, agents: refs })
  f.release()
  f.tick()
  assert.equal(f.state().backlog?.ready?.by, 'local-v1')
  assert.deepEqual(f.state().jobs?.at(-1)?.agent, refs[1])
  f.build()
  assert.equal(f.state().jobs?.[0].acceptance, 'accepted')
  f.install()
  assert.equal(f.state().automation.cycle?.stage, 'observe')
})

test('verification-only automation stops before installation or publication without a deployment host', (t) => {
  const f = setup()
  t.after(() => f.db.db.close())
  f.db.website = undefined
  f.enable({ ...f.settings, destination: { kind: 'verification' } })
  f.release()
  f.build()
  for (let i = 0; i < 3; i++) f.tick()
  const s = f.state()
  assert.equal(s.run?.state, 'verified')
  assert.equal(s.automation.cycle?.stage, 'verified')
  assert.equal(s.automation.observed, false)
  assert.equal(s.automation.roles.deploy, 'disabled')
  assert.equal(s.site.current, undefined)
  assert.equal(s.website, undefined)
  assert.equal(f.browser.poll().status, 'idle')
})
