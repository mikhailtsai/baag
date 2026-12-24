import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { hash } from '../src/store.ts'
import { agentSchema, taskReport } from '../src/delivery/protocol.ts'
import { begin, fail, offer, type Job, type Runner } from '../src/delivery/dispatch.ts'
import { selections } from '../src/delivery/matching.ts'
import { inventory, resolveSkills } from '../src/runner/skills.ts'
import { limits, invitationParts } from '../src/runner/client.ts'
import { prepareAttempt } from '../src/runner/harness.ts'
import { healthy } from './enroll.ts'

test('scope, priority, load and stable tie breaking determine the preview independently of heartbeat order', () => {
  const id = hash('worker')
  const profile = agentSchema.parse({
    key: 'general',
    label: 'Development',
    client: 'pi',
    priority: 20,
    instructions: '',
    tags: ['dev'],
    machines: [id],
    skills: [],
    operations: ['design', 'build'],
  })
  const special = {
    ...profile,
    priority: 10,
    key: 'spanish',
    areas: ['verb'],
    operations: ['design' as const],
  }
  const list = [profile, { ...profile, key: 'helper' }, special].map((profile) => ({
    profile,
    ref: { key: profile.key, revision: 2 },
  }))
  const machines = [{ id, harness: 'pi' as const, tags: ['dev'], phase: 'ready' as const }]
  const tasks = ['verb', 'word', 'pair', 'sound'].map((item) => ({
    id: item,
    phase: 'design' as const,
    items: [item],
    requires: [],
  }))
  const project = () => selections(tasks, 'pi', list, machines).map((x) => x?.key)
  assert.deepEqual(project(), ['spanish', 'general', 'helper', 'general'])
  list.reverse()
  assert.deepEqual(project(), ['spanish', 'general', 'helper', 'general'])
  machines[0].id = hash('same tag, new identity')
  assert.ok(project().every((x) => x === undefined))
})

test('the skill manifest advertises only pinned metadata and rejects drift before a client runs', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-skill-'))
  const prior = process.env.BAAG_RUNNER_SKILLS
  t.after(() => {
    if (prior) process.env.BAAG_RUNNER_SKILLS = prior
    else delete process.env.BAAG_RUNNER_SKILLS
    rmSync(dir, { recursive: true, force: true })
  })
  const file = join(dir, 'skills.json')
  process.env.BAAG_RUNNER_SKILLS = file
  const skill = { key: 'copy', version: '3', body: 'Use the approved glossary.' }
  writeFileSync(file, JSON.stringify([skill]), { mode: 0o600 })
  const pins = inventory()!
  assert.deepEqual(pins, [{ key: skill.key, version: '3', digest: hash(skill.body) }])
  assert.ok(resolveSkills(pins).includes(skill.body))
  writeFileSync(file, JSON.stringify([{ ...skill, body: 'Changed contents' }]))
  assert.throws(() => resolveSkills(pins))
  const attempt = await prepareAttempt()
  const task = { phase: 'design' as const, name: 'Synthetic', area: 'Copy', items: [] }
  const run = () => attempt.run('pi', 'synthetic', undefined, task, new AbortController().signal, pins)
  assert.deepEqual(await run(), { clean: true, failure: 'tool' })
  await assert.rejects(run(), /already used/)
  await attempt.discard()
})

test('unreported hardware stays unknown, token parsing is strict, stale attempts keep their identity', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-limits-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.equal(await limits(dir), undefined)
  writeFileSync(join(dir, 'cpu.max'), '25000 100000')
  writeFileSync(join(dir, 'memory.max'), 'max')
  assert.deepEqual(await limits(dir), { cpu: 0.25 })
  assert.throws(() => invitationParts('a?b.' + hash('bad')))
  assert.equal(invitationParts('runner-dev.' + hash('fake')).name, 'runner-dev')
  const job: Job = { id: 'build', agent: { key: 'developer', revision: 1 }, attempts: 0, generation: 0 }
  const runner: Runner = {
    key: '',
    phase: 'ready',
    harness: 'pi',
    name: 'builder',
    id: '1',
    machine: 'worker',
    version: '1',
    expires: 0,
    attempts: 0,
    session: 's',
    seen: 1,
    probed: 1,
    probe: healthy,
    used: 0,
  }
  offer(job, runner, 2)
  begin(job, 3)
  begin(job, 4)
  fail(job, 'lost', 10)
  job.agent = { key: 'developer', revision: 2 }
  assert.equal(job.history?.length, 1)
  assert.equal(job.history?.[0].agent?.revision, 1)
  assert.equal(job.history?.[0].failure, 'lost')
})

test('a merge request is a bounded reference, never a credential-bearing command', () => {
  const report = {
    summary: 'Ready for validation',
    source: 'a'.repeat(40),
    mergeRequest: 'https://gitlab.example.com/acme/test/-/merge_requests/42',
  }
  assert.ok(taskReport.safeParse(report).success)
  for (const url of [
    'javascript:alert(1)',
    report.mergeRequest + '?token=1',
    report.mergeRequest.replace('https://', 'https://key@'),
    'https://gitlab.example.com/random',
  ])
    assert.ok(!taskReport.safeParse({ ...report, mergeRequest: url }).success)
})
