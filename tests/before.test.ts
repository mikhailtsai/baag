import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { command, home } from '../integrations/pi-roam/bin.ts'
import { Repository } from '../integrations/pi-roam/copies.ts'
import {
  answerOf,
  Link,
  modelOf,
  outline,
  Refused,
  settings,
  simple,
  type Turn,
  verdict,
} from '../integrations/pi-roam/link.ts'
import { uid } from '../src/graph.ts'
import { backlog } from '../src/progress.ts'
import { apply, head, publish, ref } from '../src/workflow.ts'
import { owner, skip, start, team } from './team.ts'

const run = (...args: string[]) => command(['product', ...args])
// A team that has a test command and looks at what a tester gets.
async function cycle(t: TestContext, more: object = {}) {
  const all = await team(t)
  const { executors, folder, git, link, poll, program, sent, until, write } = all
  const notes = join(folder, '..')
  const file = (name: string) => join(notes, name)
  Object.assign(executors, {
    // Says what the file `answer` has, or that everything is fine.
    judge: program(
      'judge',
      `writeFileSync(${JSON.stringify(file('task'))}, task)
writeFileSync(${JSON.stringify(file('looks'))}, (existsSync(${JSON.stringify(file('looks'))}) ? readFileSync(${JSON.stringify(file('looks'))}, 'utf8') : '') + 'x')
const own = existsSync(${JSON.stringify(file('answer'))}) ? JSON.parse(readFileSync(${JSON.stringify(file('answer'))}, 'utf8')) : {}
if (own.wait) await new Promise((r) => setTimeout(r, own.wait))
const right = readFileSync('limit.txt', 'utf8') === '120\\n'
console.log('\`\`\`json\\n' + JSON.stringify({ check, items: [{ item: 'refund', result: right ? 'matches' : 'differs', note: 'The limit is not 120' }], harm: [], ...own }) + '\\n\`\`\`')`,
    ),
    // Writes what the file `work` says.
    author: program(
      'author',
      `const work = JSON.parse(readFileSync(${JSON.stringify(file('work'))}, 'utf8'))
for (const [name, text] of Object.entries(work)) writeFileSync(name, text)
console.log('My own words about it')`,
    ),
  })
  const test = {
    command: [
      process.execPath,
      '-e',
      `if (!/^\\d+\\n$/.test(require('fs').readFileSync('limit.txt', 'utf8'))) { console.log('No number'); process.exit(1) }`,
    ],
  }
  const set = (more: object = {}) =>
    write({ developer: 'author', tester: 'judge', test, attempts: 3, ...more })
  set(more)
  const answer = (value: object) => writeFileSync(file('answer'), JSON.stringify(value))
  const work = (value: object) => writeFileSync(file('work'), JSON.stringify(value))
  work({ 'limit.txt': '120\n' })
  const looks = () => (existsSync(file('looks')) ? readFileSync(file('looks'), 'utf8').length : 0)
  // The next message about this task.
  const news = async (from = sent.length) => {
    await until(async () => {
      await poll()
      return sent.length > from
    })
    return sent
      .slice(from)
      .map((s) => s.text)
      .join('\n')
  }
  const commit = (name: string, text: string) => {
    writeFileSync(join(folder, name), text)
    git('add', '.')
    git('commit', '-qm', 'Another change')
  }
  await poll()
  const task = () => readFileSync(file('task'), 'utf8')
  const prompt = () => readFileSync(link().path('task-1', 'prompt.md'), 'utf8')
  const looking = () =>
    until(async () => {
      await poll()
      return link()
        .runs()
        .some((r) => r.role === 'tester' && r.state === 'working')
    })
  return { ...all, set, answer, work, looks, news, commit, task, prompt, looking }
}
// Sends what `merge` has printed.
const report = (merged: string) => run('call', 'report', merged.match(/^call report '(.+)'$/m)![1])

test('work is checked before the merge, and that answer goes to Baag after it', { skip }, async (t) => {
  const { commit, git, folder, looks, news, poll, link, state, task, until } = await cycle(t)
  await start('1', { notes: 'Look at limit.txt' })
  // The product moves on in another place while the developer works.
  commit('other.txt', 'new\n')
  const main = git('rev-parse', 'main')
  const told = await news()
  assert.match(told, /Task 1 "Refund limit" by author: done, attempt 1/)
  assert.match(told, /it was accepted\. The tests passed/)
  assert.match(told, /Run merge 1 now/)
  assert.match(await run('status'), /Result of 1 · accepted/)
  // The tester knows the change, the notes and the product, but not what the author says.
  const version = task().match(/run: git diff (\w+) (\w+)/)!
  assert.equal(version[1], main)
  assert.match(task(), /Look at limit\.txt/)
  assert.match(task(), /this command has passed here/)
  assert.doesNotMatch(task(), /My own words/)
  // Neither the product nor Baag has anything of it yet.
  assert.equal(git('rev-parse', 'main'), main)
  assert.equal(state(), 'open')

  const merged = await run('merge', '1')
  assert.equal(git('rev-parse', 'main'), version[2])
  assert.equal(readFileSync(join(folder, 'limit.txt'), 'utf8'), '120\n')
  assert.equal(readFileSync(join(folder, 'other.txt'), 'utf8'), 'new\n')
  // Doing it again after a break changes nothing.
  assert.equal(await run('merge', '1'), merged)
  await report(merged)
  assert.equal(state(), 'done')
  await poll()
  assert.equal(state(), 'confirmed')
  await poll()
  // One run of the tester was enough, and nothing of the link stays in the repository.
  assert.equal(looks(), 1)
  assert.equal(link().runs().length, 2)
  assert.equal(git('for-each-ref', 'refs/baag'), '')
  assert.equal(await run('clean', '1'), 'Removed')
  assert.match(await run('history'), /1 · attempts 1 · checks 1 · returned 0.* merged 1/)
  // Somebody wants another opinion about the same commit.
  await run('check', '1')
  await until(async () => {
    await poll()
    return looks() === 2
  })
})

