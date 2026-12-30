import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Baag } from '../integrations/pi-roam/plugin/baag.ts'
import { accept, report, stop } from '../src/development.ts'
import { uid } from '../src/graph.ts'
import { apply, publish, ref } from '../src/workflow.ts'
import {
  accepts,
  all,
  between,
  builds,
  container,
  during,
  finds,
  owner,
  plan,
  remember,
  resend,
  settingsOf,
  skip,
  stays,
  waits,
  whole,
} from './pi-roam.ts'

// After a new sending the container goes on only from what BAAG has.

type Container = Awaited<ReturnType<typeof container>>
type Report = {
  op: string
  tasks?: { state?: string }[]
  runs?: { node: string; state: string }[]
  text?: string
}
const stops = (c: Container) =>
  c.change((q) => {
    const { edition, mark, attempt } = c.state()
    stop(q, owner, { release: 1, edition, ...(mark ? { mark } : { attempt }) })
  })
// Something happens once at a report: the owner stops the release just before it arrives, or BAAG
// takes it and the answer gets lost, with every later one of this command.
async function at(t: TestContext, c: Container) {
  let next: { what: 'stop' | 'lose'; when: (r: Report) => boolean | undefined } | undefined
  const lost = { status: 401, text: '{}' }
  let away = false
  await between(t, c, async (_, pass, report) => {
    if (away) return lost
    if (!next || !report || !next.when(report as Report)) return pass()
    const { what } = next
    next = undefined
    if (what === 'stop') stops(c)
    const answer = await pass()
    away = what === 'lose'
    return away ? lost : answer
  })
  return async (
    what: 'stop' | 'lose',
    when: (r: Report) => boolean | undefined,
    args: string[],
    answers: object[],
  ) => {
    next = { what, when }
    await c.runs(args, answers, what === 'stop' ? /^R1 is blocked\./ : /Baag answered 401/)
    assert.equal(next, undefined, 'There was no such report')
    away = false
  }
}
const says = (state: string) => (r: Report) => r.tasks?.some((x) => x.state === state)
const run = (node: string, state: string) => (r: Report) =>
  r.runs?.some((x) => x.node === node && x.state === state)
const finding = (what: string) => (r: Report) => r.op === 'finding' && !!r.text?.startsWith(what)

const one = { number: 1, title: 'One', items: ['step', 'balance'] }
const two = { number: 2, title: 'Two', items: ['refund', 'screen'] }
const texts = (c: Container) => c.state().findings.map((f) => f.text.split('\n')[0])
const prompts = (c: Container, role: string) =>
  c
    .asked()
    .filter((a) => a.role === role)
    .map((a) => a.prompt)
const looks = (c: Container) =>
  c.shown().runs.filter((r) => r.node === 'accept' && r.state === 'done').length
// The owner sends the same edition, or approves the next one.
const ways = { resent: resend, 'the next edition': (c: Container) => c.approve('Cancel by phone') }

for (const who of ['developer', 'tests'] as const)
  test(`the release is stopped while the ${who} finish by themselves`, { skip }, async (t) => {
    const c = await container(t)
    const breaks = await at(t, c)
    await c.runs(['plan'], [plan(one, two)], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
    const { accepted } = c.memory()
    const when = who === 'developer' ? says('checking') : run('check', 'open')
    await breaks('stop', when, ['do'], [builds('echo 2 > two.txt')])
    assert.ok(c.memory().open.built)

    resend(c)
    assert.match(await c.baag('status'), /\[done\] One[^]*Next: baag plan/)
    for (const name of ['do', 'finish'])
      await c.runs([name], [], /not planned for this release yet\. Run: baag plan/)
    assert.deepEqual([c.memory().open, c.memory().accepted], [undefined, accepted])
    await c.runs(['plan'], [plan(two)], /\[done\] One[^]*Next: baag do 2/)
    await c.runs(['do'], [builds('test ! -e two.txt && echo 3 > two.txt'), accepts()], /baag finish/)
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    assert.deepEqual([c.git('show', 'main:one.txt'), c.git('show', 'main:two.txt')], ['1', '3'])
  })

for (const [way, again] of Object.entries(ways)) {
  test(`an acceptance that BAAG has refused does not count: ${way}`, { skip }, async (t) => {
    const c = await container(t)
    const breaks = await at(t, c)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const before = c.memory().accepted
    const answers = [
      builds('echo bad > first.txt'),
      finds('Refund not paid'),
      builds('true', { by: 'claude' }),
      accepts(),
    ]
    await breaks('stop', says('done'), ['do'], answers)
    assert.notEqual(c.memory().accepted, before)

    again(c)
    assert.match(await c.baag('status'), /\[checking\] All[^]*Next: baag plan/)
    const { accepted, authors, open, seen } = c.memory()
    assert.deepEqual([accepted, authors, open], [before, [], undefined])
    assert.match(seen[1].findings[0].text, /^Refund not paid/)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    assert.match(prompts(c, 'techlead').at(-1)!, /All that was sent back so far[^]*Refund not paid/)
    const other = [
      { role: 'developer', by: 'claude', fails: 'Broken pipe' },
      builds('test ! -e first.txt && echo two > app.txt', { by: 'codex' }),
      accepts({ by: 'claude' }),
    ]
    await c.runs(['do'], other, /Next: baag finish/)
    const { prompt } = c.asked().at(-1)!
    assert.doesNotMatch(prompt, /^You check corrections/)
    assert.match(prompt, /What an earlier check has sent back\n\nRefund not paid/)
    // Only one program has written what is there, so the other one checks all of it.
    assert.deepEqual(c.memory().authors, ['codex'])
    await c.runs(['finish'], [accepts({ by: 'claude' })], /^R1.* is published/)
    assert.doesNotMatch(c.git('ls-tree', '--name-only', 'main'), /first/)
  })

  for (const key of ['the same', 'another'])
    test(`an acceptance whose answer was lost counts: ${way}, ${key} connection`, { skip }, async (t) => {
      const c = await container(t)
      const breaks = await at(t, c)
      await c.runs(['plan'], [plan(one, two)], /Next: baag do 1/)
      const answers = [builds('true'), finds('No button'), builds('echo 1 > one.txt'), accepts()]
      await breaks('lose', says('done'), ['do'], answers)
      // Nobody knows it here before the next command.
      const { accepted, authors, open, seen } = c.memory()
      assert.deepEqual([authors, open.author, seen[1].past.length], [[], 'claude', 1])
      stops(c)
      if (key === 'another') c.settings({ key: c.key('work', undefined, 'Another') })
      again(c)
      assert.match(await c.baag('status'), /\[done\] One[^]*Next: baag plan/)
      const now = c.memory()
      assert.deepEqual([now.accepted, now.authors, now.open], [accepted, ['claude'], undefined])
      assert.match(now.seen[1].past.join(), /^No button/)
      stays(c)
      const phone = { number: 3, title: 'Phone', items: ['step'] }
      const next = way === 'resent' ? [two] : [two, phone]
      await c.runs(['plan'], [plan(...next)], /\[done\] One[^]*Next: baag do 2/)
      for (const [i] of next.entries())
        await c.runs(['do'], [builds(`test -e one.txt && echo ${i} > two.txt`), accepts()], /Next:/)
      await c.runs(['finish'], [accepts()], /^R1.* is published/)
      assert.equal(c.git('show', 'main:one.txt'), '1')
    })
}

test('a finding that BAAG has reaches the next tester, whatever changed since', { skip }, async (t) => {
  const c = await container(t)
  const breaks = await at(t, c)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await breaks(
    'lose',
    finding('It loses money'),
    ['do'],
    [builds('true'), finds('It loses money', 'high')],
  )
  const other = new Baag({ ...settingsOf(c), baag: c.origin, key: c.key('work', undefined, 'Another') })
  const { release, edition, mark } = await other.development()
  await other.report({ op: 'tasks', release, edition, mark, tasks: [{ number: 1, note: 'Look at it' }] })
  stops(c)
  resend(c)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  for (const role of ['techlead', 'developer', 'tester'])
    assert.match(prompts(c, role).at(-1)!, /sent back[^]*It loses money/, role)
  assert.deepEqual(texts(c), ['It loses money'])
})

test('work is looked at completely if BAAG no longer keeps a finding', { skip }, async (t) => {
  const c = await container(t)
  const breaks = await at(t, c)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const sentBack = (r: Report) => texts(c).length > 0 && !!says('working')(r)
  await breaks('lose', sentBack, ['do'], [builds('true'), finds('Refund paid twice')])
  assert.deepEqual(texts(c), ['Refund paid twice'])
  // A key can write only 60 times a minute.
  const { edition, mark } = c.state()
  c.change((q) => {
    for (let i = 1; i <= 100; i++) {
      const small = {
        op: 'finding',
        release: 1,
        edition,
        mark,
        task: 1,
        stops: false,
        text: 'Small ' + i,
      }
      accept(q, { ...owner, channel: 'mcp', works: true }, report.parse(small))
    }
  })
  assert.deepEqual([texts(c).length, texts(c)[0], c.state().older?.findings], [100, 'Small 1', 1])
  stops(c)
  resend(c)
  const asked = c.asked().length
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /\[done\] All[^]*Next: baag finish/)
  await c.runs(['finish'], [accepts()], /^R1 is published/)
  // The task and then the whole release get a full look, and neither is a check of corrections.
  const since = c.asked().slice(asked)
  assert.deepEqual(
    since.map((a) => a.role),
    ['techlead', 'developer', 'tester', 'tester'],
  )
  for (const { prompt } of since.filter((a) => a.role === 'tester'))
    assert.match(prompt, /^You check work of someone else[^]*This is the one look at all of it/)
  assert.equal(c.git('show', 'main:app.txt'), 'two')
})

