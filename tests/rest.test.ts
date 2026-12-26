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
  assert.equal(at('5-hour limit reached ∙ resets 3pm'), 'Sat Dec 26 2026 15:00')
  assert.equal(
    at('ERROR: You’ve hit your usage limit. Try again in 2 hours 5 minutes.'),
    'Sat Dec 26 2026 16:35',
  )
  assert.equal(at('Try again in 1 day, 1 hour'), 'Sun Dec 27 2026 15:30')
  assert.equal(at('Claude AI usage limit reached|' + (now / 1000 + 3600)), 'Sat Dec 26 2026 15:30')
  // Just over, so it is not the same time tomorrow.
  assert.equal(at(claude + '2:29pm'), undefined)

  for (const line of [
    claude + '3pm',
    // As Claude Code 2.1.358 says it for the window of five hours.
    "You've hit your 5-hour limit · resets 8:15am (Europe/Berlin)",
    '5-hour limit reached ∙ resets 3pm',
    'Claude AI usage limit reached|1798300000',
    'ERROR: Quota exceeded. Check your plan and billing details.',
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
    "Error: You've reached your limit of 3 refunds",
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
  const { answer, limit, link, news, order, poll, renew } = await accounts(t)
  limit('openai', codex + 'at 3:45 PM.')
  answer({ risky: true })
  await start('1')
  const told = await news()
  assert.match(told, /Check of task 1: it waits, because the accounts of the testers are used up/)
  await assert.rejects(run('merge', '1'), /not finished/)
  const looks = order()
  assert.equal(looks, 'opus judge-astra judge-opus')
  for (let i = 0; i < 3; i++) await poll()
  assert.equal(order(), looks)
  renew('openai')
  assert.match(
    await news(),
    /it was accepted\. Two testers have checked it, judge-opus and judge-astra.*\. The tests/,
  )
  assert.equal(order(), looks + ' judge-astra')
  assert.equal(link().run('check-before-1').same, undefined)
})

