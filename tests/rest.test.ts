import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { command } from '../integrations/pi-roam/bin.ts'
import { named, rest, usedUp } from '../integrations/pi-roam/limits.ts'
import { verdict } from '../integrations/pi-roam/link.ts'
import { backlog } from '../src/progress.ts'
import { cycle, skip, start } from './team.ts'

const run = (...args: string[]) => command(['product', ...args])
const claude = "You've hit your session limit · resets "
const codex = 'ERROR: You’ve hit your usage limit. Upgrade to Pro, or try again '
// Two accounts. Each can write and check until its file says that it is used up.
async function accounts(t: TestContext, more: object = {}) {
  const all = await cycle(t)
  const { executors, folder, program, set } = all
  const notes = join(folder, '..')
  const code = (name: string, account: string) => `
appendFileSync(${JSON.stringify(join(notes, 'order'))}, '${name} ')
const used = ${JSON.stringify(join(notes, account + '.used'))}
if (existsSync(used)) {
  if (${/judge/.test(name)} === false) writeFileSync('half.txt', 'half')
  const text = readFileSync(used, 'utf8')
  if ('${account}' === 'openai') console.error('Reading\\n' + text)
  else console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: text }))
  process.exit(1)
}`
  const wrap = (name: string, account: string, as: 'author' | 'judge') => {
    const made = program(
      name,
      `const { appendFileSync } = await import('node:fs')${code(name, account)}
${readFileSync(join(notes, as + '.mjs'), 'utf8')
  .split('\n')
  .slice(3)
  .join('\n')}`,
    )
    return { ...made, account }
  }
  Object.assign(executors, {
    opus: wrap('opus', 'anthropic', 'author'),
    astra: wrap('astra', 'openai', 'author'),
    'judge-opus': wrap('judge-opus', 'anthropic', 'judge'),
    'judge-astra': wrap('judge-astra', 'openai', 'judge'),
  })
  set({ developer: ['opus', 'astra'], tester: ['judge-astra', 'judge-opus'], ...more })
  const limits = join(notes, 'state/.limits')
  const file = (account: string) => join(limits, account + '.json')
  return {
    ...all,
    order: () => readFileSync(join(notes, 'order'), 'utf8').trim(),
    limit: (account: string, text: string) => writeFileSync(join(notes, account + '.used'), text),
    // The time has come, and the account works again.
    renew: (account: string) => {
      rmSync(join(notes, account + '.used'), { force: true })
      const limit = JSON.parse(readFileSync(file(account), 'utf8'))
      writeFileSync(file(account), JSON.stringify({ ...limit, until: Date.now() - 1 }))
    },
    rests: (account: string) => existsSync(file(account)),
  }
}