test('the release is stopped between two findings', { skip }, async (t) => {
  const c = await container(t)
  const breaks = await at(t, c)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const finds = [
    ['It loses money', 'high'],
    ['No button', 'medium'],
  ].map(([what, risk]) => ({
    what,
    way: [{ step: 'Every day', rare: false }],
    how: 'Look',
    risk,
    broken: true,
    old: false,
    noted: false,
  }))
  const answer = { accepted: false, careful: true, findings: finds }
  await breaks('stop', finding('No button'), ['do'], [builds('true'), { role: 'tester', answer }])
  assert.deepEqual(texts(c), ['It loses money'])
  resend(c)
  // Its items go to other tasks, and what is known goes along with each of them.
  const step = { number: 2, title: 'Step', items: ['step'] }
  const rest = { number: 3, title: 'Rest', items: all.slice(1) }
  // The tester also called it a high-risk task, which BAAG never heard.
  const planned = await c.runs(['plan'], [plan(step, rest)], /Next: baag do 2/)
  assert.doesNotMatch(planned, /checked twice/)
  for (const next of ['do 3', 'finish']) {
    await c.runs(['do'], [builds(`echo ${next} > app.txt`), accepts()], RegExp('Next: baag ' + next))
    assert.match(c.asked().at(-1)!.prompt, /What an earlier check has sent back\n\nIt loses money/)
  }
  await c.runs(['finish'], [accepts()], /^R1 is published/)
  assert.deepEqual(texts(c), ['It loses money'])
  for (const { prompt } of c.asked().slice(3)) assert.doesNotMatch(prompt, /No button/)
})

for (const marked of [true, false])
  test(`a refused finding is gone ${marked ? 'with' : 'without'} a mark`, { skip }, async (t) => {
    const c = await container(t)
    if (!marked) c.change((q) => delete q.development![1].sent!.mark)
    const breaks = await at(t, c)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await breaks('stop', finding('No button'), ['do'], [builds('true'), finds('No button')])
    assert.match(c.memory().open.findings[0].text, /^No button/)
    const asked = c.asked().length
    resend(c)
    assert.ok(c.state().mark)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    assert.deepEqual(c.state().findings, [])
    for (const { prompt } of c.asked().slice(asked)) assert.doesNotMatch(prompt, /No button/)
  })

test('the tech lead accepts the release again only if BAAG has not heard of it', { skip }, async (t) => {
  const accepted = { role: 'accept', answer: { accepted: true, missing: '', tasks: [] } }
  for (const known of [false, true]) {
    const c = await container(t)
    const breaks = await at(t, c)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    await breaks('stop', known ? run('checkall', 'open') : run('accept', 'done'), ['finish'], [accepted])
    assert.equal(looks(c), known ? 1 : 0)
    assert.equal(!!c.memory().approved, known)
    resend(c)
    await c.runs(['plan'], [plan()], /Next: baag finish/)
    await c.runs(['finish'], [...(known ? [] : [accepted]), accepts()], /^R1 is published/)
    assert.equal(looks(c), 1)
  }
})

test('an acceptance of the tech lead counts only for its edition', { skip }, async (t) => {
  const accepted = { role: 'accept', answer: { accepted: true, missing: '', tasks: [] } }
  const c = await container(t)
  const breaks = await at(t, c)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await breaks('stop', run('checkall', 'open'), ['finish'], [accepted])
  // The container knows that BAAG has the acceptance.
  assert.ok(c.memory().approved)
  // Nothing has to be built for it, so the code stays the same.
  c.approve('Source', 'step', { source: 'Talk with the bank' })
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  await c.runs(['finish'], [accepted, accepts()], /^R1\.2 is published/)
  assert.equal(prompts(c, 'accept').length, 2)
})

test('the tech lead may accept the release once more after an interruption', { skip }, async (t) => {
  const accepted = { role: 'accept', answer: { accepted: true, missing: '', tasks: [] } }
  const c = await container(t)
  const breaks = await at(t, c)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await breaks('lose', run('accept', 'done'), ['finish'], [accepted])
  // BAAG has the acceptance, and the container does not know it.
  assert.equal(looks(c), 1)
  assert.equal(c.memory().approved, undefined)
  const { runs } = c.memory()
  await c.runs(['finish'], [accepted, accepts()], /^R1 is published/)
  assert.equal(looks(c), 2)
  // The look is a start like every other one, and the check is the second.
  assert.equal(c.memory().runs, runs + 2)
  assert.equal(c.git('show', 'main:app.txt'), 'two')
})

// Both numbers of the starts, as the container keeps them.
const starts = (c: Container) => [c.memory().runs, c.memory().silent]

for (const [before, node] of ['planning', 'build', 'check', 'accept', 'checkall'].entries())
  test(`a program that the stop kept from starting does not count: ${node}`, { skip }, async (t) => {
    const c = await container(t)
    const breaks = await at(t, c)
    const accepted = { role: 'accept', answer: { accepted: true, missing: '', tasks: [] } }
    // The commands up to this program, with an answer for each one that starts before it.
    const developer = builds('echo two > app.txt')
    if (before > 0) await c.runs(['plan'], [whole], /Next: baag do 1/)
    if (before > 2) await c.runs(['do'], [developer, accepts()], /Next: baag finish/)
    const [name, answers] = {
      planning: ['plan', []],
      build: ['do', []],
      check: ['do', [developer]],
      accept: ['finish', []],
      checkall: ['finish', [accepted]],
    }[node] as [string, object[]]
    await breaks('stop', run(node, 'open'), [name], answers)
    const counted = () => starts(c).map((n) => n ?? 0)
    assert.deepEqual(counted(), [before, 0])
    resend(c)
    assert.match(await c.baag('status'), /Next: baag plan/)
    assert.deepEqual(counted(), [before, 0])
    await c.runs(['plan'], [before > 2 ? plan() : whole], /Next: baag/)
    assert.deepEqual(counted(), [before + 1, 0])
    assert.equal(c.asked().length, before + 1)
  })

test('a tester that never started does not use up the last start', { skip }, async (t) => {
  const c = await container(t)
  const breaks = await at(t, c)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  remember(c, { runs: 38 })
  await breaks('stop', run('check', 'open'), ['do'], [builds('echo two > app.txt')])
  assert.deepEqual(starts(c), [39, 0])
  resend(c)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.deepEqual(starts(c), [40, 0])
  // This was the 40th start, and the limit is what it was.
  await c.runs(['do'], [], /already started 40 times/)
})

test('a program counts once if the answer to the report before it was lost', { skip }, async (t) => {
  const c = await container(t)
  const breaks = await at(t, c)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await breaks('lose', run('check', 'open'), ['do'], [builds('echo two > app.txt')])
  assert.deepEqual(starts(c), [2, 0])
  await c.runs(['do'], [accepts()], /Next: baag finish/)
  assert.deepEqual(starts(c), [3, 0])
  assert.deepEqual(
    c.asked().map((a) => a.role),
    ['techlead', 'developer', 'tester'],
  )
})

test('a program whose files cannot be prepared does not count', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  remember(c, { runs: 39 })
  const env: NodeJS.ProcessEnv = c.env
  env.TMPDIR = join(c.home, 'nowhere')
  await c.runs(['do'], [], /ENOENT.*mkdtemp/)
  assert.deepEqual(starts(c), [39, 0])
  assert.equal(c.asked().length, 1)
  delete env.TMPDIR
  // The last start is still there, and it is the last one.
  await c.runs(['do'], [builds('echo two > app.txt')], /already started 40 times/)
  assert.deepEqual(starts(c), [40, 0])
})

test('a program that fails after it was started counts in both numbers', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const fails = ['claude', 'codex'].map((by) => ({ role: 'developer', by, fails: 'It broke' }))
  await c.runs(['do'], fails, /No program could do the step/)
  assert.deepEqual(starts(c), [3, 2])
})

