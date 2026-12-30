import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, renameSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Baag, waitingWords } from '../integrations/pi-roam/plugin/baag.ts'
import { tries } from '../integrations/pi-roam/plugin/flow.ts'
import {
  accepts,
  builds,
  container,
  finds,
  plan,
  pushes,
  remember,
  resend,
  settingsOf,
  skip,
  somebody,
  whole,
} from './pi-roam.ts'

type Container = Awaited<ReturnType<typeof container>>

// Another connection for work with the same rights writes tasks of the release.
async function writes(c: Container, ...tasks: object[]) {
  const baag = new Baag({ ...settingsOf(c), baag: c.origin, key: c.key('work') })
  const { release, edition, mark } = await baag.development()
  await baag.report({ op: 'tasks', release, edition, mark, tasks })
}
// A program that waits until the test lets it go on, and what the test does meanwhile.
const waits =
  'touch "$HOME/waits"; for i in {1..400}; do [ -e "$HOME/go" ] && break; sleep 0.05; done; rm -f "$HOME/waits" "$HOME/go"'
async function during(c: Container, args: string[], answers: object[], act: () => Promise<void>) {
  c.plays(answers)
  const command = c.baag(...args)
  for (let i = 0; !existsSync(join(c.outside, 'waits')); i++) {
    assert.ok(i < 800, 'No program waits')
    await new Promise((done) => setTimeout(done, 25))
  }
  await act()
  writeFileSync(join(c.outside, 'go'), '')
  return command
}
// Everything that a finished release has to have in its branch.
function whatIsDone(c: Container) {
  const history = c.git('rev-list', 'main').split('\n')
  for (const t of c.state().tasks) {
    assert.equal(t.state, 'done', t.title)
    assert.ok(history.includes(t.version!), t.title + ' is done, but its commit is not published')
  }
}
const app = (c: Container) => c.git('show', 'main:app.txt')
const next = { number: 2, title: 'Next', text: 'Change two to three', items: ['step'], state: 'planned' }
async function first(t: TestContext) {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  return c
}
// The server of the product takes no push until somebody has corrected it.
function closed(c: Container) {
  const hook = join(c.remote, 'hooks/pre-receive')
  writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  return () => rmSync(hook)
}

test('what was accepted after a refused push is in the published release', { skip }, async (t) => {
  for (const task of [{ number: 1, state: 'planned' }, next]) {
    const c = await first(t)
    const opens = closed(c)
    await c.runs(['finish'], [accepts()], /git push to main was refused/)
    opens()
    // Nobody has planned it here, because it was written in Baag.
    await writes(c, task)
    await c.runs(['finish'], [], /Not every task is done/)
    await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    assert.equal(app(c), 'three')
    whatIsDone(c)
  }
})

test('new work never gets lost behind a push that has arrived', { skip }, async (t) => {
  // The product is not published yet, because the command for it has failed.
  {
    const c = await first(t)
    c.settings({ publish: 'grep -q three app.txt' })
    await c.runs(['finish'], [accepts()], /Publishing failed/)
    assert.equal(app(c), 'two')
    await writes(c, next)
    await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    assert.equal(app(c), 'three')
    whatIsDone(c)
  }
  // The product can name it at any moment, so more work needs a mark of its own.
  const c = await first(t)
  await c.runs(['finish'], [accepts()], /^R1 is published/)
  const { mark } = c.state()
  await writes(c, next)
  for (const command of ['do', 'plan'])
    await c.runs([command], [], /R1 is already published[^]*run: baag block "what is missing"/)
  assert.equal(c.state().tasks[1].state, 'planned')
  assert.match(await c.baag('status'), /Next: R1 is already published/)
  assert.match(await c.baag('block', 'Three is missing'), /R1 is blocked/)
  resend(c)
  await c.runs(['plan'], [plan({ ...next, state: undefined })], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /^R1 is published/)
  assert.equal(app(c), 'three')
  whatIsDone(c)
  const named = JSON.parse(c.git('show', 'main:public/version.json'))
  assert.equal(named.mark, c.state().mark)
  assert.notEqual(named.mark, mark)
})

test('a check is repeated for other settings and only for those', { skip }, async (t) => {
  const c = await first(t)
  const opens = closed(c)
  await c.runs(['finish'], [accepts()], /git push to main was refused/)
  const { commit } = c.memory().checked
  // Neither the time for a program nor another try changes what was checked.
  c.settings({ minutes: 80 })
  await c.runs(['finish'], [], /git push to main was refused/)
  assert.equal(c.memory().checked.commit, commit)
  // The person asks for more from now on, and this work does not have it.
  c.settings({ test: 'grep -q three app.txt' })
  const before = c.git('rev-parse', 'main')
  opens()
  await c.runs(['finish'], [], /The tests of the product failed/)
  assert.equal(c.git('rev-parse', 'main'), before)
  await c.runs(['plan'], [plan({ number: 2, title: 'Three', items: ['step'] })], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /^R1 is published/)
  whatIsDone(c)

  const other = await first(t)
  const free = closed(other)
  await other.runs(['finish'], [accepts()], /git push to main was refused/)
  free()
  other.settings({ spec: 'doc/spec' })
  await other.runs(['finish'], [accepts()], /^R1 is published/)
  assert.ok(other.git('show', 'main:doc/spec/R1.json').includes('"graph"'))
})

test('a commit whose check does not say what it rests on is checked again', { skip }, async (t) => {
  const c = await first(t)
  const opens = closed(c)
  await c.runs(['finish'], [accepts()], /git push to main was refused/)
  opens()
  // As an earlier container has written it.
  const { basis: _, ...checked } = c.memory().checked
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...c.memory(), checked }))
  await c.runs(['finish'], [accepts()], /^R1 is published/)
})

// What stands between the container and Baag. `act` can answer in the place of Baag, or change its
// answer.
type Task = { number: number; state?: string; rev?: number }
type Report = { op: string; tasks?: Task[]; runs?: { node: string; state: string }[] }
async function between(
  t: TestContext,
  c: Container,
  act: (
    tasks: Task[],
    pass: () => Promise<{ status: number; text: string }>,
    report?: Report,
  ) => Promise<{
    status: number
    text: string
  }>,
  more: object = {},
) {
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    const called = body && JSON.parse(body)
    const headers = Object.fromEntries(
      Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length'].includes(k)),
    ) as Record<string, string>
    const report = called?.params?.arguments?.report as Report | undefined
    const pass = async () => {
      const r = await fetch(c.origin + req.url, { method: req.method, headers, ...(body && { body }) })
      return { status: r.status, text: await r.text() }
    }
    const { status, text } = await act(report?.tasks ?? [], pass, report)
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(text)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => server.close())
  c.settings({ ...more, baag: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })
}
// A Baag from before the changes of a task were counted.
const earlier = (t: TestContext, c: Container) =>
  between(t, c, async (tasks, pass) => {
    if (tasks.some((x) => 'rev' in x))
      return { status: 200, text: JSON.stringify({ error: { message: 'Unrecognized key: "rev"' } }) }
    const { status, text } = await pass()
    return { status, text: text.replaceAll(/,?\\"rev\\":\d+/g, '') }
  })
