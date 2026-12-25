import assert from 'node:assert/strict'
import { request } from 'node:http'
import test, { type TestContext } from 'node:test'
import { gzipSync } from 'node:zlib'
import { uid } from '../src/graph.ts'
import { maxHourlyBytes, maxRequestBytes } from '../src/limits.ts'
import { hash, Store } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { places, turns } from '../src/turns.ts'
import { action, apply, initialize, publish, ref, type Action, type Agent } from '../src/workflow.ts'
import { fixture } from './fixture.ts'

const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
type Keys = Record<string, { scope?: string; person?: string }>
function fill(store: Store, keys: Keys, more: object[] = []) {
  const p = initialize('P', studio(), owner, 'en')
  if (more.length)
    apply(p, action.parse({ op: 'save', branch: ref(p.branches[0]), items: more, note: 'n' }), owner)
  apply(p, action.parse({ op: 'build', name: 'V', branches: [ref(p.branches[0])], base: 0 }), owner)
  publish(p, p.candidates[0], owner, 'i', Date.now())
  store.save(p)
  for (const [name, { scope = 'read', person = 'u' }] of Object.entries(keys)) {
    store.run("INSERT OR IGNORE INTO users VALUES(?,?,'',NULL)", person, 'Person ' + person)
    store.run("INSERT OR IGNORE INTO members VALUES(?,?,'editor')", p.id, person)
    store.run(
      'INSERT INTO keys(token,project,user,scope,label,expires) VALUES(?,?,?,?,?,?)',
      hash(name),
      p.id,
      person,
      scope,
      name,
      Date.now() + 600000,
    )
  }
  return p
}
const until = async (holds: () => unknown) => {
  while (!(await holds())) await new Promise((done) => setTimeout(done, 5))
}
// A studio whose line stands still until the test lets it go on. So nothing here
// depends on how fast the machine is.
async function standing(t: TestContext, keys: Keys, more?: object[]) {
  let go = () => {}
  let gate: Promise<void> | undefined
  const f = await fixture(
    false,
    turns(async () => gate),
  )
  t.after(f.close)
  const p = fill(f.store, { first: { person: 'first' }, ...keys }, more)
  let asked = 0
  const client = f.store.client.bind(f.store)
  f.store.client = (token) => {
    asked++
    return client(token)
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
  return {
    ...f,
    p,
    send,
    asked: () => asked,
    async stop() {
      gate = new Promise((done) => (go = done))
      assert.equal(await send('first'), 200)
      asked = 0
    },
    go() {
      gate = undefined
      go()
    },
  }
}
const call = (name: string, args: object) =>
  JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
// Counts the answers as they come.
function watch(all: Promise<number>[]) {
  const n: Record<number, number> = { 200: 0, 429: 0 }
  const each = all.map(async (answer) => {
    const status = await answer
    n[status] = (n[status] ?? 0) + 1
  })
  return { n, all: Promise.all(each) }
}
const times = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i))

test('a connection and a person can only wait with so many requests', async (t) => {
  const { origin, send, stop, go } = await standing(t, {
    one: {},
    two: {},
    three: {},
    other: { person: 'o' },
  })
  await stop()
  const { connection, person } = places
  const one = watch(times(connection.requests + 7, () => send('one')))
  // They hear it at once, while everybody waits.
  await until(() => one.n[429] === 7)
  const rest = watch([
    ...times(connection.requests, () => send('two')),
    ...times(connection.requests, () => send('three')),
  ])
  await until(() => rest.n[429] === 3 * connection.requests - person.requests)
  assert.deepEqual([one.n[200], rest.n[200]], [0, 0])
  const other = watch([send('other')])
  assert.equal((await fetch(origin + '/api/health')).status, 200)
  go()
  await Promise.all([one.all, rest.all, other.all])
  assert.deepEqual(one.n, { 200: connection.requests, 429: 7 })
  assert.equal(rest.n[200], person.requests - connection.requests)
  assert.deepEqual(other.n, { 200: 1, 429: 0 })
  assert.equal(await send('one'), 200)
})

