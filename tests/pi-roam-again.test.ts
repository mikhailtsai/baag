import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { implement, stop } from '../src/development.ts'
import { uid } from '../src/graph.ts'
import { apply, publish, ref } from '../src/workflow.ts'
import { withMark, sendNow as send } from './released.ts'
import { Baag } from '../integrations/pi-roam/plugin/baag.ts'
import { type Lead, message } from '../integrations/pi-roam/plugin/lead.ts'
import {
  skip,
  together,
  owner,
  plan,
  builds,
  during,
  accepts,
  finds,
  container,
  all,
  whole,
  remember,
  resend,
  settingsOf,
  waits,
} from './pi-roam.ts'

const impossible = (reason: string) => ({
  role: 'techlead',
  answer: { possible: false, reason, items: [], tasks: [] },
})

test('a step that somebody else has reported does not end the work', { skip }, async (t) => {
  const c = await container(t)
  c.change((q) => {
    const now = { step: 'waiting' as const, since: 1, time: 1, author: 'Other' }
    q.development![1].active = now
  })
  assert.match(await c.baag('status'), /Next: baag plan/)
})

test('what the owner corrected is built, also after two blocks in a row', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo one > app.txt'), accepts()], /Next: baag finish/)
  assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
  c.approve('Cancel by phone')
  // Everything is done, and still the tech lead comes first.
  assert.deepEqual(c.state().uncovered, ['step'])
  assert.match(await c.baag('status'), /Next: baag plan/)
  for (const name of ['do', 'finish'])
    assert.match(await c.baag(name), /not planned for this release yet/)
  assert.match(await c.baag('block', 'Still no bank'), /R1\.2 is blocked/)
  // The correction of the edition that nobody built is still there.
  c.approve('Whole refund', 'refund')
  assert.deepEqual(c.state().uncovered.sort(), ['refund', 'step'])
  const both = plan({ number: 2, title: 'Phone', items: ['step', 'refund'] })
  await c.runs(
    ['plan'],
    [plan({ number: 2, title: 'Refund', items: ['refund'] }), both],
    /Next: baag do 2/,
  )
  assert.match(c.asked().at(-1)!.prompt, /corrected them since it was done: step/)
  assert.deepEqual(
    c.state().tasks.map((x) => [x.state, x.edition]),
    [
      ['done', 1],
      ['planned', 3],
    ],
  )
  await c.runs(['do'], [builds('echo phone > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1\.3 is published/)
  assert.equal(c.git('show', 'main:app.txt'), 'phone')
})

// The owner stops the release while the third of its tasks is built.
async function stopped(t: TestContext, reason?: string) {
  const c = await container(t)
  const [step, balance, ...rest] = all
  const items = [[step], [balance], rest]
  const three = items.map((items, i) => ({ number: i + 1, title: 'T' + (i + 1), items }))
  await c.runs(['plan'], [plan(...three)], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag do 3/)
  const work = builds(waits + '; echo 3 > three.txt')
  const said = await during(c, ['do'], [work], async () =>
    c.change((q) => stop(q, owner, { release: 1, edition: 1, mark: c.state().mark, reason })),
  )
  assert.match(said, /R1 is blocked/)
  return { c, third: three[2] }
}
// What the team lead reads first about the present sending, in the session of the release or a new one.
const first = async (
  c: Awaited<ReturnType<typeof container>>,
  sessions: Lead['sessions'] = { 1: 's' },
) => {
  const d = await new Baag(settingsOf(c)).development()
  return message({ sessions, count: 0, at: 0, tries: 0 }, d, 'none', 1)!.text
}
const states = (c: Awaited<ReturnType<typeof container>>) => c.state().tasks.map((x) => x.state)

for (const goes of ['goes on', 'is dropped'])
  test(`after a stop and a new rule the third task ${goes}`, { skip }, async (t) => {
    const { c, third } = await stopped(t, 'A rule is missing')
    const { accepted } = c.memory()
    c.approve('Cancel by phone')
    assert.match(
      await first(c),
      /^R1\.2 is in .*has corrected the description\.[^]*The owner had stopped it because: A rule is missing\n/,
    )
    for (const name of ['do', 'finish'])
      await c.runs([name], [], /not planned for this release yet\. Run: baag plan/)
    assert.match(await c.baag('spec'), /step: Cancel by phone \(corrected by the owner\)/)
    const phone = { number: 4, title: 'Phone', items: ['step'] }
    const keeps = goes === 'goes on'
    const next = keeps ? plan(third, phone) : plan({ ...phone, items: ['step', ...third.items] })
    await c.runs(['plan'], [next], keeps ? /Next: baag do 3/ : /Next: baag do 4/)
    const { prompt } = c.asked().at(-1)!
    assert.match(prompt, /## Corrected by the owner in a next edition\n[^#]*"Cancel by phone"/)
    assert.match(prompt, /## When the owner stopped the release\n[^#]*"A rule is missing"/)
    assert.match(prompt, /it is no evidence that something cannot be built/)
    assert.doesNotMatch(prompt, /## Why the release was blocked before/)
    assert.deepEqual(states(c), ['done', 'done', keeps ? 'planned' : 'dropped', 'planned'])
    assert.equal(c.memory().accepted, accepted)
    if (keeps) await c.runs(['do'], [builds('echo again > three.txt'), accepts()], /Next: baag do 4/)
    await c.runs(['do'], [builds('echo 4 > four.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1\.2 is published/)
    const files = ['app.txt', 'four.txt', 'one.txt', 'public', ...(keeps ? ['three.txt'] : []), 'two.txt']
    assert.equal(c.git('ls-tree', '--name-only', 'main'), files.join('\n'))
  })

test('a release that was stopped without a reason goes on as it is', { skip }, async (t) => {
  const { c, third } = await stopped(t)
  resend(c)
  assert.match(
    await first(c),
    /^R1 is in .*has sent the same description again\.\n[^]*\n\nThe owner had stopped it\.\n\nBegin/,
  )
  await c.runs(['plan'], [plan(third)], /\[done\] T1\n.*\[done\] T2\n[^]*Next: baag do 3/)
  const { prompt } = c.asked().at(-1)!
  assert.match(prompt, /## When the owner stopped the release\n/)
  assert.doesNotMatch(prompt, /"reason": ""|## Why the release was blocked|## Corrected by the owner/)
  await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:one.txt'), '1')
})

test('an edition without a block begins with a plan too', { skip }, async (t) => {
  const c = await container(t)
  assert.match(await c.baag('status'), /Next: baag plan/)
  c.approve('Cancel by phone')
  assert.match(await first(c), /^R1\.2 is in .*has corrected the description\./)
  assert.doesNotMatch(await first(c), /blocked|stopped/)
  for (const name of ['do', 'finish'])
    await c.runs([name], [], /not planned for this release yet\. Run: baag plan/)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const { prompt } = c.asked().at(-1)!
  assert.match(prompt, /## Corrected by the owner in a next edition\n[^#]*"Cancel by phone"/)
  assert.doesNotMatch(prompt, /## (Why the release was blocked|When the owner stopped)/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1\.2 is published/)
})

test(
  'a stop is told in every session, also if the clock of the studio went back',
  { skip },
  async (t) => {
    const c = await container(t)
    const ends = (reason: string) =>
      c.change((q) => {
        const { mark, time } = q.development![1].sent!
        stop(q, owner, { release: 1, edition: 1, mark, reason }, time - 60000)
      })
    ends('The bank is closed')
    resend(c)
    const both: Lead['sessions'][] = [{ 1: 's' }, {}]
    const same =
      /The owner has sent the same description again\.\n[^]*\n\nThe owner had stopped it because: The bank/
    for (const sessions of both) assert.match(await first(c, sessions), same)
    ends('A rule is missing')
    c.approve('Cancel by phone')
    const now =
      /The owner has corrected the description\.\n[^]*\n\nThe owner had stopped it because: A rule is missing\n/
    for (const sessions of both) assert.match(await first(c, sessions), now)
    assert.match(await first(c, {}), /^The owner has approved R1\.2 of Shop\. Lead its development\. The/)
  },
)

test('the tech lead reads a stop of the owner and a block apart', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
  resend(c)
  assert.match(await first(c), /same description again\.[^]*\n\nIt was blocked because: No bank\n/)
  const reason = 'Wait for the bank'
  c.change((q) => stop(q, owner, { release: 1, edition: 1, mark: c.state().mark, reason }))
  resend(c)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const { prompt } = c.asked().at(-1)!
  assert.match(prompt, /## Why the release was blocked before\n[^#]*"No bank"[^#]*\n## When/)
  assert.match(prompt, /## When the owner stopped the release\n[^#]*"Wait for the bank"/)
})

test('a task that is opened again is planned, built and published', { skip }, async (t) => {
  const c = await container(t)
  const two = (...items: string[]) =>
    plan({ number: 1, title: 'One', items: ['step', 'balance'] }, { number: 2, title: 'Two', items })
  await c.runs(['plan'], [two('refund', 'screen')], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
  c.approve('Whole refund', 'refund')
  // The work is gone with the volume, so the container opens both tasks again.
  rmSync(join(c.home, '.baag'), { recursive: true })
  c.commit(c.folder, 'other.txt', 'other\n')
  await c.runs(['finish'], [], /not planned for this release yet/)
  assert.deepEqual(
    c.state().tasks.map((x) => [x.state, x.edition]),
    [
      ['planned', 2],
      ['planned', 2],
    ],
  )
  assert.deepEqual(c.state().uncovered.sort(), all.toSorted())
  // A plan that leaves an item out is refused, and only that item is named.
  await c.runs(['plan'], [two('refund'), two('refund', 'screen')], /Next: baag do 1/)
  assert.match(c.asked().at(-1)!.prompt, /since it was done: screen$/)
  // Baag goes on to say that nothing of it is proven, and the work goes on all the same.
  assert.deepEqual(c.state().uncovered.sort(), all.toSorted())
  assert.match(await c.baag('status'), /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
  assert.deepEqual(c.state().uncovered.sort(), ['refund', 'screen'])
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  assert.deepEqual(c.state().uncovered, [])
  await c.runs(['finish'], [accepts()], /R1\.2 is published/)
})

test('what the owner took back is planned when its opened task is dropped', { skip }, async (t) => {
  const c = await container(t)
  const one = { number: 1, title: 'One', items: ['step', 'balance', 'refund'] }
  await c.runs(['plan'], [plan(one, { number: 2, title: 'Two', items: ['screen'] })], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
  c.approve('Without the screen', 'screen', { later: true })
  // The container opens both tasks again, because their work is gone with the volume.
  rmSync(join(c.home, '.baag'), { recursive: true })
  c.commit(c.folder, 'other.txt', 'other\n')
  await c.runs(['finish'], [], /not planned for this release yet/)
  // The plan leaves the second task out, so it is dropped. Its item still needs one.
  const gone = plan(one, { number: 3, title: 'Remove', items: ['screen'] })
  await c.runs(['plan'], [plan(one), gone], /Next: baag do 1/)
  assert.match(c.asked().at(-1)!.prompt, /since it was done: screen$/)
  assert.deepEqual(
    c.state().tasks.map((x) => x.state),
    ['planned', 'dropped', 'planned'],
  )
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 3/)
  assert.deepEqual(c.state().uncovered, [])
  await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
  assert.deepEqual(c.state().uncovered, [])
  await c.runs(['finish'], [accepts()], /R1\.2 is published/)
})

test('a release that was sent again as it is can need no more tasks', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo one > app.txt'), accepts()], /Next: baag finish/)
  assert.match(await c.baag('block', 'No right to publish'), /R1 is blocked/)
  c.change((q) => send(q, owner, { release: 1, edition: 1, note: 'You have it now' }))
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  assert.match(c.asked().at(-1)!.prompt, /You have it now/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
})

test('a refused release is not published by asking again', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo one > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [finds('Money is lost')], /Run: baag plan/)
  await c.runs(['finish'], [], /Money is lost[^]*Run: baag plan/)
  assert.throws(() => c.git('show', 'main:public/version.json'))
  await c.runs(['plan'], [plan(), plan(), plan()], /no usable plan/)
  await c.runs(['finish'], [], /Run: baag plan/)
})

test('a release that changes nothing to build is checked and published', { skip }, async (t) => {
  const c = await container(t)
  // An empty plan is no answer as long as there is something to build.
  const none = { role: 'techlead', answer: { possible: true, reason: '', items: [], tasks: [] } }
  await c.runs(['plan'], [none, whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  c.change((q) => implement(q, withMark(q, { release: 1 }), Date.now()))
  c.change((q) => {
    apply(q, { op: 'branch', name: 'Next', base: 1 }, owner)
    const branch = ref(q.branches.at(-1)!)
    const fields = { source: 'Talk with the bank' }
    apply(q, { op: 'patch', branch, item: 'step', fields, note: 'Source' }, owner)
    apply(q, { op: 'build', name: 'V', base: 1, branches: [ref(q.branches.at(-1)!)] }, owner)
    publish(q, q.candidates.at(-1)!, owner, uid(), Date.now())
  })
  await c.runs(['plan'], [none], /Next: baag finish/)
  assert.match(await c.baag('status'), /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R2 is published/)
  // The stand-in accepts without a word, so only the runs show a look of the tech lead.
  const { runs } = c.shown()
  assert.ok(runs.some((r) => r.node === 'checkall'))
  assert.deepEqual(
    runs.filter((r) => r.node === 'accept'),
    [],
  )
  assert.equal(JSON.parse(c.git('show', 'main:public/version.json')).release, 2)
})

test('an edition that takes back its only task is published without a new one', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  c.change((q) => implement(q, withMark(q, { release: 1 }), Date.now()))
  c.approve('Cancel by phone')
  await c.runs(['plan'], [plan({ number: 1, title: 'Phone', items: ['step'] })], /Next: baag do 1/)
  c.change((q) => stop(q, owner, { release: 2, edition: 1, mark: c.state().mark }))
  // The words of the first release.
  c.approve('Confirm cancellation')
  assert.deepEqual(c.state().uncovered, [])
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  assert.deepEqual(states(c), ['dropped'])
  const accepted = { role: 'accept', answer: { accepted: true, missing: '', tasks: [] } }
  await c.runs(['finish'], [accepted, accepts()], /R2\.2 is published/)
  assert.deepEqual(
    c
      .asked()
      .slice(-3)
      .map((a) => a.role),
    ['techlead', 'accept', 'tester'],
  )
  assert.deepEqual(states(c), ['dropped'])
  const { release, edition } = JSON.parse(c.git('show', 'main:public/version.json'))
  assert.deepEqual([release, edition], [2, 2])
})

test('after six plans the release is blocked, whatever came of them', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const stuck = { role: 'developer', answer: { done: false, answer: 'There is no such call.' } }
  await c.runs(['do'], [stuck], /Run: baag plan/)
  // Neither this task nor another one goes on without the tech lead.
  for (const args of [['do'], ['do', '1']]) await c.runs(args, [], /no such call[^]*Run: baag plan/)
  assert.match(await c.baag('status'), /Next: baag plan/)
  await c.runs(['plan'], [impossible('  ')], /baag block/)
  await c.runs(['do'], [], /cannot be built/)
  // An answer that cannot be used counts like every other one.
  const wrong = plan({ number: 1, title: 'X', items: ['x'] })
  await c.runs(['plan'], [wrong, wrong, wrong], /no usable plan/)
  assert.equal(c.memory().plans, 5)
  await c.runs(['plan'], [wrong], /planned R1 6 times[^]*R1 is blocked/)
  assert.match(c.state().blocked!.reason, /planned R1 6 times/)
  const { reason } = c.state().blocked!
  assert.match(reason, /Sending this edition again does not begin a new count, but a next edition does\./)
  assert.match(reason, /The tech lead gave no reason\.$/)
  // Sending the same edition again begins no new count, however often. The reason stays the same.
  const asked = c.asked().length
  for (let i = 0; i < 2; i++) {
    sendAgain(c)
    await c.runs(['plan'], [], /planned R1 6 times[^]*R1 is blocked/)
    assert.equal(c.state().blocked!.reason, reason)
  }
  assert.equal(c.asked().length, asked)
  c.approve('Cancel at once')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.equal(c.memory().plans, 1)
})

const sendAgain = (c: Awaited<ReturnType<typeof container>>) =>
  c.change((q) => send(q, owner, { release: 1, edition: 1 }))
const counts = (c: Awaited<ReturnType<typeof container>>) => [c.memory().plans, c.memory().runs]

test('plans and starts of an edition are remembered when it is sent again', { skip }, async (t) => {
  // Also if the last commit of the work is not in the clone any more.
  for (const lost of [false, true]) {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    remember(c, { plans: 5, runs: 20, ...(lost && { accepted: '1'.repeat(40) }) })
    assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
    sendAgain(c)
    assert.match(await c.baag('status'), /Next: baag plan/)
    assert.deepEqual(counts(c), [5, 20])
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    assert.deepEqual(counts(c), [6, 21])
    await c.runs(['plan'], [], /planned R1 6 times[^]*R1 is blocked/)
  }
})

test('the limit of starts holds for an edition that is sent again', { skip }, async (t) => {
  const c = await container(t)
  c.change((q) => void (q.language = 'ru'))
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('echo two > app.txt'),
      finds('No button'),
      builds('true', { answer: { done: false, answer: 'No way' } }),
    ],
    /No way/,
  )
  remember(c, { runs: 40 })
  await c.runs(['plan'], [], /уже 40 раз[^]*R1 is blocked/)
  const { reason } = c.state().blocked!
  assert.match(
    reason,
    /Повторная отправка этой редакции не начинает новый счёт, его начинает следующая редакция\.[^]*No way/,
  )
  sendAgain(c)
  await c.runs(['plan'], [], /уже 40 раз[^]*R1 is blocked/)
  assert.equal(c.state().blocked!.reason, reason)
  c.approve('Cancel at once')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.deepEqual(counts(c), [1, 1])
})

test(
  'an edition that is sent again is blocked for the same reason if both limits are used up',
  {
    skip,
  },
  async (t) => {
    // The last start can fail before a task is built, or be the last plan itself. Ten in a row can end too.
    for (const [silent, last] of [
      [0, 'do'],
      [9, 'do'],
      [0, 'plan'],
    ] as const) {
      const c = await container(t)
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      if (last === 'do') {
        remember(c, { plans: 6, runs: 39, silent })
        await c.runs(['do'], [{ role: 'developer', fails: 'Broken pipe' }], /already started 40 times/)
      } else {
        remember(c, { plans: 5, runs: 39 })
        await c.runs(['plan'], [impossible('No bank')], /No bank/)
        await c.runs(['plan'], [], /already started 40 times/)
      }
      const { reason } = c.state().blocked!
      assert.match(reason, /already started 40 times for it\. Sending this edition again does not begin/)
      const asked = c.asked().length
      for (let i = 0; i < 2; i++) {
        sendAgain(c)
        await c.runs(['plan'], [], /R1 is blocked/)
        assert.equal(c.state().blocked!.reason, reason)
        assert.deepEqual(counts(c), [6, 40])
      }
      assert.equal(c.asked().length, asked)
    }
  },
)

test('a limit that is used up blocks the release also while the accounts rest', { skip }, async (t) => {
  // It would wait for hours, so a command that does not end by itself is stopped here.
  const ends = (c: Awaited<ReturnType<typeof container>>, command: string) =>
    new Promise<string>((done) =>
      execFile(
        process.execPath,
        [join(c.home, 'bin/baag'), command],
        { env: c.env, encoding: 'utf8', timeout: 20000 },
        (e, out) => done(e?.killed ? 'It waits: ' + JSON.stringify(c.state().active) : out),
      ),
    )
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  remember(c, { runs: 39 })
  // The last start builds the task, and the only program that may check it rests.
  c.plays([
    { role: 'developer', by: 'claude', fails: "You've hit your limit" },
    builds('echo two > app.txt', { by: 'codex' }),
  ])
  assert.match(await ends(c, 'do'), /already started 40 times[^]*R1 is blocked/)
  const { reason } = c.state().blocked!
  const asked = c.asked().length
  for (let i = 0; i < 2; i++) {
    sendAgain(c)
    assert.match(await ends(c, 'plan'), /already started 40 times[^]*R1 is blocked/)
    assert.equal(c.state().blocked!.reason, reason)
    assert.deepEqual(counts(c), [1, 40])
    assert.equal(c.memory().open, undefined)
  }
  // Ten starts in a row without an answer are told at once too.
  sendAgain(c)
  // The first command after the sending begins this count anew, so it is set after that.
  assert.match(await c.baag('status'), /Next: baag plan/)
  remember(c, { runs: 20, silent: 10 })
  assert.match(await ends(c, 'plan'), /10 times in a row[^]*R1 is blocked/)
  assert.equal(c.asked().length, asked)
})

test('a new clone keeps what was sent back and what was counted', { skip }, async (t) => {
  // The clone is replaced under way, after the same edition was sent again, or with the next edition.
  for (const sent of ['', 'again', 'next']) {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [finds('Refund not paid')], /Run: baag plan/)
    const more = plan({ number: 2, title: 'More', items: ['refund'], after: [1] })
    await c.runs(['plan'], [more], /Next: baag do 2/)
    await c.runs(
      ['do'],
      [
        builds('echo three > app.txt'),
        finds('No button'),
        builds('true', { answer: { done: false, answer: 'No way' } }),
      ],
      /No way/,
    )
    remember(c, { silent: 4 })
    const before = c.memory()
    assert.deepEqual(counts(c), [2, 9])
    if (sent) assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
    if (sent === 'again') sendAgain(c)
    if (sent === 'next') c.approve('Cancel at once')
    rmSync(c.folder, { recursive: true })
    execFileSync('git', ['clone', '--quiet', c.remote, c.folder])
    for (const [key, value] of [
      ['user.name', 'Roam'],
      ['user.email', 'roam@example.com'],
    ])
      execFileSync('git', ['config', key, value], { cwd: c.folder })

    // Its first look at the release only remembers. The count is the same as before.
    assert.match(await c.baag('status'), /Next: baag plan/)
    assert.deepEqual(counts(c), sent === 'next' ? [0, undefined] : [2, 9])
    // Only a sending begins these two anew.
    assert.equal(c.memory().silent, sent ? undefined : 4)
    for (const n of [0, 2]) {
      const { findings, past, failed } = before.seen[n]
      const now = c.memory().seen[n]
      // After a sending they are what BAAG has.
      const known = sent ? past.map((text: string) => ({ text })) : findings
      assert.deepEqual([now.findings, now.past], [known, past])
      assert.equal(now.failed, sent ? 0 : failed)
    }
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    assert.deepEqual(counts(c), sent === 'next' ? [1, 1] : [3, 10])
    assert.match(
      c.asked().at(-1)!.prompt,
      /All that was sent back so far[^]*Refund not paid[^]*No button/,
    )
    await c.runs(['do'], [builds('echo four > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1.* is published/)
    const { prompt } = c.asked().at(-1)!
    assert.doesNotMatch(prompt, /^You check corrections/)
    assert.match(prompt, /What an earlier check has sent back\n\nRefund not paid/)
  }
})

test('a published release that is sent again keeps its count', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  remember(c, { plans: 6 })
  assert.match(await c.baag('block', 'It is wrong'), /R1 is blocked/)
  sendAgain(c)
  await c.runs(['plan'], [], /planned R1 6 times[^]*R1 is blocked/)
})

test('after a return only the corrections of the whole release are checked', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  // What each round finds is new and blocks.
  for (const n of [1, 2, 3]) {
    await c.runs(['finish'], [finds('Wrong ' + n, 'medium', { again: false })], /Run: baag plan/)
    const { prompt } = c.asked().at(-1)!
    assert.equal(/^You check corrections/.test(prompt), n > 1)
    if (n === 1) assert.doesNotMatch(prompt, /What an earlier check has sent back/)
    else assert.ok(prompt.includes(`## What an earlier check has sent back\n\nWrong ${n - 1}\n`))
    if (n === 3) break
    const more = plan({ number: n + 1, title: 'More', items: ['refund'], after: [n] })
    await c.runs(['plan'], [more], /Next: baag do/)
    await c.runs(['do'], [builds(`echo ${n} > more.txt`), accepts()], /Next: baag finish/)
  }
  // Three refusals are enough, also with plans in between.
  const question = impossible('Should it stop or go on?')
  await c.runs(['plan'], [question], /Should it stop or go on/)
  assert.match(c.asked().at(-1)!.prompt, /## Ask the owner/)
  assert.match(await c.baag('block'), /R1 is blocked/)
  assert.match(c.state().blocked!.reason, /Should it stop/)
})

test(
  'programs that only fail or a branch that never rests block the release',
  { skip: together },
  async (t) => {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const fails = (by: string) => ({ role: 'developer', by, fails: 'Broken pipe' })
    for (let i = 0; i < 5; i++)
      await c.runs(['do'], [fails('claude'), fails('codex')], /could do the step/)
    await c.runs(['do'], [], /10 times in a row[^]*Broken pipe[^]*R1 is blocked/)
    // What a program prints can have keys and code in it. It stays here.
    assert.match(c.state().blocked!.reason, /gave no answer[^]*Send the release again when they work\.$/)
    assert.doesNotMatch(JSON.stringify(c.state()), /Broken pipe/)
    assert.match(await c.baag('status'), /R1 is blocked[^]*Broken pipe/)

    // What Git cannot take is a finding, and three of them are enough.
    c.change((q) => send(q, owner, { release: 1, edition: 1 }))
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const empty = builds('mkdir -p lib; git init -q lib; echo x > lib/x')
    await c.runs(['do'], [empty, empty, empty], /not accepted 3 times[^]*Git cannot take/)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    // Somebody pushes during every check.
    const push = `cd "$HOME/product" && echo $RANDOM$RANDOM > other.txt && git add -A && git commit -qm x && git push -q origin HEAD:main`
    const checks = Array.from({ length: 3 }, () => accepts({ run: push }))
    writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...c.memory(), runs: 34 }))
    await c.runs(['finish'], checks, /already started 40 times[^]*R1 is blocked/)
    assert.equal(c.state().state, 'blocked')
    assert.throws(() => c.git('show', 'main:public/version.json'))
  },
)

test('new work after a failed publication is checked and pushed again', { skip }, async (t) => {
  const c = await container(t)
  c.settings({ publish: 'test -e fix.txt' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /Publishing failed/)
  await c.runs(['plan'], [plan({ number: 2, title: 'Fix', items: ['step'] })], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo fix > fix.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:fix.txt'), 'fix')
})
