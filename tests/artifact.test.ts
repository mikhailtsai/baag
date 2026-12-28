import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { studio } from '../src/studio.ts'
import { approved } from '../scripts/artifact.ts'
import { Store } from '../src/store.ts'
import { DatabaseSync } from 'node:sqlite'

test('Git docs require an explicit release, preserve the graph and refuse overwrites and gaps', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-docs-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const input = join(dir, 'input')
  const out = join(dir, 'docs')
  assert.equal(approved(out), undefined)
  const run = () =>
    execFileSync(process.execPath, ['scripts/release-docs.ts', input, out], { stdio: 'pipe' })
  const snapshot = { format: 'baag-release-1', name: 'BAAG', release: 1, graph: studio() }
  writeFileSync(input, JSON.stringify({ ...snapshot, format: 'baag-graph-1' }))
  assert.throws(run)
  writeFileSync(input, JSON.stringify(snapshot))
  run()
  assert.deepEqual(approved(out), snapshot)
  assert.match(readFileSync(join(out, 'R1.md'), 'utf8'), /Class credit refund/)
  assert.throws(run)
  writeFileSync(join(out, 'R3.json'), JSON.stringify({ ...snapshot, release: 3 }))
  assert.throws(() => approved(out))
})
test('approved releases accept the project name in any case and nothing else', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-approved-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const first = { format: 'baag-release-1', name: 'BAAG', release: 1, graph: studio() }
  const second = { ...first, name: 'baag', release: 2, edition: 2 }
  const write = (n: number, data: object) => writeFileSync(join(dir, `R${n}.json`), JSON.stringify(data))
  const refused = { message: 'Check the project and the release number in R2.json' }
  write(1, first)
  write(2, second)
  assert.deepEqual(approved(dir), second)
  write(2, { ...second, name: 'Other' })
  assert.throws(() => approved(dir), refused)
  write(2, { ...second, release: 3 })
  assert.throws(() => approved(dir), refused)
})
test('an old project token survives the connection status migration and a second boot', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-store-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const db = join(dir, 'test.sqlite')
  const old = new DatabaseSync(db)
  old.exec(
    // Full original schema from 830ae44, before the keys metadata migration.
    ` CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE COLLATE NOCASE,password TEXT NOT NULL,credential TEXT);
 CREATE TABLE IF NOT EXISTS sessions(sid TEXT PRIMARY KEY,user TEXT REFERENCES users,expires INTEGER);
 CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT,body TEXT);
 CREATE TABLE IF NOT EXISTS members(project TEXT REFERENCES projects,user TEXT REFERENCES users,role TEXT,PRIMARY KEY(project,user));
 CREATE TABLE IF NOT EXISTS invites(token TEXT PRIMARY KEY,project TEXT REFERENCES projects,name TEXT,role TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS keys(token TEXT PRIMARY KEY,project TEXT REFERENCES projects,user TEXT REFERENCES users,scope TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS receipts(project TEXT,user TEXT,intent TEXT,request TEXT,result TEXT,PRIMARY KEY(project,user,intent));
 CREATE TABLE IF NOT EXISTS challenges(id TEXT PRIMARY KEY,sid TEXT,data TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS evaluations(id TEXT PRIMARY KEY,project TEXT,author TEXT,branch TEXT,revision INTEGER,source TEXT,target TEXT,provider TEXT,status TEXT,result TEXT,time INTEGER);

      INSERT INTO users(id,name,password) VALUES('user','Legacy','unused');
      INSERT INTO projects VALUES('project','Legacy','{}');
      INSERT INTO keys VALUES('fake','project','user','read',1);`,
  )
  old.close()
  for (let i = 0; i < 2; i++) {
    const store = new Store(db, true)
    try {
      const item = store.get<{ label: string; lastUsed: number | null }>(
        "SELECT label,lastUsed FROM keys WHERE token='fake'",
      )!
      assert.equal(item.label, 'MCP')
      assert.equal(item.lastUsed, null)
    } finally {
      store.db.close()
    }
  }
})
test('installation admin and sealed credentials survive an upgrade and restart', async (t) => {
  const { routing, updatePlatform, credentials, isAdmin } = await import('../src/providers.ts')
  const dir = mkdtempSync(join(tmpdir(), 'baag-settings-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'test.sqlite')
  const old = new Store(file)
  for (const user of ['founder', 'other'])
    old.run('INSERT INTO users(id,name,password) VALUES(?,?,?)', user, user, 'fake')
  old.db.close()
  const agent = { user: 'founder', name: 'Sam', role: 'owner', channel: 'web' } as const
  const store = new Store(file)
  try {
    assert.ok(isAdmin(store, agent.user))
    assert.equal(isAdmin(store, 'other'), false)
    updatePlatform(store, agent, {
      revision: 0,
      op: 'connect',
      provider: 'openai',
      secret: 'fixture-only',
    })
    updatePlatform(store, agent, {
      revision: 1,
      op: 'assign',
      job: 'vision',
      choice: { provider: 'openai', model: 'gpt-6.3-astra', effort: 'high' },
    })
  } finally {
    store.db.close()
  }
  const reopened = new Store(file)
  try {
    const route = routing(reopened).tasks.vision!
    assert.equal(credentials(reopened, route).token, 'fixture-only')
    assert.equal(readFileSync(file).includes('fixture-only'), false)
    assert.equal(readFileSync(file + '.model-key').length, 32)
    rmSync(file + '.model-key')
    assert.throws(() => credentials(reopened, route), /installation storage/)
  } finally {
    reopened.db.close()
  }
})
