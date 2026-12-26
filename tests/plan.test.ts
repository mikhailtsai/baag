import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { command } from '../integrations/pi-roam/bin.ts'
import { planOf } from '../integrations/pi-roam/plan.ts'
import { backlog } from '../src/progress.ts'
import { cycle, skip, start } from './team.ts'

const run = (...args: string[]) => command(['product', ...args])
// A techlead whose answers are in a list. Each run takes the next one.
async function planned(t: TestContext, more: object = {}) {
  const all = await cycle(t)
  const { executors, f, folder, id, program, set } = all
  const file = (name: string) => join(folder, '..', name)
  Object.assign(executors, {
    head: program(
      'head',
      `writeFileSync(${JSON.stringify(file('plan-task'))}, task)
const all = JSON.parse(readFileSync(${JSON.stringify(file('plans'))}, 'utf8'))
const next = all.shift()
writeFileSync(${JSON.stringify(file('plans'))}, JSON.stringify(all))
if (typeof next === 'string') { console.log(next); process.exit(1) }
console.log('\`\`\`json\\n' + JSON.stringify({ check, ...next }) + '\\n\`\`\`')`,
    ),
  })
  set({ techlead: 'head', careful: 'claude', ...more })
  const work = () => backlog(f.store.read(id), Date.now())
  return {
    ...all,
    plans: (...answers: unknown[]) => writeFileSync(file('plans'), JSON.stringify(answers)),
    asked: () => readFileSync(file('plan-task'), 'utf8'),
    work,
    open: () =>
      work()
        .obligations.filter((o) => o.state === 'free')
        .map((o) => o.id),
  }
}

