import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { uid } from '../src/graph.ts'
import { historyFile, importHistory } from '../src/transfer.ts'
import { openReview, reviewReport, reviewsOf, withoutFindings } from '../src/spec-review.ts'
import { studio } from '../src/studio.ts'
import { ref } from '../src/workflow.ts'
import { fixture } from './fixture.ts'
import { builtIn } from './released.ts'

const finding = (more: object = {}) => ({
  level: 'serious',
  kind: 'contradiction',
  title: 'Two rules cannot both hold',
  items: ['refund', 'nowhere'],
  quotes: [{ from: 'refund', text: 'Refund' }],
  what: 'One rule keeps every visit, the other one only the last 100.',
  leadsTo: 'The release would be blocked.',
  proposal: 'Decide which one counts.',
  ...more,
})
const found = (review: string, more: object = {}) => ({
  op: 'report',
  review,
  model: 'Reader 1',
  summary: 'One thing to correct first.',
  findings: [finding({ level: 'small', title: 'A long text', items: ['step'] }), finding()],
  unread: ['docs/large.md'],
  ...more,
})

async function team(t: TestContext) {
  const f = await fixture(true)
  t.after(f.close)
  const password = uid()
  const visitor = () => {
    let cookie = ''
    return async (path: string, body?: unknown, status = 200) => {
      const r = await fetch(f.origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', Origin: f.origin, Cookie: cookie },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      const text = await r.text()
      assert.equal(r.status, status, text)
      if (r.headers.has('Set-Cookie')) cookie = r.headers.getSetCookie()[0].split(';')[0]
      return JSON.parse(text)
    }
  }
  const web = visitor()
  await web('login', { name: 'owner', password })
  const { id } = await web('projects', { name: 'Test', graph: studio(), language: 'en' })
  const on = 'projects/' + id + '/'
  const project = () => f.store.read(id)
  const change = (cmd: object) => web(on + 'change', { intent: uid(), cmd })
  const edit = (item = 'refund', text = 'Refund ' + uid()) =>
    change({
      op: 'patch',
      branch: ref(project().branches.at(-1)!),
      item,
      fields: { text },
      note: 'Edit',
    })
  const build = async () =>
    (
      await change({
        op: 'build',
        name: 'V',
        base: project().releases.length,
        branches: [ref(project().branches.at(-1)!)],
      })
    ).id as string
  const approve = async (candidate: string) => {
    const asked = { candidate, review: 1, intent: uid() }
    const { code } = await web(on + 'confirm', asked)
    return web(on + 'publish', { ...asked, code, password })
  }
  const ask = (request: object, status?: number) =>
    web(on + 'reviews', { intent: uid(), request }, status)
  const send = (more: object = {}, status?: number) => {
    const b = project().branches.at(-1)!
    return ask({ op: 'send', branch: b.id, revision: b.versions.length, ...more }, status)
  }
  const connect = async (scope: string) => {
    const { token } = await web(on + 'connect', { op: 'key', scope, label: scope })
    const headers = { authorization: 'Bearer ' + token }
    const c = new Client({ name: 'test', version: '1' })
    t.after(() => c.close())
    await c.connect(
      new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), { requestInit: { headers } }),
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
    const report = (report: object, intent: string = uid()) => raw('review_report', { intent, report })
    const file = async (query: string) => {
      const r = await fetch(f.origin + '/mcp?' + query, { headers })
      return { status: r.status, body: await r.json() }
    }
    const tools = (await c.listTools()).tools.map((x) => x.name)
    return { raw, call, report, file, tools }
  }
  const invite = async (role: string) => {
    const { token } = await web(on + 'connect', { op: 'invite', name: role, role })
    const other = visitor()
    await other('login', { name: role, password: uid(), invite: token })
    return other
  }
  return { ...f, id, on, web, project, change, edit, build, approve, ask, send, connect, invite }
}

