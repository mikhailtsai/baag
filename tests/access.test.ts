import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { uid } from '../src/graph.ts'
import { historyBundle, importHistory } from '../src/transfer.ts'
import { recover, resetAccount } from '../src/recovery.ts'
import { Store } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { apply, initialize, ref, type Agent } from '../src/workflow.ts'
import { fixture } from './fixture.ts'

// Keeps every cookie, as a real browser does.
function browser(origin: string) {
  const jar = new Map<string, string>()
  return async function req(path: string, body?: unknown, status = 200) {
    const r = await fetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        Cookie: Array.from(jar, ([k, v]) => k + '=' + v).join('; '),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    for (const c of r.headers.getSetCookie()) {
      const [pair] = c.split(';')
      jar.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1))
    }
    const text = await r.text()
    assert.equal(r.status, status, path + ' · ' + text.slice(0, 200))
    return JSON.parse(text)
  }
}

test('SI1 a stranger cannot lock the owner out, and each browser has its own limit', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const f = await fixture()
  t.after(f.close)
  const password = uid()
  const owner = browser(f.origin)
  await owner('login', { name: 'owner', password })
  const stranger = browser(f.origin)
  // The tenth guess is still checked. The next one waits.
  for (let i = 0; i < 10; i++) await stranger('login', { name: 'owner', password: 'wrong-' + uid() }, 401)
  await stranger('login', { name: 'owner', password }, 429)
  await browser(f.origin)('login', { name: 'OWNER', password }, 429)
  // The browser where the owner has signed in before is not affected.
  await owner('login', { name: 'owner', password })
  for (let i = 0; i < 20; i++) await owner('login', { name: 'owner', password: 'typo-' + uid() }, 401)
  await owner('login', { name: 'owner', password }, 429)
  t.mock.timers.tick(60000)
  await owner('login', { name: 'owner', password })
  await stranger('login', { name: 'owner', password })
})
test('a guess cannot tell whether an account exists, and parallel guesses get no extra tries', async (t) => {
  const f = await fixture()
  t.after(f.close)
  await browser(f.origin)('login', { name: 'owner', password: uid() })
  const guess = browser(f.origin)
  const wrong = { password: uid() }
  assert.deepEqual(
    await guess('login', { ...wrong, name: 'owner' }, 401),
    await guess('login', { ...wrong, name: 'nobody' }, 401),
  )
  assert.deepEqual(
    await guess('login', { ...wrong, name: 'owner', invite: uid() }, 403),
    await guess('login', { ...wrong, name: 'nobody', invite: uid() }, 403),
  )
  const answers = await Promise.all(
    Array.from({ length: 30 }, () =>
      fetch(f.origin + '/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: f.origin },
        body: JSON.stringify({ name: 'owner', password: uid() }),
      }).then((r) => r.status),
    ),
  )
  assert.equal(answers.filter((s) => s === 401).length, 8)
  assert.equal(answers.filter((s) => s === 429).length, 22)
  assert.equal(f.store.all('SELECT id FROM users').length, 1)
})
test('A1 an invitation works for 48 hours, once, and keeps the project closed otherwise', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const f = await fixture()
  t.after(f.close)
  const owner = browser(f.origin)
  await owner('login', { name: 'owner', password: uid() })
  const { id } = await owner('projects', { name: 'Clinic', graph: studio() })
  const invite = async (name: string) =>
    (await owner('projects/' + id + '/connect', { op: 'invite', name, role: 'viewer' })).token
  const late = await invite('late')
  const early = await invite('early')
  t.mock.timers.tick(48 * 3600000 - 1)
  await browser(f.origin)('login', { name: 'early', password: uid(), invite: early })
  await browser(f.origin)('login', { name: 'early2', password: uid(), invite: early }, 403)
  t.mock.timers.tick(1)
  await browser(f.origin)('login', { name: 'late', password: uid(), invite: late }, 403)
  assert.equal(f.store.all('SELECT user FROM members WHERE project=?', id).length, 2)
})