test('a techlead splits the release, and the numbers are enough to start', { skip }, async (t) => {
  const { asked, git, link, news, open, plans, prompt, work } = await planned(t)
  const items = open()
  const others = items.filter((i) => i !== 'refund')
  plans({
    tasks: [
      { title: 'The limit', items: ['refund'], notes: 'It is in limit.txt', risk: true, after: [] },
      ...(others.length > 1
        ? [{ title: 'The rest', items: others.slice(1), notes: '', risk: false, after: [1] }]
        : []),
    ],
    later: others.slice(0, 1),
    questions: others.slice(0, 1).map((item) => ({ item, question: 'Which one?' })),
  })
  assert.match(await run('plan'), new RegExp(`head plans ${items.length} items`))
  await assert.rejects(run('plan'), /being made already/)
  const told = await news()
  assert.match(told, /- 1 "The limit" \(refund\), risky/)
  assert.match(told, /start 1, because title, items and notes are known/)
  for (const i of items) assert.ok(asked().includes('## ' + i))
  assert.doesNotMatch(asked(), /# Task/)
  if (others.length) assert.match(told, /It has questions[\s\S]*Which one\?[\s\S]*Left for the next plan/)
  assert.deepEqual(
    work().tasks.map((t) => [t.number, t.state]),
    others.length > 1
      ? [
          ['1', 'planned'],
          ['2', 'planned'],
        ]
      : [['1', 'planned']],
  )
  assert.ok(!existsSync(join(link().dir, 'trees/plan-the-release')))

  // Risky work goes to the careful developer, and the team lead can add something.
  await run('start', '1', '{"notes":"The owner is in a hurry"}')
  assert.equal(link().run('task-1').executor, 'claude')
  assert.match(prompt(), /It is in limit\.txt\n\nThe owner is in a hurry/)
  assert.match(await news(), /it was accepted/)
  await run('merge', '1')
  assert.equal(git('show', 'main:limit.txt'), '120')
  assert.match(await run('history'), /1 · attempts 1/)
})

test('an answer that is no plan comes back once, and then the lead splits', { skip }, async (t) => {
  const { asked, news, open, plans, work } = await planned(t)
  const all = open()
  const good = { tasks: [{ title: 'All', items: all, risk: false }] }
  plans({ tasks: [{ title: 'All', items: ['refund', 'refund'], risk: false }] }, good)
  await run('plan')
  assert.match(await news(), /- 1 "All"/)
  assert.match(asked(), /## Why your last answer cannot be used\n\nrefund is there twice\./)
  // Nobody began, so a new plan replaces the first one.
  plans(good)
  await run('plan')
  assert.match(await news(), /- 2 "All"/)
  assert.deepEqual(
    work().tasks.map((t) => t.state),
    ['dropped', 'planned'],
  )
  plans('No idea', {})
  await run('plan')
  assert.match(await news(), /no plan that can be used, twice/)
  // The plan before still holds.
  assert.equal(work().tasks.at(-1)!.state, 'planned')
  assert.match(await run('start', '2'), /Started author for 2/)
  await assert.rejects(run('start', '1'), /is new, so it needs/)
})

test('a task that fails is cut anew, with what is known about it', { skip }, async (t) => {
  const { asked, folder, link, news, plans, work } = await planned(t)
  writeFileSync(join(folder, '..', 'work'), JSON.stringify({ 'limit.txt': '90\n' }))
  await start('5', { notes: 'The first idea' })
  assert.match(await news(), /it was not accepted/)
  // What was not accepted goes to the careful developer too.
  plans({ tasks: [{ title: 'Smaller', items: ['refund'], notes: 'Another way', risk: false }] })
  await run('plan', '5')
  const { commit } = link().run('task-5').result!
  assert.match(await news(), /Task 5 is dropped[\s\S]*- 6 "Smaller" \(refund\)\n/)
  assert.match(asked(), /Its notes were:\s+The first idea/)
  assert.match(asked(), /The last check found:[\s\S]*The limit is not 120/)
  assert.ok(asked().includes(commit!))
  assert.deepEqual(
    work().tasks.map((t) => [t.number, t.state]),
    [
      ['5', 'dropped'],
      ['6', 'planned'],
    ],
  )
  await run('start', '6')
  assert.equal(link().run('task-6').executor, 'author')
  assert.match(await news(), /it was not accepted/)
  await run('start', '6')
  assert.equal(link().run('task-6').executor, 'claude')
  assert.match(await news(), /it was accepted/)
  await run('merge', '6')
  await assert.rejects(run('plan', '6'), /in the product already/)
})

test('a plan and a new cut do not take back that work is risky', { skip }, async (t) => {
  const { folder, link, news, open, plans, work } = await planned(t)
  writeFileSync(join(folder, '..', 'work'), JSON.stringify({ 'limit.txt': '90\n' }))
  await start('5', { risk: true, executor: 'author' })
  assert.match(await news(), /it was not accepted/)
  plans({ tasks: [{ title: 'Again', items: ['refund'], risk: false }] })
  await run('plan', '5')
  assert.match(await news(), /- 6 "Again" \(refund\), risky/)
  // Nobody has begun it, so the next plan has its item again, although 5 had a result.
  const items = open()
  plans({ tasks: [{ title: 'All', items: ['refund', ...items], risk: false }] })
  await run('plan')
  assert.match(await news(), /- 7 "All" \(refund.*\), risky/)
  assert.deepEqual(
    work().tasks.map((t) => [t.number, t.state]),
    [
      ['5', 'dropped'],
      ['6', 'dropped'],
      ['7', 'planned'],
    ],
  )
  await run('start', '7')
  assert.equal(link().run('task-7').executor, 'claude')
})

test('a plan survives a break, a long title and a command about its task', { skip }, async (t) => {
  const { link, news, open, plans, poll, work } = await planned(t)
  const items = open()
  plans(
    { tasks: [{ title: 'A'.repeat(200), items, risk: false }] },
    { tasks: [{ title: 'B', items, notes: 'Look here', risk: false }] },
  )
  await run('plan')
  assert.match(await news(), /- 1 "A{160}"/)
  // The link is killed after its report and before it has written down that it told this.
  const before = link().state()
  await run('plan')
  assert.match(await news(), /- 2 "B"/)
  assert.deepEqual(Object.keys(link().plans()), ['2'])
  link().save({ ...before, sent: 50 })
  assert.match(await news(), /- 2 "B"/)
  assert.deepEqual(Object.keys(link().plans()), ['2'])
  assert.deepEqual(
    work().tasks.map((t) => t.state),
    ['dropped', 'planned'],
  )
  await poll()
})

test('what is being cut anew is neither checked nor merged', { skip }, async (t) => {
  const { executors, news, program, set } = await planned(t)
  Object.assign(executors, { sleepy: program('sleepy', 'setTimeout(() => {}, 60000)') })
  set({ techlead: 'sleepy' })
  await start('5')
  assert.match(await news(), /it was accepted/)
  await run('plan', '5')
  await assert.rejects(run('merge', '5'), /5 is just being cut anew/)
  await assert.rejects(run('check', '5'), /5 is just being cut anew/)
  await run('stop', 'plan')
  await news()
  assert.match(await run('merge', '5'), /Merged/)
})

test('what is being planned cannot be started', { skip }, async (t) => {
  const { executors, link, news, program, set } = await planned(t)
  Object.assign(executors, { sleepy: program('sleepy', 'setTimeout(() => {}, 60000)') })
  set({ techlead: 'sleepy' })
  await run('plan')
  await assert.rejects(start('1'), /refund of 1 is just being planned/)
  assert.equal(link().find('task-1'), undefined)
  await run('stop', 'plan')
  await news()
  await start('1')
})

test('a plan can be stopped, and without a techlead there is none', { skip }, async (t) => {
  const { executors, news, program, set } = await planned(t)
  Object.assign(executors, { sleepy: program('sleepy', 'setTimeout(() => {}, 60000)') })
  set({ techlead: 'sleepy' })
  await run('plan')
  assert.equal(await run('stop', 'plan'), 'stopping')
  assert.match(await news(), /The plan was stopped/)
  set()
  await assert.rejects(run('plan'), /no techlead.*Split the release yourself/)
})

test('a plan goes on with the next techlead when an account is used up', { skip }, async (t) => {
  const { executors, news, open, plans, program, set, sent } = await planned(t)
  Object.assign(executors, {
    empty: program('empty', `console.error("ERROR: You've hit your usage limit."); process.exit(1)`),
  })
  set({ techlead: ['empty', 'head'] })
  plans({ tasks: [{ title: 'All', items: open(), risk: false }] })
  await run('plan')
  assert.match(await news(), /account empty of empty is used up[\s\S]*head goes on with it now/)
  if (!/- 1 "All"/.test(sent.at(-1)!.text)) assert.match(await news(), /- 1 "All"/)
})

test('what is wrong with a plan is named', () => {
  const of = (answer: object) => planOf(answer as Record<string, unknown>, ['a', 'b'])
  assert.match(String(planOf(undefined, ['a'])), /no JSON block/)
  assert.match(String(of({ tasks: [{ title: 'A', items: ['a'] }] })), /Nothing is said about b/)
  assert.match(
    String(of({ tasks: [{ title: 'A', items: ['a', 'c'] }], later: ['b'] })),
    /c, which is no item/,
  )
  assert.match(String(of({ tasks: [{ title: 'A', items: ['a', 'b'], after: [1] }] })), /no earlier task/)
  assert.match(String(of({ tasks: [], later: ['a', 'b'] })), /neither a task nor a question/)
  assert.match(String(of({ tasks: [{ items: ['a', 'b'] }] })), /has no title/)
  assert.deepEqual(
    of({
      tasks: [
        { title: 'A', items: ['a'], risk: false },
        { title: 'B', items: ['b'], after: [1] },
      ],
    }),
    {
      tasks: [
        { title: 'A', items: ['a'], after: [] },
        { title: 'B', items: ['b'], risk: true, after: [0] },
      ],
      later: [],
      questions: [],
    },
  )
})