// Baag writes the report about this state, but the command ends before it hears the answer.
async function breaksAt(t: TestContext, c: Container, state: string) {
  let breaks = true
  await between(t, c, async (tasks, pass) => {
    const answer = await pass()
    if (!breaks || !tasks.some((x) => x.state === state)) return answer
    breaks = false
    return { status: 401, text: '{}' }
  })
}

for (const old of [false, true])
  test(
    `a task that changes during its check is not done${old ? ', also with an earlier Baag' : ''}`,
    { skip },
    async (t) => {
      const c = await container(t)
      if (old) await earlier(t, c)
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      const accepted = c.memory().accepted
      const [seen] = (await new Baag(settingsOf(c)).development()).tasks
      assert.equal(seen.rev, old ? undefined : 1)
      const wants = (number: string) =>
        writes(c, { number: 1, text: 'Change it to ' + number, state: 'planned' })
      const work = [builds('echo two > app.txt'), accepts({ run: waits })]
      const said = await during(c, ['do'], work, () => wants('three'))
      assert.match(said, /Task 1 was changed in Baag meanwhile[^]*Next: baag do 1/)
      assert.deepEqual([c.state().tasks[0].state, c.memory().accepted], ['planned', accepted])
      // While it is built, it is the same.
      const builds2 = [builds(waits + '; echo three > app.txt')]
      assert.match(await during(c, ['do'], builds2, () => wants('four')), /Task 1 was changed in Baag/)
      // Now it begins from the start, with the present words and nothing of the earlier work.
      const clean = 'grep -q one app.txt && echo four > app.txt'
      await c.runs(['do'], [builds(clean), accepts()], /Next: baag finish/)
      for (const { prompt } of c.asked().slice(-2)) assert.match(prompt, /Change it to four/)
      await c.runs(['finish'], [accepts()], /^R1 is published/)
      assert.equal(app(c), 'four')
      whatIsDone(c)
    },
  )

test('work for a task that is dropped, opened again or careful now', { skip }, async (t) => {
  const c = await container(t)
  const two = plan({ number: 1, title: 'All', items: ['step', 'balance', 'refund', 'screen'] }, next)
  await c.runs(['plan'], [two], /Next: baag do 1/)
  const { accepted } = c.memory()
  const tries = (run: string) => [builds(run), accepts({ run: waits })]
  // What was built for it does not get into the release with the next task.
  const drops = () => writes(c, { number: 1, state: 'dropped' })
  const dropped = await during(c, ['do'], tries('echo two > app.txt'), drops)
  assert.match(dropped, /Task 1 was changed[^]*Next: baag plan/)
  assert.equal(c.memory().accepted, accepted)
  assert.equal(c.memory().open, undefined)
  // The same words, but somebody wants to have it done once more.
  await writes(c, { number: 1, state: 'planned' })
  const again = () => writes(c, { number: 1, state: 'planned' })
  assert.match(await during(c, ['do', '1'], tries('echo two > app.txt'), again), /Task 1 was changed/)
  // Somebody else sees that it is careful, so one look is not enough.
  const careful = () => writes(c, { number: 1, careful: true })
  const looks = [...tries('echo two > app.txt'), accepts(), accepts()]
  assert.match(await during(c, ['do'], looks, careful), /Task 1 is accepted/)
  assert.equal(c.state().tasks[0].careful, true)
})

test('a task that changes between two commands is begun anew', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const three = [1, 2, 3].flatMap((n) => [builds(`echo ${n} > app.txt`), finds('Wrong ' + n)])
  await c.runs(['do'], three, /was not accepted 3 times/)
  // Asking again changes nothing.
  await c.runs(['do'], [], /was not accepted 3 times/)
  await writes(c, { number: 1, text: 'Do less' })
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  // The command ended before Baag has heard that the task is done, and then it was changed.
  const memory = c.memory()
  const { accepted } = memory
  const before = c.git('rev-parse', 'main')
  await writes(c, { number: 1, state: 'planned', text: 'Do more' })
  const open = { task: 1, rev: 1, attempts: 0, findings: [], passed: { careful: false, before } }
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...memory, open }))
  await c.runs(['finish'], [], /Not every task is done/)
  assert.equal(c.state().tasks[0].state, 'planned')
  assert.notEqual(c.memory().accepted, accepted)
  assert.equal(c.memory().accepted, before)
})

test('tasks that change during the last check are not published over', { skip }, async (t) => {
  const c = await first(t)
  const before = c.git('rev-parse', 'main')
  // Progress and findings are no change of the plan.
  const baag = new Baag({ ...settingsOf(c), key: c.key('work') })
  const { mark } = c.state()
  const says = async () => {
    await baag.report({ op: 'finding', release: 1, edition: 1, mark, text: 'Small', stops: false })
    await writes(c, { number: 1, note: 'Looks good' })
  }
  const adds = async () => {
    await says()
    await writes(c, next)
  }
  const said = await during(c, ['finish'], [accepts({ run: waits })], adds)
  assert.match(said, /The tasks of R1 were changed in Baag[^]*Next: baag do 2/)
  assert.equal(c.git('rev-parse', 'main'), before)
  await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
  assert.match(await during(c, ['finish'], [accepts({ run: waits })], says), /^R1 is published/)
  assert.equal(app(c), 'three')
  whatIsDone(c)
})

test('a plan does not write over what others have written meanwhile', { skip }, async (t) => {
  const c = await container(t)
  const mine = () => writes(c, { ...next, number: 1, title: 'Of somebody else' })
  const said = await during(c, ['plan'], [{ ...whole, run: waits }], mine)
  assert.match(said, /The tasks were changed in Baag while the tech lead planned/)
  assert.equal(c.state().tasks[0].title, 'Of somebody else')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.match(c.asked().at(-1)!.prompt, /Of somebody else/)
})

