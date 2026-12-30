import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer, createServer as createHttp } from 'node:http'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Baag, type Development, waitingWords, waits } from '../integrations/pi-roam/plugin/baag.ts'
import { accept, report, stop } from '../src/development.ts'
import {
  skip,
  together,
  owner,
  plan,
  shown,
  builds,
  accepts,
  finds,
  testsFailed,
  shop,
  container,
  all,
  whole,
  settingsOf,
  older,
  remember,
  resend,
  somebody,
  stays,
} from './pi-roam.ts'
import { sendNow as send } from './released.ts'

// Tasks that are too long for one answer: the first are done, and the last one is open.
const long = (c: Awaited<ReturnType<typeof shop>>, version = 'a'.repeat(40)) => {
  const worker = { ...owner, role: 'viewer', channel: 'mcp', works: true } as const
  const say = (x: object) =>
    c.change((q) => {
      const { mark } = q.development![1].sent!
      accept(q, worker, report.parse({ release: 1, edition: 1, mark, ...x }))
    })
  const text = '"'.repeat(20000)
  const tasks = Array.from({ length: 104 }, (_, i) => ({
    number: i + 1,
    title: 'Task ' + (i + 1),
    text,
    items: i ? [] : all,
    ...(i < 103 ? { state: 'done', version } : {}),
  }))
  say({ op: 'tasks', tasks })
  for (let i = 0; i < 20; i++) say({ op: 'finding', text: '错'.repeat(4000) })
  return say
}

test('the container joins the pages of a long state, and begins again after a change', async (t) => {
  const c = await shop(t)
  const say = long(c)
  const baag = new Baag({ baag: c.origin, key: c.key('work') })
  const first = await baag.call<{ next?: object }>('development')
  assert.ok(first.next)
  const { active: _, ...expected } = JSON.parse(JSON.stringify(c.state()))
  const read = async () => {
    const { active: _, ...d } = (await baag.development()) as unknown as Record<string, unknown>
    return d
  }
  const d = await read()
  for (const [name, value] of Object.entries(expected)) assert.deepEqual(d[name], value, name)
  assert.ok(!('next' in d) && !('total' in d))

  // Something happens after each first page, a number of times.
  const real = globalThis.fetch
  let [changes, firsts] = [0, 0]
  t.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
    const answer = await real(...args)
    if (!String(args[1]?.body).includes('digest')) {
      firsts++
      if (changes-- > 0) say({ op: 'tasks', tasks: [{ number: 104, note: 'Change ' + changes }] })
    }
    return answer
  })
  changes = 2
  const { tasks } = await baag.development()
  assert.deepEqual([firsts, tasks.length, tasks.at(-1)!.note], [3, 104, 'Change 0'])
  ;[changes, firsts] = [Infinity, 0]
  await assert.rejects(baag.development(), /could not be read to its end: .*has changed/)
  assert.equal(firsts, 5)
})

test('the container never takes a part of a long state for the whole', async (t) => {
  const c = await shop(t)
  long(c)
  const baag = new Baag({ baag: c.origin, key: c.key('work') })
  type Page = {
    total?: Record<string, number>
    next?: object
    tasks: Development['tasks']
    findings?: object[]
  }
  let damage = (_page: Page, _last: boolean) => {}
  const real = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
    const answer = await (await real(...args)).json()
    const [content] = answer.result.content
    const page = JSON.parse(content.text)
    damage(page, !page.next)
    content.text = JSON.stringify(page)
    return Response.json(answer)
  })
  // The open task is in the first page only, and the last one has findings.
  const pages: Page[] = []
  damage = (page) => void pages.push(page)
  const { tasks } = await baag.development()
  assert.deepEqual([tasks.length, tasks.at(-1)!.state], [104, 'planned'])
  assert.deepEqual(
    pages.map((page) => page.tasks.some((task) => task.state === 'planned')),
    pages.map((_, i) => i === 0),
  )
  assert.ok(pages.length > 1 && pages.at(-1)!.findings!.length)
  const uncounted = /did not give the same full number of \w+ of the release in every page/
  const cases: [typeof damage, RegExp][] = [
    [(page, last) => void (last && delete page.total), uncounted],
    [(page, last) => void (last || delete page.total), uncounted],
    [(page) => void delete page.total, uncounted],
    [(page) => void delete page.total!.tasks, uncounted],
    [(page, last) => void (last && page.total!.tasks--), uncounted],
    [(page, last) => void (last && delete page.findings), /gave \d+ of 20 entries of findings/],
    // The first page does not say how to go on.
    [(page) => void delete page.next, /gave \d+ of 20 entries of findings/],
  ]
  for (const [of, reason] of cases) {
    damage = of
    await assert.rejects(baag.development(), reason, String(of))
  }
})

test('a release whose state comes in pages is not taken for finished', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [plan({ number: 1, title: 'All', items: all })], /Next: baag do 1/)
  long(c, c.git('rev-parse', 'main'))
  const text = await c.baag('status')
  assert.match(text, /103\. \[done\] Task 103\n104\. \[planned\] Task 104/)
  assert.doesNotMatch(text, /Next: baag finish/)
  assert.match(await c.baag('finish'), /Not every task is done/)
})

test(
  'a plan is complete only if nothing is uncovered, also after a short answer',
  { skip },
  async (t) => {
    const c = await container(t)
    // The studio answers so if the whole answer about the report is too large.
    let short = 0
    const between = createServer(async (req, res) => {
      let body = ''
      for await (const part of req) body += part
      const { authorization = '', accept = '' } = req.headers
      const r = await fetch(c.origin + req.url, {
        method: req.method,
        headers: { authorization, accept, 'content-type': 'application/json' },
        ...(body && { body }),
      })
      let text = await r.text()
      if (body.includes('"op":"tasks"')) {
        short++
        const answer = JSON.parse(text)
        answer.result.content[0].text = JSON.stringify({ saved: true, guidance: 'It is saved.' })
        text = JSON.stringify(answer)
      }
      res.writeHead(r.status, { 'content-type': 'application/json' }).end(text)
    })
    between.listen(0, '127.0.0.1')
    await once(between, 'listening')
    t.after(() => {
      between.close()
      between.closeAllConnections()
    })
    const { port } = between.address() as { port: number }
    c.settings({ baag: 'http://127.0.0.1:' + port })
    await c.runs(
      ['plan'],
      [
        plan({ number: 1, title: 'Cancel', items: ['step'] }),
        plan({ number: 1, title: 'Cancel', items: all }),
      ],
      /Next: baag do 1/,
    )
    assert.equal(short, 2)
    assert.match(c.asked()[1].prompt, /No task covers these items[^:]*: .*refund/)
  },
)

test('a finding reaches Baag once, also after an interruption', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [builds('echo two > app.txt'), finds('No button'), builds('echo three > app.txt'), accepts()],
    /Next: baag finish/,
  )
  const texts = () => c.state().findings.map((f) => f.text)
  assert.equal(texts().length, 1)
  // The command ended before it could say so, and then before it knew the answer.
  const file = join(c.home, '.baag/work.json')
  const untold = { intent: 'finding-1', task: 1, text: 'No label' }
  for (let i = 0; i < 2; i++) {
    writeFileSync(file, JSON.stringify({ ...c.memory(), untold }))
    await c.baag('do')
    assert.deepEqual(texts().slice(1), ['No label'])
    assert.equal(c.memory().untold, undefined)
  }
})

test('only a high or medium risk sends the work back, and a low one is told', { skip }, async (t) => {
  const c = await container(t)
  const found = () =>
    c
      .state()
      .findings.map((f) => [
        f.task,
        f.stops === false ? 'low' : f.level?.split(/[ ,]+/)[2],
        f.text.split('\n')[0],
      ])
  const mixed = (accepted: boolean, ...risks: string[]) => ({
    role: 'tester',
    answer: {
      accepted,
      careful: false,
      findings: risks.map((risk) => ({
        what: 'It is ' + risk,
        way: [{ step: 'Every day', rare: false }],
        how: 'Look',
        risk,
      })),
    },
  })
  const careful = {
    number: 1,
    title: 'All',
    items: ['step', 'balance', 'screen', 'refund'],
    careful: true,
  }
  await c.runs(['plan'], [plan(careful)], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('echo two > app.txt'),
      mixed(false, 'low', 'high', 'medium'),
      builds('echo three > app.txt'),
      // A low risk does not replace the second look, and `accepted` cannot make more of it.
      mixed(true, 'low'),
      mixed(false, 'low'),
    ],
    /Task 1 is accepted[^]*Next: baag finish/,
  )
  const again = c.asked().findLast((a) => a.role === 'developer')!.prompt
  assert.match(again, /It is high[^]*It is medium/)
  assert.doesNotMatch(again, /It is low/)
  assert.deepEqual(found(), [
    [1, 'low', 'It is low'],
    [1, 'high', 'It is high'],
    [1, 'medium', 'It is medium'],
    [1, 'low', 'It is low'],
    [1, 'low', 'It is low'],
  ])
  // The same holds for the whole release. A risk counts also if the tester has accepted.
  await c.runs(['finish'], [mixed(true, 'high')], /was not accepted[^]*Run: baag plan/)
  const more = plan({ number: 2, title: 'More', items: ['refund'], after: [1] })
  await c.runs(['plan'], [more], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo four > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [mixed(true, 'low')], /R1 is published/)
  assert.deepEqual(found().slice(5), [
    [undefined, 'high', 'It is high'],
    [undefined, 'low', 'It is low'],
  ])
})

