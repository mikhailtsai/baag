import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  accept,
  developmentOf,
  difference,
  halt,
  marksOf,
  sendingWait,
  implement,
  next,
  releaseName,
  releaseState,
  send,
  report,
  shownOf,
  silentAfter,
  stop,
  withoutShown,
  type Reading,
  type WorkReport,
} from '../src/development.ts'
import { released } from '../src/artifact.ts'
import { answers } from '../src/conditions.ts'
import { graphSchema, uid, type Item } from '../src/graph.ts'
import { maxAnswerBytes, maxProjectBytes, maxTransferBytes, reservedBytes } from '../src/limits.ts'
import { connectionId, hash, passwordHash, Store } from '../src/store.ts'
import { arrange, timesOf } from '../web/scheme-layout.ts'
import { studio } from '../src/studio.ts'
import { historyBundle, historyFile, importHistory } from '../src/transfer.ts'
import { readVersions, runningVersion, setVersionSource, type VersionManifest } from '../src/version.ts'
import {
  action,
  apply,
  initialize,
  publish,
  ref,
  releaseGraph,
  type Agent,
  type Project,
} from '../src/workflow.ts'
import { fixture } from './fixture.ts'
import { withMark, sendNow as sendRelease } from './released.ts'

const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
const executor: Agent = {
  user: 'u',
  name: 'Owner',
  role: 'viewer',
  channel: 'mcp',
  works: true,
  connection: 'Roam',
  label: 'Roam',
}
type Seen = VersionManifest
const reading = (seen?: Seen): Reading | undefined => seen && { state: 'running', failed: false, seen }
const start = () => {
  const p = initialize('Test', studio(), owner, 'en')
  const send = (x: object) => apply(p, action.parse(x), owner)
  const approve = (seen?: Seen, b = p.branches.at(-1)!) => {
    send({ op: 'build', name: 'V', base: p.releases.length, branches: [ref(b)] })
    return publish(p, p.candidates.at(-1)!, owner, uid(), Date.now(), reading(seen))
  }
  const draft = (x: object = {}) => {
    send({ op: 'branch', name: 'Next', base: p.releases.length })
    send({
      branch: ref(p.branches.at(-1)!),
      note: 'Edit',
      op: 'patch',
      item: 'refund',
      fields: { text: 'Refund ' + uid() },
      ...x,
    })
  }
  // It names the present mark unless the test gives another one.
  const say = (x: object, time?: number) =>
    accept(p, executor, report.parse({ mark: developmentOf(p, 0)?.mark, ...x }), time)
  // It names the mark too, unless the test says which one.
  const reads = (seen: Seen) => implement(p, withMark(p, seen), Date.now())
  const again = (release: number, edition: number, note?: string) =>
    sendRelease(p, owner, { release, edition, ...(note ? { note } : {}) })
  const names = () => p.releases.map((r) => releaseName(p, r.num))
  return { p, send, approve, draft, say, reads, again, names }
}
const block = (release: number, edition = 1, more = {}) => ({
  op: 'block',
  release,
  edition,
  reason: 'The payment service needs three days.',
  ...more,
})
const task = (number: number, more: object = {}) => ({
  number,
  title: 'Task ' + number,
  text: 'Do it',
  items: ['refund'],
  ...more,
})
const spec = graphSchema.parse(JSON.parse(readFileSync('spec/proposals/r11.json', 'utf8')).items)
const decide = (table: NonNullable<Item['conditions']>, values: Record<string, string>) => {
  const found = answers(table, values)
  assert.equal(found.length, 1, JSON.stringify(values))
  return found[0].result
}

test('releases go one after another, and a blocked one is finished in itself', () => {
  const { p, approve, draft, say, reads, again, names } = start()
  assert.equal(developmentOf(p, 0), undefined)
  approve()
  assert.equal(releaseState(p, 1), 'development')
  say({ op: 'step', release: 1, edition: 1, step: 'plan' })
  draft()
  assert.throws(() => approve(), /R1 is in development/)
  // Refused as a whole: the draft and its candidate stay as they were.
  assert.deepEqual([p.releases.length, p.branches.at(-1)!.state], [1, 'open'])
  assert.throws(() => approve({ version: '1' }), /R1 is in development/)

  assert.equal(reads({ release: 2 }), false)
  assert.equal(reads({ version: '1.0' }), false)
  assert.equal(reads({ release: 1, version: '1.0', commit: 'c' }), true)
  // It says when it became implemented, not when it was read last.
  const { implemented } = p.development![1]
  assert.deepEqual([implemented!.version, implemented!.commit], ['1.0', 'c'])
  assert.equal(reads({ release: 1, version: '2.0' }), false)
  assert.equal(p.development![1].implemented, implemented)

  approve({ release: 1 })
  assert.deepEqual(names(), ['R1', 'R2'])
  say(block(2, 1, { items: ['refund'] }))
  assert.equal(releaseState(p, 2), 'blocked')
  // Neither the executor nor the product takes a block back.
  assert.throws(() => say({ op: 'step', release: 2, edition: 1, step: 'build' }), /blocked/)
  assert.equal(reads({ release: 2 }), false)

  again(2, 1, 'Another service is available')
  assert.equal(releaseState(p, 2), 'development')
  assert.equal(p.development![2].sent!.note, 'Another service is available')
  say(block(2))
  draft()
  approve({ release: 1 })
  assert.deepEqual(names(), ['R1', 'R2', 'R2.2'])
  say({ op: 'step', release: 2, edition: 2, step: 'plan' })
  assert.deepEqual(next(p), { release: 3, edition: 1, wait: { release: 'R2.2', reason: 'development' } })
  assert.equal(p.development![2].blocks.length, 2)
  assert.equal(p.development![2].sent!.note, undefined)

  // Without an edition the product means the first one.
  assert.equal(reads({ release: 2 }), false)
  assert.equal(reads({ release: 2, edition: 3 }), false)
  assert.equal(reads({ release: 2, edition: 2 }), true)
  // An older version runs again. Nothing becomes unbuilt.
  assert.equal(reads({ release: 1 }), false)
  assert.equal(releaseState(p, 2), 'implemented')
  draft()
  approve({ release: 1 })
  assert.deepEqual(names(), ['R1', 'R2', 'R2.2', 'R3'])
})

// The approved table of DV1 in R15.
const [fresh, refused, rework] = [
  'A new release, and it goes into development',
  'Refused until the latest release is implemented',
  'The next edition of the latest release, and it goes into development',
]
const [unreported, reported] = [
  'In development, nothing reported yet',
  'In development, work was reported',
]
const dv1: NonNullable<Item['conditions']> = {
  facts: [
    {
      id: 'state',
      name: 'The latest release',
      values: [
        'None yet',
        'Implemented',
        unreported,
        reported,
        'Blocked',
        'Not sent',
        'Transferred from elsewhere',
      ],
    },
  ],
  rows: [
    {
      id: 'next',
      when: { state: ['None yet', 'Implemented', 'Transferred from elsewhere'] },
      result: fresh,
    },
    { id: 'wait', when: { state: [reported] }, result: refused },
    { id: 'edition', when: { state: [unreported, 'Blocked', 'Not sent'] }, result: rework },
  ],
}
test('the table of rule DV1 is what an approval does', () => {
  const { p, approve, draft, say, reads } = start()
  const says = (state: string) => decide(dv1, { state })
  const now = () => {
    const { edition, wait } = next(p)
    return wait ? refused : edition === 1 ? fresh : rework
  }
  assert.equal(now(), says('None yet'))
  approve()
  assert.equal(now(), says(unreported))
  say({ op: 'step', release: 1, edition: 1, step: 'plan' })
  assert.equal(now(), says(reported))
  say(block(1))
  assert.equal(now(), says('Blocked'))
  draft()
  approve()
  reads({ release: 1, edition: 2 })
  assert.equal(now(), says('Implemented'))
  delete p.development
  assert.equal(now(), says('Not sent'))
  p.releases.at(-1)!.imported = true
  assert.equal(now(), says('Transferred from elsewhere'))
})

// Every kind of report that leaves the release in development.
const kinds = {
  tasks: { op: 'tasks', tasks: [task(1)] },
  step: { op: 'step', step: 'plan' },
  scheme: {
    op: 'scheme',
    groups: [{ id: 'g', title: 'G' }],
    nodes: [{ id: 'n', group: 'g', kind: 'agent', title: 'N' }],
    links: [],
  },
  runs: { op: 'runs', runs: [{ run: 'a', state: 'open' }] },
  finding: { op: 'finding', text: 'No button' },
}
test('DV1-5 more is added before the work begins', () => {
  const { p, approve, draft, reads, names } = start()
  approve()
  reads({ release: 1 })
  draft()
  approve()
  const item = p.branches
    .at(-1)!
    .versions.at(-1)!
    .graph.find((n) => n.id === 'refund')!
  const marks = [developmentOf(p, 0)!.mark]
  for (const edition of [2, 3]) {
    // Reading is no report.
    developmentOf(p, Date.now())
    draft({ item: 'step', fields: { title: 'Cancel ' + edition } })
    approve({ release: 1 })
    const now = developmentOf(p, 0)!
    assert.deepEqual([now.release, now.edition, now.state], [2, edition, 'development'])
    marks.push(now.mark)
    assert.deepEqual(
      now.earlier.map((s) => s.mark),
      marks.slice(0, -1),
    )
    // From the last implemented release, so what came with the first edition is still in it.
    const { since, changes, reworked } = difference(p, 2)
    assert.equal(since, 1)
    assert.deepEqual(changes.map((c) => c.item.id).sort(), ['refund', 'step'])
    assert.equal(changes.find((c) => c.item.id === 'refund')!.item.text, item.text)
    assert.deepEqual(
      reworked.map((r) => [r.id, r.edition]),
      [['step', edition]],
    )
  }
  assert.equal(new Set(marks).size, 3)
  assert.deepEqual(names(), ['R1', 'R2', 'R2.2', 'R2.3'])
})

test('the first accepted report of any kind ends the time for a next edition', () => {
  for (const [kind, x] of Object.entries(kinds)) {
    const { p, approve, draft, say } = start()
    approve()
    draft()
    const at = { release: 1, edition: 1 }
    // Refused ones leave everything as it is.
    assert.throws(() => say({ ...x, ...at, mark: uid() }), /names another mark/)
    assert.throws(() => say({ op: 'step', ...at, step: 'x', task: 9 }), /no task 9/)
    assert.equal(next(p).wait, undefined, kind)
    say({ ...x, ...at })
    assert.throws(() => approve(), /R1 is in development/, kind)
    assert.deepEqual([p.releases.length, p.branches.at(-1)!.state], [1, 'open'])
  }
})

test('a next edition before any report needs the same answer of the product as after a block', () => {
  const at = (state: Reading['state'], more: Partial<Reading> = {}): Reading => ({
    ...{ state, failed: false },
    ...more,
  })
  const seen = { release: 1 }
  const cases: [Reading, string | undefined, string | undefined][] = [
    // Release 1 is the exception as long as nothing has ever answered.
    [at('unset'), undefined, 'unset'],
    [at('unknown', { failed: true }), undefined, 'unread'],
    [at('unknown', { failed: true, answered: true }), 'unread', 'unread'],
    [at('running', { seen }), undefined, undefined],
    [at('running', { seen: { release: 2, edition: 2 } }), 'ahead', 'ahead'],
  ]
  for (const [reading, first, second] of cases)
    for (const halted of [false, true]) {
      const { p, approve, draft, say, reads } = start()
      approve()
      if (halted) say(block(1))
      assert.equal(next(p, reading).wait?.reason, first)
      if (halted) send(p, owner, { release: 1, edition: 1, mark: marksOf(p, 1)[0] })
      reads({ release: 1 })
      draft()
      approve()
      if (halted) say(block(2))
      assert.equal(next(p, reading).wait?.reason, second)
    }
})

test('C3-2 and DV3-7: nothing about the replaced edition counts for the new one', () => {
  const { p, approve, draft, say, reads, names } = start()
  approve()
  reads({ release: 1 })
  draft()
  approve()
  const { mark } = developmentOf(p, 0)!
  draft()
  approve()
  for (const x of Object.values(kinds)) {
    assert.throws(() => say({ ...x, release: 2, edition: 1, mark }), /R2\.2 is in development now/)
    assert.throws(() => say({ ...x, release: 2, edition: 2, mark }), /names another mark than R2\.2/)
  }
  assert.equal(implement(p, { release: 2, mark }, Date.now()), false)
  assert.equal(releaseState(p, 2), 'development')
  draft()
  approve({ release: 2, mark })
  assert.deepEqual(names(), ['R1', 'R2', 'R2.2', 'R2.3'])
})

test('for a sending of an earlier version the times say whether work was reported', () => {
  const at = { release: 1, edition: 1 }
  for (const [kind, x] of Object.entries(kinds))
    for (const [late, waits] of [
      [-1, false],
      [0, true],
      [1, true],
    ] as const) {
      const { p, approve, say } = start()
      approve()
      const { sent } = p.development![1]
      say({ ...x, ...at }, sent!.time + late)
      // As the earlier version has stored it, with and without a mark.
      delete sent!.reported
      if (late) delete sent!.mark
      const stored: Project = JSON.parse(JSON.stringify(p))
      assert.equal(!!next(stored).wait, waits, kind + ' ' + late)
      // The pages get the project without the scheme and the runs, and name the same release.
      assert.deepEqual(next(withoutShown(stored)), next(stored), kind + ' ' + late)
      assert.equal('reported' in stored.development![1].sent!, false)
    }
  // What was reported before a block says nothing about the sending after it.
  const { p, approve, draft, say, again, names } = start()
  approve()
  const old = Date.now() - 1000
  p.development![1].sent!.time = old - 1
  for (const x of Object.values(kinds)) say({ ...x, ...at }, old)
  say(block(1), old)
  again(1, 1)
  const d = p.development![1]
  for (const s of [d.sent!, ...d.earlier!]) delete s.reported
  draft()
  approve()
  assert.deepEqual(names(), ['R1', 'R1.2'])
  assert.equal(d.sent!.reported, false)
})

// The approved table of DV3 in R13.2.
const proven = 'This release, proven for its latest edition'
const unproven = [
  'Another edition of this release',
  'This release, but its mark does not fit',
  'Another release or none',
]
const [open, blocked, done] = ['In development or not sent', 'Blocked', 'Implemented']
const dv3: NonNullable<Item['conditions']> = {
  facts: [
    { id: 'read', name: 'The product names', values: [proven, ...unproven] },
    { id: 'state', name: 'This release is', values: [open, blocked, done] },
  ],
  rows: [
    { id: 'done', when: { read: [proven], state: [open, done] }, result: 'Implemented' },
    { id: 'stays', when: { read: unproven, state: [done] }, result: 'Implemented' },
    { id: 'blocked', when: { state: [blocked] }, result: 'Blocked until the owner decides' },
    { id: 'open', when: { read: unproven, state: [open] }, result: 'Not implemented yet' },
  ],
}
test('the table of rule DV3 is what a reading does', () => {
  const [another, unfit, none] = unproven
  const cases: [string, (first: string, latest: string) => Seen][] = [
    [proven, (_, mark) => ({ release: 1, edition: 2, mark })],
    [another, (mark) => ({ release: 1, mark })],
    [another, () => ({ release: 1 })],
    [another, (_, mark) => ({ release: 1, edition: 3, mark })],
    // The mark of the other edition, an unknown one and none.
    [unfit, (mark) => ({ release: 1, edition: 2, mark })],
    [unfit, () => ({ release: 1, edition: 2, mark: uid() })],
    [unfit, () => ({ release: 1, edition: 2 })],
    [none, (_, mark) => ({ release: 7, edition: 2, mark })],
    [none, (_, mark) => ({ version: '1', mark })],
  ]
  for (const [read, seen] of cases)
    for (const state of [open, 'Not sent', blocked, 'Stopped', done]) {
      const { p, approve, draft, say, reads } = start()
      approve()
      say(block(1))
      draft()
      approve()
      const [[first], [latest]] = [marksOf(p, 1), marksOf(p, 2)]
      if (state === 'Not sent') halt(p)
      if (state === blocked) say(block(1, 2))
      if (state === 'Stopped') stop(p, owner, { release: 1, edition: 2, mark: latest })
      if (state === done) assert.ok(reads({ release: 1, edition: 2 }))
      const before = structuredClone(p.development![1])
      const was = releaseState(p, 1)
      implement(p, seen(first, latest), Date.now())
      const now = releaseState(p, 1)
      assert.equal(
        now === 'implemented'
          ? 'Implemented'
          : now === 'blocked'
            ? 'Blocked until the owner decides'
            : 'Not implemented yet',
        decide(dv3, { read, state: { 'Not sent': open, Stopped: blocked }[state] ?? state }),
        JSON.stringify([read, seen('first', 'latest'), state]),
      )
      // A reading does nothing else. So a release that is being built stays with its executor.
      if (now === was) assert.deepEqual(p.development![1], before)
      else assert.equal(now, 'implemented')
    }
})

test('DV3-1 the product names the release with its mark, and the next one can be approved', () => {
  const { p, approve, draft, say } = start()
  approve()
  implement(p, withMark(p, { release: 1 }), Date.now())
  draft()
  approve(withMark(p, { release: 1 }))
  say({ op: 'step', release: 2, edition: 1, step: 'plan' })
  const [mark] = marksOf(p, 2)
  const running = { release: 2, mark }
  draft()
  assert.throws(() => approve(running), /R2 is in development/)
  assert.equal(implement(p, running, Date.now()), true)
  assert.equal(releaseState(p, 2), 'implemented')
  approve(running)
  assert.equal(releaseName(p, 3), 'R3')
})

test('DV3-2 a release without an edition means the first one, whatever its mark', () => {
  const { p, approve, draft, say } = start()
  approve()
  implement(p, withMark(p, { release: 1 }), Date.now())
  draft()
  approve()
  say(block(2))
  draft()
  approve()
  for (const mark of [undefined, marksOf(p, 2)[0], marksOf(p, 3)[0]])
    assert.equal(implement(p, { release: 2, mark }, Date.now()), false)
  assert.equal(releaseState(p, 2), 'development')
  assert.equal(implement(p, { release: 2, edition: 2, mark: marksOf(p, 3)[0] }, Date.now()), true)
})

test('DV3-4 a proven release cannot be sent again, and one with an unknown mark can', () => {
  const { p, approve, draft, say } = start()
  approve()
  say(block(1))
  const [mark] = marksOf(p, 1)
  const send = (seen: Seen) =>
    sendRelease(p, owner, { release: 1, edition: 1 }, Date.now(), reading(seen))
  implement(p, { release: 1, mark }, Date.now())
  assert.equal(releaseState(p, 1), 'blocked')
  assert.throws(() => send({ release: 1, mark }), /already names this release\. Correct/)
  assert.equal(sendingWait(p, reading({ release: 1, mark })), 'named')
  // A next edition is approved then. It cannot be if the product already has its number or a later one.
  assert.equal(next(p, reading({ release: 1, mark })).wait, undefined)
  const ahead: Seen[] = [
    { release: 1, edition: 2, mark: uid() },
    { release: 1, edition: 2 },
    { release: 2, mark: uid() },
    { release: 2 },
  ]
  for (const seen of ahead) {
    assert.equal(sendingWait(p, reading(seen)), 'ahead')
    assert.equal(next(p, reading(seen)).wait?.reason, 'ahead')
    assert.throws(() => send(seen), /already names R(1\.2|2), which was not approved here/)
  }
  const other = { release: 1, mark: uid() }
  // It still needs an answer that is fresh.
  const old: Reading = { state: 'unknown', failed: true, seen: other }
  assert.throws(
    () => sendRelease(p, owner, { release: 1, edition: 1 }, Date.now(), old),
    /no fresh answer/,
  )
  send(other)
  assert.equal(releaseState(p, 1), 'development')
  // What the product names is still another build.
  assert.equal(implement(p, other, Date.now()), false)
  say(block(1))
  send({ release: 1 })
  say(block(1))
  // The mark of every sending proves it.
  assert.equal(marksOf(p, 1).length, 3)
  for (const mark of marksOf(p, 1)) assert.throws(() => send({ release: 1, mark }), /already names/)
  // The owner approves a next edition instead. The product has not got it yet.
  draft()
  approve({ release: 1, mark })
  assert.deepEqual([releaseName(p, 2), releaseState(p, 1)], ['R1.2', 'development'])
})