test('a report whose answer was lost is no change by somebody else', { skip }, async (t) => {
  // What was accepted stays accepted, and nobody builds it again.
  for (const next of ['finish', 'status']) {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await breaksAt(t, c, 'done')
    c.plays([builds('echo two > app.txt'), accepts()])
    await c.baag('do')
    const [task] = c.state().tasks
    assert.equal(task.state, 'done')
    assert.ok(c.memory().open.telling)
    if (next === 'status') assert.match(await c.baag('status'), /1. \[done\]/)
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    assert.deepEqual([c.state().tasks[0].version, c.state().tasks[0].rev], [task.version, task.rev])
    assert.equal(c.memory().open, undefined)
    whatIsDone(c)
  }
  // The same if the container has got another connection since, which Baag tells apart.
  {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await breaksAt(t, c, 'done')
    c.plays([builds('echo two > app.txt'), accepts()])
    await c.baag('do')
    c.settings({ key: c.key('work', undefined, 'Another') })
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    whatIsDone(c)
  }
  // Somebody opens it again before the next command. It is built on what was accepted.
  {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await breaksAt(t, c, 'done')
    c.plays([builds('echo two > app.txt'), accepts()])
    await c.baag('do')
    await writes(c, { number: 1, state: 'planned', text: 'Change two to three' })
    const run = 'grep -q two app.txt && echo three > app.txt'
    await c.runs(['do'], [builds(run), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    assert.equal(app(c), 'three')
    whatIsDone(c)
  }
  // Refused three times is refused three times.
  {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await breaksAt(t, c, 'planned')
    c.plays([1, 2, 3].flatMap((n) => [builds(`echo ${n} > app.txt`), finds('Wrong ' + n)]))
    await c.baag('do')
    await c.runs(['do'], [], /was not accepted 3 times/)
  }
  // The same if the developer could not do it.
  {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await breaksAt(t, c, 'planned')
    c.plays([{ ...builds(''), answer: { done: false, answer: 'No way', causes: [], proof: [] } }])
    await c.baag('do')
    await c.runs(['do'], [], /Task 1 is not done[^]*No way[^]*Run: baag plan/)
  }
})

test('a task that is dropped is not done afterwards, also with an earlier Baag', { skip }, async (t) => {
  const c = await first(t)
  const before = c.git('rev-parse', 'main')
  const memory = c.memory()
  await earlier(t, c)
  await writes(c, { number: 1, state: 'dropped' })
  const open = { task: 1, attempts: 0, findings: [], passed: { careful: false, before } }
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...memory, open }))
  await c.runs(['finish'], [], /Run: baag plan/)
  assert.equal(c.state().tasks[0].state, 'dropped')
  assert.equal(c.memory().accepted, before)
})

test('nothing is published by its command without a check that still holds', { skip }, async (t) => {
  const publish = 'touch "$HOME/published"'
  const fails = async () => {
    const c = await first(t)
    c.settings({ publish: 'exit 1' })
    await c.runs(['finish'], [accepts()], /Publishing failed/)
    c.settings({ publish })
    return c
  }
  const published = (c: Container) => existsSync(join(c.home, 'published'))
  // Without a change nobody pays for it again.
  await (await fails()).runs(['finish'], [], /^R1 is published/)
  {
    const c = await fails()
    c.settings({ publish, test: 'grep -q three app.txt' })
    await c.runs(['finish'], [], /The tests of the product failed/)
    assert.equal(published(c), false)
    await c.runs(['plan'], [plan({ number: 2, title: 'Three', items: ['step'] })], /Next: baag do 2/)
    await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    assert.equal(app(c), 'three')
    whatIsDone(c)
  }
  // The push has arrived, but the command ended before it knew that.
  {
    const c = await first(t)
    c.settings({ publish })
    pushes(c, '$git "$@"\nkill -9 $PPID')
    await c.runs(['finish'], [accepts()], /^$/)
    assert.equal(c.memory().pushing, c.git('rev-parse', 'main'))
    c.settings({ publish, test: 'grep -q three app.txt' })
    await c.runs(['finish'], [], /The tests of the product failed/)
    assert.equal(published(c), false)
  }
  {
    const c = await fails()
    c.settings({ publish, manifest: 'other/version.json', spec: 'doc/spec' })
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    assert.equal(JSON.parse(c.git('show', 'main:other/version.json')).mark, c.state().mark)
    assert.ok(c.git('show', 'main:doc/spec/R1.json').includes('"graph"'))
  }
  {
    const c = await fails()
    await writes(c, { number: 1, text: 'Something else' })
    await c.runs(['finish'], [accepts()], /^R1 is published/)
  }
})

test('a block reaches an earlier Baag whatever is left from before', { skip }, async (t) => {
  const c = await first(t)
  const memory = c.memory()
  const about = { release: 1, edition: 1, mark: c.state().mark }
  const task = { number: 1, state: 'done', version: memory.accepted, rev: 1 }
  const telling = { intent: 'left-over', report: { op: 'tasks', ...about, tasks: [task] } }
  const open = { task: 1, rev: 1, attempts: 0, findings: [], passed: { careful: false }, telling }
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...memory, open }))
  await earlier(t, c)
  assert.match(await c.baag('block', 'It cannot be done'), /R1 is blocked/)
  assert.equal(c.state().state, 'blocked')
})

test('the tech lead looks again if the tasks are others', { skip }, async (t) => {
  const c = await first(t)
  const looks = (more: object) => ({ role: 'accept', ...more })
  const yes = looks({ answer: { accepted: true, missing: '', tasks: [] } })
  const broken = { role: 'tester', fails: 'Broken' }
  await c.runs(['finish'], [yes, broken], /No program could do the step/)
  await c.runs(['finish'], [broken], /No program could do the step/)
  await writes(c, { number: 1, text: 'Something else' })
  await c.runs(['finish'], [yes, broken], /No program could do the step/)
  // Somebody opens a task and writes another one while it looks, with the number that it would have
  // used. Whatever it says then, it says about other tasks.
  const missed = looks({
    answer: {
      accepted: false,
      missing: 'No test',
      blocks: true,
      tasks: [{ number: 2, title: 'Test', text: 'Do it', items: ['refund'], after: [], careful: false }],
    },
  })
  const before = c.git('rev-parse', 'main')
  for (const [answer, title] of [
    [missed, 'Next'],
    [yes, 'Another'],
  ] as const) {
    await writes(c, { number: 1, text: 'As before ' + title })
    const adds = () => writes(c, { ...next, title })
    const said = await during(c, ['finish'], [{ ...answer, run: waits }], adds)
    assert.match(said, /The tasks of R1 were changed in Baag/)
    assert.match(said, new RegExp(`2\\. \\[planned\\] ${title}\\nNext: baag do 2`))
    await writes(c, { number: 2, state: 'dropped' })
  }
  assert.equal(c.git('rev-parse', 'main'), before)
  assert.equal(c.memory().seen?.[0]?.failed ?? 0, 0)
  await c.runs(['finish'], [yes, accepts()], /^R1 is published/)
})

test('a task after a plan without any is accepted too', { skip }, async (t) => {
  const c = await first(t)
  await c.runs(['finish'], [accepts()], /^R1 is published/)
  c.reads(JSON.parse(c.git('show', 'main:public/version.json')))
  c.approve('Other words', 'desk')
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  await writes(c, { ...next, number: 1 })
  await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /^R2 is published/)
  const looks = () => c.shown().runs.filter((r) => r.node === 'accept').length
  assert.equal(looks(), 1)
  // The container before this one has remembered the empty plan also behind the task.
  c.reads(JSON.parse(c.git('show', 'main:public/version.json')))
  c.approve('Again other words', 'desk')
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  await writes(c, { ...next, number: 1 })
  await c.runs(['do'], [builds('echo four > app.txt'), accepts()], /Next: baag finish/)
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...c.memory(), nothing: true }))
  await c.runs(['finish'], [accepts()], /^R3 is published/)
  assert.equal(looks(), 1)
})