test('the first look knows what was sent back, and the second one does not', { skip }, async (t) => {
  const c = await container(t)
  const looks = (from: number) =>
    c
      .asked()
      .slice(from)
      .filter((a) => a.role === 'tester')
      .map((a) => /sent back\n\n(.*)/.exec(a.prompt)?.[1])
  const careful = {
    number: 1,
    title: 'All',
    items: ['step', 'balance', 'screen', 'refund'],
    careful: true,
  }
  await c.runs(['plan'], [plan(careful)], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('echo two > app.txt'),
      finds('No button'),
      // Failed tests in between do not take it away.
      builds('echo broken > app.txt'),
      builds('echo three > app.txt'),
      accepts(),
      finds('No label'),
    ],
    /was not accepted 3 times/,
  )
  assert.deepEqual(looks(0), [undefined, 'No button', undefined])
  // It also stays over a new plan.
  await c.runs(['plan'], [plan(careful)], /Next: baag do 1/)
  let from = c.asked().length
  await c.runs(['do'], [builds('true'), accepts(), accepts()], /Next: baag finish/)
  assert.deepEqual(looks(from), ['No button', undefined])
  const again = c.asked().slice(from)
  assert.match(again[1].prompt, /What an earlier check has sent back\n\nNo button\n[^]*\nNo label\n/)
  from = c.asked().length
  await c.runs(['finish'], [finds('Both fail')], /Run: baag plan/)
  await c.runs(
    ['plan'],
    [plan({ number: 2, title: 'Both', items: ['refund'], after: [1] })],
    /Next: baag do 2/,
  )
  await c.runs(['do'], [builds('echo four > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  // Task 2 has an item of task 1, so what was sent back there goes along.
  assert.deepEqual(looks(from), [undefined, 'No button', 'Both fail'])
})

test('what a check has found stays together if the command ends', { skip }, async (t) => {
  const c = await container(t)
  // The studio goes away when the first finding arrives.
  let arrived = () => {}
  let away = true
  const between = createHttp(async (q, r) => {
    let body = ''
    for await (const part of q) body += part
    if (away && body.includes('"op":"finding"')) {
      arrived()
      return void q.socket.destroy()
    }
    const { authorization = '', accept = '' } = q.headers
    const headers = { authorization, accept, 'content-type': 'application/json' }
    const answer = await fetch(c.origin + q.url, {
      method: q.method,
      headers,
      ...(body && { body }),
    })
    r.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text())
  })
  await new Promise<void>((done) => between.listen(0, '127.0.0.1', done))
  t.after(() => between.close())
  c.settings({ baag: 'http://127.0.0.1:' + (between.address() as { port: number }).port })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const stops = async (answers: object[]) => {
    away = true
    const seen = new Promise<void>((done) => (arrived = done))
    c.plays(answers)
    const command = spawn(process.execPath, [join(c.home, 'bin/baag'), 'do'], {
      env: c.env,
      stdio: 'ignore',
    })
    const ended = once(command, 'exit')
    await seen
    command.kill('SIGKILL')
    await ended
    away = false
  }
  const found = (...risks: string[]) =>
    risks.map((risk) => ({
      what: 'It is ' + risk,
      way: [{ step: 'Every day', rare: false }],
      how: 'Look',
      risk,
    }))
  // It is also careful, which nobody knew. The next attempt says so.
  const answer = { accepted: false, careful: true, findings: found('low', 'high') }
  await stops([builds('echo two > app.txt'), { role: 'tester', answer }])
  assert.equal(c.memory().open.attempts, 1)
  assert.match(c.memory().open.findings[0].text, /It is high/)
  // The next command tells what is left.
  assert.match(await c.baag('finish'), /Not every task is done/)
  // The task is accepted, and the check is not paid for again.
  const accepted = { accepted: true, careful: false, findings: found('low') }
  await stops([builds('echo three > app.txt'), accepts(), { role: 'tester', answer: accepted }])
  await c.runs(['do'], [], /No task is open\. Run: baag finish/)
  assert.deepEqual(
    c.state().findings.map((f) => (f.stops === false ? 'low' : 'high')),
    ['low', 'high', 'low'],
  )
  assert.equal(c.state().tasks[0].careful, true)
})

test(
  'what was sent back goes to the tasks that took over, and to the next edition',
  { skip },
  async (t) => {
    const c = await container(t)
    const last = () => /sent back\n\n([^#]*)/.exec(c.asked().at(-1)!.prompt)?.[1]
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const tries = ['two', 'three', 'four'].flatMap((x) => [
      builds(`echo ${x} > app.txt`),
      // A refusal without a reason does not replace the one before.
      x === 'four'
        ? { role: 'tester', answer: { accepted: false, careful: false, findings: [] } }
        : finds('No ' + x),
    ])
    await c.runs(['do'], tries, /was not accepted 3 times/)
    const other = { number: 2, title: 'Step', items: ['step'] }
    const rest = { number: 3, title: 'Rest', items: ['balance', 'screen', 'refund'] }
    await c.runs(['plan'], [plan(other, rest)], /Next: baag do 2/)
    await c.runs(['do'], [builds('true'), accepts()], /Next: baag do 3/)
    assert.match(last()!, /^No two\n[^]*\nNo three\n/)
    assert.match(await c.baag('block', 'It cannot be'), /is blocked/)
    c.approve('Cancel at once')
    const again = { number: 4, title: 'Step', items: ['step'] }
    await c.runs(['plan'], [plan(rest, again)], /Next: baag do 3/)
    // After a sending it is all that BAAG has, whatever was corrected since.
    await c.runs(['do'], [builds('true'), accepts()], /Next: baag do 4/)
    assert.match(last()!, /^No two\n[^]*\nNo three\n/)
    await c.runs(['do'], [builds('true'), accepts()], /Next: baag finish/)
    assert.match(last()!, /^No two\n[^]*\nNo three\n/)
    // All of its items are accepted by now, and what was sent back stays until the release is finished.
    stays(c)
  },
)

test('a push that arrived without an answer is not paid for again', { skip }, async (t) => {
  const real = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  // The connection ends, or the whole command does.
  for (const end of ['exit 1', 'kill -9 $PPID']) {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    const git = join(c.home, 'bin/git')
    writeFileSync(
      git,
      `#!/usr/bin/env bash\n[ "$1" = push ] || exec ${real} "$@"\n${real} "$@"\nrm "$0"\n${end}\n`,
    )
    chmodSync(git, 0o755)
    const killed = end.startsWith('kill')
    await c.runs(['finish'], [accepts()], killed ? /^$/ : /^R1 is published/)
    assert.equal(existsSync(git), false)
    const published = c.git('rev-parse', 'main')
    // Somebody has gone on in the meantime.
    if (killed) {
      execFileSync(real, ['pull', '--quiet', 'origin', 'main'], { cwd: c.folder })
      c.commit(c.folder, 'other.txt', 'other\n')
      await c.runs(['finish'], [], /^R1 is published/)
    }
    assert.equal(c.memory().pushed, published)
    assert.equal(c.state().active!.step, waitingWords.en)
  }
})

test('a tester who finds a task careful is heard, also after an interruption', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const careful = { accepted: true, careful: true, findings: [] }
  const signedOut = { role: 'tester', by: 'codex', fails: 'Please sign in' }
  const first = { role: 'tester', answer: careful }
  await c.runs(['do'], [builds('echo two > app.txt'), first, signedOut], /Please sign in/)
  assert.equal(c.state().tasks[0].careful, true)
  // The container knows it itself, if it ends before Baag has heard it.
  assert.equal(c.memory().open.careful, true)
  // A new plan does not take it back, and its work is looked at twice from the start.
  await c.runs(['plan'], [whole], /checked twice/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts(), signedOut], /Please sign in/)
  // The first look at the same commit is not paid for again.
  await c.runs(['do'], [accepts()], /Next: baag finish/)
})

test('a corrected task is not looked at from the start again', { skip }, async (t) => {
  const c = await container(t)
  const task = { number: 1, title: 'All', items: ['step', 'balance', 'screen', 'refund'], careful: true }
  await c.runs(['plan'], [plan(task)], /Next: baag do 1/)
  const proof = [{ claim: 'It counts', command: 'cat app.txt', output: 'three' }]
  const causes = [
    { finding: 'No button', cause: 'It was hidden.', rule: 'All see it', covers: 'Nothing' },
  ]
  c.plays([
    builds('echo two > app.txt'),
    finds('No button'),
    builds('echo three > app.txt', { answer: { done: true, answer: 'Done', causes, proof } }),
    // It is still wrong. Something else that is new and not high only goes into the report.
    finds('No button'),
    builds('echo four > app.txt'),
    finds('A new wish', 'medium', { again: false, broken: false }),
    // The fresh look of a high-risk task comes once, and two rare things together are no risk.
    finds('Lost after two crashes', 'high', { way: rare }),
  ])
  assert.match(await c.baag('do'), /Task 1 is accepted/)
  const looks = c.asked().filter((a) => a.role === 'tester')
  assert.deepEqual(
    looks.map((a) => /^You check corrections/.test(a.prompt)),
    [false, true, true, false],
  )
  assert.match(looks[1].prompt, /git diff [0-9a-f]{40} [0-9a-f]{40}[^]*"command": "cat app.txt"/)
  assert.match(looks[1].prompt, /What has changed since that check/)
  assert.doesNotMatch(looks[3].prompt, /No button/)
  // The cause is told to the next check and, as it did not hold, to whoever corrects it again.
  assert.match(looks[1].prompt, /The causes that the developer names[^]*It was hidden/)
  assert.doesNotMatch(looks[2].prompt, /It was hidden/)
  const last = c.asked().findLast((a) => a.role === 'developer')!.prompt
  assert.match(last, /2\. No button[^]*Named before as the cause of "No button": It was hidden/)
  for (const { prompt } of looks)
    assert.match(prompt, /\n- `rare` is true[^]*\n  - A repeated click charges/)
  assert.deepEqual(
    c.state().findings.map((f) => [f.text.split('\n')[0], f.level?.slice(0, 7), f.stops]),
    [
      ['No button', 'Level 2', undefined],
      ['No button', 'Level 2', undefined],
      ['A new wish', 'Level 2', false],
      ['Lost after two crashes', 'Level 3', false],
    ],
  )
  // After a return the whole release is not looked at from the start again either.
  await c.runs(['finish'], [finds('Both fail')], /Run: baag plan/)
  const more = { number: 2, title: 'Both', items: ['refund'], after: [1] }
  await c.runs(['plan'], [plan(more)], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo five > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(
    ['finish'],
    [finds('Another wish', 'medium', { again: false, broken: false })],
    /R1 is published/,
  )
  const second = c.asked().at(-1)!.prompt
  assert.match(second, /^You check corrections[^]*sent it back\. Tasks were built since/)
  const [, from] = /What has changed since that check\n\ngit diff ([0-9a-f]{40})/.exec(second)!
  const first = c.asked().findLast((a) => /^You check work[^]*## The whole release/.test(a.prompt))!
  assert.ok(first.prompt.includes(` ${from}\n`))
})

for (const [risk, broken, level] of [
  ['high', false, 'Level 1'],
  ['medium', true, 'Level 2'],
] as const)
  test(
    `a check of corrections sends back what is new only if it blocks (${risk})`,
    { skip },
    async (t) => {
      const c = await container(t)
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      await c.runs(
        ['do'],
        [
          builds('echo two > app.txt'),
          finds('No button'),
          builds('echo three > app.txt'),
          finds('Money is lost', risk, { again: false, broken }),
          builds('echo four > app.txt'),
          finds('A new wish', 'medium', { again: false, broken: false }),
        ],
        /Task 1 is accepted/,
      )
      const asked = c.asked()
      assert.match(asked[4].prompt, /^You check corrections/)
      assert.match(asked[5].prompt, /What a check has found\n\nMoney is lost/)
      assert.deepEqual(
        c.state().findings.map((f) => [f.text.split('\n')[0], f.level?.slice(0, 7), f.stops]),
        [
          ['No button', 'Level 2', undefined],
          ['Money is lost', level, undefined],
          ['A new wish', 'Level 2', false],
        ],
      )
    },
  )

// Writes down each run of the tests, which fail on a file with the word broken.
const counted = (t: TestContext, c: Awaited<ReturnType<typeof container>>) => {
  // The tests can run as another user, and the container closes its own home for all others.
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'baag-runs-')))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  chmodSync(folder, 0o755)
  const file = join(folder, 'runs')
  writeFileSync(file, '')
  chmodSync(file, 0o666)
  c.settings({ test: `echo run >> '${file}'; ! grep -rq broken --include=*.txt .` })
  let before = 0
  // How often they ran since the last question.
  const since = () => {
    const now = readFileSync(file, 'utf8').split('\n').length - 1
    const more = now - before
    before = now
    return more
  }
  return Object.assign(since, { file })
}
const highRisk = plan({ number: 1, title: 'All', items: all, careful: true })
const says = (proof?: object[]) => ({ answer: { done: true, answer: 'Done', proof } })