test('DV3-8 only a block of the owner lets a proven release be sent again', () => {
  const { p, approve, say } = start()
  approve()
  const [mark] = marksOf(p, 1)
  const seen = { release: 1, mark }
  const about = { release: 1, edition: 1 }
  const sends = (r?: Reading) => sendRelease(p, owner, about, Date.now(), r)
  stop(p, owner, { ...about, mark })
  assert.equal(sendingWait(p, reading(seen)), undefined)
  // All other conditions stay: a fresh answer, no later release and the sending that the page showed.
  const old: Reading = { state: 'unknown', failed: true, seen }
  assert.throws(() => sends(old), /no fresh answer/)
  assert.throws(() => sends({ state: 'unset', failed: false }), /Set the version address first/)
  assert.throws(() => sends(reading({ release: 2 })), /already names R2, which was not approved here/)
  const other = { ...about, mark: uid() }
  assert.throws(() => send(p, owner, other, Date.now(), reading(seen)), /was sent again since/)
  assert.equal(releaseState(p, 1), 'blocked')
  sends(reading(seen))
  assert.equal(releaseState(p, 1), 'development')
  // The present block counts, not that the owner has stopped the release before.
  say(block(1))
  assert.equal(sendingWait(p, reading(seen)), 'named')
  assert.throws(() => sends(reading(seen)), /already names this release\. Correct/)
})

test('DV3-8 a release that was stopped too late is sent again or gets a next edition', async (t) => {
  const f = await team(t)
  const work = await f.connect('work', 'Roam')
  await f.approve(await f.build())
  await f.reports({ release: 1 })
  await f.draft()
  await f.approve(await f.build())
  const about = { release: 2, edition: 1 }
  const step = { op: 'step', ...about, step: 'Publishes' }
  const stops = async () => {
    await work.call('report', { intent: uid(), report: step })
    const { mark } = (await f.status()).latest
    await f.web(f.on + 'development/stop', { intent: uid(), ...about, mark })
    return mark as string
  }
  const stands = async () => {
    const { latest, running, sending } = await f.status()
    return [latest.state, running.current, sending]
  }
  // The product names an earlier release or none, so there is nothing to say about it.
  for (const seen of [{ release: 1 }, { version: '1' }]) {
    await stops()
    await f.reports(seen)
    assert.deepEqual(await stands(), ['blocked', seen.release ? false : undefined, null])
    await f.resend({ release: 2 })
    assert.equal((await f.status()).latest.state, 'development')
  }
  // Now its publishing had begun.
  const mark = await stops()
  await f.reports({ release: 2, mark })
  assert.deepEqual(await stands(), ['blocked', true, null])
  const { running, state } = await work.call('development')
  assert.deepEqual([state, running.current], ['blocked', true])
  const stopped = f.project()
  await f.resend({ release: 2 })
  const again = (await f.status()).latest
  assert.notEqual(again.mark, mark)
  // Sending alone proves nothing. The next reading does, with the earlier mark.
  assert.equal(again.state, 'development')
  await f.reports({ release: 2, mark })
  assert.deepEqual((await stands()).slice(0, 2), ['implemented', true])

  // Or the owner approves the next edition instead, which the product does not run yet.
  f.store.save(stopped)
  await f.draft()
  assert.equal((await f.approve(await f.build())).target, 'R2.2')
  await f.reports({ release: 2, mark })
  assert.deepEqual((await stands()).slice(0, 2), ['development', false])

  // A block of the executor keeps the refusal.
  f.store.save(stopped)
  await f.resend({ release: 2 })
  await work.call('report', { intent: uid(), report: block(2) })
  await f.reports({ release: 2, mark })
  assert.deepEqual(await stands(), ['blocked', true, 'named'])
  assert.match((await f.resend({ release: 2 }, 409)).error, /already names this release\. Correct/)
  assert.equal((await f.status()).latest.state, 'blocked')
})

test('DV3-8 a stopped release from before marks existed is implemented only with its first mark', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  await f.reports({ release: 1 })
  await f.draft()
  await f.approve(await f.build())
  // As the version before marks has stored it.
  const p = f.project()
  const { edition, time, author } = p.development![2].sent!
  p.development![2].sent = { edition, time, author }
  f.store.save(p)
  const about = { release: 2, edition: 1 }
  const { mark: none, attempt } = (await f.status()).latest
  assert.deepEqual([none, attempt], [undefined, time])
  await f.web(f.on + 'development/stop', { intent: uid(), ...about, attempt })
  const stands = async () => {
    const { latest, running, sending } = await f.status()
    return [latest.state, running.current, running.unproven, sending]
  }
  // The product names it as it was built, by its number alone.
  const built = { release: 2, mark: undefined }
  await f.reports(built)
  assert.deepEqual(await stands(), ['blocked', true, undefined, null])

  await f.resend({ release: 2 })
  const { state, mark } = (await f.status()).latest
  assert.equal(state, 'development')
  assert.ok(mark)
  assert.deepEqual(marksOf(f.project(), 2), [mark])
  // The build of before cannot name this mark, so the same answer proves nothing any more.
  await f.reports(built)
  assert.deepEqual((await stands()).slice(0, 3), ['development', false, 'missing'])
  await f.reports({ release: 2, mark })
  assert.deepEqual((await stands()).slice(0, 3), ['implemented', true, undefined])
})

test('DV3-6 a release from before marks existed is implemented without one', () => {
  for (const sent of [true, false]) {
    const { p, approve, draft, say } = start()
    approve()
    implement(p, withMark(p, { release: 1 }), Date.now())
    draft()
    approve()
    if (sent) delete p.development![2].sent!.mark
    else delete p.development![2]
    assert.equal(implement(p, { release: 2, mark: uid() }, Date.now()), false)
    const before = structuredClone(p)
    assert.equal(implement(p, { release: 2 }, Date.now()), true)
    assert.equal(releaseState(p, 2), 'implemented')
    if (!sent) continue
    // Blocked and sent again, it has a mark. The answer without one is the build of before.
    Object.assign(p, before)
    say(block(2))
    assert.equal(sendingWait(p, reading({ release: 2 })), 'named')
    assert.equal(sendingWait(p, reading({ release: 2, mark: uid() })), undefined)
    sendRelease(p, owner, { release: 2, edition: 1 })
    assert.equal(implement(p, { release: 2 }, Date.now()), false)
    assert.equal(implement(p, withMark(p, { release: 2 }), Date.now()), true)
  }
})

test('the mark of an earlier sending counts, and one of another edition or release does not', () => {
  const { p, approve, draft, say, again } = start()
  approve()
  say(block(1))
  again(1, 1)
  const [first, second] = marksOf(p, 1)
  const before = structuredClone(p)
  assert.equal(implement(p, { release: 1, mark: first }, Date.now()), true)
  Object.assign(p, before)
  say(block(1))
  draft()
  approve()
  for (const mark of [first, second])
    assert.equal(implement(p, { release: 1, edition: 2, mark }, Date.now()), false)
  const [mark] = marksOf(p, 2)
  assert.equal(implement(p, { release: 1, edition: 2, mark }, Date.now()), true)
  draft()
  approve()
  assert.equal(implement(p, { release: 2, mark }, Date.now()), false)
})

test('a blocked release gets its next edition while the product names it, whatever the mark', () => {
  for (const known of [true, false, undefined]) {
    const { p, approve, draft, say } = start()
    approve()
    say(block(1))
    draft()
    const mark = known ? marksOf(p, 1)[0] : known === false ? uid() : undefined
    // Only the number of the next edition itself would be given twice.
    assert.throws(() => approve({ release: 1, edition: 2, mark }), /already names R1\.2/)
    approve({ release: 1, mark })
    assert.deepEqual([releaseName(p, 2), releaseState(p, 1)], ['R1.2', 'development'])
  }
})

test('an approval is refused while the product names its number, whatever the mark', () => {
  const { p, approve, draft, reads } = start()
  approve()
  reads({ release: 1 })
  draft()
  for (const mark of [uid(), undefined, marksOf(p, 1)[0]])
    assert.throws(() => approve({ release: 2, mark }), /The product already names R2/)
  assert.equal(p.releases.length, 1)
  approve(withMark(p, { release: 1 }))
  assert.equal(releaseName(p, 2), 'R2')
})

test('a transferred release is implemented by the mark that came with it', async (t) => {
  const { p, approve, draft, say, again } = start()
  approve()
  say(block(1))
  draft()
  approve()
  say(block(1, 2))
  again(1, 2)
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  store.run("INSERT INTO users VALUES('u','Owner','',NULL)")
  const { id } = importHistory(store, 'u', { name: 'Copy', history: historyBundle(p) })
  setVersionSource(store, id, 'Owner', 0, 'https://shop.example.com/version.json')
  let now = Date.now()
  const after = async (seen: Seen) => {
    now += 60000
    await readVersions(
      store,
      () => now,
      async () => seen,
    )
    const { current } = runningVersion(store, store.read(id), true, now)
    return [releaseState(store.read(id), 1), current]
  }
  const about = { release: 1, edition: 2 }
  assert.deepEqual(await after(about), ['idle', false])
  assert.deepEqual(await after({ ...about, mark: marksOf(p, 1)[0] }), ['idle', false])
  assert.deepEqual(await after({ ...about, mark: marksOf(p, 2)[0] }), ['implemented', true])
})

test('a release that was approved before does not start by itself, and only an owner sends it', () => {
  const { p, approve, draft, again, say, reads } = start()
  approve()
  delete p.development
  assert.equal(releaseState(p, 1), 'idle')
  assert.throws(() => say({ op: 'step', release: 1, edition: 1, step: 'plan' }), /Nothing is in dev/)
  for (const a of [
    executor,
    { ...owner, role: 'editor' as const },
    { ...owner, channel: 'mcp' as const },
  ])
    assert.throws(() => sendRelease(p, a, { release: 1, edition: 1 }), /Owner only/)
  assert.throws(() => again(1, 2), /Another release is the latest/)
  const before = structuredClone(p)
  // An approval gives it a next edition. Sending it hands it over as it is.
  draft()
  approve()
  assert.equal(releaseName(p, 2), 'R1.2')
  Object.assign(p, before)
  delete p.development
  again(1, 1)
  assert.equal(releaseState(p, 1), 'development')
  assert.throws(() => again(1, 1), /Only a blocked release/)

  // The product already runs the older release: it counts, also without being sent.
  delete p.development
  assert.equal(reads({ release: 1 }), true)
  assert.throws(() => again(1, 1), /Only a blocked release/)
})

test('a product that is ahead of a restored copy holds the next approval', () => {
  const { p, approve, draft, reads } = start()
  approve()
  reads({ release: 1 })
  draft()
  for (const seen of [{ release: 2 }, { release: 5 }, { release: 2, edition: 3 }])
    assert.throws(() => approve(seen), /The product already names R/)
  assert.equal(p.releases.length, 1)
  approve({ release: 1, edition: 4 })
  assert.equal(releaseName(p, 2), 'R2')
})

test('only a fresh answer of the product lets an approval or a sending pass', () => {
  const { p, approve, draft, say, reads, send } = start()
  const says = (r: Reading) => next(p, r).wait?.reason
  const fresh = { state: 'running', failed: false, seen: { release: 1 } } as const
  const unread: Reading[] = [
    { state: 'waiting', failed: false },
    { state: 'unknown', failed: true, seen: { release: 1 } },
  ]
  const unset: Reading = { state: 'unset', failed: false }
  const silent: Reading = { state: 'unknown', failed: true }
  // A new product has nothing to answer with, or not even an address.
  assert.deepEqual([says(unset), says(silent)], [undefined, undefined])
  for (const r of unread) assert.equal(says(r), 'unread')
  // A recovered project without releases can be anything but new.
  p.importedThrough = 0
  assert.deepEqual([says(unset), says(silent)], ['unset', 'unread'])
  delete p.importedThrough

  // The first one can be sent again before there is a product, but only with an address.
  approve()
  say(block(1))
  const first = (r: Reading) => sendRelease(p, owner, { release: 1, edition: 1 }, Date.now(), r)
  assert.throws(() => first(unset), /Set the version address first/)
  for (const r of unread) assert.throws(() => first(r), /no fresh answer/)
  const proven = withMark(p, { release: 1 })
  assert.throws(() => first({ ...fresh, seen: proven }), /already names this release/)
  // The next edition of it is a new number.
  assert.deepEqual([says(unset), says(silent)], [undefined, undefined])
  assert.equal(next(p, silent).edition, 2)
  first(silent)
  assert.equal(releaseState(p, 1), 'development')
  reads({ release: 1 })
  draft()
  send({ op: 'build', name: 'V', base: 1, branches: [ref(p.branches.at(-1)!)] })
  const to = (r: Reading) => publish(p, p.candidates.at(-1)!, owner, uid(), Date.now(), r)
  assert.throws(() => to(unset), /Set the version address first/)
  for (const r of [...unread, silent]) assert.throws(() => to(r), /no fresh answer/)
  // One failed reading does not end the five minutes of the last good one.
  assert.equal(says({ ...fresh, failed: true }), undefined)
  to(fresh)
  say(block(2))
  const again = (r: Reading) =>
    sendRelease(p, owner, { release: 2, edition: 1 }, Date.now(), { ...fresh, ...r })
  assert.throws(() => again(unset), /Set the version address first/)
  for (const r of unread) assert.throws(() => again(r), /no fresh answer/)
  // It is already published, or the product names one that is not known here.
  assert.throws(
    () => again({ ...fresh, seen: withMark(p, { release: 2 }) }),
    /already names this release/,
  )
  for (const seen of [{ release: 2, edition: 2 }, { release: 3 }])
    assert.throws(() => again({ ...fresh, seen }), /already names R(2\.2|3), which was not approved here/)
  assert.equal(sendingWait(p, { ...fresh, seen: withMark(p, { release: 2 }) }), 'named')
  assert.equal(sendingWait(p, fresh), undefined)
  again(fresh)
  assert.equal(releaseState(p, 2), 'development')
})

test('a recovered release waits for the owner, and its notes stay readable', () => {
  const { p, approve, draft, say, again } = start()
  approve()
  say(block(1))
  again(1, 1, 'First note')
  say(block(1))
  again(1, 1, 'Second note')
  say(block(1))
  draft()
  approve()
  const notes = () => developmentOf(p, 0)!.earlier.map((s) => s.note)
  assert.deepEqual(notes(), [undefined, 'First note', 'Second note'])
  say({ op: 'step', release: 1, edition: 2, step: 'build' })
  const marks = () => developmentOf(p, 0)!.earlier.map((s) => s.mark)
  const before = [...marks(), developmentOf(p, 0)!.mark]
  halt(p)
  assert.equal(new Set(before.filter(Boolean)).size, 4)
  assert.deepEqual(marks(), before)
  assert.ok(!('mark' in developmentOf(p, 0)!))
  assert.equal(releaseState(p, 1), 'idle')
  assert.equal(p.development![1].active, undefined)
  assert.throws(() => say({ op: 'step', release: 1, edition: 2, step: 'build' }), /Nothing is in dev/)
  again(1, 2)
  assert.equal(notes().length, 4)
  // A block keeps its reason.
  say(block(1, 2))
  halt(p)
  assert.equal(releaseState(p, 1), 'blocked')
})

test('what a check has found stays after the task is done and in the next edition', () => {
  const { p, approve, draft, say } = start()
  approve()
  const finding = (more: object, edition = 1) =>
    say({ op: 'finding', release: 1, edition, text: 'No button', ...more })
  assert.throws(() => finding({ task: 1 }), /There is no task 1/)
  say({ op: 'tasks', release: 1, edition: 1, tasks: [task(1)] })
  finding({ task: 1 })
  finding({ text: 'Both together fail' })
  assert.throws(() => finding({ text: ' ' }))
  assert.throws(() => finding({ text: 'x'.repeat(4001) }))
  say({ op: 'tasks', release: 1, edition: 1, tasks: [{ number: 1, state: 'done', version: 'a' }] })
  say(block(1))
  assert.throws(() => finding({}), /is blocked/)
  draft()
  approve()
  assert.throws(() => finding({}), /in development now/)
  const all = () => developmentOf(p, 0)!.findings
  assert.deepEqual(
    all().map((f) => [f.edition, f.task, f.text]),
    [
      [1, 1, 'No button'],
      [1, undefined, 'Both together fail'],
    ],
  )
  // The level is whatever the executor calls it. Only what stopped nothing is marked.
  finding({ level: 'Cosmetic', stops: false }, 2)
  assert.deepEqual([all().at(-1)!.level, all().at(-1)!.stops], ['Cosmetic', false])
  finding({ stops: true }, 2)
  assert.ok(!('stops' in all().at(-1)!))
  for (let i = 0; i < 100; i++) finding({ text: 'Again ' + i }, 2)
  assert.deepEqual([all().length, all()[0].text], [100, 'Again 0'])
})

test('a task that was done for an earlier edition does not cover a correction', () => {
  const { p, approve, draft, say, send } = start()
  approve()
  const tasks = (edition: number, ...list: object[]) =>
    say({ op: 'tasks', release: 1, edition, tasks: list })
  const left = () => developmentOf(p, 0)!.uncovered.sort()
  const items = left()
  tasks(1, task(1, { items, state: 'done', version: 'a' }))
  assert.deepEqual(left(), [])
  say(block(1))
  draft({ item: 'step', fields: { title: 'Ask once' } })
  approve()
  assert.deepEqual(left(), ['step'])
  // What was corrected before another block does not get lost.
  say(block(1, 2))
  draft()
  approve()
  assert.deepEqual(left(), ['refund', 'step'])
  assert.deepEqual(
    difference(p, 1).reworked.map((r) => [r.id, r.edition, r.change]),
    [
      ['step', 2, 'changed'],
      ['refund', 3, 'changed'],
    ],
  )
  tasks(3, task(2, { items: ['step'] }), task(3, { state: 'done', version: 'c' }))
  assert.deepEqual(left(), [])
  // Another title of the task from before does not make it new.
  tasks(3, { number: 2, state: 'dropped' }, { number: 1, title: 'Old' })
  assert.deepEqual(left(), ['step'])

  // An item that was built and then taken out again has to leave the product.
  say(block(1, 3))
  send({ op: 'branch', name: 'Next', base: 3 })
  const gone = studio().find((n) => n.id === 'screen')!
  const about = { branch: ref(p.branches.at(-1)!), note: 'N' }
  send({ op: 'save', ...about, items: [{ ...gone, later: true }] })
  approve()
  assert.ok(difference(p, 1).changes.every((c) => c.item.id !== 'screen'))
  assert.deepEqual(left(), ['screen', 'step'])
  tasks(4, task(4, { items: ['screen', 'step'] }))
  assert.deepEqual(left(), [])
})

// A project whose first release is in development, with short ways to report and read its tasks.
const working = () => {
  const all = start()
  all.approve()
  const tasks = (edition: number, ...list: object[]) =>
    all.say({ op: 'tasks', release: 1, edition, tasks: list })
  const left = () => developmentOf(all.p, 0)!.uncovered.sort()
  const one = () => developmentOf(all.p, 0)!.tasks[0]
  // The owner corrects an item after a block.
  const correct = (edition: number, item = 'step') => {
    all.say(block(1, edition))
    all.draft({ item, fields: { title: 'Corrected ' + uid() } })
    all.approve()
  }
  return { ...all, tasks, left, one, correct, items: left() }
}
const missing = /The version of the code is missing. Task 1 /

test('WK1-5: done that is only repeated does not cover a correction', () => {
  const { p, tasks, left, one, correct, items } = working()
  tasks(1, task(1, { items, state: 'done', version: 'a' }))
  correct(1)
  assert.deepEqual(left(), ['step'])
  const saved = structuredClone(p)
  // The whole report is refused, whatever else it says.
  for (const more of [{}, { title: 'New' }, { note: 'Fine' }, { careful: true }])
    assert.throws(() => tasks(2, task(2), { number: 1, state: 'done', ...more }), missing)
  assert.deepEqual(p, saved)
  // What says nothing about the state is accepted and covers nothing.
  tasks(2, { number: 1, title: 'New', note: 'Fine', careful: true })
  assert.deepEqual([left(), one().version, one().edition], [['step'], 'a', 1])
  tasks(2, { number: 1, state: 'done', version: 'b' })
  assert.deepEqual([left(), one().version, one().edition], [[], 'b', 2])
  // The next correction needs it once more, and the version alone is enough.
  correct(2)
  assert.deepEqual(left(), ['step'])
  assert.throws(() => tasks(3, { number: 1, state: 'done' }), missing)
  tasks(3, { number: 1, version: 'c' })
  assert.deepEqual([left(), one().state, one().edition], [[], 'done', 3])
})

