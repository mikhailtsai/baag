import assert from 'node:assert/strict'
import { request } from 'node:http'
import test, { type TestContext } from 'node:test'
import { uid } from '../src/graph.ts'
import { maxHourlyBytes, maxRequestBytes } from '../src/limits.ts'
import { hash, Store } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { places } from '../src/turns.ts'
import { action, initialize, ref, type Agent } from '../src/workflow.ts'
import { fixture } from './fixture.ts'

const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
function fill(store: Store, keys: Record<string, string>) {
  const p = initialize('P', studio(), owner, 'en')
  store.run("INSERT INTO users VALUES('u','Owner','',NULL)")
  store.save(p)
  store.run("INSERT INTO members VALUES(?,'u','owner')", p.id)
  for (const [name, scope] of Object.entries(keys))
    store.run(
      'INSERT INTO keys(token,project,user,scope,label,expires) VALUES(?,?,?,?,?,?)',
      hash(name),
      p.id,
      'u',
      scope,
      name,
      Date.now() + 60000,
    )
  return p
}
// A studio that needs a moment for each request of a key, as with a large project.
async function busy(t: TestContext, keys: Record<string, string>) {
  const f = await fixture(false)
  t.after(f.close)
  const p = fill(f.store, keys)
  const view = f.store.view.bind(f.store)
  f.store.view = (id) => {
    const end = performance.now() + 20
    while (performance.now() < end);
    return view(id)
  }
  const send = async (key: string, path = '/api/events', body?: string, signal?: AbortSignal) => {
    const r = await fetch(f.origin + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body,
      signal,
    })
    await r.text()
    return r.status
  }
  return { ...f, p, send }
}
const call = (name: string, args: object) =>
  JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
const count = (all: number[]) => {
  const n: Record<string, number> = {}
  for (const x of all) n[x] = (n[x] ?? 0) + 1
  return n
}

test('one key can only wait with so many requests, and others still get their place', async (t) => {
  const { origin, send } = await busy(t, { many: 'read', other: 'read' })
  const start = performance.now()
  let refused = 0
  const all = Array.from({ length: places.key.requests + 60 }, async () => {
    const status = await send('many')
    if (status === 429) refused ||= performance.now() - start
    return status
  })
  await pause(100)
  assert.equal(await send('other'), 200)
  assert.equal((await fetch(origin + '/api/health')).status, 200)
  assert.ok(performance.now() - start < 2000)
  const n = count(await Promise.all(all))
  // One or two can be answered before the last one has come.
  assert.equal(n[200] + n[429], all.length)
  assert.ok(n[200] >= places.key.requests && n[429] > 30, JSON.stringify(n))
  // They do not wait to hear it.
  assert.ok(refused < 1000, String(refused))
  assert.equal(await send('many'), 200)
})

test('what waits is limited for the whole studio too', async (t) => {
  const keys = Array.from({ length: 6 }, (_, i) => 'k' + i)
  const { origin, send } = await busy(t, Object.fromEntries(keys.map((k) => [k, 'read'])))
  const stop = new AbortController()
  const all = keys.flatMap((k) =>
    Array.from({ length: 100 }, () => send(k, '/api/events', undefined, stop.signal).catch(() => 0)),
  )
  await pause(1500)
  assert.equal((await fetch(origin + '/api/health')).status, 200)
  // Whoever leaves gives the places back at once.
  stop.abort()
  const n = count(await Promise.all(all))
  assert.ok(n[429] > 90, JSON.stringify(n))
  await pause(300)
  assert.equal(await send('k0'), 200)
})

test('large requests of a key do not pile up in memory', async (t) => {
  const { send } = await busy(t, { large: 'read', small: 'read', waits: 'read' })
  const first = Array.from({ length: 30 }, () => send('waits'))
  await pause(50)
  // Taken apart, each of these needs dozens of megabytes.
  const body = call('events', { a: Array(990000).fill({}) })
  assert.ok(body.length < maxRequestBytes && body.length * 3 > places.key.bytes)
  const n = count(await Promise.all(Array.from({ length: 8 }, () => send('large', '/mcp', body))))
  assert.ok(n[200] >= 2 && n[429] >= 4, JSON.stringify(n))
  assert.equal(await send('small', '/mcp', call('events', {})), 200)
  await Promise.all(first)
})

test('a request is refused before its body is read', async (t) => {
  const { origin, send } = await busy(t, { key: 'read', waits: 'read' })
  // Only says how much will come.
  const announce = (key: string, headers: Record<string, string | number>) => {
    const req = request(origin + '/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', ...headers },
    })
    const status = new Promise<number>((done) => {
      req.on('error', () => done(0))
      req.on('response', (r) => done(r.statusCode!))
    })
    req.flushHeaders()
    return { req, status }
  }
  const full = { 'Content-Length': maxRequestBytes }
  const unknown = announce('nobody', full)
  assert.equal(await unknown.status, 401)
  unknown.req.destroy()
  // A packed body counts as the largest one, whatever length it has.
  const open = [
    announce('key', full),
    announce('key', { 'Content-Length': 9, 'Content-Encoding': 'gzip' }),
  ]
  await pause(200)
  const third = announce('key', full)
  assert.equal(await third.status, 429)
  for (const { req } of [...open, third]) req.destroy()
  await pause(200)
  assert.equal(await send('key', '/mcp', call('events', {})), 200)
  assert.equal(await send('key', '/mcp', '{"jsonrpc"'), 400)
  assert.equal(await send('key', '/mcp', 'null'), 400)
})

