import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdtempSync, renameSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer as createMute, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { type Development, standing } from '../integrations/pi-roam/plugin/baag.ts'
import {
  skip,
  together,
  owner,
  plan,
  builds,
  accepts,
  container,
  all,
  whole,
  resend,
  versionOf,
  older,
  somebody,
  ways,
  looks,
  linesOf,
} from './pi-roam.ts'
import { sendNow as send } from './released.ts'

// Plays the end of a push: the line runs in place of the first one, with the real Git in $git.
const pushes = (c: { home: string }, line: string) => {
  const real = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const file = join(c.home, 'bin/git')
  writeFileSync(
    file,
    `#!/usr/bin/env bash\ngit=${real}\n[ "$1" = push ] || exec $git "$@"\nrm "$0"\n${line}\n`,
  )
  chmodSync(file, 0o755)
}
test('a push whose end nobody knows is decided by the server alone', { skip }, async (t) => {
  const built = async () => {
    const c = await container(t)
    c.settings({ publish: `echo sent >> ${c.home}/sent.txt` })
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
    const away = c.remote + '-away'
    t.after(() => rmSync(away, { recursive: true, force: true }))
    return { c, away, sent: () => linesOf(join(c.home, 'sent.txt')), first: c.git('rev-parse', 'main') }
  }
  // It arrived, and then the server went away. Nothing goes on until it answers.
  // The clone has heard of it only if Git has got the answer.
  for (const heard of [true, false]) {
    const { c, away, sent, first } = await built()
    const forgets = `$git update-ref refs/remotes/origin/main ${first}; exit 1`
    pushes(c, `$git "$@"\nmv ${c.remote} ${away}\n${heard ? 'exit 0' : forgets}`)
    await c.runs(['finish'], [accepts()], /gave no answer/)
    assert.equal(sent(), 0)
    assert.equal(!!c.memory().pushing, !heard)
    await c.runs(['finish'], [], /gave no answer/)
    assert.equal(c.state().state, 'development')
    renameSync(away, c.remote)
    await c.runs(['finish'], [], /^R1 is published/)
    assert.equal(sent(), 1)
    const { pushed, accepted, stood, pushing } = c.memory()
    assert.deepEqual(
      [pushed, accepted, stood, pushing],
      [...Array(3).fill(c.git('rev-parse', 'main')), undefined],
    )
  }
  // The server refuses it and says so.
  {
    const { c, sent, first } = await built()
    pushes(c, 'echo no >&2; exit 1')
    await c.runs(['finish'], [accepts()], /git push to main was refused/)
    assert.equal(c.memory().pushing, undefined)
    assert.equal(c.git('rev-parse', 'main'), first)
    // One that hangs ends too, so that it does not keep a block waiting for ever.
    pushes(c, 'exec sleep 60')
    const publish = `echo sent >> ${c.home}/sent.txt`
    c.settings({ publish, minutes: 0.02 })
    const began = Date.now()
    await c.runs(['finish'], [], /git push to main was refused/)
    assert.ok(Date.now() - began < 40000)
    assert.equal(c.memory().pushing, undefined)
    c.settings({ publish })
    await c.runs(['finish'], [], /^R1 is published/)
    assert.equal(sent(), 1)
  }
  // The command ended, and it did not arrive.
  {
    const { c, sent, first } = await built()
    pushes(c, 'kill -9 $PPID')
    await c.runs(['finish'], [accepts()], /^$/)
    assert.ok(c.memory().pushing)
    await c.runs(['finish'], [], /not where the container left it[^]*R1 is blocked/)
    assert.equal(c.git('rev-parse', 'main'), first)
    assert.equal(sent(), 0)
    resend(c)
    await c.runs(['plan'], [plan(), plan({ number: 2, title: 'Again', items: all })], /Next: baag do 2/)
    assert.equal(c.memory().pushing, undefined)
    await c.runs(['do'], [builds('test ! -e one.txt && echo 1 > one.txt'), accepts()], /baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
  }
})

test('without the server planning goes on, and nothing is merged or published', { skip }, async (t) => {
  const c = await container(t)
  const { run, undo } = somebody(c, c.git('rev-parse', 'main'))
  const away = c.remote + '-away'
  t.after(() => rmSync(away, { recursive: true, force: true }))
  c.settings({ publish: 'false' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  renameSync(c.remote, away)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [], /gave no answer/)
  assert.equal(c.state().state, 'development')
  renameSync(away, c.remote)
  await c.runs(['finish'], [accepts()], /Publishing failed/)
  // What the clone knows already is enough for the block.
  run(undo['put back'])
  execFileSync('git', ['fetch', '--quiet', 'origin'], { cwd: c.folder })
  renameSync(c.remote, away)
  await c.runs(['plan'], [], /not where the container left it[^]*R1 is blocked/)
  // Without the memory a block needs no server either.
  resend(c)
  rmSync(join(c.home, '.baag'), { recursive: true })
  assert.match(await c.baag('block', 'No server'), /R1 is blocked/)
})

test('the first plan and the one after a sending need no server', { skip }, async (t) => {
  // The memory is there, or a new container has only the clone.
  for (const memory of [true, false]) {
    const c = await container(t)
    const first = c.git('rev-parse', 'main')
    const { run, commits, other } = somebody(c, first)
    // By a new commit, also of what was merged.
    const undone = `cd ${other} && git fetch -q origin && git reset -q --hard origin/main && git read-tree -u --reset ${first} && git commit -qm Undone && git push -q origin HEAD:main`
    const away = c.remote + '-away'
    t.after(() => rmSync(away, { recursive: true, force: true }))
    const without = async (work: () => Promise<unknown>) => {
      renameSync(c.remote, away)
      await work()
      renameSync(away, c.remote)
    }
    // Before the very first plan. Ordinary commits that nobody could see then block nothing.
    run(commits)
    await without(async () => {
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
      await c.runs(['finish'], [], /gave no answer/)
    })
    await c.runs(['finish'], [accepts()], /R1 is published/)
    assert.ok(c.git('show', 'main:other.txt'))

    // Sent again after a rollback that only the server knows.
    assert.match(await c.baag('block', 'Again'), /R1 is blocked/)
    run(undone)
    resend(c)
    if (!memory) rmSync(join(c.home, '.baag'), { recursive: true })
    const main = c.git('rev-parse', 'main')
    await without(async () => {
      await c.runs(['plan'], [plan()], /Next: baag finish/)
      await c.runs(['finish'], [], /gave no answer/)
      assert.equal(c.state().state, 'development')
    })
    // Its first answer decides as if it had been there at once. Without the memory nobody can tell
    // the rollback from one that came after the plan, so the owner decides.
    if (memory) await c.runs(['finish'], [], /not planned for this release yet/)
    else {
      await c.runs(['finish'], [], /not where the container left it[^]*R1 is blocked/)
      resend(c)
    }
    assert.equal(c.git('rev-parse', 'main'), main)
    await c.runs(['plan'], [plan(), plan({ number: 2, title: 'Again', items: all })], /Next: baag do 2/)
    await c.runs(['do'], [builds('test ! -e one.txt && echo 1 > one.txt'), accepts()], /baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
    assert.equal(c.memory().look, undefined)
  }
})

test(
  'a deleted branch is an answer of the server and blocks the release',
  { skip: together, concurrency: 5 },
  async (t) => {
    const moments = [
      'while waiting',
      'while waiting, without the memory',
      'before planning',
      'in the check',
    ]
    await Promise.all(
      [...moments, 'before publish'].map((moment) =>
        t.test(moment, async (t) => {
          const c = await container(t)
          const ready = join(c.home, 'ready')
          if (moment === 'before publish') c.settings({ publish: `test -e ${ready}` })
          const drop = `git --git-dir=${c.remote} update-ref refs/heads/kept main && git --git-dir=${c.remote} update-ref -d refs/heads/main`
          const run = () => execFileSync('bash', ['-ec', drop])
          const blocked = /does not exist on the server any more[^]*R1 is blocked/
          await c.runs(['plan'], [whole], /Next: baag do 1/)
          await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
          if (moment === 'before planning') {
            run()
            await c.runs(['plan'], [], blocked)
          } else if (moment === 'in the check')
            await c.runs(['finish'], [accepts({ run: drop })], blocked)
          else {
            const early = moment === 'before publish'
            await c.runs(['finish'], [accepts()], early ? /Publishing failed/ : /R1 is published/)
            run()
            writeFileSync(ready, '')
            if (moment.endsWith('memory')) rmSync(join(c.home, '.baag'), { recursive: true })
            if (early) await c.runs(['finish'], [], blocked)
            else assert.deepEqual(await looks(c), {})
          }
          assert.equal(c.state().state, 'blocked', moment)
          assert.match(c.state().blocked!.reason, /does not exist on the server any more/)
          assert.throws(() => c.git('rev-parse', '--verify', 'refs/heads/main'))
          // Without the branch there is nothing to begin with. When it is there again, it goes on.
          resend(c)
          await c.runs(['plan'], [], blocked)
          resend(c)
          c.git('update-ref', 'refs/heads/main', 'refs/heads/kept')
          await c.runs(['plan'], [plan()], /Next: baag finish/)
          c.settings()
          await c.runs(['finish'], [accepts()], /R1 is published/)
        }),
      ),
    )
  },
)

test('a rollback of a second edition that only the note tells opens every task', { skip }, async (t) => {
  const c = await container(t)
  const { run, undo } = somebody(c, c.git('rev-parse', 'main'))
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  const first = c.git('rev-parse', 'main')
  assert.match(await c.baag('block', 'Other words'), /R1 is blocked/)
  c.approve('Cancel by phone')
  const second = plan({ number: 2, title: 'Words', items: ['step'] })
  await c.runs(['plan'], [second], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1\.2 is published/)
  rmSync(join(c.home, '.baag'), { recursive: true })
  run(undo['undone by a new commit'].replace(/[0-9a-f]{40}(?=\.\.HEAD)/, first))
  assert.equal(JSON.parse(versionOf(c)).edition, undefined)
  assert.deepEqual(await looks(c), {})
  assert.equal(c.state().state, 'blocked')
  resend(c, 2)
  // A plan for the second edition alone is not enough, because the first task is open too.
  const anew = plan({ number: 3, title: 'Words', items: ['step'] })
  const everything = plan({ number: 3, title: 'All', items: all })
  await c.runs(['plan'], [anew, everything], /Next: baag do 3/)
  assert.deepEqual(
    c.state().tasks.map((x) => x.state),
    ['dropped', 'dropped', 'planned'],
  )
})

test(
  'a publication of somebody else after a sending is remembered next to the work',
  { skip },
  async (t) => {
    for (const first of ['the waiting check', 'a command'])
      for (const way of ways) {
        const c = await container(t)
        await c.runs(['plan'], [whole], /Next: baag do 1/)
        await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
        assert.match(await c.baag('block', 'Wait'), /R1 is blocked/)
        const { accepted } = c.memory()
        resend(c)
        const { run, other, undo } = somebody(c, c.git('rev-parse', 'main'))
        run(
          `cd ${other} && mkdir public && echo '{"release":1,"mark":"${c.state().mark}"}' > public/version.json && echo 1 > one.txt && git add -A && git commit -qm R1 && git push -q origin HEAD:main`,
        )
        const version = c.git('rev-parse', 'main')
        c.change((q) => {
          const now = q.development![1]
          now.active = { step: 'waiting', since: 1, time: 1, author: 'Other' }
          for (const task of now.tasks) task.version = version
        })
        assert.deepEqual(await looks(c), {})
        assert.equal(c.memory().accepted, accepted)
        assert.equal(c.state().state, 'development')
        run(undo[way])
        if (first === 'a command')
          await c.runs(['plan'], [], /not where the container left it[^]*is blocked/)
        else assert.deepEqual(await looks(c), {})
        assert.equal(c.state().state, 'blocked', `${first}, ${way}`)
        assert.match(c.state().blocked!.reason, /R1 was published, but the branch main/)
        resend(c)
        await c.runs(
          ['plan'],
          [plan(), plan({ number: 2, title: 'Again', items: all })],
          /Next: baag do 2/,
        )
        assert.equal(c.memory().accepted, c.git('rev-parse', 'main'))
        assert.equal(c.memory().waited, undefined)
      }
  },
)

test('a release can be blocked while the server of the code does not answer', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.match(await c.baag('block', 'First'), /R1 is blocked/)
  c.change((q) => send(q, owner, { release: 1, edition: 1 }))
  const away = c.remote + '-away'
  renameSync(c.remote, away)
  t.after(() => rmSync(away, { recursive: true, force: true }))
  // Planning goes on with what the clone knows.
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  await c.runs(['finish'], [], /gave no answer/)
  assert.match(await c.baag('block', 'No server'), /R1 is blocked/)
  assert.equal(c.state().blocked!.reason, 'No server')
  // What was left out then is done by the next command.
  renameSync(away, c.remote)
  c.change((q) => send(q, owner, { release: 1, edition: 1 }))
  await c.runs(['plan'], [plan()], /Next: baag finish/)
})

test('a tag with the name of the branch hides nothing', { skip: together, concurrency: 4 }, async (t) => {
  await Promise.all(
    [...ways, 'deleted'].flatMap((way) =>
      ['while waiting', 'before publish'].map((moment) =>
        t.test(`${way}, ${moment}`, async (t) => {
          const c = await container(t)
          const { run, undo } = somebody(c, c.git('rev-parse', 'main'))
          const [sent, ready] = [join(c.home, 'sent.txt'), join(c.home, 'ready')]
          c.settings({ publish: `echo sent >> ${sent}; test -e ${ready}` })
          const early = moment === 'before publish'
          if (!early) writeFileSync(ready, '')
          // On the server and in the clone, also with the name that the branch has there.
          const tag = (cwd: string, ...names: string[]) => {
            for (const name of names)
              execFileSync('git', ['tag', '--force', name, 'refs/heads/main'], { cwd, stdio: 'pipe' })
          }
          tag(c.remote, 'main')
          tag(c.folder, 'main', 'origin/main')
          await c.runs(['plan'], [whole], /Next: baag do 1/)
          await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
          await c.runs(['finish'], [accepts()], early ? /Publishing failed/ : /R1 is published/)
          tag(c.remote, 'main')
          execFileSync('git', ['fetch', '--quiet', '--force', '--tags', 'origin'], { cwd: c.folder })
          assert.match(await c.baag('status'), early ? /Next: baag finish/ : /Next: nothing/)
          const drop = `git --git-dir=${c.remote} update-ref -d refs/heads/main`
          const line = way === 'deleted' ? drop : undo[way as (typeof ways)[number]]
          run(
            line
              .replaceAll('origin/main', 'refs/remotes/origin/main')
              .replace('HEAD:main', 'HEAD:refs/heads/main'),
          )
          writeFileSync(ready, '')
          if (early) await c.runs(['finish'], [], /R1 is blocked/)
          else assert.deepEqual(await looks(c), {})
          assert.equal(c.state().state, 'blocked')
          assert.match(
            c.state().blocked!.reason,
            way === 'deleted' ? /does not exist on the server/ : /not where the container left it/,
          )
          assert.equal(linesOf(sent), 1)
        }),
      ),
    ),
  )
})

test('the test asks for the branch and never for a tag', { skip }, async (t) => {
  for (const way of [...ways, 'deleted'] as const) {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'baag-tag-')))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const [remote, folder] = [join(home, 'remote.git'), join(home, 'product')]
    const d = { release: 13, edition: 2, mark: 'b', sent: { time: 2, mark: 'b' } } as Development
    const s = { folder, branch: 'main', manifest: 'version.json' }
    execFileSync('bash', [
      '-ec',
      `git init -q --bare -b main ${remote} && git clone -q ${remote} ${folder} 2>&1 && cd ${folder} && git config user.name Roam && git config user.email roam@example.com && git checkout -q -B main && echo 0 > app.txt && git add -A && git commit -qm First && git push -q origin main`,
    ])
    const at = () => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: folder, encoding: 'utf8' }).trim()
    const first = at()
    const { run } = somebody({ home, remote }, first)
    run(
      `cd ${folder} && echo '{"release":13,"edition":2,"mark":"b"}' > version.json && git add -A && git commit -qm R13.2 && git push -q origin main && git --git-dir=${remote} tag main refs/heads/main`,
    )
    const stood = at()
    assert.equal((await standing(d, s, { stood })).holds, true)
    if (way === 'undone by a new commit')
      run(`cd ${folder} && git revert --no-edit HEAD && git push -q origin HEAD:refs/heads/main`)
    else
      run(
        `git --git-dir=${remote} update-ref ${way === 'deleted' ? '-d refs/heads/main' : `refs/heads/main ${first}`}`,
      )
    const now = await standing(d, s, { stood })
    assert.deepEqual([now.holds, now.missing], [false, way === 'deleted'], way)
  }
})

