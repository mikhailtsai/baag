import assert from 'node:assert/strict'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Baag } from '../integrations/pi-roam/plugin/baag.ts'
import { accepts, builds, container, finds, plan, resend, settingsOf, skip, whole } from './pi-roam.ts'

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

// A Baag from before the changes of a task were counted.
async function earlier(t: TestContext, c: Container) {
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    const called = body && JSON.parse(body)
    const tasks = called?.params?.arguments?.report?.tasks ?? []
    if (tasks.some((x: object) => 'rev' in x)) {
      res.end(JSON.stringify({ error: { message: 'Unrecognized key: "rev"' } }))
      return
    }
    const headers = Object.fromEntries(
      Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length'].includes(k)),
    ) as Record<string, string>
    const r = await fetch(c.origin + req.url, { method: req.method, headers, ...(body && { body }) })
    const text = (await r.text()).replaceAll(/,?\\"rev\\":\d+/g, '')
    res.writeHead(r.status, { 'Content-Type': 'application/json' }).end(text)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => server.close())
  c.settings({ baag: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })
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
