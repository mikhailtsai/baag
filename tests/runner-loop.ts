import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { repositoryFixture } from './git-fixture.ts'
import { saveBranch, readRepository } from '../src/runner/repository.ts'
import { assets } from '../src/delivery/publication.ts'
import { inspectBundle } from '../src/delivery/repository.ts'
import { fixture } from './fixture.ts'
import { readFileSync } from 'node:fs'
import { readArtifact } from '../scripts/artifact.ts'
import { hash } from '../src/store.ts'
import { maintainBacklogs } from '../src/delivery/backlog.ts'
import { graphSchema, uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { initialize, apply, publish, ref } from '../src/workflow.ts'
import { control, status, readRun } from '../src/delivery/control.ts'
import { artifact } from '../src/delivery/worker-api.ts'
import { perform } from '../src/runner/harness.ts'

const f = await fixture()
const dir = await mkdtemp(join(tmpdir(), 'baag-loop-'))
delete process.env.BAAG_REPOSITORY
const repo = process.env.BAAG_TEST_REPO === '1' ? repositoryFixture(dir) : undefined
const owner = { name: 'Test', user: uid(), role: 'owner', channel: 'web' } as const
const selfHosted = process.env.BAAG_TEST_SELF_HOSTED === '1'
const profile = selfHosted || process.env.BAAG_TEST_PROFILE === '1'
const graph = profile
  ? graphSchema.parse([
      ...new Map(
        [
          ...readArtifact('spec/approved/R3.json').graph,
          ...JSON.parse(readFileSync('spec/proposals/local-profile.json', 'utf8')).items,
          ...(selfHosted
            ? JSON.parse(readFileSync('spec/proposals/architecture.json', 'utf8')).items
            : []),
        ].map((n) => [n.id, n]),
      ).values(),
    ])
  : studio()
const p = initialize('Test', graph, owner)
apply(p, { op: 'build', name: 'Synthetic', base: 0, branches: [ref(p.branches[0])] }, owner)
publish(p, p.candidates[0], owner, uid(), Date.now())
f.store.save(p)
const state = () => f.store.tx(() => status(f.store, p, true, Date.now()))
if (selfHosted) {
  f.store.tx(() =>
    control(
      f.store,
      p,
      owner,
      { op: 'prepareBacklog', candidate: p.releases[0].candidate, revision: 0 },
      Date.now(),
    ),
  )
  assert.equal(state().runners.length, 0)
  assert.equal(state().backlog?.ready, undefined)
  maintainBacklogs(f.store, Date.now())
  assert.equal(state().backlog?.review?.state, 'checked')
  const current = state().plan!.id
  f.store.tx(() =>
    control(f.store, p, owner, { op: 'acceptBacklog', revision: 1, plan: current }, Date.now()),
  )
}
const terminals = ['local', 'browser'].map((harness) => {
  const token = hash(uid())
  if (selfHosted)
    f.store.tx(() =>
      control(
        f.store,
        p,
        owner,
        { op: 'inviteRunner', slug: harness, tags: [harness], digest: hash(token) },
        Date.now(),
      ),
    )
  const child = spawn(
    process.execPath,
    ['src/runner/client.ts', harness, f.origin + '/?project=' + p.id],
    {
      env: {
        ...process.env,
        BAAG_RUNNER_DIR: dir,
        BAAG_RUNNER_TOKEN: selfHosted ? harness + '.' + token : '',
        BAAG_RUNNER_TOKEN_FILE: '',
      },
      stdio: 'pipe',
    },
  )
  const exit = once(child, 'exit')
  let text = ''
  child.stdout.on('data', (s) => {
    assert.ok(!s.toString().includes(token))
    text += s
  })
  return { child, exit, code: () => text.match(/Pairing code (\d{8})/)?.[1], harness }
})
async function until(predicate: () => boolean) {
  for (let i = 0; i < (profile ? 600 : 300); i++) {
    if (terminals.some((t) => t.child.exitCode !== null)) throw Error('Runner quit unexpectedly')
    if (predicate()) return
    await wait(200)
  }
  throw Error('Runner loop timed out')
}
try {
  await until(() => terminals.every((t) => t.code()))
  for (const t of terminals) {
    const runner = state().runners.find((r) => r.harness === t.harness)!
    f.store.tx(() =>
      control(f.store, p, owner, { op: 'admit', runner: runner.id, code: t.code()! }, Date.now()),
    )
  }
  await until(() => state().runners.every((r) => r.online))
  const { plan, runners } = state()
  assert.ok(plan)
  if (profile) {
    assert.equal(plan.checks.length, selfHosted ? 126 : 39)
    assert.equal(plan.tasks.length, selfHosted ? 13 : 11)
  }
  if (selfHosted) {
    for (const r of runners) {
      const verify = r.harness === 'browser'
      f.store.tx(() =>
        control(
          f.store,
          p,
          owner,
          {
            op: 'saveAgent',
            revision: 0,
            profile: {
              key: r.harness,
              client: r.harness,
              label: r.name,
              priority: 10,
              skills: [],
              instructions: '',
              machines: [r.id],
              tags: [r.harness],
              areas: [],
              operations: verify ? ['verify'] : ['design', 'build', 'repository'],
            },
          },
          Date.now(),
        ),
      )
    }
  }
  console.log('Tasks', plan.tasks.length, 'cases', plan.checks.length)
  f.store.tx(() =>
    control(
      f.store,
      p,
      owner,
      {
        op: 'launch',
        engine: 'local',
        ...(repo ? { source: runners.find((r) => r.harness === 'local')!.source } : {}),
        ...(selfHosted ? { agents: runners.map((r) => ({ key: r.harness, revision: 1 })) } : {}),
        assigned: runners.map((r) => r.id),
        maxStarts: plan.tasks.length,
        plan: plan.id,
        consent: true,
      },
      Date.now(),
    ),
  )
  await until(() => state().run?.state === 'verified')
  const html = artifact(f.store, readRun(f.store, p.id)!)
  const site = state().site
  const pkg = site.proposal!
  f.store.tx(() =>
    control(
      f.store,
      p,
      owner,
      {
        op: 'install',
        observer: runners.find((r) => r.harness === 'browser')!.id,
        plan: pkg.plan,
        digest: pkg.digest,
        revision: site.revision,
        recover: true,
        until: Date.now() + 300000,
      },
      Date.now(),
    ),
  )
  await until(() => state().site.state === 'confirmed')
  assert.equal(state().site.current?.digest, pkg.digest)
  console.log('OK: fresh browser assignment observed the installed package')
  if (repo) {
    const { git, select } = repo
    const b = inspectBundle(JSON.parse(html))
    assert.equal(b.source.base, git('rev-parse', 'HEAD'))
    assert.ok(!html.includes('unselected fixture marker') && !html.includes('staged local change'))
    assert.equal(pkg.interactive, false)
    const origin = 'http://127.0.0.1:7411'
    f.store.website = { project: p.id, origin }
    const before = state()
    assert.ok(html.includes('source only fixture'))
    assert.deepEqual(
      before.publicationFiles?.map((i) => i.path),
      ['public/app.js', 'public/index.html'],
    )
    assert.deepEqual(before.run?.changedFiles, ['public/index.html'])
    f.store.tx(() =>
      control(
        f.store,
        p,
        owner,
        { op: 'publishSite', origin, revision: 0, stage: before.site.revision, digest: pkg.digest },
        Date.now(),
      ),
    )
    const site = assets(f.store)!
    assert.deepEqual(
      site.files,
      b.files.filter((f) => f.path.startsWith('public/')),
    )
    assert.ok(!JSON.stringify(site).includes('source only fixture'))
    console.log('OK: only the approved public files reached the website')
    assert.throws(() => saveBranch(html + ' ', pkg.digest))
    const snapshot = git('status', '--porcelain')
    const refName = saveBranch(html, pkg.digest)
    assert.equal(saveBranch(html, pkg.digest), refName)
    assert.equal(git('status', '--porcelain'), snapshot)
    assert.equal(git('branch', '--show-current'), 'main')
    assert.equal(git('show', ':public/index.html'), 'staged local change')
    assert.equal(readFileSync(join(repo.dir, 'public/index.html'), 'utf8'), 'unstaged local change')
    assert.equal(
      git('show', refName + ':public/index.html'),
      b.files.find((f) => f.path === 'public/index.html')!.text,
    )
    assert.equal(git('diff', '--name-only', 'HEAD', refName), 'public/index.html')
    select(['public/index.html', 'public/link.txt'])
    assert.throws(() => readRepository())
    select()
    git('commit', '-qm', 'Moved base')
    assert.throws(() => readRepository(b.source))
    assert.throws(() => saveBranch(html, pkg.digest))
    console.log(
      'OK: checked and imported a separate branch, preserved main, index, local edits and unrelated files, rejected symlink and moved HEAD',
    )
  }
  const checks = plan.checks.map((c, i) => (i ? c : { ...c, expected: 'Intentional mismatch' }))
  const version = runners.find((r) => r.harness === 'browser')!.version
  const negative = await perform(
    'browser',
    version,
    undefined,
    { phase: 'verify', html, checks, repository: !!repo },
    AbortSignal.timeout(30000),
  )
  assert.ok(negative.clean)
  assert.equal(negative.failure, 'test')
  assert.deepEqual(negative.finding, { key: checks[0].key, width: 1280, reason: 'outcome' })
  console.log('OK: two CLI processes on one machine, isolated browser, exact artifact, negative control')
} finally {
  for (const t of terminals) t.child.kill('SIGTERM')
  await Promise.all(terminals.map((t) => t.exit))
  f.close()
  await rm(dir, { recursive: true, force: true })
}