test('a key that is revoked gets no answer to what still waits', async (t) => {
  const { store, p, send } = await busy(t, { before: 'work', key: 'work' })
  const saved = store.bytes(p.id)
  const first = Array.from({ length: 20 }, () => send('key'))
  await pause(60)
  const report = {
    op: 'tasks',
    release: 1,
    tasks: [{ number: '1', title: 'T', items: ['refund'], state: 'working' }],
  }
  const waiting = [
    send('key'),
    send('key', '/mcp?release=1'),
    send('key', '/mcp', call('backlog', {})),
    send('key', '/mcp', call('report', { intent: 'late', report })),
  ]
  await pause(60)
  store.run('DELETE FROM keys WHERE token=?', hash('key'))
  assert.deepEqual(await Promise.all(waiting), [401, 401, 401, 401])
  assert.ok((await Promise.all(first)).includes(200))
  assert.equal(store.bytes(p.id), saved)
})

test('the owner can decide in a full project that needs a semantic check', async (t) => {
  const f = await fixture()
  t.after(f.close)
  let cookie = ''
  const web = async (path: string, body: unknown, status = 200) => {
    const r = await fetch(f.origin + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: f.origin, Cookie: cookie },
      body: JSON.stringify(body),
    })
    cookie = r.headers.getSetCookie()[0]?.split(';')[0] ?? cookie
    const answer = await r.json()
    assert.equal(r.status, status, JSON.stringify(answer))
    return answer
  }
  const password = uid()
  await web('login', { name: 'owner', password })
  const { id } = await web('projects', { name: 'Full', graph: studio() })
  const change = (cmd: object, status?: number) =>
    web('projects/' + id + '/change', { intent: uid(), cmd }, status)
  await change({ op: 'strict', previous: false, enabled: true })
  const main = ref(f.store.read(id).branches[0])
  const build = () => change({ op: 'build', name: 'R', branches: [main], base: 0 })
  const returned = await build()
  const { id: spare } = await change({ op: 'branch', name: 'Spare', base: 0 })
  const room = f.store.projectBytes
  const full = () => (f.store.projectBytes = f.store.bytes(id))
  full()
  await change({ op: 'branch', name: 'New', base: 0 }, 413)
  await change({ op: 'archive', branch: { id: spare, rev: 1 } })
  await change({ op: 'return', candidate: returned.id, reason: 'Not this one' })
  f.store.projectBytes = room
  const { id: candidate } = await build()
  full()
  const { review } = f.store.read(id).candidates.at(-1)!
  const about = { intent: 'approve', candidate, review }
  await web('projects/' + id + '/confirm', about, 409)
  await change({ op: 'signoff', candidate, review, reason: 'Read it' })
  await change({ op: 'strict', previous: true, enabled: false })
  await change({ op: 'strict', previous: false, enabled: true })
  const signed = f.store.read(id).candidates.at(-1)!
  if (!signed.signoff)
    await change({ op: 'signoff', candidate, review: signed.review, reason: 'Read it again' })
  const last = { ...about, review: f.store.read(id).candidates.at(-1)!.review }
  const { code } = await web('projects/' + id + '/confirm', last)
  await web('projects/' + id + '/publish', { ...last, code, password })
  assert.equal(f.store.read(id).releases.length, 1)
})

test('a connection for preparing adds only so much in an hour', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const p = fill(store, {})
  const agent = (connection: string): Agent => ({
    ...owner,
    channel: 'mcp',
    connection,
    label: connection,
  })
  const before = store.bytes(p.id)
  let n = 0
  const save = (a: Agent) => {
    n++
    const b = store.read(p.id).branches[0]
    const items = Array.from({ length: 140 }, (_, i) => ({
      id: 'f' + n + '-' + i,
      kind: 'term',
      title: 'x',
      text: n + '-' + i + 'y'.repeat(19000),
      context: '',
      source: '',
      links: [],
    }))
    store.act(p.id, a, 's' + n, action.parse({ op: 'save', branch: ref(b), items, note: 'n' }))
  }
  assert.throws(() => {
    for (;;) save(agent('Author'))
  }, /in an hour/)
  assert.ok(n > 8, String(n))
  const added = () => store.bytes(p.id) - before
  assert.ok(added() < maxHourlyBytes * 1.1, String(added()))
  // Nobody else is held up by it.
  save(agent('Other'))
  save(owner)
  t.mock.timers.tick(3599999)
  assert.throws(() => save(agent('Author')), /in an hour/)
  t.mock.timers.tick(1)
  save(agent('Author'))
})