test('an answer without a proof is a refused attempt and starts no check', { skip }, async (t) => {
  const blank = (field: string) => [...shown, { ...shown[0], [field]: ' \n' }]
  for (const proof of [undefined, [], blank('claim'), blank('command'), blank('output')]) {
    const c = await container(t)
    const runs = counted(t, c)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(
      ['do'],
      [
        builds('echo two > app.txt', says(proof)),
        // The work is still there and only has to be proved.
        builds('test "$(cat app.txt)" = two'),
        accepts(),
      ],
      /Task 1 is accepted/,
    )
    const [, first, second, check] = c.asked()
    assert.doesNotMatch(first.prompt, /The proof is missing/)
    assert.match(second.prompt, /## What a check has found\n\nThe proof is missing\.[^]*`output`/)
    assert.equal(check.role, 'tester')
    assert.doesNotMatch(check.prompt, /The proof is missing/)
    assert.match(check.prompt, /"output": "As it should be"/)
    assert.equal(runs(), 1)
    assert.equal(c.state().findings.length, 1)
    assert.match(c.state().findings[0].text, /^The proof is missing/)
  }
})

test('three answers without a proof end like three refused attempts', { skip }, async (t) => {
  const c = await container(t)
  const runs = counted(t, c)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const work = builds('echo two > app.txt', says([]))
  await c.runs(['do'], [work, work, work], /was not accepted 3 times[^]*The proof is missing/)
  assert.equal(runs(), 0)
  assert.equal(c.state().tasks[0].state, 'planned')
  assert.match(await c.baag('status'), /Next: baag plan/)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.match(c.asked().at(-1)!.prompt, /1\. The proof is missing[^]*3\. The proof is missing/)
})

test(
  'work of an earlier container is checked without a proof and keeps its findings',
  { skip },
  async (t) => {
    const c = await container(t)
    const runs = counted(t, c)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const signedOut = { role: 'tester', by: 'codex', fails: 'Please sign in' }
    await c.runs(['do'], [builds('echo two > app.txt'), signedOut], /Please sign in/)
    const { seen: _, ...memory } = c.memory()
    delete memory.open.proof
    writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify(memory))
    runs()
    // It was already built, so it is not sent back for the proof.
    await c.runs(['do'], [accepts()], /Next: baag finish/)
    assert.equal(runs(), 1)

    // One that such a container has sent back still has its finding when the proof is missing.
    const other = await container(t)
    await other.runs(['plan'], [whole], /Next: baag do 1/)
    const fails = (by: string) => ({ role: 'developer', by, fails: 'Please sign in' })
    await other.runs(
      ['do'],
      [builds('echo two > app.txt'), finds('No button'), fails('claude'), fails('codex')],
      /Please sign in/,
    )
    const { seen: __, ...earlier } = other.memory()
    earlier.open.author = 'claude'
    writeFileSync(join(other.home, '.baag/work.json'), JSON.stringify(earlier))
    await other.runs(
      ['do'],
      [builds('true', says([])), builds('echo three > app.txt'), accepts()],
      /Next: baag finish/,
    )
    assert.match(other.asked().at(-1)!.prompt, /an earlier check has sent back\n\nNo button/i)
  },
)

