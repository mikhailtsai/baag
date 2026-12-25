import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { uid } from '../src/graph.ts'
import { productStates } from '../src/product.ts'
import { accept, backlog, newsAfter, report, silentAfter } from '../src/progress.ts'
import { studio } from '../src/studio.ts'
import {
  action,
  apply,
  head,
  initialize,
  publish,
  ref,
  releaseGraph,
  type Agent,
} from '../src/workflow.ts'
import { fixture } from './fixture.ts'

const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
const worker = (label: string): Agent => ({
  user: 'u',
  name: 'Owner',
  role: 'viewer',
  channel: 'mcp',
  works: true,
  connection: label,
  label,
})
const roam = worker('Roam')
const tester = worker('Tester')
const start = () => {
  const p = initialize('Test', studio(), owner, 'en')
  const send = (x: object) => apply(p, action.parse(x), owner)
  const release = (b = p.branches.at(-1)!) => {
    send({ op: 'build', name: 'V', base: p.releases.length, branches: [ref(b)] })
    publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
  }
  const change = (x: object) => {
    send({ op: 'branch', name: 'Next', base: p.releases.length })
    const b = p.branches.at(-1)!
    send({ branch: ref(b), note: 'Edit', ...x })
    release(b)
  }
  // Later than everything before, because statements are compared by time.
  let clock = Date.now()
  const say = (a: Agent, x: object) => accept(p, report.parse(x), a, ++clock)
  const task = (state: string, more: object = {}, a = roam) =>
    say(a, {
      op: 'tasks',
      release: p.releases.length,
      tasks: [{ number: '1', title: 'Refunds', items: ['refund'], state, ...more }],
    })
  const observe = (a: Agent, result: string, item = 'refund') =>
    say(a, {
      op: 'observe',
      at: { release: p.releases.length },
      version: 'abc',
      items: [{ item, result, ...(result === 'differs' ? { note: 'No refund' } : {}) }],
    })
  const now = () => clock
  const state = (id = 'refund') => backlog(p, clock).obligations.find((o) => o.id === id)?.state
  release()
  return { p, send, release, change, say, task, observe, state, now }
}
const wait = () => new Promise((done) => setTimeout(done, 3))

test('an obligation has the state that rule BK1 gives', () => {
  const { task, observe, state } = start()
  assert.equal(state(), 'free')
  task('planned')
  assert.equal(state(), 'open')
  task('done', { version: 'abc' })
  assert.equal(state(), 'done')
  observe(roam, 'matches')
  assert.equal(state(), 'own')
  observe(tester, 'matches')
  assert.equal(state(), 'confirmed')
  // The author repeats it. The confirmation of the tester stays.
  observe(roam, 'matches')
  assert.equal(state(), 'confirmed')
  observe(tester, 'differs')
  assert.equal(state(), 'differs')
  // A match of the author after the difference is again only their own.
  observe(roam, 'matches')
  assert.equal(state(), 'own')
  observe(tester, 'unknown')
  observe(roam, 'unknown')
  assert.equal(state(), 'done')
  task('dropped')
  assert.equal(state(), 'free')
})

test('finished work is news once for each version', () => {
  const { p, task } = start()
  const done = () => newsAfter(p, 0).events.filter((e) => e.kind === 'done')
  task('working')
  assert.equal(done().length, 0)
  task('done', { version: 'abc' })
  task('done', { version: 'abc' })
  assert.deepEqual(
    done().map(({ time: _, num: __, ...e }) => e),
    [
      {
        kind: 'done',
        task: '1',
        by: 'Roam',
        items: ['refund'],
        version: 'abc',
        author: 'Owner · Roam',
      },
    ],
  )
  task('done', { version: 'def' })
  assert.equal(done().length, 2)
})

test('one open task keeps an obligation open, and everything has to be confirmed', () => {
  const { p, say, task, observe, state, now } = start()
  task('done')
  say(roam, {
    op: 'tasks',
    release: 1,
    tasks: [{ number: '2', title: 'More', items: ['refund'], state: 'working' }],
  })
  assert.equal(state(), 'open')
  const all = backlog(p, now())
  assert.equal(all.confirmed, false)
  assert.ok(all.obligations.every((o) => !['goal', 'example', 'actor'].includes(o.kind)))
  for (const o of all.obligations) observe(tester, 'matches', o.id)
  assert.equal(backlog(p, now()).confirmed, true)
})

test('a task without news is marked after exactly 24 hours and stays open', () => {
  const { p, task, now } = start()
  task('working')
  const silent = (ms: number) => backlog(p, now() + ms).tasks[0].silent
  assert.equal(silent(silentAfter - 1), undefined)
  assert.equal(silent(silentAfter), true)
  assert.equal(backlog(p, now() + silentAfter).tasks[0].state, 'working')
})