test('the command for publishing runs also if the push alone is enough', { skip }, async (t) => {
  const c = await first(t)
  c.settings({ publish: 'touch "$HOME/published"' })
  pushes(c, `$git "$@"; ${waits.replaceAll('$HOME', c.outside)}`)
  await during(c, ['finish'], [accepts()], async () => {
    c.reads(JSON.parse(c.git('show', 'main:public/version.json')))
  })
  assert.equal(c.state().state, 'implemented')
  assert.ok(existsSync(join(c.home, 'published')))
  assert.doesNotMatch(await c.baag('status'), /has not finished/)

  // If the container ends in between, nobody runs it any more, so the person has to know.
  const other = await first(t)
  other.settings({ publish: 'touch "$HOME/published"' })
  pushes(other, '$git "$@"\nkill -9 $PPID')
  await other.runs(['finish'], [accepts()], /^$/)
  other.reads(JSON.parse(other.git('show', 'main:public/version.json')))
  assert.match(
    await other.baag('finish'),
    /R1 is implemented[^]*`publish` has not finished for the commit/,
  )
})

test('the scheme shows how a command has really ended', { skip }, async (t) => {
  const c = await first(t)
  const last = () => c.shown().runs.at(-1)!
  // The server of the product does not answer.
  renameSync(c.remote, c.remote + '-away')
  await c.runs(['finish'], [], /gave no answer/)
  assert.deepEqual(last().went, ['leadfin-there', 'there-no', 'server-no'])
  renameSync(c.remote + '-away', c.remote)
  // The clone knows that the push has arrived, so only the command for publishing has to wait.
  {
    const c = await first(t)
    c.settings({ publish: 'true' })
    pushes(c, '$git "$@"\nkill -9 $PPID')
    await c.runs(['finish'], [accepts()], /^$/)
    renameSync(c.remote, c.remote + '-away')
    await c.runs(['finish'], [], /gave no answer/)
    const { went } = c.shown().runs.at(-1)!
    assert.deepEqual(went, ['soon-server3', 'server3-no'])
    renameSync(c.remote + '-away', c.remote)
    await c.runs(['finish'], [], /^R1 is published/)
  }
  // The container ends in the middle of a push that does not arrive.
  for (const [command, step, went] of [
    ['plan', 'leadplan', ['lateplan-no', 'where-no']],
    ['do', 'leaddo', ['latetask-no', 'known-yes', 'arrived-no']],
  ] as const) {
    const c = await first(t)
    c.settings({ publish: 'true' })
    pushes(c, 'kill -9 $PPID')
    await c.runs(['finish'], [accepts()], /^$/)
    if (command === 'do') await writes(c, next)
    assert.match(await c.baag(command), /R1 is blocked/)
    const { went: ways } = c.shown().runs.findLast((r) => r.node === step)!
    assert.deepEqual(ways!.slice(1), went)
  }
  // A limit stops the plan after the team lead did not agree. It did not agree afterwards either.
  const other = await container(t)
  const no = { possible: false, reason: 'No bank', items: ['refund'], tasks: [] }
  await other.runs(['plan'], [{ role: 'techlead', answer: no }], /cannot be built/)
  writeFileSync(join(other.home, '.baag/work.json'), JSON.stringify({ ...other.memory(), plans: 6 }))
  assert.match(await other.baag('plan', 'There is one'), /R1 is blocked/)
  assert.ok(!other.shown().runs.some((r) => r.went?.includes('right-yes')))
})

test('what the branch has already is named to whoever checks', { skip }, async (t) => {
  const c = await first(t)
  const yes = { role: 'accept', answer: { accepted: true, missing: '', tasks: [] } }
  c.settings({ publish: 'exit 1' })
  await c.runs(['finish'], [yes, accepts()], /Publishing failed/)
  const has = /has earlier work of R1 already/
  for (const a of c.asked().slice(-2)) assert.doesNotMatch(a.prompt, has)
  c.settings({ publish: 'true', manifest: 'other/version.json' })
  await c.runs(['finish'], [yes, accepts()], /^R1 is published/)
  for (const a of c.asked().slice(-2)) assert.match(a.prompt, has)
  // The note stays also if the container has lost its memory.
  rmSync(join(c.home, '.baag/work.json'))
  await c.runs(['plan'], [], /R1 is already published/)
  assert.equal(c.state().active!.note, 'Published as ' + c.git('rev-parse', 'main').slice(0, 12))
})

test('tasks that change between the push and the command for publishing', { skip }, async (t) => {
  const c = await first(t)
  c.settings({ publish: 'touch "$HOME/published"' })
  pushes(c, `$git "$@"; ${waits.replaceAll('$HOME', c.outside)}`)
  const adds = () => writes(c, next)
  const said = await during(c, ['finish'], [accepts()], adds)
  assert.match(said, /so nothing more was published[^]*Next: baag do 2/)
  assert.equal(app(c), 'two')
  assert.equal(existsSync(join(c.home, 'published')), false)
  await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /^R1 is published/)
  assert.equal(app(c), 'three')
  whatIsDone(c)
})

test('a published release still waits after a command that builds nothing', { skip }, async (t) => {
  const c = await first(t)
  await c.runs(['finish'], [accepts()], /^R1 is published/)
  await writes(c, next)
  for (const command of ['do', 'plan']) {
    await c.runs([command], [], /R1 is already published/)
    assert.equal(c.state().active!.step, waitingWords.en)
    assert.match(c.state().active!.note!, /^Published as /)
  }
})

// The answer to a report gets lost, and somebody changes the release before the report is repeated.
for (const [step, announced, does] of [
  ['push', 'ahead', 'blocks'],
  ['push', 'ahead', 'adds a task'],
  ['publish', 'soon', 'blocks'],
  ['publish', 'soon', 'adds a task'],
] as const)
  test(`somebody ${does} while the report before ${step} is repeated`, { skip }, async (t) => {
    const c = await first(t)
    const before = c.git('rev-parse', 'main')
    const other = new Baag({ ...settingsOf(c), key: c.key('work') })
    let lost = 0
    await between(
      t,
      c,
      async (_, pass, report) => {
        const answer = await pass()
        const now = report?.runs?.some(
          (r) => r.state === 'open' && [step, announced].some((n) => n === r.node),
        )
        if (!now || lost++) return answer
        if (does === 'blocks') {
          const { release, edition, mark } = await other.development()
          await other.report({ op: 'block', release, edition, mark, reason: 'Stop it' })
        } else await writes(c, next)
        return { status: 503, text: '{}' }
      },
      { publish: 'touch "$HOME/published"' },
    )
    await c.runs(['finish'], [accepts()], /R1 was changed in Baag|The tasks of R1 were changed in Baag/)
    assert.ok(lost > 1)
    assert.equal(existsSync(join(c.home, 'published')), false)
    assert.equal(c.git('rev-parse', 'main') === before, step === 'push')
    assert.equal(c.state().state, does === 'blocks' ? 'blocked' : 'development')
    // Nothing is said about a step that has not begun.
    assert.ok(!c.shown().runs.some((r) => r.node === step))
  })