test('work stays risky when the product moves on and in other tasks', { skip }, async (t) => {
  const { answer, commit, limit, link, news, order, poll, sent } = await accounts(t)
  limit('openai', codex + 'at 3:45 PM.')
  answer({ risky: true })
  await start('1')
  assert.match(await news(), /it waits, because the accounts of the testers are used up/)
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
  for (let i = 0; i < 40; i++) assert.ok(link().risky('2', ['balance']))
  await poll()
  const about = () => sent.filter((s) => /every task counts as risky now/.test(s.text)).length
  assert.equal(about(), 1)
  await poll()
  assert.equal(about(), 1)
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
  const { authors, account, ...old } = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual([authors, account], [[], 'anthropic'])
  writeFileSync(file, JSON.stringify(old))
  const named = executors as Record<string, object>
  for (const name of ['opus', 'judge-opus']) named[name] = { ...named[name], account: 'renamed' }
  set({ developer: ['opus', 'astra'], tester: ['judge-astra', 'judge-opus'] })
  assert.match(await news(), /it waits, because the accounts of the testers are used up/)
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

test('a tester that is not sure is remembered, whatever else it says', { skip }, async (t) => {
  // Something is wrong too.
  const one = await accounts(t)
  one.limit('openai', codex)
  one.answer({ risky: true })
  one.work({ 'limit.txt': '90\n' })
  await start('1')
  assert.match(await one.news(), /it was not accepted/)
  assert.ok(one.link().risky('1', []))
  one.answer({ risky: false })
  one.work({ 'limit.txt': '120\n' })
  await run('start', '1')
  assert.match(await one.news(), /it waits, because the accounts of the testers are used up/)
  assert.equal(one.order(), 'opus judge-astra judge-opus opus')
})

test('a tester that is not sure is remembered when the product moves', { skip }, async (t) => {
  const { answer, commit, limit, link, order, poll, until } = await accounts(t)
  limit('openai', codex)
  answer({ risky: true, wait: 700 })
  await start('1')
  await until(async () => {
    await poll()
    return link().find('check-before-1')?.executor === 'judge-opus'
  })
  await until(() => /judge-opus/.test(order()))
  commit('other.txt', 'new\n')
  await until(async () => {
    await poll()
    return link().risky('1', [])
  })
  answer({ risky: false })
  for (let i = 0; i < 5; i++) await poll()
  assert.equal(order(), 'opus judge-astra judge-opus')
})

test('who has another name in the settings or a damaged record is no stranger', { skip }, async (t) => {
  const { answer, executors, limit, link, news, order, poll, renew, set } = await accounts(t)
  limit('openai', codex)
  answer({ risky: true })
  await start('1')
  assert.match(await news(), /it waits, because the accounts of the testers/)
  const { opus, ...others } = executors as Record<string, object>
  const names = { ...others, 'opus-new': opus }
  set({ executors: names, developer: ['opus-new', 'astra'], tester: ['judge-astra', 'judge-opus'] })
  const looks = order()
  for (let i = 0; i < 3; i++) await poll()
  assert.equal(order(), looks)
  // Now nobody knows who wrote it, so the other account still has to say yes.
  writeFileSync(link().path('task-1', 'run.json'), '{')
  assert.match(await news(), /The record of task-1 cannot be read/)
  for (let i = 0; i < 3; i++) await poll()
  assert.equal(order(), looks)
  renew('openai')
  assert.match(await news(), /Two testers have checked it, judge-opus and judge-astra/)
})

test('who changes nothing is no author', { skip }, async (t) => {
  const { executors, limit, link, news, order, program, renew, set } = await accounts(t)
  const quiet = program(
    'quiet',
    `await new Promise((r) => setTimeout(r, 700)); console.log('All is there')`,
  )
  Object.assign(executors, { quiet: { ...quiet, account: 'openai' } })
  set({ developer: ['opus', 'quiet'], tester: ['judge-opus', 'judge-astra'] })
  link().mark('0', ['refund'])
  limit('anthropic', claude + '3pm')
  await start('1')
  assert.match(await news(), /quiet goes on with it/)
  renew('anthropic')
  assert.match(await news(), /It has changed nothing[\s\S]*Check of task 1/)
  assert.equal(order(), 'opus judge-astra')
})

test('both accounts check risky work that both have written', { skip }, async (t) => {
  const { git, limit, link, news, order, renew } = await accounts(t)
  link().mark('0', ['refund'])
  limit('anthropic', claude + '3pm')
  await start('1')
  assert.match(await news(), /astra goes on with it/)
  renew('anthropic')
  assert.match(await news(), /Two testers have checked it, judge-opus and judge-astra/)
  assert.equal(order(), 'opus astra judge-opus judge-astra')
  // After a merge another way there is only one check, and no account is left for it.
  await run('stop', '1').catch(() => {})
  git('merge', '-q', '--no-edit', link().run('task-1').result!.commit!)
  const version = git('rev-parse', 'main')
  const tasks = [{ number: '1', title: 'x', items: ['refund'], state: 'done', version }]
  await run(
    'call',
    'report',
    JSON.stringify({ intent: 'done', report: { op: 'tasks', release: 1, tasks } }),
  )
  assert.match(await news(), /So the person has to look at it and decide/)
})

test('one tester does not confirm the work of its own account', { skip }, async (t) => {
  const { answer, limit, link, news, order, set, work } = await accounts(t)
  set({ developer: ['opus', 'astra'], tester: 'judge-astra' })
  limit('anthropic', claude + '3pm')
  await start('1')
  assert.match(await news(), /astra goes on with it/)
  answer({ risky: false })
  assert.match(await news(), /it was accepted\. The account that wrote it has also checked it/)
  await run('merge', '1')
  answer({ risky: true })
  work({ 'more.txt': '1' })
  await start('2')
  const told = await news()
  assert.match(told, /So the person has to look at it and decide/)
  assert.match(told, /merge the branch baag\/product\/task-2/)
  assert.equal(order(), 'opus astra judge-astra astra judge-astra')
  assert.ok(link().risky('3', ['refund']))
})

test('one tester is enough if an earlier version did not write down the authors', { skip }, async (t) => {
  const { answer, executors, link, news, set, until, work } = await accounts(t)
  const plain = { developer: 'opus', tester: 'judge-astra' }
  set(plain)
  work({ 'limit.txt': '90\n' })
  await start('1')
  assert.match(await news(), /it was not accepted/)
  work({ 'limit.txt': '120\n' })
  answer({ risky: true })
  await run('start', '1')
  await until(() => link().run('task-1').state === 'done')
  const old = () => {
    const file = link().path('task-1', 'run.json')
    const { authors: _a, account: _b, ...rest } = JSON.parse(readFileSync(file, 'utf8'))
    writeFileSync(file, JSON.stringify(rest))
  }
  old()
  // The first attempt is in `past`, so both authors are known.
  assert.match(
    await news(),
    /Two testers have checked it, judge-astra and judge-astra.* not sure\. The tests passed/,
  )
  // With other names in the settings nobody knows, and the only tester checks as before.
  const { opus, ...others } = executors as Record<string, object>
  set({ ...plain, executors: { ...others, new: { ...opus, account: 'new' } }, developer: 'new' })
  await run('check', '1')
  assert.match(
    await news(),
    /Two testers.* not sure\. Nobody knows which account wrote it, so .* the same\. The tests/,
  )
  await run('merge', '1')
})

test('a doubt counts too if the run of the tester fails afterwards', { skip }, async (t) => {
  const { executors, limit, link, news, order, poll, program, set } = await accounts(t)
  const text = `JSON.stringify({ check, items: [{ item: 'refund', result: 'matches' }], harm: [], risky: true })`
  const failing = program('failing', `console.log(${text}); process.exitCode = 1`)
  Object.assign(executors, { failing: { ...failing, account: 'anthropic' } })
  set({ developer: 'opus', tester: ['judge-astra', 'failing'] })
  limit('openai', codex)
  await start('1')
  assert.match(await news(), /it waits, because the accounts of the testers are used up/)
  assert.ok(link().risky('1', []))
  const looks = order()
  for (let i = 0; i < 3; i++) await poll()
  assert.equal(order(), looks)
})

test('the team lead hears why a task does not go on after a limit', { skip }, async (t) => {
  const { git, limit, link, news, order, poll, sent, set, until } = await accounts(t)
  set({ branch: 'main', developer: ['opus', 'astra'], tester: ['judge-astra', 'judge-opus'] })
  limit('anthropic', claude + '3pm')
  await start('1')
  await until(() => link().run('task-1').state !== 'working')
  git('checkout', '-qb', 'feature')
  assert.match(await news(), /is used up until .*It does not go on yet: The branch feature is open/)
  const count = sent.length
  for (let i = 0; i < 3; i++) await poll()
  assert.equal(sent.length, count)
  git('checkout', '-q', 'main')
  assert.match(await news(), /astra goes on with it/)
  await until(() => /^opus astra/.test(order()))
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

test('risky work is checked by two testers that know nothing of each other', { skip }, async (t) => {
  const { answer, commit, executors, limit, link, looking, news, order, program, set, task, work } =
    await accounts(t)
  // The team lead says it, and the tester does not have to agree.
  await start('1', { risk: true })
  assert.match(await news(), /Two testers have checked it, judge-astra and judge-opus/)
  assert.equal(order(), 'opus judge-astra judge-opus')
  assert.doesNotMatch(task(), /judge-astra|wo testers/)
  const merged = await run('merge', '1')
  await run('call', 'report', merged.match(/^call report '(.+)'$/m)![1])
  assert.match(await run('history'), /1 · attempts 1 · checks 2 · returned 0/)

  // The product moves while the second one looks, so both look again.
  work({ 'more.txt': '1' })
  answer({ risky: true, wait: 700 })
  await start('2')
  await looking()
  while (link().run('check-before-2').executor === 'judge-astra') await looking()
  commit('other.txt', 'x')
  assert.match(await news(), /Two testers have checked it, judge-astra and judge-opus/)
  assert.equal(
    order().split(' ').slice(3).join(' '),
    'opus judge-astra judge-opus judge-astra judge-opus',
  )

  await run('merge', '2')

  // One of them is enough to send it back.
  const strict = program(
    'strict',
    `const harm = [{ what: 'Everybody can refund', steps: 'Open it' }]
console.log(JSON.stringify({ check, items: [{ item: 'refund', result: 'matches' }], harm, risky: false }))`,
  )
  Object.assign(executors, { strict })
  set({ developer: 'opus', tester: ['judge-astra', 'strict'] })
  answer({ remarks: ['A name is odd'] })
  work({ 'third.txt': '1' })
  await start('3', { risk: true })
  assert.match(await news(), /it was not accepted[\s\S]*Everybody can refund[\s\S]*A name is odd/)

  // If only one account is left, it looks twice.
  limit('anthropic', claude + '3pm')
  set({ developer: 'author', tester: ['judge-opus', 'judge-astra'] })
  work({ 'fourth.txt': '1' })
  await start('4', { risk: true })
  assert.match(
    await news(),
    /Two testers have checked it, judge-astra and judge-astra, both with the account openai/,
  )
})

// Two results wait at once, and only the first one is risky.
async function two(t: TestContext) {
  const all = await accounts(t)
  const { answer, link, poll, until, work } = all
  const say = (risky: boolean) =>
    answer({ risky, items: ['refund', 'balance'].map((item) => ({ item, result: 'matches' })) })
  const begin = async (number: string, item: string) => {
    work({ 'limit.txt': '120\n', [item]: 'x' })
    await start(number, { items: [item] })
    await until(() => link().run('task-' + number).state === 'done')
  }
  const state = (task: string) =>
    link()
      .unfinished()
      .find((b) => b.task === task)?.state
  const accepted = (task: string) =>
    until(async () => {
      await poll()
      return state(task) === 'accepted'
    })
  return { ...all, accepted, begin, say, state }
}

test('no other check begins between the two of risky work', { skip }, async (t) => {
  const { accepted, begin, link, order, poll, say, until } = await two(t)
  say(false)
  link().mark('1', ['refund'])
  await begin('1', 'refund')
  const check = () => link().find('check-before-1')
  await until(async () => {
    await poll()
    return check()
  })
  await begin('2', 'balance')
  await until(() => check()!.state === 'done')
  // The first answer is there, nobody has read it, and the other task has its turn before that.
  await link()['submit'](link().run('task-2'))
  const turn = async () => {
    const file = link()['beforeFile']('2')
    const event = JSON.parse(readFileSync(file, 'utf8'))
    return link()['before'](link().state(), file, event, event.before)
  }
  assert.equal(await turn(), false)
  // Now it is read, and the second one has not begun.
  const file = link()['beforeFile']('1')
  const event = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(await link()['before'](link().state(), file, event, event.before), true)
  assert.equal(check(), undefined)
  assert.equal(await turn(), false)
  await accepted('1')
  assert.equal(order(), 'opus judge-astra opus judge-opus')
  await run('merge', '1')
  await accepted('2')
  assert.equal(order(), 'opus judge-astra opus judge-opus judge-astra')
})

test('others go on while the second check waits for an account', { skip }, async (t) => {
  const { accepted, begin, limit, link, order, poll, renew, say, state, until } = await two(t)
  limit('openai', codex)
  say(true)
  await begin('1', 'refund')
  await until(async () => {
    await poll()
    return link().risky('1', [])
  })
  say(false)
  await begin('2', 'balance')
  await accepted('2')
  assert.equal(state('1'), 'waiting')
  await run('merge', '2')
  renew('openai')
  await accepted('1')
  // The merge has moved the product, so both looked again.
  assert.match(order(), /judge-astra judge-opus$/)
})

test('a tester with a new name is still the same account', { skip }, async (t) => {
  const { answer, executors, limit, link, news, order, poll, renew, set, until } = await accounts(t)
  link().mark('0', ['refund'])
  limit('anthropic', claude + '3pm')
  answer({ wait: 700 })
  await start('1')
  assert.match(await news(), /astra goes on with it/)
  await until(async () => {
    await poll()
    return link().find('check-before-1')?.state === 'working'
  })
  // Both have written it, so both have to check it. The first one gets another name meanwhile.
  const { 'judge-astra': judge, ...others } = executors as Record<string, object>
  set({
    executors: { ...others, new: judge },
    developer: ['opus', 'astra'],
    tester: ['new', 'judge-opus'],
  })
  assert.match(await news(), /it waits, because the accounts of the testers are used up/)
  const looks = order()
  for (let i = 0; i < 3; i++) await poll()
  assert.equal(order(), looks)
  renew('anthropic')
  assert.match(await news(), /Two testers have checked it, judge-astra and judge-opus, because/)
  assert.match(order(), /judge-astra judge-opus$/)
})

test('nothing takes back that a tester has called work risky', { skip }, async (t) => {
  const { answer, commit, link, looking, news, order, work } = await accounts(t)
  const checks = () => order().match(/judge-\w+/g)!.length
  // The product moves while the second one looks, and then they say something else.
  answer({ risky: true, wait: 700 })
  await start('1')
  await looking()
  while (link().run('check-before-1').executor === 'judge-astra') await looking()
  answer({ risky: false })
  commit('other.txt', 'x')
  assert.match(await news(), /Two testers have checked it/)
  assert.equal(checks(), 4)

  // It is not accepted, and the next attempt has the same mark.
  answer({ risky: true })
  work({ 'limit.txt': '90\n' })
  await run('merge', '1')
  await start('2', { items: ['balance'] })
  answer({ risky: true, items: [{ item: 'balance', result: 'differs', note: 'Wrong' }] })
  assert.match(await news(), /it was not accepted/)
  answer({ risky: false, items: [{ item: 'balance', result: 'matches' }] })
  work({ 'limit.txt': '120\n', 'more.txt': '1' })
  await run('start', '2')
  assert.match(await news(), /Two testers have checked it/)
  assert.equal(checks(), 7)
})

test('merge asks for the second check of work that became risky', { skip }, async (t) => {
  const { git, link, news, order } = await accounts(t)
  await start('1')
  assert.doesNotMatch(await news(), /Two testers/)
  // Another task with the same item was called risky meanwhile.
  link().mark('2', ['refund'])
  const main = git('rev-parse', 'main')
  assert.match(await run('merge', '1'), /Nothing was merged\. The work is risky, and only one tester/)
  assert.equal(git('rev-parse', 'main'), main)
  assert.match(await news(), /Two testers have checked it/)
  assert.match(await run('merge', '1'), /Merged/)
  assert.equal(order(), 'opus judge-astra judge-astra judge-opus')
  // What is in the product already is not checked again for that.
  assert.match(await run('merge', '1'), /Report it now/)
})

test('the team lead can call work risky that is done already', { skip }, async (t) => {
  const { news } = await accounts(t)
  await start('1')
  assert.doesNotMatch(await news(), /Two testers/)
  await run('check', '1', '{"risk":true}')
  assert.match(await news(), /Two testers have checked it/)
})
