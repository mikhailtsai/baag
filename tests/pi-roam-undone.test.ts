import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, renameSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Baag, type Development, keyOf, standing, stoodOf } from '../integrations/pi-roam/plugin/baag.ts'
import { news } from '../integrations/pi-roam/plugin/news.ts'
import { type Lead } from '../integrations/pi-roam/plugin/lead.ts'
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
  branches,
  inside,
  somebody,
  ways,
  looks,
  linesOf,
} from './pi-roam.ts'
import { sendNow as send } from './released.ts'

test('the lead of an updated container goes on in its session', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  inside(t, c)
  const baag = new Baag(JSON.parse(readFileSync(join(c.home, 'baag.json'), 'utf8')))
  const d = await baag.development()
  assert.deepEqual(await baag.earlier(keyOf(d), d), await baag.approval(d))
  assert.equal(await baag.earlier('1.1.5', d), undefined)
  assert.equal(await baag.earlier(undefined, d), undefined)
})

test('a published release is not built again without the memory of it', { skip }, async (t) => {
  const c = await container(t)
  const file = join(c.home, 'published.txt')
  c.settings({ publish: 'echo once >> ' + file })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  const before = join(c.home, 'before')
  execFileSync('git', ['clone', '--quiet', c.remote, before])
  await c.runs(['finish'], [accepts()], /R1 is published/)
  rmSync(join(c.home, '.baag'), { recursive: true })
  assert.match(await c.baag('status'), /\[done\] [^]*Next: nothing/)
  // Another clone from before the publication asks the server.
  c.settings({ folder: before })
  assert.match(await c.baag('status'), /Next: nothing/)
  assert.equal(readFileSync(file, 'utf8'), 'once\n')
  // Another edition is not what the product names.
  c.change((q) => (q.development![1].active = undefined))
  assert.match(await c.baag('status'), /Next: baag plan/)
})