test('the owner sends a draft, the executor reads exactly this version, and agents read the report', async (t) => {
  const f = await team(t)
  const work = await f.connect('work')
  const author = await f.connect('write')
  const reader = await f.connect('read')
  assert.ok(work.tools.includes('review_request') && !work.tools.includes('read_review'))
  for (const c of [author, reader])
    assert.ok(c.tools.includes('read_review') && !c.tools.includes('review_request'))
  assert.equal((await work.call('review_request')).request, null)

  await f.edit()
  const branch = f.project().branches[0].id
  const { review } = await f.send({ note: 'Look at the refund.' })
  // Nothing of the version itself is in the short answer.
  const asked = await work.call('review_request')
  assert.deepEqual(
    [asked.request.review, asked.request.branch, asked.request.revision, asked.request.note],
    [review, branch, 2, 'Look at the refund.'],
  )
  assert.equal(new URL(asked.file).search, '?review=' + review)
  const { status, body } = await work.file('review=' + review)
  assert.equal(status, 200)
  assert.deepEqual(body.graph, f.project().branches[0].versions[1].graph)
  assert.deepEqual([body.implemented, body.base, body.unbuilt], [null, null, []])
  // There is no release yet, so all of it is new.
  assert.deepEqual(
    body.changed.map((c: { id: string; change: string }) => [c.id, c.change]),
    body.graph.map((n: { id: string }) => [n.id, 'added']),
  )

  assert.ok(!(await work.report({ op: 'take', review })).failed)
  const seen = await reader.call('read_review', { branch })
  assert.deepEqual([seen.report, seen.reviews[0].state], [null, 'underway'])
  const intent = uid()
  assert.ok(!(await work.report(found(review), intent)).failed)
  // A lost answer, also after a restart of the executor.
  assert.ok(!(await work.report(found(review), intent)).failed)
  assert.ok(!(await work.report(found(review))).failed)
  assert.match((await work.report(found(review, { summary: 'Other' }))).text, /another report/)
  assert.match((await work.report({ op: 'take', review })).text, /another report/)
  assert.equal((await work.call('review_request')).request, null)
  assert.equal((await work.file('review=' + review)).status, 404)

  for (const c of [author, reader]) {
    const { report, findings, total, next } = await c.call('read_review', { branch, limit: 1 })
    assert.deepEqual(
      [report.state, report.model, report.outOfDate, total],
      ['reported', 'Reader 1', false, 2],
    )
    assert.deepEqual(report.unread, ['docs/large.md'])
    assert.equal(findings[0].level, 'serious')
    assert.deepEqual(findings[0].items, [
      {
        id: 'refund',
        title: f.project().branches[0].versions[1].graph.find((n) => n.id === 'refund')!.title,
        kind: 'rule',
      },
      { id: 'nowhere', unknown: true },
    ])
    const last = await c.call('read_review', next)
    assert.deepEqual([last.findings[0].title, last.next], ['A long text', undefined])
    assert.equal((await c.call('versions')).lastReview.review, review)
    const { executorReview } = await c.call('review', { branch, revision: 2 })
    assert.deepEqual(executorReview.counts, { serious: 1, medium: 0, small: 1 })
    assert.ok((await c.report(found(review))).failed)
  }

  // After an edit the report stays and says what has changed.
  await f.edit()
  const { report, findings } = await author.call('read_review', { branch })
  assert.equal(report.outOfDate, true)
  assert.equal(findings[0].items[0].since, 'changed')
  assert.equal(findings[1].items[0].since, undefined)
})

