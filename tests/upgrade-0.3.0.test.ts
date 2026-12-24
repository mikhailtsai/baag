import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { brotliDecompressSync } from 'node:zlib'
import { uid } from '../src/graph.ts'
import { maintainAutomation, queueRelease } from '../src/delivery/automation.ts'
import { control, progress, readRun, status } from '../src/delivery/control.ts'
import type { Profile } from '../src/delivery/dispatch.ts'
import { live, maintainSites } from '../src/delivery/installation.ts'
import type { AgentRef, Command, Control, SiteCommand } from '../src/delivery/protocol.ts'
import { proof } from '../src/delivery/results.ts'
import { receive } from '../src/delivery/worker-api.ts'
import { signer, type identity } from '../src/runner/client.ts'
import { example } from '../src/runner/site.ts'
import { hash, Store } from '../src/store.ts'
import { apply, publish, ref, type Agent } from '../src/workflow.ts'
import { polling } from './enroll.ts'

// The released 0.3.0 code wrote these databases (commit 90d478a). Each one stops
// at another step of a project that ended at verification, on the studio's own
// website, in GitLab or on an application server, or moved between them. Teams:
// none, named agents, all with a publisher, and runners that joined by invitation.
type Saved = {
  name: string
  bytes: number
  now: number
  owner: Agent & { user: string }
  pid: string
  refs?: AgentRef[]
  workers: { id: string; kind: string; cred: ReturnType<typeof identity>; profile: Profile }[]
}
const raw = brotliDecompressSync(readFileSync('tests/fixtures/studio-0.3.0.br'))
let offset = 4 + raw.readUInt32LE()
const saved = (JSON.parse(raw.toString('utf8', 4, offset)) as Saved[]).map((s) => {
  const file = raw.subarray(offset, offset + s.bytes)
  offset += s.bytes
  return { ...s, file }
})
const origin = 'http://localhost:7410'

for (const s of saved)
  test('a studio of 0.3.0 works on after the upgrade · ' + s.name, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'baag-0.3.0-'))
    const file = join(dir, 'studio.sqlite')
    writeFileSync(file, s.file, { mode: 0o600 })
    let now = s.now + 1000
    const clock = t.mock.method(Date, 'now', () => now)
    const db = new Store(file)
    clock.mock.restore()
    t.after(() => {
      db.db.close()
      rmSync(dir, { recursive: true, force: true })
    })
    const p = db.read(s.pid)
    const act = (c: Control) => db.tx(() => control(db, p, s.owner, c, now))
    const state = () => db.tx(() => status(db, p, true, now))
    const pass = (ms: number) => {
      now += ms
      maintainSites(db, now)
      maintainAutomation(db, now)
    }

    // Nothing of the publisher is left in work that goes on.
    const first = state()
    assert.ok(progress(db, p, now) || !p.releases.length)
    assert.ok(!first.runners.some((r) => (r.harness as string) === 'devops'))
    assert.ok(!first.agents.some((a) => (a.client as string) === 'devops' && a.revoked === null))
    assert.ok(!JSON.stringify([first.run, first.automation]).includes('publish-'))
    if (first.run && first.run.state !== 'running')
      assert.ok(!first.jobs!.some((j) => j.status === 'working' || j.status === 'offered'))
    for (const { release, state } of first.history)
      if (state === 'verified')
        assert.ok(proof(db, readRun(db, s.pid, release)!).examples.every((c) => c.evidence))
    pass(1)
    assert.equal(state().site.current?.digest, first.site.current?.digest)

    // The new version of the runners starts with the old identities.
    pass(60000)
    const start = (kind: string) => {
      const { id, cred, profile } = s.workers.find((w) => w.kind === kind)!
      const { app: _, ...current } = profile as Profile & { app?: true }
      const sign = signer(origin, s.pid, cred)
      const send = (c: Command) => receive(db, origin, sign(c, now), now)
      const poll = polling(send, current)
      poll()
      return {
        id,
        poll,
        work() {
          const { lease, status } = poll()
          if (!lease || status !== 'offer') return false
          const input = send({ op: 'start', lease }).input!
          const output =
            input.phase === 'verify'
              ? {
                  digest: hash(input.html),
                  checks: input.checks.map((c) => ({ key: c.key, observed: c.expected })),
                }
              : example(input)
          send({ op: 'finish', lease, clean: true, output })
          return true
        },
      }
    }
    const builder = start('local')
    const browser = start('browser')
    for (const r of state().runners)
      if (r.quarantine) act({ op: 'clear', runner: r.id, lease: r.quarantine })
    const finishBuild = () => {
      for (let i = 0; i < 8; i++) {
        pass(31000)
        builder.work()
        browser.work()
      }
      pass(1)
      assert.equal(state().run?.state, 'verified')
    }
    const check = (op: SiteCommand['op']) => {
      browser.poll()
      const { site } = state()
      const target = { install: site.proposal, observe: site.current, rollback: site.previous }[op]!
      act({
        op,
        revision: site.revision,
        digest: target.digest,
        plan: target.plan,
        observer: browser.id,
        until: now + 300000,
        recover: true,
      })
      assert.ok(browser.work())
      assert.match(state().site.state, /^(confirmed|restored)$/)
      assert.equal(db.tx(() => live(db, p, now)).ref.digest, target.digest)
    }
    const release = () =>
      db.tx(() => {
        const base = p.releases.length
        if (base) {
          apply(p, { op: 'branch', name: 'Next', base }, s.owner)
          const fields = { title: 'After ' + base }
          const branch = ref(p.branches.at(-1)!)
          apply(p, { op: 'patch', branch, item: 'refund', fields, note: 'Next' }, s.owner)
        }
        const branches = [ref(p.branches.at(-1)!)]
        apply(p, { op: 'build', name: 'Lesson', base, branches }, s.owner)
        publish(p, p.candidates.at(-1)!, s.owner, uid(), now)
        queueRelease(db, p, s.owner, status(db, p, true, now).automation.revision, now)
        db.save(p)
      })

    // Work goes on, by itself or when the owner resumes it.
    const { automation, run } = state()
    if (automation.cycle?.stage === 'plan' || automation.cycle?.stage === 'build') finishBuild()
    else if (run?.state === 'paused') {
      act({ op: 'resume', run: run.id, revision: run.revision })
      finishBuild()
    }
    // A local copy opens again after a new check, with or without a later release.
    if (state().site.current) check('observe')
    const { site } = state()
    if (site.proposal && site.proposal.run !== site.current?.run) check('install')
    if (state().site.previous) check('rollback')
    const { enabled, revision, cycle } = state().automation
    if (enabled) act({ op: 'stopAutomation', revision, release: cycle?.release ?? 0 })
    release()
    if (state().site.current) check('observe')

    // The same team takes the next release to a verified result.
    const agents = s.refs?.filter((a) => !a.key.startsWith('publish-'))
    act({
      op: 'automate',
      consent: true,
      revision: state().automation.revision,
      settings: {
        instructions: '',
        builders: [builder.id],
        browsers: [browser.id],
        ...(agents ? { agents } : {}),
      },
    })
    release()
    finishBuild()
    assert.equal(state().automation.cycle?.stage, 'verified')
    check('install')
  })