test('a task that is done stays done, whatever identifiers Git has', { skip }, async (t) => {
  const c = await container(t, { format: 'sha256' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  assert.match(c.state().tasks[0].version!, /^[0-9a-f]{64}$/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(JSON.parse(c.git('show', 'main:public/version.json')).release, 1)
})

test('the owner decides if somebody undoes a published release', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  inside(t, c)
  const s = { folder: c.folder, branch: 'main', manifest: 'public/version.json' }
  const lead: Lead = { sessions: {}, count: 0, at: 0, tries: 0 }
  const d = () => new Baag(JSON.parse(readFileSync(join(c.home, 'baag.json'), 'utf8'))).development()
  // Other commits, and a server that gives no answer, say nothing about the release.
  const other = join(c.home, 'other')
  execFileSync('git', ['clone', '--quiet', c.remote, other])
  for (const [name, value] of Object.entries({ name: 'Other', email: 'other@example.com' }))
    execFileSync('git', ['config', 'user.' + name, value], { cwd: other })
  c.commit(other, 'more.txt', 'more')
  const holds = async () => (await standing(await d(), s, c.memory())).holds
  assert.equal(await holds(), true)
  renameSync(c.remote, c.remote + '-away')
  const silent = await standing(await d(), s, c.memory())
  assert.ok(silent.holds && silent.unanswered)
  renameSync(c.remote + '-away', c.remote)
  // A branch that the server does not have is an answer, also if the clone does not know it.
  const gone = await standing(await d(), { ...s, branch: 'gone' }, c.memory())
  assert.ok(gone.missing && !gone.holds && !gone.unanswered)

  const published = execFileSync('git', ['rev-parse', 'HEAD~1'], { cwd: other, encoding: 'utf8' })
  c.commit(other, 'public/version.json', '{"version":"0.9"}')
  assert.equal(await holds(), false)
  // The branch was fetched already, and still its history tells it, whatever clock the
  // latest commit was written by.
  writeFileSync(join(other, 'late.txt'), 'late')
  execFileSync('git', ['add', '.'], { cwd: other })
  const past = '2001-01-01T00:00:00Z'
  execFileSync('git', ['commit', '--quiet', '-m', 'Late'], {
    cwd: other,
    env: { ...process.env, GIT_COMMITTER_DATE: past, GIT_AUTHOR_DATE: past },
  })
  execFileSync('git', ['push', '--quiet', 'origin', 'HEAD:main'], { cwd: other })
  assert.equal(await holds(), false)
  assert.equal(await news(lead), undefined)
  assert.equal(c.state().state, 'blocked')
  assert.match(c.state().blocks.at(-1)!.reason, /R1 was published, but the branch main/)

  // The owner sends it again, and what happened before does not count any more.
  c.change((q) => send(q, owner, { release: 1, edition: 1 }))
  await c.runs(['plan'], [plan({ number: 2, title: 'Again', items: all })], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo three > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(await holds(), true)
  // Somebody can also put the branch back as if nothing had been published.
  c.git('update-ref', 'refs/heads/main', published.trim() + '~1')
  assert.equal(await holds(), false)
})

test('code that somebody undid is built again and not only named', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt; echo yes > refund.txt'), accepts()], /baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  const other = join(c.home, 'other')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: other, stdio: 'pipe' })
  execFileSync('git', ['clone', '--quiet', c.remote, other])
  for (const [name, value] of Object.entries({ name: 'Other', email: 'other@example.com' }))
    git('config', 'user.' + name, value)
  const first = String(git('rev-list', '--max-parents=0', 'HEAD')).trim()
  git('revert', '--no-edit', first + '..HEAD')
  git('push', '--quiet', 'origin', 'HEAD:main')
  assert.throws(() => c.git('show', 'main:refund.txt'))

  assert.match(await c.baag('block', 'Undone'), /R1 is blocked/)
  const sendAgain = () => c.change((q) => send(q, owner, { release: 1, edition: 1 }))
  sendAgain()
  // The tech lead sees the product without the work, and has to plan it anew.
  const again = plan({ number: 2, title: 'Again', items: all })
  await c.runs(['plan'], [plan(), again], /Next: baag do 2/)
  assert.match(c.asked().at(-1)!.prompt, /has undone the published release/)
  await c.runs(
    ['do'],
    [builds('test ! -e refund.txt && echo yes > refund.txt'), accepts()],
    /baag finish/,
  )
  // What was built since is not undone, so it stays if the owner sends the release once more.
  assert.match(await c.baag('block', 'Wait'), /R1 is blocked/)
  sendAgain()
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:refund.txt'), 'yes')
  assert.equal(JSON.parse(c.git('show', 'main:public/version.json')).release, 1)

  // A new volume knows nothing of it and finds the same in the branch.
  git('pull', '--quiet', 'origin', 'main')
  git('revert', '--no-edit', first + '..HEAD')
  git('push', '--quiet', 'origin', 'HEAD:main')
  assert.match(await c.baag('block', 'Undone'), /R1 is blocked/)
  sendAgain()
  rmSync(join(c.home, '.baag'), { recursive: true })
  // The commits of the tasks are still in its history, but the version file does not name them.
  // Nobody knows of the rollback any more, so nothing is blocked.
  await c.runs(['plan'], [plan(), plan({ number: 3, title: 'Third', items: all })], /Next: baag do 3/)
  assert.deepEqual(
    c.state().tasks.map((x) => x.state),
    ['dropped', 'dropped', 'planned'],
  )
  assert.equal(c.state().state, 'development')
})
test('the branch is where the container left it, or the release is blocked', { skip }, async (t) => {
  const d = {
    release: 1,
    edition: 1,
    mark: 'b',
    sent: { time: 2, mark: 'b' },
    earlier: [{ edition: 1, time: 1, mark: 'a' }],
    active: { step: 'waiting' },
  } as Development
  const name = (mark: string) =>
    `mkdir -p public && echo '{"release":1,"mark":"${mark}"}' > public/version.json && git add -A`
  const publishes = {
    'the container': `git checkout -q -b work && echo 1 > one.txt && git add -A && git commit -qm One && ${name('b')} && git commit -qm Name && git push -q origin HEAD:main`,
    'somebody else': `echo 1 > one.txt && ${name('a')} && git commit -qm Release && git push -q origin HEAD:main`,
    'one squashed commit': `git checkout -q -b work && echo 1 > one.txt && git add -A && git commit -qm One && ${name('b')} && git commit -qm Name && git checkout -q main && git merge -q --squash work && git commit -qm Squashed && git push -q origin HEAD:main`,
  }
  const place = () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'baag-branch-')))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const [remote, folder] = [join(home, 'remote.git'), join(home, 'product')]
    execFileSync('bash', [
      '-ec',
      `git init -q --bare -b main ${remote} && git clone -q ${remote} ${folder} 2>&1 && cd ${folder} && git config user.name Roam && git config user.email roam@example.com && git checkout -q -B main && echo one > app.txt && git add -A && git commit -qm First && git push -q origin HEAD:main`,
    ])
    const at = (rev: string) =>
      execFileSync('git', ['rev-parse', rev], { cwd: folder, encoding: 'utf8' }).trim()
    const first = at('HEAD')
    const s = { folder, branch: 'main', manifest: 'public/version.json' }
    return { s, first, at, remote, ...somebody({ home, remote }, first) }
  }
  for (const [by, line] of Object.entries(publishes))
    for (const way of ways)
      for (const memory of ['the memory', 'only the note']) {
        const what = `${by}, ${way}, ${memory}`
        const { s, run, at, commits, undo } = place()
        run(`cd ${s.folder} && ${line}`)
        const commit = at('HEAD')
        const note = 'Published as ' + commit.slice(0, 12)
        const stood =
          memory === 'the memory'
            ? stoodOf({ key: '', stood: commit }, d)
            : stoodOf(undefined, { ...d, active: { step: 'waiting', note } })
        assert.equal(stood, memory === 'the memory' ? commit : commit.slice(0, 12))
        assert.equal((await standing(d, s, { stood })).holds, true, what)
        run(commits)
        const more = await standing(d, s, { stood })
        assert.ok(more.holds && more.released && more.now !== commit, what)
        run(undo[way])
        const now = await standing(d, s, { stood })
        assert.ok(!now.holds && now.released && !now.unanswered, what)
        // It is asked again and again, and also without the server.
        renameSync(s.folder + '/../remote.git', s.folder + '/../away.git')
        const silent = await standing(d, s, { stood })
        assert.ok(!silent.holds && silent.unanswered, what)
      }

  const { s, run, at, first, remote } = place()
  run(`cd ${s.folder} && ${publishes['somebody else']}`)
  const commit = at('HEAD')
  // Another mark of the same edition is another publication.
  run(`cd ${s.folder} && ${name('b')} && git commit -qm Mark && git push -q origin HEAD:main`)
  assert.equal((await standing(d, s, { stood: commit })).holds, false)
  assert.equal((await standing(d, s, { stood: at('HEAD') })).holds, true)
  // The same content with another history is not the same branch either.
  const marked = at('HEAD')
  run(`cd ${s.folder} && git commit -q --amend -m Rewritten && git push -q --force origin HEAD:main`)
  assert.equal((await standing(d, s, { stood: marked })).holds, false)
  // A note can name a commit that the server does not have, and without anything it is the branch.
  assert.equal((await standing(d, s, { stood: 'abcdef123456' })).holds, false)
  assert.equal((await standing(d, s, {})).holds, true)
  const says = (step: string, note: string) => stoodOf(undefined, { ...d, active: { step, note } })
  assert.equal(says('waiting', 'Опубликован как abcdef123456'), 'abcdef123456')
  assert.equal(says('waiting', 'Published'), undefined)
  assert.equal(says('check', 'Published as abcdef123456'), undefined)
  // A push that nobody has heard of any more: only the server can say that it did not arrive.
  const kept = { stood: at('HEAD'), pushing: marked }
  assert.equal((await standing(d, s, kept)).holds, false)
  const arrived = await standing(d, s, { stood: first, pushing: at('HEAD') })
  assert.ok(arrived.arrived && arrived.holds)
  renameSync(remote, remote + '-away')
  const silent = await standing(d, s, kept)
  assert.ok(silent.holds && !silent.arrived && silent.unanswered)
})
const moments = ['while waiting', 'before planning', 'after planning', 'in the last check', 'in publish']
test(
  'nothing goes out after somebody has undone the release, and then all is built anew',
  { skip: together, concurrency: 5 },
  async (t) => {
    const each = ways.flatMap((way) => moments.map((moment) => ({ way, moment })))
    await Promise.all(
      each.map(({ way, moment }) =>
        t.test(`${way}, ${moment}`, async (t) => {
          const c = await container(t)
          const { run, undo } = somebody(c, c.git('rev-parse', 'main'))
          const [sent, ready] = [join(c.home, 'sent.txt'), join(c.home, 'ready')]
          const fails = moment !== 'while waiting' && moment !== 'in publish'
          c.settings({
            publish: `echo sent >> ${sent}; ${moment === 'in publish' ? undo[way] : `test -e ${ready}`}`,
          })
          if (!fails) writeFileSync(ready, '')
          await c.runs(['plan'], [whole], /Next: baag do 1/)
          await c.runs(['do'], [builds('echo yes > refund.txt'), accepts()], /baag finish/)
          await c.runs(['finish'], [accepts()], fails ? /Publishing failed/ : /R1 is published/)
          if (moment === 'after planning' || moment === 'in the last check') {
            await c.runs(['plan'], [plan({ number: 2, title: 'More', items: ['step'] })], /do 2/)
            await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /baag finish/)
          }
          writeFileSync(ready, '')
          if (fails && moment !== 'in the last check') run(undo[way])
          if (moment === 'while waiting') run(undo[way])
          let undone = c.git('rev-parse', 'main')
          const blocked = /not where the container left it[^]*R1 is blocked/
          if (!fails) assert.deepEqual(await looks(c), {})
          else if (moment === 'before planning') await c.runs(['plan'], [], blocked)
          else if (moment === 'after planning') await c.runs(['finish'], [], blocked)
          else {
            const lines = undo[way] + `; git --git-dir=${c.remote} rev-parse main > ${c.home}/undone`
            await c.runs(['finish'], [accepts({ run: lines })], blocked)
            undone = readFileSync(join(c.home, 'undone'), 'utf8').trim()
          }
          assert.equal(c.state().state, 'blocked')
          assert.match(c.state().blocked!.reason, /R1 was published, but the branch main/)
          assert.equal(c.git('rev-parse', 'main'), undone)
          assert.throws(() => c.git('show', 'main:refund.txt'))
          assert.equal(linesOf(sent), 1)

          // The owner sends it again. An interruption before the end of the first look repeats it.
          c.settings({ publish: 'echo sent >> ' + sent })
          resend(c)
          await c.baag('status')
          const before = c.memory()
          const signedOut = ['claude', 'codex'].map((by) => ({ role: 'techlead', by, fails: 'Sign in' }))
          await c.runs(['plan'], signedOut, /Sign in/)
          assert.ok(c.state().tasks.every((x) => x.state === 'planned'))
          assert.match(c.state().tasks[0].note!, /has undone the published release/)
          writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify(before))
          const again = { number: 3, title: 'Again', items: all }
          await c.runs(['plan'], [plan(), plan(again)], /Next: baag do 3/)
          assert.ok(c.memory().accepted === undone && c.memory().stood === undone)
          assert.notEqual(branches(c), '')
          const anew = builds('test ! -e refund.txt && test ! -e two.txt && echo yes > refund.txt')
          await c.runs(['do'], [anew, accepts()], /Next: baag finish/)
          await c.runs(['finish'], [accepts()], /R1 is published/)
          assert.equal(c.git('show', 'main:refund.txt'), 'yes')
          assert.equal(linesOf(sent), 2)
          assert.deepEqual(await looks(c), {})
          assert.equal(c.state().state, 'development')
        }),
      ),
    )
  },
)