test('a new clone without the branch can still block the release', { skip }, async (t) => {
  for (const memory of ['none', 'there']) {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
    if (memory === 'none') rmSync(join(c.home, '.baag'), { recursive: true })
    c.git('update-ref', 'refs/heads/other', 'main')
    c.git('update-ref', '-d', 'refs/heads/main')
    const folder = join(c.home, 'again')
    execFileSync('git', ['clone', '--quiet', '-b', 'other', c.remote, folder], { stdio: 'pipe' })
    for (const [name, value] of Object.entries({ name: 'Roam', email: 'roam@example.com' }))
      execFileSync('git', ['config', 'user.' + name, value], { cwd: folder })
    c.settings({ folder })
    // To look costs nothing and decides nothing.
    assert.match(await c.baag('status'), /R1 of Shop/)
    assert.equal(c.state().state, 'development')
    const blocked = /does not exist on the server any more[^]*R1 is blocked/
    await c.runs(['plan'], [], blocked)
    assert.match(c.state().blocked!.reason, /does not exist on the server any more/)
    // It goes on when the branch is there again.
    resend(c)
    await c.runs(['plan'], [], blocked)
    c.git('update-ref', 'refs/heads/main', 'refs/heads/other')
    resend(c)
    const again = plan({ number: 2, title: 'Again', items: all })
    await c.runs(['plan'], [plan(), again], /Next: baag do 2/)
    await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
  }
})