test('a program whose folder cannot be handed over does not count', { skip }, async (t) => {
  const c = await container(t)
  writeFileSync(join(c.home, 'bin/chown'), '#!/bin/sh\necho no owner >&2\nexit 1\n', { mode: 0o755 })
  const file = join(import.meta.dirname, '../integrations/pi-roam/plugin/programs.ts')
  const code = `const { ask } = await import(${JSON.stringify(file)})
    let starts = 0
    const p = { program: 'claude', model: 'some', effort: 'high' }
    const result = await ask(p, '', {}, ${JSON.stringify(c.home)}, 1, () => starts++)
    console.log(JSON.stringify({ ...result, starts }))`
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...c.env, BAAG_USERS: '54321,54322' },
    encoding: 'utf8',
  })
  const { failed, starts } = JSON.parse(out)
  assert.match(failed, /no owner/)
  assert.equal(starts, 0)
})

for (const why of ['stopped', 'refused three times'] as const)
  test(`the next plan does not look at the files of a task that was ${why}`, { skip }, async (t) => {
    const c = await container(t)
    const breaks = await at(t, c)
    await c.runs(['plan'], [plan(one, two)], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
    const ignores = builds('echo public/ > .gitignore')
    if (why === 'stopped') {
      await breaks('stop', says('checking'), ['do'], [ignores])
      resend(c)
    } else {
      const again = [builds('true'), finds('No')]
      await c.runs(['do'], [ignores, finds('No'), ...again, ...again], /not accepted 3 times/)
    }
    await c.runs(['plan'], [plan(two)], /\[done\] One[^]*Next: baag do 2/)
    await c.runs(['do'], [builds('test ! -e .gitignore && echo 2 > two.txt'), accepts()], /baag finish/)
    await c.runs(['finish'], [accepts()], /^R1 is published/)
  })

test('a finding of a task without items stays with this task', { skip }, async (t) => {
  const c = await container(t)
  const breaks = await at(t, c)
  const both = plan({ number: 1, title: 'Together', items: [] }, { number: 2, title: 'All', items: all })
  await c.runs(['plan'], [both], /Next: baag do 1/)
  await breaks(
    'stop',
    (r) => texts(c).length > 0 && says('working')(r),
    ['do'],
    [builds('true'), finds('It loses money', 'high')],
  )
  resend(c)
  await c.runs(['plan'], [both], /Next: baag do 1/)
  assert.match(prompts(c, 'techlead').at(-1)!, /All that was sent back so far[^]*It loses money/)
  // Another task is done first, and that corrects nothing here.
  await c.runs(['do', '2'], [builds('echo 2 > two.txt'), accepts()], /Next: baag do 1/)
  for (const role of ['developer', 'tester'])
    assert.doesNotMatch(prompts(c, role).at(-1)!, /It loses money/, role)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  for (const role of ['developer', 'tester'])
    assert.match(prompts(c, role).at(-1)!, /sent back[^]*It loses money/, role)
  stays(c)
})

// A plan can give items of a task to others and keep its number for the rest. What is accepted or
// refused there says nothing about these items.
for (const way of ['resent', 'refused three times'] as const)
  test(`a finding goes with an item that moves to another task: ${way}`, { skip }, async (t) => {
    const c = await container(t)
    const breaks = await at(t, c)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const lost = [builds('true'), finds('Refund is paid twice', 'high')]
    if (way === 'resent') {
      await breaks('lose', finding('Refund is paid twice'), ['do'], lost)
      stops(c)
      resend(c)
    } else await c.runs(['do'], [...lost, ...lost, ...lost], /not accepted 3 times/)
    await c.runs(['plan'], [plan(one, two)], /Next: baag do 1/)
    const first = [builds('true'), finds('No button'), builds('echo 1 > one.txt'), accepts()]
    await c.runs(['do'], first, /Next: baag do 2/)
    await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
    assert.match(prompts(c, 'developer').at(-1)!, /sent back[^]*Refund is paid twice/)
    const { prompt } = c.asked().at(-1)!
    assert.match(prompt, /What an earlier check has sent back\n\nRefund is paid twice/)
    // The whole history of the other task goes along, also what was found after they had parted.
    assert.match(prompt, /What an earlier check has sent back[^]*No button/)
    stays(c)
  })

// An ID can be a name that every object in JavaScript already has something under.
const adds = (c: Container, id: string) =>
  c.change((q) => {
    const base = q.releases.length
    apply(q, { op: 'branch', name: 'Next', base }, owner)
    const { graph } = q.branches.at(-1)!.versions.at(-1)!
    const item = { ...graph.find((n) => n.id === 'balance')!, id, title: 'Voucher' }
    const branch = ref(q.branches.at(-1)!)
    apply(q, { op: 'save', branch, items: [item], remove: [], note: 'Voucher' }, owner)
    apply(q, { op: 'build', name: 'V', base, branches: [ref(q.branches.at(-1)!)] }, owner)
    publish(q, q.candidates.at(-1)!, owner, uid(), Date.now())
  })
for (const id of ['constructor', '__proto__']) {
  const had = { ...one, items: [...one.items, id] }
  const gets = { ...two, items: [...two.items, id] }
  for (const way of ['resent', 'refused three times'] as const)
    test(`a finding goes with the item ${id} to another task: ${way}`, { skip }, async (t) => {
      const c = await container(t)
      const breaks = await at(t, c)
      adds(c, id)
      await c.runs(['plan'], [plan(had, two)], /Next: baag do 1/)
      const lost = [builds('true'), finds('Voucher is paid twice', 'high')]
      if (way === 'resent') {
        await breaks('lose', finding('Voucher is paid twice'), ['do'], lost)
        stops(c)
        resend(c, 2)
      } else await c.runs(['do'], [...lost, ...lost, ...lost], /not accepted 3 times/)
      await c.runs(['plan'], [plan(one, gets)], /Next: baag do 1/)
      // No check of task 1 takes away what is known about the item, also not the last one in a
      // command of its own.
      const out = { role: 'developer', by: 'claude', fails: 'Please sign in' }
      const first = [builds('true'), finds('No button'), out, { ...out, by: 'codex' }]
      await c.runs(['do'], first, /sign in/)
      const kept = () => {
        const { items, past } = c.memory().seen[1]
        assert.ok(items.includes(id))
        assert.match(past[0], /^Voucher is paid twice/)
      }
      kept()
      await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
      kept()
      await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
      const [developer, tester] = c.asked().slice(-2)
      assert.deepEqual([developer.role, tester.role], ['developer', 'tester'])
      assert.match(developer.prompt, /sent back[^]*Voucher is paid twice/)
      assert.match(tester.prompt, /What an earlier check has sent back\n\nVoucher is paid twice/)
      assert.match(tester.prompt, /What an earlier check has sent back[^]*No button/)
      for (const { prompt } of [developer, tester]) assert.doesNotMatch(prompt, /undefined/)
      stays(c)
    })

  test(`a finding goes with the item ${id} from a task that is dropped`, { skip }, async (t) => {
    const c = await container(t)
    const breaks = await at(t, c)
    adds(c, id)
    await c.runs(['plan'], [plan({ ...one, items: [...all, id] })], /Next: baag do 1/)
    const lost = [builds('true'), finds('Voucher is paid twice', 'high')]
    await breaks('lose', finding('Voucher is paid twice'), ['do'], lost)
    stops(c)
    resend(c, 2)
    await c.runs(
      ['plan'],
      [plan({ ...two, items: [id] }, { ...two, number: 3, items: all })],
      /baag do 2/,
    )
    // It goes along with each item that task 1 had.
    const { items, past } = c.memory().seen[1]
    assert.deepEqual(items.toSorted(), [...all, id].sort())
    assert.deepEqual(
      past.map((text: string) => text.split('\n')[0]),
      ['Voucher is paid twice'],
    )
    await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag do 3/)
    const [developer, tester] = c.asked().slice(-2)
    assert.match(developer.prompt, /sent back[^]*Voucher is paid twice/)
    assert.match(tester.prompt, /What an earlier check has sent back\n\nVoucher is paid twice/)
    for (const { prompt } of [developer, tester]) assert.doesNotMatch(prompt, /undefined/)
  })
}