test('the tests run before every check', { skip }, async (t) => {
  const c = await container(t)
  const runs = counted(t, c)
  const task = (number: number, item: string, careful = false) => ({
    number,
    title: 'Task ' + number,
    items: [item],
    careful,
  })
  await c.runs(
    ['plan'],
    [plan(task(1, 'step'), task(2, 'balance', true), task(3, 'screen'), task(4, 'refund', true))],
    /Next: baag do 1/,
  )
  await c.runs(['do'], [builds('echo 1 > app.txt'), accepts()], /Next: baag do 2/)
  assert.equal(runs(), 1)
  await c.runs(['do'], [builds('echo 2 > app.txt'), accepts(), accepts()], /Next: baag do 3/)
  assert.equal(runs(), 2)
  // The tester names it high-risk.
  const named = accepts({ answer: { accepted: true, careful: true, findings: [] } })
  await c.runs(['do'], [builds('echo 3 > app.txt'), named, accepts()], /Next: baag do 4/)
  assert.equal(runs(), 2)
  // The first look, two checks of corrections and the second look.
  await c.runs(
    ['do'],
    [
      builds('echo 4 > app.txt'),
      finds('No button'),
      builds('echo 5 > app.txt'),
      finds('No button'),
      builds('echo 6 > app.txt'),
      accepts(),
      accepts(),
    ],
    /Next: baag finish/,
  )
  assert.equal(runs(), 4)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(runs(), 1)
  // What is published already is not checked again.
  await c.runs(['finish'], [], /R1 is published/)
  assert.equal(runs(), 0)
})

test('another tester who takes over goes on with the same check', { skip }, async (t) => {
  const c = await container(t)
  const runs = counted(t, c)
  const { test: command } = settingsOf(c)
  const tester = ['first', 'second'].map((model) => ({ program: 'codex', model, effort: 'high' }))
  c.settings({ test: command, roles: { tester } })
  await c.runs(['plan'], [highRisk], /Next: baag do 1/)
  const fails = { role: 'tester', fails: 'Broken pipe' }
  const work = [builds('echo two > app.txt'), fails, accepts()]
  // The command ends before the second look, which gets a run of its own later.
  await c.runs(['do'], [...work, fails, fails], /No program could do the step/)
  assert.equal(runs(), 2)
  await c.runs(['do'], [fails, accepts()], /Next: baag finish/)
  assert.equal(runs(), 1)
})

test('tests that fail before the second look send the work back', { skip }, async (t) => {
  const c = await container(t)
  const runs = counted(t, c)
  const { test: command } = settingsOf(c)
  // Only the second run fails.
  c.settings({ test: `${command} && [ "$(wc -l < '${runs.file}')" != 2 ]` })
  await c.runs(['plan'], [highRisk], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('echo two > app.txt'),
      accepts(),
      // The second tester is not asked before the correction.
      builds('echo three > app.txt'),
      accepts(),
    ],
    /Task 1 is accepted/,
  )
  assert.equal(runs(), 3)
  const [, , first, correction, second] = c.asked()
  assert.match(first.prompt, /"output": "As it should be"/)
  assert.match(correction.prompt, /## What a check has found\n\nThe tests of the product failed/)
  // The first look still counts, and the second one is fresh.
  assert.match(second.prompt, /There is none for you/)
  assert.doesNotMatch(second.prompt, /The tests of the product failed|As it should be/)
  assert.deepEqual(
    c.state().findings.map((f) => f.text),
    [testsFailed],
  )
})

const corrects = (run: string, cause: string) => {
  const causes = [{ finding: 'Charged twice', cause, rule: 'Once', covers: 'Nothing' }]
  return builds(run, { answer: { done: true, answer: 'Done', causes, proof: shown } })
}
test(
  'a cause is told until a check has judged it, and called wrong only if it was',
  { skip },
  async (t) => {
    const c = await container(t)
    c.settings({ test: 'test "$(cat app.txt)" != broken' })
    const task = {
      number: 1,
      title: 'All',
      items: ['step', 'balance', 'screen', 'refund'],
      careful: true,
    }
    await c.runs(['plan'], [plan(task)], /Next: baag do 1/)
    c.plays([
      builds('echo two > app.txt'),
      finds('Charged twice', 'high'),
      corrects('echo broken > app.txt', 'No key'),
      corrects('echo three > app.txt', 'A typo'),
      accepts(),
      finds('Something else'),
    ])
    assert.match(await c.baag('do'), /was not accepted 3 times/)
    const checks = c.asked().filter((a) => a.role === 'tester')
    assert.match(checks[1].prompt, /No key[^]*A typo/)
    assert.doesNotMatch(checks[2].prompt, /No key/)
    assert.equal(c.memory().seen[1].past.length, 3)
    assert.doesNotMatch(c.memory().seen[1].past.join(), /Named before as the cause/)
  },
)

// Neither a refusal by Git nor one of a tester who names nothing has judged a cause.
const silent = { role: 'tester', answer: { accepted: false, careful: false, findings: [] } }
for (const [what, first] of [
  ['Git refuses the attempt', [corrects('mkdir sub; cd sub; git init -q', 'No key')]],
  ['the tester names nothing', [corrects('echo four > app.txt', 'No key'), silent]],
] as const)
  test(`a cause is told again if ${what}`, { skip }, async (t) => {
    const c = await container(t)
    await c.runs(['plan'], [plan({ number: 1, title: 'All', items: all })], /Next: baag do 1/)
    c.plays([
      builds('echo two > app.txt'),
      finds('Charged twice', 'high'),
      ...first,
      corrects('rm -rf sub; echo five > app.txt', 'A typo'),
      finds('Charged twice', 'high'),
    ])
    assert.match(await c.baag('do'), /was not accepted 3 times/)
    assert.match(c.asked().at(-1)!.prompt, /"cause": "No key"[^]*"cause": "A typo"/)
  })

const looksOf = (c: Awaited<ReturnType<typeof container>>) => c.asked().filter((a) => a.role === 'tester')
const levels = (c: Awaited<ReturnType<typeof container>>) =>
  c.state().findings.map((f) => [f.text.split('\n')[0], f.level?.slice(0, 7), f.stops])
const everything = /^You check work of someone else/
const asksAgain = ({ schema }: { schema: string }) => /"again"/.test(schema)
const unlikely = (what: string, again: boolean) => finds(what, 'high', { way: rare, again })

for (const way of ['a new plan', 'a new sending'])
  test(`a full look after ${way} sends back again what is not corrected`, { skip }, async (t) => {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const lost = [1, 2, 3].flatMap((n) => [builds(`echo ${n} > app.txt`), finds('Lost')])
    await c.runs(['do'], lost, /was not accepted 3 times/)
    if (way === 'a new sending') {
      c.change((q) => {
        const { edition, mark } = c.state()
        stop(q, owner, { release: 1, edition, mark: mark! })
      })
      resend(c)
    }
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const from = looksOf(c).length
    const before = c.state().findings.length
    const both = unlikely('Lost', true)
    both.answer.findings.push(...unlikely('A new rare case', false).answer.findings)
    await c.runs(
      ['do'],
      [builds('echo four > app.txt'), both, corrects('echo five > app.txt', 'No key'), accepts()],
      /Task 1 is accepted/,
    )
    const [full, correction] = looksOf(c).slice(from)
    assert.match(full.prompt, everything)
    assert.match(full.prompt, /What an earlier check has sent back\n\nLost/)
    assert.ok(asksAgain(full))
    assert.match(correction.prompt, /^You check corrections/)
    assert.doesNotMatch(correction.prompt, /A new rare case/)
    assert.deepEqual(levels(c).slice(before).toSorted(), [
      ['A new rare case', 'Level 3', false],
      ['Lost', 'Level 1', undefined],
    ])
  })

test('a new rare finding stops nothing in a full look with earlier ones', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const lost = [1, 2, 3].flatMap((n) => [builds(`echo ${n} > app.txt`), finds('Lost')])
  await c.runs(['do'], lost, /was not accepted 3 times/)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const work = [builds('echo four > app.txt'), unlikely('A new rare case', false)]
  await c.runs(['do'], work, /Task 1 is accepted/)
  assert.deepEqual(levels(c).at(-1), ['A new rare case', 'Level 3', false])
})