test('an item that a done task gets later is uncovered until the version is named', () => {
  const { tasks, left, one, items } = working()
  const others = items.filter((i) => i !== 'step')
  tasks(1, task(1, { items: others, state: 'done', version: 'a' }))
  assert.deepEqual(left(), ['step'])
  assert.throws(() => tasks(1, { number: 1, items, state: 'done' }), missing)
  tasks(1, { number: 1, items })
  assert.deepEqual([left(), one().unproven], [['step'], ['step']])
  // It stays so after other reports.
  tasks(1, { number: 1, items, title: 'New' })
  assert.deepEqual(left(), ['step'])
  assert.throws(() => tasks(1, { number: 1, state: 'done' }), missing)
  tasks(1, { number: 1, version: 'b' })
  assert.deepEqual([left(), one().unproven], [[], undefined])
  // One that was taken out and comes back is new.
  tasks(1, { number: 1, items: others })
  tasks(1, { number: 1, state: 'done' })
  tasks(1, { number: 1, items })
  assert.deepEqual(left(), ['step'])
  // Another task can cover it as well.
  tasks(1, task(2, { items: ['step'] }))
  assert.deepEqual(left(), [])
  tasks(1, { number: 2, state: 'dropped' }, { number: 1, items, state: 'done', version: 'c' })
  assert.deepEqual(left(), [])
})

test('done can be repeated while nothing is new, and that changes no evidence', () => {
  const { tasks, left, one, correct, items } = working()
  tasks(1, task(1, { items: ['refund'], state: 'done', version: 'a' }))
  tasks(1, task(2, { items: items.filter((i) => i !== 'refund') }))
  tasks(1, { number: 1, state: 'done' })
  correct(1)
  // Another item was corrected, so this task still stands.
  tasks(2, { number: 1, state: 'done', title: 'New' })
  assert.deepEqual([left(), one().version, one().edition, one().title], [[], 'a', 1, 'New'])
  correct(2, 'refund')
  assert.deepEqual(left(), ['refund'])
})

test('a task that is opened again covers its items only after a version is named', () => {
  const { tasks, left, one, correct, items } = working()
  tasks(1, task(1, { items, state: 'done', version: 'a' }))
  correct(1, 'refund')
  assert.deepEqual(left(), ['refund'])
  // Only one item was corrected, but nothing of the earlier work is proven any more. A version that
  // is named while the task is open is not kept.
  for (const state of ['planned', 'working', 'checking', 'dropped', 'planned']) {
    tasks(2, { number: 1, state, version: 'b' })
    tasks(2, { number: 1, version: 'b', title: 'New' })
    assert.deepEqual([one().state, one().version, one().edition], [state, undefined, 2])
    assert.deepEqual([left(), one().unproven!.toSorted()], [items, items])
    assert.throws(() => tasks(2, { number: 1, state: 'done' }), /needs the version of the code: 1/)
  }
  tasks(2, { number: 1, state: 'done', version: 'c' })
  assert.deepEqual([left(), one().version, one().edition, one().unproven], [[], 'c', 2, undefined])
})

test('without a correction an opened task covers nothing either, but another task can', () => {
  const { tasks, left, one, items } = working()
  const others = items.filter((i) => i !== 'step')
  tasks(1, task(1, { items: others, state: 'done', version: 'a' }))
  assert.deepEqual(left(), ['step'])
  tasks(1, { number: 1, state: 'working' })
  assert.deepEqual(left(), items)
  // What it gets meanwhile is not covered either, also if it had nothing left.
  tasks(1, { number: 1, items: [] })
  tasks(1, { number: 1, items })
  assert.deepEqual([left(), one().unproven!.toSorted()], [items, items])
  // A plan of another task and its proof cover the items.
  tasks(1, task(2, { items: others }))
  assert.deepEqual(left(), ['step'])
  tasks(1, { number: 2, state: 'done', version: 'b' })
  assert.deepEqual(left(), ['step'])
  tasks(1, { number: 1, state: 'done', version: 'c' })
  assert.deepEqual(left(), [])
})

test('a task that was never done covers its items at once and has the edition of its report', () => {
  const { tasks, left, one, correct, items } = working()
  tasks(1, task(1, { items: items.filter((i) => i !== 'step') }))
  tasks(1, { number: 1, items })
  assert.deepEqual([left(), one().edition, one().unproven], [[], 1, undefined])
  // Also if the owner corrects an item, and the edition is that of the last report.
  correct(1)
  assert.deepEqual([left(), one().edition], [[], 1])
  tasks(2, { number: 1, state: 'checking' })
  assert.deepEqual([left(), one().edition], [[], 2])
  correct(2)
  tasks(3, { number: 1, state: 'dropped' })
  assert.deepEqual([left(), one().edition, one().unproven], [items, 3, undefined])
  correct(3)
  assert.equal(one().edition, 3)
  // It was never done, so it is a plan again.
  tasks(4, { number: 1, state: 'planned' })
  assert.deepEqual([left(), one().edition], [[], 4])
})

// The owner takes an item back that was already built.
const takesBack = (
  { p, say, send, approve }: ReturnType<typeof working>,
  edition: number,
  id = 'screen',
) => {
  say(block(1, edition))
  send({ op: 'branch', name: 'Next', base: edition })
  const gone = studio().find((n) => n.id === id)!
  send({ op: 'save', branch: ref(p.branches.at(-1)!), note: 'N', items: [{ ...gone, later: true }] })
  approve()
}

test('what a correction took back is uncovered while the task that built it is open again', () => {
  const all = working()
  const { tasks, left, items } = all
  tasks(1, task(1, { items, state: 'done', version: 'a' }))
  takesBack(all, 1)
  assert.deepEqual(left(), ['screen'])
  tasks(2, { number: 1, state: 'planned' })
  assert.deepEqual(left(), items)
  tasks(2, { number: 1, state: 'done', version: 'b' })
  assert.deepEqual(left(), [])
})

test('what a correction took back stays uncovered when its task is dropped or gives it away', () => {
  const others = (items: string[]) => items.filter((i) => i !== 'screen')
  for (const reports of [
    [{ state: 'dropped' }],
    [{ state: 'planned' }, { state: 'dropped' }],
    [{ state: 'dropped', items: ['refund'] }],
    [{ state: 'planned', items: ['refund'] }, { state: 'working' }],
    [{ state: 'working' }, { items: ['refund'] }, { state: 'dropped' }],
    [{ items: ['refund'] }, { state: 'done' }],
    [{ items: ['refund'] }, { state: 'dropped' }],
  ]) {
    const all = working()
    const { tasks, left, one, items } = all
    tasks(
      1,
      task(1, { items: ['refund', 'screen'], state: 'done', version: 'a' }),
      task(2, { items: others(items), state: 'done', version: 'a' }),
    )
    takesBack(all, 1)
    assert.deepEqual(left(), ['screen'])
    for (const report of reports) {
      tasks(2, { number: 1, ...report })
      assert.deepEqual(left(), ['screen'], JSON.stringify(report))
      assert.ok(one().unproven?.includes('screen') || one().items.includes('screen'))
    }
    // Another task takes it over, as a plan and with its version.
    tasks(2, task(3, { items: ['screen'] }))
    assert.deepEqual(left(), [])
    tasks(2, { number: 3, state: 'done', version: 'b' })
    assert.deepEqual(left(), [])
  }
})

test('what was taken back before a task had built it needs no task', () => {
  const all = working()
  const { tasks, left, items } = all
  tasks(1, task(1, { items: ['screen'] }), task(2, { items: items.filter((i) => i !== 'screen') }))
  takesBack(all, 1)
  tasks(2, { number: 1, state: 'dropped' })
  assert.deepEqual(left(), [])
})

test('a task that was stored open by an earlier version counts as a plan', () => {
  const { p, tasks, left, one, items } = working()
  tasks(1, task(1, { items, state: 'checking' }))
  // An earlier version of BAAG kept what was sent with any state, and no edition.
  const stored = p.development![1].tasks[0]
  stored.version = 'a'
  delete stored.edition
  assert.deepEqual([left(), one().edition], [[], undefined])
  assert.throws(() => tasks(1, { number: 1, state: 'done' }), /needs the version of the code: 1/)
  tasks(1, { number: 1, note: 'Fine' })
  assert.deepEqual([left(), one().version, one().edition, one().unproven], [[], undefined, 1, undefined])
  tasks(1, { number: 1, state: 'done', version: 'b' })
  assert.deepEqual([left(), one().version, one().edition], [[], 'b', 1])
})

test('a task that was stored by an earlier version counts for the first edition', () => {
  const { p, tasks, left, one, correct, items } = working()
  tasks(1, task(1, { items, state: 'done', version: 'a' }))
  delete p.development![1].tasks[0].edition
  tasks(1, { number: 1, state: 'done' })
  assert.deepEqual([left(), one().edition], [[], undefined])
  correct(1)
  assert.deepEqual(left(), ['step'])
  assert.throws(() => tasks(2, { number: 1, state: 'done' }), missing)
  tasks(2, { number: 1, version: 'b' })
  assert.deepEqual([left(), one().edition], [[], 2])
  // Opened again it proves nothing, like every other one.
  delete p.development![1].tasks[0].edition
  tasks(2, { number: 1, state: 'planned' })
  assert.deepEqual([left(), one().edition], [items, 2])
})

test('the difference counts from the last implemented release and names what a rework changed', () => {
  const { p, approve, draft, say, reads, send } = start()
  const title = studio().find((n) => n.id === 'step')!.title
  const about = () => ({ branch: ref(p.branches.at(-1)!), note: 'N' })
  const patch = (item: string, fields: object) => send({ op: 'patch', ...about(), item, fields })
  approve()
  const all = difference(p, 1)
  assert.deepEqual([all.since, all.changes.length, all.reworked], [null, studio().length, []])
  assert.ok(all.changes.every((c) => c.change === 'added'))
  reads({ release: 1 })

  draft()
  const balance = studio().find((n) => n.id === 'balance')!
  send({
    op: 'save',
    ...about(),
    items: [{ ...balance, id: 'waitlist', title: 'Waiting list', later: true }],
  })
  // Only a note for the author.
  patch('goal', { source: 'Letter' })
  patch('client', { title: 'Guest' })
  approve({ release: 1 })
  const second = difference(p, 2)
  const list = (changes: typeof second.changes) => changes.map((c) => [c.change, c.item.id])
  assert.equal(second.since, 1)
  assert.deepEqual(list(second.changes).sort(), [
    ['changed', 'client'],
    ['changed', 'refund'],
  ])
  // A planned item is told apart, and nobody has to cover it with a task.
  assert.deepEqual(second.planned, ['waitlist'])

  say(block(2))
  draft({ item: 'step', fields: { title: 'Ask once' } })
  approve({ release: 1 })
  const third = difference(p, 2)
  // Nothing of the blocked edition gets lost.
  assert.deepEqual(third.changes.map((c) => c.item.id).sort(), ['client', 'refund', 'step'])
  assert.deepEqual([third.since, third.reworked.map((r) => r.id)], [1, ['step']])
  assert.equal(third.changes.find((c) => c.item.id === 'step')!.before!.title, title)
  // An edition that is read again says nothing about later ones.
  assert.deepEqual(difference(p, 2, undefined, 1).reworked, [])
})

test('the difference names the exact edition that it is counted from', () => {
  const { p, approve, draft, say, reads } = start()
  const from = () => {
    const { since, sinceName } = developmentOf(p, 0)!.difference
    return [since, sinceName]
  }
  approve()
  // Nothing was implemented before.
  assert.equal(developmentOf(p, 0)!.difference.since, null)
  assert.ok(!('sinceName' in developmentOf(p, 0)!.difference))
  reads({ release: 1 })
  draft()
  approve({ release: 1 })
  assert.deepEqual(from(), [1, 'R1'])
  say(block(2))
  draft()
  approve({ release: 1 })
  // The first edition of R2 was never implemented.
  assert.deepEqual(from(), [1, 'R1'])
  reads({ release: 2, edition: 2 })
  draft({ item: 'step', fields: { title: 'Ask once' } })
  approve({ release: 2, edition: 2 })
  assert.deepEqual(from(), [2, 'R2.2'])
  // It is the edition whose text counts, so what came with R2.2 is not in it.
  assert.deepEqual(
    difference(p, 3).changes.map((c) => [c.item.id, c.before]),
    [['step', releaseGraph(p, 3).find((n) => n.id === 'step')]],
  )
  draft()
  approve({ release: 2, edition: 2 })
  assert.equal(developmentOf(p, 0)!.name, 'R3.2')
  assert.deepEqual(from(), [2, 'R2.2'])
  // An earlier release keeps its own.
  assert.equal(developmentOf(p, 0, 2)!.difference.sinceName, 'R1')
})

test('tasks are kept in one place, say who works, and nothing else can write them', () => {
  const { p, approve, say } = start()
  approve()
  const at = { release: 1, edition: 1 }
  const tasks = (...list: object[]) => say({ op: 'tasks', ...at, tasks: list })
  tasks(task(1, { careful: true }), task(2, { after: [1] }))
  const view = () => developmentOf(p, Date.now())!
  assert.deepEqual(
    view().tasks.map((t) => [t.number, t.state, t.careful]),
    [
      [1, 'planned', true],
      [2, 'planned', undefined],
    ],
  )
  const left = view().uncovered
  assert.ok(left.includes('step') && !left.includes('refund') && !left.includes('goal'))

  // A change of one field keeps the others.
  tasks({ number: 1, state: 'done', version: 'abc' })
  const first = view().tasks[0]
  assert.deepEqual(
    [first.title, first.state, first.version, first.careful, first.items],
    ['Task 1', 'done', 'abc', true, ['refund']],
  )
  tasks({ number: 1, careful: false }, { number: 2, state: 'dropped' })
  assert.equal(view().tasks[0].careful, undefined)

  const saved = structuredClone(p)
  for (const [list, why] of [
    [[{ number: 3, title: 'No text' }], /needs a title, a text and its items/],
    [[task(3, { items: ['nowhere'] })], /no item nowhere/],
    [[task(3, { after: [9] })], /comes after one that is not there/],
    [[task(3), task(3)], /twice/],
    [[task(4), task(3, { items: ['nowhere'] })], /no item/],
  ] as const)
    assert.throws(() => tasks(...list), why)
  for (const about of [
    { release: 2, edition: 1 },
    { release: 1, edition: 2 },
  ])
    assert.throws(() => say({ op: 'tasks', ...about, tasks: [task(1)] }), /R1 is in development now/)
  assert.throws(() => say({ op: 'step', ...at, step: 'build', task: 8 }), /no task 8/)
  assert.throws(() => report.parse({ ...block(1), reason: ' ' }))
  assert.throws(() => accept(p, owner, report.parse(block(1))), /connection for work/)
  assert.deepEqual(p, saved)

  // The time since when somebody works on something starts anew with every step only.
  const step = { op: 'step', ...at, step: 'build', role: 'developer', program: 'opus', task: 1 }
  const from = Date.now()
  say(step, from + 1000)
  say({ ...step, note: 'Half done' }, from + 5000)
  const { since, time } = p.development![1].active!
  assert.deepEqual([since - from, time - from], [1000, 5000])
  assert.equal(developmentOf(p, from + 5000 + silentAfter - 1)!.active!.silent, false)
  assert.equal(developmentOf(p, from + 5000 + silentAfter)!.active!.silent, true)
  assert.equal(releaseState(p, 1), 'development')
  say({ ...step, step: 'check', role: 'tester' }, from + 6000)
  assert.equal(p.development![1].active!.since, from + 6000)
  say(block(1))
  assert.equal(p.development![1].active, undefined)
  // Tasks stay with the release through all its editions.
  assert.equal(view().tasks.length, 2)
})

test('WK1 and I4: what the executor does now ends when the release is implemented', async (t) => {
  const f = await team(t)
  const work = await f.connect('work', 'Roam')
  await f.approve(await f.build())
  const step = { op: 'step', release: 1, edition: 1, step: 'Published' }
  await work.call('report', { intent: uid(), report: step })
  const before = await work.call('development')
  assert.deepEqual([before.state, before.active.step], ['development', 'Published'])
  await f.reports({ release: 1, mark: before.mark })
  for (const seen of [await work.call('development'), (await f.status()).latest])
    assert.deepEqual([seen.state, seen.active], ['implemented', undefined])
})

// Two executors that work in different ways. BAAG knows neither of them.
const scheme = (more: object = {}) => ({
  op: 'scheme',
  release: 1,
  edition: 1,
  groups: [
    { id: 'each', title: 'Each task' },
    { id: 'try', title: 'One try' },
  ],
  nodes: [
    { id: 'write', group: 'each', kind: 'agent', title: 'writes', who: 'Smith', uses: 'try' },
    { id: 'good', group: 'each', kind: 'condition', title: 'Good enough?' },
    { id: 'done', group: 'each', kind: 'end', title: 'Done' },
    { id: 'ask', group: 'try', kind: 'person', title: 'asks around', later: true },
  ],
  links: [
    { id: 'l1', from: 'write', to: 'good' },
    { id: 'l2', from: 'good', to: 'done', word: 'yes' },
    { id: 'l3', from: 'good', to: 'write', word: 'no', back: true },
  ],
  ...more,
})
test('the executor decides what it shows of its work', () => {
  const { p, approve, draft, say, reads, again } = start()
  approve()
  const at = { release: 1, edition: 1 }
  const runs = (list: object[], time?: number) => say({ op: 'runs', ...at, runs: list }, time)
  const shown = () => shownOf(p, 1)
  const now = 1000 + Date.now()
  // Without a word of it there is nothing, and nothing is missing.
  assert.deepEqual(JSON.parse(JSON.stringify(shown())), { runs: [], taken: {}, older: 0 })
  say({ op: 'tasks', ...at, tasks: [task(1), task(2)] })
  // Runs need no scheme and no field but a name and a state.
  // One line of what it does now holds until a new run begins.
  say({ op: 'step', ...at, step: 'Reads the code' })
  runs([{ run: 'a', state: 'open' }], now)
  assert.equal(developmentOf(p, now)!.active, undefined)
  say({ op: 'step', ...at, step: 'Published' }, now)
  runs([{ run: 'a', state: 'open' }], now)
  assert.equal(developmentOf(p, now)!.active!.step, 'Published')
  assert.throws(() => runs([{ run: 'b', state: 'open', node: 'write' }]), /no node write/)
  say(scheme(), now)
  const saved = structuredClone(p)
  const { nodes, links, groups } = scheme() as any
  for (const [wrong, why] of [
    [{ nodes: [...nodes, nodes[0]] }, /node write is there twice/],
    [{ groups: [...groups, groups[0]] }, /group each is there twice/],
    [{ links: [...links, links[0]] }, /link l1 is there twice/],
    [{ links: [{ id: 'l9', from: 'good', to: 'gone' }] }, /link l9 names the node gone/],
    [{ nodes: [{ ...nodes[0], uses: 'gone' }], links: [] }, /node write names the group gone/],
    [{ nodes: [{ ...nodes[0], group: 'gone' }], links: [] }, /node write names the group gone/],
    [
      {
        nodes: Array.from({ length: 400 }, (_, i) => ({
          ...nodes[1],
          id: 'n' + i,
          text: 'ж'.repeat(900),
        })),
        links: [],
      },
      /512 KiB/,
    ],
  ] as const)
    assert.throws(() => say(scheme(wrong)), why)
  assert.throws(() => report.parse(scheme({ nodes: [{ ...nodes[0], x: 5 }] })))
  // One wrong run refuses all of the report.
  const fits = { run: 'b', state: 'open', node: 'write', task: 1 }
  for (const [wrong, why] of [
    [{ node: 'gone' }, /no node gone/],
    [{ state: 'done', went: ['l1', 'l9'] }, /no link l9/],
    [{ went: ['l1'] }, /Only a run that ends/],
    [{ task: 9 }, /no task 9/],
  ] as const)
    assert.throws(() => runs([fits, { run: 'c', state: 'open', ...wrong }]), why)
  assert.deepEqual(p, saved)

  // Several are open at once. A waiting one goes on, and one that has ended does not.
  runs([fits, { ...fits, run: 'c', task: 2, who: 'Smith', program: 'opus' }], now + 1)
  runs([{ run: 'b', state: 'waiting', result: 'Until noon' }], now + 2)
  const of = (run: string) => shown().runs.find((r) => r.run === run)!
  assert.deepEqual([of('b').state, of('b').result, of('b').node], ['waiting', 'Until noon', 'write'])
  runs([{ run: 'b', state: 'open' }], now + 3)
  assert.equal(of('b').result, undefined)
  assert.deepEqual(
    developmentOf(p, now)!.open.map((r) => r.run),
    ['a', 'b', 'c'],
  )
  runs([{ run: 'b', state: 'done', tokens: 5, result: 'Written', went: ['l1', 'l3'] }], now + 4)
  assert.deepEqual([of('b').began, of('b').ended, of('b').task], [now + 1, now + 4, 1])
  assert.deepEqual(shown().taken, { l1: 1, l3: 1 })
  assert.throws(() => runs([{ run: 'b', state: 'open' }]), /b has ended/)

  // Another scheme replaces the first. Runs of a node that is gone stay, and so do counts of
  // the links that are still there.
  say(scheme({ nodes: nodes.slice(0, 2), links: links.slice(0, 1) }), now + 5)
  assert.deepEqual([shown().taken, of('b').node], [{ l1: 1 }, 'write'])
  // The same name between other nodes is another link.
  const turned = structuredClone(p)
  accept(
    turned,
    executor,
    report.parse({
      ...scheme({ links: [{ ...links[0], to: 'done' }] }),
      mark: p.development![1].sent!.mark,
    }),
  )
  assert.deepEqual(shownOf(turned, 1).taken, {})

  // An open run is a word of the executor too.
  assert.equal(developmentOf(p, now + 5 + silentAfter)!.silentSince, now + 5)
  assert.equal(developmentOf(p, now + 4 + silentAfter)!.silentSince, undefined)

  // Nobody ends the runs of a release that is not in the work any more.
  const states = () => shown().runs.map((r) => r.state)
  say(block(1), now + 6)
  assert.deepEqual(states(), ['broken', 'done', 'broken'])
  assert.throws(() => runs([{ run: 'd', state: 'open' }]), /blocked/)
  again(1, 1)
  runs([{ run: 'd', state: 'waiting', result: 'Will try again after 5pm' }])
  halt(p, now + 7)
  assert.equal(of('d').result, undefined)
  assert.equal(of('d').state, 'broken')
  again(1, 1)
  runs([{ run: 'e', state: 'open' }])
  assert.ok(reads({ release: 1 }))
  assert.equal(of('e').state, 'broken')
  // The next release has a scheme of its own, or none.
  draft()
  approve({ release: 1 })
  assert.equal(shownOf(p, 2).scheme, undefined)
  assert.ok(shown().scheme)
  assert.equal(withoutShown(p).development![1].scheme, undefined)
  assert.ok(p.development![1].scheme)
})