test('a finding goes with an item that somebody else gives to another task', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const out = { role: 'developer', by: 'claude', fails: 'Please sign in' }
  const none = [out, { ...out, by: 'codex' }]
  await c.runs(['do'], [builds('true'), finds('Refund is paid twice', 'high'), ...none], /sign in/)
  const other = new Baag({ ...settingsOf(c), key: c.key('work', undefined, 'Another') })
  const { release, edition, mark } = await other.development()
  const tasks = [
    { number: 1, items: one.items },
    { ...two, text: 'Do it', state: 'planned' },
  ]
  await other.report({ op: 'tasks', release, edition, mark, tasks })
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
  // Task 1 had the item, so what was sent back in it stays there too.
  assert.match(c.asked().at(-1)!.prompt, /What an earlier check has sent back\n\nRefund is paid twice/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  assert.match(c.asked().at(-1)!.prompt, /What an earlier check has sent back\n\nRefund is paid twice/)
})

// All that was sent back in a task goes along with each item that it had, also what was found after
// an item had left.
const rest = { number: 1, title: 'Balance', items: ['balance'] }
const gone = { number: 2, title: 'Refund', items: ['refund', 'screen', 'step'] }
const twice = [builds('true'), finds('Refund paid twice', 'high')]
const signedOut = ['claude', 'codex'].map((by) => ({ role: 'developer', by, fails: 'Please sign in' }))
const sentBeforeIn = (prompt: string) => {
  assert.doesNotMatch(prompt, /undefined/)
  const [, all = ''] = prompt.split('What an earlier check has sent back')
  const [before] = all.split('\n## ')
  return ['Refund paid twice', 'Balance button missing'].filter((x) => before.includes(x))
}
const sentBefore = (c: Container) => {
  const { role, prompt } = c.asked().at(-1)!
  assert.equal(role, 'tester')
  return sentBeforeIn(prompt)
}
const split = async (c: Container) => {
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [...twice, ...twice, ...twice], /not accepted 3 times/)
  await c.runs(['plan'], [plan(rest, gone)], /Next: baag do 1/)
}
for (const [way, sends] of Object.entries(ways)) {
  for (const stored of ['with its items', 'by an earlier BAAG'])
    test(
      `the whole history of a task goes with an item that left it: ${way}, ${stored}`,
      { skip },
      async (t) => {
        const c = await container(t)
        await split(c)
        const first = [
          builds('true'),
          finds('Balance button missing'),
          builds('echo 1 > one.txt'),
          accepts(),
        ]
        await c.runs(['do'], first, /Next: baag do 2/)
        if (stored === 'by an earlier BAAG')
          c.change((q) => q.development![1].findings!.forEach((f) => delete f.items))
        stops(c)
        sends(c)
        await c.runs(['plan'], [plan(gone)], /Next: baag do 2/)
        // The history of the task that had the item stays whole.
        assert.match(prompts(c, 'techlead').at(-1)!, /Refund paid twice[^]*Balance button missing/)
        await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
        assert.match(prompts(c, 'developer').at(-1)!, /Refund paid twice[^]*Balance button missing/)
        assert.deepEqual(sentBefore(c), ['Refund paid twice', 'Balance button missing'])
        stays(c)
      },
    )

  test(`each item of a dropped task takes its whole history: ${way}`, { skip }, async (t) => {
    const c = await container(t)
    await split(c)
    await c.runs(['do'], [builds('true'), finds('Balance button missing'), ...signedOut], /sign in/)
    stops(c)
    sends(c)
    await c.runs(['plan'], [plan(gone, { ...rest, number: 3 })], /Next: baag do 2/)
    await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag do 3/)
    assert.deepEqual(sentBefore(c), ['Refund paid twice', 'Balance button missing'])
    await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
    assert.deepEqual(sentBefore(c), ['Refund paid twice', 'Balance button missing'])
    stays(c)
  })
}

// A plan after the new sending can also give a task an item that it did not have before, and the next
// one takes it out again.
for (const [way, sends] of Object.entries(ways))
  for (const stored of ['with its items', 'by an earlier BAAG'])
    test(
      `what goes with an item that a task only gets after the sending: ${way}, ${stored}`,
      { skip },
      async (t) => {
        const c = await container(t)
        await c.runs(['plan'], [plan(rest, gone)], /Next: baag do 1/)
        const missing = [builds('true'), finds('Balance button missing')]
        await c.runs(['do'], [...missing, ...missing, ...missing], /not accepted 3 times/)
        if (stored === 'by an earlier BAAG')
          c.change((q) => q.development![1].findings!.forEach((f) => delete f.items))
        stops(c)
        sends(c)
        await c.runs(['plan'], [plan(whole.answer.tasks[0])], /Next: baag do 1/)
        const { answer } = builds('true')
        const stuck = { role: 'developer', answer: { ...answer, done: false, answer: 'Too much' } }
        await c.runs(['do'], [stuck], /Task 1 is not done/)
        await c.runs(['plan'], [plan(rest, { ...gone, number: 3 })], /Next: baag do 1/)
        // Task 1 reads all that was found under its own number.
        await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 3/)
        assert.deepEqual(sentBefore(c), ['Balance button missing'])
        await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
        assert.deepEqual(sentBefore(c), ['Balance button missing'])
        assert.match(prompts(c, 'developer').at(-1)!, /sent back[^]*Balance button missing/)
        stays(c)
      },
    )

// Another executor can have worked on the release, so the container has never seen that a task had an
// item. BAAG has noted it with the finding.
for (const [way, sends] of Object.entries(ways))
  for (const to of ['at once', 'after the task had it again'])
    test(
      `a finding goes with an item that another executor took out of the task: ${way}, ${to}`,
      { skip },
      async (t) => {
        const c = await container(t)
        const other = new Baag({ ...settingsOf(c), key: c.key('work', undefined, 'Another') })
        const { release, edition, mark } = await other.development()
        const says = (report: object) => other.report({ release, edition, mark, ...report })
        const task = { ...rest, text: 'Do it', state: 'planned' }
        await says({ op: 'tasks', tasks: [{ ...task, items: ['refund', 'balance'] }] })
        await says({ op: 'finding', task: 1, text: 'Refund paid twice' })
        await says({ op: 'tasks', tasks: [{ number: 1, items: rest.items }] })
        await says({ op: 'finding', task: 1, text: 'Balance button missing' })
        assert.deepEqual(
          (await other.development()).findings!.map((f) => f.items),
          [['refund', 'balance'], ['balance']],
        )
        stops(c)
        sends(c)
        if (to !== 'at once') {
          await c.runs(['plan'], [plan(whole.answer.tasks[0])], /Next: baag do 1/)
          const { answer } = builds('true')
          const stuck = { role: 'developer', answer: { ...answer, done: false, answer: 'Too much' } }
          await c.runs(['do'], [stuck], /Task 1 is not done/)
        }
        await c.runs(['plan'], [plan(rest, { ...gone, number: 3 })], /Next: baag do 1/)
        // A check of task 1 says nothing about the item that has left it.
        const first = [builds('true'), finds('No button'), builds('echo 1 > one.txt'), accepts()]
        await c.runs(['do'], first, /Next: baag do 3/)
        await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
        assert.deepEqual(sentBefore(c), ['Refund paid twice', 'Balance button missing'])
        assert.match(c.asked().at(-1)!.prompt, /What an earlier check has sent back[^]*No button/)
        assert.match(prompts(c, 'developer').at(-1)!, /Refund paid twice[^]*Balance button missing/)
        stays(c)
      },
    )

// The tech lead divides task 1, with and without a new sending after that.
const second = { number: 2, title: 'Refund', items: ['refund', 'screen'] }
const third = { number: 3, title: 'Refund by phone', items: ['refund', 'balance', 'step'] }
for (const [way, sends] of Object.entries({ 'without a sending': undefined, ...ways })) {
  // Once task 2 is accepted, task 3 still has the refund to build.
  test(`a finding goes with an item to both tasks that have it: ${way}`, { skip }, async (t) => {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [...twice, ...twice, ...twice], /not accepted 3 times/)
    await c.runs(['plan'], [plan(second, third)], /Next: baag do 2/)
    if (!sends) {
      // An earlier container under development kept findings by item, which counts for nothing now.
      const { seen } = c.memory()
      remember(c, { seen: { ...seen, 1: { ...seen[1], left: { '': [], refund: [] } } } })
    }
    await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag do 3/)
    assert.deepEqual(sentBefore(c), ['Refund paid twice'])
    assert.ok(c.memory().seen[1].items.includes('refund'))
    if (sends) {
      stops(c)
      sends(c)
      await c.runs(['plan'], [plan(third)], /Next: baag do 3/)
    }
    await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
    assert.deepEqual(sentBefore(c), ['Refund paid twice'])
    assert.match(prompts(c, 'developer').at(-1)!, /sent back[^]*Refund paid twice/)
    stays(c)
  })

  test(`a finding goes with an item to another task and back: ${way}`, { skip }, async (t) => {
    const c = await container(t)
    await split(c)
    const { answer } = builds('true')
    const stuck = { role: 'developer', answer: { ...answer, done: false, answer: 'Too much' } }
    const missing = [builds('true'), finds('Balance button missing')]
    await c.runs(['do'], [...missing, stuck], /Task 1 is not done/)
    if (sends) {
      stops(c)
      sends(c)
    }
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
    assert.deepEqual(sentBefore(c), ['Refund paid twice', 'Balance button missing'])
    stays(c)
  })
}

