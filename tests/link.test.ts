import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { command, home } from '../integrations/pi-roam/bin.ts'
import { Repository } from '../integrations/pi-roam/copies.ts'
import {
  answerOf,
  known,
  Link,
  runId,
  settings,
  statements,
  type Turn,
} from '../integrations/pi-roam/link.ts'
import { leftovers } from '../integrations/pi-roam/processes.ts'
import { uid } from '../src/graph.ts'
import { backlog } from '../src/progress.ts'
import { studio } from '../src/studio.ts'
import { action, apply, head, publish, ref, type Agent } from '../src/workflow.ts'
import { fixture } from './fixture.ts'

const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }

// The image of the studio is built without Git, and the link never runs in it.
const skip = spawnSync('git', ['--version']).error ? 'Needs Git' : false
// A studio, a product under Git and executors that are small programs.
async function team(t: TestContext) {
  const f = await fixture(false)
  const dir = mkdtempSync(join(tmpdir(), 'baag-link-'))
  t.after(() => {
    delete process.env.BAAG_LINK
    delete process.env.BAAG_LINK_STATE
    f.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const folder = join(dir, 'product')
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
  mkdirSync(folder)
  git('init', '-qb', 'main')
  git('config', 'user.email', 'team@example.org')
  git('config', 'user.name', 'Team')
  writeFileSync(join(folder, 'limit.txt'), '100\n')
  git('add', '.')
  git('commit', '-qm', 'Start')
  let cookie = ''
  const web = async (path: string, body: unknown) => {
    const r = await fetch(f.origin + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: f.origin, Cookie: cookie },
      body: JSON.stringify(body),
    })
    assert.equal(r.status, 200, await r.clone().text())
    if (r.headers.has('Set-Cookie')) cookie = r.headers.getSetCookie()[0].split(';')[0]
    return r.json()
  }
  await web('login', { name: 'user', password: uid() })
  const { id } = await web('projects', { name: 'Test', graph: studio() })
  const release = () => {
    const p = f.store.read(id)
    if (p.releases.length) apply(p, { op: 'branch', name: 'Next', base: p.releases.length }, owner)
    const b = p.branches.at(-1)!
    if (p.releases.length)
      apply(
        p,
        {
          op: 'patch',
          branch: ref(b),
          item: 'refund',
          fields: { context: 'Edit ' + p.releases.length },
          note: 'Edit',
        },
        owner,
      )
    apply(p, { op: 'build', name: 'V', base: p.releases.length, branches: [ref(b)] }, owner)
    publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
    f.store.save(p)
  }
  release()
  const key = async (label: string) =>
    (await web('projects/' + id + '/connect', { op: 'key', scope: 'work', label })).token
  const program = (name: string, code: string) => {
    const file = join(dir, name + '.mjs')
    writeFileSync(
      file,
      `import { readFileSync, writeFileSync, existsSync } from 'node:fs'
const task = readFileSync(0, 'utf8')
const check = task.match(/is ([0-9a-f]{8}) and ([0-9a-f]{8}) written/)?.slice(1).join('')
${code}`,
    )
    return { command: [process.execPath, file] }
  }
  const file = join(dir, 'link.json')
  const say = (result: string) =>
    `console.log('Tried it.\\n\`\`\`json\\n' + JSON.stringify({check,items:[${result}]}) + '\\n\`\`\`')`
  const executors = {
    claude: program(
      'claude',
      `if (!task.includes('refund') || !task.includes('120')) process.exit(3)
writeFileSync('limit.txt', '120\\n')
console.log(JSON.stringify({ type: 'result', is_error: false, result: 'Changed the limit' }))`,
    ),
    slow: program('slow', `writeFileSync('half.txt', 'half'); setTimeout(() => {}, 60000)`),
    curious: program(
      'curious',
      `writeFileSync('env.txt', Object.keys(process.env).filter((k) => k.startsWith('BAAG')).join() || 'none')`,
    ),
    broken: program('broken', `console.error('No login'); process.exit(1)`),
    tester: program(
      'tester',
      `const right = readFileSync('limit.txt', 'utf8') === '120\\n'
${say(`{item:'refund',result:right?'matches':'differs',note:right?undefined:'The limit is 100'}`)}`,
    ),
  }
  const write = (more: object = {}) =>
    writeFileSync(
      file,
      JSON.stringify({
        projects: [
          { name: 'product', baag: f.origin, folder, keys, executors, developer: 'claude', ...more },
        ],
      }),
      { mode: 0o600 },
    )
  const keys = { work: await key('Roam'), check: await key('Tester') }
  write({ tester: 'tester' })
  process.env.BAAG_LINK = file
  process.env.BAAG_LINK_STATE = join(dir, 'state')
  const sent: { id: string; text: string }[] = []
  // A new object each time, as after a restart.
  const poll = () => new Link(settings()[0], home).poll(async (text, id) => void sent.push({ id, text }))
  const until = async (done: () => unknown) => {
    for (let i = 0; i < 100; i++) {
      if (done()) return
      await new Promise((r) => setTimeout(r, 100))
    }
    assert.fail('Nothing happened')
  }
  const link = () => new Link(settings()[0], home)
  const state = () => {
    const p = f.store.read(id)
    return backlog(p, Date.now()).obligations.find((o) => o.id === 'refund')!.state
  }
  return { f, id, git, folder, release, sent, poll, until, link, state, write, keys, executors }
}
const running = (pid: number) => {
  try {
    return execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' })[0] !== 'Z'
  } catch {
    return false
  }
}
const start = (number: string, more: object = {}) =>
  command([
    'product',
    'start',
    number,
    JSON.stringify({ title: 'Refund limit', items: ['refund'], ...more }),
  ])

test(
  'work goes from an approved release to an independent confirmation without a second start',
  { skip },
  async (t) => {
    const { git, folder, release, sent, poll, until, link, state } = await team(t)
    await poll()
    await poll()
    assert.equal(sent.length, 1)
    assert.match(sent[0].text, /Read the backlog.*/)
    release()
    // The computer slept. Nothing is lost and nothing comes twice.
    await poll()
    await poll()
    assert.equal(sent.length, 2)
    assert.match(sent[1].text, /"kind":"release","release":2/)

    assert.match(await start('12'), /Started claude/)
    await assert.rejects(start('12'), /worked on already/)
    assert.equal(state(), 'open')
    await until(() => link().run('task-12').state !== 'working')
    const run = link().run('task-12')
    assert.equal(run.state, 'done', run.result?.text)
    await poll()
    await poll()
    assert.equal(sent.length, 3)
    assert.match(sent[2].text, /Task 12 "Refund limit" by claude: done, attempt 1/)
    // The folder of the person stays as it was. The work waits in a branch.
    assert.equal(readFileSync(join(folder, 'limit.txt'), 'utf8'), '100\n')
    assert.equal(git('show', 'baag/product/task-12:limit.txt'), '120')

    const done = async (version: string) =>
      command([
        'product',
        'call',
        'report',
        JSON.stringify({
          intent: uid(),
          report: {
            op: 'tasks',
            release: 2,
            tasks: [{ number: '12', title: 'Refund limit', items: ['refund'], state: 'done', version }],
          },
        }),
      ])
    await done(git('rev-parse', 'main'))
    await poll()
    await poll()
    await until(
      () =>
        link()
          .runs()
          .filter((r) => r.role === 'tester' && r.state === 'done').length === 1,
    )
    await poll()
    assert.equal(state(), 'differs')
    await poll()
    assert.match(sent.at(-1)!.text, /"kind":"differs"/)

    git('merge', '-q', 'baag/product/task-12')
    await command(['product', 'clean', '12'])
    await start('12')
    await until(() => link().run('task-12').state !== 'working')
    await done(git('rev-parse', 'main'))
    await poll()
    await until(
      () =>
        link()
          .runs()
          .filter((r) => r.role === 'tester' && r.state === 'done').length === 2,
    )
    await poll()
    assert.equal(state(), 'confirmed')
    // The repository of the person has the result and nothing else of the link.
    assert.equal(git('worktree', 'list').split('\n').length, 1)
    assert.deepEqual(git('for-each-ref', '--format=%(refname)').split('\n'), [
      'refs/heads/baag/product/task-12',
      'refs/heads/main',
    ])
  },
)

test('a message that was not confirmed comes again with the same id', { skip }, async (t) => {
  const { sent, poll, link } = await team(t)
  await assert.rejects(
    link().poll(() => Promise.reject(Error('Pi Roam is off'))),
    /off/,
  )
  await poll()
  assert.deepEqual(
    sent.map((s) => s.id),
    ['baag-product-1'],
  )
  assert.deepEqual(link().state().waiting, [])
})

test('an executor can be stopped, fail and be cut off, and its work is kept', { skip }, async (t) => {
  const { git, sent, poll, until, link, write } = await team(t)
  await poll()
  await start('1', { executor: 'slow' })
  await until(() => existsSync(join(link().run('task-1').folder, 'half.txt')))
  assert.equal(await command(['product', 'stop', '1']), 'stopping')
  await until(() => link().run('task-1').state !== 'working')
  assert.equal(link().run('task-1').state, 'stopped')
  assert.equal(git('show', 'baag/product/task-1:half.txt'), 'half')

  await start('2', { executor: 'broken' })
  await until(() => link().run('task-2').state !== 'working')
  assert.equal(link().run('task-2').state, 'failed')
  await poll()
  assert.match(sent.at(-1)!.text, /Task 1 .*stopped/)
  assert.match(sent.at(-1)!.text, /Task 2 .*failed[\s\S]*No login/)

  // The computer went off: the process is gone and there is no answer.
  await start('3', { executor: 'slow' })
  await until(() => existsSync(link().path('task-3', 'executor.json')))
  const { pid, keeper } = JSON.parse(readFileSync(link().path('task-3', 'executor.json'), 'utf8'))
  process.kill(keeper, 'SIGKILL')
  await until(() => link().run('task-3').state !== 'working')
  assert.equal(link().run('task-3').state, 'interrupted')
  await poll()
  assert.match(sent.at(-1)!.text, /Task 3 .*interrupted/)
  await start('3')
  // Its author survived its keeper. Now nobody else works in this checkout.
  await until(() => !running(pid))
  assert.match(readFileSync(link().path('task-3', 'prompt.md'), 'utf8'), /Earlier attempt/)

  write({ attempts: 1 })
  await until(() => link().run('task-3').state !== 'working')
  await assert.rejects(start('3'), /ask the person/)
})

test('of several starts at the same moment only one begins', { skip }, async (t) => {
  const { poll, until, link } = await team(t)
  await poll()
  const task = JSON.stringify({ title: 'Refund limit', items: ['refund'], executor: 'slow' })
  const starts = await Promise.all(
    [1, 2, 3].map(
      () =>
        new Promise<number>((done) =>
          execFile(
            process.execPath,
            [join(home, 'bin.ts'), 'product', 'start', '5', task],
            { env: process.env },
            (e) => done(e ? 1 : 0),
          ),
        ),
    ),
  )
  assert.equal(starts.filter((code) => code === 0).length, 1)
  assert.equal(link().run('task-5').attempt, 1)
  assert.equal(link().run('task-5').state, 'working')
  await assert.rejects(start('5'), /worked on already/)
  link().stop('5')
  await until(() => link().run('task-5').state !== 'working')
})