test('an executor that has shown only its scheme can have no news too', () => {
  const { p, approve, say, again } = start()
  approve()
  const now = Date.now()
  say(scheme(), now)
  assert.equal(developmentOf(p, now + silentAfter)!.silentSince, now)
  assert.equal(developmentOf(p, now + silentAfter - 1)!.silentSince, undefined)
  // Who has shown something goes on with every report, also one about a task.
  say({ op: 'tasks', release: 1, edition: 1, tasks: [task(1)] }, now + 1000)
  assert.equal(developmentOf(p, now + silentAfter)!.silentSince, undefined)
  assert.equal(developmentOf(p, now + 1000 + silentAfter)!.silentSince, now + 1000)
  // After another sending the earlier scheme says nothing about who has it now.
  say(block(1), now + 1001)
  again(1, 1)
  p.development![1].sent!.time = now + 1002
  assert.equal(developmentOf(p, now + 1002 + silentAfter)!.silentSince, undefined)
})

test('a link can be called like something that every object has', () => {
  const { p, approve, say } = start()
  approve()
  const links = [{ id: 'constructor', from: 'write', to: 'good', back: true }]
  say(scheme({ links }))
  say({ op: 'runs', release: 1, edition: 1, runs: [{ run: 'a', state: 'open' }] })
  say(scheme({ links }))
  const { taken } = shownOf(p, 1)
  assert.deepEqual(taken, {})
  assert.equal(timesOf(taken)('constructor'), 0)
  assert.equal(timesOf(JSON.parse('{"constructor":2}'))('constructor'), 2)
})

test('exits beside a step stay inside of the drawing', () => {
  for (const exits of [1, 3, 5])
    for (const before of [0, 1]) {
      const node = (id: string, group: string, kind = 'program') =>
        ({ id, group, kind, title: id }) as never
      const out = Array.from({ length: exits }, (_, i) => 'out' + i)
      const nodes = [
        ...(before ? [node('begin', 'one')] : []),
        ...[node('Review', 'one', 'condition'), node('Continue', 'one')],
        ...out.map((id) => node(id, 'two')),
      ]
      const link = (from: string, to: string) => ({ id: from + to, from, to })
      const links = [link('Review', 'Continue'), ...out.map((id) => link('Review', id))]
      if (before) links.push(link('begin', 'Review'))
      const drawing = arrange({ nodes, links }, {}, 'one', 486)
      const top = Math.min(...drawing.exits.map((e) => e.y))
      assert.equal(drawing.exits.length, exits)
      const above = drawing.boxes.find((b) => b.node.id === 'begin')
      assert.ok(top - 17 >= (above ? above.y + above.h : 0), `${exits} exits begin at ${top}`)
    }
})

test('the last runs are kept, and an open one always', () => {
  const { p, approve, say } = start()
  approve()
  say(scheme())
  const runs = (list: object[]) => say({ op: 'runs', release: 1, edition: 1, runs: list })
  runs([{ run: 'first', state: 'open' }])
  for (let i = 0; i < 21; i++)
    runs(Array.from({ length: 50 }, (_, k) => ({ run: `r${i}-${k}`, state: 'done', went: ['l1', 'l3'] })))
  const { runs: kept, older, taken } = shownOf(p, 1)
  assert.deepEqual([kept.length, older, kept[0].run, kept[1].run], [1000, 51, 'first', 'r1-1'])
  assert.deepEqual(taken, { l1: 1050, l3: 1050 })
  const many = (name: string) => Array.from({ length: 50 }, (_, k) => ({ run: name + k, state: 'open' }))
  runs(many('a'))
  assert.throws(() => runs(many('b')), /Up to 100 runs/)
})

test('an answer of the owner to one block never lifts the next one', async (t) => {
  const f = await team(t)
  const work = await f.connect('work', 'Roam')
  await f.approve(await f.build())
  const blocks = (reason: string) =>
    work.call('report', { intent: uid(), report: { ...block(1), reason } })
  await blocks('Question A')
  // Two pages show the same block. Its answer is lost on the way back.
  const { mark } = (await f.status()).latest
  const first = { intent: uid(), release: 1, edition: 1, mark, note: 'Only about A' }
  const other = { ...first, intent: uid(), note: 'From the other page' }
  await f.web(f.on + 'development', first)
  const { latest } = await f.status()
  assert.deepEqual([latest.state, latest.sent.note], ['development', 'Only about A'])
  assert.match((await f.web(f.on + 'development', other, 409)).error, /was sent again since you read it/)
  await blocks('Question B')
  // The same request gets its earlier answer and changes nothing. With another content it is refused.
  await f.web(f.on + 'development', first)
  await f.web(f.on + 'development', { ...first, note: 'Also about B' }, 409)
  for (const late of [other, { ...other, mark: undefined }])
    assert.match((await f.web(f.on + 'development', late, 409)).error, /was sent again since you read it/)
  const now = (await f.status()).latest
  assert.deepEqual([now.state, now.blocked.reason, now.earlier.length], ['blocked', 'Question B', 1])
  await f.resend({ note: 'About B' })
  assert.equal((await f.status()).latest.sent.note, 'About B')
})

const refusedStop = /Nothing was stopped, because this release was implemented, blocked or sent again/
test('DV2-3 the owner stops a release, and then a next edition or the same one goes on', async (t) => {
  const f = await team(t)
  const work = await f.connect('work', 'Roam')
  await f.approve(await f.build())
  const report = (x: object) =>
    work.call('report', { intent: uid(), report: { release: 1, edition: 1, ...x } })
  const done = { state: 'done', version: '3f9c2ab' }
  await report({ op: 'tasks', tasks: [task(1, done), task(2, done), task(3)] })
  await report(scheme())
  const run = { run: 'x', state: 'open', node: 'write', task: 3, program: 'astra', result: 'So far' }
  await report({ op: 'runs', runs: [run] })
  const { mark, tasks, open } = (await f.status()).latest
  const asked = { intent: uid(), release: 1, edition: 1, mark, reason: 'A rule is missing.' }
  await f.web(f.on + 'development/stop', asked)
  const { latest, shown } = await f.get(f.on + 'development?shown=')
  const said = {
    title: 'writes',
    who: 'Smith',
    program: 'astra',
    task: 3,
    note: 'So far',
    time: open[0].time,
  }
  const { time, ...blocked } = latest.blocked
  assert.deepEqual(blocked, {
    edition: 1,
    reason: 'A rule is missing.',
    stopped: true,
    author: 'user',
    said: [said],
  })
  assert.ok(time >= open[0].time)
  assert.deepEqual([latest.state, latest.blocks, latest.open], ['blocked', [latest.blocked], []])
  assert.deepEqual(latest.tasks, tasks)
  assert.deepEqual([shown.runs[0].state, shown.runs[0].result], ['broken', undefined])
  assert.match(f.project().events[0].what, /^Stopped by the owner · R1$/)
  // An executor reads the same.
  assert.deepEqual((await work.call('development')).blocked, latest.blocked)

  // The same request stops once, and its number does not hold for another reason.
  await f.web(f.on + 'development/stop', asked)
  await f.web(f.on + 'development/stop', { ...asked, reason: 'Another' }, 409)
  assert.equal((await f.status()).latest.blocks.length, 1)
  // C3-3 a report after the stop is refused and changes nothing.
  const late = { op: 'tasks', release: 1, edition: 1, tasks: [task(3, done)] }
  const answer = await work.raw('report', { intent: uid(), report: late })
  assert.ok(answer.failed && answer.text.includes(readAgain), answer.text)
  assert.deepEqual((await f.status()).latest.tasks, tasks)

  // The same edition goes on with a new mark, and the earlier request says nothing about it.
  await f.reports({ version: '1' })
  await f.resend({ note: 'Go on' })
  const again = (await f.status()).latest
  assert.notEqual(again.mark, mark)
  assert.deepEqual([again.state, again.tasks, again.blocks.length], ['development', tasks, 1])
  await f.web(f.on + 'development/stop', asked)
  const old = await f.web(f.on + 'development/stop', { ...asked, intent: uid() }, 409)
  assert.match(old.error, refusedStop)
  assert.equal((await f.status()).latest.state, 'development')

  // Without a reason, and nobody has said anything since the release was sent again.
  const { reason: _, ...silent } = { ...asked, intent: uid(), mark: again.mark }
  await f.web(f.on + 'development/stop', silent)
  const second = (await f.status()).latest.blocked
  assert.deepEqual([second.reason, second.stopped, 'said' in second], ['', true, false])
  await f.draft()
  await f.approve(await f.build())
  const next = (await f.status()).latest
  assert.deepEqual([next.name, next.state, next.blocks.length], ['R1.2', 'development', 2])
  assert.deepEqual(next.tasks, tasks)
})

test('a stop holds only for the sending that the page showed', () => {
  const { p, approve, draft, say, reads, again } = start()
  approve()
  const about = { release: 1, edition: 1 }
  const seen = () => {
    const { mark, attempt } = developmentOf(p, 0)!
    return { ...about, mark, attempt }
  }
  const refused = (x: Parameters<typeof stop>[2]) => {
    const before = structuredClone(p)
    assert.throws(() => stop(p, owner, x), refusedStop)
    assert.deepEqual(p, before)
  }
  const page = seen()
  for (const x of [about, { ...page, mark: uid() }, { ...page, edition: 2 }, { ...page, release: 2 }])
    refused(x)
  say(block(1))
  refused(page)
  again(1, 1)
  refused(page)
  // A next edition took its place.
  const first = seen()
  draft()
  approve()
  refused(first)
  reads({ release: 1, edition: 2 })
  refused({ ...seen(), edition: 2 })
  // Only the owner in the studio.
  draft()
  approve({ release: 1, edition: 2 })
  const now = { ...seen(), release: 2 }
  for (const a of [
    executor,
    { ...owner, channel: 'mcp' as const },
    { ...owner, role: 'editor' as const },
    { ...owner, role: 'viewer' as const },
  ])
    assert.throws(() => stop(p, a, now), /Owner only/)
  stop(p, owner, now)
  assert.equal(releaseState(p, 2), 'blocked')
})

test('a release from before marks existed is stopped by its attempt', () => {
  const { p, approve } = start()
  approve()
  delete p.development![1].sent!.mark
  const { attempt } = developmentOf(p, 0)!
  const about = { release: 1, edition: 1 }
  for (const x of [about, { ...about, attempt: attempt! - 1 }, { ...about, attempt, mark: 'x' }])
    assert.throws(() => stop(p, owner, x), refusedStop)
  stop(p, owner, { ...about, attempt })
  assert.equal(p.development![1].blocked!.stopped, true)
})

test('every new block keeps what the executor said last in this sending', () => {
  const { p, approve, say } = start()
  approve()
  const at = { release: 1, edition: 1 }
  const sent = () => p.development![1].sent!.time
  const again = () => sendRelease(p, owner, at, sent() + 10)
  const last = () => p.development![1].blocked!
  say({ op: 'tasks', ...at, tasks: [task(1)] })
  const step = { step: 'Checks', role: 'Tester', program: 'astra', task: 1, note: 'Long' }
  say({ op: 'step', ...at, ...step }, sent() + 5)
  say(block(1), sent() + 9)
  const said = {
    title: 'Checks',
    who: 'Tester',
    program: 'astra',
    task: 1,
    note: 'Long',
    time: sent() + 5,
  }
  assert.deepEqual([last().said, last().stopped], [[said], undefined])
  // All runs of the latest report in its order, with the title that the node had when it arrived.
  again()
  say(scheme(), sent() + 1)
  const runs = (list: object[], time: number) => say({ op: 'runs', ...at, runs: list }, sent() + time)
  runs([{ run: 'a', state: 'open', node: 'write' }], 2)
  runs(
    [
      { run: 'a', state: 'waiting' },
      { run: 'b', state: 'done', who: 'Other' },
    ],
    3,
  )
  const { nodes } = scheme()
  say(scheme({ nodes: nodes.map((n) => ({ ...n, title: n.title + ' now' })) }), sent() + 4)
  say(block(1), sent() + 9)
  assert.deepEqual(last().said, [
    { title: 'writes', who: 'Smith', time: sent() + 3 },
    { who: 'Other', time: sent() + 3 },
  ])
  // The runs of the sending before say nothing about this one.
  again()
  say(block(1), sent() + 9)
  assert.equal('said' in last(), false)
  assert.equal(p.development![1].blocks.length, 3)
})

test('every new block keeps the words of the run that was reported last', () => {
  const { p, approve, say } = start()
  approve()
  const at = { release: 1, edition: 1 }
  const d = () => p.development![1]
  const words = 'Waiting for a deployment slot\n\nThe second line'
  let count = 0
  for (const byOwner of [true, false])
    for (const state of ['open', 'waiting', 'done', 'failed'])
      for (const result of [words, undefined]) {
        const time = d().sent!.time + 5
        const run = 'run-' + ++count
        say({ op: 'runs', ...at, runs: [{ run, state, result }] }, time)
        if (byOwner) stop(p, owner, { ...at, mark: d().sent!.mark }, time + 1)
        else say(block(1), time + 1)
        const { blocked, blocks } = developmentOf(p, 0)!
        assert.deepEqual(blocked!.said, [{ ...(result && { note: result }), time }])
        assert.deepEqual(blocks.at(-1), blocked)
        // The list of runs stays as it was: only one that has ended keeps its result.
        const kept = d().runs!.at(-1)!
        const ends = state === 'done' || state === 'failed'
        assert.deepEqual([kept.state, kept.result], ends ? [state, result] : ['broken', undefined])
        sendRelease(p, owner, { ...at, mark: d().sent!.mark }, time + 2)
      }
})

test('the words of the executor arrive through MCP and stay in the block without blanks at the ends', async (t) => {
  const f = await team(t)
  const work = await f.connect('work', 'Roam')
  await f.approve(await f.build())
  const about = { release: 1, edition: 1 }
  const report = (x: object) => ({ intent: uid(), report: { ...about, ...x } })
  const step = (note: string) => report({ op: 'step', step: 'Checks', note })
  const run = (state: string) => (result: string) =>
    report({ op: 'runs', runs: [{ run: uid(), state, result }] })
  const words = 'Build\n    Compile:  a  b\n\n        Test'
  const kinds = [step, ...['open', 'waiting', 'done', 'failed'].map(run)]
  for (const [i, says] of kinds.entries()) {
    const limit = i ? 600 : 1200
    // The limit counts what remains.
    for (const text of [words, 'x'.repeat(limit)]) {
      await work.call('report', says(' \n  ' + text + ' \n'))
      const { mark } = (await f.status()).latest
      await f.web(f.on + 'development/stop', { intent: uid(), ...about, mark })
      const { blocked, blocks } = await work.call('development')
      assert.deepEqual([blocked.said[0].note, blocks.at(-1).said[0].note], [text, text])
      await f.resend({})
    }
    for (const text of ['x'.repeat(limit + 1), '', ' \n '])
      assert.ok((await work.raw('report', says(text))).failed)
  }
})

test('an earlier sending says whether a block has ended it, whatever the clock says', () => {
  const { p, approve, draft } = start()
  approve()
  const at = { release: 1, edition: 1 }
  const sent = () => p.development![1].sent!
  const ended = () => developmentOf(p, 0)!.earlier.map((s) => s.blocked)
  stop(p, owner, { ...at, mark: sent().mark }, sent().time - 60000)
  sendRelease(p, owner, { ...at, mark: sent().mark })
  assert.deepEqual(ended(), [true])
  // Replaced by a next edition, and given up by a recovery.
  draft()
  approve()
  halt(p)
  assert.deepEqual(ended(), [true, false, false])
  sendRelease(p, owner, { release: 1, edition: 2 })
  stop(p, owner, { release: 1, edition: 2, mark: sent().mark })
  halt(p)
  sendRelease(p, owner, { release: 1, edition: 2, mark: sent().mark })
  assert.deepEqual(ended(), [true, false, false, true])
  assert.equal('blocked' in developmentOf(p, 0)!.sent!, false)
})

test('the clock of the server does not decide what was said last', () => {
  const { p, approve, say } = start()
  approve()
  const at = { release: 1, edition: 1 }
  const d = () => p.development![1]
  const runs = (time: number, ...list: object[]) => say({ op: 'runs', ...at, runs: list }, time)
  const halted = (time: number) => {
    stop(p, owner, { ...at, mark: d().sent!.mark }, time)
    return d().blocked!.said
  }
  const again = (time: number) => sendRelease(p, owner, { ...at, mark: d().sent!.mark }, time)
  const first = d().sent!.time
  runs(first + 10, { run: 'a', state: 'done', who: 'Developer' })
  assert.deepEqual(halted(first + 11), [{ who: 'Developer', time: first + 10 }])
  // Set back before the release is sent again: the run of the sending before is not of this one.
  again(first + 5)
  assert.equal(halted(first + 7), undefined)
  // Set back during a sending: the last report counts, and not the latest time.
  again(first + 20)
  runs(first + 30, { run: 'b', state: 'done', who: 'Developer' })
  runs(first + 2, { run: 'c', state: 'open', who: 'Tester' })
  // The page and the connections do not get what only BAAG needs.
  assert.deepEqual(Object.keys(developmentOf(p, 0)!.sent!).sort(), ['author', 'edition', 'mark', 'time'])
  assert.deepEqual(halted(first + 3), [{ who: 'Tester', time: first + 2 }])
  // The same between a step and its open run, whichever of them comes later.
  again(first + 40)
  runs(first + 41, { run: 'd', state: 'open' })
  say({ op: 'step', ...at, step: 'Publishing' }, first + 50)
  runs(first + 45, { run: 'd', state: 'waiting', result: 'Failed' })
  assert.deepEqual(halted(first + 51), [
    { note: 'Failed', time: first + 45 },
    { title: 'Publishing', time: first + 50 },
  ])
  again(first + 60)
  runs(first + 70, { run: 'e', state: 'open' })
  say({ op: 'step', ...at, step: 'Publishing' }, first + 65)
  assert.deepEqual(halted(first + 71), [{ title: 'Publishing', time: first + 65 }])
})

