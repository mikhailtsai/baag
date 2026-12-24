// Start the documented installer against a private, disposable studio twice.
// Neither the invitation nor terminal output is written to the test log.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { fixture } from './fixture.ts'
import { healthy } from './enroll.ts'
import { hash } from '../src/store.ts'
import { uid } from '../src/graph.ts'
import { initialize } from '../src/workflow.ts'
import { control, fleet, saveRunner } from '../src/delivery/control.ts'
import type { Control } from '../src/delivery/protocol.ts'
const f = await fixture()
const actor = { channel: 'web', role: 'owner', name: 'Synthetic operator', user: uid() } as const
const project = initialize('Synthetic enrollment', [], actor)
f.store.save(project)
const slug = 'install-' + uid()
const token = hash(uid())
const name = 'baag-runner-' + slug
const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const act = (cmd: Control) => f.store.tx(() => control(f.store, project, actor, cmd, Date.now()))
async function start(again: boolean) {
  const child = spawn('./runner/install.sh', [f.origin + '/?project=' + project.id, slug], {
    env: {
      ...process.env,
      BAAG_RUNNER_PAIRED_ONLY: again ? '1' : '0',
      BAAG_RUNNER_TOKEN: '',
      BAAG_RUNNER_TOKEN_FILE: '',
    },
    stdio: 'pipe',
  })
  let output = ''
  child.stdout.on('data', (s) => {
    output += s
  })
  child.stderr.resume()
  child.stdin.end(again ? '' : slug + '.' + token + '\n')
  try {
    async function until(ok: () => boolean) {
      for (let i = 0; i < 900; i++) {
        if (ok()) return
        if (child.exitCode !== null) throw Error('Runner exited early (' + child.exitCode + ')')
        await delay(200)
      }
      throw Error('Installer timeout')
    }
    if (!again) {
      await until(() => /Pairing code \d{8}/.test(output))
      const [r] = fleet(f.store, project.id)
      assert.equal(r.phase, 'pending')
      assert.deepEqual(r.tags, ['dev'])
      assert.ok(output.includes(r.id))
      act({ op: 'admit', runner: r.id, code: output.match(/Pairing code (\d{8})/)![1] })
    }
    await until(() => /\bidle\b/.test(output))
    const r = fleet(f.store, project.id)
    assert.equal(r.length, 1)
    assert.equal(r[0].phase, 'ready')
    // The container is the isolation, and Docker sets its limits.
    assert.deepEqual(r[0].probe, healthy)
    assert.ok(!again || !output.includes('Pairing code'))
    assert.ok(!output.includes(token))
    const meta = docker('inspect', name)
    assert.ok(!meta.includes(token))
    const [info] = JSON.parse(meta)
    assert.ok(info.HostConfig.ReadonlyRootfs && !info.HostConfig.Privileged)
    assert.ok(!info.Mounts.some((m: { Destination: string }) => m.Destination.includes('docker.sock')))
    return r[0]
  } finally {
    try {
      docker('stop', '-t', '4', name)
    } catch {
      child.kill('SIGTERM')
    }
    if (child.exitCode === null && child.signalCode === null)
      await new Promise((resolve) => child.once('exit', resolve))
  }
}
try {
  act({ op: 'inviteRunner', slug, tags: ['dev'], digest: hash(token) })
  const prior = await start(false)
  // Advance the fixture's offline interval to simulate a cold restart.
  prior.seen = Date.now() - 60000
  saveRunner(f.store, project.id, prior)
  const next = await start(true)
  assert.equal(next.id, prior.id)
  assert.notEqual(next.session, prior.session)
  console.log(
    'OK: Docker enrollment and identity reuse, no persisted invitation, private volume, read-only runner',
    next.capacity,
  )
} finally {
  f.close()
  try {
    docker('rm', '-f', name)
  } catch {}
  try {
    docker('volume', 'rm', name)
  } catch {}
}
