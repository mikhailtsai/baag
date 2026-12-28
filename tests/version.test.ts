import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type RequestListener } from 'node:http'
import test, { type TestContext } from 'node:test'
import { manage, type OwnerCommand } from '../src/manage.ts'
import {
  currentFor,
  fetchVersion,
  reachable,
  readEvery,
  readVersions,
  runningVersion,
  sourceUrl,
  versionManifest,
  type VersionManifest,
} from '../src/version.ts'
import { marksOf, next, releaseState, sendingWait } from '../src/development.ts'
import { uid } from '../src/graph.ts'
import { Store } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { apply, initialize, ref, type Agent } from '../src/workflow.ts'
import { withMark, publish } from './released.ts'

const owner: Agent = { channel: 'web', role: 'owner', name: 'Owner', user: 'o' }
async function serve(t: TestContext, handler: RequestListener) {
  const server = createServer(handler).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return 'http://127.0.0.1:' + address.port
}
function fixture(t: TestContext) {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const p = initialize('Shop', studio(), owner)
  apply(p, { op: 'build', branches: [ref(p.branches[0])], name: 'First', base: 0 }, owner)
  publish(p, p.candidates[0], owner, uid(), Date.now())
  store.save(p)
  let now = Date.now()
  let answer: VersionManifest | undefined
  let reads = 0
  const act = (cmd: OwnerCommand, a = owner) => store.tx(() => manage(store, p, a, cmd, now))
  const running = (isOwner = true) => runningVersion(store, p, isOwner, now)
  return {
    store,
    p,
    act,
    running,
    tick: (ms: number) => (now += ms),
    reads: () => reads,
    set: (url: string | null, revision = running().revision, a = owner) =>
      act({ op: 'versionSource', revision, url }, a),
    async read(value: VersionManifest | undefined) {
      // It names the mark too, unless the test says which one.
      answer = value && withMark(store.read(p.id), value)
      await readVersions(
        store,
        () => now,
        async () => {
          reads++
          if (!answer) throw Error('No answer')
          return answer
        },
      )
    },
  }
}
const url = 'https://shop.example.com/version.json'