test('ordinary commits of somebody else block nothing', { skip: together }, async (t) => {
  const c = await container(t)
  const { run, commits } = somebody(c, c.git('rev-parse', 'main'))
  c.settings({ publish: `test -e ${c.home}/ready` })
  const main = () => c.git('rev-parse', 'main')
  run(commits)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.equal(c.memory().stood, main())
  run(commits)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  // One before the merge, and one in the middle of the check, which is then made once more.
  run(commits)
  await c.runs(['finish'], [accepts({ run: commits }), accepts()], /Publishing failed/)
  assert.equal(c.memory().stood, main())
  run(commits)
  await c.runs(['plan'], [plan({ number: 2, title: 'More', items: ['step'] })], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  writeFileSync(join(c.home, 'ready'), '')
  await c.runs(['finish'], [accepts()], /R1 is published/)
  run(commits)
  assert.deepEqual(await looks(c), {})
  assert.equal(c.state().state, 'development')
  // What the container has seen while it waits counts from then on.
  assert.equal(c.memory().stood, main())
  run(`git --git-dir=${c.remote} update-ref refs/heads/main main~1`)
  await looks(c)
  assert.equal(c.state().state, 'blocked')
})

test('without the memory the note of the publication tells a rollback', { skip }, async (t) => {
  for (const memory of ['lost', 'of an earlier container', 'lost, and a command comes first'])
    for (const way of ways) {
      const c = await container(t)
      const { run, undo } = somebody(c, c.git('rev-parse', 'main'))
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
      await c.runs(['finish'], [accepts()], /R1 is published/)
      if (memory === 'of an earlier container') {
        const { stood: _, ...before } = c.memory()
        writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify(before))
      } else rmSync(join(c.home, '.baag'), { recursive: true })
      run(undo[way])
      if (memory.endsWith('first')) await c.runs(['plan'], [], /R1 is blocked/)
      else assert.deepEqual(await looks(c), {})
      assert.equal(c.state().state, 'blocked', `${memory}, ${way}`)
      assert.match(c.state().blocked!.reason, /R1 was published, but the branch main/)
      resend(c)
      await c.runs(['plan'], [plan(), plan({ number: 2, title: 'Again', items: all })], /Next: baag do 2/)
      assert.deepEqual(
        c.state().tasks.map((x) => x.state),
        ['dropped', 'planned'],
      )
    }

  // The step alone ends no work, but if the branch names the release, a rollback is seen too.
  const c = await container(t)
  const { run, other, undo } = somebody(c, c.git('rev-parse', 'main'))
  const reports = (note?: string) =>
    c.change((q) => {
      q.development![1].active = {
        step: 'waiting',
        since: 1,
        time: 1,
        author: 'Other',
        ...(note && { note }),
      }
    })
  reports()
  assert.ok((await looks(c)).news)
  const { mark } = c.state()
  run(
    `cd ${other} && mkdir public && echo '{"release":1,"mark":"${mark}"}' > public/version.json && git add -A && git commit -qm R1 && git push -q origin HEAD:main`,
  )
  rmSync(join(c.home, '.baag'), { recursive: true })
  assert.deepEqual(await looks(c), {})
  assert.equal(c.memory().stood, c.git('rev-parse', 'main'))
  assert.match(await c.baag('status'), /Next: nothing/)
  run(undo['undone by a new commit'])
  assert.deepEqual(await looks(c), {})
  assert.equal(c.state().state, 'blocked')
})