test('the rest of a divided task is accepted without a new sending', { skip }, async (t) => {
  const c = await container(t)
  await split(c)
  // Its first look begins with all that was sent back. So does the one after another developer has
  // begun it anew from the accepted work.
  const missing = [builds('true'), finds('Balance button missing')]
  await c.runs(['do'], [...missing, ...signedOut], /sign in/)
  assert.deepEqual(sentBeforeIn(prompts(c, 'tester').at(-1)!), ['Refund paid twice'])
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
  assert.deepEqual(sentBefore(c), ['Refund paid twice', 'Balance button missing'])
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  assert.deepEqual(sentBefore(c), ['Refund paid twice', 'Balance button missing'])
  stays(c)
})

test('a finding that is too long for BAAG is there once', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const long = 'Refund paid twice ' + 'and again '.repeat(450)
  const first = [builds('true'), finds(long), builds('echo 1 > one.txt'), accepts()]
  await c.runs(['do'], first, /Next: baag finish/)
  assert.ok(c.state().findings[0].text.endsWith('…'))
  assert.equal(c.memory().seen[1].past.length, 1)
})

test('a check of corrections gets only what is not corrected yet', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [...twice, builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  assert.match(c.asked().at(-1)!.prompt, /^You check corrections/)
  assert.deepEqual(sentBefore(c), ['Refund paid twice'])
  stays(c)
  const d = await container(t)
  await d.runs(['plan'], [whole], /Next: baag do 1/)
  const other = [builds('true'), finds('Balance button missing', 'high', { again: false })]
  await d.runs(['do'], [...twice, ...other, builds('echo 1 > one.txt'), accepts()], /baag finish/)
  assert.deepEqual(sentBefore(d), ['Balance button missing'])
})

test('a finding stays with an item that somebody else takes out of a task', { skip }, async (t) => {
  const c = await container(t)
  await split(c)
  const other = new Baag({ ...settingsOf(c), key: c.key('work', undefined, 'Another') })
  const { release, edition, mark } = await other.development()
  const tasks = [{ number: 2, items: ['screen', 'step'] }]
  await other.report({ op: 'tasks', release, edition, mark, tasks })
  // Nobody has the refund while task 1 is accepted, and it is not built yet.
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Task 1 is accepted/)
  await c.runs(['plan'], [plan({ ...gone, number: 3 })], /Next: baag do 3/)
  await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
  assert.deepEqual(sentBefore(c), ['Refund paid twice'])
  stays(c)
})

test('a finding goes with an item that is done since', { skip }, async (t) => {
  const c = await container(t)
  await split(c)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  stops(c)
  c.approve('Cancel by phone')
  await c.runs(['plan'], [plan({ ...gone, number: 3 })], /Next: baag do 3/)
  await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
  assert.deepEqual(sentBefore(c), ['Refund paid twice'])
  stays(c)
})

// Task 1 has built the refund before the finding, also as it was before the owner changed it.
for (const [way, sends] of Object.entries({
  'without a sending': undefined,
  'in the same edition': undefined,
  ...ways,
}))
  test(`an earlier done task does not correct a later finding: ${way}`, { skip }, async (t) => {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
    const same = way === 'in the same edition'
    if (!same) {
      stops(c)
      c.approve('Refund by phone', 'refund')
    }
    await c.runs(['plan'], [plan({ ...whole.answer.tasks[0], number: 2 })], /Next: baag do 2/)
    await c.runs(['do'], [...twice, ...twice, ...twice], /not accepted 3 times/)
    const others = { number: 2, title: 'Rest', items: ['step', 'balance', 'screen'] }
    const refund = { number: 3, title: 'Refund', items: ['refund'] }
    await c.runs(['plan'], [plan(others, refund)], /Next: baag do 2/)
    const other = new Baag({ ...settingsOf(c), key: c.key('work', undefined, 'Another') })
    const { release, edition, mark } = await other.development()
    const tasks = [{ number: 3, items: [] }]
    await other.report({ op: 'tasks', release, edition, mark, tasks })
    assert.deepEqual((await other.development()).uncovered, same ? [] : ['refund'])
    await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Task 2 is accepted/)
    if (sends) {
      stops(c)
      if (way === 'resent') resend(c, 2)
      else sends(c)
    }
    // The next edition has also changed the step.
    const last = { ...refund, number: 4, items: ['refund', 'step'] }
    await c.runs(['plan'], [plan(last)], /Next: baag do 4/)
    await c.runs(['do'], [builds('echo 4 > four.txt'), accepts()], /Next: baag finish/)
    assert.deepEqual(sentBefore(c), ['Refund paid twice'])
    assert.match(prompts(c, 'developer').at(-1)!, /sent back[^]*Refund paid twice/)
    stays(c)
  })

// Task 2 has built all items of task 1, and task 3 is not needed any more. Nobody can know whether that
// has corrected everything.
for (const [way, sends] of Object.entries({ 'without a sending': undefined, ...ways }))
  test(
    `the history of a built item does not end with its last open task: ${way}`,
    { skip },
    async (t) => {
      const c = await container(t)
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      await c.runs(['do'], [...twice, ...twice, ...twice], /not accepted 3 times/)
      const refund = { number: 3, title: 'Refund', items: ['refund'] }
      const both = plan({ ...whole.answer.tasks[0], number: 2 }, refund)
      await c.runs(['plan'], [both], /Next: baag do 2/)
      await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag do 3/)
      await c.runs(['plan'], [plan()], /Next: baag finish/)
      assert.deepEqual(c.memory().seen[1].items.toSorted(), all.toSorted())
      stays(c)
      if (sends) {
        stops(c)
        sends(c)
      }
      await c.runs(['plan'], [plan({ ...gone, number: 4 })], /Next: baag do 4/)
      const again = [builds('true'), finds('Balance button missing')]
      await c.runs(['do'], [...again, ...again, ...again], /not accepted 3 times/)
      for (const role of ['developer', 'tester'])
        assert.match(prompts(c, role)[4], /sent back[^]*Refund paid twice/, role)
      // The refusals of the dropped task count too, unless the owner has sent the release again.
      assert.equal(c.memory().ask, sends ? undefined : true)
    },
  )

test('what is built and what is not both keep the history after a new sending', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [...twice, ...twice, ...twice], /not accepted 3 times/)
  const step = { number: 2, title: 'Step', items: ['step'] }
  const refund = { number: 3, title: 'Refund', items: ['balance', 'refund', 'screen'] }
  await c.runs(['plan'], [plan(step, refund)], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag do 3/)
  stops(c)
  resend(c)
  // Task 2 has built the step, and the refund is still open.
  await c.runs(['plan'], [plan({ ...step, number: 4 }, refund)], /Next: baag do 3/)
  await c.runs(['do', '4'], [builds('echo 4 > four.txt'), accepts()], /Next: baag do 3/)
  assert.deepEqual(sentBefore(c), ['Refund paid twice'])
  await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
  assert.deepEqual(sentBefore(c), ['Refund paid twice'])
  stays(c)
})

// Whatever somebody writes about a task that is done says nothing about a finding.
for (const edit of ['its note', 'its items'] as const)
  test(`an edit of a done task corrects no finding: ${edit}`, { skip }, async (t) => {
    const c = await container(t)
    const others = { number: 1, title: 'Rest', items: ['step', 'balance', 'screen'] }
    const refund = { number: 2, title: 'Refund', items: ['refund'] }
    const note = edit === 'its note'
    await c.runs(['plan'], [note ? whole : plan(others, refund)], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Task 1 is accepted/)
    if (note) {
      stops(c)
      c.approve('Refund by phone', 'refund')
      await c.runs(['plan'], [plan(refund)], /Next: baag do 2/)
    }
    await c.runs(['do'], [...twice, ...signedOut], /sign in/)
    const other = new Baag({ ...settingsOf(c), key: c.key('work', undefined, 'Another') })
    const { release, edition, mark } = await other.development()
    const done = { number: 1, ...(note ? { note: 'Looked at it' } : { items: all }) }
    const tasks = [{ number: 2, state: 'dropped' }, done]
    await other.report({ op: 'tasks', release, edition, mark, tasks })
    assert.deepEqual((await other.development()).uncovered, ['refund'])
    stops(c)
    resend(c, edition)
    await c.runs(['plan'], [plan({ ...refund, number: 3 })], /Next: baag do 3/)
    await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
    assert.deepEqual(sentBefore(c), ['Refund paid twice'])
    assert.match(prompts(c, 'developer').at(-1)!, /sent back[^]*Refund paid twice/)
    stays(c)
  })