test('the whole release is sent back again for what is not corrected', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [finds('Lost')], /Run: baag plan/)
  // Without an earlier finding nobody is asked whether it is one.
  assert.ok(!asksAgain(looksOf(c).at(-1)!))
  const more = (number: number) => plan({ number, title: 'More', items: ['refund'], after: [1] })
  await c.runs(['plan'], [more(2)], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [unlikely('Lost', true)], /was not accepted[^]*Run: baag plan/)
  assert.ok(asksAgain(looksOf(c).at(-1)!))
  assert.deepEqual(levels(c), [
    ['Lost', 'Level 2', undefined],
    ['Lost', 'Level 1', undefined],
  ])
  await c.runs(['plan'], [more(3)], /Next: baag do 3/)
  await c.runs(['do'], [builds('echo four > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [unlikely('A new rare case', false)], /R1 is published/)
  assert.deepEqual(levels(c).at(-1), ['A new rare case', 'Level 3', false])
})

test('causes go along with earlier findings in a full look and are judged there', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const lost = [1, 2, 3].flatMap((n) => [builds(`echo ${n} > app.txt`), finds('Lost')])
  await c.runs(['do'], lost, /was not accepted 3 times/)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      corrects('echo four > app.txt', 'No key'),
      unlikely('Lost', true),
      builds('echo five > app.txt'),
      accepts(),
    ],
    /Task 1 is accepted/,
  )
  const [full, correction] = looksOf(c).slice(-2)
  assert.match(full.prompt, everything)
  assert.match(full.prompt, /The causes that the developer names[^]*No key/)
  // It did not hold, so whoever corrects it next reads that.
  assert.doesNotMatch(correction.prompt, /The causes that the developer names/)
  const last = c.asked().findLast((a) => a.role === 'developer')!.prompt
  assert.match(last, /Named before as the cause of "Charged twice": No key/)
})

for (const careful of [false, true])
  test(
    `a refusal without a reason leads to a full look${careful ? ', and a second one of a high-risk task' : ''}`,
    { skip },
    async (t) => {
      const c = await container(t)
      await c.runs(['plan'], [careful ? highRisk : whole], /Next: baag do 1/)
      const signedOut = { role: 'tester', by: 'codex', fails: 'Please sign in' }
      await c.runs(
        ['do'],
        [
          builds('echo two > app.txt'),
          finds('No button'),
          builds('echo three > app.txt'),
          silent,
          builds('echo four > app.txt'),
          signedOut,
        ],
        /Please sign in/,
      )
      // It is the same after an interruption.
      const answers = careful ? [accepts(), accepts()] : [accepts()]
      await c.runs(['do'], answers, /Task 1 is accepted/)
      const [first, correction, , full, second] = looksOf(c)
      assert.match(first.prompt, everything)
      assert.match(correction.prompt, /^You check corrections/)
      assert.match(full.prompt, everything)
      assert.match(full.prompt, /What an earlier check has sent back\n\nNo button/)
      assert.ok(asksAgain(full))
      assert.equal(!!second, careful)
      if (!second) return
      assert.match(second.prompt, everything)
      assert.doesNotMatch(second.prompt, /No button/)
      assert.ok(!asksAgain(second))
    },
  )

test('work that fails again after a new plan goes to the owner', { skip }, async (t) => {
  const c = await container(t)
  const thrice = (what: string) =>
    [1, 2, 3].flatMap((n) => [builds(`echo ${what}${n} > app.txt`), finds(what + n)])
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], thrice('One'), /was not accepted 3 times/)
  // Asking for the same once more does not count it again.
  assert.match(await c.baag('do'), /was not accepted 3 times/)
  // The tech lead sees all of it and divides the work. A text that is too long is refused.
  const long = plan({
    number: 1,
    title: 'All',
    items: ['step', 'balance', 'screen', 'refund'],
    text: 'x'.repeat(5001),
  })
  const parts = plan(
    { number: 2, title: 'Step', items: ['step'] },
    { number: 3, title: 'Rest', items: ['balance', 'screen', 'refund'] },
  )
  await c.runs(['plan'], [long, parts], /Next: baag do 2/)
  assert.match(c.asked().at(-2)!.prompt, /1\. One1[^]*2\. One2[^]*3\. One3/)
  assert.match(c.asked().at(-1)!.prompt, /has 5001 characters, and 5000 is the most/)
  await c.runs(['do'], thrice('Two'), /was not accepted 3 times/)
  assert.match(c.asked().findLast((a) => a.role === 'developer')!.prompt, /3\. One3[^]*5\. Two2/)
  // Another plan is no answer any more, only a question is.
  const asks = { possible: false, reason: 'Should it stop or go on?', items: ['step'], tasks: [] }
  await c.runs(['plan'], [parts, { role: 'techlead', answer: asks }], /Should it stop or go on/)
  assert.match(c.asked().at(-1)!.prompt, /## Ask the owner/)
  assert.match(await c.baag('block'), /is blocked/)
  assert.match(c.state().blocked!.reason, /Should it stop/)
  // The owner has decided, so it is planned and counted anew.
  c.approve('Cancel at once')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo done > app.txt'), accepts()], /Next: baag finish/)
})

test('what a check has found is neither lost nor made harmless', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const finding = { way: [{ step: 'Every day', rare: false }], how: 'x'.repeat(500), risk: 'low' }
  const findings = Array.from({ length: 12 }, (_, i) => ({ what: `Wish ${i}.`, ...finding }))
  const careful = (what: string) => {
    const { role, answer } = finds(what)
    return { role, answer: { ...answer, careful: true } }
  }
  c.plays([
    builds('echo two > app.txt'),
    {
      role: 'tester',
      answer: {
        accepted: false,
        careful: false,
        findings: [...findings, ...finds('Lost').answer.findings],
      },
    },
    builds('true'),
    // Whoever checks it again cannot call it rare as long as it is not corrected.
    finds('Lost', 'high', { way: rare }),
    builds('true'),
    careful('Lost'),
  ])
  assert.match(await c.baag('do'), /was not accepted 3 times/)
  const told = () =>
    c
      .state()
      .findings.map((f) => f.text)
      .join('\n')
  for (const { what } of findings) assert.ok(told().includes(what), what)
  assert.equal(c.state().findings.filter((f) => f.text.startsWith('Lost') && f.stops !== false).length, 3)
  // A tester has called it careful, and another number does not change that.
  // This also holds if Baag has not heard it and a first plan forgets half of the items.
  c.change((q) => delete q.development![1].tasks[0].careful)
  const half = { number: 1, title: 'Half', items: ['step', 'balance'] }
  const other = { number: 2, title: 'Rest', items: ['refund', 'screen'] }
  await c.runs(
    ['plan'],
    [plan(half), plan(half, other)],
    /Half \(checked twice\)\n2.*Rest \(checked twice\)/,
  )
  await c.runs(
    ['plan'],
    [plan({ number: 2, title: 'All', items: ['step', 'balance', 'screen', 'refund'] })],
    /checked twice/,
  )
  // The release is blocked before the second look, and the first one is told all the same.
  const memory = c.memory()
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...memory, runs: 38 }))
  const proof = [{ claim: 'Lost is corrected', command: 'cat app.txt', output: 'three' }]
  const built = builds('echo three > app.txt', { answer: { done: true, answer: 'Done', proof } })
  await c.runs(['do'], [built, finds('A last wish', 'low', { again: false })], /is blocked/)
  assert.match(c.asked().at(-1)!.prompt, /Lost is corrected/)
  assert.match(told(), /A last wish/)
  // The second look does not get what the proof says about the findings.
  c.approve('Cancel at once')
  await c.runs(
    ['plan'],
    [plan({ number: 2, title: 'All', items: ['step', 'balance', 'screen', 'refund'] })],
    /do 2/,
  )
  await c.runs(['do'], [built, accepts(), accepts()], /Next: baag finish/)
  assert.match(c.asked().at(-2)!.prompt, /Lost is corrected/)
  assert.doesNotMatch(c.asked().at(-1)!.prompt, /Lost/)
})