test('the whole studio has a limit too, and whoever leaves gives the place back', async (t) => {
  const keys = times(10, (i) => 'k' + i)
  const about = Object.fromEntries(keys.map((k, i) => [k, { person: 'p' + (i >> 1) }]))
  const { origin, send, stop, go } = await standing(t, about)
  await stop()
  const leave = new AbortController()
  const { n, all } = watch(
    keys.flatMap((k) =>
      times(places.connection.requests, () =>
        send(k, '/api/events', undefined, leave.signal).catch(() => 0),
      ),
    ),
  )
  await until(() => n[429] === 10 * places.connection.requests - places.studio.requests)
  assert.equal((await fetch(origin + '/api/health')).status, 200)
  leave.abort()
  await all
  assert.equal(n[0], places.studio.requests)
  go()
  await until(async () => (await send('k0')) === 200)
})

test('people take turns, and so do the connections of one person', async (t) => {
  const { store, send, asked, stop, go } = await standing(t, { a: {}, b: {}, other: { person: 'o' } })
  await stop()
  const order: string[] = []
  const client = store.client
  const ask = async (key: string) => {
    const before = asked()
    const answer = send(key)
    await until(() => asked() > before)
    return answer
  }
  const all = []
  for (const key of ['a', 'a', 'a', 'a', 'b', 'b', 'other', 'other']) {
    const before = asked()
    all.push(ask(key))
    await until(() => asked() > before)
  }
  store.client = (token) => {
    order.push(token.slice(7))
    return client(token)
  }
  go()
  await Promise.all(all)
  assert.deepEqual(order, ['a', 'other', 'b', 'other', 'a', 'b', 'a', 'a'])
})

test('large requests do not pile up in memory', async (t) => {
  const { send, stop, go } = await standing(t, { one: {}, two: {}, three: {}, other: { person: 'o' } })
  await stop()
  // Taken apart, each of these needs dozens of megabytes.
  const body = call('events', { a: Array(990000).fill({}) })
  assert.ok(body.length < maxRequestBytes && body.length * 2 > places.connection.bytes)
  assert.ok(body.length * 2 < places.person.bytes && body.length * 3 > places.person.bytes)
  const large = (key: string) => send(key, '/mcp', body)
  const one = watch([large('one'), large('one')])
  await until(() => one.n[429] === 1)
  const rest = watch([large('two'), large('three')])
  await until(() => rest.n[429] === 1)
  const other = watch([large('other')])
  go()
  await Promise.all([one.all, rest.all, other.all])
  assert.deepEqual(
    [one.n, rest.n, other.n],
    [
      { 200: 1, 429: 1 },
      { 200: 1, 429: 1 },
      { 200: 1, 429: 0 },
    ],
  )
})

test('a request that never arrives holds up nobody and ends', async (t) => {
  const { origin, send, asked } = await standing(t, {
    ...Object.fromEntries(times(4, (i) => ['k' + i, {}])),
    other: { person: 'o' },
  })
  const { sending } = places
  t.after(() => (places.sending = sending))
  // Only says how much will come.
  const announce = (key: string, headers: Record<string, string | number>, part = '') => {
    const req = request(origin + '/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', ...headers },
    })
    const status = new Promise<number>((done, failed) => {
      req.on('error', failed)
      req.on('response', (r) => done(r.statusCode!))
    })
    status.finally(() => req.destroy()).catch(() => {})
    req.flushHeaders()
    if (part) req.write(part)
    return status
  }
  const full = { 'Content-Length': maxRequestBytes }
  assert.equal(await announce('nobody', full), 401)
  assert.equal(await announce('k0', { 'Content-Length': maxRequestBytes + 1 }), 413)
  places.sending = 300
  const before = asked()
  const open = times(12, (i) => announce('k' + (i % 4), full, '{'))
  await until(() => asked() === before + open.length)
  places.sending = sending
  assert.equal(await send('other', '/mcp', call('events', {})), 200)
  assert.deepEqual(await Promise.all(open), Array(12).fill(408))
  assert.equal(await send('k0', '/mcp', call('events', {})), 200)
  assert.equal(await send('k0', '/mcp', '{"jsonrpc"'), 400)
  assert.equal(await send('k0', '/mcp', 'null'), 400)
  // What is packed counts with the size that it has unpacked.
  const pack = async (text: string) =>
    (
      await fetch(origin + '/mcp', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer k0',
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
          Accept: 'application/json, text/event-stream',
        },
        body: gzipSync(text),
      })
    ).status
  assert.equal(await pack(call('events', {})), 200)
  assert.equal(await pack(' '.repeat(maxRequestBytes + 1)), 413)
})