const kill = '$git "$@"\nkill -9 $PPID'
const version = (c: Container) => JSON.parse(c.git('show', 'main:public/version.json'))
const unfinished = /`publish` has not finished for the commit/

test('the person hears of the command for publishing only if it is left to run', { skip }, async (t) => {
  // It is still running.
  const c = await first(t)
  c.settings({ publish: `HOME=${c.outside}; ${waits}` })
  await during(c, ['finish'], [accepts()], async () => {
    c.reads(version(c))
    const said = await c.baag('status')
    assert.match(said, /R1 is implemented/)
    assert.doesNotMatch(said, unfinished)
  })
  assert.doesNotMatch(await c.baag('status'), unfinished)
  // There was none when the release was published.
  {
    const c = await first(t)
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    c.reads(version(c))
    c.settings({ publish: 'true' })
    assert.doesNotMatch(await c.baag('status'), unfinished)
  }
  // The later push did not arrive, and the command has finished for the one before.
  {
    const c = await first(t)
    c.settings({ publish: 'true' })
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    const old = version(c)
    await c.baag('block', 'More')
    resend(c)
    await c.runs(['plan'], [plan({ ...next, state: undefined })], /Next: baag do 2/)
    await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
    pushes(c, 'kill -9 $PPID')
    await c.runs(['finish'], [accepts()], /^$/)
    c.reads(old)
    const said = await c.baag('status')
    assert.match(said, /R1 is implemented/)
    assert.doesNotMatch(said, unfinished)
  }
  // The same commit was sent again after the command had finished, also if that push broke off.
  for (const broken of [false, true]) {
    const c = await first(t)
    c.settings({ publish: 'true' })
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    await c.baag('block', 'Look again')
    resend(c)
    await c.runs(['plan'], [plan()], /Next: baag finish/)
    if (broken) pushes(c, kill)
    await c.runs(['finish'], [accepts()], broken ? /^$/ : /^R1 is published/)
    c.reads(version(c))
    assert.doesNotMatch(await c.baag('status'), unfinished)
    if (!broken) continue
    renameSync(c.remote, c.remote + '-away')
    assert.doesNotMatch(await c.baag('status'), /nobody knows/)
  }
  // An earlier container has only written what it pushed.
  {
    const c = await first(t)
    c.settings({ publish: 'exit 1' })
    await c.runs(['finish'], [accepts()], /Publishing failed/)
    const { pushed, due } = c.memory()
    remember(c, { due: undefined, out: undefined })
    c.reads(version(c))
    assert.match(await c.baag('status'), unfinished)
    // And it does not write that nothing is due any more.
    const later = 'f'.repeat(40)
    for (const more of [{ published: pushed }, { pushed: later, published: later }]) {
      remember(c, { due, ...more })
      assert.doesNotMatch(await c.baag('status'), unfinished)
    }
  }
  // The container ended before the clone knew of the push, and the server is silent.
  {
    const c = await first(t)
    c.settings({ publish: 'true' })
    pushes(c, kill)
    const before = c.git('rev-parse', 'main')
    await c.runs(['finish'], [accepts()], /^$/)
    execFileSync('git', ['-C', c.folder, 'update-ref', 'refs/remotes/origin/main', before])
    c.reads(version(c))
    renameSync(c.remote, c.remote + '-away')
    assert.match(await c.baag('status'), /nobody knows whether the commit [0-9a-f]{12} has arrived/)
    renameSync(c.remote + '-away', c.remote)
    assert.match(await c.baag('status'), unfinished)
  }
  // It has failed, and then the commit did not pass a check with other settings.
  {
    const c = await first(t)
    c.settings({ publish: 'exit 1' })
    await c.runs(['finish'], [accepts()], /Publishing failed/)
    c.settings({ publish: 'true', test: 'exit 1' })
    await c.runs(['finish'], [], /The tests of the product failed/)
    c.reads(version(c))
    assert.match(await c.baag('status'), unfinished)
  }
})

test('nothing new is built behind a push that the clone knows of', { skip }, async (t) => {
  for (const command of ['do', 'plan']) {
    const c = await first(t)
    pushes(c, kill)
    await c.runs(['finish'], [accepts()], /^$/)
    await writes(c, next)
    renameSync(c.remote, c.remote + '-away')
    await c.runs([command], [], /R1 is already published/)
    renameSync(c.remote + '-away', c.remote)
    c.reads(version(c))
    assert.equal(c.state().state, 'implemented')
    assert.equal(c.state().tasks[1].state, 'planned')
  }
})

test('whoever checks hears of earlier work in the branch as long as it is there', { skip }, async (t) => {
  const yes = { role: 'accept', answer: { accepted: true, missing: '', tasks: [] } }
  const has = /has earlier work of R1 already/
  const other = { publish: 'true', manifest: 'other/version.json' }
  // The release was sent again since, or an earlier container has not kept it.
  for (const again of [true, false]) {
    const c = await first(t)
    c.settings({ publish: 'exit 1' })
    await c.runs(['finish'], [accepts()], /Publishing failed/)
    if (again) {
      await c.baag('block', 'Wrong file')
      resend(c)
    } else remember(c, { out: undefined })
    c.settings(other)
    if (again) await c.runs(['plan'], [plan()], /Next: baag finish/)
    await c.runs(['finish'], [yes, accepts()], /^R1 is published/)
    for (const a of c.asked().slice(-2)) assert.match(a.prompt, has)
  }
  // Somebody has undone it, and the server was silent at the first look afterwards.
  const c = await first(t)
  const from = c.git('rev-parse', 'main')
  pushes(c, kill)
  await c.runs(['finish'], [accepts()], /^$/)
  const o = somebody(c, from)
  o.run(o.undo['undone by a new commit'])
  await c.baag('block', 'Undone')
  resend(c)
  renameSync(c.remote, c.remote + '-away')
  await c.baag('plan')
  renameSync(c.remote + '-away', c.remote)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt; echo x > new.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [yes, accepts()], /^R1 is published/)
  for (const a of c.asked().slice(-2)) assert.doesNotMatch(a.prompt, has)
})

test('work of a task that was dropped after an empty plan is accepted too', { skip }, async (t) => {
  const c = await first(t)
  await c.runs(['finish'], [accepts()], /^R1 is published/)
  c.reads(version(c))
  c.approve('Other words', 'desk')
  await c.runs(['plan'], [plan()], /baag finish/)
  await writes(c, { ...next, number: 1 })
  await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /baag finish/)
  await writes(c, { number: 1, state: 'dropped' })
  // As an earlier container has left it.
  remember(c, { nothing: true })
  const yes = { role: 'accept', answer: { accepted: true, missing: '', tasks: [] } }
  await c.runs(['finish'], [yes, accepts()], /is published/)
  assert.equal(app(c), 'three')
})

