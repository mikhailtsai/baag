import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { uid } from '../src/graph.ts'
import { productStates } from '../src/product.ts'
import {
  accept,
  backlog,
  carryOver,
  connectionLimits,
  newsAfter,
  report,
  silentAfter,
} from '../src/progress.ts'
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
      tasks: [
        {
          number: '1',
          title: 'Refunds',
          items: ['refund'],
          state,
          ...(state === 'done' ? { version: 'abc' } : {}),
          ...more,
        },
      ],
    })
  const observe = (a: Agent, result: string, item = 'refund', version = 'abc') =>
    say(a, {
      op: 'observe',
      at: { release: p.releases.length },
      version,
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

test('who worked on an item never confirms it, whatever becomes of the task', () => {
  for (const later of [
    { state: 'dropped' },
    { state: 'done', items: ['step'] },
    { state: 'planned', items: ['step'] },
  ]) {
    const { task, observe, state } = start()
    task('done')
    observe(roam, 'matches')
    task(later.state, later)
    assert.equal(state(), 'own')
    observe(tester, 'matches')
    assert.equal(state(), 'confirmed')
  }
  // Work that was never called done counts as well.
  const { task, observe, state } = start()
  task('working')
  task('dropped')
  observe(roam, 'matches')
  assert.equal(state(), 'own')
})

test('a confirmation is about one version of the product', async () => {
  const { p, task, observe, state, now } = start()
  task('done', { version: 'v1' })
  await wait()
  observe(tester, 'matches', 'refund', 'v1')
  assert.equal(state(), 'confirmed')
  await wait()
  task('done', { version: 'v1' })
  assert.equal(state(), 'confirmed')
  await wait()
  task('done', { version: 'v2' })
  assert.equal(state(), 'done')
  assert.equal(backlog(p, now()).obligations.find((o) => o.id === 'refund')!.statements[0].outdated, true)
  await wait()
  // The check of the earlier version ends late.
  observe(tester, 'matches', 'refund', 'v1')
  assert.equal(state(), 'done')
  await wait()
  observe(tester, 'matches', 'refund', 'v2')
  assert.equal(state(), 'confirmed')
  await wait()
  // Work on something else leaves it alone.
  task('done', { number: '2', items: ['step'], version: 'v3' })
  assert.equal(state(), 'confirmed')
  // The product went back to the version before.
  task('done', { version: 'v1' })
  assert.equal(state(), 'done')
  await wait()
  observe(tester, 'matches', 'refund', 'v1')
  assert.equal(state(), 'confirmed')
})

test('a check of an earlier release does not reach the current one', () => {
  const { p, change, say, state } = start()
  change({ op: 'patch', item: 'goal', fields: { title: 'Other' } })
  for (const result of ['matches', 'differs'])
    assert.throws(
      () =>
        say(tester, {
          op: 'observe',
          at: { release: 1 },
          version: 'abc',
          items: [{ item: 'refund', result, note: 'Late' }],
        }),
      /is the current one/,
    )
  assert.equal(state(), 'free')
  assert.equal(p.observations?.length ?? 0, 0)
})

test('a statement without a connection is shown and confirms nothing', () => {
  const { p, observe, state, now } = start()
  observe(tester, 'matches')
  delete p.observations![0].by
  assert.equal(state(), 'free')
  assert.equal(
    backlog(p, now()).obligations.find((o) => o.id === 'refund')!.statements[0].result,
    'matches',
  )
})

test('event numbers go on after a recovery from an older copy', async () => {
  const { p, task } = start()
  const copy = structuredClone(p)
  task('done')
  const { last } = newsAfter(p, 0)
  await wait()
  accept(
    copy,
    report.parse({
      op: 'tasks',
      release: 1,
      tasks: [{ number: '7', title: 'After', items: ['refund'], state: 'done', version: 'x' }],
    }),
    roam,
  )
  assert.equal(newsAfter(copy, last).events.length, 1)
})

test('what was compared with a draft counts once the owner approves that text', () => {
  const { p, send, release, state } = start()
  const author = { ...worker('Author'), works: undefined, role: 'editor' } as Agent
  send({ op: 'branch', name: 'Next', base: 1 })
  const b = p.branches.at(-1)!
  const at = () => ({ branch: b.id, revision: b.versions.length })
  const compare = (item: string, note: string) =>
    apply(
      p,
      action.parse({
        op: 'observe',
        at: at(),
        version: 'draft-version',
        items: [{ item, result: 'differs', note, places: ['draft.ts'] }],
      }),
      author,
    )
  compare('refund', 'About a text that is dropped again')
  compare('step', 'About a text that is approved')
  assert.deepEqual([state(), state('step')], ['free', 'free'])
  assert.equal(newsAfter(p, 0).events.filter((e) => e.kind === 'differs').length, 0)
  send({ op: 'patch', branch: ref(b), item: 'refund', fields: { text: 'The visit returns.' }, note: 'x' })
  release(b)
  assert.deepEqual([state(), state('step')], ['free', 'differs'])
  assert.ok(!JSON.stringify(backlog(p, Date.now())).includes('dropped again'))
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
        release: 1,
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
  // One more item was added to the same work, and one less is no news.
  task('done', { version: 'def', items: ['refund', 'step'] })
  task('done', { version: 'def' })
  assert.equal(done().length, 3)
  assert.throws(() => task('done', { version: undefined }), /which version/)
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
  const { p, say, send, release, change } = start()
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
  // The rule was rewritten. The same words are a new question.
  change({ op: 'patch', item: 'refund', fields: { text: 'Other terms.' } })
  const again = say(roam, { ...ask, release: p.releases.length })
  assert.notEqual(again.id, q.id)
  assert.deepEqual(say(roam, { ...ask, release: p.releases.length }), again)
})

test('a question about something planned stays open after the release and is not asked twice', () => {
  const { p, say, send, release, change } = start()
  change({ op: 'patch', item: 'refund', fields: { later: true } })
  const ask = () => ({ op: 'ask', release: p.releases.length, item: 'refund', question: 'Who pays?' })
  const q = say(roam, ask())
  const b = p.branches.at(-1)!
  send({ op: 'patch', branch: ref(b), item: 'goal', fields: { title: 'Other' }, note: 'x' })
  release(b)
  assert.equal(newsAfter(p, 0).events.filter((e) => e.kind === 'closed').length, 0)
  const open = () => backlog(p, Date.now()).questions
  assert.deepEqual(
    open().map(({ id, branch }) => [id, branch]),
    [[q.id, undefined]],
  )
  assert.deepEqual(say(roam, ask()), { id: q.id })
  // Two branches carry it. It is still one question.
  send({ op: 'branch', name: 'A', base: 3 })
  send({ op: 'branch', name: 'B', base: 3 })
  assert.equal(open().length, 1)
  const last = p.branches.at(-1)!
  send({ op: 'answer', branch: ref(last), question: q.id, answer: 'The studio.' })
  assert.equal(open()[0].answer, 'The studio.')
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
  // Nor does it take anything out of the product.
  const other = start()
  other.task('done')
  await wait()
  other.change({ op: 'patch', item: 'refund', fields: { later: true } })
  await wait()
  other.observe(tester, 'gone')
  assert.equal(other.state(), undefined)
  other.p.distrusted = { Tester: Date.now() }
  assert.equal(other.state(), 'remove')
})

test('a comparison leaves the statements of others and of releases alone', async () => {
  const { p, send, observe, state, task } = start()
  // From before connections had names.
  p.observations = [
    {
      item: 'refund',
      at: { release: 1 },
      result: 'differs',
      version: 'old',
      note: 'No refund',
      author: 'Owner · MCP',
      time: Date.now(),
    },
  ]
  await wait()
  observe(roam, 'unknown')
  assert.equal(state(), 'differs')
  observe(tester, 'matches')
  assert.equal(state(), 'confirmed')
  // The same text in a draft is another statement.
  const author: Agent = { ...owner, channel: 'mcp', connection: 'Author', label: 'Author' }
  const said = (at: object, result: string) =>
    apply(
      p,
      action.parse({ op: 'observe', at, version: 'abc', items: [{ item: 'refund', result }] }),
      author,
    )
  p.observations = []
  said({ release: 1 }, 'matches')
  send({ op: 'branch', name: 'Draft', base: 1 })
  said({ branch: p.branches.at(-1)!.id, revision: 1 }, 'matches')
  assert.equal(state(), 'confirmed')
  // The same result again leaves the check of a newer version alone.
  p.observations = []
  task('done')
  await wait()
  observe(tester, 'matches', 'refund', 'newer')
  assert.equal(state(), 'confirmed')
  await wait()
  task('done')
  assert.equal(state(), 'confirmed')
})

test('nobody reports about an imported release before the owner approves one here', () => {
  const { p, task } = start()
  p.releases[0].imported = true
  assert.throws(() => task('done'), /came from another installation/)
  delete p.releases[0].imported
  task('done')
})

test('one connection has limits, and what matters stays', () => {
  const { p, say, task, state, observe } = start()
  const limits = { ...connectionLimits }
  try {
    connectionLimits.items = 5
    connectionLimits.log = 3
    for (let i = 0; i < 20; i++) task(i % 2 ? 'working' : 'planned', { title: 'T' + i })
    assert.ok(p.tasks![0].reports.length <= 5)
    assert.equal(p.events.filter((e) => e.actor === 'Owner · Roam').length, 3)
    task('dropped')
    observe(roam, 'matches')
    assert.equal(state(), 'own')
    const many = (n: number) => () =>
      say(roam, {
        op: 'tasks',
        release: 1,
        tasks: Array.from({ length: n }, (_, i) => ({
          number: 'n' + i,
          title: 'x',
          items: ['refund'],
          state: 'planned',
        })),
      })
    assert.throws(many(9), /as much as BAAG keeps/)
  } finally {
    Object.assign(connectionLimits, limits)
  }
  const wide = { title: 'x', items: Array.from({ length: 500 }, (_, i) => 'i' + i), state: 'planned' }
  const tasks = Array.from({ length: 11 }, (_, i) => ({ ...wide, number: 'w' + i }))
  assert.throws(() => report.parse({ op: 'tasks', release: 1, tasks }), /up to 5000 items/)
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
  // The owner's own questions, which the release left open or closed.
  p.releases[0].questions = [
    { id: uid(), item: 'refund', author: 'Owner', body: 'hidden-question' },
    { id: uid(), item: 'refund', author: 'Owner', body: 'hidden-closed', answer: 'hidden-answer' },
  ]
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
  // What was compared with a draft, and what the owner was asked, leave no trace in
  // any answer.
  await author.call('prepare', {
    intent: 'draft',
    change: {
      op: 'observe',
      at: { branch: draft, revision: 1 },
      version: 'hidden-version',
      items: [{ item: 'refund', result: 'differs', note: 'hidden-note', places: ['hidden-place'] }],
    },
  })
  assert.ok((await author.raw('product')).text.includes('hidden-note'))
  for (const [name, args] of [
    ['backlog', {}],
    ['backlog', { item: 'refund' }],
    ['events', {}],
    ['read_spec', {}],
    ['read_spec', { item: 'refund' }],
    ['read_spec', { items: ['refund'] }],
    ['read_spec', { query: 'refund' }],
    ['product', {}],
    ['product', { state: 'differs' }],
  ] as [string, Record<string, unknown>][])
    assert.ok(!(await work.raw(name, args)).text.includes('hidden'), name)
  const file = (query: string) =>
    fetch(f.origin + '/mcp?' + query, { headers: { Authorization: 'Bearer ' + work.token } })
  const whole = await (await file('release=1')).text()
  assert.equal(JSON.parse(whole).graph.length, studio().length)
  assert.ok(!whole.includes('hidden'))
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
  // After a restore the owner allows each connection again.
  const restored = f.store.read(id)
  carryOver(restored, undefined, Date.now())
  f.store.save(restored)
  assert.equal((await author.call('backlog', { item: 'refund' })).state, 'done')
  const page = await (
    await fetch(f.origin + '/api/projects/' + id + '/progress', { headers: { Cookie: cookie } })
  ).json()
  const waiting = page.suspended as { id: string; label: string }[]
  assert.deepEqual(waiting.map((c) => c.label).sort(), ['Author', 'Roam'])
  await author.call('prepare', { intent: 'again', change: matches })
  assert.equal((await author.call('backlog', { item: 'refund' })).state, 'done')
  await web('projects/' + id + '/tasks', { allow: 'nobody' }, 404)
  await web('projects/' + id + '/tasks', { allow: waiting.find((c) => c.label === 'Author')!.id })
  await wait()
  await author.call('prepare', { intent: 'allowed', change: matches })
  assert.equal((await author.call('backlog', { item: 'refund' })).state, 'confirmed')
  // A new key with the same name goes on with the tasks.
  const renewed = await connect('work', 'Roam')
  tasks.tasks[0].state = 'working'
  await renewed.call('report', { intent: 'five', report: tasks })

  const events = (after: number, token = work.token) =>
    fetch(f.origin + '/api/events?after=' + after, { headers: { Authorization: 'Bearer ' + token } })
  const seen = await (await events(0)).json()
  assert.ok(!JSON.stringify(seen).includes('hidden'))
  assert.deepEqual(
    [seen.release, seen.events.map((e: { kind: string }) => e.kind)],
    [1, ['release', 'done']],
  )
  assert.deepEqual((await (await events(seen.last)).json()).events, [])
  assert.equal((await events(0, 'wrong')).status, 401)

  process.env.BAAG_BLOCKED_OUTPUT = 'marker-of-a-secret'
  t.after(() => delete process.env.BAAG_BLOCKED_OUTPUT)
  const ask = { op: 'ask', release: 1, item: 'refund', question: 'Is marker-of-a-secret right?' }
  assert.match((await work.raw('report', { intent: 'six', report: ask })).text, /not stored/)
  assert.ok(!JSON.stringify(f.store.db.prepare('SELECT * FROM receipts').all()).includes('marker-of-a'))

  // One call at a time, and only so many.
  const post = (body: unknown) =>
    fetch(f.origin + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + work.token,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(body),
    })
  const one = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'report', arguments: {} } }
  assert.equal((await post([one, one])).status, 400)
  let last = 200
  for (let i = 0; i < 61 && last === 200; i++) last = (await post(one)).status
  assert.equal(last, 429)
  assert.equal((await post({ ...one, params: { name: 'backlog', arguments: {} } })).status, 200)

  const by = f.store.read(id).tasks![0].by
  await web('projects/' + id + '/tasks', { drop: by }, 409)
  const keys = f.store.all<{ id: string }>("SELECT substr(token,1,16) AS id FROM keys WHERE label='Roam'")
  // A connection can be closed in a full project too, for example when it filled it.
  const room = f.store.projectBytes
  f.store.projectBytes = 1
  await web('projects/' + id + '/connect', { op: 'key', scope: 'read', label: 'Any' }, 413)
  await web('projects/' + id + '/connect', { op: 'revoke', key: keys[0].id, compromised: true })
  f.store.projectBytes = room
  // Both keys of this connection are closed.
  assert.deepEqual([(await events(0)).status, (await events(0, renewed.token)).status], [401, 401])
  // The key expired or the password was reset. Its connection can still be closed.
  const now = f.store.read(id)
  delete now.distrusted
  f.store.save(now)
  await web('projects/' + id + '/tasks', { compromised: by })
  assert.ok(f.store.read(id).distrusted![by])
  await web('projects/' + id + '/tasks', { compromised: 'unknown' }, 404)
  await web('projects/' + id + '/tasks', { drop: by })
  assert.equal(backlog(f.store.read(id), Date.now()).tasks[0].state, 'dropped')
})
