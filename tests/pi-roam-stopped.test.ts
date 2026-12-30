import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { stop } from '../src/development.ts'
import {
  accepts,
  all,
  between,
  builds,
  container,
  during,
  owner,
  plan,
  pushes,
  resend,
  skip,
  waits,
  whole,
} from './pi-roam.ts'
import { sendNow } from './released.ts'

type Container = Awaited<ReturnType<typeof container>>
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
// The container asks every 30 seconds, and here it does not take that long.
async function quick(t: TestContext) {
  const c = await container(t)
  Object.assign(c.env, { BAAG_OFTEN: '150' })
  return c
}
const stops = (c: Container) =>
  c.change((q) => {
    const { edition, mark } = c.state()
    stop(q, owner, { release: 1, edition, mark })
  })
const blocked = /^R1 is blocked\. Nothing is in development, so end your turn\.\n$/

// Works for a minute, and so does what it has started. Both show in `at` that they are there.
const endless = (at: string) =>
  `(while sleep 0.1; do echo x >> ${at}/child; done) & for i in {1..600}; do echo x >> ${at}/own; sleep 0.1; done`
// Runs the command until both work, and then does something else to the release.
async function ends(
  c: Container,
  at: string,
  args: string[],
  answers: object[],
  act: () => unknown,
  within = 20000,
) {
  const files = ['child', 'own'].map((name) => join(at, name))
  c.plays(answers)
  const command = c.baag(...args)
  for (let i = 0; !files.every((file) => existsSync(file)); i++) {
    assert.ok(i < 800, 'Nothing works')
    await pause(25)
  }
  await act()
  const began = Date.now()
  const said = await command
  assert.ok(Date.now() - began < within, 'It was not ended')
  const sizes = () => files.map((file) => statSync(file).size)
  const before = sizes()
  await pause(500)
  assert.deepEqual(sizes(), before, 'Something still works')
  // No other program was asked.
  assert.deepEqual(JSON.parse(readFileSync(join(c.outside, 'plan.json'), 'utf8')), [])
  return said
}
const records = (c: Container) => {
  const folder = join(c.home, '.baag/runs')
  return readdirSync(folder).map((name) => String(gunzipSync(readFileSync(join(folder, name)))))
}

