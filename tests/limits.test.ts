import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { createServer, request } from 'node:http'
import { connect, type Socket } from 'node:net'
import test, { type TestContext } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { uid } from '../src/graph.ts'
import { maxAnswerBytes, maxHourlyBytes, maxRequestBytes } from '../src/limits.ts'
import { hash, Store } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { places, turns } from '../src/turns.ts'
import { action, apply, initialize, ref, type Action, type Agent } from '../src/workflow.ts'
import { publish } from './released.ts'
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
  const end = Date.now() + 60000
  while (!(await holds())) {
    assert.ok(Date.now() < end, 'It never came to: ' + holds)
    await new Promise((done) => setTimeout(done, 5))
  }
}
// A studio whose line stands still until the test lets it go on. So nothing here
// depends on how fast the machine is.
async function standing(t: TestContext, keys: Keys, more?: object[]) {
  let go = () => {}
  let gate: Promise<void> | undefined
  const line = turns(async () => gate)
  const f = await fixture(false, line)
  t.after(f.close)
  const p = fill(f.store, { first: { person: 'first' }, ...keys }, more)
  let asked = 0
  const client = f.store.client.bind(f.store)
  f.store.client = (token) => {
    asked++
    return client(token)
  }
  const send = async (
    key: string,
    path = '/mcp',
    body = path === '/mcp' ? call('development', {}) : undefined,
    signal?: AbortSignal,
  ) => {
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
    held: line.held,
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
      times(places.connection.requests, () => send(k, undefined, undefined, leave.signal).catch(() => 0)),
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
    const answer = send(key, '/mcp', '{}')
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
  // Each looks at its key once more before it does anything.
  const turn = ['a', 'other', 'b', 'other', 'a', 'b', 'a', 'a']
  assert.deepEqual(
    order,
    turn.flatMap((key) => [key, key]),
  )
})