test('the words of a limit and the time in them', () => {
  const now = new Date(2026, 11, 26, 14, 30).getTime()
  const at = (text: string) => {
    const until = named(text, now)
    return until && new Date(until - 60000).toString().slice(0, 21)
  }
  assert.equal(at(claude + '3:45pm'), 'Sat Dec 26 2026 15:45')
  assert.equal(at(claude + '3pm (America/Montevideo)'), 'Sat Dec 26 2026 15:00')
  assert.equal(at(claude + '9am'), 'Sun Dec 27 2026 09:00')
  assert.equal(at(claude + 'Mon 12:00am'), 'Mon Dec 28 2026 00:00')
  assert.equal(at(claude + 'Sat 1pm'), 'Sat Jan 02 2027 13:00')
  assert.equal(at(claude + 'Jan 2 at 12pm'), 'Sat Jan 02 2027 12:00')
  assert.equal(at(codex + 'at 3:45 PM.'), 'Sat Dec 26 2026 15:45')
  assert.equal(at(codex + 'at Jan 2nd, 2027 3:36 PM.'), 'Sat Jan 02 2027 15:36')
  assert.equal(at(codex + 'at Mar 20th, 2028 3:36 PM.'), undefined)
  assert.equal(at(codex + 'later.'), undefined)
  // Just over, so it is not the same time tomorrow.
  assert.equal(at(claude + '2:29pm'), undefined)

  for (const line of [
    claude + '3pm',
    // As Claude Code 2.1.358 says it for the window of five hours.
    "You've hit your 5-hour limit · resets 8:15am (Europe/Berlin)",
    'Your organization is out of usage credits',
    'Your workspace is out of credits',
    'You hit your spend cap',
    'Credit balance is too low',
    "You've hit your weekly limit",
    "You've hit your Opus limit · resets 3:45pm",
    "You've hit your monthly spend limit",
    "You're out of usage credits",
    codex,
  ])
    assert.equal(usedUp(['Something', line]), line.trim())
  for (const line of [
    'I read "You\'ve hit your session limit" in the text',
    'Server is temporarily limiting requests (not your usage limit)',
    'The limit of refunds is 120',
  ])
    assert.equal(usedUp([line]), undefined)

  // Without a time the pause grows, and the next success ends it.
  let last = rest('a', 'x', undefined, now)
  const pauses = [last]
  for (let i = 0; i < 6; i++) pauses.push((last = rest('a', 'x', last, last.until)))
  assert.deepEqual(
    pauses.map((p, i) => (p.until - (i ? pauses[i - 1].until : now)) / 60000),
    [15, 30, 60, 120, 240, 360, 360],
  )
})

test('the next executor goes on when an account is used up', { skip }, async (t) => {
  const all = await accounts(t)
  const { limit, link, news, order, rests } = all
  limit('anthropic', claude + '3pm')
  await start('1')
  let told = await news()
  assert.match(told, /account anthropic of opus is used up until .* no attempt/)
  assert.match(told, /astra goes on with it in the same copy now/)
  assert.ok(rests('anthropic'))
  // Nobody else is left to check it, so its own account does, and says that this is enough.
  all.answer({ risky: false })
  told = await news()
  assert.match(told, /by astra: done, attempt 1/)
  assert.match(told, /it was accepted.*The account that wrote it has also checked it/)
  assert.ok(readFileSync(link().path('task-1', 'prompt.md'), 'utf8').includes('refund'))
  assert.equal(order(), 'opus astra judge-astra')
  // What the first one had begun is still there.
  assert.ok(existsSync(join(link().run('task-1').folder, 'half.txt')))
  assert.match(await run('status'), /Used up: anthropic until/)
  assert.match(await run('history', '1'), /limit · by opus/)
  assert.match(await run('history'), /1 · attempts 1 · /)
})

test('risky work waits for a tester of another account', { skip }, async (t) => {
  const { limit, link, news, order, poll, renew, sent } = await accounts(t)
  limit('openai', codex + 'at 3:45 PM.')
  await start('1')
  // The tester does not say that nothing risky is in it.
  const told = await news()
  assert.match(told, /Check of task 1: a tester with the account that wrote the work found nothing/)
  await assert.rejects(run('merge', '1'), /not finished/)
  const looks = order()
  assert.equal(looks, 'opus judge-astra judge-opus')
  for (let i = 0; i < 3; i++) await poll()
  assert.equal(order(), looks)
  assert.match(
    sent.map((s) => s.text).join('\n'),
    /it waits, because the accounts of the testers are used up/,
  )
  renew('openai')
  assert.match(await news(), /it was accepted\. The tests passed/)
  assert.equal(order(), looks + ' judge-astra')
  assert.equal(link().run('check-before-1').same, undefined)
})

test('work stays risky when the product moves on and in other tasks', { skip }, async (t) => {
  const { answer, commit, limit, link, news, order, poll } = await accounts(t)
  limit('openai', codex + 'at 3:45 PM.')
  await start('1')
  assert.match(await news(), /a tester with the account that wrote the work found nothing/)
  const looks = order()
  // The same account would say something else now, and nobody asks it.
  answer({ risky: false })
  commit('other.txt', 'new\n')
  for (let i = 0; i < 5; i++) await poll()
  assert.equal(order(), looks)
  assert.ok(link().risky('2', ['refund']))
  assert.ok(link().risky('1', ['balance']))
  assert.ok(!link().risky('2', ['balance']))
  // If nobody knows any more what was risky, everything is.
  const [name] = readdirSync(join(link().dir, 'risky'))
  writeFileSync(join(link().dir, 'risky', name), '{')
  for (let i = 0; i < 2; i++) assert.ok(link().risky('2', ['balance']))
})