test('findings wait for a new key if the old one ends during a check', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  let ended = true
  const server = createHttp(async (q, r) => {
    let body = ''
    for await (const part of q) body += part
    if (ended && body.includes('"op":"finding"')) return void r.writeHead(401).end('The key has ended')
    const { authorization = '', accept = '' } = q.headers
    const a = await fetch(c.origin + q.url, {
      method: q.method,
      headers: { authorization, accept, 'content-type': 'application/json' },
      ...(body && { body }),
    })
    r.writeHead(a.status, { 'content-type': 'application/json' }).end(await a.text())
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => void server.close().closeAllConnections())
  c.settings({ baag: 'http://127.0.0.1:' + (server.address() as { port: number }).port })
  c.plays([builds('echo two > app.txt'), finds('A wish', 'low')])
  assert.match(await c.baag('do'), /Baag answered 401/)
  assert.equal(c.state().findings.length, 0)
  ended = false
  await c.runs(['do'], [], /Run: baag finish/)
  assert.match(c.state().findings[0].text, /A wish/)
  // After a return the check of the whole release only repeats the steps of the findings.
  await c.runs(['finish'], [finds('Both fail')], /Run: baag plan/)
  await c.runs(['plan'], [plan({ number: 2, title: 'Both', items: ['refund'] })], /Next: baag do 2/)
  const fails = { role: 'tester', fails: 'Broken pipe' }
  const again = [builds('echo three > app.txt'), finds('No button'), builds('echo four > app.txt'), fails]
  await c.runs(['do'], again, /could do the step/)
  // A check of corrections is not told to try everything, also if an earlier container kept no proof.
  const { proof: _, ...open } = c.memory().open
  remember(c, { open })
  await c.runs(['do'], [accepts()], /Next: baag finish/)
  assert.match(c.asked().at(-1)!.prompt, /There is none\. Repeat the steps/)
  await c.runs(['finish'], [accepts()], /is published/)
  assert.match(c.asked().at(-1)!.prompt, /There is none\. Repeat the steps[^]*Both fail/)
})

test('work that waits for its check is not taken for merged', { skip }, async (t) => {
  const c = await container(t)
  const one = { number: 1, title: 'One', items: ['step', 'balance'] }
  await c.runs(['plan'], [plan(one, { number: 2, title: 'Two', items: ['refund', 'screen'] })], /do 1/)
  const signedOut = { role: 'tester', by: 'codex', fails: 'Please sign in' }
  // After a sending the server of the code answers only when the task is built already.
  c.commit(c.folder, 'other.txt', 'other\n')
  await c.baag('block', 'No tester')
  c.change((q) => send(q, owner, { release: 1, edition: 1 }))
  execFileSync('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD~1'], { cwd: c.folder })
  const away = c.remote + '-away'
  t.after(() => rmSync(away, { recursive: true, force: true }))
  renameSync(c.remote, away)
  await c.runs(['plan'], [plan(one, { number: 2, title: 'Two', items: ['refund', 'screen'] })], /do 1/)
  await c.runs(['do'], [builds('echo two > one.txt'), signedOut], /Please sign in/)
  renameSync(away, c.remote)
  await c.runs(['do'], [accepts()], /Next: baag do 2/)
  assert.doesNotMatch(c.asked().at(-1)!.prompt, /Merged from the branch/)
  // The next task has it.
  await c.runs(
    ['do'],
    [builds('test -e other.txt && echo two > two.txt'), accepts()],
    /Next: baag finish/,
  )
  assert.match(c.asked().at(-1)!.prompt, /Merged from the branch/)
})

test('a new edition begins with what came into the branch meanwhile', { skip }, async (t) => {
  const c = await container(t)
  const two = [
    { number: 1, title: 'One', items: ['step', 'balance'] },
    { number: 2, title: 'Two', items: ['refund', 'screen'] },
  ]
  await c.runs(['plan'], [plan(...two)], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt; echo 1 > one.txt'), accepts()], /Task 1 is accepted/)
  // Memory of the container before, and somebody else changes the same line.
  older(c)
  c.commit(c.folder, 'app.txt', 'three\n')
  assert.match(await c.baag('block', 'Another tester'), /is blocked/)
  c.approve('Refund at once', 'refund')
  await c.runs(['plan'], [plan({ ...two[1], number: 3 })], /1\. \[done\] One[^]*Next: baag do 3/)
  assert.match(
    c.asked().at(-1)!.prompt,
    /The branch has moved on[^]*git diff [0-9a-f]{40}\.\.\.[0-9a-f]{40}/,
  )
  await c.runs(
    ['do'],
    [builds('grep -q "<<<<" app.txt && test -e one.txt && echo both > app.txt'), accepts()],
    /Next: baag finish/,
  )
  assert.match(c.asked().at(-1)!.prompt, /Merged from the branch/)
  await c.runs(['finish'], [accepts()], /R1\.2 is published/)
  assert.equal(c.git('show', 'main:app.txt'), 'both')
})

test('a check sees only what gets published', { skip: together }, async (t) => {
  const c = await container(t)
  c.commit(c.folder, '.gitignore', 'lib/\n')
  c.settings({ test: 'test -e lib/pay.js' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('mkdir lib; echo pay > lib/pay.js'),
      builds('mkdir -p lib; echo pay > lib/pay.js; git add -f lib/pay.js'),
      // What the first look leaves behind is gone before the second one.
      {
        ...accepts(),
        answer: { accepted: true, careful: true, findings: [] },
        run: 'echo 1 > lib/left',
      },
      accepts({ run: 'test ! -e lib/left' }),
    ],
    /Next: baag finish/,
  )
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:lib/pay.js'), 'pay')
})

test('trouble of the programs is told and changes nothing', { skip }, async (t) => {
  const c = await container(t)
  const signedOut = (by: string) => ({ role: 'techlead', by, fails: 'Please sign in' })
  await c.runs(
    ['plan'],
    [signedOut('claude'), signedOut('codex')],
    /Tell the person what is wrong[^]*Please sign in[^]*Please sign in/,
  )
  assert.deepEqual(c.state().tasks, [])
  await c.runs(['plan'], [plan({ number: 1, title: 'All', items: all })], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  // Publishing goes on where it stopped, without another check.
  c.settings({ publish: 'test -e "$HOME/ready" && echo "$PWD" > "$HOME/published"' })
  await c.runs(['finish'], [accepts()], /Publishing failed/)
  assert.ok(!waits(c.state() as unknown as Development))
  writeFileSync(join(c.home, 'ready'), '')
  await c.runs(['finish'], [], /R1 is published/)
  assert.ok(existsSync(join(c.home, 'published')))

  c.settings({ key: 'wrong' })
  assert.match(await c.baag('status'), /It did not work: .*Baag answered 401/)
  const baag = (scope: string) => new Baag({ baag: c.origin, key: c.key(scope) })
  await baag('work').onlyWork()
  for (const scope of ['write', 'read'])
    await assert.rejects(baag(scope).onlyWork(), /connection with Do the work/)
  await assert.rejects(baag('work').call('prepare', {}), /not found/)
})

test('the container waits when its key has asked too often', async (t) => {
  let asked = 0
  const server = createServer((_, r) => {
    const body = { result: { content: [{ text: '{"saved":true}' }] } }
    r.writeHead(++asked === 1 ? 429 : 200).end(JSON.stringify(body))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const { port } = server.address() as { port: number }
  await new Baag({ baag: 'http://127.0.0.1:' + port, key: 'k' }, [1]).report({})
  assert.equal(asked, 2)
})

const harmless = { broken: false }
const rare = ['It crashes just then.', 'An answer is lost.'].map((step) => ({ step, rare: true }))
const thirdLook = async (t: TestContext) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  for (const n of [2, 3]) {
    await c.runs(['finish'], [finds('A wrong hint', 'medium', harmless)], /not accepted[^]*baag plan/)
    await c.runs(['plan'], [plan({ number: n, title: 'Hint', items: ['step'] })], /Next: baag do/)
    await c.runs(['do'], [builds(`echo ${n} > app.txt`), accepts()], /Next: baag finish/)
  }
  return c
}
test('the last time only what blocks sends a task back', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [highRisk], /Next: baag do 1/)
  const twice = [1, 2].flatMap((n) => [
    builds(`echo ${n} > app.txt`),
    finds('A wrong hint', 'medium', harmless),
  ])
  // It still gets the second look, and this one is the last time too.
  const third = [builds('echo 3 > app.txt'), finds('A wrong hint', 'medium', harmless)]
  await c.runs(
    ['do'],
    [...twice, ...third, finds('A slow page', 'medium', harmless)],
    /Task 1 is accepted[^]*Next: baag finish/,
  )
  // The owner reads what it goes out with, and what was sent back before.
  assert.deepEqual(
    c.state().findings.map((f) => [f.text.split('\n')[0], f.level, f.stops]),
    [
      ['A wrong hint', 'Level 2, medium risk', undefined],
      ['A wrong hint', 'Level 2, medium risk', undefined],
      ['A wrong hint', 'Level 2, medium risk', false],
      ['A slow page', 'Level 2, medium risk', false],
    ],
  )
  // The last check does not begin with them again.
  await c.runs(['finish'], [accepts()], /R1 is published/)
  const [, before] = c.asked().at(-1)!.prompt.split('In the report of the release already')
  assert.match(before, /Level 2, medium risk: A wrong hint[^]*A slow page/)
})

for (const [what, risk, more, stops] of [
  ['harm', 'high', harmless, true],
  ['something that does not work', 'medium', {}, true],
  ['harm that real use does not reach', 'high', { way: rare, again: false }, false],
  ['harm that was sent back and now seems rare', 'high', { way: rare }, true],
  ['harm that the note leaves', 'high', { noted: true }, true],
  ['a small thing', 'medium', harmless, false],
] as const)
  test(`the third check of the release decides about ${what}`, { skip }, async (t) => {
    const c = await thirdLook(t)
    const last = finds('The last one', risk, more)
    await c.runs(['finish'], [last], stops ? /not accepted[^]*Run: baag plan/ : /R1 is published/)
    assert.equal(c.memory().ask, stops || undefined)
    const { text, stops: stopped } = c.state().findings.at(-1)!
    assert.match(text, /^The last one/)
    assert.equal(stopped, stops ? undefined : false)
  })

test('a release that is checked again before the push keeps its count', { skip: together }, async (t) => {
  const c = await thirdLook(t)
  const { commits } = somebody(c, c.git('rev-parse', 'main'))
  const first = { ...finds('Harmless one', 'medium', harmless), run: commits }
  await c.runs(['finish'], [first, finds('Harmless two', 'medium', harmless)], /R1 is published/)
  assert.deepEqual(
    c
      .state()
      .findings.map((f) => [f.text.split('\n')[0], f.stops])
      .slice(-2),
    [
      ['Harmless one', false],
      ['Harmless two', false],
    ],
  )
})

test('without a plan left only what blocks stops the release', { skip }, async (t) => {
  const missing = (blocks: boolean) => ({
    role: 'accept',
    answer: { accepted: false, missing: 'No test', blocks, tasks: [] },
  })
  for (const [answers, says] of [
    [[finds('Small', 'medium', harmless)], /R1 is published/],
    [[finds('No button')], /not accepted[^]*Run: baag plan/],
    [[missing(false), accepts()], /R1 is published/],
    [[missing(true)], /limit of plans is used up/],
  ] as const) {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    remember(c, { plans: 6 })
    await c.runs(['finish'], [...answers], says)
  }
})

test('what was wrong before the release goes into the report and stops nothing', { skip }, async (t) => {
  const c = await container(t)
  const origin = c.git('rev-parse', 'main')
  const old = { old: true, again: false }
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), finds('Old one', 'high', old)], /Next: baag finish/)
  assert.ok(c.asked().at(-1)!.prompt.includes(`## The version before the release\n\nCommit ${origin}.`))
  // A finding that sent the work back is not old when it is still there.
  await c.runs(['finish'], [finds('No button')], /Run: baag plan/)
  await c.runs(['plan'], [plan({ number: 2, title: 'Button', items: ['step'] })], /Next: baag do/)
  await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [finds('No button', 'medium', { old: true })], /Run: baag plan/)
  await c.runs(['plan'], [plan({ number: 3, title: 'Button', items: ['step'] })], /Next: baag do/)
  await c.runs(['do'], [builds('echo four > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [finds('Old two', 'high', old)], /R1 is published/)
  const said = c.state().findings.map((f) => [f.text.split('\n')[0], f.level?.slice(0, 7), f.stops])
  assert.deepEqual(said, [
    ['Old one', 'Level 1', false],
    ['No button', 'Level 2', undefined],
    ['No button', 'Level 2', undefined],
    ['Old two', 'Level 1', false],
  ])
  assert.match(c.state().findings[0].text, /It was like this before the release already\.\n/)
  // Now the branch has work of the release, so nothing there is from before.
  assert.match(await c.baag('block', 'Again'), /R1 is blocked/)
  resend(c)
  await c.runs(['plan'], [plan({ number: 4, title: 'More', items: ['step'] })], /Next: baag do/)
  await c.runs(
    ['do'],
    [builds('echo five > app.txt'), finds('Third', 'high', old), builds('echo six > app.txt'), accepts()],
    /Next: baag finish/,
  )
  assert.match(c.asked().at(-1)!.prompt, /`old` is always false/)
})

test('without the version that was sent back everything is looked at again', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [finds('No button')], /Run: baag plan/)
  await c.runs(['plan'], [plan({ number: 2, title: 'Button', items: ['step'] })], /Next: baag do/)
  await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
  const { seen } = c.memory()
  remember(c, { seen: { ...seen, 0: { ...seen[0], at: 'f'.repeat(40) } } })
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.match(c.asked().at(-1)!.prompt, /^You check work[^]*No button/)
})