const slot = 'Upload failed,\n  waiting for more space'
test('a block has the runs of the last report and then the step that still held', async (t) => {
  const f = await team(t)
  const work = await f.connect('work', 'Roam')
  await f.approve(await f.build())
  const about = { release: 1, edition: 1 }
  const say = (x: object) => work.call('report', { intent: uid(), report: { ...about, ...x } })
  for (const byOwner of [true, false])
    for (const state of ['open', 'waiting', 'done', 'failed']) {
      const run = uid()
      await say({ op: 'runs', runs: [{ run, state: 'open', who: 'Developer', result: 'Before' }] })
      await say({ op: 'step', step: 'Publishing', note: 'Uploading files' })
      const step = (await work.call('development')).active
      await say({ op: 'runs', runs: [{ run, state, result: slot }] })
      const told = (await f.get(f.on + 'development?shown=')).shown.runs.at(-1)
      const { mark } = (await f.status()).latest
      if (byOwner) await f.web(f.on + 'development/stop', { intent: uid(), ...about, mark })
      else await say({ op: 'block', reason: 'No space' })
      const said = [
        { who: 'Developer', note: slot, time: told.time },
        { title: 'Publishing', note: 'Uploading files', time: step.time },
      ]
      for (const { blocked, blocks } of [(await f.status()).latest, await work.call('development')])
        assert.deepEqual([blocked.said, blocks.at(-1).said], [said, said])
      await f.resend({})
    }
})

test('each report of a step or of runs replaces what a block would keep', () => {
  const { p, approve, say } = start()
  approve()
  const at = { release: 1, edition: 1 }
  const d = () => p.development![1]
  const step = { op: 'step', ...at, step: 'Publishing', note: 'Uploading files' }
  const runs = (...list: object[]) => ({ op: 'runs', ...at, runs: list })
  const notes = (...reports: object[]) => {
    for (const x of reports) say(x)
    say(block(1))
    const { blocked } = d()
    sendRelease(p, owner, { ...at, mark: d().sent!.mark })
    return blocked!.said?.map((s) => s.note)
  }
  const open = { run: 'a', state: 'open', result: 'First' }
  const words = 'Uploading files'
  assert.deepEqual(notes(runs(open), runs({ ...open, result: 'Second' }), step), [words])
  assert.deepEqual(notes(step, runs({ ...open, run: 'b' })), ['First'])
  assert.deepEqual(
    notes(
      runs({ run: 'c', state: 'failed', result: 'Of C' }, { run: 'd', state: 'open', result: 'Of D' }),
    ),
    ['Of C', 'Of D'],
  )
  // A run has only the result of its last report. Tasks, findings and the scheme change nothing.
  assert.deepEqual(
    notes(
      runs({ ...open, run: 'e' }),
      runs({ run: 'e', state: 'waiting' }),
      { op: 'tasks', ...at, tasks: [task(1, { note: 'A note' })] },
      { op: 'finding', ...at, text: 'It fails' },
      scheme(),
    ),
    [undefined],
  )
  assert.equal(notes(), undefined)
  // A run that ends in a report is there, also if the list of runs has no more room for it.
  say(runs({ ...open, run: 'long' }))
  for (let i = 0; i < 20; i++)
    say(runs(...Array.from({ length: 50 }, (_, n) => ({ run: `r${i}-${n}`, state: 'done' }))))
  const last = [
    { run: 'long', state: 'done', result: 'The end' },
    { run: 'next', state: 'open', result: 'Goes on' },
  ]
  assert.deepEqual(notes(runs(...last)), ['The end', 'Goes on'])
  assert.ok(!d().runs!.some((r) => r.run === 'long'))
})

test('what a block would keep is in no sending that anybody reads', () => {
  const { p, approve, say } = start()
  approve()
  const at = { release: 1, edition: 1 }
  const clean = () => {
    const { sent, earlier } = developmentOf(p, 0)!
    const brief = withoutShown(p).development![1]
    for (const s of [sent!, ...earlier, brief.sent!, ...(brief.earlier ?? [])])
      assert.equal('said' in s, false)
  }
  clean()
  say({ op: 'step', ...at, step: 'Publishing' })
  assert.equal(p.development![1].sent!.said!.length, 1)
  clean()
  say(block(1))
  clean()
  sendRelease(p, owner, { ...at, mark: p.development![1].sent!.mark })
  assert.equal('said' in p.development![1].earlier![0], false)
  clean()
})

test('a release that an earlier version has sent keeps what is there, the later first', () => {
  const { p, approve, say } = start()
  approve()
  const at = { release: 1, edition: 1 }
  const { sent } = p.development![1]
  const { mark, time } = sent!
  const run = (run: string, state: string, late: number) =>
    say({ op: 'runs', ...at, runs: [{ run, state, who: run }] }, time + late)
  run('a', 'open', 1)
  run('b', 'open', 2)
  run('c', 'done', 3)
  const step = { title: 'Publishing', note: 'Uploading files', time: time + 4 }
  say({ op: 'step', ...at, step: step.title, note: step.note }, step.time)
  // As the earlier version has stored it.
  const after = (work: (q: Project) => void) => {
    const q: Project = JSON.parse(JSON.stringify(p))
    delete q.development![1].sent!.said
    work(q)
    stop(q, owner, { ...at, mark }, time + 9)
    return q.development![1].blocked!.said
  }
  const none = () => {}
  assert.deepEqual(after(none), [step, { who: 'c', time: time + 3 }])
  run('a', 'waiting', 5)
  assert.deepEqual(after(none), [{ who: 'a', time: time + 5 }, step])
  // The first report after the update writes the list.
  const more = report.parse({ op: 'runs', ...at, mark, runs: [{ run: 'b', state: 'waiting' }] })
  assert.deepEqual(
    after((q) => accept(q, executor, more, time + 6)),
    [{ who: 'b', time: time + 6 }, step],
  )
  // Runs of the sending before, which BAAG has broken off, are not of this one.
  assert.equal(
    after((q) => {
      const d = q.development![1]
      delete d.active
      d.runs = d.runs!.map((r) => ({ ...r, state: 'broken' as const }))
    }),
    undefined,
  )
})

test('only the owner in the studio can stop a release, also in a full project', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const { mark } = (await f.status()).latest
  const asked = { intent: uid(), release: 1, edition: 1, mark, reason: 'Because' }
  const role = (to: string) => f.store.run('UPDATE members SET role=? WHERE project=?', to, f.id)
  for (const other of ['editor', 'viewer']) {
    role(other)
    await f.web(f.on + 'development/stop', asked, 403)
  }
  role('owner')
  for (const scope of ['read', 'write', 'work']) {
    const { token, tools } = await f.connect(scope, scope)
    assert.ok(!tools.some((name) => /stop/.test(name)))
    const r = await fetch(f.origin + '/api/' + f.on + 'development/stop', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: f.origin,
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(asked),
    })
    assert.equal(r.status, 401)
  }
  await f.web(f.on + 'development/stop', { ...asked, reason: 'x'.repeat(4001) }, 400)
  process.env.BAAG_BLOCKED_OUTPUT = 'very-secret'
  try {
    await f.web(f.on + 'development/stop', { ...asked, reason: 'It is very-secret' }, 422)
  } finally {
    delete process.env.BAAG_BLOCKED_OUTPUT
  }
  assert.equal((await f.status()).latest.state, 'development')
  f.store.projectBytes = 1
  await f.web(f.on + 'development/stop', { ...asked, reason: 'x'.repeat(4000) })
  assert.equal((await f.status()).latest.blocked.reason.length, 4000)
})

test('a block of a release from before marks existed is answered by its attempt', () => {
  const { p, approve, say } = start()
  approve()
  const d = p.development![1]
  delete d.sent!.mark
  const { attempt } = developmentOf(p, 0)!
  say({ ...block(1), mark: undefined, attempt })
  const about = { release: 1, edition: 1 }
  for (const x of [about, { ...about, attempt: attempt! - 1 }, { ...about, attempt, mark: 'x' }])
    assert.throws(() => send(p, owner, x), /was sent again since you read it/)
  send(p, owner, { ...about, attempt })
  assert.ok(d.sent!.mark)
  // The one that was never sent has neither, and an answer to that page works once too.
  say(block(1))
  assert.throws(() => send(p, owner, about), /was sent again since you read it/)
})

test('a report for an earlier state of a task is refused, and progress is no other state', () => {
  const { p, approve, say } = start()
  approve()
  const at = (n = 1) => developmentOf(p, 0)!.tasks.find((t) => t.number === n)!
  const tasks = (...list: object[]) => say({ op: 'tasks', release: 1, edition: 1, tasks: list })
  const changed = /Task 1 was changed since you read it, so nothing was written\. Read the release again/
  tasks(task(1, { rev: 0 }))
  assert.equal(at().rev, 1)
  // Somebody else has written it meanwhile.
  assert.throws(() => tasks(task(1, { rev: 0, title: 'Mine' })), changed)
  const goesOn = [
    { state: 'working' },
    { state: 'checking', note: 'x' },
    { state: 'working', careful: true },
  ]
  for (const x of goesOn) tasks({ number: 1, rev: 1, ...x })
  assert.equal(at().rev, 1)
  const done = { number: 1, rev: 1, state: 'done', version: 'a' }
  // Each of these is another task for whoever works on it, and nothing of the report is written.
  let rev = 1
  for (const x of [
    { text: 'Another text' },
    { title: 'Another title' },
    { items: ['step'] },
    { state: 'planned' },
    { state: 'dropped' },
  ]) {
    tasks({ number: 1, ...x })
    assert.equal(at().rev, ++rev, JSON.stringify(x))
    assert.throws(() => tasks(task(2), { ...done, rev: rev - 1 }), changed)
    assert.equal(at(2), undefined)
  }
  tasks({ ...done, rev })
  assert.deepEqual([at().rev, at().state], [++rev, 'done'])
  // The same words again change nothing, and another version or opening it again does.
  tasks({ number: 1, state: 'done', items: ['step'] })
  assert.equal(at().rev, rev)
  tasks({ number: 1, state: 'done', version: 'b' })
  assert.equal(at().rev, ++rev)
  tasks({ number: 1, state: 'working' })
  assert.equal(at().rev, ++rev)
  // Who names none is not held up, as before. One from before this was counted is the first.
  tasks({ number: 1, state: 'planned', text: 'Without' })
  delete p.development![1].tasks[0].rev
  assert.equal(at().rev, 1)
  tasks({ number: 1, rev: 1, text: 'Counted' })
  assert.equal(at().rev, 2)
})

test('the table of rule WK1 says when there is no news', () => {
  const table = spec.find((n) => n.id === 'WK1')!.table!
  assert.equal(table.rows[0].max! * 3600000, silentAfter)
})

test('editions keep their numbers and marks in a transferred history, and nothing starts there', (t) => {
  const { p, approve, draft, say, again } = start()
  approve()
  say(block(1))
  again(1, 1, 'A note that stays behind')
  say(block(1))
  draft()
  approve()
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  store.run("INSERT INTO users VALUES('u','Owner','',NULL)")
  const bundle = historyBundle(p)
  const { id } = importHistory(store, 'u', { name: 'Copy', history: bundle })
  const copy = store.read(id)
  assert.deepEqual(
    copy.releases.map((r) => releaseName(copy, r.num)),
    ['R1', 'R1.2'],
  )
  assert.equal(releaseState(copy, 1), 'idle')
  assert.throws(() => sendRelease(copy, owner, { release: 1, edition: 2 }), /Only a blocked/)
  assert.deepEqual(historyBundle(copy).contents.releases, bundle.contents.releases)
  // The first edition was sent twice.
  const { earlier, sent } = p.development![1]
  const marks = [[earlier![0].mark, earlier![1].mark], [sent!.mark]]
  assert.equal(new Set(marks.flat().filter(Boolean)).size, 3)
  const marked = (q: Project) => q.releases.map((r) => marksOf(q, r.num))
  assert.deepEqual([marked(p), marked(copy)], [marks, marks])
  assert.equal(copy.development, undefined)
  assert.ok(!JSON.stringify(bundle).includes('stays behind'))
  // An approval of the transferred base is a release of this project.
  apply(copy, { op: 'branch', name: 'Adopt', base: 2 }, owner)
  const branches = [ref(copy.branches.at(-1)!)]
  apply(copy, { op: 'build', name: 'V', base: 2, branches }, owner)
  publish(copy, copy.candidates.at(-1)!, owner, uid(), Date.now())
  assert.deepEqual([releaseName(copy, 3), releaseState(copy, 2)], ['R2', 'development'])
  // The release of this project has the mark of its own sending, and the others keep theirs.
  assert.deepEqual(marked(copy), [...marks, [copy.development![2].sent!.mark]])
})

async function team(t: TestContext) {
  const f = await fixture(true)
  t.after(f.close)
  let cookie = ''
  const password = uid()
  const ask = async (method: string, path: string, body?: unknown, status = 200) => {
    const r = await fetch(f.origin + '/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: f.origin, Cookie: cookie },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const text = await r.text()
    assert.equal(r.status, status, text)
    if (r.headers.has('Set-Cookie')) cookie = r.headers.getSetCookie()[0].split(';')[0]
    return JSON.parse(text)
  }
  const web = (path: string, body: unknown, status?: number) => ask('POST', path, body, status)
  await web('login', { name: 'user', password })
  const { id } = await web('projects', { name: 'Test', graph: studio() })
  const on = 'projects/' + id + '/'
  const change = (cmd: object) => web(on + 'change', { intent: uid(), cmd })
  const project = () => f.store.read(id)
  const build = async () => {
    const branches = [ref(project().branches.at(-1)!)]
    const made = await change({ op: 'build', name: 'V', base: project().releases.length, branches })
    return { candidate: made.id, review: 1, intent: uid() }
  }
  const approve = async (asked: object) => {
    const { code, target } = await web(on + 'confirm', asked)
    return { target, release: await web(on + 'publish', { ...asked, code, password }) }
  }
  const draft = async () => {
    await change({ op: 'branch', name: 'Next', base: project().releases.length })
    const patch = { op: 'patch', item: 'refund', fields: { text: 'Refund ' + uid() }, note: 'E' }
    await change({ ...patch, branch: ref(project().branches.at(-1)!) })
  }
  const connect = async (scope: string, label: string) => {
    const { token } = await web(on + 'connect', { op: 'key', scope, label })
    const c = new Client({ name: 'test', version: '1' })
    t.after(() => c.close())
    await c.connect(
      new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
        requestInit: { headers: { authorization: 'Bearer ' + token } },
      }),
    )
    const raw = async (name: string, args: Record<string, unknown> = {}) => {
      // A report names the present mark unless the test gives another one.
      if (name === 'report')
        args = {
          ...args,
          report: { mark: developmentOf(project(), 0)?.mark, ...(args.report as object) },
        }
      const r = await c.callTool({ name, arguments: args })
      return { failed: !!r.isError, text: (r.content as { text: string }[])[0].text }
    }
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await raw(name, args)
      assert.ok(!r.failed, r.text)
      return JSON.parse(r.text)
    }
    const tools = (await c.listTools()).tools.map((x) => x.name).sort()
    return { token, raw, call, tools }
  }
  const get = (path: string) => ask('GET', path)
  const status = () => get(on + 'development')
  // The owner has just read the page, unless the test says what they have read.
  const resend = async (more: object = {}, code?: number) => {
    const { mark, attempt } = (await status()).latest
    const about = { intent: uid(), release: 1, edition: 1, mark, attempt }
    return web(on + 'development', { ...about, ...more }, code)
  }
  // The product answers at its address, as if a minute had passed each time.
  setVersionSource(f.store, id, 'Owner', 0, 'https://shop.example.com/version.json')
  const reports = (seen: Seen) => {
    f.store.run("UPDATE version_sources SET body=json_remove(body,'$.tried')")
    return readVersions(f.store, Date.now, async () => withMark(project(), seen))
  }
  // Before its first release a new product has nothing to answer with.
  await readVersions(f.store, Date.now, () => Promise.reject(Error('404')))
  return {
    ...f,
    id,
    on,
    web,
    get,
    project,
    build,
    approve,
    draft,
    connect,
    status,
    resend,
    reports,
    change,
  }
}

test('through MCP a version that was named during the check does not make a corrected task done', async (t) => {
  const f = await team(t)
  const work = await f.connect('work', 'Roam')
  const about = (edition: number, x: object) => ({
    intent: uid(),
    report: { op: 'tasks', release: 1, edition, tasks: [{ number: 1, ...x }] },
  })
  const seen = async () => {
    const { tasks, uncovered } = await work.call('development')
    const { state, version, edition } = tasks[0]
    return [state, version, edition, uncovered.includes('refund')]
  }
  await f.approve(await f.build())
  await work.call('report', about(1, task(1, { state: 'done', version: 'a' })))
  await work.call('report', { intent: uid(), report: block(1) })
  await f.draft()
  await f.approve(await f.build())
  assert.deepEqual(await seen(), ['done', 'a', 1, true])
  for (const state of ['planned', 'working', 'checking']) {
    const said = await work.call('report', about(2, { state, version: 'c' }))
    assert.ok(said.uncovered.includes('refund'))
    assert.deepEqual(await seen(), [state, undefined, 2, true])
  }
  const refused = await work.raw('report', about(2, { state: 'done' }))
  assert.ok(refused.failed)
  assert.match(refused.text, /A task that is done needs the version of the code: 1/)
  await work.call('report', about(2, { state: 'done', version: 'd' }))
  assert.deepEqual(await seen(), ['done', 'd', 2, false])
})

