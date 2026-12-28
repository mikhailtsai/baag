import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { uid } from '../src/graph.ts'
import { historyBundle, importHistory } from '../src/transfer.ts'
import { recover, resetAccount } from '../src/recovery.ts'
import { manage } from '../src/manage.ts'
import { hash, Store } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { accessText } from '../web/access.ts'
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
    const { code } = await who(url + '/manage/confirm', { intent, cmd }, status === 403 ? 403 : 200)
    if (status === 403) return
    await who(url + '/manage', { intent, cmd, code: uid(), password }, 409)
    return who(url + '/manage', { intent, cmd, code, password }, status)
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

test('a removed editor does not come back with an invitation, and the owner reads who had access', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const owner = browser(f.origin)
  await owner('login', { name: 'owner', password: uid() })
  const { id } = await owner('projects', { name: 'Clinic', graph: studio() })
  const url = 'projects/' + id
  const connect = (body: object, status = 200) => owner(url + '/connect', body, status)
  const invite = (role: string, status = 200) =>
    connect({ op: 'invite', name: 'colleague', role }, status)
  const colleague = browser(f.origin)
  const form = { name: 'colleague', password: uid() }
  await colleague('login', { ...form, invite: (await invite('editor')).token })
  const { user } = f.store.get<{ user: string }>("SELECT user FROM members WHERE role='editor'")!
  assert.match((await invite('editor', 409)).error, /already a member/)
  // As an earlier version left it: an open invitation of somebody who is a member.
  const open = () => {
    const token = uid()
    const later = Date.now() + 100000
    f.store.run('INSERT INTO invites VALUES(?,?,?,?,?)', hash(token), id, form.name, 'editor', later)
    return token
  }
  const [first, second] = [open(), open()]
  await connect({ op: 'role', user, role: 'viewer' })
  await colleague('login', { ...form, invite: first }, 403)
  const third = open()
  await connect({ op: 'role', user, role: 'remove' })
  for (const token of [second, third]) await colleague('login', { ...form, invite: token }, 403)
  await colleague(url, undefined, 403)
  // A new decision of the owner lets them in again.
  await colleague('login', { ...form, invite: (await invite('viewer')).token })

  const { token } = await connect({ op: 'key', scope: 'work', label: 'Roam' })
  // The same connection with a second key ends only with the last one.
  await connect({ op: 'key', scope: 'work', label: 'Roam' })
  const { keys } = await owner(url)
  await connect({ op: 'revoke', key: keys[0].id })
  const [one] = (await owner(url)).access
  assert.equal(JSON.parse(one.subject).keys, 1)
  assert.match(accessText(one), /^One key of a connection revoked .*Keys that still work: 1$/)
  // The other list of what happened says the same.
  const latest = () => f.store.read(id).events[0].what
  assert.equal(latest(), 'One key of an MCP connection revoked')
  await connect({ op: 'revoke', key: keys[1].id })
  assert.equal(latest(), 'MCP disconnected')
  const { access } = await owner(url)
  const seen = access.map((a: { action: string; subject: string }) => [a.action, JSON.parse(a.subject)])
  const name = 'colleague'
  const connection = seen[0][1].connection
  const roam = { connection, scope: 'work', label: 'Roam', person: 'owner' }
  assert.deepEqual(seen, [
    ['revoked', roam],
    ['revoked', { ...roam, keys: 1 }],
    ['connected', { ...roam, expires: seen[2][1].expires }],
    ['connected', { ...roam, expires: seen[3][1].expires }],
    ['joined', { user, name, role: 'viewer' }],
    ['invited', { name, role: 'viewer' }],
    ['removed', { user, name, from: 'viewer' }],
    ['role', { user, name, from: 'editor', to: 'viewer' }],
    ['joined', { user, name, role: 'editor' }],
    ['invited', { name, role: 'editor' }],
  ])
  const log = JSON.stringify(access)
  assert.ok(!log.includes(token) && !log.includes(hash(token)))
  assert.deepEqual((await colleague(url)).access, [])
})

test('the address of the version is in the activity without what can be a key', () => {
  const owner = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' } as const
  const store = new Store(':memory:')
  const p = initialize('Test', studio(), owner)
  store.save(p)
  const url = 'https://shop.example.com/version.json?token=secret-value'
  manage(store, p, owner, { op: 'versionSource', revision: 0, url }, Date.now())
  assert.deepEqual(JSON.parse(store.accessChanges(p.id)[0].subject), {
    url: 'https://shop.example.com/version.json',
  })
  store.db.close()
})

test('a viewer gets no technical records of the checks', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const owner = browser(f.origin)
  await owner('login', { name: 'owner', password: uid() })
  const { id } = await owner('projects', { name: 'Clinic', graph: studio() })
  f.store.run(
    "INSERT INTO evaluations(id,project,provider,status,result,time) VALUES('e',?,'jev','ok','{}',1)",
    id,
  )
  for (const [role, sees] of [
    ['viewer', 0],
    ['editor', 1],
  ] as const) {
    const { token } = await owner('projects/' + id + '/connect', { op: 'invite', name: role, role })
    const person = browser(f.origin)
    await person('login', { name: role, password: uid(), invite: token })
    assert.equal((await person('projects/' + id)).evaluations.length, sees)
    // Everybody reads the outcome of a draft and what is missing in it.
    const branches = [ref(f.store.read(id).branches[0])]
    const compared = await person('projects/' + id + '/preview', { base: 0, branches })
    for (const name of ['checks', 'issues', 'gaps', 'affected']) assert.ok(name in compared, name)
  }
})