test('the waiting check knows what an earlier container has pushed', { skip }, async (t) => {
  for (const format of ['0.5.0', 'without the mark'])
    for (const way of ways) {
      const c = await container(t)
      const { run, undo } = somebody(c, c.git('rev-parse', 'main'))
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
      await c.runs(['finish'], [accepts()], /R1 is published/)
      if (format === '0.5.0') older(c)
      else {
        const { approval, stood: _, ...rest } = c.memory()
        const { mark: __, ...unmarked } = approval
        writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...rest, approval: unmarked }))
      }
      // Another connection reports the step without the commit.
      c.change((q) => {
        q.development![1].active = { step: 'waiting', since: 1, time: 1, author: 'Other' }
      })
      const { pushed } = c.memory()
      run(undo[way])
      assert.deepEqual(await looks(c), {}, `${format}, ${way}`)
      assert.equal(c.state().state, 'blocked', `${format}, ${way}`)
      assert.match(c.state().blocked!.reason, /R1 was published, but the branch main/)
      assert.equal(c.memory().stood, pushed)
      resend(c)
      await c.runs(['plan'], [plan(), plan({ number: 2, title: 'Again', items: all })], /Next: baag do 2/)
    }
})

// A server that takes the connection and never says a word.
const mute = async (t: TestContext, c: { folder: string }) => {
  const open = new Set<Socket>()
  const server = createMute((socket) => void open.add(socket.on('error', () => {})))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    for (const socket of open) socket.destroy()
    server.close()
  })
  const { port } = server.address() as AddressInfo
  const url = `git://127.0.0.1:${port}/product`
  execFileSync('git', ['remote', 'set-url', 'origin', url], { cwd: c.folder })
  return () => open.size
}
test('a block never asks the server of the code, whatever is known here', { skip }, async (t) => {
  for (const memory of ['there', 'lost', 'lost, and the clone does not know the branch']) {
    const c = await container(t)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
    const main = c.git('rev-parse', 'main')
    if (memory !== 'there') rmSync(join(c.home, '.baag'), { recursive: true })
    if (memory.includes('clone'))
      execFileSync('git', ['update-ref', '-d', 'refs/remotes/origin/main'], { cwd: c.folder })
    const asked = await mute(t, c)
    const said = await Promise.race([
      c.baag('block', 'No server'),
      new Promise<string>((done) => setTimeout(done, 20000, 'It hangs').unref()),
    ])
    assert.match(said, /R1 is blocked/, memory)
    assert.equal(c.state().blocked!.reason, 'No server')
    assert.equal(asked(), 0)
    // The note is gone with the block, so where the branch was is kept here. The work goes on.
    assert.ok(main.startsWith(c.memory().stood))
    assert.equal(c.state().tasks[0].state, 'done')
    execFileSync('git', ['remote', 'set-url', 'origin', c.remote], { cwd: c.folder })
    resend(c)
    await c.runs(['plan'], [plan()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
  }
})
