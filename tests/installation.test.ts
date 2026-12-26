import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import {
  existsSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  copyFileSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claimServer } from '../src/process-lock.ts'
import { checkInstallation, restoreEmpty } from '../src/installation.ts'
import { schemaVersion, Store } from '../src/store.ts'
import { provision, snapshot } from '../src/recovery.ts'
import { updatePlatform } from '../src/providers.ts'
import { uid } from '../src/graph.ts'
import { fixture } from './fixture.ts'
import manifest from '../package.json' with { type: 'json' }

test('the documents install the version of this code', () => {
  const read = (file: string) => readFileSync(join(import.meta.dirname, '..', file), 'utf8')
  const { version } = manifest
  assert.ok(read('README.md').includes(`\n  version=${version}\n`))
  assert.ok(read('docs/install.md').includes(`baag-${version}.tar.gz`))
  assert.ok(read('CHANGELOG.md').includes(`\n## [${version}](`))
  for (const file of ['README.md', 'docs/install.md'])
    for (const [, named] of read(file).matchAll(/baag-(\d+\.\d+\.\d+)/g)) assert.equal(named, version)
})
test('one server owns a volume while online snapshots stay available', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-lock-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'studio.sqlite')
  const release = claimServer(file)
  const db = new Store(file)
  try {
    assert.throws(() => claimServer(file), /Another BAAG process/)
    await snapshot(file, join(dir, 'copy.sqlite'))
    assert.equal(checkInstallation(file).ownerConfigured, false)
  } finally {
    db.db.close()
    release()
  }
  claimServer(file)()
})
test('a studio refuses foreign storage, future formats and redirected database paths', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-file-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const other = join(dir, 'other.sqlite')
  const db = new DatabaseSync(other)
  db.exec('CREATE TABLE visitors(id TEXT)')
  db.close()
  const bytes = readFileSync(other)
  assert.throws(() => new Store(other), /Not a BAAG studio/)
  assert.deepEqual(readFileSync(other), bytes)
  const alias = join(dir, 'alias')
  symlinkSync(other, alias)
  assert.throws(() => new Store(alias), /database path/)
  const future = join(dir, 'future.sqlite')
  const store = new Store(future)
  store.db.exec('PRAGMA user_version=1000')
  store.db.close()
  assert.throws(() => new Store(future), /Unsupported studio schema/)
})
test('a studio of schema 4 moves on without ending anything, and its version refuses it then', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-four-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'studio.sqlite')
  const four = new Store(file)
  four.db.exec("PRAGMA user_version=4; INSERT INTO users VALUES('u','owner','',NULL)")
  four.db.exec("INSERT INTO platform(singleton,owner) VALUES(1,'u')")
  // Something that the move from an earlier schema would delete.
  four.db.exec("INSERT INTO challenges VALUES('c','s','{}',9999999999999)")
  four.db.close()
  assert.deepEqual([checkInstallation(file).schema, checkInstallation(file).stops], [4, undefined])
  const five = new Store(file)
  assert.equal(five.all('SELECT * FROM challenges').length, 1)
  assert.equal(five.all('SELECT * FROM delivery_log').length, 0)
  five.db.close()
  // Every version before this one opens 1 to 4 and nothing else.
  assert.ok(checkInstallation(file).schema > 4)
})
test('recovery checks sealed provider keys offline and only accepts an empty unclaimed target', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-restore-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'db'),
    original = new Store(file)
  await provision(original, 'owner', uid())
  const agent = {
    role: 'owner',
    channel: 'web',
    name: 'owner',
    user: original.get<{ owner: string }>('SELECT owner FROM platform')!.owner,
  } as const
  updatePlatform(original, agent, {
    op: 'connect',
    provider: 'jev',
    secret: 'synthetic-secret',
    revision: 0,
  })
  const copy = join(dir, 'copy')
  try {
    await snapshot(file, copy)
  } finally {
    original.db.close()
  }
  const target = join(dir, 'new')
  assert.throws(() => restoreEmpty(copy, target))
  writeFileSync(copy + '.model-key', Buffer.alloc(32))
  assert.throws(() => restoreEmpty(copy, target))
  assert.equal(existsSync(target), false)
  copyFileSync(file + '.model-key', copy + '.model-key')
  const summary = checkInstallation(copy)
  assert.equal(summary.modelKeys, 1)
  assert.ok(!JSON.stringify(summary).includes('synthetic'))
  const unlock = claimServer(target)
  try {
    assert.throws(() => restoreEmpty(copy, target), /Another BAAG process/)
  } finally {
    unlock()
  }
  assert.deepEqual(restoreEmpty(copy, target), summary)
  assert.deepEqual(checkInstallation(target), summary)
  assert.throws(() => restoreEmpty(copy, target), /empty volume/)
  assert.deepEqual(checkInstallation(target), summary)
})
test('health reports the installed version and checks the database without disclosing project data', async (t) => {
  const f = await fixture()
  t.after(() => f.close())
  const health = await fetch(f.origin + '/api/health')
  assert.deepEqual(await health.json(), { ok: true, version: manifest.version })
  f.store.db.exec('ALTER TABLE projects RENAME TO unavailable')
  assert.equal((await fetch(f.origin + '/api/health')).status, 503)
})

test('read-only checks and restore accept a v1 backup, first startup upgrades it exactly once', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-upgrade-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'legacy.db'),
    target = join(dir, 'new.db')
  const old = new Store(file)
  await provision(old, 'operator', uid())
  old.db.exec('PRAGMA user_version=1')
  old.db.close()
  assert.equal(checkInstallation(file).schema, 1)
  restoreEmpty(file, target)
  for (let i = 0; i < 2; i++) {
    const next = new Store(target)
    next.db.close()
    assert.equal(checkInstallation(target).schema, schemaVersion)
    assert.ok(checkInstallation(target).ownerConfigured)
  }
  assert.equal(checkInstallation(file).schema, 1)
})