test('A1 a viewer runs no checks and reads what they found', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const owner = browser(f.origin)
  await owner('login', { name: 'owner', password: uid() })
  const { id } = await owner('projects', { name: 'Clinic', graph: studio() })
  const p = f.store.read(id)
  const { graph } = p.branches[0].versions[0]
  const found = {
    ...{ provider: 'jev', model: 'jev', requestedModel: 'jev', rubric: 'focused-1', language: 'en' },
    ...{ author: 'owner', time: 1, answers: [] },
  }
  Object.assign(p.branches[0].versions[0], { rounds: [found] })
  f.store.save(p)
  const { token } = await owner('projects/' + id + '/connect', {
    ...{ op: 'invite', name: 'reader', role: 'viewer' },
  })
  const viewer = browser(f.origin)
  await viewer('login', { name: 'reader', password: uid(), invite: token })
  const branch = ref(p.branches[0])
  const about = { intent: uid(), routeKey: 'k', consent: true }
  const { user } = await viewer('me')
  const check = { ...about, user: user.id, disclosure: 'd', type: 'branch', id: branch.id }
  await viewer('projects/' + id + '/inspect', { ...check, revision: 1, round: 1 }, 403)
  const compare = { job: 'decision', branch: branch.id, revision: 1, source: graph[0].id }
  await viewer('projects/' + id + '/evaluate', { ...about, ...compare, target: graph[1].id }, 403)
  const cmd = { op: 'build', name: 'V', base: 0, branches: [branch] }
  await viewer('projects/' + id + '/change', { intent: uid(), cmd }, 403)
  assert.equal(f.store.get('SELECT 1 FROM evaluations'), undefined)
  const seen = await viewer('projects/' + id)
  assert.deepEqual(seen.p.branches[0].versions[0].rounds, [found])
  // Neither logs nor settings of the models.
  assert.deepEqual([seen.evaluations, seen.refusals, seen.access, seen.keys], [[], [], [], []])
  for (const name of ['platform', 'available', 'policy']) assert.ok(!(name in seen), name)
})

test('the text that the operator blocks is refused everywhere before it is stored', async (t) => {
  // A short one counts too.
  const marker = 'MK-"07'
  process.env.BAAG_BLOCKED_OUTPUT = marker
  t.after(() => delete process.env.BAAG_BLOCKED_OUTPUT)
  const f = await fixture()
  t.after(f.close)
  const owner = browser(f.origin)
  await owner('login', { name: 'owner', password: uid() })
  const { id } = await owner('projects', { name: 'Clinic', graph: studio() })
  const p = f.store.read(id)
  const cmd = {
    op: 'patch' as const,
    branch: ref(p.branches[0]),
    item: 'refund',
    fields: { text: 'Text ' + marker },
    note: 'Edit',
  }
  const { error } = await owner('projects/' + id + '/change', { intent: uid(), cmd }, 422)
  assert.match(error, /contains a secret/)
  const agent = { user: 'u', name: 'A', role: 'editor', channel: 'mcp' } as const
  assert.throws(() => f.store.rehearse(id, agent, cmd), /contains a secret/)
  const connect = { op: 'key', scope: 'read', label: marker }
  await owner('projects/' + id + '/connect', connect, 422)
  // Before anything else is looked at, so neither a release nor a confirmation is needed.
  const again = { intent: uid(), release: 1, edition: 1, note: 'Use ' + marker }
  const url = 'https://shop.example.com/version.json?key=' + marker
  const manage = { intent: uid(), cmd: { op: 'versionSource', revision: 0, url } }
  for (const [path, body] of [
    ['development', again],
    ['manage/confirm', manage],
    ['manage', manage],
  ] as const) {
    const { error } = await owner('projects/' + id + '/' + path, body, 422)
    assert.match(error, /contains a secret/)
  }
  // A project that already has it in its name can still be archived.
  const renamed = structuredClone(p)
  renamed.name = marker
  f.store.save(renamed)
  const archive = { intent: uid(), cmd: { op: 'archiveProject', name: marker, revision: 0 } }
  await owner('projects/' + id + '/manage/confirm', archive)
  f.store.save(p)
  const graph = studio()
  graph[0].text = marker
  await owner('projects', { name: 'Other', graph }, 422)
  const other = initialize('Other', graph, agent, 'en')
  await owner('transfer', { name: 'Other', history: historyBundle(other) }, 422)
  assert.equal(f.store.all('SELECT id FROM projects').length, 1)
  assert.ok(!f.store.get<{ body: string }>('SELECT body FROM projects')!.body.includes('MK-'))
})