test('a release opens again what it changes and leaves the rest', () => {
  const { p, change, task, state, now } = start()
  task('done')
  const seen = () => backlog(p, now()).tasks[0].items[0].now
  change({ op: 'patch', item: 'goal', fields: { title: 'Other' } })
  assert.deepEqual([state(), seen()], ['done', 'same'])
  change({ op: 'patch', item: 'refund', fields: { text: 'The visit returns.' } })
  assert.deepEqual([state(), seen()], ['free', 'look'])
  assert.throws(
    () => accept(p, report.parse({ op: 'ask', release: 1, item: 'refund', question: 'Why?' }), roam),
    /is the current one/,
  )
  task('working')
  assert.deepEqual([state(), seen()], ['open', 'same'])
})

test('something that was made and is not wanted stays until the product no longer does it', async () => {
  const { p, change, task, observe, state, now } = start()
  task('done')
  observe(tester, 'matches')
  await wait()
  // Planned again: the product should not do it now.
  change({ op: 'patch', item: 'refund', fields: { later: true } })
  assert.equal(state(), 'remove')
  assert.equal(backlog(p, now()).tasks[0].items[0].now, 'remove')
  assert.throws(() => observe(tester, 'gone', 'step'), /left the current release/)
  await wait()
  observe(tester, 'gone')
  assert.equal(state(), undefined)
  await wait()
  // It returns with the same text and has to be made again.
  change({ op: 'patch', item: 'refund', clear: ['later'] })
  assert.equal(state(), 'free')
  assert.equal(productStates(p, releaseGraph(p)).has('refund'), false)
})

test('a connection reports only its own tasks and about items of the release', () => {
  const { p, task } = start()
  task('working')
  assert.throws(() => task('done', {}, tester), /Another connection/)
  assert.throws(() => task('done', { items: ['missing'] }), /Nothing to do/)
  assert.throws(() => task('done', { items: ['goal'] }), /Nothing to do/)
  assert.throws(() => task('waiting'), /waits for/)
  assert.throws(() => task('working', { link: 'javascript:alert(1)' }))
  assert.equal(p.tasks!.length, 1)
  assert.equal(p.tasks![0].reports.length, 1)
})

test('a question from work reaches the owner, and the answer comes back as an event', () => {
  const { p, say, send, release } = start()
  const ask = { op: 'ask', release: 1, item: 'refund', question: 'What if the class was moved?' }
  const before = newsAfter(p, 0).last
  const q = say(roam, ask)
  assert.deepEqual(say(roam, ask), q)
  assert.equal(p.branches.filter((b) => b.state === 'open').length, 1)
  assert.equal(p.releases.length, 1)
  const b = p.branches.at(-1)!
  send({ op: 'answer', branch: ref(b), question: q.id, answer: 'The visit returns.' })
  send({ op: 'patch', branch: ref(b), item: 'step', fields: { text: 'Return it.' }, note: 'Rule' })
  assert.equal(head(b).questions[0].answer, 'The visit returns.')
  release(b)
  const { events, last } = newsAfter(p, before)
  assert.deepEqual(
    events.map((e) => e.kind),
    ['answer', 'release', 'closed'],
  )
  assert.deepEqual(newsAfter(p, before).events, events)
  assert.deepEqual(newsAfter(p, last).events, [])
})

test('what a compromised connection confirmed goes back to the backlog', async () => {
  const { p, observe, state, now } = start()
  observe(tester, 'matches')
  observe(tester, 'matches', 'step')
  observe(roam, 'matches', 'step')
  await wait()
  p.distrusted = { Tester: Date.now() }
  assert.deepEqual([state(), state('step')], ['free', 'confirmed'])
  const kept = backlog(p, now()).obligations.find((o) => o.id === 'refund')!.statements
  assert.equal(kept[0].distrusted, true)
  await wait()
  // A new key with this name starts with a clean record.
  observe(tester, 'matches')
  assert.equal(state(), 'confirmed')
})