test('EX2-5 the owner stops a release while the third task is built', { skip }, async (t) => {
  const c = await quick(t)
  const [step, balance, ...rest] = all
  const three = [[step], [balance], rest].map((items, i) => ({
    number: i + 1,
    title: 'T' + (i + 1),
    items,
  }))
  await c.runs(['plan'], [plan(...three)], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag do 3/)
  const { accepted, runs } = c.memory()
  const work = builds(`echo four > app.txt; echo x > left.txt; ${endless('$HOME')}`)
  assert.match(await ends(c, c.outside, ['do'], [work], () => stops(c)), blocked)

  const { tasks, blocks } = c.state()
  assert.deepEqual(
    tasks.map((x) => x.state),
    ['done', 'done', 'working'],
  )
  assert.equal(tasks[1].version, accepted)
  assert.equal(blocks.length, 1)
  assert.equal(c.state().findings.length, 0)
  const now = c.memory()
  assert.equal(now.accepted, accepted)
  assert.deepEqual([now.open.attempts, now.open.findings, now.open.built], [0, [], undefined])
  // It was started, and it has not failed.
  assert.deepEqual([now.runs, now.silent, now.failure], [runs + 1, 0, undefined])
  const release = () =>
    String(execFileSync('git', ['rev-parse', 'refs/heads/baag/release-1'], { cwd: c.folder })).trim()
  assert.equal(release(), accepted)
  assert.equal(c.asked().filter((a) => a.role === 'developer').length, 3)
  assert.ok(records(c).some((text) => text.endsWith('Nothing is in development, so end your turn.')))
  assert.match(await c.baag('do'), blocked)

  c.approve('Other words', 'desk')
  await c.runs(['do'], [], /The tasks are not planned for this release yet\. Run: baag plan/)
  const next = plan({ number: 4, title: 'Rest', items: [...rest, 'desk'] })
  await c.runs(['plan'], [next], /\[done\] T1\n.*\[done\] T2\n[^]*Next: baag do 4/)
  await c.runs(['do'], [builds('echo five > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /^R1\.2 is published/)
  assert.equal(c.git('show', 'main:app.txt'), 'five')
  assert.doesNotMatch(c.git('ls-tree', '--name-only', 'main'), /left/)
})

test('the container notices a stop within a minute by its own interval', { skip }, async (t) => {
  const c = await container(t)
  assert.equal('BAAG_OFTEN' in c.env, false)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  // It works for a minute and a half, so it cannot end by itself in time.
  const work = builds(`${endless('$HOME')}; sleep 30`)
  assert.match(await ends(c, c.outside, ['do'], [work], () => stops(c), 60000), blocked)
})

// A place that the tests of the product can write to, whoever runs them. It is not in the home of
// the keeper, because the keeper closes everything in there to the other users.
function place(t: TestContext) {
  const at = mkdtempSync(join(tmpdir(), 'baag-seen-'))
  t.after(() => rmSync(at, { recursive: true, force: true }))
  chmodSync(at, 0o777)
  return at
}
for (const who of ['tests', 'tester'] as const)
  test(`a release is stopped while the ${who} of a task work`, { skip }, async (t) => {
    const c = await quick(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const at = who === 'tests' ? place(t) : c.outside
    if (who === 'tests') c.settings({ test: endless(at) })
    const checks = who === 'tester' ? [accepts({ run: endless('$HOME') })] : []
    const answers = [builds('echo two > app.txt'), ...checks]
    assert.match(await ends(c, at, ['do'], answers, () => stops(c)), blocked)
    const { open, printed, seen, silent } = c.memory()
    assert.deepEqual([open.attempts, open.findings, printed, silent], [0, [], undefined, 0])
    assert.ok(!seen[1].looked)
    assert.equal(c.state().findings.length, 0)
    assert.equal(c.state().tasks[0].state, 'checking')
    // What waited for its check is given up, and the tech lead plans first.
    c.settings()
    resend(c)
    await c.runs(['do'], [], /not planned for this release yet\. Run: baag plan/)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('grep -q one app.txt && echo two > app.txt'), accepts()], /baag finish/)
  })

for (const who of ['tests', 'tester'] as const)
  test(`a release is stopped while the ${who} of the whole release work`, { skip }, async (t) => {
    const c = await quick(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    const before = c.git('rev-parse', 'main')
    const at = who === 'tests' ? place(t) : c.outside
    if (who === 'tests') c.settings({ test: endless(at) })
    const checks = who === 'tester' ? [accepts({ run: endless('$HOME') })] : []
    assert.match(await ends(c, at, ['finish'], checks, () => stops(c)), blocked)
    assert.equal(c.git('rev-parse', 'main'), before)
    const { wrong, checked, pushed, pushing } = c.memory()
    assert.deepEqual([wrong, checked, pushed, pushing], [undefined, undefined, undefined, undefined])
    assert.equal(c.state().findings.length, 0)
  })

test(
  'a program ends also for another sending, another edition, an implemented release and none at all',
  { skip },
  async (t) => {
    const again = (name: string) =>
      RegExp(
        `^The owner has sent the release again since, and ${name} is in development now\\..*Run: baag status\\n$`,
      )
    const cases: [(c: Container) => void, RegExp][] = [
      // Before the container has asked, so it never sees the block.
      [
        (c) =>
          c.change((q) => {
            const { mark } = c.state()
            stop(q, owner, { release: 1, edition: 1, mark })
            sendNow(q, owner, { release: 1, edition: 1 })
          }),
        again('R1'),
      ],
      [(c) => (stops(c), c.approve('Other words', 'desk')), again('R1\\.2')],
      [(c) => void c.reads({ release: 1 }), /^R1 is implemented\. Nothing is in development/],
      // The studio was put back from a copy that is older than the first approval.
      [
        (c) => c.change((q) => Object.assign(q, { releases: [], development: undefined })),
        /^There is no release\. Nothing is in development/,
      ],
    ]
    await Promise.all(
      cases.map(async ([act, says]) => {
        const c = await quick(t)
        await c.runs(['plan'], [whole], /Next: baag do 1/)
        assert.match(await ends(c, c.outside, ['do'], [builds(endless('$HOME'))], () => act(c)), says)
        assert.equal(c.memory().open.built, undefined)
      }),
    )
  },
)

test('tasks that change do not end a program', { skip }, async (t) => {
  const c = await quick(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const said = await during(c, ['do'], [builds(waits + '; touch "$HOME/finished"')], async () => {
    c.change((q) => {
      const [task] = q.development![1].tasks
      Object.assign(task, { text: 'Other words', rev: (task.rev ?? 0) + 1 })
    })
    await pause(1000)
  })
  assert.match(said, /Task 1 was changed in Baag meanwhile/)
  assert.ok(existsSync(join(c.outside, 'finished')))
})

// Nothing of this is an answer: BAAG is away, does not take the key, answers with something else, or
// never says anything.
const silence = {
  away: { status: 503, text: 'Away' },
  'a refused key': { status: 401, text: '{}' },
  'something else': { status: 200, text: '{"result":{"content":[{"text":"{}"}]}}' },
  nothing: undefined,
}
for (const [name, answer] of Object.entries(silence))
  test(`a developer finishes while BAAG gives no answer: ${name}`, { skip }, async (t) => {
    const c = await quick(t)
    let quiet = false
    let asked = 0
    await between(t, c, async (_, pass) => {
      if (!quiet) return pass()
      asked++
      return answer ?? new Promise(() => {})
    })
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const answers = [builds(waits + '; echo two > app.txt'), accepts()]
    const said = await during(c, ['do'], answers, async () => {
      const memory = JSON.stringify(c.memory())
      quiet = true
      await pause(1500)
      quiet = false
      // One question at a time, and none of them is remembered.
      if (answer) assert.ok(asked > 2, String(asked))
      else assert.equal(asked, 1)
      assert.equal(JSON.stringify(c.memory()), memory)
    })
    assert.match(said, /Next: baag finish/)

    // It is silent again during the last check and stays so. Then nothing is pushed.
    const before = c.git('rev-parse', 'main')
    if (name !== 'a refused key') return
    const ended = await during(c, ['finish'], [accepts({ run: waits })], async () => {
      quiet = true
      await pause(500)
    })
    assert.match(ended, /Baag answered 401/)
    assert.equal(c.git('rev-parse', 'main'), before)
    quiet = false
    await c.runs(['finish'], [], /^R1 is published/)
  })

// Without one of these fields nobody can tell whether the release is still in development with its
// mark, so it is no answer.
test('the first page of a long answer is enough to notice a stop', { skip }, async (t) => {
  const c = await quick(t)
  c.change((q) => {
    const d = q.development![1]
    d.earlier = Array.from({ length: 9000 }, (_, i) => ({
      ...d.sent!,
      time: i + 1,
      mark: 'mark-' + i,
      note: 'Long '.repeat(400),
    }))
  })
  let stopped = false
  let pages = 0
  await between(t, c, async (_, pass, report, called) => {
    if (called.offset && !report) {
      // A question that has begun before the stop takes its 25 seconds.
      pages++
      if (stopped) await pause(40000)
    }
    return pass()
  })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.ok(pages, 'It fits into one answer')
  const act = () => {
    stopped = true
    stops(c)
  }
  assert.match(await ends(c, c.outside, ['do'], [builds(endless('$HOME'))], act, 40000), blocked)
})
test('an incomplete answer of BAAG does not end a program', { skip }, async (t) => {
  const c = await quick(t)
  const cuts: ((now: any) => void)[] = [
    (now) => delete now.sent,
    (now) => delete now.sent.time,
    (now) => delete now.sent.mark,
    (now) => delete now.mark,
    (now) => (delete now.mark, delete now.sent.mark),
    (now) => (now.state = 'unknown'),
    (now) => delete now.release,
    (now) => delete now.edition,
    (now) => delete now.project,
    (now) => delete now.state,
    (now) => (Object.assign(now, { state: 'blocked' }), delete now.release),
  ]
  let cut = undefined as (typeof cuts)[number] | undefined
  let given = 0
  await between(t, c, async (_, pass, report) => {
    const { status, text } = await pass()
    if (!cut || report) return { status, text }
    const answer = JSON.parse(text)
    const [content] = answer.result.content
    const now = JSON.parse(content.text)
    cut(now)
    content.text = JSON.stringify(now)
    given++
    return { status, text: JSON.stringify(answer) }
  })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const answers = [builds(waits + '; echo two > app.txt'), accepts()]
  const said = await during(c, ['do'], answers, async () => {
    for (const next of cuts) {
      const before = given
      cut = next
      // The answer to the second question has come after the first one was read.
      for (let i = 0; given < before + 2 && i < 100; i++) await pause(50)
      assert.ok(given >= before + 2, `It was ended by ${next}`)
    }
    cut = undefined
  })
  assert.match(said, /Next: baag finish/)
  assert.equal(c.asked().filter((a) => a.role === 'developer').length, 1)
})

test('C3-3 a report that arrives after the stop is refused and ends the work', { skip }, async (t) => {
  // The program has finished before the container asks.
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const said = await during(c, ['do'], [builds(waits + '; echo two > app.txt')], async () => stops(c))
  assert.match(said, blocked)
  assert.equal(c.state().tasks[0].state, 'working')
  assert.equal(c.asked().at(-1)!.role, 'developer')
})

test('a push or a command for publishing that has begun runs to its end', { skip }, async (t) => {
  const acts = (c: Container) => async () => {
    stops(c)
    await pause(1000)
  }
  const ready = async () => {
    const c = await quick(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    return c
  }
  const one = await ready()
  // The stop comes between the two, so the command does not start.
  one.settings({ publish: `touch ${one.home}/published` })
  pushes(one, `HOME=${one.outside}; ${waits}; HOME=${one.home} exec $git "$@"`)
  await during(one, ['finish'], [accepts()], acts(one))
  assert.equal(one.git('show', 'main:app.txt'), 'two')
  assert.equal(one.memory().pushed, one.git('rev-parse', 'main'))
  assert.equal(existsSync(join(one.home, 'published')), false)

  const two = await ready()
  two.settings({ publish: `HOME=${two.outside}; ${waits}; touch ${two.home}/published` })
  assert.match(
    await during(two, ['finish'], [accepts()], acts(two)),
    /^R1 is published\. In Baag R1 is blocked now/,
  )
  assert.ok(existsSync(join(two.home, 'published')))
  assert.equal(two.memory().published, two.git('rev-parse', 'main'))
})