test('what has sent the work back is not old in a later look at everything', { skip }, async (t) => {
  const c = await container(t)
  const lost = (more = {}) => finds('Money is lost', 'high', { old: true, ...more })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [1, 2, 3].flatMap((n) => [builds(`echo ${n}${n} > app.txt`), finds('Money is lost', 'high')]),
    /Run: baag plan/,
  )
  await c.runs(['plan'], [whole], /Next: baag do/)
  await c.runs(
    ['do'],
    [
      builds('echo four > app.txt'),
      lost(),
      builds('echo more > app.txt'),
      lost({ way: rare }),
      builds('echo five > app.txt'),
      accepts(),
    ],
    /Next: baag finish/,
  )
  assert.match(
    c.asked().findLast((a) => /^You check work/.test(a.prompt))!.prompt,
    /^You check work[^]*`again` is true if[^]*Money is lost/,
  )
  await c.runs(['finish'], [finds('Old', 'high', { old: true, again: false })], /R1 is published/)
})

test(
  'after a refusal without a reason the whole release is looked at completely again',
  { skip },
  async (t) => {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [finds('No button')], /Run: baag plan/)
    const nothing = { role: 'tester', answer: { accepted: false, careful: false, findings: [] } }
    for (const [n, answer, says, full] of [
      [2, nothing, /Run: baag plan/, false],
      [3, accepts(), /R1 is published/, true],
    ] as const) {
      await c.runs(['plan'], [plan({ number: n, title: 'Button', items: ['step'] })], /Next: baag do/)
      await c.runs(['do'], [builds(`echo ${n} > ${n}.txt`), accepts()], /Next: baag finish/)
      await c.runs(['finish'], [answer], says)
      const { prompt } = c.asked().at(-1)!
      assert.equal(/^You check work/.test(prompt), full)
      assert.match(prompt, /What an earlier check has sent back\n\nNo button/)
    }
  },
)