test('a connection for work learns nothing about any other draft', async (t) => {
  const f = await team(t)
  const work = await f.connect('work')
  const first = f.project().branches[0]
  await f.edit()
  const { review } = await f.send()
  await f.change({ op: 'branch', name: 'Secret plan', base: 0 })
  const other = first.id
  const missing = await work.file('review=nothing')
  const refused = await work.file('branch=' + other + '&revision=1')
  assert.deepEqual(refused, await work.file('branch=nothing&revision=1'))
  assert.equal(refused.status, 403)
  const known = await work.raw('read_spec', { branch: other, revision: 1 })
  assert.deepEqual(known, await work.raw('read_spec', { branch: 'nothing', revision: 1 }))
  assert.ok(known.failed)
  // One that was withdrawn looks like one that was never there.
  await f.ask({ op: 'withdraw', review })
  assert.deepEqual(await work.file('review=' + review), missing)
  assert.equal(missing.status, 404)
  assert.match((await work.report({ op: 'take', review })).text, /withdrawn/)
  assert.match((await work.report(found(review))).text, /withdrawn/)
  assert.match((await work.report(found('nothing'))).text, /no such request/)
  assert.equal(f.project().specReviews!.length, 1)
  // Only the executor loads it by the request.
  const { review: next } = await f.ask({ op: 'send', branch: other, revision: 2 })
  assert.equal((await (await f.connect('read')).file('review=' + next)).status, 403)
})

test('only the owner in the studio sends a version, and only the one that they see', async (t) => {
  const f = await team(t)
  const branch = f.project().branches[0].id
  const editor = await f.invite('editor')
  const viewer = await f.invite('viewer')
  const request = { op: 'send', branch, revision: 1 }
  for (const person of [editor, viewer]) await person(f.on + 'reviews', { intent: uid(), request }, 403)
  await f.edit()
  assert.match((await f.ask(request, 409)).error, /edited meanwhile/)
  assert.equal(f.project().specReviews, undefined)

  const { review } = await f.send()
  assert.equal((await f.send()).review, review)
  assert.equal(f.project().specReviews!.length, 1)
  // A candidate with the same text shows the review of its branch as its own.
  const candidate = await f.build()
  const about = async (query: string, who = f.web) => who(f.on + 'reviews?' + query)
  assert.equal((await about('candidate=' + candidate, viewer)).reviews[0].review, review)
  const { review: second } = await f.ask({ op: 'send', candidate })
  const all = await about('branch=' + branch, viewer)
  assert.deepEqual(
    all.reviews.map((r: { review: string; state: string }) => [r.review, r.state]),
    [
      [second, 'waiting'],
      [review, 'withdrawn'],
    ],
  )
  assert.equal(all.open.review, second)
  await viewer(f.on + 'reviews', { intent: uid(), request: { op: 'withdraw', review: second } }, 403)
  await f.ask({ op: 'withdraw', review: second })
  await f.ask({ op: 'withdraw', review: second })
  // With other text it is a version of its own.
  await f.edit()
  const later = await f.build()
  assert.deepEqual((await about('candidate=' + later)).reviews, [])
})

test('a review holds nothing, and it comes while a release is built', async (t) => {
  const f = await team(t)
  const work = await f.connect('work')
  await f.change({ op: 'strict', previous: false, enabled: true })
  await f.change({ op: 'strict', previous: true, enabled: false })
  const candidate = await f.build()
  const { review } = await f.ask({ op: 'send', candidate })
  await work.report(found(review))
  await f.approve(candidate)
  assert.equal((await work.call('development')).state, 'development')

  await f.change({ op: 'branch', name: 'Next', base: 1 })
  await f.edit()
  const { review: next } = await f.send()
  const { body } = await work.file('review=' + next)
  // Nothing is implemented, so there is no code to compare with.
  assert.equal(body.implemented, null)
  assert.equal(body.base, 'R1')
  assert.deepEqual(body.changed.length, 1)
  assert.equal(body.unbuilt.length, studio().filter((n) => !n.later).length)
  await work.report({ op: 'fail', review: next, reason: 'No key' })
  const { review: again } = await f.send()
  await work.report(found(again))
  const at = f.project().branches.at(-1)!.id
  const { report } = await f.web(f.on + 'reviews?branch=' + at)
  assert.equal(report.findings[0].items[0].change, 'changed')
  await f.edit()
  await work.report({ op: 'fail', review: (await f.send()).review, reason: 'No key' })
  const { reviews } = await f.web(f.on + 'reviews?branch=' + f.project().branches.at(-1)!.id)
  assert.deepEqual([reviews[0].state, reviews[0].reason], ['failed', 'No key'])
  assert.equal((await work.call('development')).state, 'development')

  builtIn(f.store, f.id)
  const { review: third } = await f.send()
  const { body: now } = await work.file('review=' + third)
  assert.deepEqual([now.implemented.release, now.implemented.edition, now.unbuilt], [1, 1, []])
  assert.equal(now.implemented.marks.length, 1)
})