test('OW-1 an owner shares ownership in person, only with a key holder, and the last owner stays', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const password = uid()
  const owner = browser(f.origin)
  await owner('login', { name: 'owner', password })
  const { id } = await owner('projects', { name: 'Clinic', graph: studio() })
  const url = 'projects/' + id
  const colleague = browser(f.origin)
  const { token } = await owner(url + '/connect', { op: 'invite', name: 'colleague', role: 'editor' })
  await colleague('login', { name: 'colleague', password, invite: token })
  const member = () =>
    f.store.get<{ id: string; role: string }>(
      "SELECT id,role FROM users JOIN members ON user=id WHERE name='colleague'",
    )!
  const user = member().id
  const own = (await owner('me')).user.id
  await owner(url + '/connect', { op: 'role', user: own, role: 'viewer' }, 409)
  await owner(url + '/connect', { op: 'role', user, role: 'owner' }, 400)
  const cmd = { op: 'grantOwner', user, member: 'colleague' }
  const grant = async (who: typeof owner, status: number) => {
    const intent = uid()
    const { code } = await who(url + '/delivery/confirm', { intent, cmd }, status === 403 ? 403 : 200)
    if (status === 403) return
    await who(url + '/delivery', { intent, cmd, code: uid(), password }, 409)
    return who(url + '/delivery', { intent, cmd, code, password }, status)
  }
  await grant(colleague, 403)
  await grant(owner, 409)
  assert.equal(member().role, 'editor')
  f.store.run("UPDATE users SET credential='{}' WHERE id=?", user)
  await grant(owner, 200)
  assert.equal(member().role, 'owner')
  assert.match(f.store.read(id).events[0].what, /Ownership granted/)
  // Either owner can now step back, but not both.
  await owner(url + '/connect', { op: 'role', user: own, role: 'editor' })
  await owner(url + '/connect', { op: 'role', user, role: 'remove' }, 403)
  await colleague(url + '/connect', { op: 'role', user, role: 'remove' }, 409)
  await colleague(url + '/connect', { op: 'role', user: own, role: 'remove' })
})
test('several owners survive a recovery, and a reset forgets every browser of the account', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-owners-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'source.sqlite')
  const store = new Store(file)
  for (const user of ['first', 'second'])
    store.run('INSERT INTO users(id,name,password) VALUES(?,?,?)', user, user, 'fake')
  store.run("INSERT OR IGNORE INTO platform(singleton,owner) VALUES(1,'first')")
  const p = initialize('Clinic', studio(), {
    user: 'first',
    name: 'first',
    role: 'owner',
    channel: 'web',
  })
  store.save(p)
  for (const user of ['first', 'second'])
    store.run('INSERT INTO members VALUES(?,?,?)', p.id, user, 'owner')
  const known = store.createDevice('second')
  assert.ok(store.device(known, 'second'))
  assert.equal(store.device(known, 'first'), false)
  await resetAccount(store, 'second', 'a-new-password')
  assert.equal(store.device(known, 'second'), false)
  store.db.exec("VACUUM INTO '" + join(dir, 'copy.sqlite') + "'")
  store.db.close()
  await recover(join(dir, 'copy.sqlite'), file, join(dir, 'fresh.sqlite'))
  const fresh = new Store(join(dir, 'fresh.sqlite'))
  assert.deepEqual(
    fresh.all<{ user: string }>('SELECT user FROM members ORDER BY user').map((r) => r.user),
    ['first', 'second'],
  )
  fresh.db.close()
})

test('a project with a long change request can still be exported and moved', () => {
  const a: Agent = { user: 'owner', name: 'Owner', role: 'owner', channel: 'web' }
  const p = initialize('Clinic', studio(), a)
  const branch = p.branches[0]
  apply(
    p,
    {
      op: 'request',
      at: { type: 'branch', ...ref(branch) },
      item: 'refund',
      body: 'b'.repeat(160),
      selection: 's'.repeat(160),
    },
    a,
  )
  const bundle = historyBundle(p)
  assert.equal(bundle.contents.drafts[0].versions.at(-1)!.questions[0].body.length, 323)
  const store = new Store(':memory:')
  store.run('INSERT INTO users VALUES(?,?,?,NULL)', a.user, a.name, 'unused')
  const first = importHistory(store, a.user, { name: 'Copy', history: bundle })
  assert.equal(importHistory(store, a.user, { name: 'Again', history: bundle }).id, first.id)
  store.db.close()
})
test('taking the planned mark off is an ordinary edit that keeps the other fields', () => {
  const a: Agent = { user: 'owner', name: 'Owner', role: 'owner', channel: 'web' }
  const p = initialize('Clinic', studio(), a)
  const b = p.branches[0]
  const patch = (fields: object, clear?: ['later']) =>
    apply(
      p,
      { op: 'patch', branch: ref(b), item: 'refund', note: 'x', fields, ...(clear ? { clear } : {}) },
      a,
    )
  const before = b.versions.at(-1)!.graph
  patch({ later: true })
  assert.equal(b.versions.at(-1)!.graph.find((x) => x.id === 'refund')!.later, true)
  patch({}, ['later'])
  assert.deepEqual(b.versions.at(-1)!.graph, before)
})
