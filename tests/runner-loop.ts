import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fixture } from './fixture.ts'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { initialize, apply, publish, ref } from '../src/workflow.ts'
import { control, status, readRun } from '../src/delivery/control.ts'
import { artifact } from '../src/delivery/worker-api.ts'
import { perform } from '../src/runner/harness.ts'

const f = await fixture()
const dir = await mkdtemp(join(tmpdir(), 'baag-loop-'))
const owner = { name: 'Test', user: uid(), role: 'owner', channel: 'web' } as const
const p = initialize('Test', studio(), owner)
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
  for (let i = 0; i < 300; i++) {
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