test('findings of the same account count at once', { skip }, async (t) => {
  const { limit, news, order, prompt, renew, until, work } = await accounts(t)
  limit('openai', codex)
  work({ 'limit.txt': '90\n' })
  await start('1')
  assert.match(await news(), /it was not accepted/)
  // The next developer meets a limit too, and the one after it still knows the findings.
  renew('openai')
  limit('anthropic', claude + '3pm')
  work({ 'limit.txt': '120\n' })
  await run('start', '1')
  const told = await news()
  assert.match(told, /astra goes on/)
  assert.match(prompt(), /## What the check of the last result found[\s\S]*The limit is not 120/)
  // Both have worked on it now, so the one that did not end it is asked first.
  await until(() => /opus judge-astra judge-opus opus astra/.test(order()))
})

test('a task waits when nobody is left, and goes on by itself', { skip }, async (t) => {
  const { f, id, limit, link, news, order, poll, renew, sent, state } = await accounts(t)
  limit('anthropic', claude + '3pm')
  limit('openai', codex)
  await start('1')
  let told = await news()
  assert.match(told, /astra goes on/)
  told = await news()
  assert.match(told, /accounts of the executors are used up: anthropic until .*, openai until/)
  assert.match(told, /It goes on by itself then, and Baag shows it as waiting/)
  const task = () => backlog(f.store.read(id), Date.now())
  assert.match(JSON.stringify(task()), /accounts of the executors are used up/)
  assert.equal(state(), 'open')
  // It says so once, and nobody can begin anything meanwhile.
  const count = sent.length
  for (let i = 0; i < 3; i++) await poll()
  assert.equal(sent.length, count)
  await assert.rejects(start('2'), /Nobody can work on 2 now.*You get a message/)
  assert.equal(order(), 'opus astra')
  renew('openai')
  told = await news()
  assert.match(told, /Task 1: astra goes on with it/)
  assert.doesNotMatch(JSON.stringify(task()), /accounts of the executors are used up/)
  assert.match(told, /You can start executors again, such as for task 2/)
  assert.equal(link().run('task-1').attempt, 1)
})

test('a named executor is not replaced, and stop ends the waiting', { skip }, async (t) => {
  const { limit, link, news, order, poll, renew } = await accounts(t)
  limit('anthropic', claude + '3pm')
  await start('1', { executor: 'opus' })
  assert.match(await news(), /are used up: anthropic until [^,]*\. It goes on by itself/)
  for (let i = 0; i < 3; i++) await poll()
  assert.equal(order(), 'opus')
  assert.match(await run('stop', '1'), /does not go on by itself/)
  renew('anthropic')
  for (let i = 0; i < 3; i++) await poll()
  assert.equal(order(), 'opus')
  // Without a name the list counts again, and it still was no attempt.
  await run('start', '1')
  assert.equal(link().run('task-1').attempt, 1)
  assert.equal(link().run('task-1').named, undefined)
})

test('a tester that meets a limit gives the check to the next one', { skip }, async (t) => {
  const { limit, news, order, rests } = await accounts(t, {
    attempts: 1,
    developer: 'author',
  })
  limit('openai', codex + 'at 3:45 PM.')
  await start('1')
  assert.match(await news(), /it was accepted/)
  assert.equal(order(), 'judge-astra judge-opus')
  assert.ok(rests('openai'))
})

test('an ordinary failure is no limit', { skip }, async (t) => {
  const { limit, news, rests, set } = await accounts(t)
  set({ developer: ['opus', 'astra'] })
  limit('anthropic', 'API Error: 500. The text said that you hit your usage limit')
  await start('1')
  assert.match(await news(), /by opus: failed, attempt 1/)
  assert.ok(!rests('anthropic'))
})

test('only the last error in the log of a program is a limit', { skip }, async (t) => {
  const { limit, news, rests } = await accounts(t, { developer: ['astra', 'opus'] })
  limit(
    'openai',
    "FAIL src/billing.test.ts\nYou've hit your limit of 3 refunds\nERROR: stream disconnected",
  )
  await start('1')
  assert.match(await news(), /by astra: failed, attempt 1/)
  assert.ok(!rests('openai'))
})

test('the author stays the author with an old record or a new account name', { skip }, async (t) => {
  const { answer, executors, limit, link, news, order, set, until } = await accounts(t)
  limit('openai', codex)
  answer({ risky: true })
  await start('1')
  await until(() => link().run('task-1').state === 'done')
  // The version before did not write this down.
  const file = link().path('task-1', 'run.json')
  const { authors, ...old } = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(authors, ['opus'])
  writeFileSync(file, JSON.stringify(old))
  const named = executors as Record<string, object>
  for (const name of ['opus', 'judge-opus']) named[name] = { ...named[name], account: 'renamed' }
  set({ developer: ['opus', 'astra'], tester: ['judge-astra', 'judge-opus'] })
  assert.match(await news(), /a tester with the account that wrote the work found nothing/)
  assert.equal(order(), 'opus judge-astra judge-opus')
})

test('after the merge the yes of the same account does not count for risky work', { skip }, async (t) => {
  const { answer, commit, f, git, id, limit, link, order, poll, renew, until } = await accounts(t)
  const item = (name: string) =>
    backlog(f.store.read(id), Date.now()).obligations.find((o) => o.id === name)!.state
  limit('openai', codex)
  answer({
    risky: true,
    items: [
      { item: 'refund', result: 'matches' },
      { item: 'balance', result: 'differs', note: 'It is wrong' },
    ],
  })
  await start('1', { items: ['refund', 'balance'] })
  await until(() => link().run('task-1').state === 'done')
  await run('stop', '1').catch(() => {})
  commit('limit.txt', '120\n')
  const report = {
    op: 'tasks',
    release: 1,
    tasks: [
      {
        number: '1',
        title: 'x',
        items: ['refund', 'balance'],
        state: 'done',
        version: git('rev-parse', 'main'),
      },
    ],
  }
  await run('call', 'report', JSON.stringify({ intent: 'done', report }))
  await until(async () => {
    await poll()
    return item('balance') === 'differs'
  })
  for (let i = 0; i < 3; i++) await poll()
  assert.notEqual(item('refund'), 'confirmed')
  answer({ items: [{ item: 'refund', result: 'matches' }] })
  renew('openai')
  await until(async () => {
    await poll()
    return item('refund') === 'confirmed'
  })
  assert.equal(item('balance'), 'differs')
  assert.match(order(), /judge-opus judge-astra$/)
})

test('wrong lists and accounts in the settings are named', { skip }, async (t) => {
  const { executors, set } = await accounts(t)
  set({ developer: [] })
  await assert.rejects(run('status'), /No `developer`/)
  set({ developer: ['opus', 'nobody'] })
  await assert.rejects(run('status'), /No executor nobody/)
  Object.assign(executors, { odd: { command: ['true'], account: '../x' } })
  set()
  await assert.rejects(run('status'), /The account of odd/)
})

test('only a clear word says that nothing risky is in the work', () => {
  const say = (risky?: unknown) =>
    verdict(
      '```json\n' +
        JSON.stringify({ check: 'c', items: [{ item: 'a', result: 'matches' }], harm: [], risky }) +
        '\n```',
      ['a'],
      'c',
    )!.safe
  assert.equal(say(false), true)
  for (const word of [undefined, true, 'false', null]) assert.equal(say(word), undefined)
})
