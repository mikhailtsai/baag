import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer as createHttp } from 'node:http'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { type Development, waitingWords } from '../integrations/pi-roam/plugin/baag.ts'
import { scheme } from '../integrations/pi-roam/plugin/flow.ts'
import { halt } from '../src/development.ts'
import { accepts, all, builds, container, finds, looks, plan, resend, skip, whole } from './pi-roam.ts'

const missed = (missing: string, ...tasks: object[]) => ({
  role: 'accept',
  answer: {
    accepted: false,
    missing,
    blocks: true,
    tasks: tasks.map((t) => ({ text: 'Do it', after: [], careful: false, ...t })),
  },
})
// Baag as it was before it took schemes and runs, or one that is changed in between.
async function between(
  t: TestContext,
  c: { origin: string },
  change: (body: string) => string | Promise<string>,
) {
  const server = createHttp(async (q, r) => {
    let body = ''
    for await (const part of q) body += part
    const { authorization = '', accept = '' } = q.headers
    const answer = await fetch(c.origin + q.url, {
      method: q.method,
      headers: { authorization, accept, 'content-type': 'application/json' },
      ...(body && { body: await change(body) }),
    })
    r.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text())
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => server.close())
  return 'http://127.0.0.1:' + (server.address() as { port: number }).port
}

test(
  'the tech lead accepts the whole release, or writes tasks for what is missing',
  { skip },
  async (t) => {
    const c = await container(t)
    c.settings({ publish: 'test -e may.txt' })
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    const plans = c.memory().plans
    await c.runs(
      ['finish'],
      [
        // Neither can be used, and it hears why.
        missed('Something'),
        missed('The refund has no test', { number: 1, title: 'Test', items: ['refund'] }),
        missed('The refund has no test', { number: 2, title: 'Test the refund', items: ['refund'] }),
      ],
      /has not accepted the release:\n\nThe refund has no test[^]*2\. \[planned\] Test the refund[^]*Next: baag do 2/,
    )
    const [, second, third] = c.asked().filter((a) => a.role === 'accept')
    assert.match(second.prompt, /could not be used[^]*at least one task are needed/)
    assert.match(third.prompt, /There is a task 1 already/)
    assert.equal(third.name, 'claude')
    assert.ok(third.args.includes('high'))
    assert.equal(c.memory().plans, plans + 3)
    // The owner reads why there is one more task. It belongs to the whole release.
    const { text, task } = c.state().findings.at(-1)!
    assert.deepEqual([text, task], ['Accepting the release: The refund has no test', undefined])
    // It wrote the tasks by itself, so nobody plans once more.
    assert.match(await c.baag('status'), /Next: baag do 2/)
    await c.runs(['do'], [builds('echo test > test.txt'), accepts()], /Next: baag finish/)
    const yes = { role: 'accept', answer: { accepted: true, missing: '', tasks: [] } }
    await c.runs(['finish'], [yes, accepts()], /Publishing failed/)
    // What it has accepted is not looked at again.
    c.settings({ publish: 'true' })
    await c.runs(['finish'], [], /R1 is published/)

    const { runs } = c.shown()
    const looked = runs.filter((r) => r.node === 'accept')
    assert.deepEqual(
      looked.map((r) => [r.state, r.result, r.tokens]),
      [
        ['done', 'The answer could not be used', 234],
        ['done', 'The answer could not be used', 234],
        ['done', 'New tasks: 1', 234],
        ['done', 'Accepted', 234],
      ],
    )
    // The whole record of each program stays in the container, for its keeper only.
    const records = join(c.home, '.baag/runs')
    const names = readdirSync(records)
    for (const r of runs.filter((r) => r.program)) assert.ok(names.some((n) => n.includes(r.run)))
    const record = join(
      records,
      names.find((n) => n.includes(looked[2].run))!,
    )
    assert.equal(statSync(record).mode & 0o777, 0o600)
    assert.match(gunzipSync(readFileSync(record)).toString(), /^You accept[^]*The refund has no test/)
    // After a month it goes.
    const old = Date.now() / 1000 - 31 * 86400
    utimesSync(record, old, old)
    await c.baag('finish')
    assert.ok(!existsSync(record))
    assert.equal(readdirSync(records).length, names.length - 1)
  },
)

test('a release that the tech lead never accepts is blocked', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const nothing = missed('Something')
  await c.runs(
    ['finish'],
    [nothing, nothing, nothing],
    /could not accept the release\.[^]*Run: baag finish/,
  )
  assert.equal(c.shown().runs.at(-1)!.state, 'failed')
  await c.runs(['finish'], [nothing, nothing, nothing], /The limit of plans is used up\. Run: baag plan/)
  await c.runs(['plan'], [], /planned R1 6 times[^]*Something[^]*R1 is blocked/)
  assert.equal(c.state().state, 'blocked')
})