test('versions that nobody reads to the end do not pile up in memory', async (t) => {
  const large = times(900, (i) => ({
    id: 'large-' + i,
    kind: 'term',
    title: 'Large ' + i,
    text: i + 'y'.repeat(19000),
    context: '',
    source: '',
    links: [],
  }))
  const keys = { one: {}, two: {}, other: { person: 'o' } }
  const { origin, send, stop, go } = await standing(t, keys, large)
  const { reading } = places
  t.after(() => (places.reading = reading))
  await stop()
  const left: { destroy: () => void }[] = []
  t.after(() => left.forEach((req) => req.destroy()))
  const open = (key: string) =>
    new Promise<number>((done) => {
      const req = request(origin + '/mcp?release=1', { headers: { Authorization: 'Bearer ' + key } })
      left.push(req)
      req.on('error', () => {})
      // Nobody reads what comes.
      req.on('response', (r) => {
        r.on('error', () => {})
        done(r.statusCode!)
        if (r.statusCode === 429) r.resume()
      })
      req.end()
    })
  const all = watch([open('one'), open('two'), open('one')])
  await until(() => all.n[429] === 1)
  // Other requests of this person still get their place.
  const events = send('one')
  go()
  await all.all
  assert.deepEqual(all.n, { 200: 2, 429: 1 })
  assert.equal(await events, 200)
  assert.equal(await send('one', '/mcp?release=1'), 429)
  assert.equal(await send('other', '/mcp?release=1'), 200)
  for (const req of left) req.destroy()
  places.reading = 300
  await until(async () => (await open('two')) === 200)
  await until(async () => (await open('two')) === 200)
  places.reading = reading
  // They are still open here, and the studio has ended them.
  await until(async () => (await send('one', '/mcp?release=1')) === 200)
})

test('a key that is revoked gets no answer to what still waits', async (t) => {
  const { store, p, send, asked, stop, go } = await standing(t, { key: { scope: 'work' } })
  const saved = store.bytes(p.id)
  await stop()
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
  await until(() => asked() === waiting.length)
  store.run('DELETE FROM keys WHERE token=?', hash('key'))
  go()
  assert.deepEqual(await Promise.all(waiting), [401, 401, 401, 401])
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
  const p = fill(store, { any: {} })
  const agent = (connection: string): Agent => ({
    ...owner,
    channel: 'mcp',
    connection,
    label: connection,
  })
  store.act(p.id, owner, 'b', action.parse({ op: 'branch', name: 'Next', base: 1 }))
  const before = store.bytes(p.id)
  let n = 0
  let first: { cmd: Action; result: unknown } | undefined
  const save = (a: Agent) => {
    n++
    const b = store.read(p.id).branches.at(-1)!
    const items = Array.from({ length: 140 }, (_, i) => ({
      id: 'f' + n + '-' + i,
      kind: 'term',
      title: 'x',
      text: n + '-' + i + 'y'.repeat(19000),
      context: '',
      source: '',
      links: [],
    }))
    const cmd = action.parse({ op: 'save', branch: ref(b), items, note: 'n' })
    const result = store.act(p.id, a, 's' + n, cmd)
    first ??= { cmd, result }
  }
  assert.throws(() => {
    for (;;) save(agent('Author'))
  }, /in an hour/)
  assert.ok(n > 8, String(n))
  const added = () => store.bytes(p.id) - before
  assert.ok(added() < maxHourlyBytes * 1.1, String(added()))
  // Whoever did not hear the answer asks again.
  const size = store.bytes(p.id)
  assert.ok(first)
  assert.deepEqual(store.act(p.id, agent('Author'), 's1', first.cmd), first.result)
  assert.equal(store.bytes(p.id), size)
  // Nobody else is held up by it.
  save(agent('Other'))
  save(owner)
  t.mock.timers.tick(3599999)
  assert.throws(() => save(agent('Author')), /in an hour/)
  t.mock.timers.tick(1)
  save(agent('Author'))
})
