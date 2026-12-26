import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { mock } from 'node:test'
import { purge } from '../src/lifecycle.ts'
import { refusalsKept, Store } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { initialize } from '../src/workflow.ts'

test('a log that cannot be written changes no answer and holds nobody up', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-refusals-'))
  const file = join(dir, 'baag.sqlite')
  const store = new Store(file)
  const other = new DatabaseSync(file)
  const errors = mock.method(console, 'error', () => {})
  t.after(() => {
    errors.mock.restore()
    other.close()
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  store.run("INSERT INTO users(id,name,password) VALUES('u','U','')")
  const owner = { user: 'u', name: 'U', role: 'owner', channel: 'web' } as const
  const p = initialize('Test', studio(), owner)
  store.save(p)
  const { id } = p
  const reader = { user: 'u', name: 'Reader', role: 'viewer', channel: 'web' } as const
  const refused = () =>
    assert.throws(() => store.act(id, reader, 'one', { op: 'branch', name: 'B', base: 0 }), {
      message: 'Read only',
      status: 403,
    })
  const gone = initialize('Gone', studio(), owner)
  store.save(gone)
  store.run("INSERT INTO lifecycle VALUES(?,'closing',1,1)", gone.id)
  other.exec('BEGIN IMMEDIATE')
  const began = performance.now()
  refused()
  assert.ok(performance.now() - began < 1000)
  assert.equal(errors.mock.callCount(), 1)
  // The hourly tidying up waits for the next hour, with a deleted project too.
  purge(store, Date.now())
  assert.equal(errors.mock.callCount(), 3)
  assert.ok(performance.now() - began < 2000)
  other.exec('ROLLBACK')
  assert.equal(store.get<{ timeout: number }>('PRAGMA busy_timeout')!.timeout, 5000)
  assert.deepEqual(store.refusals(id), [])
  refused()
  const [{ time, subject }] = store.refusals(id)
  assert.equal(subject, 'Read only')
  assert.ok(store.read(gone.id))
  // Other entries stay for the whole life of the project.
  store.run('INSERT INTO delivery_log VALUES(?,?,?,?,?)', id, time, 'U', 'archive', id)
  purge(store, time + refusalsKept - 1)
  assert.equal(store.refusals(id).length, 1)
  assert.throws(() => store.read(gone.id), /not found/)
  purge(store, time + refusalsKept)
  assert.deepEqual(store.refusals(id), [])
  assert.equal(store.all('SELECT * FROM delivery_log').length, 1)
})