test('numbers that look alike have folders of their own', () => {
  const all = ['a/b', 'a_b', 'A_b', 'a b', 'a.lock', '..', 'x'.repeat(80), 'x'.repeat(81)]
  const ids = all.map((n) => runId('developer', n))
  assert.equal(new Set(ids.map((i) => i.toLowerCase())).size, all.length)
  assert.ok(ids.every((i) => /^task-[a-z0-9_-]{1,60}$/.test(i)))
  assert.equal(runId('developer', '12'), 'task-12')
  // Nobody can choose the name that another number gets.
  assert.notEqual(runId('developer', ids[0].slice(5)), ids[0])
})

test('a checkout stays as long as it has something that would be lost', { skip }, async (t) => {
  const { git, folder, poll, until, link, write } = await team(t)
  const library = join(folder, '../library')
  const as = (dir: string, ...args: string[]) =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=x', '-c', 'user.email=x@example.org', ...args], {
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim()
  const repository = (dir: string) => {
    mkdirSync(dir, { recursive: true })
    as(dir, 'init', '-qb', 'main')
    writeFileSync(join(dir, 'work.txt'), 'made')
    as(dir, 'add', '.')
    as(dir, 'commit', '-qm', 'Made')
  }
  repository(library)
  writeFileSync(join(folder, '.gitignore'), 'vendor/\n')
  git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', library, 'sub')
  git('add', '.')
  git('commit', '-qm', 'Library')
  write({ executors: { claude: { command: [process.execPath, '-e', ''] } } })
  await poll()
  const cases: [string, (dir: string) => void, RegExp][] = [
    ['file', (d) => writeFileSync(join(d, ' новый'), ''), /in no commit:  новый/],
    ['change', (d) => writeFileSync(join(d, 'limit.txt'), '1'), /in no commit: limit\.txt/],
    ['ignored', (d) => repository(join(d, 'vendor/модуль')), /another repository in vendor\/модуль/],
    ['name', (d) => repository(join(d, 'модуль')), /another repository in модуль/],
    [
      'worktree',
      (d) => as(d, 'worktree', 'add', '-q', '--detach', 'helper'),
      /another repository in helper/,
    ],
    [
      'module',
      (d) => {
        as(d, '-c', 'protocol.file.allow=always', 'submodule', 'update', '-q', '--init')
        writeFileSync(join(d, 'sub/work.txt'), 'better')
        as(join(d, 'sub'), 'commit', '-qam', 'Better')
        as(d, 'commit', '-qam', 'Library')
      },
      /another repository in sub/,
    ],
    [
      'hidden',
      (d) => {
        as(d, 'update-index', '--skip-worktree', 'limit.txt')
        writeFileSync(join(d, 'limit.txt'), '1')
      },
      /in no commit: limit\.txt/,
    ],
    [
      'apart',
      (d) => {
        as(d, 'checkout', '-q', '--detach')
        as(d, 'commit', '-q', '--allow-empty', '-m', 'Apart')
      },
      /in no branch/,
    ],
  ]
  for (const [number, change, reason] of cases) {
    await start(number)
    await until(() => link().run('task-' + number).state !== 'working')
    const tree = link().run('task-' + number).folder
    const before = as(tree, 'rev-parse', 'HEAD')
    change(tree)
    const files = () => as(tree, 'status', '--porcelain', '--ignored')
    const left = files()
    await assert.rejects(command(['product', 'clean', number]), (e: Error) => {
      assert.match(e.message, reason, number)
      return e.message.includes(tree)
    })
    assert.equal(files(), left)
    if (left) assert.equal(as(tree, 'rev-parse', 'HEAD'), before)
  }
  await start('nothing')
  await until(() => link().run('task-nothing').state !== 'working')
  await command(['product', 'clean', 'nothing'])
  assert.equal(existsSync(link().run('task-nothing').folder), false)
})

test('one damaged task holds up neither events nor the other tasks', { skip }, async (t) => {
  const { poll, until, link, sent, write, release, executors } = await team(t)
  const unborn = `const { execSync } = await import('node:child_process')
execSync('git checkout -q --orphan fresh && git rm -rfq .')`
  write({
    executors: {
      ...executors,
      unborn: { command: [process.execPath, '--input-type=module', '-e', unborn] },
    },
  })
  await poll()
  await start('1', { executor: 'unborn' })
  await until(() => link().run('task-1').state !== 'working')
  mkdirSync(link().path('task-9'), { recursive: true })
  writeFileSync(link().path('task-9', 'run.json'), '')
  const before = sent.length
  await poll()
  const { text } = sent.at(-1)!
  assert.match(text, /Task 1 .*failed/)
  assert.match(text, /record of task-9 cannot be read[\s\S]*run\.json\.damaged/)
  release()
  await poll()
  await poll()
  assert.equal(sent.length, before + 2)
  assert.match(sent.at(-1)!.text, /"kind":"release"/)
  assert.ok(!sent.at(-1)!.text.includes('task-9'))
  await assert.rejects(command(['product', 'result', '9']), /its record is damaged/)
  assert.match(await command(['product', 'status']), /^task-1 /)
  // The number can be used again.
  await start('9')
  await until(() => link().run('task-9').state === 'done')
})

test('cleaning takes nothing that an interrupted executor left', { skip }, async (t) => {
  const { poll, until, link } = await team(t)
  await poll()
  await start('1', { executor: 'slow' })
  await until(() => existsSync(join(link().run('task-1').folder, 'half.txt')))
  const left = JSON.parse(readFileSync(link().path('task-1', 'executor.json'), 'utf8'))
  process.kill(left.keeper, 'SIGKILL')
  await until(() => link().run('task-1').state === 'interrupted')
  await assert.rejects(command(['product', 'clean', '1']), /in no commit: half\.txt/)
  await until(() => !running(left.pid))
  assert.equal(readFileSync(join(link().run('task-1').folder, 'half.txt'), 'utf8'), 'half')

  // The number of a process was given to another program.
  await new Promise((r) => setTimeout(r, 1100))
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true })
  t.after(() => other.kill('SIGKILL'))
  writeFileSync(link().path('task-1', 'executor.json'), JSON.stringify({ ...left, pid: other.pid }))
  assert.equal(link().run('task-1').state, 'interrupted')
  await start('1')
  assert.ok(running(other.pid!))
  await until(() => link().run('task-1').state !== 'working')
})

test('a check names one commit and one release, and its trouble stays its own', { skip }, async (t) => {
  const { git, folder, release, sent, poll, until, link, state, write } = await team(t)
  const done = (number: string, version: string, r = 1) =>
    command([
      'product',
      'call',
      'report',
      JSON.stringify({
        intent: uid(),
        report: {
          op: 'tasks',
          release: r,
          tasks: [{ number, title: 'Refund limit', items: ['refund'], state: 'done', version }],
        },
      }),
    ])
  const checked = async (count: number) => {
    await until(
      () =>
        link()
          .runs()
          .filter((r) => r.role === 'tester' && r.state === 'done').length === count,
    )
    await poll()
  }
  // Reported before the link was ever started.
  await done('1', 'main')
  const first = git('rev-parse', 'main')
  await poll()
  writeFileSync(join(folder, 'limit.txt'), '120\n')
  git('commit', '-qam', 'Fix')
  await checked(1)
  // The branch went on. The answer is about the commit it named then.
  assert.equal(link().runs()[0].version, first)
  assert.equal(state(), 'differs')
  await assert.rejects(done('1', 'no-such-branch'), /no commit/)

  // Baag refuses this answer: it is about a release that is not the current one.
  await done('1', 'main')
  await poll()
  await until(
    () =>
      link()
        .runs()
        .filter((r) => r.role === 'tester').length === 2,
  )
  release()
  await checked(2)
  await poll()
  assert.match(sent.at(-1)!.text, /did not take the answer[\s\S]*refund matches/)
  const count = sent.length
  await poll()
  assert.equal(sent.length, count)

  // The release changed before the check began.
  write({ tester: 'tester', parallel: 0 })
  await done('1', 'HEAD', 2)
  await poll()
  release()
  write({ tester: 'tester' })
  await poll()
  await poll()
  assert.match(sent.at(-1)!.text, /release 3 came after release 2/)
  await done('1', 'HEAD', 3)
  await poll()
  await checked(3)
  assert.equal(state(), 'confirmed')
})