test('the tech lead sends the release back once for what blocks nothing', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const test = (number: number) => {
    const { answer, ...rest } = missed('No test', { number, title: 'Test', items: ['refund'] })
    return { ...rest, answer: { ...answer, blocks: false } }
  }
  await c.runs(['finish'], [test(2)], /has not accepted the release/)
  // It takes no attempt away from what blocks, also after a new sending of the same edition.
  assert.equal(c.memory().seen[0].failed, 0)
  assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
  resend(c)
  await c.runs(['plan'], [plan({ number: 2, title: 'Test', items: ['refund'] })], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > app.txt'), accepts()], /Next: baag finish/)
  // It writes no task any more. The tester still checks the whole release and knows of it.
  await c.runs(['finish'], [test(3), accepts()], /R1 is published/)
  // Nobody is asked whether it is still wrong, so it cannot send the release back once more.
  const last = c.asked().at(-1)!
  assert.match(last.prompt, /^You check work/)
  assert.doesNotMatch(last.prompt, /What an earlier check has sent back/)
  assert.doesNotMatch(last.schema, /"again"/)
  assert.match(c.asked().at(-1)!.prompt, /In the report of the release already[^]*No test/)
  const { text, stops } = c.state().findings.at(-1)!
  assert.deepEqual([text, stops], ['Accepting the release: No test', false])
  assert.equal(c.state().tasks.length, 2)
})

test('what the tech lead has let go does not come back with a new sending', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const test = (number: number) => {
    const { answer, ...rest } = missed('No test', { number, title: 'Test', items: ['refund'] })
    return { ...rest, answer: { ...answer, blocks: false } }
  }
  await c.runs(['finish'], [test(2)], /has not accepted the release/)
  await c.runs(['do'], [builds('echo 2 > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [test(3), { role: 'tester', fails: 'Broken' }], /No program could do the step/)
  assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
  resend(c)
  const none = { role: 'techlead', answer: { possible: true, reason: '', items: [], tasks: [] } }
  await c.runs(['plan'], [none], /Next: baag finish/)
  // The code is the same, so the tech lead is not asked again.
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.doesNotMatch(c.asked().at(-1)!.prompt, /What an earlier check has sent back/)
})

test('the tech lead cannot accept what it says is blocked', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const { answer, ...rest } = missed('')
  const both = { ...rest, answer: { ...answer, accepted: true } }
  await c.runs(['finish'], [both, both, both], /It says `accepted: true` and `blocks: true`/)
  assert.throws(() => c.git('show', 'main:public/version.json'))
})

test('an answer of the tech lead that contradicts itself publishes nothing', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const extra = { number: 2, title: 'Test the refund', items: ['refund'], careful: true }
  const yes = (answer: ReturnType<typeof missed>) => ({
    ...answer,
    answer: { ...answer.answer, accepted: true },
  })
  await c.runs(
    ['finish'],
    [yes(missed('No test', extra)), yes(missed('No test')), yes(missed('', extra))],
    /could not accept the release\. It says `accepted: true` and also names/,
  )
  // The next look knows what the one before it has named.
  assert.match(c.asked().at(-1)!.prompt, /could not be used[^]*"missing": "No test"/)
  assert.equal(c.memory().approved, undefined)
  assert.equal(c.state().tasks.length, 1)
  assert.throws(() => c.git('show', 'main:public/version.json'))
  // A new task names what it is about, like in every plan.
  await c.runs(
    ['finish'],
    [missed('No test', { ...extra, items: [] }), missed('No test', extra)],
    /Next: baag do 2/,
  )
  assert.match(c.asked().at(-1)!.prompt, /Task 2 names no item/)
  assert.deepEqual([c.state().tasks[1].items, c.state().tasks[1].careful], [['refund'], true])
  // Once no plan is left, a contradiction is a refusal and never a yes.
  await c.runs(['do'], [builds('echo test > refund.test'), accepts(), accepts()], /Next: baag finish/)
  const last = yes(missed('', { ...extra, number: 3, title: 'One more' }))
  await c.runs(['finish'], [last], /One more[^]*used up\. Run: baag plan/)
  assert.throws(() => c.git('show', 'main:public/version.json'))
})