test('the running version is what the project reports, never a guess', async (t) => {
  const f = fixture(t)
  assert.equal(f.running().state, 'unset')
  await f.read({ release: 1 })
  assert.equal(f.reads(), 0)
  f.set(url)
  assert.equal(f.running().state, 'waiting')
  await f.read({ release: 1, version: '1.4.2' })
  assert.equal(f.running().state, 'running')
  assert.equal(f.running().current, true)
  await f.read({ release: 1 })
  assert.equal(f.reads(), 1, 'one reading a minute')
  f.tick(readEvery)
  await f.read({ release: 7 })
  assert.equal(f.running().current, false)
  assert.equal(f.running().seen?.version, undefined)
  f.tick(readEvery)
  await f.read({ version: '1.4.2' })
  assert.equal(f.running().current, undefined, 'a version alone is compared with nothing')
  assert.equal(f.store.all('SELECT * FROM delivery_runs').length, 0, 'a reading starts no work')
})
test('a reading counts for less than five minutes and stays visible with its time', async (t) => {
  const f = fixture(t)
  f.set(url)
  await f.read({ release: 1 })
  const { time, mark } = f.running().seen!
  assert.ok(mark)
  f.tick(currentFor - 1)
  await f.read(undefined)
  assert.equal(f.running().state, 'running')
  assert.equal(f.running().failed, true)
  f.tick(1)
  assert.equal(f.running().state, 'unknown')
  assert.equal(f.running().current, undefined)
  assert.deepEqual(f.running().seen, { release: 1, mark, time })
  f.tick(readEvery)
  await f.read({ release: 1 })
  assert.equal(f.running().state, 'running')
  assert.equal(f.running().failed, false)
})
test('only the owner sets the address, and a new one starts without the earlier reading', async (t) => {
  const f = fixture(t)
  assert.throws(() => f.set(url, 0, { ...owner, role: 'editor' }))
  assert.throws(() => f.set(url, 0, { ...owner, channel: 'mcp' }))
  f.set(url)
  assert.equal(f.running(false).url, undefined)
  assert.equal(f.running().url, url)
  assert.throws(() => f.set(null, 0), /changed/)
  await f.read({ release: 1 })
  f.set('https://shop.example.com/other.json')
  assert.equal(f.running().state, 'waiting')
  assert.equal(f.running().seen, undefined)
  f.set(null)
  assert.equal(f.running().state, 'unset')
})
test('saving the address again forgets nothing, and a new address is no new product', async (t) => {
  const f = fixture(t)
  f.set(url)
  assert.equal(f.running().answered, false)
  await f.read({ release: 1, edition: 4 })
  f.set(url)
  assert.deepEqual([f.running().state, f.running().seen?.edition], ['running', 4])
  f.set('https://shop.example.com/other.json')
  await f.read(undefined)
  const { state, seen, answered, failed } = f.running()
  assert.deepEqual([state, seen, answered, failed], ['unknown', undefined, true, true])
  const p = f.store.read(f.p.id)
  p.development![1].blocked = { edition: 1, reason: 'No', author: 'E', time: 1 }
  assert.deepEqual(next(p, f.running()).wait, { reason: 'unread' })
  assert.equal(sendingWait(p, f.running()), 'unread')
  f.set(null)
  assert.deepEqual(next(p, f.running()).wait, { reason: 'unset' })
})
test('an answer without a release does not keep a new project from its first one', async (t) => {
  const f = fixture(t)
  const p = f.store.read(f.p.id)
  p.releases = []
  p.development = {}
  f.set(url)
  await f.read({ version: '7.1' })
  assert.equal(f.running().answered, false)
  // Taken away, or changed for one that is not there yet.
  f.set(null)
  assert.equal(next(p, f.running()).wait, undefined)
  f.set('https://shop.example.com/other.json')
  await f.read(undefined)
  assert.equal(next(p, f.running()).wait, undefined)
  // A release that was named once counts, also if a later answer has none.
  f.tick(readEvery)
  await f.read({ release: 1 })
  f.tick(readEvery)
  await f.read({ version: '7.2' })
  f.set(null)
  assert.deepEqual(next(p, f.running()).wait, { reason: 'unset' })
})
test('an address that is saved again is read at once', async (t) => {
  const f = fixture(t)
  f.set(url)
  let asked = 0
  const read = () =>
    readVersions(
      f.store,
      () => 5000,
      async () => (asked++, { release: 1 }),
    )
  await read()
  await read()
  assert.equal(asked, 1)
  f.set(url)
  await read()
  assert.equal(asked, 2)
})
test('an answer that is older than the release does not make it implemented', async (t) => {
  const f = fixture(t)
  const again = (time: number) => {
    const p = f.store.read(f.p.id)
    p.development![1].sent!.time = time
    delete p.development![1].implemented
    f.store.save(p)
  }
  const state = () => releaseState(f.store.read(f.p.id), 1)
  f.set(url)
  // The owner sends it while the product is still being asked.
  let clock = 1000
  await readVersions(
    f.store,
    () => clock,
    async () => {
      again(1500)
      clock = 2000
      return withMark(f.p, { release: 1 })
    },
  )
  assert.equal(state(), 'development')
  clock += readEvery
  await readVersions(
    f.store,
    () => clock,
    async () => withMark(f.p, { release: 1 }),
  )
  assert.equal(state(), 'implemented')
  // The clock was an hour ahead when the owner sent it.
  again(clock + 3600000)
  clock += readEvery
  await readVersions(
    f.store,
    () => clock,
    async () => withMark(f.p, { release: 1 }),
  )
  assert.equal(state(), 'implemented')
})
test('an address changed during a reading does not receive its answer', async (t) => {
  const f = fixture(t)
  f.set(url)
  await readVersions(f.store, Date.now, async () => {
    f.set('https://shop.example.com/other.json')
    return { release: 1 }
  })
  assert.equal(f.running().state, 'waiting')
})
test('an address with a password, another protocol or a fragment is refused', () => {
  for (const value of [
    'https://user:secret@shop.example.com/version.json',
    'https://user@shop.example.com/version.json',
    'file:///etc/passwd',
    'ftp://shop.example.com/version.json',
    'version.json',
  ])
    assert.equal(sourceUrl.safeParse(value).success, false, value)
  assert.ok(sourceUrl.safeParse('http://shop.internal:8080/version').success)
})
test('a full commit is read, and another value of this field spoils nothing', () => {
  const commit = '3f9c2ab1'.repeat(5)
  assert.deepEqual(versionManifest.parse({ commit: commit.toUpperCase() }), { commit })
  for (const other of ['3f9c2ab', 'main', '', null, 7])
    assert.deepEqual({ ...versionManifest.parse({ release: 7, commit: other }) }.commit, undefined)
  assert.equal(versionManifest.safeParse({ commit: '3f9c2ab' }).success, false)
})
test('the mark is read as it is, and a wrong one spoils the whole answer', () => {
  const mark = uid()
  assert.deepEqual(versionManifest.parse({ release: 2, mark }), { release: 2, mark })
  for (const wrong of ['', ' ', 'a b', ' ' + mark, 'a_b', 'я', 'x'.repeat(81), null, 7, [mark], { mark }])
    assert.equal(
      versionManifest.safeParse({ version: '1', release: 2, commit: 'a'.repeat(40), mark: wrong })
        .success,
      false,
      JSON.stringify(wrong),
    )
  // It says nothing without what it belongs to.
  assert.equal(versionManifest.safeParse({ mark }).success, false)
  assert.equal(versionManifest.safeParse({ mark, edition: 2 }).success, false)
  for (const known of [{ version: '1' }, { release: 1 }, { commit: 'a'.repeat(40) }])
    assert.deepEqual(versionManifest.parse({ ...known, mark }), { ...known, mark })
})
test('the product at its address makes a release implemented only with its mark', async (t) => {
  const f = fixture(t)
  const p = f.store.read(f.p.id)
  delete p.development![1].implemented
  f.store.save(p)
  let body = ''
  const address = (await serve(t, (_, res) => res.end(body))) + '/version.json'
  f.set(address)
  const [mark] = marksOf(p, 1)
  // It reads the way it does every minute, over HTTP.
  const answers = async (file: object) => {
    body = JSON.stringify(file)
    const now = f.tick(readEvery)
    await readVersions(f.store, () => now)
    const { state, current, seen, failed } = f.running()
    return [releaseState(f.store.read(p.id), 1), state, current, seen?.mark, failed]
  }
  assert.deepEqual(await answers({ release: 1 }), ['development', 'running', false, undefined, false])
  assert.deepEqual(await answers({ release: 1, mark: 'other' }), [
    'development',
    'running',
    false,
    'other',
    false,
  ])
  // A failed reading: the last good one stays, and nobody takes this for a release without a mark.
  assert.deepEqual(await answers({ release: 1, mark: 'not a mark' }), [
    'development',
    'running',
    false,
    'other',
    true,
  ])
  assert.deepEqual(await answers({ release: 1, mark }), ['implemented', 'running', true, mark, false])
  // It stays implemented, and the page no longer says that it runs.
  assert.deepEqual(await answers({ release: 1 }), ['implemented', 'running', false, undefined, false])
})
test('a reading that an earlier version has stored without the mark is replaced by the next one', async (t) => {
  const f = fixture(t)
  const p = f.store.read(f.p.id)
  delete p.development![1].implemented
  f.store.save(p)
  f.set(url)
  await f.read({ release: 1, mark: undefined })
  assert.equal(releaseState(f.store.read(p.id), 1), 'development')
  assert.deepEqual([f.running().state, f.running().current], ['running', false])
  f.tick(readEvery)
  await f.read({ release: 1 })
  assert.equal(releaseState(f.store.read(p.id), 1), 'implemented')
  assert.equal(f.running().current, true)
})
test('each row of the table of RV1 has its result, with the reasons why it is not proven', async (t) => {
  const f = fixture(t)
  f.set(url)
  const [mark] = marksOf(f.p, 1)
  const shown = async (seen: VersionManifest | undefined) => {
    f.tick(readEvery)
    await f.read(seen)
    const { state, name, current, unproven, failed } = f.running()
    return [state, name, current, unproven, failed]
  }
  const other = uid()
  const commit = 'a'.repeat(40)
  // The current release is running.
  assert.deepEqual(await shown({ release: 1, mark }), ['running', 'R1', true, undefined, false])
  // One with this number, and it is not proven that it is the current one.
  const missing = ['running', 'R1', false, 'missing', false]
  assert.deepEqual(await shown({ release: 1, mark: undefined }), missing)
  assert.deepEqual(await shown({ release: 1, mark: other }), ['running', 'R1', false, 'unknown', false])
  // Another release or edition, whatever its mark.
  for (const m of [mark, other, undefined]) {
    assert.deepEqual(await shown({ release: 7, mark: m }), ['running', 'R7', false, undefined, false])
    const edition = await shown({ release: 1, edition: 2, mark: m })
    assert.deepEqual(edition, ['running', 'R1.2', false, undefined, false])
  }
  // Without a release there is no comparison.
  for (const seen of [{ version: '1' }, { commit }, { version: '1', mark }])
    assert.deepEqual(await shown(seen), ['running', undefined, undefined, undefined, false])
  // No answer: the last good reading, for as long as it counts.
  await shown({ release: 1, mark: undefined })
  assert.deepEqual(await shown(undefined), ['running', 'R1', false, 'missing', true])
  f.tick(currentFor)
  assert.deepEqual(await shown(undefined), ['unknown', 'R1', undefined, undefined, true])
  // A release from before marks existed has none, so its manifest names none either.
  delete f.p.development![1].sent!.mark
  f.store.save(f.p)
  assert.deepEqual(await shown({ release: 1, mark: undefined }), [
    'running',
    'R1',
    true,
    undefined,
    false,
  ])
  assert.deepEqual(await shown({ release: 1, mark }), ['running', 'R1', false, 'unexpected', false])
})
test('cloud metadata and link-local addresses are never read', async () => {
  for (const address of [
    '169.254.169.254',
    '100.100.100.200',
    '0.0.0.0',
    '224.0.0.1',
    'fe80::1',
    'fd00:ec2::254',
    '::ffff:169.254.169.254',
  ])
    assert.equal(reachable(address), false, address)
  // The studio may live next to the project, so private networks stay allowed.
  for (const address of ['127.0.0.1', '10.0.0.5', '192.168.1.4', '93.184.216.34', 'fd12::5'])
    assert.equal(reachable(address), true, address)
  await assert.rejects(fetchVersion('http://169.254.169.254/latest/meta-data'), /refused/)
  await assert.rejects(fetchVersion('http://[::ffff:a9fe:a9fe]/'), /refused/)
})
test('one plain request without a key reads a small JSON object and follows nothing', async (t) => {
  let redirected = false
  const seen: string[] = []
  const origin = await serve(t, (req, res) => {
    seen.push(req.method!)
    assert.equal(req.headers.authorization, undefined)
    assert.equal(req.headers.cookie, undefined)
    if (req.url === '/good') return res.end('{"version":" 1.4.2 ","release":7,"commit":"3f9c2ab"}')
    if (req.url === '/away') return res.writeHead(302, { location: '/target' }).end()
    if (req.url === '/target') redirected = true
    if (req.url === '/long') return res.end(JSON.stringify({ version: '1', pad: 'x'.repeat(20000) }))
    if (req.url === '/empty') return res.end('{}')
    if (req.url === '/text') return res.end('1.4.2')
    if (req.url === '/slow') return
    res.writeHead(404).end('{"release":7}')
  })
  assert.deepEqual(await fetchVersion(origin + '/good'), {
    version: '1.4.2',
    release: 7,
    commit: undefined,
  })
  for (const path of ['/away', '/long', '/empty', '/text', '/missing'])
    await assert.rejects(fetchVersion(origin + path), path)
  await assert.rejects(fetchVersion(origin + '/slow', 200))
  assert.equal(redirected, false)
  assert.ok(seen.every((m) => m === 'GET'))
})