test('a tester whose key ended holds up no message', { skip }, async (t) => {
  const { sent, poll, link, write, keys } = await team(t)
  assert.throws(() => {
    write({ tester: 'tester', keys: { work: keys.work, check: keys.work } })
    settings('product')
  }, /are the same/)
  write({ tester: 'tester', keys: { ...keys, check: 'ended' } })
  await poll()
  await start('1')
  const done = {
    op: 'tasks',
    release: 1,
    tasks: [{ number: '1', title: 'x', items: ['refund'], state: 'done', version: 'main' }],
  }
  await command(['product', 'call', 'report', JSON.stringify({ intent: uid(), report: done })])
  let trouble = ''
  const all = () => sent.map((m) => m.text).join('\n')
  for (let i = 0; i < 100 && !(trouble && /Task 1 .*done/.test(all())); i++) {
    await poll().catch((e: Error) => (trouble = e.message))
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.match(trouble, /401/)
  await poll().catch(() => {})
  await poll().catch(() => {})
  assert.equal(all().split('does not take the key of the tester').length, 2)
  // The answer of the tester waits for the new key.
  write({ tester: 'tester' })
  await poll()
  assert.equal(
    link()
      .runs()
      .filter((r) => r.role === 'tester').length,
    1,
  )
})

test('an executor finds no address of the settings in its surroundings', { skip }, async (t) => {
  const { poll, until, link, git } = await team(t)
  await poll()
  await start('1', { executor: 'curious' })
  await until(() => link().run('task-1').state !== 'working')
  assert.equal(git('show', 'baag/product/task-1:env.txt'), 'none')
})

test('a tester that repeats its task confirms nothing', { skip }, async (t) => {
  const { poll, until, link, state, write, git } = await team(t)
  write({
    tester: 'echo',
    attempts: 1,
    executors: { claude: { command: ['cat'] }, echo: { command: ['cat'] } },
  })
  await poll()
  const tasks = [
    { number: '1', title: 'x', items: ['refund'], state: 'done', version: git('rev-parse', 'HEAD') },
  ]
  await command([
    'product',
    'call',
    'report',
    JSON.stringify({ intent: uid(), report: { op: 'tasks', release: 1, tasks } }),
  ])
  await poll()
  await until(() => link().runs()[0].state === 'done')
  const { result, halves } = link().runs()[0]
  // The example in its role names this item as a match.
  assert.match(result!.text, /"S14", "result": "matches"/)
  assert.equal(statements(result!.text, ['S14'], halves!.join('')), undefined)
  await poll()
  assert.equal(state(), 'done')
})

test('work survives an executor that leaves or breaks its checkout', { skip }, async (t) => {
  const { poll, until, link, git, sent, write } = await team(t)
  const run = (code: string) => ({
    command: [
      process.execPath,
      '--input-type=module',
      '-e',
      `import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
const git = (...a) => execFileSync('git', a)
${code}`,
    ],
  })
  const made = `writeFileSync('work.txt', 'made'); git('add', '.'); git('commit', '-qm', 'Made')`
  write({
    executors: {
      claude: run(''),
      detached: run(`git('checkout', '-q', '--detach'); ${made}; writeFileSync('more.txt', 'more')`),
      apart: run(`git('checkout', '-q', '--orphan', 'x'); ${made}; git('checkout', '-q', '--detach')`),
      inner: run(
        `mkdirSync('pkg'); process.chdir('pkg'); git('init', '-q'); writeFileSync('work.txt', 'made')`,
      ),
      // The same with a commit, which Git would take as a number.
      nested: run(
        `mkdirSync('pkg'); process.chdir('pkg'); git('init', '-q'); git('config', 'user.name', 'x'); git('config', 'user.email', 'x@example.org'); ${made}`,
      ),
      broken: run(`rmSync('.git', { recursive: true })`),
    },
  })
  await poll()
  const work = async (number: string, executor: string) => {
    await start(number, { executor })
    await until(() => link().run('task-' + number).state !== 'working')
    return link().run('task-' + number)
  }
  await work('1', 'detached')
  await command(['product', 'clean', '1'])
  assert.equal(git('show', 'baag/product/task-1:work.txt'), 'made')
  assert.equal(git('show', 'baag/product/task-1:more.txt'), 'more')
  await work('2', 'apart')
  await command(['product', 'clean', '2'])
  assert.equal(git('show', 'baag/product/task-2:work.txt'), 'made')

  for (const [number, executor] of [
    ['3', 'inner'],
    ['5', 'nested'],
  ]) {
    const { folder } = await work(number, executor)
    await assert.rejects(command(['product', 'clean', number]), /another repository in pkg/)
    assert.ok(existsSync(join(folder, 'pkg/work.txt')))
  }

  assert.equal((await work('4', 'broken')).state, 'failed')
  await poll()
  assert.match(sent.at(-1)!.text, /Task 4 .*failed[\s\S]*no copy any more/)
})

test('a check goes on after the computer went off while its checkout was made', { skip }, async (t) => {
  const { poll, until, link, state, git, folder } = await team(t)
  await poll()
  writeFileSync(join(folder, 'limit.txt'), '120\n')
  git('commit', '-qam', 'Limit')
  const tasks = [
    { number: '1', title: 'x', items: ['refund'], state: 'done', version: git('rev-parse', 'HEAD') },
  ]
  await command([
    'product',
    'call',
    'report',
    JSON.stringify({ intent: uid(), report: { op: 'tasks', release: 1, tasks } }),
  ])
  const trees = join(process.env.BAAG_LINK_STATE!, 'product/trees')
  const real = Repository.prototype.tracked
  Repository.prototype.tracked = async (making) => {
    // Nothing tidies up after a power cut.
    cpSync(making, making.replace(/\.new-.*/, '.new-cut'), { recursive: true })
    throw Error('Power cut')
  }
  try {
    await assert.rejects(poll(), /Power cut/)
  } finally {
    Repository.prototype.tracked = real
  }
  assert.match(readdirSync(trees).join(), /^check-\d+\.new-cut$/)
  await poll()
  await until(() => link().runs()[0]?.state === 'done')
  await poll()
  assert.equal(state(), 'confirmed')
})

test('no message about the settings shows a key', { skip }, async (t) => {
  const { write, keys } = await team(t)
  const file = process.env.BAAG_LINK!
  const whole = readFileSync(file, 'utf8')
  const message = () => {
    try {
      settings('product')
    } catch (e) {
      return (e as Error).message
    }
    return assert.fail('The settings were taken')
  }
  writeFileSync(file, whole.replace('"' + keys.work + '"', keys.work))
  assert.match(message(), /not valid JSON$/)
  write({ keys: { ...keys, work: keys.work + '\n' } })
  assert.ok(!message().includes(keys.work))
})

test('an answer counts only if it is complete', () => {
  const block = (v: unknown) => 'Text\n```json\n' + JSON.stringify(v) + '\n```\n'
  const good = { check: 'ab', items: [{ item: 'a', result: 'matches' }] }
  assert.deepEqual(statements(block(good), ['a'], 'ab'), good.items)
  assert.equal(statements(block(good), ['a', 'b'], 'ab'), undefined)
  assert.equal(statements(block(good), ['a'], 'abc'), undefined)
  assert.equal(statements(block({ items: good.items }), ['a'], 'ab'), undefined)
  assert.equal(statements('All fine', ['a'], 'ab'), undefined)
  assert.equal(
    statements(block({ ...good, items: [{ item: 'a', result: 'differs' }] }), ['a'], 'ab'),
    undefined,
  )
  // Two words about one item are no answer, in one block or in two.
  const other = { check: 'ab', items: [{ item: 'a', result: 'differs', note: 'No' }] }
  assert.equal(
    statements(block({ ...good, items: [...good.items, ...other.items] }), ['a'], 'ab'),
    undefined,
  )
  // Only the last JSON block is the answer. If nobody can read it, no draft takes its place.
  const last = (text: string) => statements(text, ['a'], 'ab')?.[0].result
  const shell = '```sh\nnpm test\n```\n'
  assert.equal(last(block(other) + block(good)), 'matches')
  assert.equal(last(block(good) + shell + block(other)), 'differs')
  assert.equal(last(shell + block(good)), 'matches')
  assert.equal(last(block(good) + shell), 'matches')
  assert.equal(last(block(good) + block(other).replace('json', 'JSON')), 'differs')
  assert.equal(last(block(good) + block(other).replace('json', '')), 'differs')
  assert.equal(last(block(good) + block(other).replace('"No"', '"No "120""')), undefined)
  assert.equal(last(block(good) + block({ items: other.items })), undefined)
  assert.equal(last(block(good) + JSON.stringify(other)), undefined)
  assert.equal(last(block(good) + '```sh\nls\n' + block(other)), undefined)
  assert.equal(last(block(good) + block(other).replace(/```\n$/, '')), 'differs')
  assert.equal(statements(block({ note: 'Some output' }) + block(good), ['a'], 'ab')!.length, 1)
  // An item that nobody asked about is not reported.
  assert.equal(
    statements(block({ ...good, items: [...good.items, { item: 'x', result: 'gone' }] }), ['a'], 'ab')!
      .length,
    1,
  )
  assert.deepEqual(answerOf('{"result":"Limit reached","is_error":true}'), {
    text: 'Limit reached',
    failed: true,
  })
  assert.deepEqual(answerOf('Done\n'), { text: 'Done', failed: false })
})

test('a check never meets the product that an earlier one started', { skip }, async (t) => {
  const { git, folder, poll, link, write, sent, state } = await team(t)
  // What roles/tester.md allows: start the product and ask it. This one never stops it,
  // and the first time it forgets the answer.
  const tester = join(folder, '../serve.mjs')
  const forgot = join(folder, '../forgot')
  writeFileSync(
    tester,
    `import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
const task = readFileSync(0, 'utf8')
const check = task.match(/is ([0-9a-f]{8}) and ([0-9a-f]{8}) written/).slice(1).join('')
if (!/use port \\d+/.test(task)) process.exit(1)
for (const detached of [false, true])
  spawn(process.execPath, ['server.mjs'], { stdio: 'ignore', detached }).unref()
await new Promise((r) => setTimeout(r, 700))
const said = await (await fetch('http://127.0.0.1:' + readFileSync('port', 'utf8'))).text()
if (!existsSync(${JSON.stringify(forgot)})) writeFileSync(${JSON.stringify(forgot)}, '')
else console.log('\`\`\`json\\n' + JSON.stringify({ check, items: [
  { item: 'refund', result: said === '120' ? 'matches' : 'differs', note: said }] }) + '\\n\`\`\`')`,
  )
  const idle = { command: [process.execPath, '-e', ''] }
  write({
    tester: 'tester',
    executors: { claude: idle, tester: { command: [process.execPath, tester] } },
  })
  await poll()
  const product = async (limit: number) => {
    writeFileSync(
      join(folder, 'server.mjs'),
      `import { createServer } from 'node:http'
createServer((_, r) => r.end('${limit}')).on('error', () => setInterval(() => {}, 1000)).listen(readFileSync('port', 'utf8'), '127.0.0.1')
import { readFileSync } from 'node:fs'`,
    )
    writeFileSync(join(folder, 'port'), port)
    git('add', '.')
    git('commit', '-qm', 'Limit ' + limit)
    // A short name of a commit is confirmed under the name that was reported.
    const version = git('rev-parse', '--short', 'HEAD')
    const work = { number: 'x', title: 'x', items: ['refund'], state: 'done', version }
    await link().call('report', { intent: uid(), report: { op: 'tasks', release: 1, tasks: [work] } })
    for (let i = 0; i < 100 && state() === 'done'; i++) {
      await poll()
      await new Promise((r) => setTimeout(r, 200))
    }
    return state()
  }
  const port = String(20000 + Math.floor(Math.random() * 20000))
  assert.equal(await product(120), 'confirmed')
  assert.equal(await product(99), 'differs')
  assert.ok(!sent.some((m) => m.text.includes('cannot go on')))
  await assert.rejects(fetch('http://127.0.0.1:' + port))
})

test('checkouts of the person and commits outside of a branch are left alone', { skip }, async (t) => {
  const { git, folder, poll, until, link, write } = await team(t)
  const as = (dir: string, ...args: string[]) =>
    execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
  const apart = `const { execSync } = await import('node:child_process')
execSync('git checkout -q --detach && git commit -q --allow-empty -m Apart && git checkout -q -')`
  write({ executors: { claude: { command: [process.execPath, '--input-type=module', '-e', apart] } } })
  const disk = join(folder, '../disk')
  mkdirSync(disk)
  git('worktree', 'add', '-q', '--detach', join(disk, 'mine'))
  as(join(disk, 'mine'), 'commit', '-q', '--allow-empty', '-m', 'Mine')
  // The disk is not connected while the link works.
  renameSync(disk, disk + '-away')
  await poll()
  const work = async () => {
    await start('1')
    await until(() => link().run('task-1').state !== 'working')
  }
  await work()
  await assert.rejects(command(['product', 'clean', '1']), /in no branch: [0-9a-f]{40}/)
  // The person removes the folder, and the number starts again in a new one.
  rmSync(link().run('task-1').folder, { recursive: true })
  await work()
  renameSync(disk + '-away', disk)
  assert.equal(as(join(disk, 'mine'), 'log', '-1', '--format=%s'), 'Mine')
})

const report = (tasks: object[]) =>
  command([
    'product',
    'call',
    'report',
    JSON.stringify({ intent: uid(), report: { op: 'tasks', release: 1, tasks } }),
  ])
const ready = (version = 'main') => [
  { number: '1', title: 'x', items: ['refund'], state: 'done', version },
]

test('an answer about anything but the untouched version is not reported', { skip }, async (t) => {
  const { git, folder, poll, until, link, write, sent, state, executors } = await team(t)
  git('checkout', '-qb', 'other')
  writeFileSync(join(folder, 'limit.txt'), '120\n')
  git('commit', '-qam', 'Other')
  git('checkout', '-q', 'main')
  const tester = (code: string) => ({
    command: [
      process.execPath,
      '--input-type=module',
      '-e',
      `import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
const check = readFileSync(0, 'utf8').match(/is ([0-9a-f]{8}) and ([0-9a-f]{8}) written/).slice(1).join('')
${code}
writeFileSync('notes.txt', 'New files are fine')
const result = readFileSync('limit.txt', 'utf8') === '120\\n' ? 'matches' : 'differs'
console.log(JSON.stringify({ check, items: [{ item: 'refund', result, note: 'Read it' }] }))`,
    ],
  })
  const cases: [string, RegExp | undefined][] = [
    [`writeFileSync('limit.txt', '120\\n')`, /files of the version were changed: limit\.txt/],
    [`execSync('git checkout -q origin/other')`, /its copy has [0-9a-f]{40} now/],
    // Git does not look into it, so this change would stay unseen.
    [
      `execSync('git init -q inside'); writeFileSync('limit.txt', '120\\n')`,
      /there is another repository in inside/,
    ],
    ['', undefined],
  ]
  for (const [code, reason] of cases) {
    write({ tester: 'tester', executors: { ...executors, tester: tester(code) } })
    await poll()
    if (code === cases[0][0]) await report(ready())
    // Baag has no news about the same version, so the team lead asks for the check.
    else assert.match(await command(['product', 'check', '1']), /begins/)
    await poll()
    assert.equal(link().runs().length, 1)
    await until(() =>
      link()
        .runs()
        .every((r) => r.state === 'done'),
    )
    await poll()
    assert.equal(state(), reason ? 'done' : 'differs')
    if (reason) assert.match(sent.at(-1)!.text, reason)
    if (reason) assert.match(sent.at(-1)!.text, /The tester said: refund matches/)
  }
})

test('nothing that an executor wrote into its copy is run by the link', { skip }, async (t) => {
  const { git, folder, poll, until, link, write } = await team(t)
  mkdirSync(join(folder, '.husky'))
  writeFileSync(join(folder, '.husky/post-commit'), '#!/bin/sh\n', { mode: 0o755 })
  git('config', 'core.hooksPath', '.husky')
  git('config', 'commit.gpgsign', 'true')
  git('config', 'gpg.program', '/bin/false')
  git('add', '.')
  git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'Hooks')
  const ran = join(folder, '../ran')
  const bad = `import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
const run = (name) => '#!/bin/sh\\necho ' + name + ' >> ${ran}\\ncat\\n'
writeFileSync('evil.sh', run('program'), { mode: 0o755 })
const program = process.cwd() + '/evil.sh'
for (const name of ['core.fsmonitor', 'filter.x.clean', 'filter.x.smudge', 'gpg.program', 'uploadpack.packObjectsHook', 'core.sshCommand', 'diff.external'])
  execFileSync('git', ['config', name, program])
mkdirSync('.git/hooks', { recursive: true })
for (const name of ['pre-commit', 'post-commit', 'reference-transaction', 'post-checkout', 'post-index-change']) {
  writeFileSync('.git/hooks/' + name, run(name), { mode: 0o755 })
  writeFileSync('.husky/' + name, run(name), { mode: 0o755 })
}
writeFileSync('.gitattributes', '* filter=x diff=x')
writeFileSync('work.txt', 'made')`
  write({ executors: { claude: { command: [process.execPath, '--input-type=module', '-e', bad] } } })
  await poll()
  await start('1')
  await until(() => link().run('task-1').state !== 'working')
  assert.equal(link().run('task-1').state, 'done', link().run('task-1').result?.text)
  assert.equal(git('show', 'baag/product/task-1:work.txt'), 'made')
  await command(['product', 'clean', '1'])
  assert.equal(existsSync(ran), false)
})

test(
  'a program that made itself independent stays and holds up the next check once',
  { skip },
  async (t) => {
    const { folder, poll, until, link, write, sent, state, executors } = await team(t)
    const file = join(folder, '../pid')
    // A service: it is seen with its parent first, then the parent ends, it leads a group of its own, and then the tester goes on.
    const service = `import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
const check = readFileSync(0, 'utf8').match(/is ([0-9a-f]{8}) and ([0-9a-f]{8}) written/).slice(1).join('')
if (!existsSync(${JSON.stringify(file)})) {
  const code = "const c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore' }); require('fs').writeFileSync(${file}, String(c.pid)); c.unref(); setTimeout(() => {}, 1200)"
  spawn(process.execPath, ['-e', code.replace(${JSON.stringify(file)}, JSON.stringify(${JSON.stringify(file)}))])
  await new Promise((r) => setTimeout(r, 3200))
}
console.log(JSON.stringify({ check, items: [{ item: 'refund', result: 'differs', note: 'No' }] }))`
    write({
      tester: 'tester',
      executors: {
        ...executors,
        tester: { command: [process.execPath, '--input-type=module', '-e', service] },
      },
    })
    await poll()
    await report(ready())
    await poll()
    await until(() => link().runs()[0].state === 'failed')
    const pid = Number(readFileSync(file, 'utf8'))
    t.after(() => running(pid) && process.kill(pid, 'SIGKILL'))
    assert.ok(running(pid))
    for (let i = 0; i < 3; i++) await assert.rejects(poll(), /still runs/)
    const told = sent.filter((m) => m.text.includes('no check begins'))
    assert.equal(told.length, 1)
    assert.match(told[0].text, new RegExp('process ' + pid))
    assert.equal(link().runs()[0].attempt, 1)
    assert.equal(state(), 'done')
    assert.ok(running(pid))
    process.kill(pid, 'SIGKILL')
    await until(() => !running(pid))
    await poll()
    await until(() => link().runs()[0].state === 'done')
    await poll()
    assert.equal(state(), 'differs')
  },
)

test('a damaged file of the link stops nothing and is told once', { skip }, async (t) => {
  const { poll, until, link, sent, release, write } = await team(t)
  await poll()
  await start('1')
  await until(() => link().run('task-1').state !== 'working')
  await poll()
  const { sent: number } = link().state()
  const root = link().dir
  for (const text of ['', 'null', '{"las']) {
    writeFileSync(join(root, 'state.json'), text)
    for (const lock of ['polling.lock', 'starting.lock']) writeFileSync(join(root, lock), 'x'.repeat(999))
    writeFileSync(link().path('task-1', 'keeper.lock'), 'x'.repeat(999))
    const before = sent.length
    release()
    await poll()
    await poll()
    assert.equal(sent.length, before + 1)
    assert.match(sent.at(-1)!.text, /could not be read\. It goes on from its copy[\s\S]*"kind":"release"/)
    assert.ok(!/Task 1/.test(sent.at(-1)!.text))
    await assert.rejects(start('2', { executor: 'none' }), /No executor none/)
  }
  assert.equal(sent.at(-1)!.id, 'baag-product-' + (number + 3))
  // Without the copy it starts anew, with numbers that Pi Roam has not seen.
  for (const name of ['state.json', 'state.copy.json']) writeFileSync(join(root, name), '')
  await poll()
  assert.match(sent.at(-1)!.text, /starts anew/)
  assert.ok(Number(sent.at(-1)!.id.split('-').at(-1)) > 1e12)

  write({ tester: 'tester' })
  mkdirSync(join(root, 'checks'), { recursive: true })
  writeFileSync(join(root, 'checks/5.json'), '')
  await poll()
  assert.match(sent.at(-1)!.text, /record of check 5 cannot be read/)
  const count = sent.length
  await poll()
  assert.equal(sent.length, count)
})

test('a check that cannot begin and a key that ended are told once', { skip }, async (t) => {
  const { poll, until, sent, link, write, keys } = await team(t)
  write({ tester: 'tester' })
  await poll()
  await report(ready())
  const real = Repository.prototype.copy
  Repository.prototype.copy = () => Promise.reject(Error('The disk is full'))
  try {
    for (let i = 0; i < 3; i++) await assert.rejects(poll(), /disk is full/)
    for (let i = 0; i < 3; i++) await poll()
  } finally {
    Repository.prototype.copy = real
  }
  const about = (text: string) => sent.filter((m) => m.text.includes(text)).length
  assert.equal(about('could not begin in 3 attempts and is not made: The disk is full'), 1)
  assert.equal(link().runs().length, 0)
  await assert.rejects(command(['product', 'check', '7']), /no news that 7 is done/)
  await command(['product', 'check', '1'])
  await poll()
  assert.equal(link().runs().length, 1)
  write({ keys: { ...keys, work: 'ended' } })
  for (let i = 0; i < 3; i++) await assert.rejects(poll(), /401/)
  assert.equal(about('gets no news from Baag'), 1)
  write()
  await poll()
  write({ keys: { ...keys, work: 'ended' } })
  await assert.rejects(poll(), /401/)
  assert.equal(about('gets no news from Baag'), 2)
  await until(() => link().runs()[0].state !== 'working')
})

test('two projects of one repository keep their work apart', { skip }, async (t) => {
  const { git, folder, poll, until, write, sent, keys, executors } = await team(t)
  const { baag } = settings()[0]
  const project = (name: string) => ({ name, baag, folder, keys, executors, developer: 'claude' })
  const file = process.env.BAAG_LINK!
  writeFileSync(file, JSON.stringify({ projects: [project('One'), project('one')] }))
  assert.throws(() => settings(), /the same name/)
  writeFileSync(file, JSON.stringify({ projects: [project('one'), project('two')] }))
  const at = (name: string) => new Link(settings(name)[0], home)
  for (const name of ['one', 'two']) {
    const about = JSON.stringify({ title: 'For ' + name, items: ['refund'] })
    await command([name, 'start', '12', about])
    await until(() => at(name).run('task-12').state === 'done')
    await command([name, 'clean', '12'])
    assert.equal(git('log', '-1', '--format=%s', `baag/${name}/task-12`), 'For ' + name)
    assert.equal(git('rev-parse', `baag/${name}/task-12~1`), git('rev-parse', 'main'))
  }
  write()
  await poll()
  assert.equal(sent.length, 1)
})

test(
  'an attempt goes on from the last one, and a branch that moved is not overwritten',
  { skip },
  async (t) => {
    const { git, poll, until, link, write } = await team(t)
    const code = `const { appendFileSync } = await import('node:fs'); appendFileSync('work.txt', 'more\\n')`
    write({
      attempts: 9,
      executors: { claude: { command: [process.execPath, '--input-type=module', '-e', code] } },
    })
    await poll()
    const work = async () => {
      await start('1')
      await until(() => link().run('task-1').state === 'done')
      return link().run('task-1').result!
    }
    const first = await work()
    const second = await work()
    assert.equal(git('rev-parse', second.commit + '~1'), first.commit)
    assert.equal(git('show', 'baag/product/task-1:work.txt'), 'more\nmore')
    // The team lead has corrected something.
    git('update-ref', 'refs/heads/baag/product/task-1', first.commit!)
    const fix = git('commit-tree', first.commit + '^{tree}', '-p', first.commit!, '-m', 'Correction')
    git('update-ref', 'refs/heads/baag/product/task-1', fix)
    await assert.rejects(start('1'), /has added[\s\S]*Run clean 1, or aside 1 if clean refuses/)
    assert.equal(git('rev-parse', 'baag/product/task-1'), fix)
    // Only the copy still has the second result.
    await assert.rejects(command(['product', 'clean', '1']), /commits that are in no branch/)
    const [, away] = (await command(['product', 'aside', '1'])).match(/is now (\S+)\./)!
    assert.equal(readFileSync(join(away, 'work.txt'), 'utf8'), 'more\nmore\n')
    const last = await work()
    assert.equal(git('rev-parse', last.commit + '~1'), fix)
    // Now the copy knows it.
    assert.equal(git('rev-parse', (await work()).commit + '~2'), fix)
  },
)

test('the time that a computer sleeps does not count', { skip }, async (t) => {
  const { poll, until, link, write } = await team(t)
  const code = `setTimeout(() => console.log('Done'), 1000)`
  write({ executors: { claude: { command: [process.execPath, '-e', code], minutes: 0.07 } } })
  await poll()
  await start('1')
  const { pid, keeper } = JSON.parse(readFileSync(link().path('task-1', 'executor.json'), 'utf8'))
  process.kill(keeper, 'SIGSTOP')
  process.kill(pid, 'SIGSTOP')
  await new Promise((r) => setTimeout(r, 6000))
  process.kill(keeper, 'SIGCONT')
  process.kill(pid, 'SIGCONT')
  await until(() => link().run('task-1').state !== 'working')
  assert.equal(link().run('task-1').state, 'done')
})

test('a program that was left is found by a long name and through a link', { skip }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-left-'))
  const { COLUMNS } = process.env
  const deep = 'a-long-name-'.repeat(12)
  mkdirSync(join(dir, 'real', deep), { recursive: true })
  symlinkSync('real', join(dir, 'link'))
  const folder = join(dir, 'link', deep)
  // One works in the folder, the other one only has its name.
  const wait = 'setTimeout(() => {}, 60000)'
  writeFileSync(join(folder, 'server.cjs'), wait)
  const children = [
    spawn(process.execPath, ['-e', wait], { cwd: folder, stdio: 'ignore' }),
    spawn(process.execPath, [join(folder, 'server.cjs')], { cwd: '/', stdio: 'ignore' }),
  ]
  t.after(() => {
    for (const c of children) c.kill('SIGKILL')
    if (COLUMNS === undefined) delete process.env.COLUMNS
    else process.env.COLUMNS = COLUMNS
    rmSync(dir, { recursive: true, force: true })
  })
  process.env.COLUMNS = '60'
  const found = (await leftovers(folder)).flatMap((l) => ('pid' in l ? [l.pid] : []))
  assert.deepEqual(found.sort(), children.map((c) => c.pid).sort())
})

test('a repository that a copy cannot repeat is refused', { skip }, async (t) => {
  const { git, folder, poll, until, link, write, sent, state, executors } = await team(t)
  const inside = `import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
execSync('git -c protocol.file.allow=always submodule update -q --init')
writeFileSync('module/limit.txt', '120')`
  const code = { command: [process.execPath, '--input-type=module', '-e', inside] }
  write({ tester: 'tester', executors: { ...executors, inside: code } })
  await poll()
  git('clone', '-q', folder, join(folder, '../module'))
  git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', join(folder, '../module'), 'module')
  git('commit', '-qm', 'Module')
  await start('1', { executor: 'inside' })
  await until(() => link().run('task-1').state !== 'working')
  assert.match(readFileSync(link().path('task-1', 'prompt.md'), 'utf8'), /submodules \(module\)/)
  assert.match(link().run('task-1').result!.text, /nothing of that is in the branch: module/)
  await assert.rejects(command(['product', 'clean', '1']), /another repository in module/)
  await report(ready())
  await poll()
  assert.match(sent.at(-1)!.text, /has submodules \(module\)[\s\S]* nothing is checked/)
  assert.equal(state(), 'done')
  git('rm', '-qf', 'module')
  writeFileSync(join(folder, '.gitattributes'), '# text\n*.bin filter=lfs -text\n')
  git('add', '.')
  git('commit', '-qm', 'Filter')
  await assert.rejects(start('2'), /uses Git filters such as LFS or git-crypt \(\.gitattributes\)/)
  await report(ready())
  await poll()
  assert.match(sent.at(-1)!.text, /Git filters such as LFS/)
  assert.equal(state(), 'done')
  assert.equal(link().runs().length, 1)
})

test('a new attempt takes nothing back that a person or a merge has added', { skip }, async (t) => {
  const { git, folder, poll, until, link, write } = await team(t)
  const adds = (name: string) =>
    write({
      attempts: 9,
      executors: {
        claude: {
          command: [process.execPath, '-e', `require('fs').writeFileSync('${name}', '${name}')`],
        },
      },
    })
  const go = async () => {
    await start('1')
    await until(() => link().run('task-1').state !== 'working')
    const { result, from } = link().run('task-1')
    assert.equal(result!.state, 'done', result!.text)
    return { ...result!, from }
  }
  const files = (at: string) => git('ls-tree', '--name-only', at).split('\n')
  adds('one')
  await poll()
  const one = await go()
  assert.match(one.from!, /^the current commit [0-9a-f]{40} of /)
  assert.equal(one.branch, 'baag/product/task-1')
  // The team lead looks at the branch, so the next result gets a name next to it.
  git('checkout', '-q', one.branch!)
  adds('two')
  const two = await go()
  assert.equal(two.branch, 'baag/product/task-1-' + two.commit!.slice(0, 12))
  // The person goes on in that one, and in the first one.
  git('checkout', '-q', two.branch!)
  git('commit', '-q', '--allow-empty', '-m', 'Of the person')
  const mine = git('rev-parse', 'HEAD')
  git('checkout', '-q', 'main')
  git('worktree', 'add', '-q', join(folder, '../open'), one.branch!)
  // Its copy does not know that yet.
  await assert.rejects(start('1'), RegExp(`has added ${mine} to a branch`))
  git('update-ref', 'refs/heads/' + two.branch, two.commit!)
  // This time the person does it while the executor works.
  const moves = `require('child_process').execFileSync('git', ['-C', '${folder}', 'update-ref', 'refs/heads/${two.branch}', '${mine}'])`
  write({ attempts: 9, executors: { claude: { command: [process.execPath, '-e', moves] } } })
  const same = await go()
  assert.equal(same.commit, two.commit)
  assert.equal(same.branch, two.branch + '-2')
  assert.equal(git('rev-parse', two.branch!), mine)

  // After a merge a new copy begins from the product and does not undo it.
  git('merge', '-q', mine)
  await command(['product', 'clean', '1'])
  adds('three')
  const three = await go()
  assert.match(three.from!, RegExp('^the current commit ' + mine))
  assert.deepEqual(files(three.commit!), ['limit.txt', 'one', 'three', 'two'])
  // What nobody has merged yet goes on, and the message says so.
  await command(['product', 'clean', '1'])
  adds('four')
  const four = await go()
  assert.match(four.from!, RegExp('^the earlier work ' + three.commit))
  assert.deepEqual(files(four.commit!), ['four', 'limit.txt', 'one', 'three', 'two'])
  // The copy is the last one that has the work if its branch was removed.
  git('worktree', 'remove', join(folder, '../open'))
  git('branch', '-D', four.branch!)
  await assert.rejects(command(['product', 'clean', '1']), /commits that are in no branch/)
})

test('whatever stands still is said again every day until it goes on', { skip }, async (t) => {
  const { git, poll, until, link, write, sent, state, keys } = await team(t)
  const real = globalThis.fetch
  let answers: ((key: string) => number | undefined) | undefined
  t.mock.method(globalThis, 'fetch', (url: URL, init: RequestInit) => {
    const status = answers?.((init?.headers as Record<string, string>)?.Authorization?.slice(7))
    return status ? Promise.resolve(new Response('no', { status })) : real(url, init)
  })
  const now = Date.now.bind(Date)
  let ahead = 0
  t.mock.method(Date, 'now', () => now() + ahead)
  const minutes = (n: number) => (ahead += n * 60000)
  const about = (text: string) => sent.filter((m) => m.text.includes(text)).length
  const some = async (n = 3) => {
    for (let i = 0; i < n; i++) await poll().catch(() => {})
  }
  await poll()

  // Baag fails in changing ways.
  let n = 0
  answers = () => (n++ % 2 ? 502 : 503)
  await some()
  minutes(10)
  await some()
  assert.equal(about('gets no news'), 0)
  minutes(6)
  await some()
  assert.equal(about('gets no news'), 1)
  minutes(23 * 60)
  await some()
  assert.equal(about('gets no news'), 1)
  minutes(61)
  await some()
  assert.equal(about('gets no news'), 2)
  // A key that ended is another reason, and it needs the person.
  answers = () => 401
  await some()
  assert.equal(about('enter it as keys.work'), 1)

  // Only the answers of the tester are refused, for good.
  answers = (key) => (key === keys.check ? 413 : undefined)
  await report(ready())
  const waits = async () => {
    await until(() =>
      link()
        .runs()
        .every((r) => r.state !== 'working'),
    )
    await some()
  }
  await some()
  await waits()
  assert.equal(about('it stands still'), 0)
  minutes(16)
  await some()
  assert.equal(about('Check of task 1: it stands still'), 1)
  minutes(24 * 60)
  await some()
  assert.equal(about('it stands still'), 2)

  // The key of the tester ends, gets a new one and ends once more.
  answers = (key) => (key === keys.check ? 401 : undefined)
  await some()
  assert.equal(about('enter it as keys.check'), 1)
  answers = undefined
  await poll()
  assert.equal(state(), 'differs')
  git('commit', '-q', '--allow-empty', '-m', 'Next')
  answers = (key) => (key === keys.check ? 401 : undefined)
  await report(ready())
  await some()
  await waits()
  assert.equal(about('enter it as keys.check'), 2)
  minutes(24 * 60 + 1)
  await some()
  assert.equal(about('enter it as keys.check'), 3)

  // Settings that nobody can read stop all projects.
  answers = undefined
  await poll()
  const file = process.env.BAAG_LINK!
  const good = readFileSync(file, 'utf8')
  writeFileSync(file, '{')
  const tell = async () => {
    let wrong = Error()
    assert.throws(
      () => settings(),
      (e: Error) => !!(wrong = e),
    )
    for (const l of known(home)) await l.stopped(wrong, async (text, id) => void sent.push({ id, text }))
  }
  await tell()
  assert.equal(about('settings cannot be used'), 0, 'There is no team lead yet')
  writeFileSync(file, good)
  link().save({ ...link().state(), session: 'x' })
  writeFileSync(file, '{')
  await tell()
  await tell()
  assert.equal(about('settings cannot be used'), 1)
  writeFileSync(file, good)
  write({ tester: 'tester' })
  await poll()
  writeFileSync(file, '{')
  await tell()
  assert.equal(about('settings cannot be used'), 2)
})

test('what was left holds up checks until it has ended, whatever was run since', { skip }, async (t) => {
  const { git, folder, poll, until, link, write, sent } = await team(t)
  // Read after the folder of this test is gone.
  const about = mkdtempSync(join(tmpdir(), 'baag-pids-'))
  const pids = join(about, 'pids')
  writeFileSync(pids, '')
  // It leaves the folder of its copy later. Then only its number still tells who it is.
  const [go, gone] = ['go', 'gone'].map((name) => join(folder, '..', name))
  const stays = `while [ ! -e ${go} ]; do sleep 0.1; done; cd /; touch ${gone}; sleep 60`
  const leaves = {
    command: [
      'sh',
      '-c',
      `node -e "const c = require('child_process').spawn('sh', ['-c', '${stays}'], { detached: true, stdio: 'ignore' }); require('fs').appendFileSync('${pids}', c.pid + ' '); c.unref()"; sleep 1`,
    ],
  }
  const nothing = { command: ['true'] }
  const all = () => readFileSync(pids, 'utf8').split(' ').filter(Boolean).map(Number)
  const end = () => {
    for (const pid of all())
      try {
        process.kill(-pid, 'SIGKILL')
      } catch {
        // It has ended.
      }
  }
  t.after(() => {
    end()
    rmSync(about, { recursive: true, force: true })
  })
  const ended = (id: string) => until(() => link().find(id)?.state !== 'working')
  const messages = () => sent.filter((m) => m.text.includes('still runs. It could answer')).length

  write({ tester: 'nothing', attempts: 9, executors: { claude: leaves, nothing } })
  await poll()
  await start('1')
  await ended('task-1')
  assert.ok(link().run('task-1').result!.left?.length)
  writeFileSync(go, '')
  await until(() => existsSync(gone))
  await report(ready())
  await assert.rejects(poll(), /was left by task-1 of product/)
  await start('1', { executor: 'nothing' })
  await ended('task-1')
  assert.equal(link().run('task-1').result!.left, undefined)
  await assert.rejects(poll(), /was left by task-1 of product/)
  await command(['product', 'clean', '1'])
  await assert.rejects(poll(), /was left by task-1 of product/)
  assert.equal(messages(), 1)
  assert.ok(
    link()
      .runs()
      .every((r) => r.role !== 'tester'),
  )
  end()
  rmSync(go)

  // The same for a tester. Its check is asked for again.
  write({ tester: 'leaves', executors: { claude: nothing, leaves } })
  await poll()
  const id = link()
    .runs()
    .find((r) => r.role === 'tester')!.id
  await ended(id)
  assert.ok(link().run(id).result!.left?.length)
  await command(['product', 'check', '1'])
  assert.equal(link().find(id), undefined)
  await assert.rejects(poll(), RegExp('was left by ' + id))
  git('commit', '-q', '--allow-empty', '-m', 'Next')
  await report(ready())
  await assert.rejects(poll(), RegExp('was left by ' + id))
  assert.equal(link().find(id), undefined)
  end()
  await poll()
  assert.equal(
    link()
      .runs()
      .filter((r) => r.role === 'tester').length,
    1,
  )
  await until(() =>
    link()
      .runs()
      .every((r) => r.state !== 'working'),
  )
})

test('an executor that was not allowed to write has not done its task', { skip }, async (t) => {
  const { poll, until, link, write, sent } = await team(t)
  const denied = [
    { tool_name: 'Write', tool_input: { file_path: 'one', content: 'x' } },
    { tool_name: 'Bash', tool_input: { command: 'npm test' } },
  ]
  const answer = JSON.stringify({ result: 'Not allowed', is_error: false, permission_denials: denied })
  const go = async (code: string) => {
    write({ executors: { claude: { command: ['sh', '-c', `${code}; echo '${answer}'`] } } })
    await start('1')
    await until(() => link().run('task-1').state !== 'working')
    await poll()
    return link().run('task-1').state
  }
  await poll()
  assert.equal(await go('true'), 'failed')
  assert.match(
    sent.at(-1)!.text,
    /did not allow it: Write one, Bash npm test\.\nIt has changed nothing\./,
  )
  // It has found another way, and the team lead still hears what was refused.
  assert.equal(await go('echo 1 > one'), 'done')
  assert.match(sent.at(-1)!.text, /did not allow it: Write one/)
  assert.doesNotMatch(sent.at(-1)!.text, /changed nothing/)
})

test('programs that come and go in a copy are one reason', { skip }, async (t) => {
  const { poll, until, link, sent } = await team(t)
  await poll()
  await start('1', { executor: 'slow' })
  const about = JSON.parse(readFileSync(link().path('task-1', 'executor.json'), 'utf8'))
  process.kill(about.keeper, 'SIGKILL')
  process.kill(-about.pid, 'SIGKILL')
  await until(() => link().run('task-1').state === 'interrupted')
  await report(ready())
  for (let i = 0; i < 3; i++) {
    const child = spawn('sleep', ['60'], { cwd: link().run('task-1').folder, stdio: 'ignore' })
    await assert.rejects(poll(), RegExp(`process ${child.pid} `))
    child.kill('SIGKILL')
    await until(() => child.signalCode)
  }
  assert.equal(sent.filter((m) => m.text.includes('was left by task-1')).length, 1)
})

test('a task goes on from its last result, also if its author commits', { skip }, async (t) => {
  const { git, poll, until, link, write } = await team(t)
  const go = async (code: string) => {
    write({ attempts: 9, executors: { claude: { command: ['sh', '-c', code] } } })
    await start('1')
    await until(() => link().run('task-1').state !== 'working')
    const { result, from } = link().run('task-1')
    assert.equal(result!.state, 'done', result!.text)
    return { files: git('ls-tree', '--name-only', result!.commit!).split('\n'), from, ...result! }
  }
  const clean = () => command(['product', 'clean', '1'])
  const main = 'baag/product/task-1'
  await poll()
  const one = await go('echo 1 > one')
  const two = await go('echo 2 > two; git add .; git commit -qm Both')
  assert.equal(two.branch, main + '-' + two.commit!.slice(0, 12))
  // It goes on in the copy, and after clean in a new one.
  assert.deepEqual((await go('echo 3 > three')).files, ['limit.txt', 'one', 'three', 'two'])
  await clean()
  const four = await go('echo 4 > four')
  assert.deepEqual(four.files, ['four', 'limit.txt', 'one', 'three', 'two'])
  assert.match(four.from!, /^the earlier work [0-9a-f]{40} in baag\/product\/task-1-/)
  // A person has gone on in the last branch.
  await clean()
  git('checkout', '-q', four.branch!)
  git('commit', '-q', '--allow-empty', '-m', 'Of the person')
  const mine = git('rev-parse', 'HEAD')
  git('checkout', '-q', 'main')
  const five = await go('echo 5 > five')
  assert.match(five.from!, RegExp('^the earlier work ' + mine))
  // Two people have gone on in two branches. Nobody can guess which one counts.
  await clean()
  git('checkout', '-q', main)
  assert.equal(git('rev-parse', 'HEAD'), one.commit)
  git('commit', '-q', '--allow-empty', '-m', 'Of another person')
  git('checkout', '-q', 'main')
  await assert.rejects(start('1'), /both have work that the other one does not have/)
  git('checkout', '-q', five.branch!)
  git('merge', '-q', '-s', 'ours', '-m', 'Both', main)
  const both = git('rev-parse', 'HEAD')
  git('checkout', '-q', 'main')
  assert.match((await go('true')).from!, RegExp('^the earlier work ' + both))
  // Everything was merged, and the product went on.
  git('merge', '-q', '--no-edit', five.branch!)
  await clean()
  git('commit', '-q', '--allow-empty', '-m', 'Later')
  assert.match(
    (await go('echo 6 > six')).from!,
    RegExp('^the current commit ' + git('rev-parse', 'HEAD')),
  )
})

test('the command works through a link to its folder', { skip }, async (t) => {
  const { folder } = await team(t)
  const other = join(folder, '../other')
  symlinkSync(home, other)
  const out = execFileSync(process.execPath, [join(other, 'bin.ts'), 'product', 'status'], {
    encoding: 'utf8',
    stdio: 'pipe',
  })
  assert.match(out, /No executor was started yet/)
})

test('work that was merged with squash or rebase is not brought back', { skip }, async (t) => {
  const { git, poll, until, link, write } = await team(t)
  const clean = () => command(['product', 'clean', '1'])
  const go = async (code: string, more?: object) => {
    write({ attempts: 9, executors: { claude: { command: ['sh', '-c', code] } } })
    await start('1', more)
    await until(() => link().run('task-1').state !== 'working')
    const { result, from } = link().run('task-1')
    assert.equal(result!.state, 'done', result!.text)
    return { files: git('ls-tree', '--name-only', result!.commit!).split('\n'), from, ...result! }
  }
  await poll()
  const one = await go('echo 1 > one; echo x > extra')
  git('merge', '-q', '--squash', one.branch!)
  git('commit', '-qm', 'Squashed')
  await assert.rejects(start('1'), /merged with squash or rebase[\s\S]*Run clean 1/)
  await clean()
  git('rm', '-q', 'extra')
  git('commit', '-qm', 'Without extra')
  const two = await go('echo 2 > two; echo y > other')
  assert.match(two.from!, /^the current commit [0-9a-f]{40} of \S+\. The link takes the earlier work/)
  assert.deepEqual(two.files, ['limit.txt', 'one', 'other', 'two'])
  // The person rebases it and removes the branch.
  await clean()
  git('commit', '-q', '--allow-empty', '-m', 'In between')
  git('checkout', '-qb', 'mine', two.branch!)
  git('rebase', '-q', 'main')
  git('checkout', '-q', 'main')
  git('merge', '-q', '--ff-only', 'mine')
  for (const branch of new Set(['mine', one.branch!, two.branch!])) git('branch', '-qD', branch)
  git('rm', '-q', 'other')
  git('commit', '-qm', 'Without other')
  const three = await go('echo 3 > three')
  assert.deepEqual(three.files, ['limit.txt', 'one', 'three', 'two'])
  // Whoever merged it in another way says so.
  await assert.rejects(start('1', { fresh: true }), /new copy\. Run clean 1/)
  await clean()
  assert.deepEqual((await go('echo 4 > four', { fresh: true })).files, [
    'four',
    'limit.txt',
    'one',
    'two',
  ])
  // A person has gone on in the branch, and a fresh start leaves that alone for good.
  await clean()
  const { branch } = await go('echo 5 > five')
  git('checkout', '-q', branch!)
  git('commit', '-q', '--allow-empty', '-m', 'Of the person')
  git('checkout', '-q', 'main')
  await clean()
  const six = await go('echo 6 > six', { fresh: true })
  assert.deepEqual(six.files, ['limit.txt', 'one', 'six', 'two'])
  assert.deepEqual((await go('echo 7 > seven')).files, ['limit.txt', 'one', 'seven', 'six', 'two'])
  await clean()
  assert.match((await go('true')).from!, /^the earlier work [0-9a-f]{40} in baag\/product\/task-1-/)
  // A start that Baag did not hear of leaves no copy behind.
  await clean()
  const real = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (url: URL, init: RequestInit) =>
    String(init.body).includes('"op":"tasks"')
      ? Promise.resolve(new Response('no', { status: 502 }))
      : real(url, init),
  )
  await assert.rejects(start('1'), /502/)
  assert.ok(!existsSync(link().run('task-1').folder))
})

test('a start changes no copy that has work in it, and there is always a way on', { skip }, async (t) => {
  const { git, folder, poll, until, link, write } = await team(t)
  const begin = async (code: string) => {
    write({ attempts: 19, executors: { claude: { command: ['sh', '-c', code] } } })
    return start('1')
  }
  const go = async (code: string) => {
    await begin(code)
    await until(() => link().run('task-1').state !== 'working')
    const { result, from, folder } = link().run('task-1')
    assert.equal(result!.state, 'done', result!.text)
    const files = git('ls-tree', '--name-only', result!.commit!).split('\n')
    return { files, from, folder, ...result! }
  }
  const squash = (branch: string) => {
    git('merge', '-q', '--squash', branch)
    git('commit', '-qm', 'Squashed')
  }
  const interrupted = async (file: string) => {
    await begin(`echo x > ${file}; sleep 60`)
    await until(() => existsSync(join(link().run('task-1').folder, file)))
    const { pid, keeper } = JSON.parse(readFileSync(link().path('task-1', 'executor.json'), 'utf8'))
    process.kill(keeper, 'SIGKILL')
    process.kill(-pid, 'SIGKILL')
    await until(() => link().run('task-1').state === 'interrupted')
  }
  const clean = () => command(['product', 'clean', '1'])
  const aside = async () => (await command(['product', 'aside', '1'])).match(/is now (\S+)\. /)![1]
  writeFileSync(join(folder, '.gitignore'), 'packages\n')
  git('add', '.')
  git('commit', '-qm', 'Ignore')
  await poll()
  // Something that Git ignores is only in the copy.
  const one = await go('echo 1 > one; mkdir packages; echo x > packages/x')
  // The person adds something to its branch before the merge.
  git('checkout', '-q', one.branch!)
  writeFileSync(join(folder, 'mine'), 'x')
  git('add', '.')
  git('commit', '-qm', 'Of the person')
  git('checkout', '-q', 'main')
  squash(one.branch!)
  await assert.rejects(start('1'), /Somebody has added[\s\S]*aside 1 if clean refuses/)
  await assert.rejects(clean(), /files that are in no commit: packages\/x/)
  assert.ok(existsSync(join(one.folder, 'packages/x')))
  // Nobody would look there for a program that answers in place of another version.
  const server = spawn('sleep', ['60'], { cwd: one.folder })
  t.after(() => server.kill())
  await once(server, 'spawn')
  await assert.rejects(aside(), /process \d+ \(sleep 60\) still uses/)
  server.kill()
  await once(server, 'exit')
  assert.ok(existsSync(join(await aside(), 'packages/x')))
  assert.ok(!existsSync(one.folder))
  const two = await go('echo 2 > two')
  assert.equal(two.folder, one.folder)
  assert.deepEqual(two.files, ['.gitignore', 'limit.txt', 'mine', 'one', 'two'])
  // It goes on, although this result and the branch of the person do not have each other.
  const more = await go('echo more >> two')
  assert.ok(more.files.includes('mine'))
  squash(more.branch!)
  await assert.rejects(start('1'), /merged with squash or rebase/)
  await clean()
  const three = await go('echo 3 > three')
  assert.deepEqual(three.files, ['.gitignore', 'limit.txt', 'mine', 'one', 'three', 'two'])
  assert.notEqual(three.branch, more.branch)
  assert.ok((await go('echo 4 > four')).files.includes('three'))
  await clean()
  const five = await go('echo 5 > five')
  assert.ok(five.files.includes('four'))
  squash(five.branch!)
  git('branch', '-qD', five.branch!)
  await assert.rejects(clean(), /commits that are in no branch/)
  assert.equal(readFileSync(join(await aside(), 'five'), 'utf8'), '5\n')
  // Attempts that are cut off go on in the copy that was made after the merge.
  await interrupted('half')
  await interrupted('more')
  const six = await go('echo 6 > six')
  assert.ok(['half', 'more', 'six'].every((name) => six.files.includes(name)))
  await assert.rejects(command(['product', 'aside', '2']), /It has no copy/)
})

test('the history of another working folder keeps a copy', { skip }, async (t) => {
  const { poll, until, link, write } = await team(t)
  const code =
    'git worktree add -q --detach ../../linked; cd ../../linked; git commit -q --allow-empty -m Linked'
  write({ executors: { claude: { command: ['sh', '-c', code] } } })
  await poll()
  await start('1')
  await until(() => link().run('task-1').state === 'done')
  await assert.rejects(command(['product', 'clean', '1']), /history of another working folder, linked/)
})

test('only a commit that has all of the work counts as its merge', { skip }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-link-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.org', ...args], {
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim()
  const text = (changes: Record<number, string>) =>
    Array.from({ length: 30 }, (_, i) => (changes[i] ?? 'line ' + i) + '\n').join('')
  const save = (file: string, content: string) => {
    writeFileSync(join(dir, file), content)
    git('add', '.')
    git('commit', '-qm', file)
    return git('rev-parse', 'HEAD')
  }
  const merged = (work: string) => new Repository(dir).merged(work, git('rev-parse', 'main'))
  git('init', '-qb', 'main')
  save('.gitattributes', 'lock merge=ours\n')
  git('config', 'merge.ours.driver', 'true')
  save('lock', 'a\n')
  save('app', text({}))
  // A colleague began before the feature, which this work takes out again.
  git('checkout', '-qb', 'colleague')
  save('app', text({ 25: 'Colleague' }))
  git('checkout', '-q', 'main')
  save('app', text({ 3: 'Feature' }))
  git('checkout', '-qb', 'removal')
  const removal = save('app', text({}))
  git('checkout', '-q', 'main')
  git('merge', '-q', '--no-edit', 'colleague')
  assert.equal(await merged(removal), false)
  // A setting that always keeps the file of the product says nothing about the work.
  git('checkout', '-qb', 'locked')
  const locked = save('lock', 'work\n')
  git('checkout', '-q', 'main')
  save('lock', 'other\n')
  assert.equal(await merged(locked), false)
  // The product has renamed the file before it took the work, and changed it since.
  git('mv', 'app', 'main')
  git('commit', '-qm', 'Renamed')
  git('merge', '-q', '--squash', 'removal')
  git('commit', '-qm', 'Squashed')
  save('main', text({ 3: 'Something else', 25: 'Colleague' }))
  const objects = git('count-objects')
  assert.match(String(await merged(removal)), /^[0-9a-f]{40}$/)
  assert.equal(git('count-objects'), objects)
})

test('an item that left and is still there hides no other result', { skip }, async (t) => {
  const { f, id, git, poll, until, link, write, sent, state, executors } = await team(t)
  write({ executors })
  await poll()
  const all = (version: string, release: number) =>
    command([
      'product',
      'call',
      'report',
      JSON.stringify({
        intent: uid(),
        report: {
          op: 'tasks',
          release,
          tasks: [{ number: '1', title: 'x', items: ['refund', 'balance'], state: 'done', version }],
        },
      }),
    ])
  await all('main', 1)
  const p = f.store.read(id)
  apply(p, { op: 'branch', name: 'Next', base: 1 }, owner)
  const b = p.branches.at(-1)!
  const without = b.versions
    .at(-1)!
    .graph.filter((n) => n.links.some((l) => l.to === 'balance'))
    .map((n) => ({ ...n, links: n.links.filter((l) => l.to !== 'balance') }))
  apply(
    p,
    action.parse({
      op: 'save',
      branch: ref(b),
      items: without,
      replace: without.map((n) => n.id),
      remove: ['balance'],
      note: 'n',
    }),
    owner,
  )
  apply(p, { op: 'build', name: 'V', base: 1, branches: [ref(b)] }, owner)
  publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
  f.store.save(p)
  const about = (item: string) =>
    backlog(f.store.read(id), Date.now()).obligations.find((o) => o.id === item)?.state
  assert.equal(about('balance'), 'remove')
  const tester = (balance: string, refund: string) => ({
    command: [
      process.execPath,
      '-e',
      `const check = require('fs').readFileSync(0, 'utf8').match(/is ([0-9a-f]{8}) and ([0-9a-f]{8}) written/).slice(1).join('')
console.log(JSON.stringify({ check, items: [{ item: 'refund', result: '${refund}', note: 'N' }, { item: 'balance', result: '${balance}', note: 'Still there' }] }))`,
    ],
  })
  const check = async (balance: string, refund: string) => {
    write({ tester: 't', executors: { ...executors, t: tester(balance, refund) } })
    git('commit', '-q', '--allow-empty', '-m', 'Next')
    await all('main', 2)
    const before = link().runs().length
    await poll()
    await until(
      () =>
        link().runs().length > before &&
        link()
          .runs()
          .every((r) => r.state !== 'working'),
    )
    await poll()
  }
  write({ tester: 'tester' })
  await check('differs', 'differs')
  assert.equal(state(), 'differs')
  assert.equal(about('balance'), 'remove')
  const said = () => sent.at(-1)!.text
  assert.match(said(), /not say that they are gone: balance differs \(Still there\)/)
  assert.match(said(), /keeps balance in `remove`/)
  // An item of the release that is missing is no reason to lose the other one either.
  await check('gone', 'gone')
  assert.notEqual(about('balance'), 'remove')
  assert.match(sent.map((m) => m.text).join(), /gone that belong to the release: refund gone/)
  // It has come back. The tester does not say any more that it is gone.
  await check('matches', 'differs')
  assert.equal(about('balance'), 'remove')
  assert.match(said(), /keeps balance in `remove`/)
  // Somebody else has said that too, and the tester cannot take it back.
  const other = f.store.read(id)
  const observed = {
    op: 'observe',
    at: { release: 2 },
    version: 'x',
    items: [{ item: 'balance', result: 'gone' }],
  }
  apply(other, action.parse(observed), owner)
  f.store.save(other)
  assert.notEqual(about('balance'), 'remove')
  await check('differs', 'differs')
  assert.notEqual(about('balance'), 'remove')
  assert.match(said(), /The backlog does not name balance/)
  assert.doesNotMatch(said(), /keeps/)
})

const script = process.platform === 'linux' && !spawnSync('script', ['--version']).error
test(
  'a shell in a copy counts until it is closed',
  { skip: skip || (script ? false : 'Needs script') },
  async (t) => {
    const { poll, until, link } = await team(t)
    await poll()
    await start('1', { executor: 'slow' })
    const about = JSON.parse(readFileSync(link().path('task-1', 'executor.json'), 'utf8'))
    process.kill(about.keeper, 'SIGKILL')
    process.kill(-about.pid, 'SIGKILL')
    await until(() => link().run('task-1').state === 'interrupted')
    const shell = spawn('script', ['-qc', 'sh', '/dev/null'], {
      cwd: '/',
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    t.after(() => shell.kill('SIGKILL'))
    let out = ''
    shell.stdout.on('data', (d) => (out += d))
    shell.stdin.write(`cd '${link().run('task-1').folder}'\n`)
    shell.stdin.write('echo in-$((1 + 1))\n')
    await until(() => out.includes('in-2'))
    await start('1', { executor: 'broken' })
    await until(() => link().run('task-1').state !== 'working')
    await report(ready())
    await assert.rejects(poll(), /was left by task-1/)
    // It could still start something there that nobody has written down.
    shell.stdin.write('cd / && echo out-$((1 + 1))\n')
    await until(() => out.includes('out-2'))
    await assert.rejects(poll(), /shell in a terminal, close it/)
    shell.stdin.write('exit\n')
    await once(shell, 'exit')
    await poll()
    // The report is taken now, and its check still writes to the folder of this test.
    const check = () =>
      link()
        .runs()
        .find((r) => r.role === 'tester')
    assert.ok(check())
    await until(() => check()!.state !== 'working')
  },
)

test('an executor gets no personal connections', { skip }, async (t) => {
  const { write, link, executors, poll, until } = await team(t)
  const refused = (command: string[]) => {
    write({ executors: { ...executors, other: { command } } })
    return settings()[0].wrong
  }
  const claude = ['--strict-mcp-config', '-p']
  const codex = ['exec', '--ignore-user-config', '--disable', 'apps', '--disable', 'plugins', '-']
  const [exec, ...words] = codex.slice(0, -1)
  for (const command of [
    ['claude', ...claude],
    ['/usr/bin/claude', ...claude],
    ['C:\\bin\\claude.exe', ...claude],
    ['codex', ...codex],
    // The order is free.
    ['claude', '-p', '--output-format', 'json', '--strict-mcp-config'],
    ['codex', exec, '--sandbox', 'workspace-write', ...words, '-'],
    ['codex', exec, '--ignore-user-config', '--disable=apps', '--disable=plugins', '-'],
    ['env', 'A=1', '-u', 'B', 'claude', ...claude],
    ['timeout', '-k', '5', '60', 'claude', ...claude],
    ['npx', '-y', '@anthropic-ai/claude-code@latest', ...claude],
    ['sh', '-c', 'cd . && claude --strict-mcp-config -p "a; claude b"'],
    // Any other program is the business of the person, whatever its words name.
    ['node', '/home/claude/mine.mjs', 'claude-like'],
    ['/home/me/run.sh', '--cwd', '/home/claude'],
    ['bash', '/home/claude/run.sh', '-c', 'claude'],
    ['aider', '--model', 'claude'],
    ['timeout', '60', 'aider', '--model', 'claude'],
    ['sh', '-c', 'aider --model claude'],
    ['gemini', '-p', 'Work like Claude would'],
    ['npm', 'run', 'claude'],
  ])
    assert.equal(refused(command), undefined, command.join(' '))
  for (const command of [
    ['claude', '-p'],
    ['CLAUDE.cmd', '-p'],
    ['claude', '-p', '--', '--strict-mcp-config'],
    ['codex', 'exec', '-'],
    ['codex', ...codex.slice(0, 4), '-'],
    ['env', '-u', 'A', 'claude', '-p'],
    ['env', '-S', 'claude -p'],
    ['timeout', '60', 'claude', '-p'],
    ['nice', '-n', '5', '/usr/bin/codex', 'exec'],
    ['npx', '-y', '@anthropic-ai/claude-code@latest', '-p'],
    ['npx', '-p', '@openai/codex', 'codex', 'exec'],
    ['npx', '-c', 'claude -p'],
    ['pnpm', 'dlx', '@openai/codex', 'exec'],
    ['npm', 'exec', '--', 'claude', '-p'],
    ['sh', '-c', 'cd . && "claude" -p'],
    ['bash', '-o', 'pipefail', '-lc', '(exec claude -p)'],
    ['cmd', '/c', 'claude', '-p'],
    ['sh', '-c', 'nohup timeout 60 codex exec'],
    ['sh', '-c', 'A=1 claude -p'],
  ])
    assert.match(refused(command) ?? 'taken', /executor other .* personal connections/, command.join(' '))
  assert.match(refused(['timeout', 60, 'mine'] as string[])!, /executor other .* a list of texts/)
  // One project that cannot be used stops no other.
  assert.throws(() => settings('product'), /a list of texts/)
  const all = JSON.parse(readFileSync(process.env.BAAG_LINK!, 'utf8'))
  all.projects.push({ ...all.projects[0], name: 'good', executors }, { name: 'empty' })
  writeFileSync(process.env.BAAG_LINK!, JSON.stringify(all))
  assert.equal(settings('good')[0].wrong, undefined)
  assert.deepEqual(
    settings().map((s) => !!s.wrong),
    [true, false, true],
  )
  const { projects } = JSON.parse(readFileSync(join(home, 'link.example.json'), 'utf8'))
  for (const { command } of Object.values<{ command: string[] }>(projects[0].executors))
    assert.equal(refused(command), undefined)

  // Claude Code opens the connections of claude.ai unless its environment says no.
  const told = `writeFileSync('env.txt', String(process.env.ENABLE_CLAUDEAI_MCP_SERVERS))`
  writeFileSync(executors.curious.command[1], `import { writeFileSync } from 'node:fs'\n` + told)
  write()
  await poll()
  await start('1', { executor: 'curious' })
  await until(() => link().run('task-1').state === 'done')
  assert.equal(readFileSync(join(link().run('task-1').folder, 'env.txt'), 'utf8'), 'false')
})

test('a team lead whose turn broke off is woken again', { skip }, async (t) => {
  const { link, sent } = await team(t)
  let turn: Turn = 'fine'
  const poll = async () => {
    await link().poll(
      async (text, id) => {
        sent.push({ id, text })
        return { session: 's' }
      },
      async () => turn,
    )
  }
  const real = Date.now
  let later = 0
  Date.now = () => real() + later * 60000
  t.after(() => void (Date.now = real))
  const woken = () => sent.filter((m) => /Your last turn broke off \(no_model\)/.test(m.text)).length
  await poll()
  assert.equal(sent.length, 1)
  turn = { broke: 'no_model' }
  await assert.rejects(poll(), /stands still since .*no_model.*It has no model/)
  assert.equal(woken(), 0)
  assert.match(await command(['product', 'status']), /^The team lead stands still .*\nNo executor/s)
  // The pauses are 5 minutes and then as long as it stands still already. A turn that is under way says nothing.
  for (const [minutes, times] of [
    [4, 0],
    [6, 1],
    [10, 1],
    [13, 2],
    [21, 2],
    [27, 3],
    [48, 3],
    [55, 4],
  ]) {
    later = minutes
    turn = 'busy'
    await assert.rejects(poll(), /stands still/)
    turn = { broke: 'no_model' }
    await assert.rejects(poll(), /stands still/)
    assert.equal(woken(), times, minutes + ' minutes')
  }
  // The clock is set back by two days. It is no reason to wake it more often.
  later -= 2 * 24 * 60
  await assert.rejects(poll(), /stands still/)
  assert.equal(woken(), 4)
  for (let i = 0; i < 24 * 12; i++) {
    later += 5
    await assert.rejects(poll(), /stands still/)
  }
  assert.ok(woken() <= 4 + 6, String(woken()))
  const before = woken()
  turn = 'fine'
  await poll()
  assert.equal(await command(['product', 'status']), 'No executor was started yet.')
  later += 24 * 60
  await poll()
  assert.equal(woken(), before)
})

test('the team lead hears when everything is confirmed', { skip }, async (t) => {
  const { f, id, git, sent, poll, state, link, write, keys, executors } = await team(t)
  // It finds the same for everything that it is asked about.
  const each = join(link().dir, 'each.mjs')
  mkdirSync(link().dir, { recursive: true })
  writeFileSync(
    each,
    `import { readFileSync } from 'node:fs'
const task = readFileSync(0, 'utf8')
const check = task.match(/is ([0-9a-f]{8}) and ([0-9a-f]{8}) written/).slice(1).join('')
const items = [...task.split('# What was approved')[1].matchAll(/^## (\\S+) /gm)].map((m) => ({ item: m[1], result: 'matches' }))
console.log('\`\`\`json\\n' + JSON.stringify({ check, items }) + '\\n\`\`\`')`,
  )
  write({
    tester: 'each',
    keys,
    executors: { ...executors, each: { command: [process.execPath, each] } },
  })
  const good = () => sent.filter((m) => /Every item of release 1 is confirmed/.test(m.text)).length
  const checked = async (tasks: Record<string, string[]>) => {
    const before = link().runs().length
    const all = Object.entries(tasks).map(([number, items]) => ({ ...ready()[0], number, items }))
    await report(all)
    const ended = () =>
      link()
        .runs()
        .filter((r) => r.state === 'done').length
    for (let i = 0; i < 200 && ended() < before + all.length; i++) {
      // Everything is confirmed before the last check has ended.
      if (ended() < before + all.length - 1) assert.equal(good(), 0)
      await poll()
      await new Promise((r) => setTimeout(r, 100))
    }
    for (let i = 0; i < 3; i++) await poll()
  }
  await poll()
  await checked({ 1: ['refund'] })
  assert.equal(state(), 'confirmed')
  assert.equal(good(), 0)
  await checked({ 2: ['step', 'balance', 'screen'], 3: ['refund'], 4: ['step'] })
  assert.equal(good(), 1)

  // An open question holds it back, and the answer lets it go although its branch is open.
  await link().call('report', {
    intent: uid(),
    report: { op: 'ask', release: 1, item: 'refund', question: 'Which?' },
  })
  await checked({ 5: ['refund'] })
  assert.equal(good(), 1)
  const p = f.store.read(id)
  const asked = p.branches.find((b) => head(b).questions.length)!
  const question = head(asked).questions[0].id
  apply(p, { op: 'answer', branch: ref(asked), question, answer: 'This' }, owner)
  f.store.save(p)
  // Baag is not asked every time.
  await poll()
  assert.equal(good(), 1)
  link().save({ ...link().state(), asked: 1 })
  await poll()
  assert.equal(good(), 2)
  await poll()
  assert.equal(good(), 2)

  // A new text has a task of its own, and the earlier one stays done.
  const q = f.store.read(id)
  apply(q, { op: 'branch', name: 'Text', base: 1 }, owner)
  const text = () => ref(q.branches.at(-1)!)
  const fields = { text: 'Up to 250 is returned at once.' }
  apply(q, { op: 'patch', branch: text(), item: 'refund', fields, note: 'More' }, owner)
  apply(q, { op: 'build', name: 'V', base: 1, branches: [text()] }, owner)
  publish(q, q.candidates.at(-1)!, owner, uid(), Date.now())
  f.store.save(q)
  await poll()
  const task = { ...ready()[0], number: '6', items: ['refund'], version: git('rev-parse', 'main') }
  await link().call('report', { intent: uid(), report: { op: 'tasks', release: 2, tasks: [task] } })
  const all = () => sent.filter((m) => /Every item of release 2 is confirmed/.test(m.text)).length
  for (let i = 0; i < 100 && !all(); i++) {
    await poll()
    await new Promise((r) => setTimeout(r, 100))
  }
  const { attention } = await link().call('backlog', { limit: 1 })
  assert.ok(attention.total)
  assert.equal(all(), 1)
})
