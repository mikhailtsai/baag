import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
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
import { mayApprove } from '../src/development.ts'
import { hash, schemaVersion, Store } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { readVersions, runningVersion, setVersionSource } from '../src/version.ts'
import { withMark } from './released.ts'
import { apply, initialize, publish, ref } from '../src/workflow.ts'
import { provision, snapshot } from '../src/recovery.ts'
import { updatePlatform } from '../src/providers.ts'
import { uid } from '../src/graph.ts'
import { fixture } from './fixture.ts'
import manifest from '../package.json' with { type: 'json' }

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
  // Nothing changes before the operator has agreed to it.
  const same = readFileSync(file)
  assert.throws(() => new Store(file, false), /from schema 4 to 5[^]*Nothing was changed/)
  assert.deepEqual(readFileSync(file), same)
  const five = new Store(file, true)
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
  const { closed, ...restored } = restoreEmpty(copy, target)
  assert.deepEqual(restored, summary)
  assert.deepEqual(closed, { connections: 0, sessions: 0, invitations: 0 })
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
  // So the earlier version can still run on it, with every access closed.
  assert.equal(checkInstallation(target).schema, 1)
  for (let i = 0; i < 2; i++) {
    const next = new Store(target, true)
    next.db.close()
    assert.equal(checkInstallation(target).schema, schemaVersion)
    assert.ok(checkInstallation(target).ownerConfigured)
  }
  assert.equal(checkInstallation(file).schema, 1)
})