test('the tech lead accepts the version that is published', { skip }, async (t) => {
  const c = await container(t)
  c.commit(c.folder, 'refund.test', 'one\n')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  // Somebody else takes the test away before the first look.
  execFileSync('git', ['rm', '--quiet', 'refund.test'], { cwd: c.folder })
  c.commit(c.folder, 'other.txt', 'fine\n')
  const yes = (run: string) => ({
    role: 'accept',
    run,
    answer: { accepted: true, missing: '', tasks: [] },
  })
  const now = yes('test ! -e refund.test && test -e other.txt && grep -q two app.txt')
  const nobody = [
    { role: 'tester', fails: 'Broken' },
    { role: 'tester', fails: 'Broken' },
  ]
  // One program wrote all of the code, so only the other one checks it.
  await c.runs(['finish'], [now, nobody[0]], /No program could do the step/)
  const { prompt } = c.asked().findLast((a) => a.role === 'accept')!
  assert.match(prompt, /It has not run on exactly this version yet/)
  assert.doesNotMatch(prompt, /The tests pass/)
  const looks = () => c.asked().filter((a) => a.role === 'accept').length
  // The same version is not paid for again, and another command or branch makes another one.
  await c.runs(['finish'], [nobody[0]], /No program could do the step/)
  assert.equal(looks(), 1)
  c.settings({ test: 'grep -qx two app.txt' })
  await c.runs(['finish'], [yes('true'), nobody[0]], /No program could do the step/)
  c.commit(c.folder, 'other.txt', 'better\n')
  await c.runs(['finish'], [yes('grep -q better other.txt'), accepts()], /R1 is published/)
  assert.equal(looks(), 3)
})

test('a run of another executor stays open, whatever its name is', { skip }, async (t) => {
  const c = await container(t)
  c.change((q) => {
    const by = { edition: 1, began: 1, time: Date.now(), author: 'Owner · Other' }
    q.development![1].runs = [{ run: 'roam-live', state: 'open', ...by }]
  })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.deepEqual(
    c.state().open.map((r) => [r.run, r.author]),
    [['roam-live', 'Owner · Other']],
  )
  assert.equal(c.memory().told?.length ?? 0, 0)
})

test('the record of a run has all that was printed', { skip }, async (t) => {
  const c = await container(t)
  const long = 65 * 2 ** 20
  c.settings({ test: `echo first; head -c ${long} /dev/zero | tr '\\0' x; echo; echo last` })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [builds('echo two > app.txt'), { role: 'tester', says: 'No answer' }],
    /No program could do the step/,
  )
  const records = join(c.home, '.baag/runs')
  const recordOf = (node: string) => {
    const { run } = c.shown().runs.find((r) => r.node === node)!
    const name = readdirSync(records).find((n) => n.includes(run))!
    return gunzipSync(readFileSync(join(records, name))).toString()
  }
  const tests = recordOf('tests')
  assert.ok(tests.includes('\nfirst\n') && tests.endsWith('\nlast\n'))
  assert.ok(tests.length > long)
  assert.match(recordOf('check'), /^You [^]*No answer\n[^]*ended with 0/)
  assert.match(recordOf('check'), /No answer too/)
})

test('a refusal without a reason does not get around the limit of plans', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const silent = missed('')
  await c.runs(['finish'], [silent, silent, silent], /could not accept the release/)
  // Two more use up the six plans, and the next refusal is the last word.
  await c.runs(['finish'], [silent, silent, silent], /no reason was given[^]*used up\. Run: baag plan/)
  assert.equal(c.memory().plans, 6)
  await c.runs(['plan'], [], /planned R1 6 times[^]*R1 is blocked/)
  assert.equal(c.state().state, 'blocked')
})

test('a return that was interrupted still counts and gives its reason', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const before = c.memory()
  const more = missed('No test', { number: 2, title: 'Test', items: ['refund'] })
  await c.runs(['finish'], [more], /Next: baag do 2/)
  assert.equal(c.memory().returned, undefined)
  const told = c.state().findings.length
  // This is what is remembered while Baag gets the tasks. Here it had them, and then the
  // container stopped.
  const file = join(c.home, '.baag/work.json')
  const returned = { missing: 'No test', tasks: [2] }
  writeFileSync(file, JSON.stringify({ ...before, plans: 2, returned }))
  await c.runs(['do'], [builds('echo test > test.txt'), accepts()], /Next: baag finish/)
  assert.equal(c.memory().seen[0].failed, 1)
  assert.equal(c.state().findings.length, told + 1)
  assert.equal(c.state().findings.at(-1)!.text, 'Accepting the release: No test')
  // Baag never got these, so nothing was sent back.
  writeFileSync(file, JSON.stringify({ ...c.memory(), returned: { missing: 'x', tasks: [7] } }))
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.state().findings.length, told + 1)
  // The last look at the whole release begins with it.
  assert.match(c.asked().at(-1)!.prompt, /What an earlier check has sent back[^]*: No test/)
  // Asking for another task changes nothing about a release that is published.
  assert.match(await c.baag('do'), /already published, so nothing new is built/)
  assert.equal(c.state().active!.step, waitingWords.en)
})