for (const [way, sends] of Object.entries(ways))
  test(`what was sent back in two done tasks goes with their items: ${way}`, { skip }, async (t) => {
    const c = await container(t)
    await split(c)
    await c.runs(['do', '2'], [builds('echo 2 > two.txt'), accepts()], /Next: baag do 1/)
    const first = [builds('true'), finds('Balance button missing'), builds('echo 1 > one.txt'), accepts()]
    await c.runs(['do'], first, /Next: baag finish/)
    stays(c)
    stops(c)
    sends(c)
    await c.baag('status')
    stays(c)
    await c.runs(['plan'], [plan({ ...gone, number: 3 })], /Next: baag do 3/)
    await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
    assert.deepEqual(sentBefore(c), ['Refund paid twice', 'Balance button missing'])
    assert.match(prompts(c, 'developer').at(-1)!, /Refund paid twice[^]*Balance button missing/)
  })

// Somebody else with a connection of their own.
const another = async (c: Container) => {
  const other = new Baag({ ...settingsOf(c), key: c.key('work', undefined, 'Another') })
  const { release, edition, mark } = await other.development()
  return (report: object) => other.report({ release, edition, mark, ...report })
}
const refunds = (number: number) => ({ number, title: 'Refund', items: ['refund'] })

// Task 1 has built the refund, and task 2 is refused for it and dropped.
for (const way of Object.keys(ways))
  for (const edit of ['nothing', 'its note', 'its version'])
    test(
      `a finding of a dropped task is not lost, whatever the done one says: ${way}, ${edit}`,
      { skip },
      async (t) => {
        const c = await container(t)
        await c.runs(['plan'], [whole], /Next: baag do 1/)
        await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
        await c.runs(['plan'], [plan(refunds(2))], /Next: baag do 2/)
        await c.runs(['do'], [...twice, ...signedOut], /sign in/)
        const says = await another(c)
        await says({ op: 'tasks', tasks: [{ number: 2, state: 'dropped' }] })
        const { version } = c.state().tasks[0]
        if (edit === 'its note') await says({ op: 'tasks', tasks: [{ number: 1, note: 'Looked at it' }] })
        if (edit === 'its version')
          await says({ op: 'tasks', tasks: [{ number: 1, state: 'done', note: 'Again', version }] })
        stops(c)
        if (way === 'resent') resend(c)
        else c.approve('Refund by phone', 'refund')
        await c.runs(['plan'], [plan(refunds(3))], /Next: baag do 3/)
        await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
        assert.deepEqual(sentBefore(c), ['Refund paid twice'])
        assert.match(prompts(c, 'developer').at(-1)!, /sent back[^]*Refund paid twice/)
        stays(c)
      },
    )

