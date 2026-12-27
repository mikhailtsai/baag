import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync, statSync, existsSync } from 'node:fs'
import { Store, verifyPassword } from '../src/store.ts'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { next, releaseState } from '../src/development.ts'
import { initialize, apply, publish, ref } from '../src/workflow.ts'
import { purge } from '../src/lifecycle.ts'
import { snapshot, recover, resetAccount } from '../src/recovery.ts'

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
  db.run('UPDATE projects SET body=? WHERE id=?', body, project.id)
  assert.deepEqual(await snapshot(file, old), { releases: 2 })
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
  assert.equal(report.releases, 1)
  assert.equal(report.unconfirmed, 1)
  const restored = new Store(output)
  try {
    assert.equal(restored.lifecycle(project.id).state, 'archived')
    assert.equal(restored.read(project.id).models?.limit, 0)
    // Nobody builds it there, although it was in development in the copy.
    const recovered = restored.read(project.id)
    assert.equal(releaseState(recovered, 1), 'idle')
    assert.deepEqual(next(recovered, { state: 'unset', failed: false }).wait, { reason: 'unset' })
    assert.ok(await verifyPassword(password, restored.user(user).password))
    assert.throws(() => restored.read(removed.id))
    assert.throws(() => restored.save(removed))
    for (const table of ['keys', 'challenges', 'runner_keys', 'delivery_runs', 'sessions'])
      assert.ok(!restored.get('SELECT 1 FROM ' + table))
  } finally {
    restored.db.close()
  }
})