test('Baag gets the scheme again if it has lost it', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  // As after it was put back from an earlier copy.
  c.change((q) => {
    delete q.development![1].scheme
    delete q.development![1].runs
  })
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  assert.ok(c.shown().scheme)
  assert.ok(['build', 'tests', 'check'].every((id) => c.shown().runs.some((r) => r.node === id)))
  // The reminders of the team lead see how far it is.
  assert.equal(((await looks(c)).news as { d: Development }).d.at, 'check 1')
})

test('a record that cannot be kept stops nothing, and an old one goes by itself', { skip }, async (t) => {
  const c = await container(t)
  const records = join(c.home, '.baag/runs')
  mkdirSync(records, { recursive: true })
  const record = join(records, 'old.log.gz')
  writeFileSync(record, '')
  const old = Date.now() / 1000 - 31 * 86400
  utimesSync(record, old, old)
  // Nothing is in the work, and the keeper looks anyway.
  c.change((q) => void halt(q, Date.now()))
  await looks(c)
  assert.ok(!existsSync(record))
  resend(c)
  // The team lead is still told about the release if the memory is broken.
  const memory = join(c.home, '.baag/work.json')
  writeFileSync(memory, '')
  assert.ok((await looks(c)).news)
  rmSync(memory)
  rmSync(records, { recursive: true })
  // A place where nothing can be written, also not by root.
  symlinkSync('/proc/none', records)
  await c.runs(['plan'], [whole], /Next: baag do 1[^]*was not kept/)
  // Nor does one that is no folder.
  rmSync(records)
  writeFileSync(records, '')
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
})