test('the branch is looked at again if BAAG has taken long to answer', { skip }, async (t) => {
  const c = await first(t)
  const from = c.git('rev-parse', 'main')
  const o = somebody(c, from)
  let soon = false
  let lost = false
  await between(
    t,
    c,
    async (_, pass, report) => {
      if (report?.runs?.some((r) => r.node === 'soon')) soon = true
      if (!soon || lost || report) return pass()
      lost = true
      o.run(o.undo['undone by a new commit'])
      return { status: 503, text: '{}' }
    },
    { publish: 'touch "$HOME/published"' },
  )
  await c.runs(['finish'], [accepts()], /R1 is blocked/)
  assert.ok(lost)
  assert.equal(existsSync(join(c.home, 'published')), false)
})

for (const arrives of [false, true])
  test(
    `a report whose answer is lost while a step runs keeps no run open${arrives ? ', also if it has arrived' : ''}`,
    { skip },
    async (t) => {
      const c = await first(t)
      let lost = false
      await between(t, c, async (_, pass, report) => {
        if (lost || !report?.runs?.some((r) => r.node === 'push')) return pass()
        lost = true
        if (arrives) await pass()
        // Nothing that Baag would say, so it is not repeated.
        return { status: 200, text: '{"result":{}}' }
      })
      await c.runs(['finish'], [accepts()], /^R1 is published/)
      assert.ok(lost)
      for (const node of ['ahead', 'push', 'wait'])
        assert.equal(c.shown().runs.findLast((r) => r.node === node)!.state, 'done')
    },
  )

// Baag answers the last questions slowly, and somebody acts after it has read one of them.
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
async function slow(
  t: TestContext,
  c: Container,
  step: 'ahead' | 'soon',
  at: number,
  act: () => Promise<unknown> | unknown,
) {
  let begun = false
  let asked = 0
  await between(
    t,
    c,
    async (_, pass, report) => {
      if (report?.runs?.some((r) => r.node === step && r.state === 'open')) begun = true
      const answer = await pass()
      if (!begun || report || asked >= tries) return answer
      asked++
      if (asked === at) await act()
      await pause(1650)
      return answer
    },
    { publish: 'cp app.txt "$HOME/published"' },
  )
}
const blocks = async (c: Container) => {
  const other = new Baag({ ...settingsOf(c), baag: c.origin, key: c.key('work') })
  const { release, edition, mark } = await other.development()
  await other.report({ op: 'block', release, edition, mark, reason: 'Stop it' })
}
for (const at of [1, 3, tries]) {
  test(`a block during slow answer ${at} stops the push`, { skip }, async (t) => {
    const c = await first(t)
    const before = c.git('rev-parse', 'main')
    await slow(t, c, 'ahead', at, () => blocks(c))
    await c.runs(['finish'], [accepts()], at < tries ? /was changed in Baag/ : /answers too slowly/)
    assert.equal(c.git('rev-parse', 'main'), before)
  })
  test(`code that is undone during slow answer ${at} is not published`, { skip }, async (t) => {
    const c = await first(t)
    const o = somebody(c, c.git('rev-parse', 'main'))
    await slow(t, c, 'soon', at, () => o.run(o.undo['undone by a new commit']))
    await c.runs(['finish'], [accepts()], at < tries ? /R1 is blocked/ : /answers too slowly/)
    if (at === tries) await c.runs(['finish'], [], /R1 is blocked/)
    assert.equal(app(c), 'one')
    assert.equal(existsSync(join(c.home, 'published')), false)
  })
}
test('slow answers hold a release up and lose nothing', { skip }, async (t) => {
  for (const step of ['ahead', 'soon'] as const) {
    const c = await first(t)
    await slow(t, c, step, 0, () => {})
    const before = c.git('rev-parse', 'main')
    pushes(c, `echo push >> "${c.outside}/pushes"; $git "$@"`)
    await c.runs(
      ['finish'],
      [accepts()],
      step === 'ahead'
        ? /^Nothing more was pushed or published\. Baag [^]* answers too slowly/
        : /^The commit [0-9a-f]{12} is in the branch main already, and only the command in `publish` has not begun[^]* answers too slowly/,
    )
    const after = c.git('rev-parse', 'main')
    assert.equal(after === before, step === 'ahead')
    if (step === 'soon') assert.equal(after, c.memory().pushed)
    assert.equal(existsSync(join(c.home, 'published')), false)
    assert.equal(c.state().state, 'development')
    // Nothing is checked a second time.
    await c.runs(['finish'], [], /^R1 is published/)
    assert.ok(existsSync(join(c.home, 'published')))
    if (step === 'soon') assert.equal(c.git('rev-parse', 'main'), after)
    assert.equal(readFileSync(join(c.outside, 'pushes'), 'utf8'), 'push\n')
  }
})