test('work of the release that somebody has changed is not from before it', { skip }, async (t) => {
  const c = await container(t)
  const { run, other } = somebody(c, c.git('rev-parse', 'main'))
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.match(await c.baag('block', 'Harm'), /R1 is blocked/)
  run(`cd ${other} && git fetch -q && git reset -q --hard origin/main && echo '{}' > public/version.json`)
  run(`cd ${other} && git commit -qam x && git push -q origin HEAD:main`)
  resend(c)
  await c.runs(['plan'], [whole], /Next: baag do/)
  await c.runs(['do'], [builds('echo a > b.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [finds('Harm', 'high', { old: true, again: false })], /Run: baag plan/)
  for (const { prompt } of c
    .asked()
    .slice(-3)
    .filter((a) => a.role === 'tester'))
    assert.match(prompt, /`old` is always false/)
})

test('only what the note of the owner clearly leaves goes into the report', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
  const again = (note?: string) => c.change((q) => send(q, owner, { release: 1, edition: 1, note }))
  again('Known: the old list. Correct the refund.')
  await c.runs(['plan'], [whole], /Next: baag do/)
  const way = [{ step: 'She pays.', rare: false }, ...rare]
  const left = { noted: true, again: false }
  await c.runs(
    ['do'],
    [
      builds('echo two > app.txt'),
      finds('The refund is wrong'),
      builds('echo three > app.txt'),
      finds('Lost', 'high', { way, again: false }),
    ],
    /Next: baag finish/,
  )
  assert.match(
    c.state().findings[1].text,
    /gets there: She pays\. It crashes just then\. An answer is lost\.\n  What hardly ever happens: It crashes just then\. An answer is lost\.\n/,
  )
  // Harm stops the release whatever the note says. The rest is told, so nothing is left out in silence.
  await c.runs(['finish'], [finds('Money is lost', 'high', left)], /Run: baag plan/)
  await c.runs(['plan'], [plan({ number: 2, title: 'Money', items: ['step'] })], /Next: baag do/)
  await c.runs(['do'], [builds('echo four > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [finds('The old list', 'medium', left)], /R1 is published/)
  const { text, stops } = c.state().findings.at(-1)!
  assert.match(text, /The note of the owner leaves it as it is for now\./)
  assert.equal(stops, false)
  for (const { prompt } of c.asked().filter((a) => a.role === 'tester'))
    assert.match(prompt, /## The note of the owner\n\nKnown: the old list\./)
})

test('without a note nothing is left for later', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('echo two > app.txt'),
      finds('No button', 'medium', { noted: true }),
      builds('echo three > app.txt'),
      accepts(),
    ],
    /Next: baag finish/,
  )
  assert.equal(c.state().findings[0].stops, undefined)
})

test(
  'two rare steps do not let out what has sent the task back before a new plan',
  { skip },
  async (t) => {
    const c = await container(t)
    const lost = (more = {}) => finds('Money is lost', 'high', more)
    const thrice = [1, 2, 3].flatMap((n) => [builds(`echo ${n}${n} > app.txt`), lost()])
    await c.runs(['plan'], [highRisk], /Next: baag do 1/)
    await c.runs(['do'], thrice, /Run: baag plan/)
    await c.runs(['plan'], [highRisk], /Next: baag do/)
    await c.runs(
      ['do'],
      [builds('echo 4 > app.txt'), lost({ way: rare }), builds('echo 5 > app.txt'), accepts(), accepts()],
      /Task 1 is accepted/,
    )
    assert.equal(c.state().findings.at(-1)!.stops, undefined)
    // The second look does not know what was sent back, so it calls nothing old.
    const looks = c.asked().filter((a) => a.role === 'tester')
    assert.match(looks.at(-1)!.prompt, /^You check work[^]*`old` is always false/)
    assert.match(looks.at(-2)!.prompt, /^You check corrections[^]*Commit [0-9a-f]{40}\. Take/)
  },
)

test('a tester still sees what was sent back and corrected before', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('echo two > app.txt'),
      finds('No button'),
      builds('echo three > app.txt'),
      finds('No total', 'medium', { again: false }),
      builds('echo four > app.txt'),
      accepts(),
    ],
    /Next: baag finish/,
  )
  const [first, second, third] = c.asked().filter((a) => a.role === 'tester')
  const title = /## What was sent back earlier/
  assert.doesNotMatch(first.prompt, title)
  assert.doesNotMatch(second.prompt, title)
  assert.match(third.prompt, /has sent back\n\nNo total[^]*may be corrected\n\nNo button/)
})

test('another note of the owner lets the tech lead look again', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const fails = { role: 'tester', fails: 'Broken' }
  const none = { role: 'techlead', answer: { possible: true, reason: '', items: [], tasks: [] } }
  const looks = () => c.asked().filter((a) => a.role === 'accept').length
  const yes = { role: 'accept', answer: { accepted: true, missing: '', tasks: [] } }
  let before = 0
  for (const [note, count] of [
    ['', 1],
    ['', 1],
    ['The refund comes later.', 2],
    ['The refund comes later.', 2],
    ['Correct the refund.', 3],
  ] as const) {
    if (note) {
      assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
      c.change((q) => send(q, owner, { release: 1, edition: 1, note }))
      await c.runs(['plan'], [none], /Next: baag finish/)
    }
    await c.runs(['finish'], count > before ? [yes, fails] : [fails], /No program could do the step/)
    assert.equal(looks(), count, note)
    before = count
  }
})

for (const lost of [true, false])
  test(
    `work in one commit of somebody else is not older than the release (${lost ? 'new clone' : 'answer lost'})`,
    { skip },
    async (t) => {
      const c = await container(t)
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
      await c.runs(['finish'], [accepts()], /R1 is published/)
      assert.match(await c.baag('block', 'Harm'), /R1 is blocked/)
      const { run, other } = somebody(c, c.git('rev-parse', 'main'))
      // The same files in one commit that knows nothing of the release.
      run(
        `cd ${other} && git fetch -q && git reset -q --hard origin/main && git checkout -q --orphan one`,
      )
      run(`cd ${other} && git commit -qm All && git push -q -f origin HEAD:main`)
      if (lost) {
        remember(c, { pushing: undefined })
        rmSync(c.folder, { recursive: true })
        run(`git clone -q ${c.remote} ${c.folder}`)
        run(`cd ${c.folder} && git config user.name Roam && git config user.email roam@example.com`)
      } else
        remember(c, { pushing: c.memory().pushed ?? c.memory().out, pushed: undefined, out: undefined })
      resend(c)
      await c.runs(['plan'], [whole], /Next: baag do/)
      assert.equal(c.memory().mixed, true)
    },
  )

test('a note does not let out what was sent back under it', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
  const again = (note: string) => c.change((q) => send(q, owner, { release: 1, edition: 1, note }))
  again('The refund is wrong. Correct it. The old list stays.')
  await c.runs(['plan'], [whole], /Next: baag do/)
  const wrong = finds('The refund is wrong')
  await c.runs(
    ['do'],
    [
      builds('echo two > app.txt'),
      wrong,
      builds('echo three > app.txt'),
      finds('The refund is wrong', 'medium', { noted: true, again: true }),
      builds('echo four > app.txt'),
      accepts(),
    ],
    /Next: baag finish/,
  )
  assert.equal(c.state().findings.at(-1)!.stops, undefined)
  await c.runs(
    ['finish'],
    [finds('The old list', 'medium', { noted: true, again: false })],
    /R1 is published/,
  )
  // The whole release is checked with what its tasks were sent back for.
  assert.match(c.asked().at(-1)!.prompt, /may be corrected\n\nThe refund is wrong/)
  // Another note can ask for what the one before it has left.
  assert.match(await c.baag('block', 'The list'), /R1 is blocked/)
  again('Correct the old list.')
  await c.runs(['plan'], [plan({ number: 2, title: 'List', items: ['step'] })], /Next: baag do/)
  await c.runs(['do'], [builds('echo five > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.doesNotMatch(c.asked().at(-1)!.prompt, /In the report of the release already/)
})

test('a second look takes nothing for old that a dropped task was sent back for', { skip }, async (t) => {
  const c = await container(t)
  const thrice = [1, 2, 3].flatMap((n) => [
    builds(`echo ${n}${n} > app.txt`),
    finds('Money is lost', 'high'),
  ])
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], thrice, /Run: baag plan/)
  await c.runs(
    ['plan'],
    [plan({ number: 2, title: 'Anew', items: all, careful: true })],
    /Next: baag do 2/,
  )
  await c.runs(['do'], [builds('echo 4 > app.txt'), accepts(), accepts()], /Task 2 is accepted/)
  const looks = c.asked().filter((a) => a.role === 'tester')
  assert.match(looks.at(-1)!.prompt, /^You check work[^]*`old` is always false/)
})

test('a note does not let out what was sent back under it, also in a full look', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.match(await c.baag('block', 'No bank'), /R1 is blocked/)
  const again = (note: string) => c.change((q) => send(q, owner, { release: 1, edition: 1, note }))
  again('The refund is wrong. Correct it. The old list stays.')
  const wrong = finds('The refund is wrong')
  const thrice = [1, 2, 3].flatMap((n) => [builds(`echo ${n}${n} > app.txt`), wrong])
  await c.runs(['plan'], [whole], /Next: baag do/)
  await c.runs(['do'], thrice, /Run: baag plan/)
  await c.runs(['plan'], [whole], /Next: baag do/)
  const misread = finds('The refund is wrong', 'medium', { noted: true, again: true })
  await c.runs(
    ['do'],
    [builds('echo 4 > app.txt'), misread, builds('echo 5 > app.txt'), accepts()],
    /baag finish/,
  )
  assert.equal(c.state().findings.at(-1)!.stops, undefined)
  const looks = c.asked().filter((a) => a.role === 'tester')
  assert.match(looks.at(-2)!.prompt, /^You check work[^]*wrong[^]*sent back under this note/)
  // The next note can leave it.
  assert.match(await c.baag('block', 'Later'), /R1 is blocked/)
  again('The refund stays wrong for now.')
  await c.runs(['plan'], [plan({ number: 2, title: 'Rest', items: ['refund'] })], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 6 > app.txt'), misread], /Task 2 is accepted/)
  assert.equal(c.state().findings.at(-1)!.stops, false)
})