test(
  'the third return of the whole release goes to the owner, whoever sent it back',
  { skip },
  async (t) => {
    const c = await container(t)
    const next = (number: number) => ({ number, title: 'More ' + number, items: ['refund'] })
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo 1 > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [missed('No test', next(2))], /Next: baag do 2/)
    await c.runs(['do'], [builds('echo 2 > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [finds('Both fail')], /Run: baag plan/)
    await c.runs(['plan'], [plan(next(3))], /Next: baag do 3/)
    await c.runs(['do'], [builds('echo 3 > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [missed('Still no test', next(4))], /has to ask the owner\. Run: baag plan/)
    // Nobody builds the tasks that came with it.
    assert.equal(c.state().tasks.length, 3)
    assert.match(c.asked().at(-1)!.prompt, /All that was sent back so far[^]*No test[^]*Both fail/)
    assert.match(await c.baag('do'), /was not accepted[^]*Still no test/)
    const asks = { possible: false, reason: 'Is a test needed?', items: [], tasks: [] }
    await c.runs(['plan'], [{ role: 'techlead', answer: asks }], /Is a test needed\?/)
    assert.equal(c.shown().runs.at(-1)!.node, 'question')
    assert.match(await c.baag('block'), /is blocked/)
  },
)

test('Baag shows the scheme of the container, also with what comes after it', { skip }, async (t) => {
  const c = await container(t)
  // Both languages are the same scheme, and Baag takes both.
  for (const language of ['en', 'ru'] as const) {
    const { nodes, links } = scheme(language, { branch: 'main', minutes: 60 })
    assert.equal(new Set(nodes.map((n) => n.id)).size, nodes.length)
    const known = new Set(nodes.map((n) => n.id))
    assert.ok(links.every((l) => known.has(l.from) && known.has(l.to)))
    assert.doesNotMatch(JSON.stringify({ nodes, links }), /undefined|\{\w+\}/)
  }
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const shown = c.shown().scheme!
  assert.ok(shown.nodes.some((n) => n.id === 'accept' && n.who === 'Tech lead'))
  const [planning] = c.shown().runs.filter((r) => r.node === 'planning')
  assert.equal(planning.program, 'claude-opus-5-6')

  const later = {
    first: 'roll',
    groups: [{ id: 'later', title: { en: 'Rollout', ru: 'Выкладка' } }],
    nodes: [
      { id: 'roll', group: 'later', kind: 'program', title: { en: 'Rolls it out', ru: 'Выкладывает' } },
    ],
    links: [{ id: 'roll-reads', from: 'roll', to: 'reads' }],
  }
  const file = join(c.home, 'later.json')
  writeFileSync(file, JSON.stringify(later))
  c.settings({ after: 'later.json' })
  c.change((q) => void (q.language = 'ru'))
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const wider = c.shown().scheme!
  assert.equal(wider.nodes.length, shown.nodes.length + 1)
  assert.equal(wider.nodes.find((n) => n.id === 'roll')!.title, 'Выкладывает')
  assert.ok(wider.links.some((l) => l.from === 'wait' && l.to === 'roll'))

  // Trouble with this file does not stop the work.
  writeFileSync(file, JSON.stringify({ ...later, first: 'nothing' }))
  assert.match(await c.baag('do'), /Baag does not take the steps of later\.json/)
  assert.equal(c.shown().scheme!.nodes.length, shown.nodes.length)
  writeFileSync(file, '{')
  assert.match(await c.baag('do'), /The setting after is not used/)
  c.settings({ after: 'later.json' })
  rmSync(file)
  await c.runs(['finish'], [accepts()], /The setting after is not used[^]*R1 is published/)
})

test('an earlier Baag without schemes and runs still hears the steps', { skip }, async (t) => {
  const c = await container(t)
  const steps: string[] = []
  const baag = await between(t, c, (body) => {
    const report = JSON.parse(body).params?.arguments?.report
    if (report?.op !== 'step') return body.replace(/"op":"(scheme|runs)"/, '"op":"unknown"')
    steps.push([report.step, report.role, report.task].filter(Boolean).join(' '))
    const known = ['plan', 'build', 'check', 'publish', 'waiting', 'limit'].includes(report.step)
    return known ? body : body.replace('"op":"step"', '"op":"unknown"')
  })
  c.settings({ baag })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.deepEqual(steps, [
    'plan techlead',
    'build developer 1',
    'check 1',
    'check tester 1',
    'check techlead',
    'check',
    'check tester',
    'publish',
    waitingWords.en,
    'waiting',
  ])
  assert.equal(c.state().active!.step, 'waiting')
  assert.equal(c.shown().scheme, undefined)
})

test('the work goes on by itself once a program may start again', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const until = Date.now() + 2500
  const both = { line: 'x', until, pause: 1 }
  writeFileSync(join(c.home, '.baag/limits.json'), JSON.stringify({ claude: both, codex: both }))
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  assert.ok(Date.now() > until)
})

test('what moves in the branch meanwhile is put together and checked again', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  // Its tests pass with the release alone, and not with what others have pushed.
  c.commit(c.folder, 'other.txt', 'broken\n')
  await c.runs(['finish'], [], /The tests of the product failed[^]*Run: baag plan/)
  c.commit(c.folder, 'other.txt', 'fine\n')
  await c.runs(['plan'], [plan({ number: 2, title: 'Again', items: all })], /Next: baag do 2/)
  await c.runs(['do'], [builds('true'), accepts()], /Next: baag finish/)
  // Somebody is always faster.
  const push = `cd "$HOME/product" && echo $RANDOM$RANDOM > other.txt && git add -A && git commit -qm x && git push -q origin HEAD:main`
  if (!process.env.BAAG_TEST_APART) {
    const checks = Array.from({ length: 5 }, () => accepts({ run: push }))
    await c.runs(['finish'], checks, /moves on faster than it can be checked/)
  }
  await c.runs(['finish'], [accepts()], /R1 is published/)
  // Nobody heard how the push ended, but the commit is there.
  const { pushed: pushing, ...rest } = c.memory()
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...rest, pushing }))
  await c.runs(['finish'], [], /R1 is published/)
})

test('a plan or a branch that leads nowhere is told', { skip }, async (t) => {
  const c = await container(t)
  const tasks = [
    { number: 1, title: 'First', items: all },
    { number: 2, title: 'Second', items: all, after: [1] },
  ]
  await c.runs(['plan'], [plan(...tasks)], /Next: baag do 1/)
  // Somebody else can write tasks too.
  c.change((q) => void (q.development![1].tasks[0].after = [2]))
  await c.runs(['do'], [], /Every open task waits for another one\. Run: baag plan/)
  c.change((q) => void (q.development![1].tasks[0].after = []))
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag do 2/)
  await c.runs(['do'], [builds('true'), accepts()], /Next: baag finish/)
  // Git itself refuses to merge, and there is no conflict that somebody could resolve.
  c.commit(c.folder, 'other.txt', 'fine\n')
  execFileSync('git', ['config', 'merge.ff', 'only'], { cwd: c.folder })
  await c.runs(['finish'], [], /fast-forward/)
  assert.equal(c.shown().runs.at(-1)!.state, 'failed')
})