test('large requests do not pile up in memory', async (t) => {
  const keys = { one: {}, two: {}, three: {}, other: { person: 'o' } }
  const { held, send, stop, go } = await standing(t, keys)
  await stop()
  // Taken apart, each of these needs dozens of megabytes.
  const body = call('development', { a: Array(990000).fill({}) })
  assert.ok(body.length < maxRequestBytes && body.length * 2 > places.connection.bytes)
  assert.ok(body.length * 2 < places.person.bytes && body.length * 3 > places.person.bytes)
  const large = (key: string) => send(key, '/mcp', body)
  const one = watch([large('one'), large('one')])
  await until(() => one.n[429] === 1)
  // The other one is accepted only when all of it has arrived. Until then it could still be
  // refused instead of one of the next two.
  await until(() => held.get('person u')!.bytes === body.length)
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

test('a request that is refused takes no room from one that fits', async () => {
  const line = turns()
  const enter = (connection: string) => {
    const socket = Object.assign(new EventEmitter(), { destroyed: false })
    const res = Object.assign(new EventEmitter(), { destroyed: false, req: { socket } })
    return { res, ...line.enter({ person: 'p', connection }, res as never) }
  }
  const mb = 2 ** 20
  const [first, second] = [enter('c'), enter('c')]
  // Both arrive in turns, and only one of them has room.
  first.count(1.5 * mb)
  second.count(1.5 * mb)
  first.count(mb)
  assert.throws(() => second.count(mb), /Too many requests/)
  first.count(mb)
  assert.equal(line.held.get('person p')!.bytes, 3.5 * mb)
  second.res.emit('close')
  first.res.emit('close')
  assert.equal(line.held.size, 0)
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
  assert.equal(await send('other', '/mcp', call('development', {})), 200)
  assert.deepEqual(await Promise.all(open), Array(12).fill(408))
  assert.equal(await send('k0', '/mcp', call('development', {})), 200)
  assert.equal(await send('k0', '/mcp', '{"jsonrpc"'), 400)
  assert.equal(await send('k0', '/mcp', 'null'), 400)
  // A few packed bytes can become gigabytes.
  const packed = await fetch(origin + '/mcp', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer k0',
      'Content-Type': 'application/json',
      'Content-Encoding': 'gzip',
    },
    body: gzipSync(call('development', {})),
  })
  assert.equal(packed.status, 415)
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
  const short = send('one')
  go()
  await all.all
  assert.deepEqual(all.n, { 200: 2, 429: 1 })
  assert.equal(await short, 200)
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
    edition: 1,
    mark: p.development![1].sent!.mark,
    tasks: [{ number: 1, title: 'T', text: 'Do it', items: ['refund'] }],
  }
  const waiting = [
    send('key'),
    send('key', '/mcp?release=1'),
    send('key', '/mcp', call('development', {})),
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

// Every way in which a request of a key can end, with its body and its answer.
test('no body and no answer of a key stays in memory', { timeout: 180000 }, async (t) => {
  // Six of these items make an answer of seven megabytes.
  const notes = times(30, (i) => ({ title: 'N' + i, text: 'z'.repeat(39000), source: '' }))
  const heavy = times(8, (i) => 'heavy-' + i)
  const items = heavy.map((id) => ({
    id,
    kind: 'term',
    title: id,
    text: id,
    context: '',
    source: '',
    links: [],
    notes,
  }))
  const { origin, held } = await standing(t, { one: {}, two: {} }, items)
  const { sending, reading } = places
  t.after(() => Object.assign(places, { sending, reading }))

  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc') as () => void
  const memory = async () => {
    // Some of it is only given back after the first time.
    gc()
    await new Promise((done) => setImmediate(done))
    gc()
    const { heapUsed, external } = process.memoryUsage()
    return (heapUsed + external) / 2 ** 20
  }
  // Sockets, timers, unpackers: whatever keeps the process busy.
  const open = () => process.getActiveResourcesInfo().length

  const port = Number(new URL(origin).port)
  const sockets = new Set<Socket>()
  const leave = () => {
    for (const s of sockets) s.destroy()
    sockets.clear()
  }
  t.after(leave)
  const head = (key: string, first: string, more = '') =>
    `${first} HTTP/1.1\r\nHost: localhost:${port}\r\nAuthorization: Bearer ${key}\r\n` +
    `Content-Type: application/json\r\nAccept: application/json, text/event-stream\r\n${more}\r\n`
  const post = (body: string, key = 'one') =>
    head(key, 'POST /mcp', `Content-Length: ${Buffer.byteLength(body)}\r\n`) + body
  const chunked = head('one', 'POST /mcp', 'Transfer-Encoding: chunked\r\n')
  async function socket() {
    const s = connect(port, '127.0.0.1')
    s.on('error', () => {})
    sockets.add(s)
    await once(s, 'connect')
    return s
  }
  // Sends this and says which status came. What follows the status is not read.
  async function status(...parts: (string | Buffer)[]) {
    const s = await socket()
    const first = once(s, 'data')
    for (const part of parts) s.write(part)
    const [data] = await first
    s.pause()
    return Number(String(data).split(' ')[1])
  }
  async function read(...parts: string[]) {
    const s = await socket()
    s.write(parts.join('').replace('Host:', 'Connection: close\r\nHost:'))
    let size = 0
    s.on('data', (part) => (size += part.length))
    await once(s, 'close')
    return size
  }
  const cards = post(call('read_spec', { items: heavy.slice(0, 6) }))
  // Taken apart it needs fifty megabytes.
  const wide = post(call('development', { a: Array(990000).fill({}) }))
  const wideCards = post(call('read_spec', { items: heavy.slice(0, 6), junk: Array(900000).fill({}) }))
  const bomb = brotliCompressSync(Buffer.alloc(2 ** 26, 32))
  const packed = head('one', 'POST /mcp', `Content-Encoding: br\r\nContent-Length: ${bomb.length}\r\n`)
  const crumbs = '1\r\n \r\n'.repeat(700000)
  const all = () => held.get('studio')
  const cases: Record<string, () => Promise<unknown>> = {
    'read to the end': async () => assert.ok((await read(cards)) > 6 * 2 ** 20),
    'an answer that would be too large': async () =>
      assert.ok((await read(post(call('read_spec', { items: heavy })))) < 2000),
    'a wide body': async () => assert.equal(await status(wide), 200),
    'a body that is no JSON': async () => assert.equal(await status(post('{'.repeat(2e6))), 400),
    'an announced body that is too large': async () =>
      assert.equal(
        await status(head('one', 'POST /mcp', `Content-Length: ${maxRequestBytes + 1}\r\n`)),
        413,
      ),
    'a body that grows too large': async () =>
      assert.equal(await status(chunked, '400000\r\n' + ' '.repeat(2 ** 22) + '\r\n0\r\n\r\n'), 413),
    'a packed body': async () => assert.equal(await status(packed, bomb), 415),
    'a body in pieces of one byte': async () => {
      const s = await socket()
      const before = await memory()
      s.write(chunked + crumbs)
      await until(() => all()?.bytes === 700000)
      const more = (await memory()) - before
      assert.ok(more < 15, `${more} MiB`)
      const answer = once(s, 'data')
      s.write('0\r\n\r\n')
      assert.match(String((await answer)[0]), / 400 /)
    },
    'a body that stops': async () => {
      places.sending = 100
      assert.equal(await status(chunked, '200000\r\n' + ' '.repeat(2 ** 21) + '\r\n'), 408)
      places.sending = sending
    },
    'a client that leaves while it sends': async () => {
      const s = await socket()
      s.write(chunked + '200000\r\n' + ' '.repeat(2 ** 21) + '\r\n')
      await until(() => all()?.bytes === 2 ** 21)
      s.destroy()
    },
    'a client that leaves without reading': async () => {
      const before = await memory()
      assert.equal(await status(wideCards), 200)
      assert.ok(all()!.unread > 0)
      // The body is not needed any more, and taken apart it is far larger than the answer.
      const more = (await memory()) - before
      assert.ok(more < 15, `${more} MiB`)
    },
    'answers that nobody reads': async () => {
      const before = await memory()
      const answers = []
      for (let i = 0; i < 20; i++)
        answers.push(
          await status(post(call('read_spec', { items: heavy.slice(0, 6) }), i % 2 ? 'one' : 'two')),
        )
      assert.deepEqual([...new Set(answers)].sort(), [200, 429])
      const { unread } = all()!
      assert.ok(unread > places.person.unread / 2, String(unread))
      assert.ok(unread < places.person.unread + maxAnswerBytes * 1.1, String(unread))
      const more = (await memory()) - before
      assert.ok(more < 80, `${more} MiB`)
      // A short one is refused too, and a file has its own limit.
      assert.equal(await status(post(call('development', {}), 'one')), 429)
    },
    'answers that are cut off': async () => {
      places.reading = 300
      const s = await socket()
      // The later ones wait behind the first one on the same socket.
      s.write(cards + cards + cards)
      await until(() => all()?.requests)
      const file = status(head('two', 'GET /mcp?release=1'))
      assert.equal(await file, 200)
      await until(() => !held.size)
      places.reading = reading
    },
  }
  const gone = async () => {
    leave()
    await until(() => !held.size)
  }
  // The first round fills whatever is kept once and for all.
  for (const run of Object.values(cases)) {
    await run()
    await gone()
  }
  const quiet = open()
  for (const [name, run] of Object.entries(cases)) {
    const before = await memory()
    for (let i = 0; i < 3; i++) {
      await run()
      await gone()
    }
    await until(() => open() <= quiet)
    const more = (await memory()) - before
    assert.ok(more < 5, `${name}: ${more} MiB`)
  }
})

test(
  'a request without a body is not unpacked, and whoever left keeps no place',
  { timeout: 60000 },
  async (t) => {
    const { origin, held, send } = await standing(t, { one: {} })
    const body = gzipSync(JSON.stringify({ a: ' '.repeat(2900000) }))
    const about =
      ` /mcp?release=1 HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer one\r\n` +
      `Content-Type: application/json\r\nContent-Encoding: gzip\r\nContent-Length: ${body.length}\r\n\r\n`
    for (let i = 0; i < 60; i++) {
      const s = connect(Number(new URL(origin).port), '127.0.0.1')
      s.on('error', () => {})
      await once(s, 'connect')
      s.write((i % 2 ? 'GET' : 'HEAD') + about.replace('localhost', new URL(origin).host))
      s.write(body)
      await new Promise((done) => setTimeout(done, i % 5))
      s.resetAndDestroy()
    }
    assert.equal(await send('one'), 200)
    await until(() => !held.size)
    // The key is looked at first, and what cannot be unpacked is not touched.
    for (const method of ['GET', 'HEAD']) {
      const r = request(origin + '/mcp?release=1', {
        method,
        headers: {
          Authorization: 'Bearer nobody',
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
          'Content-Length': 5,
        },
      })
      r.end('hello')
      const [res] = await once(r, 'response')
      res.resume()
      assert.equal(res.statusCode, 401, method)
    }
  },
)

test('an agent hears that a change is saved, also if the answer would be too large', async (t) => {
  const { store, p, origin } = await standing(t, { write: { scope: 'write' } })
  const n = 130000
  const name = (i: number) => (i + 50000).toString(36)
  const item = (id: string, links: object[] = []) => ({
    id,
    kind: 'term',
    title: 't',
    text: 't',
    context: '',
    source: '',
    links,
  })
  apply(p, action.parse({ op: 'branch', name: 'Next', base: 1 }), owner)
  const branch = p.branches.at(-1)!
  const items = times(n, (i) => item(name(i)))
  items.push(
    item(
      'hub',
      times(n, (i) => ({ type: 'ref', to: name(i) })),
    ),
  )
  apply(p, action.parse({ op: 'save', branch: ref(branch), items, note: 'n' }), owner)
  apply(p, action.parse({ op: 'branch', name: 'Other', base: 1 }), owner)
  const other = p.branches.at(-1)!
  apply(p, action.parse({ op: 'save', branch: ref(other), items, note: 'n' }), owner)
  store.save(p)
  const ask = async (tool: string, args: object, id: unknown = 1) => {
    const r = await fetch(origin + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer write',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ ...JSON.parse(call(tool, args)), id }),
    })
    const whole = await r.text()
    const { result } = JSON.parse(whole)
    const text: string = result.content[0].text
    return { failed: !!result.isError, text, bytes: whole.length }
  }
  const change = {
    op: 'save',
    branch: { id: branch.id, rev: 2 },
    items: [],
    remove: times(n, name),
    note: 'n',
  }
  const tried = await ask('try_change', { change })
  assert.ok(tried.failed)
  assert.match(tried.text, /too large/)
  const about = async () => {
    const { failed, text } = await ask('prepare', { intent: 'gone', change })
    assert.ok(!failed, text.slice(0, 300))
    return JSON.parse(text)
  }
  const head = { id: branch.id, rev: 3 }
  const first = await about()
  assert.deepEqual([first.saved, first.head, first.latest], [true, head, undefined])
  const { versions } = store.read(p.id).branches.at(-2)!
  assert.equal(versions.length, 3)
  assert.ok(versions[2].graph.length < 100)
  // The branch goes on, and the repeated request says so.
  const next = { op: 'patch', branch: head, item: 'hub', fields: { title: 'New' }, note: 'n' }
  assert.ok(!(await ask('prepare', { intent: 'next', change: next })).failed)
  const again = await about()
  assert.deepEqual([again.head, again.latest], [head, { id: branch.id, rev: 4 }])
  // A client may choose a long id. It makes the answer larger, and no mistake of it.
  const part = { ...change, branch: { id: other.id, rev: 2 }, remove: times(80000, name) }
  const long = await ask('prepare', { intent: 'part', change: part }, 'x'.repeat(2_000_000))
  assert.ok(long.bytes > 8 * 2 ** 20 + 1024, `${long.bytes} bytes: ${long.text.slice(0, 200)}`)
  assert.ok(!long.failed && !JSON.parse(long.text).saved)
})

test('a message about thousands of mistakes stays short', async (t) => {
  const { origin } = await standing(t, { work: { scope: 'work' } })
  const tasks = Array(200).fill({
    number: '1',
    title: 't',
    state: 'working',
    items: Array(500).fill('?'),
  })
  const r = await fetch(origin + '/mcp', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer work',
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: call('report', { intent: 'a', report: { op: 'tasks', release: 1, tasks } }),
  })
  const { id, result } = await r.json()
  assert.deepEqual([id, result.isError], [1, true])
  assert.match(result.content[0].text, /too many mistakes/)
})

test('whoever has left before the line gets no place in it', async (t) => {
  const line = turns()
  let entered: Promise<unknown> | undefined
  const server = createServer((req, res) => {
    entered = once(req.socket, 'close').then(() =>
      assert.throws(
        () => line.enter({ person: 'p', connection: 'c' }, res as Parameters<typeof line.enter>[1]),
        /connection is closed/,
      ),
    )
    req.socket.destroy()
  })
  t.after(() => server.close())
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const { port } = server.address() as { port: number }
  await assert.rejects(fetch('http://127.0.0.1:' + port))
  await entered
  assert.equal(line.held.size, 0)
})
