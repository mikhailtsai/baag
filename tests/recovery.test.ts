import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync, statSync, existsSync } from 'node:fs'
import { Store, verifyPassword } from '../src/store.ts'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { accept, implement, marksOf, next, releaseState, report as reported } from '../src/development.ts'
import { initialize, apply, publish, ref } from '../src/workflow.ts'
import { checkInstallation } from '../src/installation.ts'
import { purge } from '../src/lifecycle.ts'
import { snapshot, recover, resetAccount } from '../src/recovery.ts'
import { sendNow as send } from './released.ts'

test('cold recovery consults current owners and deletions, drops grants and quarantines work', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'baag-recovery-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'current.sqlite')
  const db = new Store(file)
  const name = 'steward',
    user = uid()
  db.run('INSERT INTO users VALUES(?,?,?,NULL)', user, name, 'old')
  db.run('INSERT INTO platform(singleton,owner) VALUES(1,?)', user)
  const a = { user, name, role: 'owner', channel: 'web' } as const
  function add() {
    const p = initialize('School', studio(), a)
    apply(p, { op: 'build', base: 0, name: 'First', branches: [ref(p.branches[0])] }, a)
    publish(p, p.candidates[0], a, uid(), Date.now())
    db.save(p)
    db.run("INSERT INTO members VALUES(?,?,'owner')", p.id, user)
    return p
  }
  const project = add(),
    removed = add()
  // The first edition is sent twice, and the second one is in development.
  const block = () =>
    accept(
      project,
      { ...a, channel: 'mcp', works: true },
      reported.parse({
        op: 'block',
        release: 1,
        edition: 1,
        reason: 'Unclear',
        mark: project.development![1].sent!.mark,
      }),
    )
  block()
  send(project, a, { release: 1, edition: 1, note: 'Once more' })
  block()
  apply(project, { op: 'branch', name: 'Next', base: 1 }, a)
  const fields = { text: 'Another text' }
  const edited = ref(project.branches.at(-1)!)
  apply(project, { op: 'patch', branch: edited, item: 'refund', fields, note: 'Edit' }, a)
  const branches = [ref(project.branches.at(-1)!)]
  apply(project, { op: 'build', base: 1, name: 'Second', branches }, a)
  publish(project, project.candidates.at(-1)!, a, uid(), Date.now())
  db.save(project)
  const marks = [marksOf(project, 1), marksOf(project, 2)]
  assert.deepEqual([marks[0].length, marks[1].length, new Set(marks.flat()).size], [2, 1, 3])
  const sid = db.createSession(user)
  db.challenge(db.session(sid)!.sid, { pid: project.id })
  db.run(
    "INSERT INTO keys(token,project,user,scope,expires) VALUES(?,?,?,'write',?)",
    uid(),
    project.id,
    user,
    Date.now() + 10000,
  )
  db.run(
    'INSERT INTO delivery_runs VALUES(?,?,?,?)',
    uid(),
    project.id,
    1,
    JSON.stringify({ state: 'running' }),
  )
  const old = join(root, 'old.sqlite')
  // A copy that nobody could open is no copy.
  const row = "SELECT role FROM members WHERE project='" + project.id + "'"
  db.run('DELETE FROM members WHERE project=?', project.id)
  assert.equal(db.get(row), undefined)
  await assert.rejects(snapshot(file, old), /no owner/)
  db.run("INSERT INTO members VALUES(?,?,'owner')", project.id, user)
  // Also if the owner is nobody who could sign in.
  db.db.exec('PRAGMA foreign_keys=OFF')
  db.run('UPDATE members SET user=NULL WHERE project=?', project.id)
  await assert.rejects(snapshot(file, old), /no owner/)
  db.run('UPDATE members SET user=? WHERE project=?', user, project.id)
  db.db.exec('PRAGMA foreign_keys=ON')
  const { body } = db.get<{ body: string }>('SELECT body FROM projects WHERE id=?', project.id)!
  const lost = JSON.parse(body)
  lost.branches[0].versions[0].base = 99
  db.run('UPDATE projects SET body=? WHERE id=?', JSON.stringify(lost), project.id)
  await assert.rejects(snapshot(file, old), /base that is not there/)
  // The same for the work on a release, which the page and the executor read.
  const damaged: [string, (d: Record<string, unknown>) => void][] = [
    ['no tasks', (d) => delete d.tasks],
    ['no blocks', (d) => delete d.blocks],
    ['tasks that are no list', (d) => (d.tasks = {})],
    ['a task that is nothing', (d) => (d.tasks = [null])],
    ['a task without its items', (d) => (d.tasks = [{ number: 1, state: 'planned' }])],
    ['findings that are no list', (d) => (d.findings = {})],
    ['sendings that are no list', (d) => (d.earlier = {})],
  ]
  for (const [what, damage] of damaged) {
    const broken = JSON.parse(body)
    damage(broken.development[1])
    db.run('UPDATE projects SET body=? WHERE id=?', JSON.stringify(broken), project.id)
    await assert.rejects(snapshot(file, old), /work on R1 of a project cannot be read/, what)
  }
  // One from before the lists for findings and earlier sendings is whole, and so is none at all.
  for (const names of [['findings', 'earlier', 'older'], ['development']]) {
    const early = JSON.parse(body)
    for (const name of names) delete (name in early ? early : early.development[1])[name]
    db.run('UPDATE projects SET body=? WHERE id=?', JSON.stringify(early), project.id)
    assert.deepEqual(checkInstallation(file).releases, 3)
  }
  db.run('UPDATE projects SET body=? WHERE id=?', body, project.id)
  assert.deepEqual(await snapshot(file, old), { releases: 3 })
  await assert.rejects(snapshot(file, old))
  assert.equal(statSync(old).mode & 0o077, 0)
  db.run("INSERT INTO lifecycle VALUES(?,'closing',2,1)", removed.id)
  purge(db, Date.now())
  const password = uid()
  await resetAccount(db, name, password)
  assert.ok(!db.session(sid))
  for (const table of ['keys', 'challenges']) assert.ok(!db.get('SELECT 1 FROM ' + table))
  db.db.close()
  const output = join(root, 'recovered.sqlite')
  await assert.rejects(recover(old, old, output))
  assert.equal(existsSync(output), false)
  const report = (await recover(old, file, output)) as Record<string, number>
  assert.equal(report.restored, 1)
  assert.equal(report.skipped, 1)
  assert.equal(report.releases, 2)
  assert.equal(report.unconfirmed, 1)
  const restored = new Store(output)
  try {
    assert.equal(restored.lifecycle(project.id).state, 'archived')
    assert.equal(restored.read(project.id).models?.limit, 0)
    // Nobody builds it there, although it was in development in the copy.
    const recovered = restored.read(project.id)
    assert.equal(releaseState(recovered, 1), 'idle')
    // Its marks are still there, each with its edition.
    assert.deepEqual([marksOf(recovered, 1), marksOf(recovered, 2)], marks)
    assert.deepEqual(
      recovered.development![1].earlier!.map((s) => [s.edition, s.mark]),
      [...marks[0].map((m) => [1, m]), [2, marks[1][0]]],
    )
    assert.deepEqual(next(recovered, { state: 'unset', failed: false }).wait, { reason: 'unset' })
    // So the product that was built before makes it implemented, and nothing without its mark does.
    const named = { release: 1, edition: 2 }
    for (const mark of [undefined, uid(), marks[0][0]])
      assert.equal(implement(recovered, { ...named, mark }, Date.now()), false)
    assert.equal(implement(recovered, { ...named, mark: marks[1][0] }, Date.now()), true)
    assert.equal(releaseState(recovered, 1), 'implemented')
    assert.ok(await verifyPassword(password, restored.user(user).password))
    assert.throws(() => restored.read(removed.id))
    assert.throws(() => restored.save(removed))
    for (const table of ['keys', 'challenges', 'runner_keys', 'delivery_runs', 'sessions'])
      assert.ok(!restored.get('SELECT 1 FROM ' + table))
  } finally {
    restored.db.close()
  }
})