test('a report has a limit, stays out of other pages and does not go along with a transfer', async (t) => {
  const f = await team(t)
  const work = await f.connect('work')
  const { review } = await f.send()
  const many = Array.from({ length: 200 }, () => finding({ what: 'x'.repeat(3000) }))
  assert.match((await work.report(found(review, { findings: many }))).text, /512 KiB/)
  assert.ok((await work.report(found(review, { findings: [...many, finding()] }))).failed)
  assert.equal(openReview(f.project())!.id, review)
  process.env.BAAG_BLOCKED_OUTPUT = 'very-secret'
  t.after(() => delete process.env.BAAG_BLOCKED_OUTPUT)
  assert.match((await work.report(found(review, { summary: 'very-secret' }))).text, /secret/)
  await work.report(found(review))

  const { p } = await f.web('projects/' + f.id)
  assert.deepEqual(p.specReviews[0].report.findings, [])
  assert.equal(p.specReviews[0].counts.serious, 1)
  const whole = f.project()
  assert.equal(withoutFindings(whole).specReviews![0].report!.findings.length, 0)
  assert.equal(reviewsOf(whole, { branch: whole.branches[0].id })[0].report!.findings.length, 2)

  const history = historyFile(whole)
  assert.equal(history.left!.reviews, 1)
  assert.ok(!JSON.stringify(history.contents).includes('Two rules cannot both hold'))
  const user = f.store.get<{ user: string }>('SELECT user FROM members WHERE project=?', f.id)!.user
  const { id } = importHistory(f.store, user, {
    name: 'Copy',
    history: JSON.parse(JSON.stringify(history)),
  })
  assert.equal(f.store.read(id).specReviews, undefined)
})

test('what an earlier revision had stays out of a first version', async (t) => {
  const f = await team(t)
  const work = await f.connect('work')
  await f.change({
    op: 'save',
    branch: ref(f.project().branches[0]),
    note: 'New',
    items: [{ id: 'plan', kind: 'term', title: 'A secret plan', text: 'Not for anybody.', links: [] }],
  })
  await f.change({ op: 'save', branch: ref(f.project().branches[0]), note: 'Gone', remove: ['plan'] })
  const { review } = await f.send()
  const { body } = await work.file('review=' + review)
  assert.ok(!JSON.stringify(body).includes('secret plan'))
})

test('a full project takes no new review, and its reserve stays with the release', async (t) => {
  const f = await team(t)
  const work = await f.connect('work')
  const { review } = await f.send()
  const room = f.store.projectBytes
  f.store.projectBytes = f.store.bytes(f.id)
  assert.match((await work.report(found(review))).text, /full|space|MiB/i)
  assert.ok(!(await work.report({ op: 'fail', review, reason: 'No room' })).failed)
  assert.equal(f.project().specReviews![0].failed, 'No room')
  await f.send({}, 413)
  f.store.projectBytes = room
  const { review: next } = await f.send()
  f.store.projectBytes = 1
  await f.ask({ op: 'withdraw', review: next })
  f.store.projectBytes = room
})

test('a report has to name a level that BAAG knows', () => {
  assert.throws(() => reviewReport.parse(found('x', { findings: [finding({ level: 'huge' })] })))
  assert.doesNotThrow(() => reviewReport.parse(found('x', { findings: [] })))
})