test('a finding about a done task goes with an item that it still has', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const missing = [builds('true'), finds('Balance button missing')]
  await c.runs(['do'], [...missing, builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  const says = await another(c)
  await says({ op: 'finding', task: 1, text: 'Refund paid twice' })
  stops(c)
  resend(c)
  await c.runs(['plan'], [plan(refunds(2))], /\[done\] All[^]*Next: baag do 2/)
  // The first look gets all of it, and the check of the correction only what is not corrected yet.
  const wrong = [builds('true'), finds('No confirmation')]
  await c.runs(['do'], [...wrong, builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  const [, look, check] = prompts(c, 'tester').slice(-3)
  assert.deepEqual(sentBeforeIn(look), ['Refund paid twice', 'Balance button missing'])
  assert.match(check, /^You check corrections[^]*What an earlier check has sent back\n\nNo confirmation/)
  assert.deepEqual(sentBeforeIn(check), [])
  assert.match(prompts(c, 'developer').at(-1)!, /Balance button missing[^]*Refund paid twice/)
  stays(c)
})

for (const careful of [false, true])
  for (const by of ['this container', 'an earlier container'])
    test(
      `a done task that is opened again gets a full look: ${careful ? 'high-risk' : 'usual'}, ${by}`,
      { skip },
      async (t) => {
        const c = await container(t)
        await c.runs(['plan'], [plan({ ...whole.answer.tasks[0], careful })], /Next: baag do 1/)
        const full = careful ? [accepts(), accepts()] : [accepts()]
        const corrected = [builds('echo 1 > one.txt'), accepts(), ...(careful ? [accepts()] : [])]
        await c.runs(['do'], [...twice, ...corrected], /Next: baag finish/)
        stays(c)
        if (by === 'an earlier container') {
          // It left the entry of a done task as the last check had it, if an item was not built yet.
          const { seen, accepted: at } = c.memory()
          remember(c, { seen: { 1: { ...seen[1], looked: careful ? 2 : 1, at, findings: [] } } })
        }
        const says = await another(c)
        await says({ op: 'tasks', tasks: [{ number: 1, state: 'planned' }] })
        const before = prompts(c, 'tester').length
        await c.runs(['do'], [builds('echo 2 > two.txt'), ...full], /Next: baag finish/)
        const looked = prompts(c, 'tester').slice(before)
        for (const prompt of looked) assert.doesNotMatch(prompt, /^You check corrections/)
        assert.deepEqual(looked.map(sentBeforeIn), [['Refund paid twice'], ...(careful ? [[]] : [])])
        stays(c)
      },
    )

for (const [way, sends] of Object.entries({ 'without a sending': undefined, ...ways }))
  test(`a task without an item in common reads nothing of the others: ${way}`, { skip }, async (t) => {
    const c = await container(t)
    const others = { number: 2, title: 'Rest', items: ['step', 'balance', 'screen'] }
    await c.runs(['plan'], [plan(refunds(1), others)], /Next: baag do 1/)
    await c.runs(['do'], [...twice, builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
    if (sends) {
      stops(c)
      sends(c)
      await c.runs(['plan'], [plan(others)], /Next: baag do 2/)
    }
    await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
    for (const role of ['developer', 'tester'])
      assert.doesNotMatch(prompts(c, role).at(-1)!, /\n## [^\n]*sent back|Refund paid twice/, role)
  })

const noTester = { role: 'tester', by: 'codex', fails: 'Please sign in' }
// Nobody sends the release again here. Whatever BAAG says of a task belongs to its history at once.
test('an item that a done task had only for a while keeps its history', { skip }, async (t) => {
  const c = await container(t)
  const tasks = [
    { ...rest, number: 1 },
    refunds(2),
    refunds(3),
    { ...gone, number: 4, items: ['step', 'screen'] },
  ]
  await c.runs(['plan'], [plan(...tasks)], /Next: baag do 1/)
  const missing = [builds('true'), finds('Balance button missing')]
  await c.runs(['do'], [...missing, builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
  const says = await another(c)
  const has = (...items: string[]) => says({ op: 'tasks', tasks: [{ number: 1, items }] })
  await has('balance', 'refund')
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /baag plan|baag do 3/)
  assert.deepEqual(sentBefore(c), ['Balance button missing'])
  await has('balance')
  await c.runs(['do', '3'], [builds('echo 3 > three.txt'), accepts()], /Next: baag/)
  assert.deepEqual(sentBefore(c), ['Balance button missing'])
  assert.match(prompts(c, 'developer').at(-1)!, /sent back[^]*Balance button missing/)
  // An item that it never had brings nothing along.
  await c.runs(['do', '4'], [builds('echo 4 > four.txt'), accepts()], /Next: baag/)
  for (const role of ['developer', 'tester'])
    assert.doesNotMatch(prompts(c, role).at(-1)!, /\n## [^\n]*sent back|Balance button missing/, role)
  stays(c)
})

for (const before of ['nothing', 'a finding'])
  test(
    `a finding by somebody else about a done task goes on at once: ${before} before`,
    { skip },
    async (t) => {
      const c = await container(t)
      const others = { number: 3, title: 'Rest', items: ['step', 'balance', 'screen'] }
      await c.runs(['plan'], [plan(refunds(1), refunds(2), others)], /Next: baag do 1/)
      const missing = before === 'nothing' ? [] : [builds('true'), finds('Balance button missing')]
      await c.runs(['do'], [...missing, builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
      const says = await another(c)
      await says({ op: 'finding', task: 1, text: 'Refund paid twice' })
      await says({ op: 'finding', task: 1, text: 'A rare case', stops: false })
      const wrong = [builds('true'), finds('No confirmation')]
      await c.runs(['do'], [...wrong, builds('echo 2 > two.txt'), accepts()], /Next: baag do 3/)
      const [look, check] = prompts(c, 'tester').slice(-2)
      const known = ['Refund paid twice', ...(missing.length ? ['Balance button missing'] : [])]
      assert.deepEqual(sentBeforeIn(look), known)
      assert.deepEqual(sentBeforeIn(check), [])
      for (const prompt of prompts(c, 'developer').slice(-2)) {
        // Each text is there once, also what this container has reported itself.
        for (const text of known) assert.equal(prompt.split(text).length, 2, text)
        assert.doesNotMatch(prompt, /A rare case/)
      }
      assert.doesNotMatch(look, /A rare case/)
      stays(c)
    },
  )

test(
  'a finding by somebody else about the task under way reaches its next check',
  { skip },
  async (t) => {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(
      ['do'],
      [builds('true'), finds('Balance button missing'), builds('echo 1 > one.txt'), noTester],
      /sign in/,
    )
    const says = await another(c)
    await says({ op: 'finding', task: 1, text: 'Refund paid twice' })
    await c.runs(['do'], [accepts()], /Next: baag finish/)
    assert.match(c.asked().at(-1)!.prompt, /^You check corrections/)
    assert.deepEqual(sentBefore(c), ['Refund paid twice', 'Balance button missing'])
    stays(c)
  },
)

for (const tries of [1, 3])
  test(
    `an edit of a refused task keeps its findings for the next full look: ${tries}`,
    { skip },
    async (t) => {
      const c = await container(t)
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      const refused = Array.from({ length: tries }, () => twice).flat()
      await c.runs(
        ['do'],
        [...refused, ...(tries < 3 ? [builds('true'), noTester] : [])],
        /sign in|not accepted 3 times/,
      )
      const says = await another(c)
      await says({ op: 'tasks', tasks: [{ number: 1, title: 'All of it' }] })
      await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
      assert.doesNotMatch(c.asked().at(-1)!.prompt, /^You check corrections/)
      assert.deepEqual(sentBefore(c), ['Refund paid twice'])
      assert.match(prompts(c, 'developer').at(-1)!, /sent back[^]*Refund paid twice/)
      stays(c)
    },
  )

test('another developer who takes over gets a full look with the whole history', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const [out] = signedOut
  const other = { ...builds('echo 1 > one.txt'), by: 'codex' }
  // The refund is corrected, and then the other program begins the task anew.
  const first = [
    ...twice,
    builds('echo 0 > zero.txt'),
    finds('Balance button missing', 'high', { again: false }),
  ]
  await c.runs(['do'], [...first, out, other, { ...accepts(), by: 'claude' }], /Next: baag finish/)
  assert.deepEqual(sentBefore(c), ['Refund paid twice', 'Balance button missing'])
  stays(c)
})

for (const by of ['the tech lead', 'somebody else'])
  test(`the history goes with an item that ${by} gave to a task not begun since`, { skip }, async (t) => {
    const c = await container(t)
    const screen = { number: 2, title: 'Screen', items: ['screen', 'step'] }
    const refund = { number: 3, title: 'Refund', items: ['refund'] }
    const missing = [builds('true'), finds('Balance button missing')]
    const wrong = [builds('true'), finds('No screen')]
    await c.runs(['plan'], [plan(rest, screen, refund)], /Next: baag do 1/)
    await c.runs(['do'], [...missing, ...missing, ...missing], /not accepted 3 times/)
    const both = { ...rest, items: ['balance', 'refund'] }
    const lead = by === 'the tech lead'
    await c.runs(['plan'], [lead ? plan(both, screen) : plan(rest, screen, refund)], /baag do 1/)
    await c.runs(['do', '2'], [...wrong, ...wrong, ...wrong], /not accepted 3 times/)
    if (!lead) {
      const other = new Baag({ ...settingsOf(c), key: c.key('work', undefined, 'Another') })
      const { release, edition, mark } = await other.development()
      const tasks = [
        { number: 1, items: both.items },
        { number: 3, state: 'dropped' },
      ]
      await other.report({ op: 'tasks', release, edition, mark, tasks })
    }
    await c.runs(['plan'], [plan(rest, screen, { ...refund, number: 4 })], /Next: baag do 1/)
    assert.deepEqual(c.memory().seen[1].items.toSorted(), ['balance', 'refund'])
    await c.runs(['do', '4'], [builds('echo 4 > four.txt'), accepts()], /Task 4 is accepted/)
    assert.deepEqual(sentBefore(c), ['Balance button missing'])
    assert.match(prompts(c, 'developer').at(-1)!, /sent back[^]*Balance button missing/)
  })

for (const [way, sends] of Object.entries({ 'without a sending': undefined, ...ways }))
  test(`the first look at a task gets each finding once: ${way}`, { skip }, async (t) => {
    const c = await container(t)
    // The findings of several reports overlap, and the developer has named a cause.
    const names = ['Refund paid twice', 'Balance button missing\nIt was there', 'Screen is empty']
    const some = (...found: string[]) => {
      const { answer, ...tester } = finds('', 'high')
      const findings = found.map((what) => ({ ...answer.findings[0], what }))
      return { ...tester, answer: { ...answer, findings } }
    }
    const { answer } = builds('true')
    const causes = [{ finding: names[0], cause: 'No lock', rule: 'Once', covers: 'All' }]
    const corrects = { role: 'developer', run: 'true', answer: { ...answer, causes } }
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const refused = [builds('true'), some(names[0], names[1]), corrects, some(names[0])]
    await c.runs(['do'], [...refused, builds('true'), some(names[1], names[2])], /not accepted 3 times/)
    if (sends) {
      stops(c)
      sends(c)
    }
    await c.runs(['plan'], [plan({ ...whole.answer.tasks[0], number: 2 })], /Next: baag do 2/)
    await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
    const [, before] = c.asked().at(-1)!.prompt.split('What an earlier check has sent back')
    const lines = before.split('\n')
    const count = (line: string) => lines.filter((l) => l === line).length
    assert.deepEqual(names.join('\n').split('\n').map(count), [1, 1, 1, 1])
    // Each one still has its way and how to see it.
    assert.deepEqual(['  How a user gets there: Every day', '  How to see it: Look'].map(count), [3, 3])
    assert.equal(before.includes('Named before as the cause'), !sends)
    // The developer reads the whole history.
    const [, history] = prompts(c, 'developer').at(-1)!.split('All that was sent back so far')
    assert.equal(history.split(names[0]).length - 1 - Number(!sends), 2)
    stays(c)
  })

// Only the same words are the same finding, not words that are a part of others.
for (const by of ['somebody else', 'a tester'])
  test(
    `a finding inside the words of an earlier one is a finding of its own: by ${by}`,
    { skip },
    async (t) => {
      const c = await container(t)
      const others = { number: 4, title: 'Rest', items: ['step', 'balance', 'screen'] }
      await c.runs(['plan'], [plan(refunds(1), refunds(2), refunds(3), others)], /Next: baag do 1/)
      const corrected = (what: string, n: number) => [
        ...[builds('true'), finds(what)],
        ...[builds(`echo ${n} > ${n}.txt`), accepts()],
      ]
      await c.runs(['do'], corrected('Unpaid orders disappear', 1), /Next: baag do 2/)
      if (by === 'somebody else') {
        const says = await another(c)
        await says({ op: 'finding', task: 1, text: 'paid orders disappear' })
        await says({ op: 'finding', task: 1, text: 'Unpaid orders…' })
        await c.runs(['do'], [builds('echo 2 > 2.txt'), accepts()], /Next: baag do 3/)
      } else await c.runs(['do'], corrected('paid orders disappear', 2), /Next: baag do 3/)
      await c.runs(['do'], [builds('echo 3 > 3.txt'), accepts()], /Next: baag do 4/)
      for (const role of ['developer', 'tester']) {
        const lines = prompts(c, role).at(-1)!.split('\n')
        const said =
          by === 'somebody else' ? ['paid orders disappear', 'Unpaid orders…'] : ['paid orders disappear']
        for (const text of ['Unpaid orders disappear', ...said])
          assert.equal(
            lines.filter((l) => l.replace(/^\d+\. /, '') === text).length,
            1,
            `${role}: ${text}`,
          )
      }
      stays(c)
    },
  )

// BAAG cuts the spaces around a finding, and the container the end of a long one.
for (const [what, text] of Object.entries({
  long: 'Refund paid twice ' + 'x'.repeat(5000),
  'with spaces': ' Refund paid twice',
}))
  test(`the container knows its own finding again: ${what}`, { skip }, async (t) => {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const wrong = [builds('true'), finds(text, 'medium', { how: 'Look ' })]
    await c.runs(['do'], [...wrong, builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
    const { past, findings } = c.memory().seen[1]
    assert.deepEqual([past.length, findings.length], [1, 1])
    assert.equal(prompts(c, 'developer').at(-1)!.split('Refund paid twice').length, 3)
    assert.equal(prompts(c, 'tester').at(-1)!.split('Refund paid twice').length, 2)
  })

// Task 1 has a finding about the balance, and it has the refund only while a program works.
for (const when of ['a plan', 'a plan that ends later', 'the acceptance'])
  test(`an item that a done task had only during ${when} keeps its history`, { skip }, async (t) => {
    const c = await container(t)
    // How often the container asks while a program works.
    Object.assign(c.env, { BAAG_OFTEN: '150' })
    const accept = when === 'the acceptance'
    const first = accept ? { ...whole.answer.tasks[0], items: ['balance'] } : { ...rest, number: 1 }
    const others = { number: 9, title: 'Rest', items: ['step', 'refund', 'screen'] }
    await c.runs(
      ['plan'],
      [
        accept
          ? plan(first, others)
          : plan(first, refunds(9), { ...gone, number: 8, items: ['step', 'screen'] }),
      ],
      /Next: baag do 1/,
    )
    const missing = [builds('true'), finds('Balance button missing')]
    await c.runs(['do'], [...missing, builds('echo 1 > one.txt'), accepts()], /Next: baag do/)
    if (accept) await c.runs(['do'], [builds('echo 9 > nine.txt'), accepts()], /Next: baag finish/)
    const says = await another(c)
    const has = (...items: string[]) => says({ op: 'tasks', tasks: [{ number: 1, items }] })
    const next = plan(refunds(2), { ...gone, number: 8, items: ['step', 'screen'] })
    if (accept) {
      const look = { role: 'accept', run: waits, answer: { accepted: true, missing: '', tasks: [] } }
      const said = await during(c, ['finish'], [look], async () => {
        await has('balance', 'refund')
      })
      assert.match(said, /changed in Baag during the check/)
    } else {
      const said = await during(c, ['plan'], [{ ...next, run: waits }], async () => {
        await has('balance', 'refund')
        if (when === 'a plan') return
        // The container asks while the program works.
        await new Promise((done) => setTimeout(done, 1500))
        await has('balance')
      })
      if (when === 'a plan') assert.match(said, /changed in Baag while the tech lead planned/)
    }
    await has('balance')
    assert.deepEqual(c.memory().seen[1].items.toSorted(), ['balance', 'refund'])
    await c.runs(['plan'], [accept ? plan(refunds(2)) : next], /Next: baag do/)
    await c.runs(['do', '2'], [builds('echo 2 > two.txt'), accepts()], /Task 2 is accepted/)
    assert.deepEqual(sentBefore(c), ['Balance button missing'])
    assert.match(prompts(c, 'developer').at(-1)!, /sent back[^]*Balance button missing/)
  })

test('the tech lead accepts the release with the history of all tasks', { skip }, async (t) => {
  const c = await container(t)
  const others = { number: 2, title: 'Rest', items: ['step', 'balance', 'screen'] }
  await c.runs(['plan'], [plan(refunds(1), others)], /Next: baag do 1/)
  await c.runs(['do'], [...twice, builds('echo 1 > one.txt'), accepts()], /Next: baag do 2/)
  const missing = [builds('true'), finds('Balance button missing')]
  await c.runs(['do'], [...missing, builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  const tasks = [{ text: 'Do it', after: [], careful: false, ...refunds(3) }]
  const lacks = { role: 'accept', answer: { accepted: false, missing: 'No test of the refund', tasks } }
  await c.runs(['finish'], [lacks], /Next: baag do 3/)
  const history = /All that was sent back so far[^]*Refund paid twice[^]*Balance button missing/
  assert.match(prompts(c, 'accept').at(-1)!, history)
  await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
  assert.deepEqual(sentBefore(c), ['Refund paid twice'])
  const accepted = { role: 'accept', answer: { accepted: true, missing: '', tasks: [] } }
  await c.runs(['finish'], [accepted, accepts()], /^R1 is published/)
  assert.match(prompts(c, 'accept').at(-1)!, history)
  assert.match(prompts(c, 'accept').at(-1)!, /No test of the refund/)
})

// An earlier container wrote the author and the acceptance before BAAG had the report, and it did
// not say so.
for (const first of [[], ['codex'], ['claude'], ['claude', 'codex'], ['codex', 'claude']])
  test(
    `an author from an earlier container counts only with a task that is done: ${first.join(', ') || 'nobody'}`,
    {
      skip,
    },
    async (t) => {
      const c = await container(t)
      const breaks = await at(t, c)
      const by = (name: string) => [
        ...(name === 'codex' ? [{ role: 'developer', by: 'claude', fails: 'Broken pipe' }] : []),
        builds(`echo ${name} >> app.txt`, { by: name }),
        accepts({ by: name === 'codex' ? 'claude' : 'codex' }),
      ]
      const last = first.length + 1
      const tasks = all
        .slice(0, last)
        .map((x, i) => ({ number: i + 1, title: x, items: i ? [x] : [x, ...all.slice(last)] }))
      await c.runs(['plan'], [plan(...tasks)], /Next: baag do 1/)
      for (const [i, name] of first.entries())
        await c.runs(['do'], by(name), RegExp('Next: baag do ' + (i + 2)))
      await breaks('stop', says('done'), ['do'], by('claude'))
      remember(c, { authors: [...new Set([...first, 'claude'])], confirmed: undefined })
      resend(c)
      await c.runs(['plan'], [plan(tasks.at(-1)!)], RegExp('Next: baag do ' + last))
      assert.deepEqual(c.memory().authors, first)
      await c.runs(['do'], by('codex'), /Next: baag finish/)
      assert.deepEqual(c.memory().authors, [...new Set([...first, 'codex'])])
      // Codex comes first, unless it has written all of it.
      const checker = first.includes('claude') ? 'codex' : 'claude'
      await c.runs(['finish'], [accepts({ by: checker })], /^R1 is published/)
    },
  )

test('an acceptance of the release by an earlier container', { skip }, async (t) => {
  for (const again of ['resent', 'resent before the update', 'the same mark']) {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    // This is what it had, whether BAAG knew it or not.
    const signedOut = { role: 'tester', by: 'codex', fails: 'Please sign in' }
    await c.runs(['finish'], [signedOut], /Please sign in/)
    assert.ok(c.memory().approved)
    assert.equal(looks(c), 1)
    remember(c, { confirmed: undefined })
    if (again !== 'the same mark') {
      stops(c)
      resend(c)
    }
    if (again === 'resent before the update') {
      const { approved } = c.memory()
      await c.baag('status')
      remember(c, { approved, confirmed: undefined })
    }
    if (again !== 'the same mark') await c.runs(['plan'], [plan()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    assert.equal(looks(c), again === 'the same mark' ? 1 : 2, again)
  }
})

test('the status names the edition that was implemented before', { skip }, async (t) => {
  const c = await container(t)
  assert.match(await c.baag('status'), /^R1 of Shop, the first release\n/)
  c.approve('Cancel at once')
  assert.ok(c.reads({ release: 1, edition: 2 }))
  c.approve('Cancel by phone')
  assert.match(await c.baag('status'), /^R2 of Shop, after R1\.2\n/)
  c.approve('Cancel by letter')
  assert.match(await c.baag('status'), /^R2\.2 of Shop, after R1\.2\n/)
  // An earlier BAAG says only the number.
  await between(t, c, async (_, pass) => {
    const { status, text } = await pass()
    return { status, text: text.replace(/\\"sinceName\\":\\"R1\.2\\",/, '') }
  })
  assert.match(await c.baag('status'), /^R2\.2 of Shop, after R1\n/)
})

test('what an earlier BAAG or container does not say stays as it is', { skip }, async (t) => {
  const c = await container(t)
  // This BAAG has no list of findings.
  await between(t, c, async (_, pass) => {
    const { status, text } = await pass()
    const answer = JSON.parse(text)
    const content = answer.result?.content?.[0]
    if (!content?.text.startsWith('{')) return { status, text }
    content.text = JSON.stringify({ ...JSON.parse(content.text), findings: undefined })
    return { status, text: JSON.stringify(answer) }
  })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const signedOut = { role: 'tester', by: 'codex', fails: 'Please sign in' }
  await c.runs(
    ['do'],
    [builds('true'), finds('No button'), builds('echo 2 > two.txt'), signedOut],
    /sign in/,
  )
  // An earlier container kept an acceptance without what was there before.
  const { open, seen } = c.memory()
  remember(c, { accepted: open.built, open: { ...open, passed: { careful: false } } })
  stops(c)
  resend(c)
  assert.match(await c.baag('status'), /Next: baag plan/)
  const now = c.memory()
  assert.deepEqual([now.accepted, now.open], [open.built, undefined])
  assert.deepEqual([now.seen[1].findings, now.seen[1].past], [seen[1].findings, seen[1].past])
})
