import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { waitingWords } from '../integrations/pi-roam/plugin/baag.ts'
import { uid } from '../src/graph.ts'
import { skip, together, plan, builds, accepts, finds, testsFailed, container, whole } from './pi-roam.ts'

test('a release goes from the approval to the published product', { skip: together }, async (t) => {
  const c = await container(t)
  assert.match(await c.baag('status'), /R1 of Shop, the first release\nNext: baag plan/)
  assert.match(await c.baag('spec'), /added rule refund/)
  assert.match(await c.baag('spec', 'refund'), /"kind": "rule"/)
  await c.runs(
    ['plan'],
    [
      // Its first answers cannot be used, and it hears why.
      plan({ number: 1, title: 'Cancel', items: ['step'] }),
      plan({ number: 1, title: 'Cancel', items: ['nothing'] }),
      plan(
        { number: 1, title: 'Cancel', items: ['step', 'balance', 'screen'] },
        { number: 2, title: 'Refund', items: ['refund'], after: [1], careful: true },
      ),
    ],
    /1\. \[planned\] Cancel\n2\. \[planned\] Refund \(after 1\) \(checked twice\)\nNext: baag do 1/,
  )
  const planning = c.asked()
  assert.match(planning[1].prompt, /No task covers these items[^:]*: .*refund/)
  assert.match(planning[2].prompt, /has no item nothing/)
  assert.ok(planning.every((a) => a.name === 'claude' && a.args.includes('high')))
  assert.match(await c.baag('finish'), /Not every task is done/)
  assert.match(await c.baag('do', '2'), /comes after task 1/)

  await c.runs(
    ['do'],
    [
      builds('echo broken > app.txt; echo left > note.txt'),
      builds('echo fixed > app.txt'),
      // The tester changes something. It does not get into the product.
      {
        ...finds('The button is not there'),
        run: 'echo hacked > app.txt; git commit -qam no',
        by: 'codex',
      },
      builds('test "$(cat app.txt)" = fixed && echo two > app.txt'),
      accepts({ by: 'codex' }),
    ],
    /Task 1 is accepted[^]*Next: baag do 2/,
  )
  const [first, second, , third, last] = c.asked().slice(3)
  assert.match(first.prompt, /"id": "step"/)
  assert.doesNotMatch(first.prompt, /"id": "refund"/)
  assert.match(second.prompt, /The tests of the product failed/)
  assert.match(
    third.prompt,
    /The button is not there\n *How a user gets there: Every day\n *How to see it: Look/,
  )
  assert.match(last.prompt, /git diff [0-9a-f]{40} [0-9a-f]{40}/)
  assert.match(last.prompt, /What an earlier check has sent back[^]*The button is not there/)
  assert.equal(c.state().active, undefined)
  assert.deepEqual(c.state().open, [])
  // Baag keeps what was wrong also now that the task is done.
  const findings = () => c.state().findings.map((f) => [f.task, f.text])
  const button = [1, 'The button is not there\n  How a user gets there: Every day\n  How to see it: Look']
  assert.deepEqual(findings(), [[1, testsFailed], button])

  // The account of the developer is used up in the middle of the work, so the other program
  // begins anew. Then nobody is left who may check it, and the command waits.
  c.plays([
    { role: 'developer', by: 'claude', run: 'echo half > half.txt', fails: "You've hit your limit" },
    builds('test ! -e half.txt && echo refund > refund.txt', { by: 'codex' }),
  ])
  const waits = spawn(process.execPath, [join(c.home, 'bin/baag'), 'do'], { env: c.env, stdio: 'ignore' })
  const ended = once(waits, 'exit')
  for (let i = 0; c.state().open[0]?.state !== 'waiting'; i++) {
    assert.ok(i < 400, JSON.stringify(c.state().open))
    await new Promise((done) => setTimeout(done, 25))
  }
  const [waiting] = c.state().open
  assert.deepEqual([waiting.node, waiting.task], ['check', 2])
  assert.match(waiting.result!, /Until /)
  assert.equal(c.state().tasks[1].state, 'checking')
  assert.match(await c.baag('do'), /Another baag command is still working/)
  // The container starts again in the meantime. A careful task is looked at twice.
  waits.kill('SIGKILL')
  await ended
  rmSync(join(c.home, '.baag/limits.json'))
  const before = c.asked().length
  const left = waiting.run
  await c.runs(
    ['do', '2'],
    [accepts({ by: 'claude' }), accepts({ by: 'claude' })],
    /Task 2 is accepted[^]*Next: baag finish/,
  )
  assert.equal(c.asked().length, before + 2)
  const broken = c.shown().runs.find((r) => r.run === left)!
  assert.deepEqual([broken.state, broken.result], ['failed', 'Interrupted'])

  // The product has moved on, and the manifest has more than the number.
  mkdirSync(join(c.folder, 'public'))
  c.commit(c.folder, 'public/version.json', '{"name":"shop","release":9,"edition":3}')
  await c.runs(['finish'], [finds('Both parts together lose the credit')], /Run: baag plan/)
  assert.deepEqual(findings().at(-1), [
    undefined,
    'Both parts together lose the credit\n  How a user gets there: Every day\n  How to see it: Look',
  ])
  assert.match(await c.baag('status'), /Next: baag plan/)
  await c.runs(
    ['plan'],
    [plan({ number: 3, title: 'Together', items: ['refund'], after: [2] })],
    /Next: baag do 3/,
  )
  assert.match(c.asked().at(-1)!.prompt, /Both parts together lose the credit/)
  // Nothing to change is also an answer that a tester can judge.
  await c.runs(['do'], [builds('true'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  const file = JSON.parse(c.git('show', 'main:public/version.json'))
  assert.deepEqual(file, { name: 'shop', release: 1, mark: c.state().mark })
  assert.equal(c.git('show', 'main:app.txt'), 'two')
  assert.equal(c.git('show', 'main:refund.txt'), 'refund')
  assert.throws(() => c.git('show', 'main:half.txt'))
  assert.equal(c.state().active!.step, waitingWords.en)
  // Repeating it publishes nothing twice.
  const published = c.git('rev-parse', 'main')
  await c.runs(['finish'], [], /R1 is published/)
  assert.equal(c.git('rev-parse', 'main'), published)
  assert.match(await c.baag('status'), /Next: nothing\. The product has to name the release/)
  assert.ok(c.reads(file))
  assert.match(await c.baag('do'), /R1 is implemented\. Nothing is in development, so end your turn/)

  // The next one begins from the product, with its own tasks.
  c.approve('Cancel at once')
  assert.match(await c.baag('spec'), /^changed step step: Cancel at once\n\n/)
  await c.runs(['plan'], [plan({ number: 1, title: 'Name', items: ['step'] })], /R2 of Shop, after R1/)
  assert.equal(readFileSync(join(c.work, 'tree/refund.txt'), 'utf8'), 'refund\n')
})

test(
  'a release that cannot be built is blocked and goes on after the correction',
  { skip },
  async (t) => {
    const c = await container(t)
    const impossible = {
      role: 'techlead',
      answer: { possible: false, reason: 'The bank has no refunds.', items: ['refund', 'x'], tasks: [] },
    }
    const first = plan(
      { number: 1, title: 'Screen', items: ['screen', 'step'] },
      { number: 2, title: 'Refund', items: ['balance', 'refund'] },
    )
    await c.runs(['plan'], [first], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo screen > screen.txt'), accepts()], /Next: baag do 2/)
    // It turns out while a developer is at work.
    const stuck = { role: 'developer', answer: { done: false, answer: 'There is no such call.' } }
    await c.runs(['do'], [stuck], /There is no such call[^]*Run: baag plan/)
    assert.equal(c.state().tasks[1].note, 'There is no such call.')
    assert.match(c.state().findings[0].text, /could not finish it: There is no such call\./)
    await c.runs(['plan', 'Look', 'again'], [impossible], /The bank has no refunds[^]*baag block/)
    assert.match(c.asked().at(-1)!.prompt, /There is no such call[^]*Look again/)
    assert.match(await c.baag('block'), /R1 is blocked/)
    const { blocked, state } = c.state()
    assert.deepEqual(
      [state, blocked!.reason, blocked!.items],
      ['blocked', 'The bank has no refunds.', ['refund']],
    )
    assert.match(await c.baag('plan'), /R1 is blocked\. Nothing is in development/)

    // The owner corrects the description. What was accepted stays, but it does not cover the
    // correction, although its task has the item.
    c.approve('Cancel by phone')
    // A new key, because one key may report only 60 times a minute. Then the container waits.
    c.settings()
    assert.match(await c.baag('status'), /R1\.2 of Shop[^]*1\. \[done\] Screen/)
    assert.match(await c.baag('spec'), /step: Cancel by phone \(corrected after the block\)/)
    const refund = { number: 2, title: 'Credit', items: ['refund', 'balance'] }
    const phone = { number: 3, title: 'Phone', items: ['step'], after: [1] }
    await c.runs(['plan'], [plan(refund), plan(phone, refund)], /Next: baag do 2/)
    assert.match(c.asked().at(-1)!.prompt, /the owner has corrected them since it was done: step/)

    // Three attempts are enough. The tech lead cuts it anew, and nothing of them stays.
    const tries = [1, 2, 3].flatMap((n) => [builds(`echo ${n} > try${n}.txt`), finds('Wrong ' + n)])
    await c.runs(['do', '3'], tries, /not accepted 3 times[^]*Wrong 3/)
    assert.match(await c.baag('do', '3'), /not accepted 3 times/)
    assert.match(await c.baag('status'), /Next: baag plan/)
    const other = { number: 4, title: 'Call', items: ['step', 'refund', 'balance'] }
    await c.runs(['plan'], [plan(other)], /4\. \[planned\] Call\nNext: baag do 4/)
    assert.deepEqual(
      c.state().tasks.map((t) => t.state),
      ['done', 'dropped', 'dropped', 'planned'],
    )
    await c.runs(
      ['do'],
      [builds('test ! -e try3.txt && echo release > app.txt'), accepts()],
      /baag finish/,
    )

    // The product has changed the same line meanwhile. A task makes the merge.
    c.commit(c.folder, 'app.txt', 'product\n')
    await c.runs(['finish'], [], /conflicts in: app\.txt[^]*Run: baag plan/)
    await c.runs(['plan'], [plan({ number: 5, title: 'Merge', items: ['step'] })], /Next: baag do 5/)
    assert.match(c.asked().at(-1)!.prompt, /merging origin\/main into the release conflicts/)
    const merge = 'grep -q "<<<<<<<" app.txt && echo both > app.txt'
    await c.runs(['do'], [builds(merge), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1\.2 is published/)
    const { mark } = c.state()
    assert.ok(mark)
    assert.deepEqual(JSON.parse(c.git('show', 'main:public/version.json')), {
      release: 1,
      edition: 2,
      mark,
    })
    assert.equal(c.git('show', 'main:app.txt'), 'both')
    assert.equal(c.git('show', 'main:screen.txt'), 'screen')
    assert.ok(!c.reads({ release: 1 }))
    assert.ok(c.reads({ release: 1, edition: 2 }))
  },
)

test('two commands never work at the same time', { skip }, async (t) => {
  const c = await container(t)
  c.plays([{ ...whole, run: 'sleep 2' }])
  const first = c.baag('plan')
  for (let i = 0; !existsSync(join(c.outside, 'asked.jsonl')); i++) {
    assert.ok(i < 400)
    await new Promise((done) => setTimeout(done, 25))
  }
  const texts = await Promise.all([c.baag('plan'), c.baag('finish')])
  assert.match(await first, /Next: baag do 1/)
  assert.equal(texts.filter((x) => /Another baag command is still working/.test(x)).length, 2)
  assert.equal(c.asked().length, 1)
  // Looking is always possible, and afterwards the next one can begin.
  assert.match(await c.baag('finish'), /Not every task is done/)
})

test('an interruption or a new volume never loses a task that is done', { skip }, async (t) => {
  const c = await container(t)
  const two = plan(
    { number: 1, title: 'One', items: ['step', 'balance'] },
    { number: 2, title: 'Two', items: ['refund', 'screen'] },
  )
  await c.runs(['plan'], [two], /Next: baag do 1/)
  // The command ends exactly after it has written that the task is accepted.
  const state = join(c.home, '.baag/work.json')
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Task 1 is accepted/)
  const memory = c.memory()
  const { version } = c.state().tasks[0]
  memory.open = { task: 1, author: 'claude', attempts: 0, findings: [], built: version, passed: {} }
  writeFileSync(state, JSON.stringify(memory))
  c.change((q) => (q.development![1].tasks[0].state = 'checking'))
  await c.runs(['do'], [builds('test -e one.txt && echo 2 > two.txt'), accepts()], /Task 2 is accepted/)
  assert.deepEqual(
    c.state().tasks.map((x) => x.state),
    ['done', 'done'],
  )

  // Baag says done, but nothing of it is here.
  rmSync(join(c.home, '.baag'), { recursive: true })
  c.commit(c.folder, 'other.txt', 'other\n')
  await c.runs(['finish'], [], /not planned for this release yet/)
  assert.deepEqual(
    c.state().tasks.map((x) => x.state),
    ['planned', 'planned'],
  )
  await c.runs(['plan'], [two], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Task 1 is accepted/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:one.txt') + c.git('show', 'main:two.txt'), '12')
})

test('work of a lost approval does not get into another one with its number', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo old > first.txt'), accepts()], /Next: baag finish/)
  const { accepted } = c.memory()
  // The studio was put back to a time before the approval, and the owner approved other words.
  c.change((q) => {
    q.candidates.at(-1)!.graph.find((n) => n.id === 'step')!.title = 'Another way'
    const d = q.development![1]
    d.tasks = []
    d.sent = { ...d.sent!, time: d.sent!.time + 1, mark: uid() }
  })
  assert.match(await c.baag('finish'), /not planned for this release yet/)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.match(readFileSync(join(c.work, 'release-1.1.json'), 'utf8'), /Another way/)
  await c.runs(['do'], [builds('test ! -e first.txt && echo new > new.txt'), accepts()], /baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:new.txt'), 'new')
  assert.throws(() => c.git('show', 'main:first.txt'))
  // Nothing is thrown away. A person can still find it in the clone.
  const kept = execFileSync('git', ['rev-parse', `baag/earlier-1-${accepted.slice(0, 12)}`], {
    cwd: c.folder,
    encoding: 'utf8',
  })
  assert.equal(kept.trim(), accepted)
})