test('a key for work reads releases, reports and cannot touch a draft', async (t) => {
  const f = await fixture(false)
  t.after(f.close)
  let cookie = ''
  const web = async (path: string, body: unknown, status = 200) => {
    const r = await fetch(f.origin + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: f.origin, Cookie: cookie },
      body: JSON.stringify(body),
    })
    assert.equal(r.status, status, await r.clone().text())
    if (r.headers.has('Set-Cookie')) cookie = r.headers.getSetCookie()[0].split(';')[0]
    return r.json()
  }
  await web('login', { name: 'user', password: uid() })
  const { id } = await web('projects', { name: 'Test', graph: studio() })
  const p = f.store.read(id)
  const b = p.branches[0]
  apply(p, { op: 'build', name: 'V', base: 0, branches: [ref(b)] }, owner)
  publish(p, p.candidates[0], owner, uid(), Date.now())
  apply(p, { op: 'branch', name: 'Draft', base: 1 }, owner)
  f.store.save(p)
  const connect = async (scope: string, label: string) => {
    const { token } = await web('projects/' + id + '/connect', { op: 'key', scope, label })
    const c = new Client({ name: 'test', version: '1' })
    t.after(() => c.close())
    await c.connect(
      new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
        requestInit: { headers: { authorization: 'Bearer ' + token } },
      }),
    )
    const raw = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await c.callTool({ name, arguments: args })
      return { failed: !!r.isError, text: (r.content as { text: string }[])[0].text }
    }
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await raw(name, args)
      assert.ok(!r.failed, r.text)
      return JSON.parse(r.text)
    }
    const tools = (await c.listTools()).tools.map((x) => x.name).sort()
    return { token, raw, call, tools }
  }
  const work = await connect('work', 'Roam')
  assert.deepEqual(work.tools, ['backlog', 'events', 'product', 'read_spec', 'report', 'requirements'])
  const author = await connect('write', 'Author')
  assert.ok(author.tools.includes('backlog') && !author.tools.includes('report'))
  assert.equal((await work.call('read_spec', { item: 'refund' })).item.id, 'refund')
  const draft = p.branches.at(-1)!.id
  for (const [name, args] of [
    ['read_spec', { branch: draft }],
    ['product', { branch: draft }],
    ['read_spec', { candidate: p.candidates[0].id }],
  ] as const)
    assert.match((await work.raw(name, args)).text, /releases only/)
  const file = (query: string) =>
    fetch(f.origin + '/mcp?' + query, { headers: { Authorization: 'Bearer ' + work.token } })
  assert.equal((await (await file('release=1')).json()).graph.length, studio().length)
  assert.equal((await file('branch=' + draft + '&revision=1')).status, 403)
  const all = await work.call('backlog', { limit: 1 })
  assert.equal(all.totals.confirmed, 0)
  const rest = await work.call('backlog', { ...all.next, limit: 200 })
  assert.equal(1 + rest.items.length, all.totals.free)
  const tasks = {
    op: 'tasks',
    release: 1,
    tasks: [{ number: 'R-1', title: 'Refunds', items: ['refund'], state: 'done', version: 'abc' }],
  }
  const first = await work.call('report', { intent: 'one', report: tasks })
  assert.equal(first.totals.done, 1)
  assert.deepEqual(await work.call('report', { intent: 'one', report: tasks }), first)
  assert.equal(f.store.read(id).tasks![0].reports.length, 1)
  const matches = {
    op: 'observe',
    at: { release: 1 },
    version: 'abc',
    items: [{ item: 'refund', result: 'matches' }],
  }
  await work.call('report', { intent: 'two', report: matches })
  assert.equal((await work.call('backlog', { item: 'refund' })).state, 'own')
  const inDraft = { ...matches, at: { branch: draft, revision: 1 } }
  assert.ok((await work.raw('report', { intent: 'three', report: inDraft })).failed)
  // The author of the specification is another connection of the same person.
  await author.call('prepare', { intent: 'four', change: matches })
  assert.equal((await author.call('backlog', { item: 'refund' })).state, 'confirmed')
  // A new key with the same name goes on with the tasks.
  const renewed = await connect('work', 'Roam')
  tasks.tasks[0].state = 'working'
  await renewed.call('report', { intent: 'five', report: tasks })

  const events = (after: number, token = work.token) =>
    fetch(f.origin + '/api/events?after=' + after, { headers: { Authorization: 'Bearer ' + token } })
  const seen = await (await events(0)).json()
  assert.deepEqual([seen.release, seen.events[0].kind, seen.last], [1, 'release', 2])
  assert.deepEqual((await (await events(2)).json()).events, [])
  assert.equal((await events(0, 'wrong')).status, 401)

  process.env.BAAG_BLOCKED_OUTPUT = 'marker-of-a-secret'
  t.after(() => delete process.env.BAAG_BLOCKED_OUTPUT)
  const ask = { op: 'ask', release: 1, item: 'refund', question: 'Is marker-of-a-secret right?' }
  assert.match((await work.raw('report', { intent: 'six', report: ask })).text, /not stored/)
  assert.ok(!JSON.stringify(f.store.db.prepare('SELECT * FROM receipts').all()).includes('marker-of-a'))

  const by = f.store.read(id).tasks![0].by
  await web('projects/' + id + '/tasks', { drop: by }, 409)
  const keys = f.store.all<{ id: string }>("SELECT substr(token,1,16) AS id FROM keys WHERE label='Roam'")
  await web('projects/' + id + '/connect', { op: 'revoke', key: keys[0].id, compromised: true })
  // Both keys of this connection are closed.
  assert.deepEqual([(await events(0)).status, (await events(0, renewed.token)).status], [401, 401])
  await web('projects/' + id + '/tasks', { drop: by })
  assert.equal(backlog(f.store.read(id), Date.now()).tasks[0].state, 'dropped')
})
