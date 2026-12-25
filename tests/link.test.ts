import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { command, home } from '../integrations/pi-roam/bin.ts'
import { answerOf, Link, runId, settings, statements } from '../integrations/pi-roam/link.ts'
import { uid } from '../src/graph.ts'
import { backlog } from '../src/progress.ts'
import { studio } from '../src/studio.ts'
import { apply, publish, ref, type Agent } from '../src/workflow.ts'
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
  return { git, folder, release, sent, poll, until, link, state, write, keys, executors }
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
    assert.equal(git('show', 'baag/task-12:limit.txt'), '120')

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

    git('merge', '-q', 'baag/task-12')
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
    assert.equal(git('worktree', 'list').split('\n').length, 2)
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
  assert.equal(git('show', 'baag/task-1:half.txt'), 'half')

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
  await assert.rejects(start('3'), /Ask the person/)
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
    ['ignored', (d) => repository(join(d, 'vendor/модуль')), /in no commit: vendor/],
    ['name', (d) => repository(join(d, 'модуль')), /in no commit: модуль/],
    ['worktree', (d) => as(d, 'worktree', 'add', '-q', '--detach', 'helper'), /in no commit: helper/],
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
      /does not compare: limit\.txt/,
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
    settings()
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
  for (let i = 0; i < 100 && !(trouble && sent.length === 2); i++) {
    await poll().catch((e: Error) => (trouble = e.message))
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.match(trouble, /401/)
  assert.match(sent[1].text, /Task 1 .*done/)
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
  assert.equal(git('show', 'baag/task-1:env.txt'), 'none')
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
      broken: run(`rmSync('.git')`),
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
  assert.equal(git('show', 'baag/task-1:work.txt'), 'made')
  assert.equal(git('show', 'baag/task-1:more.txt'), 'more')
  // It shares nothing with the branch, so it gets a name of its own.
  await work('2', 'apart')
  await command(['product', 'clean', '2'])
  assert.equal(git('for-each-ref', '--contains', 'x', 'refs/heads/baag').split('\n').length, 1)

  for (const [number, executor] of [
    ['3', 'inner'],
    ['5', 'nested'],
  ]) {
    const { folder } = await work(number, executor)
    await assert.rejects(command(['product', 'clean', number]), /in no commit: pkg/)
    assert.ok(existsSync(join(folder, 'pkg/work.txt')))
  }

  assert.equal((await work('4', 'broken')).state, 'failed')
  await poll()
  assert.match(sent.at(-1)!.text, /Task 4 .*failed[\s\S]*no checkout any more/)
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
  const real = Link.prototype.git
  Link.prototype.git = function (folder, ...args) {
    const said = real.call(this, folder, ...args)
    if (args[1] === 'add' && args[0] === 'worktree') throw Error('Power cut')
    return said
  }
  try {
    await assert.rejects(poll(), /Power cut/)
  } finally {
    Link.prototype.git = real
  }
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
      settings()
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
  assert.equal(statements(block(other) + block(good), ['a'], 'ab'), undefined)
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