test('findings go back to the developer, and nothing of them to Baag', { skip }, async (t) => {
  const { answer, git, news, prompt, state, work } = await cycle(t)
  const main = git('rev-parse', 'main')
  work({ 'limit.txt': '100\n', 'more.txt': 'x' })
  answer({
    harm: [
      { what: 'Old orders are lost', steps: 'Open order 7' },
      { what: 'It may be slow', steps: '' },
    ],
    remarks: ['A name is odd'],
  })
  await start('1')
  const told = await news()
  assert.match(told, /it was not accepted, so do not merge it/)
  assert.match(
    told,
    /- refund differs\. The limit is not 120\n- Harm: Old orders are lost To repeat it: Open order 7/,
  )
  assert.match(told, /holds nothing up:\n- It may be slow\n- A name is odd/)
  await assert.rejects(run('merge', '1'), /was not accepted/)
  assert.equal(git('rev-parse', 'main'), main)
  assert.equal(state(), 'open')
  assert.equal(git('for-each-ref', 'refs/baag'), '')

  // The title and the items are known, and the findings come by themselves.
  answer({})
  work({ 'limit.txt': '120\n' })
  await run('start', '1')
  assert.match(prompt(), /## What the check of the last result found[\s\S]*Open order 7/)
  await assert.rejects(run('merge', '1'), /being worked on/)
  assert.match(await news(), /attempt 2[\s\S]*it was accepted/)
  await run('note', '1', 'false', 'Order 7 was fine')
  await run('note', '1', 'missed', 'Order 8 is gone')
  assert.match(
    await run('history'),
    /attempts 2 · checks 2 · returned 1, of them wrongly 1 .* harm found after the merge 1/,
  )
  assert.match(await run('history', '1'), /false · Order 7 was fine/)
})

test('red tests and contradictions come back without a tester', { skip }, async (t) => {
  const { commit, folder, git, link, looks, news, prompt, work } = await cycle(t, { attempts: 2 })
  work({ 'limit.txt': 'many\n' })
  await start('1')
  assert.match(await news(), /The tests failed[\s\S]*No tester was started[\s\S]*No number/)
  assert.equal(looks(), 0)

  work({ 'limit.txt': '120\n' })
  await run('start', '1')
  commit('limit.txt', '110\n')
  const told = await news()
  assert.match(told, /contradicts the work in limit\.txt/)
  // It was the last attempt, but the contradiction is none.
  assert.match(told, /Run start 1\./)
  const earlier = told.match(/the work is the commit (\w+)/)![1]
  await run('start', '1')
  assert.equal(link().run('task-1').attempt, 2)
  assert.match(prompt(), /carry the work over/)
  assert.ok(prompt().includes(`git diff ${git('rev-parse', 'main')}...${earlier}`))
  // The commit is in the new copy, which has the product as it is now.
  assert.equal(link().run('task-1').copy.commit, git('rev-parse', 'main'))
  assert.match(await news(), /it was accepted/)
  await run('merge', '1')
  assert.equal(readFileSync(join(folder, 'limit.txt'), 'utf8'), '120\n')
  assert.equal(looks(), 1)
})

test('contradictions have a limit of their own', { skip }, async (t) => {
  const { commit, news } = await cycle(t, { attempts: 1 })
  await start('1')
  commit('limit.txt', '110\n')
  assert.match(await news(), /contradicts/)
  await run('start', '1')
  commit('limit.txt', '111\n')
  assert.match(await news(), /contradicts/)
  await assert.rejects(run('start', '1'), /contradicted the work of 1 2 times/)
})

test('an answer about a product that has moved on does not count', { skip }, async (t) => {
  const { answer, commit, git, link, looking, looks, news, release } = await cycle(t)
  answer({ wait: 1500 })
  await start('1')
  await looking()
  commit('other.txt', '1\n')
  assert.match(await news(), /it was accepted/)
  assert.equal(looks(), 2)
  // It moves on again before the team lead merges.
  commit('other.txt', '2\n')
  const main = git('rev-parse', 'main')
  const from = await run('merge', '1')
  assert.match(from, /Nothing was merged\. The product is at/)
  assert.equal(git('rev-parse', 'main'), main)
  await assert.rejects(run('merge', '1'), /not finished/)
  await assert.rejects(run('start', '1'), /is being checked/)
  answer({})
  assert.match(await news(), /it was accepted/)
  // A new release can ask for something else.
  release()
  assert.match(await run('merge', '1'), /Release 2 came/)
  await news()
  assert.match(await news(), /it was accepted/)
  await run('merge', '1')
  assert.equal(link().run('task-1').attempt, 1)
  assert.match(await run('history'), /attempts 1 .* repeated because the product moved 3/)
})

test('a check does not repeat for ever while the product moves', { skip }, async (t) => {
  const { answer, commit, looking, news, until, link } = await cycle(t, { attempts: 1 })
  answer({ wait: 700 })
  await start('1')
  for (const text of ['1\n', '2\n']) {
    await looking()
    commit('other.txt', text)
    await until(() => link().run('check-before-1').state !== 'working')
  }
  assert.match(await news(), /has changed 2 times during the check, so nothing was decided/)
  await assert.rejects(run('merge', '1'), /was not accepted/)
})

test('what cannot be decided is not merged', { skip }, async (t) => {
  const { answer, news, task } = await cycle(t, { attempts: 1 })
  answer({ items: [{ item: 'refund', result: 'unknown', note: 'Needs a card' }] })
  await start('1')
  assert.match(await news(), /could not be decided for refund \(Needs a card\), so do not merge it/)
  await assert.rejects(run('merge', '1'), /was not accepted/)
  // Harm that is missing in the answer was perhaps not looked for.
  answer({ harm: null })
  await run('check', '1', '{"notes":"Use the test card"}')
  assert.match(await news(), /no usable answer after 1 attempts/)
  assert.match(task(), /Use the test card/)
  answer({})
  await run('check', '1')
  assert.match(await news(), /it was accepted/)
})

test('tests that change the version or leave a program are told', { skip }, async (t) => {
  const { looks, news, set } = await cycle(t)
  const node = (code: string) => ({ command: [process.execPath, '-e', code] })
  set({ test: node(`require('fs').writeFileSync('limit.txt', '7')`) })
  await start('1')
  const told = await news()
  assert.match(told, /files of the version were changed: limit\.txt/)
  assert.match(told, /says nothing about the work/)
  set({ test: { ...node('setInterval(() => {}, 1000)'), minutes: 0.01 } })
  await run('check', '1')
  assert.match(await news(), /did not end in 0\.01 minutes/)
  assert.equal(looks(), 0)
  set({ test: undefined })
  await run('check', '1')
  assert.match(await news(), /No `test` command is in the settings/)
  set({ test: { command: [] } })
  await assert.rejects(run('status'), /`test` in .* has no command/)
})

test('the next check waits until accepted work is merged', { skip }, async (t) => {
  const { news, poll, link, looks, sent, work } = await cycle(t)
  await start('1')
  assert.match(await news(), /accepted/)
  work({ 'second.txt': '2', 'limit.txt': '120\n' })
  await start('2')
  await new Promise((r) => setTimeout(r, 1500))
  for (let i = 0; i < 3; i++) await poll()
  assert.equal(looks(), 1)
  assert.match(await run('status'), /Result of 2 · is being checked or waits for it/)
  const before = sent.length
  await run('merge', '1')
  assert.match(await news(before), /Task 2 [\s\S]*accepted/)
  assert.equal(looks(), 2)
  assert.equal(link().unfinished().length, 1)
})

test('a check can be stopped and goes on after the computer went off', { skip }, async (t) => {
  const { answer, looking, looks, link, news, poll, until } = await cycle(t)
  answer({ wait: 60000 })
  await start('1')
  await looking()
  assert.equal(await run('stop', '1'), 'stopping')
  assert.match(await news(), /it was stopped/)
  await run('check', '1')
  const seen = looks()
  await until(async () => {
    await poll()
    return looks() > seen
  })
  const { pid, keeper } = JSON.parse(readFileSync(link().path('check-before-1', 'executor.json'), 'utf8'))
  answer({})
  process.kill(keeper, 'SIGKILL')
  process.kill(pid, 'SIGKILL')
  await until(() => link().run('check-before-1').state !== 'working')
  assert.match(await news(), /accepted/)
})

test('work reported past the check is checked after the merge', { skip }, async (t) => {
  const { git, looks, news, poll, state, until } = await cycle(t)
  await start('1')
  await news()
  git('merge', '-q', 'baag/product/task-1')
  git('commit', '-q', '--allow-empty', '-m', 'More')
  await assert.doesNotReject(
    run(
      'call',
      'report',
      JSON.stringify({
        intent: 'past',
        report: {
          op: 'tasks',
          release: 1,
          tasks: [{ number: '1', title: 'x', items: ['refund'], state: 'done', version: 'main' }],
        },
      }),
    ),
  )
  await until(async () => {
    await poll()
    return state() === 'confirmed'
  })
  assert.equal(looks(), 2)
})

test('a folder with changes of the person is not overwritten', { skip }, async (t) => {
  const { folder, git, news } = await cycle(t)
  await start('1')
  await news()
  const main = git('rev-parse', 'main')
  writeFileSync(join(folder, 'limit.txt'), 'mine\n')
  await assert.rejects(run('merge', '1'), /local changes/)
  assert.equal(git('rev-parse', 'main'), main)
  git('checkout', '-q', '--', '.')
  git('checkout', '-q', '--detach')
  await assert.rejects(run('merge', '1'), /No branch is open/)
  git('checkout', '-q', 'main')
  await run('merge', '1')
  assert.equal(git('show', 'main:limit.txt'), '120')
})

test('a merge takes nothing that the person has beside Git', { skip }, async (t) => {
  const { commit, folder, git, news, work } = await cycle(t)
  commit('.gitignore', 'secret.env\ndata/\n')
  const main = git('rev-parse', 'main')
  // The work stops ignoring these names and has files with them.
  work({ 'limit.txt': '120\n', '.gitignore': '', 'secret.env': 'theirs', data: 'theirs' })
  await start('1')
  assert.match(await news(), /accepted/)
  writeFileSync(join(folder, 'secret.env'), 'mine')
  await assert.rejects(run('merge', '1'), /secret\.env/)
  assert.equal(readFileSync(join(folder, 'secret.env'), 'utf8'), 'mine')
  rmSync(join(folder, 'secret.env'))
  mkdirSync(join(folder, 'data'))
  writeFileSync(join(folder, 'data/a'), 'mine')
  await assert.rejects(run('merge', '1'), /data/)
  assert.equal(readFileSync(join(folder, 'data/a'), 'utf8'), 'mine')
  rmSync(join(folder, 'data'), { recursive: true })
  // Git would put the change away and bring it back with marks of a conflict.
  git('config', 'merge.autoStash', 'true')
  writeFileSync(join(folder, 'limit.txt'), 'mine\n')
  await assert.rejects(run('merge', '1'), /local changes/)
  assert.equal(readFileSync(join(folder, 'limit.txt'), 'utf8'), 'mine\n')
  assert.equal(git('stash', 'list'), '')
  git('checkout', '-q', '--', '.')
  // The files are there already when Git cannot move the branch.
  writeFileSync(join(folder, 'mine.txt'), 'mine')
  git('add', 'mine.txt')
  const lock = join(folder, '.git/refs/heads/main.lock')
  writeFileSync(lock, '')
  await assert.rejects(run('merge', '1'), /main\.lock[^]*could not move the branch[^]*merge again/)
  assert.equal(git('rev-parse', 'main'), main)
  rmSync(lock)
  assert.match(await run('merge', '1'), /Merged into the branch main/)
  assert.equal(git('status', '--porcelain'), 'A  mine.txt')
})

test('only the branch of the product counts as the product', { skip }, async (t) => {
  const { git, link, looks, news, poll, sent, set, until } = await cycle(t)
  await start('1')
  await until(() => link().run('task-1').state !== 'working')
  // The person looks at the work. That does not make it the product.
  git('checkout', '-q', 'baag/product/task-1')
  const quiet = () => poll().catch((e: Error) => assert.match(e.message, /is open/))
  await quiet()
  await quiet()
  assert.match(
    sent.at(-1)!.text,
    /The branch baag\/product\/task-1 is open[^]*nobody knows where the product is/,
  )
  assert.equal(looks(), 0)
  await assert.rejects(start('2'), /task-1 is open/)
  git('checkout', '-q', 'main')
  assert.match(await news(), /accepted[^]*into the branch main/)

  git('checkout', '-qb', 'other')
  await assert.rejects(run('merge', '1'), /checked for the branch main, and other is open/)
  assert.equal(git('rev-parse', 'other'), git('rev-parse', 'main'))
  set({ branch: 'main' })
  await assert.rejects(run('merge', '1'), /The branch other is open[^]*the product is in main/)
  git('checkout', '-q', 'main')
  await run('merge', '1')
  assert.notEqual(git('rev-parse', 'other'), git('rev-parse', 'main'))
  await poll()
})

test('the work of another task is never taken for the product', { skip }, async (t) => {
  const { answer, git, link, news, work } = await cycle(t)
  work({ 'twelve.txt': 'bad', 'limit.txt': '120\n' })
  answer({ harm: [{ what: 'Bad', steps: 'Look' }] })
  await start('12')
  assert.match(await news(), /not accepted/)
  git('checkout', '-q', 'baag/product/task-12')
  for (const number of ['1', '2']) await assert.rejects(start(number), /task-12 is open/)
  // Its own work goes on, whatever name the branch got.
  await run('start', '12')
  git('checkout', '-q', 'main')
  answer({})
  assert.match(await news(), /accepted/)
  assert.equal(
    link()
      .runs()
      .filter((r) => r.role === 'developer').length,
    1,
  )
})

test('a branch that is opened during a merge does not move', { skip }, async (t) => {
  const { folder, git, link, news } = await cycle(t)
  await start('1')
  await news()
  const main = git('rev-parse', 'main')
  // The work is in the branch of the task already, so that must not count as merged.
  const branch = Repository.prototype.branch
  Repository.prototype.branch = async function () {
    const open = await branch.call(this)
    git('checkout', '-q', 'baag/product/task-1')
    return open
  }
  try {
    await assert.rejects(link().merge('1'), /not at \w+ in the branch main any more/)
  } finally {
    Repository.prototype.branch = branch
  }
  assert.equal(git('rev-parse', 'main'), main)
  assert.match(await run('status'), /accepted, run merge/)
  git('checkout', '-q', 'main')

  const real = Link.prototype.call
  Link.prototype.call = async function (...args) {
    git('checkout', '-qb', 'other')
    return real.apply(this, args)
  }
  try {
    await assert.rejects(link().merge('1'), /not at \w+ in the branch main any more/)
  } finally {
    Link.prototype.call = real
  }
  assert.equal(git('rev-parse', 'other'), main)
  // It can still happen in the moment before Git begins.
  const commit = git('rev-parse', 'refs/baag/product/task-1')
  const product = new Repository(folder)
  const exactly = product.exactly
  product.exactly = async function (args, more) {
    if (args[0] === 'merge') git('checkout', '-q', 'other')
    return exactly.call(this, args, more)
  }
  git('checkout', '-q', 'main')
  await assert.rejects(product.forward(commit, 'main', main), /main did not get[^]*opened other/)
  assert.equal(git('rev-parse', 'main'), main)
})

test('a branch that is opened meanwhile changes nothing', { skip }, async (t) => {
  const { answer, git, link, news, poll, until, work } = await cycle(t)
  answer({ harm: [{ what: 'Leaks', steps: 'cat it' }] })
  work({ 'limit.txt': '120\n', 'twelve.txt': 'x' })
  await start('12')
  assert.match(await news(), /Check of task 12: it was not accepted/)
  answer({})
  work({ 'limit.txt': '120\n' })
  const main = git('rev-parse', 'main')

  // Right after the link has seen that the product is open.
  const real = Link.prototype.call
  Link.prototype.call = async function (...args) {
    git('checkout', '-q', 'baag/product/task-12')
    return real.apply(this, args)
  }
  try {
    await start('1')
  } finally {
    Link.prototype.call = real
  }
  assert.match(link().run('task-1').from!, new RegExp('current commit ' + main))
  await until(() => link().run('task-1').state === 'done')
  assert.equal(git('ls-tree', '--name-only', 'baag/product/task-1', 'twelve.txt'), '')

  // The same when the work comes in: its branch has it, but the product does not.
  git('checkout', '-q', 'main')
  const branch = Repository.prototype.branch
  Repository.prototype.branch = async function () {
    const open = await branch.call(this)
    if (open === 'main') git('checkout', '-q', 'baag/product/task-1')
    return open
  }
  try {
    await poll()
  } finally {
    Repository.prototype.branch = branch
  }
  git('checkout', '-q', 'main')
  assert.match(await news(), /Check of task 1: .*no harm was found/)
})

test('a merge that is repeated later speaks about the product as it is', { skip }, async (t) => {
  const { commit, git, looks, news, poll, release, state, until } = await cycle(t)
  await start('1')
  await news()
  const merged = await run('merge', '1')
  // The turn broke off before the report, and somebody has undone the work since.
  commit('limit.txt', '90\n')
  const now = git('rev-parse', 'main')
  const again = await run('merge', '1')
  assert.match(again, new RegExp(`already, as \\w+\\. Since then the product is at ${now} now\\.`))
  assert.doesNotMatch(again, /Merged into/)
  assert.match(again, new RegExp(`"release":1,.*"version":"${now}"`))
  await report(again)
  await until(async () => {
    await poll()
    return state() !== 'done'
  })
  // The answer from before the merge would have confirmed it.
  assert.equal(state(), 'differs')
  assert.equal(looks(), 2)
  assert.match(await run('merge', '1'), /nothing is left to report\. Run clean 1/)

  release()
  // Baag takes no report for the release before.
  await assert.rejects(report(merged), /Release 2 is the current one/)
  const late = await run('merge', '1')
  assert.match(late, /Since then the product is at \w+ now and release 2 came/)
  await report(late)
  assert.equal(git('rev-parse', 'main'), now)
})

test('a merge says that a report is needed until one counts', { skip }, async (t) => {
  const { f, id, looks, news, poll, release, state, until } = await cycle(t)
  await start('1')
  await news()
  const merged = await run('merge', '1')
  await report(merged)
  assert.match(await run('merge', '1'), /nothing is left to report/)
  // The team lead takes it back. The same word would do nothing in Baag.
  const waiting = JSON.parse(merged.match(/^call report '(.+)'$/m)![1])
  Object.assign(waiting.report.tasks[0], { state: 'waiting', reason: 'A question' })
  await run('call', 'report', JSON.stringify({ ...waiting, intent: 'waits' }))
  const again = await run('merge', '1')
  assert.match(again, /^Merged into/)
  await report(again)
  assert.equal(f.store.read(id).tasks![0].reports.at(-1)!.state, 'done')
  // A release comes before the answer of the tester gets there.
  release()
  await poll()
  assert.equal(state(), 'done')
  const late = await run('merge', '1')
  assert.match(late, /Since then release 2 came\. .*"release":2/s)
  await report(late)
  await until(async () => {
    await poll()
    return state() === 'confirmed'
  })
  assert.equal(looks(), 2)
  // What was confirmed and did not change needs no report for the next one.
  release()
  assert.match(await run('merge', '1'), /nothing is left to report/)
})

test('a task number can have any characters and any length', { skip }, async (t) => {
  const { news, poll, release, state, until } = await cycle(t)
  const long = 'WEB ' + 'x'.repeat(100) + '/1.2'
  const names = ['1.2', '1_2', 'A1', 'a1', 'a'.repeat(60), 'a'.repeat(59) + 'b', long].map(simple)
  assert.equal(new Set(names).size, names.length)
  assert.equal(simple('12'), '12')
  await start(long)
  await news()
  await run('merge', long)
  // The report after a break has the longest name.
  await report(await run('merge', long))
  release()
  await report(await run('merge', long))
  await until(async () => {
    await poll()
    return state() === 'confirmed'
  })
  // Baag names only the last 20 tasks of an item, so nobody knows whether this one still counts.
  const tasks = Array.from({ length: 21 }, (_, i) => ({
    number: 'later-' + i,
    title: 'Later',
    items: ['refund'],
    state: 'planned',
  }))
  assert.match(await run('merge', long), /nothing is left to report/)
  await run(
    'call',
    'report',
    JSON.stringify({ intent: 'many', report: { op: 'tasks', release: 2, tasks } }),
  )
  assert.doesNotMatch(await run('merge', long), /nothing is left to report/)
})

test('a finished removal is not checked again', { skip }, async (t) => {
  const { answer, commit, f, id, looks, news, poll, release, until, work } = await cycle(t)
  // A rule that is in one release only.
  const publishWith = (items: any[], remove: string[]) => {
    const p = f.store.read(id)
    const base = p.releases.length
    apply(p, { op: 'branch', name: 'Rule ' + base, base }, owner)
    const b = p.branches.at(-1)!
    apply(p, { op: 'save', branch: ref(b), items, remove, note: 'The rule' }, owner)
    apply(p, { op: 'build', name: 'V', base, branches: [ref(b)] }, owner)
    publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
    f.store.save(p)
  }
  const { context } = head(f.store.read(id).branches.at(-1)!).graph.find((n) => n.id === 'refund')!
  const about = { context, source: '' }
  publishWith(
    [
      {
        id: 'fee',
        kind: 'rule',
        title: 'Fee',
        text: 'A fee.',
        ...about,
        links: [{ type: 'uses', to: 'refund' }],
      },
      {
        id: 'fee-why',
        kind: 'decision',
        title: 'Why',
        text: 'Costs.',
        ...about,
        links: [{ type: 'explains', to: 'fee' }],
      },
      {
        id: 'fee-case',
        kind: 'example',
        title: 'Case',
        text: 'A guest pays.',
        ...about,
        links: [{ type: 'tests', to: 'fee' }],
      },
    ],
    [],
  )
  const left = () => backlog(f.store.read(id), Date.now()).obligations.find((o) => o.id === 'fee')?.state
  const ends = (state?: string) =>
    until(async () => {
      await poll()
      return left() === state
    })
  await poll()
  answer({ items: [{ item: 'fee', result: 'matches' }] })
  await start('1', { items: ['fee'], title: 'Build the fee' })
  await news()
  await report(await run('merge', '1'))
  await ends('confirmed')
  publishWith([], ['fee', 'fee-why', 'fee-case'])
  await ends('remove')
  answer({ items: [{ item: 'fee', result: 'gone' }] })
  work({ 'limit.txt': '130\n' })
  await start('2', { items: ['fee'], title: 'Remove the fee' })
  await news()
  await report(await run('merge', '2'))
  await ends()
  const before = looks()
  assert.match(await run('merge', '2'), /nothing is left to report/)
  commit('other.txt', 'new\n')
  assert.match(await run('merge', '2'), /nothing is left to report/)
  release()
  await poll()
  assert.match(await run('merge', '2'), /nothing is left to report/)
  assert.equal(looks(), before)
  // Only that answer counts, and no trouble with the network or the access.
  const { call } = Link.prototype
  t.after(() => (Link.prototype.call = call))
  for (const trouble of [Error('Baag does not answer'), new Refused('Too many requests')]) {
    Link.prototype.call = function (tool, args) {
      return (args as { item?: string })?.item ? Promise.reject(trouble) : call.call(this, tool, args)
    }
    await assert.rejects(run('merge', '2'), trouble)
  }
})

test('what is confirmed stays so when the product moves on', { skip }, async (t) => {
  const { commit, looks, news, poll, state, until, work } = await cycle(t)
  await start('1')
  await news()
  await run('merge', '1')
  commit('other.txt', '1\n')
  await report(await run('merge', '1'))
  await until(async () => {
    await poll()
    return state() === 'confirmed'
  })
  const before = looks()
  commit('other.txt', '2\n')
  assert.match(await run('merge', '1'), /nothing is left to report/)
  assert.equal(looks(), before)
  // But new work of the same task was never reported.
  work({ 'more.txt': 'x' })
  await start('1')
  await news()
  await run('merge', '1')
  assert.match(await run('merge', '1'), /^Merged into/)
})

test('a very long log does not lose the work', { skip }, async (t) => {
  const { executors, link, news, set } = await cycle(t)
  // Longer than any text can be. The file has a hole there and takes no space.
  const code = `import { ftruncateSync, writeFileSync } from 'node:fs'
console.error('model: gpt-6')
ftruncateSync(2, 600 * 1024 * 1024)
writeFileSync('limit.txt', '120\\n')
console.log('Changed the limit')`
  executors.claude = { command: [process.execPath, '--input-type=module', '-e', code] }
  set({ developer: 'claude' })
  await start('1')
  assert.match(await news(), /it was accepted/)
  const { result } = link().run('task-1')
  assert.equal(result!.state, 'done')
  assert.equal(result!.model, 'gpt-6')
})

test('a merge that breaks off is finished by the next one', { skip }, async (t) => {
  const { folder, git, looks, news, poll, state } = await cycle(t)
  await start('1')
  await news()
  const main = git('rev-parse', 'main')
  // The link dies after Git has moved the branch and before it writes that down.
  const hook = join(folder, '.git/hooks/post-merge')
  mkdirSync(join(hook, '..'), { recursive: true })
  writeFileSync(hook, '#!/bin/sh\nkill -9 $(ps -o ppid= -p $PPID)\n', { mode: 0o755 })
  // Not spawnSync: the studio is in this process.
  const [, signal] = await once(
    spawn(process.execPath, [join(home, 'bin.ts'), 'product', 'merge', '1']),
    'exit',
  )
  assert.equal(signal, 'SIGKILL')
  rmSync(hook)
  assert.notEqual(git('rev-parse', 'main'), main)
  assert.match(await run('status'), /accepted, run merge/)

  // It breaks off once more, after that was written and before anybody has read the answer.
  const drop = Repository.prototype.drop
  Repository.prototype.drop = () => Promise.reject(Error('Broken off'))
  try {
    await assert.rejects(run('merge', '1'), /Broken off/)
  } finally {
    Repository.prototype.drop = drop
  }
  const merged = await run('merge', '1')
  assert.match(merged, /^Merged into the branch main/)
  assert.equal(git('rev-list', '--count', main + '..main', '--', 'limit.txt'), '1')
  assert.equal(git('for-each-ref', 'refs/baag'), '')
  await report(merged)
  // Whoever does not know whether the report was sent can send it again.
  await report(merged)
  assert.match(await run('merge', '1'), /nothing is left to report/)
  await poll()
  assert.equal(state(), 'confirmed')
  assert.equal(looks(), 1)
  assert.match(await run('history'), /merged 1$/m)
})

test('a plan or a start that breaks off makes no task twice', { skip }, async (t) => {
  const { f, id, link, news } = await cycle(t)
  const tasks = () => f.store.read(id).tasks!.map((t) => t.number + ' ' + t.reports.at(-1)!.state)
  const plan = (intent: string) =>
    run(
      'call',
      'report',
      JSON.stringify({
        intent,
        report: {
          op: 'tasks',
          release: 1,
          tasks: [{ number: '1', title: 'Refund limit', items: ['refund'], state: 'planned' }],
        },
      }),
    )
  // Baag has it, and the answer never arrives.
  const real = Link.prototype.call
  const lost = async (act: () => Promise<unknown>) => {
    Link.prototype.call = async function (...args) {
      const answer = await real.apply(this, args)
      if (args[0] === 'report') throw Error('Broken off')
      return answer
    }
    try {
      await assert.rejects(act(), /Broken off/)
    } finally {
      Link.prototype.call = real
    }
  }
  await lost(() => plan('plan-1'))
  assert.deepEqual(tasks(), ['1 planned'])
  // The same report again, and the same plan from a new turn.
  await plan('plan-1')
  await plan('plan-2')
  assert.deepEqual(tasks(), ['1 planned'])
  // The backlog tells that turn which task has the item.
  const { items } = JSON.parse(await run('call', 'backlog'))
  const { tasks: known } = items.find((i: { id: string }) => i.id === 'refund')
  assert.match(JSON.stringify(known), /"1"/)

  await lost(() => start('1'))
  assert.equal(link().runs().length, 0)
  await start('1')
  await assert.rejects(start('1'), /working|already/)
  assert.match(await news(), /attempt 1/)
  assert.deepEqual(tasks(), ['1 working'])
})

test('the history keeps what did the work, without secrets', { skip }, async (t) => {
  const { executors, news, set } = await cycle(t)
  const { command } = executors.claude
  executors.claude = { command: ['env', 'SOME_KEY=sk-secret', ...command, '--model', 'mine'] }
  set({ developer: 'claude' })
  await start('1')
  await news()
  const [work, check] = readFileSync(join(process.env.BAAG_LINK_STATE!, 'product/history.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
  assert.equal(work.by.executor, 'claude')
  assert.equal(work.by.command, 'env --model')
  assert.equal(work.by.model, 'mine')
  assert.match(work.by.rules, /^[0-9a-f]{12}$/)
  assert.equal(check.by.executor, 'judge')
  assert.notEqual(check.by.rules, work.by.rules)
  assert.match(await run('history', '1'), /work · .* by claude · model mine · rules \w{12}/)

  const secret = 'S3cret'
  const said = [
    ['claude', '--mcp-config', `{"mcpServers":{"x":{"headers":{"Authorization":"Bearer ${secret}"}}}}`],
    ['sh', '-c', `ANTHROPIC_API_KEY="${secret}" claude -p`],
    ['codex', '-c', `mcp_servers.x.bearer_token="${secret}"`, `https://user:${secret}@host`],
    ['docker', 'run', `-eKEY=${secret}`, `--env=KEY=${secret}`, '-u', `user:${secret}`, '--pat', secret],
  ].map(outline)
  assert.deepEqual(said, ['claude --mcp-config', 'sh -c', 'codex -c', 'docker -e --env -u --pat'])
  assert.equal(modelOf(['sh', '-c', 'codex exec -m gpt-6 -']), 'gpt-6')
  assert.equal(modelOf(['codex', '--model=gpt-6', '-']), 'gpt-6')
  assert.equal(modelOf(['python', '-m', 'mine']), undefined)
  assert.equal(modelOf(['docker', 'run', '-m', '512m', 'img', 'codex', 'exec', '-m', 'gpt-6']), 'gpt-6')
  assert.equal(modelOf(['docker', 'run', '--name', 'codex', '-m', '2gb', 'img', './agent.sh']), undefined)
  assert.equal(modelOf(['nix', 'run', 'nixpkgs#codex', '--', 'exec', '-m', 'gpt-6']), 'gpt-6')
  assert.equal(modelOf(['claude', '--model', 'opus[1m]', '-p']), 'opus[1m]')
  const answer = { type: 'result', result: 'ok', modelUsage: { 'claude-one': {}, 'claude-two': {} } }
  assert.equal(answerOf(JSON.stringify(answer)).model, 'claude-one, claude-two')
})

test('both roles read why something is as it is', { skip }, async (t) => {
  const { f, id, answer, link, news, poll, prompt } = await cycle(t)
  const p = f.store.read(id)
  apply(p, { op: 'branch', name: 'Why', base: 1 }, owner)
  const b = p.branches.at(-1)!
  const { context } = head(b).graph.find((n) => n.id === 'refund')!
  const item = (id: string, text: string, to: string, kind: 'decision' | 'rule' = 'decision') => ({
    id,
    kind,
    title: 'About ' + id,
    text,
    context,
    source: '',
    links: [{ type: kind === 'rule' ? ('uses' as const) : ('explains' as const), to }],
  })
  const items = [
    item('why', '**Reason.** Trainers plan two hours ahead.', 'refund'),
    item('long', 'Long. '.repeat(2500), 'refund'),
    item('far', 'Not linked with it.', 'step'),
    item('twin', 'A trainer gets the same time.', 'refund', 'rule'),
    {
      ...item('sample', 'A trainer cancels.', 'twin'),
      kind: 'example' as const,
      links: [{ type: 'tests' as const, to: 'twin' }],
    },
    item('deep', '**Reason.** Both plan alike.', 'twin'),
  ]
  apply(p, { op: 'save', branch: ref(b), items, remove: [], note: 'Why' }, owner)
  apply(p, { op: 'build', name: 'V', base: 1, branches: [ref(b)] }, owner)
  publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
  f.store.save(p)
  answer({})
  await poll()
  await start('1')
  assert.match(await news(), /it was accepted/)
  for (const text of [prompt(), readFileSync(link().path('check-before-1', 'prompt.md'), 'utf8')]) {
    const [, related] = text.split('# Related rules and decisions (release 2)')
    assert.match(related, /no part of this task/)
    assert.match(related, /### why · decision · About why\n\nLinks: why explains refund\n\n\*\*Reason/)
    // The reason of a related rule is one step further.
    assert.match(related, /### twin · rule · About twin\n\nLinks: twin uses refund\n/)
    assert.match(related, /### deep · decision · About deep\n\nLinks: deep explains twin\n/)
    assert.match(
      related,
      /did not fit\. [^\n]*\n\n- long · decision · About long\. Links: long explains refund\n$/,
    )
    assert.doesNotMatch(text, /Not linked|Long\. Long|### refund/)
  }
  const { all, related, left } = link().run('task-1').given!
  assert.equal(all, prompt().length)
  assert.ok(related > 0 && related < all)
  assert.equal(left, 1)
  assert.match(await run('history', '1'), /given \d+ characters, \d+ of them related texts, 1 left out/)
})

test('a copy with files of its own does not hold up what has to be carried over', { skip }, async (t) => {
  const { commit, git, news, until, link } = await cycle(t)
  commit('.gitignore', 'dep\n')
  await start('1')
  await until(() => link().run('task-1').state !== 'working')
  writeFileSync(join(link().run('task-1').folder, 'dep'), 'installed')
  commit('limit.txt', '110\n')
  assert.match(await news(), /contradicts/)
  const place = (await run('start', '1')).match(/earlier copy, which is now (\S+)\. /)![1]
  assert.equal(readFileSync(join(place, 'dep'), 'utf8'), 'installed')
  assert.equal(link().run('task-1').copy.commit, git('rev-parse', 'main'))
  assert.match(await news(), /accepted/)
})

test('a check does not take the answer away from a merge', { skip }, async (t) => {
  const { git, link, looks, news, poll } = await cycle(t)
  await start('1')
  await news()
  const both = await Promise.allSettled([run('merge', '1'), run('check', '1')])
  assert.deepEqual(
    both.map((b) => b.status),
    ['fulfilled', 'rejected'],
  )
  await report((both[0] as PromiseFulfilledResult<string>).value)
  await poll()
  await poll()
  assert.equal(looks(), 1)
  assert.equal(link().run('task-1').result!.commit, git('rev-parse', 'main'))
})

test('nothing to check and nothing told yet are said plainly', { skip }, async (t) => {
  const { answer, link, looking, news, program, executors, set, until } = await cycle(t)
  Object.assign(executors, { slow: program('slow', `setTimeout(() => {}, 60000)`) })
  set()
  await start('2', { executor: 'slow' })
  const { keeper, pid } = JSON.parse(readFileSync(link().path('task-2', 'executor.json'), 'utf8'))
  process.kill(keeper, 'SIGKILL')
  process.kill(pid, 'SIGKILL')
  await until(() => link().run('task-2').state !== 'working')
  await assert.rejects(run('check', '2'), /was interrupted and has no result[^]*Start it again/)
  await news()

  // As long as the check goes on, another version of the link would know that nobody was told.
  answer({ wait: 1000 })
  await start('1')
  await looking()
  assert.equal(link().state().told['task-1'], undefined)
  assert.match(await news(), /accepted/)
  await until(async () => {
    await link().poll(async () => {})
    return link().state().told['task-1']
  })
  assert.equal((await run('history', '1')).match(/ work /g)!.length, 1)
})

test('what is open in the folder starts nothing anew and costs no second check', { skip }, async (t) => {
  const { answer, commit, git, link, looking, looks, news, set } = await cycle(t)
  await start('1')
  commit('limit.txt', '110\n')
  assert.match(await news(), /contradicts/)
  // Going on from the earlier work would only contradict the product again.
  git('checkout', '-q', 'baag/product/task-1')
  await assert.rejects(run('start', '1'), /task-1 is open/)
  git('checkout', '-q', 'main')
  await run('start', '1')
  assert.equal(link().run('task-1').copy.commit, git('rev-parse', 'main'))
  answer({ wait: 1000 })
  await looking()
  git('checkout', '-qb', 'other')
  assert.match(await news(), /accepted[^]*into the branch main/)
  assert.equal(looks(), 1)
  await assert.rejects(run('merge', '1'), /checked for the branch main, and other is open/)

  for (const branch of ['refs/heads/main', 5, '']) {
    set({ branch })
    await assert.rejects(run('status'), /has to be the name of a branch/)
  }
  set({ branch: 'nope' })
  await assert.rejects(run('merge', '1'), /There is no branch nope/)
})

test('harm counts only with steps, and an answer has to speak about it', () => {
  const say = (more: object) =>
    verdict(
      '```json\n' +
        JSON.stringify({ check: 'w', items: [{ item: 'a', result: 'matches' }], ...more }) +
        '\n```',
      ['a'],
      'w',
    )
  assert.equal(say({}), undefined)
  assert.equal(say({ harm: 'none' }), undefined)
  assert.equal(say({ harm: [{ steps: 'x' }] }), undefined)
  assert.equal(say({ harm: [null] }), undefined)
  assert.deepEqual(say({ harm: [{ what: 'A', steps: 'B' }, { what: 'C' }], remarks: ['D', 5] }), {
    found: [{ item: 'a', result: 'matches' }],
    harm: [{ what: 'A', steps: 'B' }],
    remarks: ['C', 'D'],
  })
})

test('the team lead gets no news that it has acted on already', { skip }, async (t) => {
  const { link, sent, until, work } = await cycle(t)
  // As Pi Roam does it when it makes the session.
  link().save(Object.assign(link().state(), { session: 'x', project: 'y' }))
  const lead = (turn: Turn) =>
    new Link(settings()[0], home).poll(
      async (text, id) => void sent.push({ id, text }),
      async () => turn,
    )
  const count = sent.length
  work({ 'limit.txt': '90\n' })
  await start('1')
  await until(async () => {
    await lead('busy')
    return /not accepted/.test(await run('status'))
  })
  // The turn goes on, so nothing is sent, but the command knows it.
  assert.equal(sent.length, count)
  assert.match(
    await run('result', '1'),
    /My own words[\s\S]*Check of task 1: it was not accepted[\s\S]*not 120/,
  )
  work({ 'limit.txt': '120\n' })
  await run('start', '1')
  await until(async () => {
    await lead('busy')
    return /accepted, run merge/.test(await run('status'))
  })
  assert.doesNotMatch(await run('result', '1'), /not accepted/)
  await lead('fine')
  assert.equal(sent.length, count + 1)
  assert.match(sent.at(-1)!.text, /attempt 2\. It went on in the copy that first began from/)
  assert.doesNotMatch(sent.at(-1)!.text, /not accepted/)
  // What each attempt and each check was asked and answered is still there.
  for (const id of ['task-1', 'check-before-1']) {
    const [first] = readdirSync(join(link().dir, 'past', id))
    assert.ok(existsSync(join(link().dir, 'past', id, first, 'answer.txt')))
  }
  // Merged work is no news either, if it is reported.
  work({ 'more.txt': '1' })
  await start('2')
  await report(await run('merge', '1'))
  await until(async () => {
    await lead('busy')
    return /Result of 2 · accepted/.test(await run('status'))
  })
  const merged = await run('merge', '2')
  // Somebody else can have done it, and Baag has heard nothing.
  const before = link().state()
  await lead('fine')
  assert.match(sent.at(-1)!.text, /Task 2 was merged meanwhile.*Run merge 2: it says what is left/)
  assert.doesNotMatch(sent.at(-1)!.text, /Run merge 2 now/)
  await report(merged)
  link().save({ ...before, sent: 99 })
  const now = sent.length
  await lead('fine')
  assert.ok(sent.slice(now).every((s) => !/Task 2/.test(s.text)))
})

test('a message, its result and its number are right after a new start', { skip }, async (t) => {
  const { answer, git, news } = await cycle(t)
  const number = 'a'.repeat(60)
  // A check of what was reported before the task was started here.
  answer({ items: [{ item: 'refund', result: 'unknown', note: 'An old note' }] })
  const tasks = [
    { number, title: 'x', items: ['refund'], state: 'done', version: git('rev-parse', 'main') },
  ]
  await run(
    'call',
    'report',
    JSON.stringify({ intent: 'old', report: { op: 'tasks', release: 1, tasks } }),
  )
  assert.match(await news(), /An old note/)
  answer({ items: [{ item: 'refund', result: 'differs', note: 'A new note' }] })
  await start(number)
  assert.match(await news(), /attempt 1\. Its copy began from/)
  assert.match(await run('result', number), /A new note/)
  assert.doesNotMatch(await run('result', number), /An old note/)
  // Without its copy the next attempt begins in a new one.
  await run('aside', number)
  await run('start', number)
  assert.match(await news(), /attempt 2\. Its copy began from/)
})