test('a release goes from the approval to the product through the studio and MCP', async (t) => {
  const f = await team(t)
  const work = await f.connect('work', 'Roam')
  assert.deepEqual(work.tools, [
    'changes',
    'development',
    'read_spec',
    'report',
    'requirements',
    'review_report',
    'review_request',
  ])
  const author = await f.connect('write', 'Author')
  const reader = await f.connect('read', 'Reader')
  for (const c of [author, reader]) {
    assert.ok(c.tools.includes('development') && c.tools.includes('changes'))
    assert.ok(!c.tools.includes('report'))
    assert.ok((await c.raw('report', { intent: 'x', report: block(1) })).failed)
  }
  assert.equal((await work.call('development')).release, null)
  assert.equal((await f.status()).latest, null)

  const asked = await f.build()
  assert.equal((await f.approve(asked)).target, 'R1')
  const found = await work.call('development')
  assert.deepEqual([found.release, found.edition, found.state], [1, 1, 'development'])
  const page = await work.call('changes', { limit: 5 })
  const rest = await work.call('changes', { ...page.next, limit: 100 })
  assert.equal(page.changes.length + rest.changes.length, studio().length)
  assert.equal(rest.next, undefined)

  const tasks = { op: 'tasks', release: 1, edition: 1, tasks: [task(1)] }
  const said = await work.call('report', { intent: 'one', report: tasks })
  assert.ok(said.saved && said.uncovered.includes('step'))
  // The answer has what was written, as it is now, and not everything there is.
  assert.deepEqual([said.tasks.length, said.tasks[0].number, said.tasks[0].state], [1, 1, 'planned'])
  assert.equal(said.tasks[0].text, undefined)
  const { at, guidance, ...again } = await work.call('report', { intent: 'one', report: tasks })
  assert.ok(at && guidance)
  assert.deepEqual(again, { ...said, repeated: true })
  assert.ok((await work.raw('report', { intent: 'one', report: block(1) })).failed)
  const step = {
    op: 'step',
    release: 1,
    edition: 1,
    step: 'check',
    role: 'tester',
    program: 'astra',
    task: 1,
  }
  assert.equal((await work.call('report', { intent: 'two', report: step })).tasks, undefined)
  // Who works and at which step is the same in the studio and over MCP.
  for (const seen of [(await f.status()).latest, await reader.call('development')]) {
    assert.deepEqual(
      [seen.active.step, seen.active.role, seen.active.program, seen.active.task],
      ['check', 'tester', 'astra', 1],
    )
    assert.equal(seen.tasks[0].title, 'Task 1')
  }

  // The scheme and the runs are the same in both too. Other pages do not load them.
  await work.call('report', { intent: 'scheme', report: scheme() })
  const { shown } = await f.get(f.on + 'development?shown=')
  assert.deepEqual((await reader.call('development', { show: 'scheme' })).scheme, shown.scheme)
  const goes = { op: 'runs', release: 1, edition: 1, runs: [{ run: 'x', state: 'open', node: 'write' }] }
  await work.call('report', { intent: 'run', report: goes })
  const later = await f.get(f.on + 'development?shown=' + shown.scheme.time)
  assert.equal(later.shown.scheme, undefined)
  assert.deepEqual((await reader.call('development', { show: 'runs' })).runs, later.shown.runs)
  assert.equal((await reader.call('development')).open[0].run, 'x')
  // Runs that are too large for one answer lose the earliest ones, and those are counted.
  const kept = f.store.read(f.id)
  const filled = f.store.read(f.id)
  const went = Array.from({ length: 100 }, () => 'l'.repeat(80))
  const [one] = filled.development![1].runs!
  filled.development![1].runs = Array.from({ length: 1000 }, (_, i) => ({
    ...{ ...one, run: 'r' + i, state: 'done' as const, went },
  }))
  f.store.save(filled)
  const cut = await reader.call('development', { show: 'runs' })
  assert.ok(cut.runs.length > 900 && cut.runs.length < 1000, String(cut.runs.length))
  assert.equal(cut.runs.length + cut.olderRuns, 1000)
  assert.equal(cut.runs.at(-1).run, 'r999')
  // The studio does not need these links.
  assert.equal((await f.get(f.on + 'development?shown=')).shown.runs[0].went, undefined)
  f.store.save(kept)
  const none = { op: 'runs', release: 1, edition: 1, runs: [{ run: 'y', state: 'open', node: 'none' }] }
  assert.match((await work.raw('report', { intent: 'none', report: none })).text, /no node none/)
  assert.equal((await f.status()).shown, undefined)
  assert.equal((await f.get('projects/' + f.id)).p.development[1].scheme, undefined)

  await f.draft()
  const second = await f.build()
  const { error } = await f.web(f.on + 'confirm', second, 409)
  assert.match(error, /R1 is in development/)
  assert.equal((await author.call('versions')).work.next.wait.release, 'R1')
  await f.reports({ release: 1, version: '1.0' })
  assert.equal((await f.status()).latest.state, 'implemented')
  assert.equal((await f.status()).running.current, true)
  assert.equal((await f.approve(second)).target, 'R2')

  await work.call('report', { intent: 'three', report: block(2, 1, { items: ['refund'] }) })
  const blocked = (await f.status()).latest
  assert.deepEqual([blocked.state, blocked.blocked.items], ['blocked', ['refund']])
  // The product runs it anyway. That does not take the block back.
  await f.reports({ release: 2 })
  assert.equal((await f.status()).latest.state, 'blocked')
  await f.reports({ release: 1 })
  await f.resend({ release: 2, note: 'Try again' })
  assert.equal((await work.call('development')).sent.note, 'Try again')
  await f.resend({ release: 2 }, 409)
  await work.call('report', { intent: 'four', report: block(2) })
  await f.draft()
  const third = await f.build()
  const review = await author.call('review', { candidate: third.candidate })
  assert.equal(review.targetRelease, 'R2.2')
  assert.equal((await f.approve(third)).target, 'R2.2')

  // Everybody outside speaks of the release and its edition.
  const read = async (args: object) => (await work.call('read_spec', { item: 'refund', ...args })) as any
  const [now, before] = [await read({}), await read({ release: 2, edition: 1 })]
  assert.deepEqual([now.release, now.edition, before.edition], [2, 2, 1])
  assert.notEqual(now.item.text, before.item.text)
  assert.deepEqual((await read({ release: 2 })).item, now.item)
  const file = async (query: string) => {
    const headers = { Authorization: 'Bearer ' + work.token }
    const r = await fetch(f.origin + '/mcp?' + query, { headers })
    return { status: r.status, body: (await r.json()) as any }
  }
  const { body } = await file('release=2')
  assert.deepEqual([body.release, body.edition, body.graph.length], [2, 2, studio().length])
  assert.equal((await file('release=2&edition=1')).body.edition, undefined)
  assert.equal((await file('release=3')).status, 404)
  const draft = f.project().branches.at(-1)!.id
  assert.equal((await file('branch=' + draft + '&revision=1')).status, 403)
  assert.match((await work.raw('read_spec', { branch: draft })).text, /releases only/)
  assert.match((await work.raw('prepare', { intent: 'x' })).text, /not found/)
  // Late reports about the first edition reach nothing.
  assert.match((await work.raw('report', { intent: 'five', report: block(2) })).text, /R2\.2 is in dev/)
  await f.reports({ release: 2, edition: 2, version: '2.0' })
  assert.equal((await f.status()).latest.state, 'implemented')
  const log = f.project().events.map((e) => e.what)
  for (const what of ['Implemented · R2.2', 'Released R2.2 · RC-3', 'Blocked · R2'])
    assert.ok(log.includes(what), what)
})

// The third step of the acceptance run L3.
for (const shows of [true, false])
  test(`L3 a release is stopped and reworked with an executor that sends ${shows ? 'all' : 'only tasks'}`, async (t) => {
    const f = await team(t)
    const work = await f.connect('work', 'Roam')
    const say = (x: object, edition = 1) =>
      work.call('report', { intent: uid(), report: { release: 2, edition, ...x } })
    const refused = async (x: object, why: RegExp) => {
      const before = f.project()
      const answer = await work.raw('report', { intent: uid(), report: { release: 2, edition: 1, ...x } })
      assert.ok(answer.failed && answer.text.includes(readAgain), answer.text)
      assert.match(answer.text, why)
      assert.deepEqual(f.project(), before)
    }
    const stands = async () => {
      const { latest, running } = await f.status()
      return [latest.name, latest.state, running.name, running.current]
    }
    await f.approve(await f.build())
    await f.reports({ release: 1 })
    await f.draft()
    const edit = { op: 'patch', item: 'step', fields: { text: 'Cancel ' + uid() }, note: 'E' }
    await f.change({ ...edit, branch: ref(f.project().branches.at(-1)!) })
    assert.equal((await f.approve(await f.build())).target, 'R2')

    // The tasks leave the rule out, and BAAG names it.
    const tasks = (more: object) => ({ op: 'tasks', tasks: [task(1, { items: ['step'], ...more })] })
    assert.deepEqual((await say(tasks({}))).uncovered, ['refund'])
    const run = (name: string) => ({
      op: 'runs',
      runs: [{ run: name, state: 'open', node: 'write', task: 1 }],
    })
    if (shows) {
      await say(scheme({ release: 2 }))
      await say(run('a'))
      await say({ op: 'finding', task: 1, text: 'It fails.' })
    }
    await say(block(2, 1, { items: ['refund'] }))
    const first = (await f.status()).latest
    assert.deepEqual([first.state, first.blocked.stopped], ['blocked', undefined])
    assert.equal(first.findings.length, shows ? 1 : 0)

    // Sent again, the owner stops it while the executor works.
    await f.reports({ release: 1 })
    await f.resend({ release: 2 })
    await say(shows ? run('b') : tasks({ state: 'working' }))
    const { mark, open } = (await f.status()).latest
    assert.equal(open.length, shows ? 1 : 0)
    await f.web(f.on + 'development/stop', { intent: uid(), release: 2, edition: 1, mark })
    const { latest } = await f.status()
    assert.deepEqual([latest.state, latest.blocked.stopped, latest.open], ['blocked', true, []])
    assert.equal(latest.blocked.said?.[0].title, shows ? 'writes' : undefined)
    const late = { mark, ...tasks({ state: 'done', version: '3f9c2ab' }) }
    await refused(late, /R2 is blocked until the owner decides/)

    // The second edition, and the next release too early.
    await f.draft()
    assert.equal((await f.approve(await f.build())).target, 'R2.2')
    await refused(late, /R2\.2 is in development now/)
    const second = await say(tasks({ items: ['step', 'refund'], state: 'done', version: 'c4d' }), 2)
    assert.deepEqual(second.uncovered, [])
    await f.draft()
    const third = await f.build()
    assert.match((await f.web(f.on + 'confirm', third, 409)).error, /R2\.2 is in development/)

    await f.reports({ release: 1 })
    assert.deepEqual(await stands(), ['R2.2', 'development', 'R1', false])
    await f.reports({ release: 2, mark })
    assert.deepEqual(await stands(), ['R2.2', 'development', 'R2', false])
    await f.reports({ release: 2, edition: 2 })
    assert.deepEqual(await stands(), ['R2.2', 'implemented', 'R2.2', true])
    await f.reports({ version: '3' })
    assert.deepEqual(await stands(), ['R2.2', 'implemented', undefined, undefined])
    assert.equal((await f.approve(third)).target, 'R3')
  })

test('an approval is bound to the number that the owner confirmed', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const block = (await f.connect('work', 'Roam')).call
  await block('report', { intent: 'b', report: { op: 'block', release: 1, edition: 1, reason: 'No' } })
  await f.draft()
  const asked = await f.build()
  const { code, target } = await f.web(f.on + 'confirm', asked)
  assert.equal(target, 'R1.2')
  // Another owner sends the release again, and the product reports it at once.
  await f.resend()
  await f.reports({ release: 1 })
  const { error } = await f.web(f.on + 'publish', { ...asked, code, password: 'x'.repeat(12) }, 403)
  assert.ok(error)
  assert.equal(f.project().releases.length, 1)
})

const releaseChanged = /^The latest release has changed since you requested the confirmation/

test('DV1-6 the first report during the confirmation refuses the approval', async (t) => {
  const f = await team(t)
  const work = await f.connect('work', 'Roam')
  const password = 'x'.repeat(12)
  f.store.run('UPDATE users SET password=?', await passwordHash(password))
  const first = await f.build()
  const asks = (asked: object) => f.web(f.on + 'confirm', asked)
  const publishes = (asked: object, code: string, status?: number) =>
    f.web(f.on + 'publish', { ...asked, code, password }, status)
  const { code: one, replaces: none } = await asks(first)
  assert.equal(none, undefined)
  await publishes(first, one)
  await f.draft()
  const asked = await f.build()
  // Whoever only reads begins nothing.
  assert.ok(!('reported' in (await work.call('development')).sent))
  const { code, target, replaces } = await asks(asked)
  assert.deepEqual([target, replaces], ['R1.2', 'R1'])
  const step = { op: 'step', release: 1, edition: 1, step: 'plan' }
  await work.call('report', { intent: 'a', report: step })
  const before = f.project()
  assert.match((await publishes(asked, code, 409)).error, /R1 is in development/)
  assert.deepEqual(f.project(), before)
  assert.equal(before.branches.at(-1)!.state, 'open')
  assert.match((await f.web(f.on + 'confirm', asked, 409)).error, /R1 is in development/)

  // The old confirmation does not count after a block either, although R1.2 would be allowed now.
  await work.call('report', { intent: 'b', report: block(1) })
  const stopped = f.project()
  assert.match((await publishes(asked, code, 409)).error, releaseChanged)
  assert.deepEqual(f.project(), stopped)
  assert.deepEqual([stopped.releases.length, stopped.branches.at(-1)!.state], [1, 'open'])
  // The owner confirms again, and nobody has to be told that an edition is replaced.
  const again = await asks(asked)
  assert.deepEqual([again.target, again.replaces], ['R1.2', undefined])
  const approved = await publishes(asked, again.code)
  assert.equal((await f.status()).latest.name, 'R1.2')
  // A repeated request returns its receipt, whatever has happened since.
  await work.call('report', { intent: 'c', report: block(1, 2) })
  assert.deepEqual(await publishes(asked, again.code), approved)
  assert.equal(f.project().releases.length, 2)
})

test('an approval counts only for the state of the release that the owner confirmed', async (t) => {
  const password = 'x'.repeat(12)
  // R1 is in development with nothing reported, and a next edition waits for its approval.
  const opened = async () => {
    const f = await team(t)
    const work = await f.connect('work', 'Roam')
    f.store.run('UPDATE users SET password=?', await passwordHash(password))
    const asks = (asked: object) => f.web(f.on + 'confirm', asked)
    const publishes = (asked: object, code: string, status?: number) =>
      f.web(f.on + 'publish', { ...asked, code, password }, status)
    const first = await f.build()
    await publishes(first, (await asks(first)).code)
    await f.reports({ version: '1' })
    await f.draft()
    const asked = await f.build()
    const blocks = (release = 1) => work.call('report', { intent: uid(), report: block(release) })
    const stops = async () => {
      const { mark } = (await f.status()).latest
      await f.web(f.on + 'development/stop', { intent: uid(), release: 1, edition: 1, mark })
    }
    // The old confirmation changes nothing, and a new one works.
    const refused = async (code: string) => {
      const before = f.project()
      assert.match((await publishes(asked, code, 409)).error, releaseChanged)
      assert.deepEqual(f.project(), before)
      assert.deepEqual([before.releases.length, before.branches.at(-1)!.state], [1, 'open'])
      const { code: fresh, target } = await asks(asked)
      assert.equal(target, 'R1.2')
      await publishes(asked, fresh)
      assert.equal((await f.status()).latest.name, 'R1.2')
    }
    return { f, asked, asks, publishes, blocks, stops, refused }
  }
  await t.test('the first report is itself the block', async () => {
    const { asked, asks, blocks, refused } = await opened()
    const { code } = await asks(asked)
    await blocks()
    await refused(code)
  })
  await t.test('a blocked release was sent again', async () => {
    const { f, asked, asks, blocks, refused } = await opened()
    await blocks()
    const { code } = await asks(asked)
    await f.resend()
    await refused(code)
  })
  await t.test('a blocked release was sent again and blocked once more', async () => {
    const { f, asked, asks, blocks, refused } = await opened()
    await blocks()
    const { code } = await asks(asked)
    await f.resend()
    await blocks()
    await refused(code)
  })
  await t.test('the owner stopped it in another window', async () => {
    const { asked, asks, stops, refused } = await opened()
    const { code } = await asks(asked)
    await stops()
    await refused(code)
  })
  await t.test('the confirmation was opened before the update of the studio', async () => {
    const { f, asked, asks, refused } = await opened()
    const { code } = await asks(asked)
    f.store.run("UPDATE challenges SET data=json_set(json_remove(data,'$.latest'),'$.replaces','R1')")
    await refused(code)
  })
  await t.test('a release from before marks existed is known by its attempt', async () => {
    const { f, asked, asks, blocks, publishes } = await opened()
    await blocks()
    const p = f.project()
    delete p.development![1].sent!.mark
    delete p.development![1].sent!.reported
    f.store.save(p)
    const { code } = await asks(asked)
    const later = f.project()
    later.development![1].sent!.time++
    f.store.save(later)
    assert.match((await publishes(asked, code, 409)).error, releaseChanged)
    f.store.save(p)
    const same = await asks(asked)
    await publishes(asked, same.code)
    assert.equal((await f.status()).latest.name, 'R1.2')
  })
  await t.test('nothing has changed', async () => {
    // Opened is the approval of a first release, and this one replaces what nobody has reported about.
    const { f, asked, asks, blocks, publishes } = await opened()
    const goes = async (asked: object, name: string) => {
      const { code, target } = await asks(asked)
      assert.equal(target, name)
      await publishes(asked, code)
      assert.equal((await f.status()).latest.name, name)
    }
    await goes(asked, 'R1.2')
    await f.reports({ release: 1, edition: 2, version: '1' })
    await f.draft()
    await goes(await f.build(), 'R2')
    await blocks(2)
    await f.draft()
    await goes(await f.build(), 'R2.2')
  })
})

test('an approval is bound to the connections that the owner saw', async (t) => {
  const f = await team(t)
  const asked = await f.build()
  const password = 'x'.repeat(12)
  const seen = async () => {
    const { code, connections } = await f.web(f.on + 'confirm', asked)
    return { code, labels: connections.map((c: { label: string }) => c.label) }
  }
  const first = await seen()
  assert.deepEqual(first.labels, [])
  f.store.run('UPDATE users SET password=?', await passwordHash(password))
  await f.connect('work', 'Blue')
  const send = (code: string, status?: number) =>
    f.web(f.on + 'publish', { ...asked, code, password }, status)
  assert.match((await send(first.code, 409)).error, /connections that take the release have changed/)
  const second = await seen()
  assert.deepEqual(second.labels, ['Blue'])
  // One that ends in the meantime counts too. A connection that only reads does not.
  f.store.run('DELETE FROM keys')
  assert.match((await send(second.code, 409)).error, /have changed/)
  const third = await seen()
  await f.connect('read', 'Reader')
  await send(third.code)
  assert.equal(f.project().releases.length, 1)
})

test('pages of changes stay with one approval and fit into an answer', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const work = await f.connect('work', 'Roam')
  const first = await work.call('changes', { limit: 1 })
  assert.equal(first.edition, 1)
  await work.call('report', { intent: 'b', report: block(1) })
  const p = f.store.read(f.id)
  apply(p, { op: 'branch', name: 'Next', base: 1 }, owner)
  const notes = Array.from({ length: 30 }, (_, i) => ({
    title: 'N' + i,
    source: '',
    text: '"'.repeat(39000),
  }))
  const items = releaseGraph(p)
    .slice(0, 10)
    .map((n) => ({ ...n, notes }))
  const save = (list: Item[], b = ref(p.branches.at(-1)!)) =>
    apply(p, { op: 'save', branch: b, note: 'Large', items: list, remove: [] }, owner)
  save(items)
  const approve = () => {
    apply(
      p,
      { op: 'build', name: 'V', base: p.releases.length, branches: [ref(p.branches.at(-1)!)] },
      owner,
    )
    publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
    f.store.save(p)
  }
  approve()
  const all = async (next: Record<string, unknown> | undefined) => {
    const found: { item: Item; before?: Item }[] = []
    const editions = new Set<number>()
    for (; next;) {
      const page: any = await work.call('changes', next)
      found.push(...page.changes)
      editions.add(page.edition)
      next = page.next
    }
    return { found, editions: [...editions] }
  }
  // The first page was read before the correction, and so are the others.
  const old = await all(first.next)
  assert.deepEqual(old.editions, [1])
  assert.equal(old.found.length + 1, first.total)
  assert.ok(old.found.every((c) => !c.item.notes))
  // The whole release is larger than an answer.
  const now = await all({ limit: 50 })
  assert.deepEqual(now.editions, [2])
  assert.equal(new Set(now.found.map((c) => c.item.id)).size, first.total)
  assert.equal(now.found.filter((c) => c.item.notes?.length === 30).length, 10)
  // One change alone can be too large with the text before it.
  implement(p, withMark(p, { release: 1, edition: 2 }), Date.now())
  apply(p, { op: 'branch', name: 'More', base: 2 }, owner)
  save([{ ...items[0], text: 'Other', notes: notes.map((x) => ({ ...x, text: '"'.repeat(38000) })) }])
  approve()
  const { found } = await all({})
  assert.equal(found.length, 1)
  assert.equal(found[0].before, undefined)
})

const lists = ['uncovered', 'tasks', 'earlier', 'blocks', 'findings'] as const
// Asks as a program without the SDK does, to see how large the answer is on its way.
const asking =
  (f: { origin: string }, token: string) =>
  async (args: object = {}, id: number | string = 1) => {
    const r = await fetch(f.origin + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name: 'development', arguments: args },
      }),
    })
    const whole = await r.text()
    const bytes = Buffer.byteLength(whole)
    assert.ok(bytes <= maxAnswerBytes, `${bytes} bytes`)
    const { result } = JSON.parse(whole)
    const { text } = result.content[0]
    const page = result.isError ? undefined : JSON.parse(text)
    return { failed: !!result.isError, text, page, bytes }
  }