test('a project without a release gets the usual answer', { skip }, async (t) => {
  const c = await container(t, { approved: false })
  for (const command of ['status', 'plan', 'do', 'finish', 'block', 'spec'])
    assert.equal(
      (await c.baag(command)).trim(),
      'There is no release. Nothing is in development, so end your turn.',
    )
})
// The push has arrived, but the clone does not know it.
async function breaksOff(c: Container) {
  const before = c.git('rev-parse', 'main')
  pushes(c, kill)
  await c.runs(['finish'], [accepts()], /^$/)
  execFileSync('git', ['-C', c.folder, 'update-ref', 'refs/remotes/origin/main', before])
}
test('a plan without the server does not forget what the last push had in it', { skip }, async (t) => {
  for (const publish of [undefined, 'true']) {
    const c = await first(t)
    c.settings({ publish })
    await breaksOff(c)
    renameSync(c.remote, c.remote + '-away')
    await c.runs(['plan'], [plan({ ...next, state: undefined })], /2\. \[planned\] Next/)
    renameSync(c.remote + '-away', c.remote)
    if (publish) {
      // The product does not have the release yet, so the task still gets into it.
      await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
      await c.runs(['finish'], [accepts()], /^R1 is published/)
      whatIsDone(c)
      continue
    }
    const said = await c.baag('do', '2')
    assert.match(said, /R1 is already published/)
    assert.equal(c.state().tasks[1].state, 'planned')
    assert.equal(app(c), 'two')
  }
})
test(
  'a new task stops the command also if the product names the release already',
  { skip },
  async (t) => {
    for (const changes of [true, false]) {
      const c = await first(t)
      let done = false
      await between(
        t,
        c,
        async (_, pass, report) => {
          if (!done && !report && c.memory().pushed) {
            done = true
            if (changes) await writes(c, next)
            assert.ok(c.reads(version(c)))
          }
          return pass()
        },
        { publish: 'touch "$HOME/published"' },
      )
      const late = /too late for it and are not in it: 2\. Next\./
      c.plays([accepts()])
      const said = await c.baag('finish')
      assert.ok(done)
      assert.equal(existsSync(join(c.home, 'published')), !changes)
      if (!changes) {
        assert.match(said, /^R1 is implemented\. Nothing/)
        continue
      }
      assert.match(said, /its tasks were changed in Baag since the check/)
      assert.match(said, late)
      const status = await c.baag('status')
      assert.match(status, unfinished)
      assert.match(status, /who decides whether to run it/)
      assert.match(status, /These tasks are not done here: 2\. Next\./)
    }
  },
)
test('a late task is named also if the product needs no command', { skip }, async (t) => {
  const c = await first(t)
  let done = false
  await between(t, c, async (_, pass, report) => {
    if (!done && !report && c.git('rev-parse', 'main') === c.memory().checked?.commit) {
      done = true
      await writes(c, next)
      assert.ok(c.reads(version(c)))
    }
    return pass()
  })
  await c.runs(
    ['finish'],
    [accepts()],
    /^R1 is implemented\. These tasks came into Baag too late for it and are not in it: 2\. Next\./,
  )
  assert.ok(done)
})
test('the command is named with a late task only if somebody has to know of it', { skip }, async (t) => {
  const later = async (publish?: string) => {
    const c = await first(t)
    const from = c.git('rev-parse', 'main')
    await c.runs(['finish'], [accepts()], /^R1 is published/)
    c.settings({ publish: publish?.replaceAll('$HOME', c.outside) })
    return { c, from }
  }
  const silent = async (c: Container) => {
    const said = await c.baag('status')
    assert.match(said, /R1 is already published/)
    assert.doesNotMatch(said, /`publish`/)
  }
  // It is running.
  {
    const { c } = await later(waits)
    const said = await during(c, ['finish'], [], async () => {
      await writes(c, next)
      await silent(c)
    })
    assert.match(said, /^R1 is published\. These tasks came into Baag too late/)
    // And now it has finished.
    await silent(c)
  }
  // There is none.
  {
    const { c } = await later()
    await writes(c, next)
    await silent(c)
  }
  // It has failed, and then somebody has undone the commit.
  const { c, from } = await later('exit 1')
  await c.runs(['finish'], [], /Publishing failed/)
  await writes(c, next)
  assert.match(await c.baag('status'), unfinished)
  const o = somebody(c, from)
  o.run(o.undo['undone by a new commit'])
  for (const command of ['status', 'finish']) assert.doesNotMatch(await c.baag(command), /`publish`/)
})
test('finish and status say the same about who decides on the command', { skip }, async (t) => {
  // It was interrupted, and nothing has changed since the check.
  {
    const c = await first(t)
    c.settings({ publish: 'exit 1' })
    await c.runs(['finish'], [accepts()], /Publishing failed/)
    c.reads(version(c))
    assert.match(await c.baag('status'), /Tell the person, who has to run it\./)
  }
  // The words of a task that is done were changed.
  const c = await first(t)
  let done = false
  await between(
    t,
    c,
    async (_, pass, report) => {
      if (!done && !report && c.memory().pushed) {
        done = true
        await writes(c, { number: 1, text: 'Other words' })
        assert.ok(c.reads(version(c)))
      }
      return pass()
    },
    { publish: 'touch "$HOME/published"' },
  )
  const decides = /Tell the person, who decides whether to run it\./
  await c.runs(['finish'], [accepts()], decides)
  assert.ok(done)
  assert.match(await c.baag('status'), decides)
})
test('a push of an earlier edition is not to be published by hand', { skip }, async (t) => {
  // Also if the memory of the container was lost in between.
  for (const lost of [false, true]) {
    const c = await first(t)
    c.settings({ publish: 'true' })
    await breaksOff(c)
    renameSync(c.remote, c.remote + '-away')
    await blocks(c)
    c.approve('Other words', 'desk')
    if (lost) {
      remember(c, { accepted: undefined })
      await c.baag('status')
    } else await c.runs(['plan'], [plan({ ...next, state: undefined })], /baag do 2/)
    assert.equal(c.memory().calls, '')
    c.reads({ release: 1, edition: 2, mark: c.state().mark })
    for (const back of [false, true]) {
      if (back) renameSync(c.remote + '-away', c.remote)
      for (const command of ['status', 'do']) {
        const said = await c.baag(command)
        assert.match(said, /is implemented/)
        assert.doesNotMatch(said, /`publish`/)
      }
    }
  }
})
test('a command that is set after the push is named as the next step', { skip }, async (t) => {
  const c = await first(t)
  await c.runs(['finish'], [accepts()], /^R1 is published/)
  assert.match(await c.baag('status'), /Next: nothing/)
  c.settings({ publish: 'touch "$HOME/published"', manifest: 'version.json' })
  assert.match(await c.baag('status'), /Next: baag finish/)
  // With a late task nothing goes on by itself, but the person hears of the command.
  await writes(c, next)
  for (const command of ['status', 'plan', 'do', 'finish']) {
    const said = await c.baag(command)
    assert.match(said, /R1 is already published/)
    assert.match(said, unfinished)
  }
  assert.equal(existsSync(join(c.home, 'published')), false)
  await writes(c, { ...next, state: 'dropped' })
  await c.runs(['finish'], [accepts()], /^R1 is published/)
  assert.ok(existsSync(join(c.home, 'published')))
  assert.match(await c.baag('status'), /Next: nothing/)
})

test('the command for publishing never puts an earlier edition back', { skip }, async (t) => {
  for (const implemented of [true, false]) {
    const c = await first(t)
    let done = false
    await between(
      t,
      c,
      async (_, pass, report) => {
        if (!done && !report && c.memory().pushed) {
          done = true
          await blocks(c)
          c.approve('Other words', 'desk')
          if (implemented) assert.ok(c.reads({ release: 1, edition: 2, mark: c.state().mark }))
        }
        return pass()
      },
      { publish: 'touch "$HOME/published"' },
    )
    await c.runs(['finish'], [accepts()], /R1 was changed in Baag/)
    assert.ok(done)
    assert.equal(existsSync(join(c.home, 'published')), false)
    if (implemented) assert.doesNotMatch(await c.baag('status'), unfinished)
    else {
      // The next command begins with the new edition, and the product names it from elsewhere.
      await c.runs(['plan'], [plan({ ...next, state: undefined })], /baag do 2/)
      c.reads({ release: 1, edition: 2, mark: c.state().mark })
      assert.match(await c.baag('status'), /is implemented/)
      assert.doesNotMatch(await c.baag('status'), unfinished)
    }
  }
})

test('nothing new is built while nobody knows whether the push has arrived', { skip }, async (t) => {
  for (const publish of [undefined, 'true']) {
    const c = await first(t)
    const before = c.git('rev-parse', 'main')
    if (publish) c.settings({ publish })
    pushes(c, kill)
    await c.runs(['finish'], [accepts()], /^$/)
    execFileSync('git', ['-C', c.folder, 'update-ref', 'refs/remotes/origin/main', before])
    await writes(c, next)
    renameSync(c.remote, c.remote + '-away')
    // If the product needs a command, it does not have the release yet.
    if (publish) {
      await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
      renameSync(c.remote + '-away', c.remote)
      await c.runs(['finish'], [accepts()], /^R1 is published/)
      whatIsDone(c)
      continue
    }
    await c.runs(['do'], [], /gave no answer/)
    // A command that was set only since changes nothing about that push.
    c.settings({ publish: 'true' })
    await c.runs(['do'], [], /gave no answer/)
    renameSync(c.remote + '-away', c.remote)
    assert.equal(c.state().tasks[1].state, 'planned')
    await c.runs(['do'], [], /R1 is already published/)
  }
})

