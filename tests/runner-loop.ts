import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fixture } from './fixture.ts'
import { readFileSync } from 'node:fs'
import { readArtifact } from '../scripts/artifact.ts'
import { graphSchema, uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { initialize, apply, publish, ref } from '../src/workflow.ts'
import { control, status, readRun } from '../src/delivery/control.ts'
import { artifact } from '../src/delivery/worker-api.ts'
import { perform } from '../src/runner/harness.ts'

const f = await fixture()
const dir = await mkdtemp(join(tmpdir(), 'baag-loop-'))
const owner = { name: 'Test', user: uid(), role: 'owner', channel: 'web' } as const
const profile = process.env.BAAG_TEST_PROFILE === '1'
const graph = profile
  ? graphSchema.parse([
      ...readArtifact('spec/approved/R3.json').graph,
      ...JSON.parse(readFileSync('spec/proposals/local-profile.json', 'utf8')).items,
    ])
  : studio()
const p = initialize('Test', graph, owner)
apply(p, { op: 'build', name: 'Synthetic', base: 0, branches: [ref(p.branches[0])] }, owner)
publish(p, p.candidates[0], owner, uid(), Date.now())
f.store.save(p)
const state = () => f.store.tx(() => status(f.store, p, true, Date.now()))
const terminals = ['local', 'browser'].map((harness) => {
  const child = spawn(
    process.execPath,
    ['src/runner/client.ts', harness, f.origin + '/?project=' + p.id],
    { env: { ...process.env, BAAG_RUNNER_DIR: dir }, stdio: 'pipe' },
  )
  const exit = once(child, 'exit')
  let text = ''
  child.stdout.on('data', (s) => {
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
    assert.equal(plan.checks.length, 39)
    assert.equal(plan.tasks.length, 12)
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
  const checks = plan.checks.map((c, i) => (i ? c : { ...c, expected: 'Intentional mismatch' }))
  const version = runners.find((r) => r.harness === 'browser')!.version
  const negative = await perform(
    'browser',
    version,
    undefined,
    { phase: 'verify', html, checks },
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