// How large the whole answer to the request 1 would be with this page.
const bytesOf = (page: object) => {
  const result = { content: [{ type: 'text', text: JSON.stringify(page) }] }
  return Buffer.byteLength(JSON.stringify({ result, jsonrpc: '2.0', id: 1 }))
}
// Follows `next` to the end. Every entry has to be there once, as the studio has it.
async function wholly(ask: ReturnType<typeof asking>, p: Project, args: object = {}) {
  const pages: any[] = []
  for (let next: object | undefined = args; next; next = pages.at(-1).next) {
    const { page, text, bytes } = await ask(next)
    assert.ok(page, text)
    assert.equal(bytes, bytesOf(page))
    pages.push(page)
  }
  // The first entry of the next page would not have fitted any more.
  for (const [i, after] of pages.slice(1).entries()) {
    const { next, ...page } = pages[i]
    const name = lists.find((name) => after[name].length)!
    const offset = next.offset + 1
    const count = Object.values<number>(page.total).reduce((a, b) => a + b)
    const more = {
      ...page,
      [name]: [...page[name], after[name][0]],
      ...(offset < count && { next: { ...next, offset } }),
    }
    assert.ok(bytesOf(more) > maxAnswerBytes, `${bytesOf(more)} bytes with one entry more`)
  }
  const there = JSON.parse(JSON.stringify(developmentOf(p, pages[0].now)))
  const ended = (x: { state: string }) => ['done', 'dropped'].includes(x.state)
  const { uncovered, tasks, earlier, blocks, findings, ...head } = there
  const order = [...tasks.filter((x: any) => !ended(x)), ...tasks.filter(ended)]
  const wanted: Record<string, unknown[]> = { uncovered, tasks: order, earlier, blocks, findings }
  for (const name of lists)
    assert.deepEqual(
      pages.flatMap((x) => x[name]),
      wanted[name],
      name,
    )
  // They are one sequence, so a list begins only after the one before it has ended.
  const sequence = pages.flatMap((x) => lists.flatMap((name) => x[name].map(() => name)))
  assert.deepEqual(
    sequence,
    lists.flatMap((name) => wanted[name].map(() => name)),
  )
  for (const page of pages) {
    const { active: _, ...lasting } = head
    for (const [name, value] of Object.entries(lasting)) assert.deepEqual(page[name], value, name)
    assert.deepEqual(page.total, Object.fromEntries(lists.map((name) => [name, wanted[name].length])))
    assert.match(page.guidance, /Pass next/)
  }
  return pages
}

test('a state that is too long for one answer is read in pages', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const work = await f.connect('work', 'Roam')
  const about = { release: 1, edition: 1 }
  const quotes = '"'.repeat(20000)
  const say = (intent: string, report: object) =>
    work.call('report', { intent, report: { ...about, ...report } })
  for (const from of [0, 52]) {
    const tasks = Array.from({ length: 52 }, (_, i) => task(from + i + 1, { text: quotes }))
    await say('tasks' + from, { op: 'tasks', tasks })
  }
  for (let i = 0; i < 4; i++) await say('f' + i, { op: 'finding', text: '错'.repeat(4000) })
  await say('b', { op: 'block', reason: 'No' })
  const note = '再'.repeat(4000)
  await f.resend({ ...about, note })
  const ask = asking(f, work.token)
  const before = f.project().development![1].earlier![0].mark
  let mark: string | undefined
  for (const args of [{}, { release: 1 }]) {
    const pages = await wholly(ask, f.project(), args)
    assert.ok(pages.length > 1)
    const [first] = pages
    assert.deepEqual([first.state, first.sent.note], ['development', note])
    // The mark is new, and every page names it.
    assert.ok(first.mark && first.mark !== before)
    assert.ok(pages.every((x) => x.mark === first.mark && x.sent.mark === first.mark))
    assert.ok(!('attempt' in first))
    assert.deepEqual(Object.keys(first.next).sort(), ['digest', 'offset', 'release'])
    mark = first.mark
  }
  // The studio itself is not cut.
  assert.equal((await f.status()).latest.tasks.length, 104)
  const step = { op: 'step', step: 'build', task: 1 }
  const late = await work.raw('report', { intent: 'late', report: { ...about, ...step, mark: before } })
  assert.ok(late.failed)
  assert.match(late.text, /names another mark than R1\. Read the release again with development\.$/)
  await say('step', { ...step, mark })
  assert.equal(f.project().development![1].active!.step, 'build')
})

test('pages of a release never mix two states, and a step does not disturb them', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const work = await f.connect('work', 'Roam')
  const p = f.store.read(f.id)
  const say = (x: object) => {
    const { mark } = p.development![1].sent!
    accept(p, executor, report.parse({ release: 1, edition: 1, mark, ...x }))
    f.store.save(p)
  }
  const text = '"'.repeat(20000)
  const done = { text, state: 'done', version: 'abc' }
  say({
    op: 'tasks',
    tasks: Array.from({ length: 104 }, (_, i) => task(i + 1, i < 100 ? done : { text })),
  })
  for (let i = 0; i < 20; i++) say({ op: 'finding', text: '错'.repeat(4000) })
  const ask = asking(f, work.token)
  const { page: first } = await ask()
  // Whoever overlooks next sees what is open and not only what is done.
  assert.deepEqual(
    first.tasks.slice(0, 5).map((x: any) => x.number),
    [101, 102, 103, 104, 1],
  )
  assert.ok(first.uncovered.includes('step'))
  say({ op: 'step', step: 'check', task: 101 })
  const second = await ask(first.next)
  assert.ok(!second.failed, second.text)
  assert.equal(second.page.active.step, 'check')
  // Neither do runs, also when the earliest ones are not kept any more.
  const ran = (n: number, from: number) =>
    say({
      op: 'runs',
      runs: Array.from({ length: n }, (_, i) => ({ run: `r${from + i}`, state: 'done' })),
    })
  for (let i = 0; i < 20; i++) ran(50, i * 50)
  for (const more of [1000, 1001]) {
    ran(1, more)
    const page = await ask(first.next)
    assert.ok(!page.failed, page.text)
  }
  assert.equal((await ask()).page.older.runs, 2)
  say({ op: 'tasks', tasks: [{ number: 101, state: 'working' }] })
  const refused = await ask(first.next)
  assert.ok(refused.failed)
  assert.match(refused.text, /^409: .*has changed.*Read development again from the beginning/)
  const { page: again } = await ask()
  assert.ok(!(await ask(again.next)).failed)
  assert.ok((await ask({ ...again.next, offset: 100000 })).failed)
  const { digest, offset } = again.next
  for (const part of [{ digest }, { offset }])
    assert.match((await ask(part)).text, /offset and digest together/)
  // The owner decided meanwhile.
  say({ op: 'block', reason: 'No' })
  assert.ok((await ask(again.next)).failed)
})

test('a state is given whole up to the last byte of an answer, and in pages after it', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const work = await f.connect('work', 'Roam')
  const p = f.store.read(f.id)
  const say = (x: object) => {
    const { mark } = p.development![1].sent!
    accept(p, executor, report.parse({ release: 1, edition: 1, mark, ...x }))
    f.store.save(p)
  }
  const tasks = Array.from({ length: 103 }, (_, i) => task(i + 1, { text: '"'.repeat(20000) }))
  say({ op: 'tasks', tasks })
  const ask = asking(f, work.token)
  const left = async () => {
    const { bytes, page } = await ask()
    assert.ok(!page.next)
    return maxAnswerBytes - bytes
  }
  // A quote takes four bytes of an answer, and an x takes one.
  while ((await left()) > 15000) say({ op: 'finding', text: '"'.repeat(3000) })
  say({ op: 'finding', text: 'x' })
  const room = await left()
  const last = p.development![1].findings!.at(-1)!
  last.text = 'x' + '"'.repeat(room / 4) + 'x'.repeat(room % 4)
  f.store.save(p)
  const full = await ask()
  assert.equal(full.bytes, maxAnswerBytes)
  assert.ok(!('next' in full.page) && !('total' in full.page))
  // A longer id leaves less for the state.
  const { page: cut } = await ask({}, 'long'.repeat(1000))
  assert.ok(cut.next && cut.total)
  last.text += 'x'
  f.store.save(p)
  assert.equal((await wholly(ask, p)).length, 2)
})

test('the largest tasks, findings, blocks and notes together can be read', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const work = await f.connect('work', 'Roam')
  const p = f.store.read(f.id)
  const say = (x: object) => {
    const { mark } = p.development![1].sent!
    accept(p, executor, report.parse({ release: 1, edition: 1, mark, ...x }))
  }
  const tasks = Array.from({ length: 104 }, (_, i) => task(i + 1, { text: '"'.repeat(20000) }))
  say({ op: 'tasks', tasks })
  // One byte of these takes seven in an answer.
  const long = '\u0001'.repeat(4000)
  const items = releaseGraph(p).map((n) => n.id)
  for (let i = 0; i < 102; i++) {
    say({ op: 'finding', text: long, task: 1 })
    say({ op: 'block', reason: long, items })
    sendRelease(p, owner, { release: 1, edition: 1, note: long })
  }
  f.store.save(p)
  await f.reports({ release: 1, mark: uid() })
  const pages = await wholly(asking(f, work.token), p)
  assert.deepEqual([pages[0].total.findings, pages[0].total.blocks], [100, 100])
  // Each page says what runs, and that this is not proven to be the release.
  for (const { running } of pages)
    assert.deepEqual([running.name, running.current, running.unproven], ['R1', false, 'unknown'])
  // All sendings stay, with the note and the mark of each.
  assert.deepEqual([pages[0].total.earlier, pages[0].older.earlier], [102, undefined])
  const sent = pages.flatMap((x) => x.earlier)
  assert.equal(new Set(sent.map((x) => x.mark)).size, 102)
  assert.ok(sent.slice(1).every((x) => x.note === long))
  assert.ok(pages.length > 2)
})

test('a state that fits is answered whole, as ever', async (t) => {
  const f = await team(t)
  const work = await f.connect('work', 'Roam')
  const reader = await f.connect('read', 'Reader')
  const project = { id: f.id, name: f.project().name, language: f.project().language }
  const same = (text: string, guidance?: string) => {
    const { now } = JSON.parse(text)
    const { state, seen, name, current, unproven } = runningVersion(f.store, f.project(), false, now)
    const found = developmentOf(f.project(), now) ?? { release: null, message: 'No releases yet' }
    const running = { state, name, current, unproven, ...seen }
    const rest = { running, ...(guidance && { guidance }) }
    assert.equal(text, JSON.stringify({ project, now, ...found, ...rest }))
  }
  const nothing =
    'Nothing is in development. There is nothing to do until the owner approves or sends a release.'
  same((await work.raw('development')).text, nothing)
  await f.approve(await f.build())
  const tasks = [task(1, { state: 'done', version: 'a' }), task(2)]
  const told = { op: 'tasks', release: 1, edition: 1, tasks }
  await work.call('report', { intent: 'a', report: told })
  same((await reader.raw('development')).text)
  same(
    (await work.raw('development')).text,
    'Read what to build with changes and items with read_spec. Name the mark that you begin with in every report, or none if there is no mark here. If a report is refused with 409, read the release again with development. If uncovered is empty before there is any task, nothing has to be built: write no tasks, check the release and publish the product with its number and mark. Otherwise write the tasks with report before you begin. The items of a task that was opened again stay in uncovered until it is done with a version. Say or show who works on what, and block the release with a reason if it cannot be built as described. Never change or skip a requirement in silence. It is implemented only when the product names this release, its edition and its mark, or no mark if there is none here, in its version manifest.',
  )
})

test('DV3-5 the page and both MCP tools say that another release has the same number', async (t) => {
  const f = await team(t)
  const work = await f.connect('work', 'Roam')
  const author = await f.connect('write', 'Author')
  await f.approve(await f.build())
  await f.reports({ release: 1 })
  // The copy of that day. Then the owner approves release 2, and the product runs it.
  const copy = f.project()
  await f.draft()
  await f.approve(await f.build())
  const [lost] = marksOf(f.project(), 2)
  await f.reports({ release: 2, mark: lost })
  assert.equal((await f.status()).latest.state, 'implemented')
  // After the restore another text gets the same number, while the product still runs R1.
  f.store.save(copy)
  await f.reports({ release: 1 })
  await f.draft()
  await f.approve(await f.build())
  const [mark] = marksOf(f.project(), 2)
  assert.notEqual(mark, lost)
  const said = async () => {
    const { latest, running } = await f.status()
    const all = [
      running,
      (await work.call('development')).running,
      (await author.call('development')).running,
      (await author.call('versions')).work.running,
    ]
    for (const x of all) assert.equal(x.name, running.name)
    return [latest.state, ...all.map((x) => [x.current, x.unproven])]
  }
  const same = (state: string, ...x: unknown[]) => [state, x, x, x, x]
  assert.deepEqual(await said(), same('development', false, undefined))
  await f.reports({ release: 2, mark: lost })
  assert.deepEqual(await said(), same('development', false, 'unknown'))
  await f.reports({ release: 2, mark: undefined })
  assert.deepEqual(await said(), same('development', false, 'missing'))
  await f.reports({ release: 2, mark })
  assert.deepEqual(await said(), same('implemented', true, undefined))
})

test('a file of a release and the history do not change with the settings', () => {
  const { p, approve, draft, say, send } = start()
  approve()
  say(block(1))
  draft()
  approve()
  const before = JSON.stringify([released(p, 1), released(p, 2)])
  send({ op: 'language', language: 'ru' })
  assert.equal(JSON.stringify([released(p, 1), released(p, 2)]), before)
  const { contents } = historyBundle(p)
  assert.deepEqual([contents.language, contents.releases.map((r) => r.language)], ['ru', ['en', 'en']])
  draft()
  assert.match(p.branches.at(-1)!.versions[0].note, /^Основа R1\.2$/)
})

test('a connection for work gets no transferred text before the owner approves here', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const { id } = importHistory(f.store, f.store.get<{ id: string }>('SELECT id FROM users')!.id, {
    name: 'Copy',
    history: historyBundle(f.project()),
  })
  f.store.run('DELETE FROM keys')
  const work = await f.connect('work', 'Roam')
  f.store.run('UPDATE keys SET project=?', id)
  const { state, release } = await work.call('development')
  assert.deepEqual([state, release], ['idle', 1])
  const headers = { authorization: 'Bearer ' + work.token }
  const file = () => fetch(f.origin + '/mcp?release=1', { headers })
  assert.equal((await file()).status, 409)
  for (const name of ['changes', 'read_spec'])
    assert.match((await work.raw(name)).text, /has not approved a release here yet/)
  f.store.run("UPDATE keys SET scope='read'")
  assert.equal((await file()).status, 200)
  f.store.run("UPDATE keys SET scope='work'")
  const p = f.store.read(id)
  apply(p, { op: 'branch', name: 'Here', base: 1 }, owner)
  apply(p, { op: 'build', name: 'V', base: 1, branches: [ref(p.branches.at(-1)!)] }, owner)
  publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
  f.store.save(p)
  assert.equal((await file()).status, 200)
  assert.equal((await work.call('changes')).release, 2)
})

const readAgain = 'Read the release again with development.'
// A refusal says what is the case now, and always to read the release again.
const refusal = (first: string) => ({ status: 409, message: first + '. ' + readAgain })

test('a report from before the release was sent again changes nothing', () => {
  const { p, approve, say, again } = start()
  approve()
  const first = developmentOf(p, 0)!
  say(block(1))
  again(1, 1)
  const now = developmentOf(p, 0)!
  // The same edition, and still another handover.
  assert.deepEqual([first.edition, now.edition], [1, 1])
  assert.ok(first.mark && now.mark && first.mark !== now.mark)
  assert.deepEqual([now.sent!.mark, now.earlier.map((s) => s.mark)], [now.mark, [first.mark]])
  // Whoever reads it sees exactly one of the two.
  assert.ok(!('attempt' in now))

  const saved = structuredClone(p)
  const attempt = now.sent!.time
  const at = { release: 1, edition: 1 }
  const reports = [
    block(1),
    { op: 'tasks', ...at, tasks: [task(1)] },
    { op: 'step', ...at, step: 'build' },
    { op: 'finding', ...at, text: 'No button' },
  ]
  const other = refusal('The report names another mark than R1')
  const none = refusal('The report does not name the mark of R1')
  for (const x of reports)
    for (const [wrong, why] of [
      [{ mark: first.mark }, other],
      [{ mark: first.mark, attempt }, other],
      [{ mark: undefined }, none],
      [{ mark: undefined, attempt }, none],
    ] as const)
      assert.throws(() => say({ ...x, ...wrong }), why)
  assert.deepEqual(p, saved)
  assert.equal(releaseState(p, 1), 'development')
  // With the right mark nobody looks at the attempt, and the mark is stored with nothing.
  for (const x of reports.slice(1)) say({ ...x, attempt: 1 })
  const { active, tasks, findings } = p.development![1]
  say(block(1))
  assert.equal(releaseState(p, 1), 'blocked')
  const kept = [active!, ...tasks, ...findings!, ...p.development![1].blocks]
  assert.equal(kept.length, 5)
  assert.ok(kept.every((x) => !('mark' in x) && !('attempt' in x)))
})

test('a release that was sent before marks existed goes on without one', () => {
  const { p, approve, say, again } = start()
  approve()
  say(block(1))
  again(1, 1)
  const d = p.development![1]
  delete d.sent!.mark
  delete d.earlier![0].mark
  const view = developmentOf(p, 0)!
  assert.equal(view.attempt, d.sent!.time)
  assert.ok(!('mark' in view))
  const step = { op: 'step', release: 1, edition: 1, step: 'build' }
  say(step)
  say({ ...step, attempt: view.attempt })
  const named = refusal('R1 has no mark, but the report names one')
  for (const mark of [uid(), '', 'x'.repeat(100000)]) {
    assert.throws(() => say({ ...step, mark }), named)
    assert.throws(() => say({ ...step, mark, attempt: view.attempt }), named)
  }
  const late = { ...block(1), attempt: d.earlier![0].time }
  assert.throws(() => say(late), refusal('R1 was sent again since'))
  // Nothing gets a mark afterwards. The next sending has one.
  say(block(1))
  again(1, 1)
  assert.deepEqual(
    d.earlier!.map((s) => s.mark),
    [undefined, undefined],
  )
  assert.ok(developmentOf(p, 0)!.mark)
  assert.throws(
    () => say({ ...step, mark: undefined }),
    refusal('The report does not name the mark of R1'),
  )
})

test('all sendings stay with their marks and notes', () => {
  const { p, approve, say, again } = start()
  approve()
  // An earlier version has left some out, and their number stays readable.
  p.development![1].older = { earlier: 2 }
  for (let i = 1; i <= 104; i++) {
    say(block(1))
    again(1, 1, 'Note ' + i)
  }
  const { earlier, sent, blocks, older } = developmentOf(p, 0)!
  assert.deepEqual([earlier.length, earlier[1].note, sent!.note], [104, 'Note 1', 'Note 104'])
  const all = [...earlier, sent!]
  assert.equal(new Set(all.map((s) => s.mark)).size, 105)
  assert.ok(
    all.every((s, i) => s.mark && s.author && s.edition === 1 && (!i || s.time > all[i - 1].time)),
  )
  assert.deepEqual([blocks.length, older], [100, { earlier: 2, blocks: 4 }])
})

test('every late report is told to read the release again', async (t) => {
  const f = await team(t)
  const work = await f.connect('work', 'Roam')
  let n = 0
  const says = async (x: object) => {
    const before = f.project().development
    const { failed, text } = await work.raw('report', { intent: 'late' + n++, report: x })
    assert.ok(failed, text)
    assert.deepEqual(f.project().development, before)
    return text
  }
  const told = async (x: object, first: string) => {
    // Neither the right words nor the length of the mark change the advice.
    for (const mark of [undefined, '', 'x'.repeat(100000), uid()])
      assert.equal(await says({ ...x, mark }), first + '. ' + readAgain)
    assert.equal(await says(x), first + '. ' + readAgain)
  }
  const report = async (x: object) => work.call('report', { intent: uid(), report: x })
  await f.approve(await f.build())
  await f.reports({ release: 1 })
  const one = { ...block(1), mark: f.project().development![1].sent!.mark }
  await told(one, 'R1 is implemented')

  await f.draft()
  await f.approve(await f.build())
  const first = { ...block(2), mark: (await work.call('development')).mark }
  await told(one, 'R2 is in development now')
  await report(first)
  await told(first, 'R2 is blocked until the owner decides')
  await f.resend({ release: 2 })
  assert.equal(await says(first), 'The report names another mark than R2. ' + readAgain)
  const none = { ...first, mark: undefined }
  assert.equal(await says(none), 'The report does not name the mark of R2. ' + readAgain)
  for (const mark of ['', ' ', 'x'.repeat(100000)])
    assert.equal(await says({ ...first, mark }), 'The report names another mark than R2. ' + readAgain)
  await report(block(2))
  await f.draft()
  await f.approve(await f.build())
  // The case that was found: the first block of R2 comes with a new intent.
  await told(first, 'R2.2 is in development now')
  assert.equal(releaseState(f.project(), 2), 'development')

  // After a recovery nobody builds it until the owner decides.
  const second = { ...block(2, 2), mark: (await work.call('development')).mark }
  const p = f.store.read(f.id)
  halt(p)
  f.store.save(p)
  await told(second, 'Nothing is in development')
  await told(first, 'Nothing is in development')
})