test('files from before databases had a number are restored closed and can still be upgraded', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-unnamed-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'baag.sqlite')
  const owner = { user: 'u', name: 'owner', role: 'owner', channel: 'web' } as const
  const p = initialize('Shop', studio(), owner, 'en')
  // The tables of the first build. It named neither itself nor an owner of the installation.
  const db = new DatabaseSync(file)
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE COLLATE NOCASE,password TEXT NOT NULL,credential TEXT);
 CREATE TABLE sessions(sid TEXT PRIMARY KEY,user TEXT REFERENCES users,expires INT);
 CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT,body TEXT);
 CREATE TABLE members(project TEXT REFERENCES projects,user TEXT REFERENCES users,role TEXT,PRIMARY KEY(project,user));
 CREATE TABLE invites(token TEXT PRIMARY KEY,project TEXT REFERENCES projects,name TEXT,role TEXT,expires INTEGER);
 CREATE TABLE keys(token TEXT PRIMARY KEY,project TEXT REFERENCES projects,user TEXT REFERENCES users,scope TEXT,expires INTEGER);
 CREATE TABLE receipts(project TEXT,user TEXT,intent TEXT,request TEXT,result TEXT,PRIMARY KEY(project,user,intent));
 CREATE TABLE challenges(id TEXT PRIMARY KEY,sid TEXT,data TEXT,expires INTEGER);
 CREATE TABLE evaluations(id TEXT PRIMARY KEY,project TEXT,author TEXT,branch TEXT,revision INTEGER,source TEXT,target TEXT,provider TEXT,status TEXT,result TEXT,time INTEGER);
 INSERT INTO users VALUES('u','owner','',NULL);
 INSERT INTO sessions VALUES('s','u',9999999999999)`)
  db.prepare('INSERT INTO projects VALUES(?,?,?)').run(p.id, p.name, JSON.stringify(p))
  db.prepare("INSERT INTO members VALUES(?,'u','owner')").run(p.id)
  db.prepare("INSERT INTO invites VALUES('i',?,'new','editor',9999999999999)").run(p.id)
  db.prepare("INSERT INTO keys VALUES('k',?,'u','read',9999999999999)").run(p.id)
  db.close()
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/maintenance.ts', ...args], { encoding: 'utf8' })
  // The question before an upgrade is asked here too.
  assert.match(run('ending', file).stdout, /from schema 0 to 5/)
  const target = join(dir, 'new.sqlite')
  const { status, stdout, stderr } = run('restore-empty', file, target)
  assert.equal(status, 0, stderr)
  assert.deepEqual(JSON.parse(stdout).closed, { connections: 1, sessions: 1, invitations: 1 })
  // Its own version can still open it, and this one can upgrade it.
  const { schema, ownerConfigured, projects } = checkInstallation(target)
  assert.deepEqual([schema, ownerConfigured, projects], [0, true, 1])
  const next = new Store(target, true)
  assert.equal(next.read(p.id).name, 'Shop')
  assert.equal(next.get<{ owner: string }>('SELECT owner FROM platform')!.owner, 'u')
  next.db.close()
  assert.equal(checkInstallation(target).schema, schemaVersion)
  // A database of something else has no number either.
  const other = join(dir, 'other.sqlite')
  const foreign = new DatabaseSync(other)
  foreign.exec('CREATE TABLE visitors(id TEXT)')
  foreign.close()
  assert.throws(() => restoreEmpty(other, join(dir, 'no.sqlite')), /Unsupported studio database/)
})

test('no maintenance command and no failed start changes the database of an earlier version', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-unasked-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'studio.sqlite')
  const old = new Store(file)
  await provision(old, 'operator', uid())
  old.db.exec('PRAGMA user_version=2; PRAGMA journal_mode=DELETE')
  old.db.close()
  const before = readFileSync(file)
  const env = { ...process.env, BAAG_END_EXECUTION: '0', BAAG_FILE: file, PORT: '0' }
  const run = (args: string[], more = {}) =>
    spawnSync(process.execPath, args, {
      input: 'x'.repeat(16),
      encoding: 'utf8',
      env: { ...env, ...more },
      timeout: 20000,
    })
  for (const [args, more, says] of [
    [['scripts/maintenance.ts', 'reset-account', file, 'nobody'], {}, /BAAG_END_EXECUTION=1/],
    [['scripts/maintenance.ts', 'init-owner', file, 'somebody'], {}, /BAAG_END_EXECUTION=1/],
    [['src/server.ts'], {}, /BAAG_END_EXECUTION=1/],
    // Also if the operator has agreed, a start that cannot succeed changes nothing.
    [
      ['src/server.ts'],
      {
        BAAG_END_EXECUTION: '1',
        BAAG_ORIGIN: 'https://studio.example.com',
        BAAG_TLS_CERT: join(dir, 'no.crt'),
        BAAG_TLS_KEY: join(dir, 'no.key'),
      },
      /ENOENT/,
    ],
  ] as const) {
    const { status, stderr } = run([...args], more)
    assert.equal(status, 1, stderr)
    assert.match(stderr, says)
    assert.deepEqual(readFileSync(file), before)
  }
})
test('a full restore lets nobody in and trusts no earlier reading', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-closed-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'studio.sqlite')
  const db = new Store(file)
  db.run("INSERT INTO users VALUES('u','owner','',NULL)")
  db.run("INSERT INTO platform(singleton,owner) VALUES(1,'u')")
  const owner = { user: 'u', name: 'owner', role: 'owner', channel: 'web' } as const
  const p = initialize('Shop', studio(), owner, 'en')
  apply(p, { op: 'build', base: 0, name: 'V', branches: [ref(p.branches[0])] }, owner)
  publish(p, p.candidates[0], owner, uid(), Date.now())
  db.save(p)
  db.run("INSERT INTO members VALUES(?,'u','owner')", p.id)
  const session = db.createSession('u')
  db.challenge(db.session(session)!.sid, { pid: p.id })
  const later = Date.now() + 600000
  db.run(
    "INSERT INTO keys(token,project,user,scope,expires) VALUES(?,?,'u','work',?)",
    hash('k'),
    p.id,
    later,
  )
  db.run("INSERT INTO invites VALUES('i',?,'new','editor',?)", p.id, later)
  setVersionSource(db, p.id, 'owner', 0, 'https://shop.example.com/version.json')
  await readVersions(db, Date.now, async () => withMark(p, { release: 1 }))
  assert.equal(runningVersion(db, db.read(p.id), true, Date.now()).state, 'running')
  // A machine of version 0.4 and an invitation for another one.
  db.run("INSERT INTO runner_keys VALUES('m',?,?)", p.id, '{"phase":"online"}')
  db.db.exec(
    'CREATE TABLE runner_invitations(project TEXT,slug TEXT,digest TEXT,expires INTEGER,runner TEXT)',
  )
  db.run("INSERT INTO runner_invitations VALUES(?,'two','d',?,NULL)", p.id, later)
  const copy = join(dir, 'copy.sqlite')
  await snapshot(file, copy)
  db.db.close()
  const target = join(dir, 'new.sqlite')
  const { closed } = restoreEmpty(copy, target)
  assert.deepEqual(closed, { connections: 2, sessions: 1, invitations: 2 })
  const next = new Store(target)
  try {
    assert.equal(next.session(session), undefined)
    assert.throws(() => next.client('Bearer k'), /expired or was revoked/)
    for (const table of ['keys', 'sessions', 'invites', 'challenges', 'runner_invitations'])
      assert.equal(next.all('SELECT * FROM ' + table).length, 0, table)
    assert.deepEqual(
      next.all<{ body: string }>('SELECT body FROM runner_keys').map((k) => JSON.parse(k.body)),
      [{ phase: 'revoked' }],
    )
    const { state, seen, answered } = runningVersion(next, next.read(p.id), true, Date.now())
    assert.deepEqual([state, seen?.release, seen?.time, answered], ['unknown', 1, undefined, true])
    assert.throws(
      () => mayApprove(next.read(p.id), runningVersion(next, next.read(p.id), true, Date.now())),
      /no fresh answer/,
    )
  } finally {
    next.db.close()
  }
})