test('a command that was set after a push that broke off is not asked for', { skip }, async (t) => {
  const c = await first(t)
  pushes(c, kill)
  await c.runs(['finish'], [accepts()], /^$/)
  c.reads(version(c))
  c.settings({ publish: 'true' })
  assert.match(await c.baag('status'), /R1 is implemented/)
  assert.doesNotMatch(await c.baag('status'), unfinished)
})

test(
  'the command is not asked for if its commit was undone or is of another release',
  { skip },
  async (t) => {
    const c = await first(t)
    const o = somebody(c, c.git('rev-parse', 'main'))
    c.settings({ publish: 'exit 1' })
    await c.runs(['finish'], [accepts()], /Publishing failed/)
    c.reads(version(c))
    assert.match(await c.baag('status'), unfinished)
    const { approval } = c.memory()
    remember(c, { approval: { ...approval, mark: '00000000-0000-4000-8000-000000000000' } })
    assert.doesNotMatch(await c.baag('status'), unfinished)
    remember(c, { approval })
    o.run(o.undo['undone by a new commit'])
    assert.doesNotMatch(await c.baag('status'), unfinished)
  },
)

test(
  'a release that is sent again while its command runs is published without an error',
  { skip },
  async (t) => {
    for (const edition of [true, false]) {
      const c = await first(t)
      c.settings({ publish: `HOME=${c.outside}; ${waits}` })
      const said = await during(c, ['finish'], [accepts()], async () => {
        await blocks(c)
        if (edition) c.approve('Other words', 'desk')
        else resend(c)
      })
      assert.match(said, /^R1 is published, but the owner has sent the release again since/)
      assert.equal(c.memory().published, c.memory().pushed)
    }
  },
)

test('a server of the code that is slow holds the command for publishing up', { skip }, async (t) => {
  const c = await first(t)
  const command = { publish: 'touch "$HOME/published"' }
  c.settings({ publish: 'exit 1' })
  await c.runs(['finish'], [accepts()], /Publishing failed/)
  // Only the first look is slow, so the second one counts.
  pushes(c, 'touch "$HOME/slow"; sleep 10.5; $git "$@"', 'fetch')
  let asked = 0
  await between(
    t,
    c,
    async (_, pass, report) => {
      if (existsSync(join(c.home, 'slow')) && !report && !existsSync(join(c.home, 'published'))) asked++
      return pass()
    },
    command,
  )
  await c.runs(['finish'], [], /^R1 is published/)
  // The answer of Baag to the first try did not count either.
  assert.equal(asked, 2)
  assert.ok(existsSync(join(c.home, 'published')))
})

test('a push of an earlier edition does not hold the tasks of the next one up', { skip }, async (t) => {
  const c = await first(t)
  c.settings({ publish: 'touch "$HOME/published"' })
  const before = c.git('rev-parse', 'main')
  pushes(c, kill)
  await c.runs(['finish'], [accepts()], /^$/)
  execFileSync('git', ['-C', c.folder, 'update-ref', 'refs/remotes/origin/main', before])
  await blocks(c)
  c.approve('Other words', 'desk')
  renameSync(c.remote, c.remote + '-away')
  await c.runs(['plan'], [plan({ ...next, state: undefined })], /baag do 2/)
  await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /baag finish/)
  renameSync(c.remote + '-away', c.remote)
  await c.runs(['finish'], [accepts()], /^R1.2 is published/)
  assert.equal(app(c), 'three')
  assert.ok(existsSync(join(c.home, 'published')))
})

// Every page is quick enough, and all of them together are not.
for (const does of ['nothing', 'blocks'])
  test(
    `a state in pages is fresh enough, and somebody does this meanwhile: ${does}`,
    { skip },
    async (t) => {
      const c = await first(t)
      c.change((q) => {
        const d = q.development![1]
        d.earlier = Array.from({ length: 130000 }, (_, i) => ({
          ...d.sent!,
          time: i + 1,
          mark: 'mark-' + i,
        }))
      })
      let begun = false
      let done = false
      await between(t, c, async (_, pass, report) => {
        if (report?.runs?.some((r) => r.node === 'ahead' && r.state === 'open')) begun = true
        if (!begun || report) return pass()
        const from = Date.now()
        const answer = await pass()
        // The block comes during an answer that is too slow, so the next one tells it.
        const slowly = !done && does === 'blocks'
        if (slowly) await blocks(c)
        done = true
        await pause(Math.max(0, (slowly ? 1650 : 900) - (Date.now() - from)))
        return answer
      })
      const before = c.git('rev-parse', 'main')
      const published = does === 'nothing'
      await c.runs(['finish'], [accepts()], published ? /^R1 is published/ : /was changed in Baag/)
      assert.ok(done)
      assert.equal(c.git('rev-parse', 'main') !== before, published)
    },
  )

test('the short question tells every change, also the next release', { skip }, async (t) => {
  const c = await first(t)
  c.change((q) => {
    const d = q.development![1]
    d.earlier = Array.from({ length: 130000 }, (_, i) => ({ ...d.sent!, time: i + 1, mark: 'mark-' + i }))
  })
  const baag = new Baag({ ...settingsOf(c), baag: c.origin })
  await baag.development()
  const is = async (state: string, name = 'R1') => {
    const now = await baag.latest()
    assert.deepEqual([now.name, now.state], [name, state])
    return now
  }
  assert.equal((await is('development')).tasks.length, 1)
  await writes(c, next)
  assert.equal((await is('development')).tasks.length, 2)
  assert.ok(c.reads({ release: 1, edition: 1, mark: c.state().mark }))
  await is('implemented')
  await is('implemented')
  c.approve('Other words', 'desk')
  await is('development', 'R2')
})
test('the short question notices that there is no release any more', { skip }, async (t) => {
  const c = await first(t)
  c.change((q) => {
    const d = q.development![1]
    d.earlier = Array.from({ length: 130000 }, (_, i) => ({ ...d.sent!, time: i + 1, mark: 'mark-' + i }))
  })
  const baag = new Baag({ ...settingsOf(c), baag: c.origin })
  assert.equal((await baag.development()).tasks.length, 1)
  c.change((q) => {
    q.releases = []
    q.development = {}
  })
  const now = await baag.latest()
  assert.equal(now.release, null)
  // Not the whole at once, because the difference would be very long.
  assert.equal(now.earlier, undefined)
  assert.deepEqual({ ...now, now: 0 }, { ...(await baag.development()), now: 0 })
})