test('a repeated report with an earlier mark gets its earlier answer', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const work = await f.connect('work', 'Roam')
  const { mark } = await work.call('development')
  const late = { intent: 'late', report: { ...block(1), mark } }
  const first = await work.call('report', late)
  await f.resend()
  // The studio shows the marks too.
  const now = (await f.status()).latest
  assert.ok(now.mark && now.mark !== mark)
  assert.deepEqual([now.sent.mark, now.earlier[0].mark], [now.mark, mark])
  const again = await work.call('report', late)
  assert.deepEqual([again.repeated, again.state], [true, first.state])
  assert.equal(releaseState(f.project(), 1), 'development')
  // The same words in a new report are too late.
  assert.match((await work.raw('report', { ...late, intent: 'new' })).text, /names another mark/)
  assert.equal(releaseState(f.project(), 1), 'development')
})

test('a report that the version before has answered gets the same answer after the update', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const work = await f.connect('work', 'Roam')
  const { mark } = await work.call('development')
  const { user } = f.store.get<{ user: string }>("SELECT user FROM keys WHERE scope='work'")!
  // The version before cut off the blanks at the ends, wrote the fields in the order of their names and
  // kept the digest of this text.
  const head = `{"edition":1,"mark":"${mark}",`
  const step = (note: string) => `${head}"note":"${note}","op":"step","release":1,"step":"Checks"}`
  const run = (id: string, result: string) =>
    `${head}"op":"runs","release":1,"runs":[{"result":"${result}","run":"${id}","state":"done"}]}`
  const full = 'x'.repeat(600)
  const kept = [step('Testing'), run('a', 'Passed'), run('b', full)]
  // What the project has from these reports.
  for (const text of kept) await work.call('report', { intent: uid(), report: JSON.parse(text) })
  f.store.run("DELETE FROM receipts WHERE json_extract(request,'$.type')='report'")
  const by = connectionId(user, 'work', 'Roam')
  const receipt = f.store.db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?)')
  for (const [i, text] of kept.entries()) {
    const digest = createHash('sha256').update(text).digest('hex')
    const request = `{"type":"report","by":"${by}","digest":"${digest}"}`
    receipt.run(f.id, user, 'old-' + i, request, `{"at":${1000 + i},"state":"development"}`)
  }
  const stored = () => [
    f.store.get('SELECT body FROM projects WHERE id=?', f.id),
    f.store.all('SELECT * FROM receipts ORDER BY rowid'),
  ]
  const before = stored()
  const about = { release: 1, edition: 1, mark }
  const checks = (note: string) => ({ op: 'step', ...about, step: 'Checks', note })
  const ended = (id: string, result: string) => ({
    op: 'runs',
    ...about,
    runs: [{ run: id, state: 'done', result }],
  })
  const sent = [checks('Testing\n'), ended('a', 'Passed\n'), ended('b', full + '\n')]
  for (const [i, report] of sent.entries()) {
    const { guidance: _, ...answer } = await work.call('report', { intent: 'old-' + i, report })
    assert.deepEqual(answer, {
      saved: true,
      repeated: true,
      release: 1,
      edition: 1,
      at: 1000 + i,
      state: 'development',
    })
  }
  // Other words are another report.
  const other = await work.raw('report', { intent: 'old-0', report: checks('Building\n') })
  assert.ok(other.failed)
  assert.match(other.text, /already used for different content/)
  const key = f.store.agent(f.id, user, 'mcp')
  const agent = { ...key, works: true as const, connection: by, label: 'Roam' }
  assert.throws(() => f.store.report(f.id, agent, 'old-0', report.parse(checks('Building\n'))), {
    status: 409,
  })
  assert.deepEqual(stored(), before)
})

test('a finding with its level is stored with the present mark and refused with an earlier one', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const work = await f.connect('work', 'Roam')
  const { mark: earlier } = await work.call('development')
  await work.call('report', { intent: 'block', report: block(1) })
  await f.resend()
  const { mark } = await work.call('development')
  assert.notEqual(mark, earlier)
  const said = { level: 'Low risk', stops: false, text: 'The page fails with 130,000 classes.' }
  const finding = { op: 'finding', release: 1, edition: 1, ...said }
  const late = await work.raw('report', { intent: 'late', report: { ...finding, mark: earlier } })
  assert.ok(late.failed)
  assert.ok(late.text.endsWith('The report names another mark than R1. ' + readAgain), late.text)
  assert.deepEqual((await work.call('development')).findings, [])
  await work.call('report', { intent: 'present', report: { ...finding, mark } })
  const { findings } = await work.call('development')
  assert.equal(findings.length, 1)
  const { author: _, time: __, ...kept } = findings[0]
  // The mark is not stored with it.
  assert.deepEqual(kept, { edition: 1, ...said })
})

test('a finding keeps the items that its task had when it arrived', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const work = await f.connect('work', 'Roam')
  const { mark } = await work.call('development')
  const about = { release: 1, edition: 1, mark }
  const say = (x: object) => work.call('report', { intent: uid(), report: { ...about, ...x } })
  const finds = (text: string, more = {}) => say({ op: 'finding', text, ...more })
  const kept = async () =>
    (await work.call('development')).findings.map((x: any) => [x.text, 'items' in x ? x.items : 'none'])
  await say({ op: 'tasks', tasks: [task(1, { items: ['balance', 'refund'] }), task(2, { items: [] })] })
  await finds('Refund paid twice', { task: 1 })
  // As an earlier version has stored it.
  const p = f.project()
  delete p.development![1].findings![0].items
  f.store.save(p)
  assert.deepEqual(await kept(), [['Refund paid twice', 'none']])
  await finds('Both', { task: 1 })
  await finds('Nothing to build', { task: 2 })
  await finds('The whole release')
  await say({ op: 'tasks', tasks: [{ number: 1, items: ['balance'] }, task(3)] })
  await finds('Balance button missing', { task: 1, stops: false })
  assert.deepEqual(await kept(), [
    ['Refund paid twice', 'none'],
    ['Both', ['balance', 'refund']],
    ['Nothing to build', []],
    ['The whole release', 'none'],
    ['Balance button missing', ['balance']],
  ])
  // Only the studio says them.
  const report = { ...about, op: 'finding', text: 'No', task: 1, items: ['refund'] }
  assert.ok((await work.raw('report', { intent: uid(), report })).failed)
  assert.equal((await kept()).length, 5)
})

test('a task is done only with the version of its code, and an open one has none', () => {
  const { p, approve, say } = start()
  approve()
  const tasks = (...tasks: object[]) => say({ op: 'tasks', release: 1, edition: 1, tasks } as WorkReport)
  assert.throws(() => tasks(task(1, { state: 'done', version: undefined })), /needs the version/)
  assert.ok(developmentOf(p, 0)!.uncovered.length)
  tasks(task(1))
  assert.throws(() => tasks({ number: 1, state: 'done' }), /needs the version/)
  tasks({ number: 1, state: 'done', version: 'abc' })
  tasks({ number: 1, note: 'Fine' })
  assert.equal(developmentOf(p, 0)!.tasks[0].version, 'abc')
  tasks({ number: 1, state: 'working' })
  assert.equal(developmentOf(p, 0)!.tasks[0].version, undefined)
})

test('what is no longer kept is counted', () => {
  const { p, approve, say } = start()
  approve()
  for (let i = 1; i <= 103; i++) say({ op: 'finding', release: 1, edition: 1, text: 'No ' + i })
  const { findings, older } = developmentOf(p, 0)!
  assert.deepEqual([findings.length, findings[0].text, older], [100, 'No 4', { findings: 3 }])
})

test('I4 the last 100 blocks are kept with the number of earlier ones', () => {
  const { p, approve, say, again } = start()
  approve()
  for (let i = 1; i <= 103; i++) {
    say(block(1, 1, { reason: 'No ' + i }))
    again(1, 1)
  }
  const { blocks, older } = developmentOf(p, 0)!
  assert.deepEqual([blocks.length, blocks[0].reason, older], [100, 'No 4', { blocks: 3 }])
})

test('T28 a release with nothing to build needs no tasks and is implemented like any other', () => {
  const { p, approve, draft, say, reads } = start()
  approve()
  reads({ release: 1 })
  draft({ fields: { source: 'Talk with the bank' } })
  approve({ release: 1 })
  assert.deepEqual(difference(p, 2).changes, [])
  assert.deepEqual(developmentOf(p, 0)!.uncovered, [])
  for (const step of ['check', 'publish']) say({ op: 'step', release: 2, edition: 1, step })
  assert.equal(releaseState(p, 2), 'development')
  reads({ release: 2 })
  assert.equal(releaseState(p, 2), 'implemented')
  assert.deepEqual(developmentOf(p, 0)!.tasks, [])
})

test('T28 whoever follows the guidance of development builds a release with nothing to build', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  await f.reports({ release: 1 })
  await f.change({ op: 'branch', name: 'Source', base: 1 })
  const patch = { op: 'patch', item: 'refund', fields: { source: 'Talk with the bank' }, note: 'E' }
  await f.change({ ...patch, branch: ref(f.project().branches.at(-1)!) })
  await f.approve(await f.build())
  const work = await f.connect('work', 'Roam')
  const { state, tasks, uncovered, guidance } = await work.call('development')
  assert.deepEqual([state, tasks, uncovered], ['development', [], []])
  assert.deepEqual((await work.call('changes')).changes, [])
  assert.match(
    guidance,
    /If uncovered is empty before there is any task, nothing has to be built: write no tasks, check the release and publish the product with its number and mark\. Otherwise write the tasks/,
  )
  const about = { release: 2, edition: 1 }
  // That is why nobody may be told to write tasks here.
  assert.ok(
    (await work.raw('report', { intent: 'none', report: { op: 'tasks', ...about, tasks: [] } })).failed,
  )
  for (const step of ['check', 'publish', 'waiting'])
    await work.call('report', { intent: step, report: { op: 'step', ...about, step } })
  await f.reports({ release: 2 })
  assert.equal((await work.call('development')).state, 'implemented')
})

test('T28 a release that changes only an explanation lists the change and needs no tasks', () => {
  const { p, approve, draft, say, reads } = start()
  approve()
  reads({ release: 1 })
  draft({ item: 'client', fields: { text: 'Somebody who books a visit.' } })
  approve({ release: 1 })
  assert.deepEqual(
    difference(p, 2).changes.map(({ change, item }) => [change, item.id, item.kind]),
    [['changed', 'client', 'actor']],
  )
  assert.deepEqual(developmentOf(p, 0)!.uncovered, [])
  for (const step of ['check', 'publish']) say({ op: 'step', release: 2, edition: 1, step })
  reads({ release: 2 })
  assert.equal(releaseState(p, 2), 'implemented')
  assert.deepEqual(developmentOf(p, 0)!.tasks, [])
})

test('a repeated report gets the answer of its own time and is not applied again', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const work = await f.connect('work', 'Roam')
  const tasks = (...tasks: object[]) => ({ op: 'tasks', release: 1, edition: 1, tasks })
  const checking = { intent: 'i', report: tasks(task(1, { state: 'checking' })) }
  const first = await work.call('report', checking)
  assert.ok(!first.repeated)
  await work.call('report', { intent: 'j', report: tasks({ number: 1, state: 'planned' }) })
  const again = await work.call('report', checking)
  assert.deepEqual([again.repeated, again.tasks, again.uncovered], [true, first.tasks, first.uncovered])
  assert.equal(f.project().development![1].tasks[0].state, 'planned')

  // Many tasks are only counted, and what is still uncovered is always there.
  const many = Array.from({ length: 60 }, (_, i) =>
    task(i + 1, { title: 'A long title '.repeat(8), items: [], state: 'planned', version: undefined }),
  )
  const plan = { intent: 'k', report: tasks(...many) }
  const { uncovered } = await work.call('report', plan)
  assert.ok(uncovered.length)
  const repeated = await work.call('report', plan)
  assert.deepEqual([repeated.repeated, repeated.taskCount, repeated.uncovered], [true, 60, uncovered])
  // An earlier version kept no answer.
  f.store.run("UPDATE receipts SET result='{}'")
  const bare = await work.call('report', plan)
  assert.deepEqual([bare.repeated, bare.uncovered], [true, uncovered])
})

test('EX1 beyond the latest 2000 reports of a connection the answer only says that the report was there', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const work = await f.connect('work', 'Roam')
  const about = { release: 1, edition: 1 }
  const plan = { intent: 'plan', report: { op: 'tasks', ...about, tasks: [task(1)] } }
  const step = { intent: 'step', report: { op: 'step', ...about, step: 'plan' } }
  const old = { intent: 'old', report: { op: 'tasks', ...about, tasks: [task(2)] } }
  // Version 0.5.0 kept no answer.
  await work.call('report', old)
  f.store.run("UPDATE receipts SET result='{}' WHERE intent='old'")
  const first = await work.call('report', plan)
  const began = await work.call('report', step)
  assert.ok(first.uncovered.length)
  const { user } = f.store.get<{ user: string }>("SELECT user FROM keys WHERE scope='work'")!
  const connection = connectionId(user, 'work', 'Roam')
  const agent = { ...f.store.agent(f.id, user, 'mcp'), works: true as const, connection, label: 'Roam' }
  const { mark } = await work.call('development')
  let sent = 0
  const more = (count: number) => {
    for (let i = 0; i < count; i++)
      f.store.report(f.id, agent, 'more' + ++sent, report.parse({ ...step.report, mark }))
  }
  // The latest 2000 reports still have their answers.
  more(1997)
  assert.ok((await work.call('report', old)).uncovered)
  more(1)
  const whole = await work.call('report', plan)
  assert.deepEqual([whole.tasks, whole.uncovered], [first.tasks, first.uncovered])
  const only = async (sent: { intent: string; report: object }) => {
    const { at: _, guidance, ...rest } = await work.call('report', sent)
    assert.deepEqual(rest, { saved: true, repeated: true, ...about })
    assert.doesNotMatch(guidance, /uncovered|led to/)
  }
  await only(old)
  // One more, and it is beyond them at once.
  more(1)
  await only(plan)
  assert.equal((await work.call('report', step)).state, began.state)
  more(1)
  await only(step)
  more(200)
  for (const sent of [old, plan, step]) await only(sent)
})

test('the executor can report in a project that is full', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const work = await f.connect('work', 'Roam')
  f.store.projectBytes = f.store.bytes(f.id)
  await work.call('report', {
    intent: 'a',
    report: { op: 'step', release: 1, edition: 1, step: 'plan' },
  })
  const long = 'x'.repeat(19000)
  const tasks = Array.from({ length: 100 }, (_, i) => task(i + 1, { text: long }))
  const report = (n: number) => ({
    op: 'tasks',
    release: 1,
    edition: 1,
    tasks: n ? tasks.slice(0, n) : tasks,
  })
  await work.call('report', { intent: 'b', report: report(100) })
  const finding = { op: 'finding', release: 1, edition: 1, text: 'Within the reserve' }
  await work.call('report', { intent: 'f', report: finding })
  // Beyond the reserve only what ends or shows the work is stored.
  f.store.projectBytes -= reservedBytes
  const { failed, text } = await work.raw('report', {
    intent: 'c',
    report: { op: 'finding', release: 1, edition: 1, text: 'No' },
  })
  assert.ok(failed && /256 MiB/.test(text))
  const step = { op: 'step', release: 1, edition: 1, step: 'check' }
  await work.call('report', { intent: 'e', report: step })
  assert.equal(f.project().development![1].active!.step, 'check')
  await work.call('report', { intent: 'd', report: block(1) })
  assert.equal(releaseState(f.project(), 1), 'blocked')
})

test('a report repeated after thousands of others is known again and stays small', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const { p, approve } = start()
  approve()
  store.run("INSERT INTO users VALUES('u','Owner','',NULL)")
  store.save(p)
  store.run("INSERT INTO members VALUES(?,'u','owner')", p.id)
  const say = (intent: string, note: string, label = 'Roam') =>
    store.report(
      p.id,
      { ...executor, connection: label, label },
      intent,
      report.parse({
        op: 'tasks',
        release: 1,
        edition: 1,
        mark: p.development![1].sent!.mark,
        tasks: [task(1, { note })],
      }),
    )
  const first = say('first', 'one')
  say('second', 'two')
  const flood = store.db.prepare("INSERT INTO receipts VALUES(?,'u',?,?,'{}')")
  const of = JSON.stringify({ type: 'report', by: 'Other', digest: '' })
  for (let i = 0; i < 2300; i++) flood.run(p.id, 'o' + i, of)
  for (let i = 0; i < 200; i++) say('t' + i, 'two', 'Other')
  assert.deepEqual(say('first', 'one'), { ...first, repeated: true })
  assert.equal(store.read(p.id).development![1].tasks[0].note, 'two')
  assert.throws(() => say('first', 'other'), /already used/)

  // Also behind thousands of its own reports it is known, without its answer.
  const now = Date.now()
  const own = JSON.stringify({ type: 'report', by: 'Roam', digest: '' })
  for (let i = 0; i < 2100; i++) flood.run(p.id, 'r' + i, own)
  store.run(
    "UPDATE receipts SET result=? WHERE intent LIKE 'r%'",
    JSON.stringify({ at: now, state: 'x' }),
  )
  const others = (n: string) => {
    for (let i = 0; i < 200; i++) say(n + i, 'two', 'Other')
  }
  others('u')
  assert.deepEqual(say('first', 'one'), { at: now, repeated: true })
  assert.equal(store.read(p.id).development![1].tasks[0].note, 'two')
  // However late it comes, it is neither applied again nor taken for another one.
  t.mock.timers.tick(400 * 24 * 3600000)
  others('v')
  assert.deepEqual(say('first', 'one'), { at: now, repeated: true })
  assert.throws(() => say('first', 'other'), /already used/)
  assert.equal(store.read(p.id).development![1].tasks[0].note, 'two')
})

test('a full project can be moved to another installation', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const { p } = start()
  store.run("INSERT INTO users VALUES('u','Owner','',NULL)")
  store.save(p)
  // Names of people and new IDs can make the copy a little larger than the original.
  store.projectBytes = store.bytes(p.id)
  const { id } = importHistory(store, 'u', { name: 'A longer name than before', history: historyFile(p) })
  assert.ok(store.read(id))
  assert.ok(maxTransferBytes >= maxProjectBytes)
})

test('who only reads gets the project as it is now', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const { p: made } = start()
  store.save(made)
  const before = store.view(made.id)
  assert.equal(store.view(made.id), before)
  const p = store.read(made.id)
  p.name = 'New'
  store.save(p)
  assert.equal(store.view(p.id).name, 'New')
  // A change that did not happen is not seen either.
  assert.throws(() =>
    store.tx(() => {
      store.save({ ...p, name: 'Never' } as Project)
      assert.equal(store.view(p.id).name, 'Never')
      throw Error('No')
    }),
  )
  assert.equal(store.view(p.id).name, 'New')
})

test('a key can write only so often in a minute', async (t) => {
  const f = await team(t)
  await f.approve(await f.build())
  const { token } = await f.connect('work', 'Roam')
  assert.ok(f.store.get('SELECT 1 FROM keys WHERE token=?', hash(token)))
  const { mark } = f.project().development![1].sent!
  const write = async (n: number) => {
    const step = { op: 'step', release: 1, edition: 1, mark, step: 'plan' }
    const r = await fetch(f.origin + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'report', arguments: { intent: 'n' + n, report: step } },
      }),
    })
    return r.status
  }
  let status = 200
  let n = 0
  for (; n < 61 && status === 200; n++) status = await write(n)
  assert.deepEqual([n, status], [61, 429])
})

test('stored work of earlier versions stays in the project and starts nothing', () => {
  const { p, approve } = start()
  approve()
  delete p.development
  const old = { observations: [{ item: 'refund' }], tasks: [{ number: '1' }], news: [{ num: 1 }] }
  Object.assign(p, old)
  assert.equal(releaseState(p, 1), 'idle')
  assert.deepEqual(developmentOf(p, 0)!.tasks, [])
  assert.equal(releaseGraph(p).length, studio().length)
  assert.partialDeepStrictEqual(p, old)
})
