import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { control, status } from '../src/delivery/control.ts'
import { initialize } from '../src/workflow.ts'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { fixture } from './fixture.ts'
import { invite } from './enroll.ts'
import type { Control } from '../src/delivery/protocol.ts'

test('paired-only services reuse an admitted identity and stop without pairing on a new profile, pending request or revocation', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-daemon-'))
  const f = await fixture()
  const owner = { channel: 'web', role: 'owner', name: 'Test', user: uid() } as const
  const p = initialize('Synthetic', studio(), owner)
  f.store.save(p)
  const url = f.origin + '/?project=' + p.id
  const live = () => f.store.tx(() => status(f.store, p, true, Date.now())).runners
  const unit = 'baag-test-' + uid()
  const manager = process.env.BAAG_TEST_SYSTEMD === '1'
  let started = false
  t.after(() => {
    if (started) {
      try {
        execFileSync('systemctl', ['--user', 'stop', unit + '.service'], {
          stdio: 'ignore',
          timeout: 12000,
        })
      } catch {}
    }
    f.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const act = (cmd: Control) => f.store.tx(() => control(f.store, p, owner, cmd, Date.now()))
  const token = 'builder.' + invite(act, 'builder')
  const run = (name = 'builder', mode: 'interactive' | 'paired' | 'manager' = 'paired') => {
    const managed = mode === 'manager'
    const settings = join(dir, 'profile')
    if (managed) {
      execFileSync('systemd-analyze', ['--user', 'verify', 'examples/systemd/baag-runner@.service'])
      writeFileSync(
        settings,
        [
          'BAAG_PROJECT_URL=' + url,
          'BAAG_HARNESS=local',
          'BAAG_RUNNER_NAME=' + name,
          'BAAG_RUNNER_DIR=' + dir,
          'BAAG_CHECKOUT="' + resolve('.') + '"',
          'PATH=' + process.env.PATH,
        ].join('\n'),
        { mode: 0o600 },
      )
      started = true
    }
    const processUnderTest = spawn(
      managed ? 'systemd-run' : process.execPath,
      managed
        ? [
            '--user',
            '--quiet',
            '--pipe',
            '--wait',
            '--collect',
            '--unit=' + unit,
            '--property=EnvironmentFile=' + settings,
            '--property=NoNewPrivileges=yes',
            '--property=UMask=0077',
            '--property=RestartPreventExitStatus=77',
            '--property=Restart=on-failure',
            '--property=RestartSec=15s',
            '/usr/bin/env',
            'BAAG_RUNNER_PAIRED_ONLY=1',
            'node',
            '${BAAG_CHECKOUT}/src/runner/client.ts',
            '${BAAG_HARNESS}',
            '${BAAG_PROJECT_URL}',
            '${BAAG_RUNNER_NAME}',
          ]
        : ['src/runner/client.ts', 'local', url, name],
      {
        env: managed
          ? process.env
          : {
              PATH: process.env.PATH,
              BAAG_RUNNER_DIR: dir,
              ...(mode === 'interactive'
                ? { BAAG_RUNNER_TOKEN: token }
                : { BAAG_RUNNER_PAIRED_ONLY: '1' }),
            },
        stdio: 'pipe',
        timeout: 20000,
      },
    )
    let log = ''
    for (const s of [processUnderTest.stdout, processUnderTest.stderr]) s.on('data', (v) => (log += v))
    const closed = once(processUnderTest, 'close')
    t.after(() => {
      if (processUnderTest.exitCode === null && !processUnderTest.signalCode) processUnderTest.kill()
    })
    return {
      stop: () => processUnderTest.kill(),
      closed,
      log: () => log,
      async see(pattern: RegExp) {
        for (let i = 0; i < 200; i++) {
          if (pattern.test(log)) return
          if (processUnderTest.exitCode !== null) break
          await delay(50)
        }
        throw Error('Runner did not reach the expected state')
      },
    }
  }
  const denied = async (name?: string) => {
    const child = run(name)
    assert.equal((await child.closed)[0], 77)
    assert.doesNotMatch(child.log(), /Pairing code/)
  }
  await denied()
  assert.deepEqual(readdirSync(dir), [])
  const first = run('builder', 'interactive')
  await first.see(/Pairing code \d{8}/)
  first.stop()
  await first.closed
  const code = first.log().match(/Pairing code (\d{8})/)![1]
  const runner = live()[0].id
  const original = readdirSync(dir)
  await denied()
  await denied('another-name')
  assert.deepEqual(readdirSync(dir), original)
  assert.equal(live().length, 1)
  act({ op: 'admit', runner, code })
  const resumed = run('builder', manager ? 'manager' : 'paired')
  await resumed.see(/\bidle\b/)
  assert.match(resumed.log(), /Machine check\. .*tools: verified/)
  const shown = live().find((r) => r.id === runner)
  assert.ok(shown?.online && shown.proven)
  act({ op: 'revoke', runner })
  assert.equal((await resumed.closed)[0], 77)
  started = false
  assert.ok(!resumed.log().includes(code))
  assert.doesNotMatch(resumed.log(), /Pairing code/)
  assert.equal(live().length, 0)
  assert.equal(
    f.store.get<{ n: number }>('SELECT count(*) n FROM runner_keys WHERE project=?', p.id)?.n,
    1,
  )
})
