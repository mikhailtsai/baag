import { maintainAutomation } from '../src/delivery/automation.ts'
import { readArtifact } from '../scripts/artifact.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { identity as workerIdentity, connect, pairing } from '../src/runner/client.ts'
import { hash } from '../src/store.ts'
import { fixture } from './fixture.ts'
import { studio } from '../src/studio.ts'
import { uid } from '../src/graph.ts'
import { purge, recoveryWindow } from '../src/lifecycle.ts'
import { action, apply, head, publish, ref } from '../src/workflow.ts'

function browser(origin: string) {
  let cookie = ''
  return async function req(
    path: string,
    body?: unknown,
    status = 200,
    headers: Record<string, string> = {},
  ) {
    const r = await fetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie, ...headers },
      body: JSON.stringify(body),
    })
    const text = await r.text()
    assert.equal(r.status, status, path + ' ' + (r.status === status ? '' : text.slice(0, 160)))
    if (r.headers.has('Set-Cookie')) cookie = r.headers.getSetCookie()[0].split(';')[0]
    return text.startsWith('{') ? JSON.parse(text) : null
  }
}
async function setup(f: Awaited<ReturnType<typeof fixture>>) {
  const owner = browser(f.origin),
    password = uid()
  await owner('login', { name: 'owner', password })
  const { id } = await owner('projects', { name: 'Test', graph: studio() })
  const url = 'projects/' + id + '/'
  const branch = ref(f.store.read(id).branches[0])
  const cmd = { op: 'build', name: 'Release', branches: [branch], base: 0 }
  const { id: candidate } = await owner(url + 'change', { intent: uid(), cmd })
  return {
    owner,
    id,
    password,
    url,
    branch,
    cmd,
    candidate,
    identity: { intent: uid(), candidate, review: 1 },
  }
}
test('the confirmation names later work that the open page does not know', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, url, identity, branch, password } = await setup(f)
  assert.deepEqual((await owner(url + 'confirm', identity)).laterWork, [])
  const cmd = { op: 'patch', branch, item: 'refund', fields: { title: 'Later' }, note: 'Edit' }
  await owner(url + 'change', { intent: uid(), cmd })
  const { laterWork, code } = await owner(url + 'confirm', identity)
  assert.deepEqual(
    laterWork.map((b: { branch: string; changed: string[] }) => [b.branch, b.changed]),
    [[branch.id, ['refund']]],
  )
  await owner(url + 'publish', { ...identity, code, password })
})
test('credentials, expired challenge, session binding, replay, receipt and concurrent requests', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, password, id, url, identity } = await setup(f)
  await owner(url + 'confirm', identity, 403, { Origin: 'http://untrusted.invalid' })
  await owner(url + 'publish', identity, 400)
  const login = browser(f.origin)
  await login('login', { name: 'owner', password })
  const { code } = await owner(url + 'confirm', identity)
  const request = { ...identity, code, password }
  await login(url + 'publish', request, 409)
  await owner(url + 'publish', { ...request, intent: uid() }, 403)
  await owner(url + 'publish', { ...request, password: 'invalid-password' }, 403)
  await owner(url + 'publish', request, 403, { authorization: 'Bearer arbitrary' })
  f.store.run('UPDATE challenges SET expires=0 WHERE id=?', code)
  await owner(url + 'publish', request, 409)
  request.code = (await owner(url + 'confirm', identity)).code
  await owner(url + 'receipt', identity, 404)
  const [a, b] = await Promise.all([owner(url + 'publish', request), owner(url + 'publish', request)])
  assert.deepEqual(a, b)
  assert.deepEqual(await owner(url + 'receipt', identity), a)
  assert.deepEqual(await owner(url + 'publish', request), a)
  assert.equal(f.store.read(id).releases.length, 1)
  await owner(url + 'publish', { ...request, review: 2 }, 409)
})
test('automatic delivery requires a new release proof after setup and queues once on concurrent approval', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, url, id, password, identity } = await setup(f)
  const old = await owner(url + 'confirm', identity)
  assert.equal(old.automation.enabled, false)
  const action = async (cmd: unknown) => {
    const intent = uid()
    const { code } = await owner(url + 'delivery/confirm', { intent, cmd })
    await owner(url + 'delivery', { intent, cmd, code, password })
  }
  const admit = async (harness: 'local' | 'browser') => {
    const key = workerIdentity(),
      send = connect(f.origin, id, key)
    const profile = { name: harness, version: '1', machine: uid(), harness }
    await send(pairing(key, profile))
    await action({ op: 'admit', runner: hash(key.key), code: key.code })
    await send({ op: 'poll', profile })
    return hash(key.key)
  }
  const settings = {
    builders: [await admit('local')],
    browsers: [await admit('browser')],
    instructions: '',
  }
  await action({ op: 'automate', revision: 0, consent: true, settings })
  await owner(url + 'publish', { ...identity, code: old.code, password }, 409)
  assert.equal(f.store.read(id).releases.length, 0)
  const proof = await owner(url + 'confirm', identity)
  assert.equal(proof.automation.enabled, true)
  assert.equal(proof.automation.recipients.length, 2)
  const request = { ...identity, code: proof.code, password }
  const receipts = await Promise.all([owner(url + 'publish', request), owner(url + 'publish', request)])
  assert.deepEqual(receipts[0], receipts[1])
  maintainAutomation(f.store, Date.now())
  maintainAutomation(f.store, Date.now())
  assert.equal(f.store.all('SELECT * FROM delivery_runs WHERE project=?', id).length, 1)
  assert.equal((await owner(url + 'delivery')).automation.cycle.stage, 'build')
})
test('WebAuthn required if password confirmation is off', async (t) => {
  const f = await fixture(false)
  t.after(f.close)
  const { owner, url, identity } = await setup(f)
  await owner(url + 'confirm', identity, 403)
})
test('pairing and execution require distinct owner proofs bound to all launch parameters', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, url, id, password, identity } = await setup(f)
  const releaseProof = await owner(url + 'confirm', identity)
  const creds = workerIdentity()
  const channel = connect(f.origin, id, creds)
  const profile = { machine: uid(), version: '1', harness: 'local' as const, name: 'Example' }
  await channel(pairing(creds, profile))
  const request = { intent: uid(), cmd: { op: 'admit', runner: hash(creds.key), code: creds.code } }
  const editor = browser(f.origin)
  const { token } = await owner(url + 'connect', { op: 'invite', name: 'author', role: 'editor' })
  await editor('login', { name: 'author', password: uid(), invite: token })
  const visible = await editor(url + 'delivery')
  assert.deepEqual(visible.runners, [])
  await editor(url + 'delivery/confirm', request, 403)
  await owner(url + 'delivery', { ...request, code: releaseProof.code, password }, 403)
  const signed = await owner(url + 'delivery/confirm', request)
  await owner(url + 'delivery', { ...request, code: signed.code, password: 'incorrect-password' }, 403)
  await owner(url + 'delivery', { ...request, code: signed.code, password })
  await owner(url + 'delivery', { ...request, code: signed.code, password })
  assert.equal((await channel({ op: 'poll', profile })).status, 'idle')
  await owner(url + 'publish', { ...identity, code: releaseProof.code, password })
  const snapshot = await owner(url + 'delivery')
  assert.equal(snapshot.plan.release, 1)
  assert.equal(snapshot.run, undefined)
  const intent = uid()
  const cmd = {
    op: 'launch',
    engine: 'local',
    assigned: [request.cmd.runner],
    plan: snapshot.plan.id,
    maxStarts: snapshot.plan.tasks.length,
    consent: true,
  }
  const { code } = await owner(url + 'delivery/confirm', { intent, cmd })
  await owner(
    url + 'delivery',
    { intent, cmd: { ...cmd, maxStarts: cmd.maxStarts * 3 }, code, password },
    403,
  )
  await owner(url + 'delivery', { intent, cmd: { ...cmd, engine: 'pi' }, code, password }, 403)
  await owner(url + 'delivery', { intent, cmd, code, password }, 403, {
    authorization: 'Bearer synthetic-only',
  })
  const result = await owner(url + 'delivery', { intent, cmd, code, password })
  assert.deepEqual(await owner(url + 'delivery', { intent, cmd, code, password }), result)
  const read = await editor(url + 'delivery')
  assert.deepEqual(read.run.assigned, [])
  assert.equal(read.run.state, 'running')
  await editor(url + 'delivery/1/output', undefined, 403)
  await owner(url + 'delivery/1/output', undefined, 409)
  await owner(url + 'delivery/1/frame/390', undefined, 404)
  assert.equal(f.store.read(id).releases[0].mode, 'spec')
  assert.equal((await channel({ op: 'poll', profile })).status, 'offer')
})
test('recheck invalidates a proof, a later edit invalidates the candidate', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, url, password, branch, identity } = await setup(f)
  const before = await owner(url + 'confirm', identity)
  const cmd = { op: 'recheck', candidate: identity.candidate }
  const intent = uid()
  const first = await owner(url + 'change', { cmd, intent })
  assert.deepEqual(await owner(url + 'change', { cmd, intent }), first)
  await owner(url + 'publish', { ...identity, password, code: before.code }, 409)
  identity.review++
  const proof = await owner(url + 'confirm', identity)
  const at = { type: 'candidate', id: identity.candidate, rev: identity.review }
  const talk = { cmd: { op: 'discuss', at, item: 'goal', body: 'Why?' }, intent: uid() }
  await owner(url + 'change', talk)
  await owner(url + 'change', {
    cmd: { op: 'question', branch, item: 'goal', body: 'Зачем?' },
    intent: uid(),
  })
  await owner(url + 'publish', { ...identity, password, code: proof.code }, 409)
  // A repeated request answers as before and says what is true now.
  const { latest, ...again } = await owner(url + 'change', { cmd, intent })
  assert.deepEqual(again, first)
  assert.equal(latest.status, 'Out of date')
  // A receipt of an earlier version kept only the ID.
  f.store.run("UPDATE receipts SET result=json_object('id',?) WHERE intent=?", identity.candidate, intent)
  assert.deepEqual(await owner(url + 'change', { cmd, intent }), { id: first.id, report: latest })
  assert.equal((await owner(url + 'change', talk)).latest.status, 'Out of date')
})
test('one-time invitation, changes of role and immediate revocation', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, url, id, identity, cmd } = await setup(f)
  const editor = browser(f.origin)
  await editor(url, undefined, 401)
  const { token } = await owner(url + 'connect', { op: 'invite', name: 'writer', role: 'editor' })
  const form = { invite: token, name: 'writer', password: uid() }
  assert.equal((await editor('login', form)).project, id)
  await editor('login', form, 403)
  const user = (await editor('me')).user.id
  const change = { cmd, intent: uid() }
  const one = await editor(url + 'change', change)
  assert.deepEqual(await editor(url + 'change', change), one)
  await editor(url + 'change', { ...change, cmd: { ...cmd, name: 'abc' } }, 409)
  await editor(url + 'confirm', identity, 403)
  await owner(url + 'connect', { op: 'role', user, role: 'viewer' })
  await editor(url + 'change', { cmd, intent: uid() }, 403)
  await editor(url + 'connect', { op: 'key', scope: 'write' }, 403)
  await owner(url + 'connect', { op: 'role', user, role: 'remove' })
  await editor(url, undefined, 403)
})
test('MCP reads only released by default, allows explicit drafts, never approves', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, url, id, branch, identity, cmd } = await setup(f)
  for (const scope of ['read', 'write']) {
    const { token } = await owner(url + 'connect', { op: 'key', scope })
    const c = new Client({ name: 'BAAG-test', version: '1' })
    const transport = new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    })
    await c.connect(transport)
    const list = await c.listTools()
    assert.deepEqual(
      list.tools.map((i) => i.name).sort(),
      scope === 'read'
        ? ['delivery', 'preview', 'product', 'read_spec', 'requirements', 'review', 'versions']
        : [
            'delivery',
            'prepare',
            'preview',
            'product',
            'read_spec',
            'requirements',
            'review',
            'try_change',
            'versions',
          ],
    )
    async function call(name: string, args: Record<string, unknown> = {}) {
      const result = await c.callTool({ name, arguments: args })
      assert.ok(!result.isError, JSON.stringify(result.content))
      return JSON.parse((result.content as { text: string }[])[0].text)
    }
    assert.equal((await call('read_spec')).release, null)
    const draft = await call('read_spec', { branch: branch.id })
    assert.equal(draft.graph, undefined)
    assert.equal(draft.total, 10)
    assert.equal(draft.rev, 1)
    assert.ok(draft.processes.length)
    const page = await call('read_spec', { branch: branch.id, offset: 0, limit: 6 })
    assert.equal(page.items.length, 6)
    assert.deepEqual(page.next, { branch: branch.id, revision: 1, offset: 6, limit: 6 })
    const rest = await call('read_spec', page.next)
    assert.equal(rest.items.length, 4)
    assert.equal(rest.next, undefined)
    assert.equal((await call('versions')).id, id)
    const delivery = await call('delivery')
    assert.equal(delivery.release, 0)
    assert.equal(delivery.run, undefined)
    assert.equal(delivery.runners, undefined)
    const size = f.store.read(id).candidates.length
    const prototype = await call('preview', { base: 0, branches: cmd.branches })
    assert.equal(prototype.checks, 2)
    assert.ok(prototype.afterUrl.startsWith(f.origin + '/api/projects/' + id + '/prototype'))
    assert.equal(prototype.beforeUrl, null)
    assert.equal(f.store.read(id).candidates.length, size)
    if (scope === 'write') {
      const link = await call('prepare', { change: cmd, intent: uid() })
      assert.equal(link.url, f.origin + '/?project=' + id + '&candidate=' + link.id)
      const denied = await c.callTool({
        name: 'prepare',
        arguments: { intent: uid(), change: { op: 'publish', ...identity } },
      })
      assert.ok(denied.isError)
    }
    const key = (await owner(url)).keys[0].id
    await owner(url + 'connect', { op: 'revoke', key })
    await assert.rejects(c.listTools())
    await c.close()
  }
  assert.equal(f.store.read(id).releases.length, 0)
})

test('external calls require the owner, explicit consent and budget, even on retry or failure', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, url, branch, id, cmd } = await setup(f)
  const saved = process.env
  process.env = { ...saved, JEV_API_KEY: uid(), MODEL_CALL_LIMIT: '2' }
  t.after(() => {
    process.env = saved
  })
  const send = globalThis.fetch
  let count = 0
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    if (String(url).startsWith(f.origin + '/')) return send(url, options)
    assert.equal(String(url), 'https://api.typesafe.ai/v1/systemone')
    count++
    if (count === 1) return Response.json({})
    return Response.json({
      answers: {
        relation: {
          type: 'choice',
          choice: 'contradiction',
          probabilities: { contradiction: 0.91, entailment: 0.04, neutral: 0.05 },
        },
      },
    })
  })
  const req = {
    branch: branch.id,
    revision: branch.rev,
    source: 'refund',
    target: 'boundary',
    provider: 'jev',
    consent: true,
    intent: uid(),
  }
  const route = url + 'evaluate'
  const editor = browser(f.origin)
  const { token } = await owner(url + 'connect', { op: 'invite', name: 'writer', role: 'editor' })
  await editor('login', { invite: token, name: 'writer', password: uid() })
  await editor(route, req, 403)
  await owner(route, { ...req, consent: false }, 400)
  await owner(route, { ...req, revision: 2 }, 409)
  assert.equal(count, 0)
  await owner(route, req, 502)
  await owner(route, req, 409)
  assert.equal(count, 1)
  const response = await owner(route, { ...req, intent: uid() })
  assert.equal(response.result.label, 'contradiction')
  await owner(route, { ...req, intent: uid() }, 429)
  assert.equal(count, 2)
  const w = await owner(url)
  assert.equal(w.calls, 2)
  assert.deepEqual(w.evaluations.map((e: any) => e.status).sort(), ['failed', 'ok'])
  await owner(url + 'change', { cmd, intent: uid() })
  const project = f.store.read(id)
  assert.equal(project.candidates[0].advice?.length, 0)
  assert.equal(project.candidates[1].advice?.length, 1)
  assert.equal(project.candidates[1].advice?.[0].label, 'contradiction')
  assert.equal(f.store.read(id).branches[0].versions.length, 1)
  assert.equal(f.store.read(id).releases.length, 0)
})

test('MCP searches BAAG and reads one card at an exact revision without exposing drafts by default', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const owner = browser(f.origin)
  await owner('login', { name: 'owner', password: uid() })
  const { id } = await owner('projects', {
    name: 'BAAG',
    graph: readArtifact('spec/approved/R1.json').graph,
  })
  const branch = f.store.read(id).branches[0].id
  const { token } = await owner('projects/' + id + '/connect', { op: 'key', scope: 'read' })
  const c = new Client({ name: 'BAAG', version: '1' })
  try {
    await c.connect(
      new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
        requestInit: { headers: { authorization: 'Bearer ' + token } },
      }),
    )
    async function read(args: Record<string, unknown>) {
      const r = await c.callTool({ name: 'read_spec', arguments: args })
      assert.ok(!r.isError)
      return JSON.parse((r.content as { text: string }[])[0].text)
    }
    assert.equal((await read({ query: 'RL1' })).release, null)
    const result = await read({ branch, query: 'rl1', revision: 1, limit: 1 })
    assert.equal(result.items[0].id, 'RL1')
    assert.equal(result.graph, undefined)
    assert.equal(result.rev, 1)
    const processes = await read({ branch, kind: 'process', offset: 20 })
    assert.equal(processes.total, 27)
    assert.equal(processes.items.length, 7)
    const card = await read({ branch, revision: 1, item: 'RL1' })
    assert.match(card.item.text, /Лично в веб-интерфейсе/)
    assert.ok(card.incoming.some((r: { from: string }) => r.from === 'AC11'))
    assert.ok(card.incoming.some((r: { from: string }) => r.from === 'S20'))
    assert.equal(card.graph, undefined)
  } finally {
    await c.close()
  }
})

test('first draft via MCP, exact patch, conflicting role, link, review and repair without approval', async (t) => {
  const f = await fixture(false)
  t.after(f.close)
  const owner = browser(f.origin)
  await owner('login', { name: 'user', password: uid() })
  const { id } = await owner('projects', {
    name: 'BAAG',
    graph: readArtifact('spec/approved/R1.json').graph,
  })
  const url = 'projects/' + id + '/'
  const { token } = await owner(url + 'connect', { op: 'key', scope: 'write', label: 'Agent' })
  const c = new Client({ name: 'MCP-test', version: '1' })
  t.after(() => c.close())
  await c.connect(
    new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }),
  )
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await c.callTool({ name, arguments: args })
    assert.ok(!result.isError, JSON.stringify(result.content).slice(0, 260))
    return JSON.parse((result.content as { text: string }[])[0].text)
  }
  assert.equal((await owner(url)).keys[0].lastUsed, null)
  const v = await call('versions')
  assert.equal(v.scope, 'write')
  assert.equal(v.current, 0)
  const w = await owner(url)
  assert.ok(w.keys[0].lastUsed)
  assert.equal(w.keys[0].label, 'Agent')
  assert.ok(!JSON.stringify(w).includes(token))
  const branch = v.initialDraft.branch
  const { item } = await call('read_spec', { branch, revision: 1, item: 'RL1' })
  const conflict = item.text.replace('Лично в веб-интерфейсе | Нет', 'Лично в веб-интерфейсе | Да')
  const patch = (rev: number, text: string) => ({
    intent: uid(),
    change: {
      op: 'patch',
      branch: { id: branch, rev },
      item: 'RL1',
      fields: { text },
      note: 'Проверка прав редактора',
    },
  })
  const attempt = patch(1, conflict)
  const result = await call('prepare', attempt)
  assert.equal(result.head.rev, 2)
  assert.deepEqual(await call('prepare', attempt), result)
  assert.ok((await c.callTool({ name: 'prepare', arguments: patch(1, item.text) })).isError)
  const review = await call('review', { branch, revision: 2 })
  assert.equal(review.coverage.cells, 4)
  assert.equal(review.issues.total, 1)
  assert.equal(review.changes.total, 1)
  assert.equal(review.issues.items[0].id, 'AC11')
  assert.equal(review.issues.items[0].other, 'RL1')
  assert.equal(review.comparedTo, 'initial draft')
  assert.ok(review.after.items.some((path: string[]) => path.includes('AC11')))
  const build = (rev: number) =>
    call('prepare', {
      intent: uid(),
      change: { op: 'build', name: 'Test', base: 0, branches: [{ id: branch, rev }] },
    })
  const blocked = await build(2)
  assert.equal(blocked.status, 'Needs changes')
  const report = await call('review', { candidate: blocked.id })
  assert.equal(report.url, blocked.url)
  await owner(url + 'confirm', { intent: uid(), candidate: blocked.id, review: 1 }, 409)
  await call('prepare', patch(2, item.text))
  const ok = await build(3)
  assert.equal(ok.status, 'Ready for review')
  assert.equal((await call('review', { candidate: blocked.id })).status, 'Out of date')
  assert.deepEqual((await call('read_spec', { candidate: ok.id, item: 'RL1' })).item, item)
  assert.equal(f.store.read(id).releases.length, 0)
})
test('an agent cannot replace an item without naming it, and learns what a save did', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, url, branch } = await setup(f)
  const { token } = await owner(url + 'connect', { op: 'key', scope: 'write', label: 'Agent' })
  const c = new Client({ name: 'MCP-test', version: '1' })
  t.after(() => c.close())
  await c.connect(
    new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }),
  )
  const project = url.split('/')[1]
  const latest = () => f.store.read(project).branches.find((b) => b.id === branch.id)!
  const send = async (args: unknown) => {
    const r = await c.callTool({ name: 'prepare', arguments: args as Record<string, unknown> })
    const { text } = (r.content as { text: string }[])[0]
    return r.isError ? { error: text } : JSON.parse(text)
  }
  const request = (change: Record<string, unknown>) => ({
    intent: uid(),
    change: { op: 'save', branch: ref(latest()), remove: [], note: 'Terms', ...change },
  })
  const term = (id: string, text: string) => ({ id, kind: 'term', title: 'Term ' + id, text, links: [] })

  const first = request({ items: [term('t1', 'One'), term('t2', 'Two')] })
  const created = await send(first)
  assert.deepEqual(created.items, { created: ['t1', 't2'], changed: [], removed: [] })
  assert.deepEqual((await send(first)).items, created.items)

  // Nothing of a refused save is kept, not even its new items.
  const before = latest()
  const { error } = await send(request({ items: [term('t3', 'Three'), term('t1', 'Another')] }))
  assert.match(error, /Nothing was saved.*t1 «Term t1»/)
  assert.doesNotMatch(error, /t3/)
  // Everything else in the way is named in the same refusal.
  const all = await send(
    request({
      items: [term('t1', 'Another')],
      replace: ['t2'],
      remove: ['r1', 'r2'],
      edits: [{ item: 'e1', fields: { title: 'Other' } }],
    }),
  )
  assert.match(all.error, /t1 «Term t1».*with these IDs: t2\..*to delete: r1, r2\. .*to edit: e1/)
  assert.deepEqual(latest(), before)

  // Only an existing item of the same save can be listed.
  for (const replace of [['t3'], ['t2'], ['t1', 'unknown']])
    assert.match(
      (await send(request({ items: [term('t3', 'Three'), term('t1', 'Another')], replace }))).error,
      new RegExp('Nothing to replace with these IDs: ' + replace.at(-1) + '\\.'),
    )
  assert.deepEqual(latest(), before)

  // An unchanged item needs no permission and is not reported.
  const mixed = await send(
    request({
      items: [term('t1', 'Another'), term('t2', 'Two'), term('t3', 'Three')],
      replace: ['t1'],
    }),
  )
  assert.deepEqual(mixed.items, { created: ['t3'], changed: ['t1'], removed: [] })
  const removed = await send(request({ items: [], remove: ['t2'] }))
  assert.deepEqual(removed.items, { created: [], changed: [], removed: ['t2'] })
  const patched = await send({
    intent: uid(),
    change: {
      op: 'patch',
      branch: ref(latest()),
      item: 't1',
      fields: { text: 'Patched' },
      note: 'Text',
    },
  })
  assert.deepEqual(patched.items, { created: [], changed: ['t1'], removed: [] })

  // A person opens the item before editing it, so the studio needs no list.
  const edited = { ...head(latest()).graph.find((n) => n.id === 't1')!, text: 'By hand' }
  const cmd = { op: 'save', branch: ref(latest()), items: [edited], remove: [], note: 'Text' }
  await owner(url + 'change', { intent: uid(), cmd })
  assert.equal(head(latest()).graph.find((n) => n.id === 't1')!.text, 'By hand')
})
test('a review over MCP names the branch whose answer counts, and every other answer', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, id, url } = await setup(f)
  const p = f.store.read(id)
  const by = { user: 'owner', name: 'owner', role: 'owner', channel: 'web' } as const
  const send = (x: object) => apply(p, action.parse(x), by)
  const build = (...branches: object[]) =>
    send({ op: 'build', name: 'V', base: p.releases.length, branches })
  const [first] = p.branches
  const x = { id: 'x', kind: 'term', title: 'X', text: 'X', links: [], later: true }
  send({ op: 'save', branch: ref(first), items: [x], note: 'Plan' })
  send({ op: 'question', branch: ref(first), item: 'x', body: 'Which one?' })
  build(ref(first))
  publish(p, p.candidates.at(-1)!, by, uid(), Date.now())
  for (const name of ['Old', 'New']) send({ op: 'branch', base: 1, name })
  const [old, now] = p.branches.slice(-2)
  send({ op: 'patch', branch: ref(old), item: 'goal', fields: { title: 'Goal' }, note: 'Goal' })
  send({ op: 'patch', branch: ref(now), item: 'x', fields: { title: 'New X' }, note: 'Title' })
  for (const b of [old, now])
    send({ op: 'answer', branch: ref(b), question: head(b).questions[0].id, answer: b.name })
  build(ref(old), ref(now))
  const second = p.candidates.at(-1)!.id
  publish(p, p.candidates.at(-1)!, by, uid(), Date.now())
  // One question comes before the build and one after it, both answers later.
  send({ op: 'branch', base: 2, name: 'Last' })
  const last = p.branches.at(-1)!
  send({ op: 'patch', branch: ref(last), item: 'goal', fields: { title: 'Last' }, note: 'Goal' })
  send({ op: 'question', branch: ref(last), item: 'x', body: 'Early?' })
  build(ref(last))
  send({ op: 'question', branch: ref(last), item: 'x', body: 'Late?' })
  for (const q of head(last).questions.filter((q) => !q.answer))
    send({ op: 'answer', branch: ref(last), question: q.id, answer: 'To ' + q.body })
  f.store.save(p)
  const { token } = await owner(url + 'connect', { op: 'key', scope: 'write', label: 'Agent' })
  const c = new Client({ name: 'MCP-test', version: '1' })
  t.after(() => c.close())
  await c.connect(
    new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }),
  )
  const review = async (candidate: string) => {
    const result = await c.callTool({ name: 'review', arguments: { candidate } })
    const { questions } = JSON.parse((result.content as { text: string }[])[0].text)
    return questions.items ?? questions
  }
  const late = async () =>
    (await review(p.candidates.at(-1)!.id)).map((q: Record<string, string>) => [
      q.body,
      q.answer,
      q.branch,
    ])
  const expected = ['Early?', 'Late?'].map((body) => [body, 'To ' + body, last.id])
  assert.deepEqual(await late(), expected)
  publish(p, p.candidates.at(-1)!, by, uid(), Date.now())
  f.store.save(p)
  assert.deepEqual(await late(), expected)
  const [q] = await review(second)
  assert.equal(q.answer, 'New')
  assert.equal(q.branch, now.id)
  assert.deepEqual(
    q.answers.map((a: { answer: string; branch: string }) => [a.answer, a.branch]),
    [
      ['Old', old.id],
      ['New', now.id],
    ],
  )
})
test('only owner can probe, manage access and cap connections. MCP comparison stays local', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, url, branch } = await setup(f)
  const saved = process.env
  process.env = { ...saved, NLI_URL: 'http://decision:8090', MODEL_CALL_LIMIT: '3', JEV_API_KEY: uid() }
  t.after(() => {
    process.env = saved
  })
  const send = globalThis.fetch
  const calls: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL, o: RequestInit) => {
    if (String(url).startsWith(f.origin + '/')) return send(url, o)
    assert.equal(String(url), 'http://decision:8090/compare')
    calls.push(JSON.parse(String(o.body)))
    return Response.json({ entailment: 0.92, neutral: 0.04, contradiction: 0.04 })
  })
  const editor = browser(f.origin)
  const invite = await owner(url + 'connect', { op: 'invite', name: 'test', role: 'editor' })
  await editor('login', { name: 'test', password: uid(), invite: invite.token })
  const config = { ...(await owner(url)).policy, limit: 0, mcpCompare: true }
  const probe = { provider: 'local', probe: true, intent: uid(), consent: true }
  await editor(url + 'models', config, 403)
  await editor(url + 'evaluate', probe, 403)
  await owner(url + 'models', { ...config, limit: 4 }, 400)
  await owner(url + 'models', config)
  await owner(url + 'models', config, 409)
  await owner(url + 'evaluate', { ...probe, provider: 'jev' }, 429)
  await owner(url + 'evaluate', probe)
  assert.deepEqual(calls, [
    { premise: 'The studio is open in the morning.', hypothesis: 'In the mornings the studio is open.' },
  ])
  const w = await editor(url)
  assert.equal(w.p.models, undefined)
  assert.equal(w.available, undefined)
  assert.equal(w.models.jev, null)
  assert.equal(w.calls, 0)
  const { token } = await editor(url + 'connect', { op: 'key', scope: 'write' })
  const client = new Client({ name: 'MCP-test', version: '1' })
  t.after(() => client.close())
  await client.connect(
    new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }),
  )
  const args = { branch: branch.id, revision: 1, source: 'refund', target: 'boundary', intent: uid() }
  const r = await client.callTool({ name: 'compare_local', arguments: args })
  assert.ok(!r.isError)
  assert.equal(calls.length, 2)
  await owner(url + 'models', { ...config, revision: 1, disabled: ['local'], mcpCompare: false })
  assert.ok(
    (await client.callTool({ name: 'compare_local', arguments: { ...args, intent: uid() } })).isError,
  )
  await owner(url + 'evaluate', { ...probe, intent: uid() }, 400)
  assert.equal(calls.length, 2)
  const key = (await owner(url)).keys[0]
  await owner(url + 'connect', { op: 'revoke', key: key.id })
  await assert.rejects(client.listTools())
})

test('only owner can export a release and later drafts cannot leak into its Git snapshot', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, url, identity, password } = await setup(f)
  const path = url + 'releases/1/export'
  await owner(path, undefined, 404)
  const { code } = await owner(url + 'confirm', identity)
  await owner(url + 'publish', { ...identity, password, code })
  const editor = browser(f.origin)
  const invite = await owner(url + 'connect', { op: 'invite', name: 'editor', role: 'editor' })
  await editor('login', { name: 'editor', password: uid(), invite: invite.token })
  await editor(path, undefined, 403)
  const { id } = await owner(url + 'change', {
    intent: uid(),
    cmd: { op: 'branch', name: 'next', base: 1 },
  })
  await editor(url + 'change', {
    intent: uid(),
    cmd: {
      op: 'patch',
      branch: { id, rev: 1 },
      item: 'refund',
      fields: { title: 'private change' },
      note: 'private draft',
    },
  })
  const artifact = await owner(path)
  assert.deepEqual(artifact, {
    format: 'baag-release-1',
    name: 'Test',
    release: 1,
    language: 'en',
    graph: studio(),
  })
})

test('settings remain editable when the installation loses its comparison model or lowers the limit', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, url } = await setup(f)
  const saved = process.env
  t.after(() => {
    process.env = saved
  })
  process.env = { ...saved, MODEL_CALL_LIMIT: '5', NLI_URL: 'http://decision:8090' }
  await owner(url + 'models', { revision: 0, limit: 4, mcpCompare: true, disabled: [] })
  process.env = { ...saved, MODEL_CALL_LIMIT: '1', NLI_URL: '' }
  const w = await owner(url)
  assert.equal(w.policy.mcpCompare, false)
  assert.equal(w.policy.limit, 1)
  await owner(url + 'models', { ...w.policy, disabled: ['llm'] })
})

test('installation routes apply across projects and bind consent to the selected provider, model and effort', async (t) => {
  const env = process.env
  process.env = {
    ...env,
    NLI_URL: '',
    JEV_API_KEY: '',
    LLM_URL: '',
    GOOGLE_ACCESS_TOKEN: '',
    MODEL_CALL_LIMIT: '',
  }
  t.after(() => {
    process.env = env
  })
  const f = await fixture()
  t.after(f.close)
  const { owner, url, branch } = await setup(f)
  const other = 'projects/' + (await owner('projects', { name: 'Second', graph: studio() })).id + '/'
  const provider = (command: Record<string, unknown>, status = 200) =>
    owner(url + 'providers', { revision, ...command }, status)
  const key = async (job: string) => (await owner(url)).tasks[job]?.key
  const call = async (job: string, extra: Record<string, unknown> = {}, status = 200) =>
    owner(
      url + 'evaluate',
      {
        job,
        intent: uid(),
        routeKey: await key(job),
        branch: branch.id,
        revision: 1,
        consent: true,
        source: 'refund',
        ...extra,
      },
      status,
    )
  const secret = 'test-only-' + uid()
  const send = globalThis.fetch
  const sent: { url: string; auth?: string; body: any }[] = []
  const asked: { url: string; auth?: string }[] = []
  t.mock.method(globalThis, 'fetch', async (dest: URL, opt: RequestInit) => {
    if (String(dest).startsWith(f.origin + '/')) return send(dest, opt)
    const url = String(dest)
    if (url.endsWith('/v1/models')) {
      if (url.includes('opencode.ai/inference/go/'))
        return Response.json({ data: [{ id: 'go-model', api: { 'chat-completions': {} } }] })
      if (url.includes('opencode.ai')) return Response.json({ data: [{ id: 'main-model' }] })
      asked.push({ url, auth: (opt.headers as Record<string, string>).authorization })
      return url.includes('openai.com')
        ? Response.json({
            data: [
              { id: 'model-old', created: 1, shutdown_date: '2020-01-01' },
              { id: 'model-new', created: 3, shutdown_date: null },
              { id: 'model-mid', created: 2, shutdown_date: '2999-01-01' },
            ],
          })
        : new Response('no', { status: 503 })
    }
    sent.push({
      url,
      auth: (opt.headers as Record<string, string>).authorization,
      body: JSON.parse(String(opt.body)),
    })
    assert.equal(opt.redirect, 'error')
    if (url.endsWith('decisions') || url.endsWith('systemone'))
      return Response.json({
        answers: {
          relation: {
            type: 'choice',
            choice: 'neutral',
            probabilities: { neutral: 0.9, entailment: 0.05, contradiction: 0.05 },
          },
        },
      })
    if (url.endsWith('chat/completions'))
      return Response.json({ choices: [{ message: { content: 'local text' }, finish_reason: 'stop' }] })
    if (url.endsWith('generateContent'))
      return Response.json({
        candidates: [
          {
            finishReason: 'STOP',
            content: { parts: [{ text: 'hidden', thought: true }, { text: 'visible' }] },
          },
        ],
      })
    return Response.json({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'Пример' }] }],
    })
  })
  let revision = 0
  const save = async (cmd: Record<string, unknown>) => {
    await provider(cmd)
    revision++
  }
  const assign = (job: string, provider: string, model: string, effort = 'auto') =>
    save({ op: 'assign', job, choice: { provider, model, effort } })
  assert.equal((await owner(url)).platform.limit, 0)
  await save({ op: 'connect', provider: 'jev', secret })
  await provider({ op: 'budget', revision: 0, limit: 2 }, 409)
  await provider(
    { op: 'assign', job: 'decision', choice: { provider: 'jev', model: 'jev-latest', effort: 'high' } },
    400,
  )
  await assign('decision', 'jev', 'jev-latest')
  assert.equal((await owner(other)).tasks.decision.provider, 'jev')
  assert.ok(!JSON.stringify(await owner(url)).includes(secret))
  assert.ok(!JSON.stringify(f.store.all('SELECT * FROM platform')).includes(secret))
  await call('decision', { target: 'boundary' }, 429)
  assert.equal(sent.length, 0)
  await save({ op: 'budget', limit: 10 })
  const stale = await key('decision')
  await call('decision', { target: 'boundary' })
  assert.equal(sent[0].auth, 'Bearer ' + secret)
  assert.equal(sent[0].url, 'https://api.typesafe.ai/v1/systemone')
  for (const vendor of ['gemini', 'openai', 'opencode', 'openrouter']) {
    await save({
      op: 'connect',
      provider: vendor,
      secret: secret + vendor,
      project: vendor === 'gemini' ? 'test-project' : undefined,
    })
  }
  await assign('decision', 'gemini', 'gemini-decision-2')
  await call('decision', { target: 'boundary', routeKey: stale }, 409)
  await call('decision', { target: 'boundary' })
  assert.equal(sent.length, 2)
  assert.ok(sent[1].url.endsWith('/projects/test-project/locations/global/decisions'))
  assert.equal(sent[1].auth, 'Bearer ' + secret + 'gemini')
  const { sampleImage } = await import('../src/inference.ts')
  await assign('vision', 'openai', 'gpt-6.3-astra', 'high')
  await call('vision', { image: 'data:image/jpeg;base64,YWJj' }, 400)
  await call('vision', { image: sampleImage, consent: false }, 400)
  const response = await call('vision', { image: sampleImage })
  assert.equal(response.result.text, 'Пример')
  assert.deepEqual(sent[2].body.reasoning, { effort: 'high' })
  assert.equal(sent[2].body.input[1].content[1].image_url, sampleImage)
  assert.ok(!JSON.stringify(sent[2].body).includes(studio().find((x) => x.id === 'refund')!.text))
  assert.ok(!JSON.stringify(await owner(url)).includes(sampleImage))
  for (const vendor of ['opencode', 'openrouter']) {
    await assign('draft', vendor, (vendor === 'openrouter' ? 'openai/' : '') + 'gpt-6.3-astra', 'medium')
    await call('draft')
    assert.equal(sent.at(-1)!.auth, 'Bearer ' + secret + vendor)
    assert.equal(sent.at(-1)!.body.reasoning.effort, 'medium')
    assert.ok(sent.at(-1)!.url.endsWith('/v1/responses'))
  }
  // The provider names its models. BAAG accepts any of them and counts no call.
  assert.deepEqual((await owner(url + 'providers/openai/models')).models, [
    { id: 'model-new' },
    { id: 'model-mid', ends: '2999-01-01' },
  ])
  assert.deepEqual(asked, [
    { url: 'https://api.openai.com/v1/models', auth: 'Bearer ' + secret + 'openai' },
  ])
  assert.deepEqual((await owner(url + 'providers/opencode/models')).models, [
    { id: 'main-model' },
    { id: 'go-model', format: 'go' },
  ])
  await owner(url + 'providers/openrouter/models', undefined, 502)
  await owner(url + 'providers/missing/models', undefined, 404)
  await save({ op: 'budget', limit: 12 })
  await assign('draft', 'openai', 'a-model-released-tomorrow', 'none')
  await call('draft')
  assert.equal(sent.at(-1)!.body.model, 'a-model-released-tomorrow')
  assert.deepEqual(sent.at(-1)!.body.reasoning, { effort: 'none' })
  const chat = { provider: 'opencode', model: 'open-model', effort: 'low', format: 'chat' }
  await provider({ op: 'assign', job: 'draft', choice: { ...chat, provider: 'openai' } }, 400)
  await save({ op: 'assign', job: 'draft', choice: chat })
  await call('draft')
  assert.equal(sent.at(-1)!.url, 'https://opencode.ai/inference/openai/v1/chat/completions')
  assert.equal(sent.at(-1)!.auth, 'Bearer ' + secret + 'opencode')
  await save({ op: 'assign', job: 'draft', choice: { ...chat, model: 'go-model', format: 'go' } })
  await call('draft')
  assert.equal(sent.at(-1)!.url, 'https://opencode.ai/inference/go/openai/v1/chat/completions')
  assert.equal(sent.at(-1)!.body.model, 'go-model')
  await provider(
    { op: 'assign', job: 'decision', choice: { provider: 'openai', model: 'model-new', effort: 'auto' } },
    400,
  )
  await assign('decision', 'gemini', 'another-decision-model')
  await call('decision', { target: 'boundary' })
  assert.equal(sent.at(-1)!.body.model, 'another-decision-model')
  await assign('draft', 'openrouter', 'openai/gpt-6.3-astra', 'medium')
  await assign('vision', 'gemini', 'gemini-3.5-flash', 'low')
  assert.equal((await call('vision', { image: sampleImage })).result.text, 'visible')
  assert.equal(sent.at(-1)!.body.generationConfig.thinkingConfig.thinkingLevel, 'LOW')
  await save({ op: 'disconnect', provider: 'gemini' })
  const after = await owner(other)
  assert.equal(after.tasks.vision, null)
  assert.equal(after.tasks.decision, null)
  assert.equal(after.tasks.draft.provider, 'openrouter')
  const details = {
    name: 'On this host',
    model: 'model-test',
    vision: true,
    reasoning: true,
    url: 'http://host.docker.internal:11434/v1',
  }
  for (const url of [
    'https://example.org:1234/v1',
    'http://localhost:11434/other',
    'http://a:b@localhost:11434/v1',
  ])
    await provider({ op: 'local', details: { ...details, url } }, 400)
  await save({ op: 'local', details })
  const local = (await owner(other)).platform.providers.at(-1)
  await assign('draft', local.id, details.model, 'low')
  await save({ op: 'budget', limit: 0 })
  assert.equal((await call('draft')).result.text, 'local text')
  assert.equal(sent.at(-1)!.auth, undefined)
  assert.equal(sent.at(-1)!.body.reasoning_effort, 'low')
  assert.equal((await owner(url)).calls, 10)
  assert.equal((await owner(other)).calls, 0)
  const invited = browser(f.origin)
  const { token } = await owner(url + 'connect', { op: 'invite', name: 'second-owner', role: 'editor' })
  await invited('login', { name: 'second-owner', password: uid(), invite: token })
  const owned = 'projects/' + (await invited('projects', { name: 'My project', graph: [] })).id + '/'
  assert.equal((await invited(owned)).platform, undefined)
  await invited(owned + 'providers', { op: 'budget', revision, limit: 5 }, 403)
  await invited(owned + 'providers/openai/models', undefined, 403)
})

test('history transfer is atomic, detects corruption and repeated imports and never creates a local approval or carries rights', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, url, id, identity, password } = await setup(f)
  await owner(url + 'publish', {
    ...identity,
    password,
    code: (await owner(url + 'confirm', identity)).code,
  })
  await owner(url + 'change', { intent: uid(), cmd: { op: 'branch', base: 1, name: 'Pending' } })
  const { token } = await owner(url + 'connect', { op: 'key', scope: 'write' })
  const history = await owner(url + 'history')
  assert.equal(history.contents.releases.length, 1)
  assert.equal(history.contents.drafts.length, 1)
  assert.ok(!JSON.stringify(history).includes(token))
  assert.ok(!JSON.stringify(history).includes(identity.intent))
  const broken = structuredClone(history)
  broken.contents.releases[0].graph[0].title = 'Modified in transit'
  await owner('transfer', { name: 'Other', history: broken }, 400)
  assert.equal((await owner('me')).projects.length, 1)
  const copy = await owner('transfer', { name: 'Copy', history })
  assert.notEqual(copy.id, id)
  const again = await owner('transfer', { name: 'Another copy', history })
  assert.equal(again.id, copy.id)
  assert.equal(again.repeated, true)
  const target = 'projects/' + copy.id
  const clone = await owner(target)
  assert.equal(clone.p.importedThrough, 1)
  assert.deepEqual(clone.p.candidates[0].graph, f.store.read(id).candidates[0].graph)
  assert.notEqual(clone.p.releases[0].intent, identity.intent)
  assert.equal(clone.keys.length, 0)
  assert.equal(clone.members.length, 1)
  const report = await owner(target + '/delivery')
  assert.equal(report.run, undefined)
  const request = {
    intent: uid(),
    cmd: {
      op: 'launch',
      engine: 'local',
      plan: report.plan.id,
      assigned: [],
      maxStarts: 3,
      consent: true,
    },
  }
  await owner(
    target + '/delivery',
    { ...request, password, code: (await owner(target + '/delivery/confirm', request)).code },
    409,
  )
  assert.equal((await owner(target + '/history')).digest, history.digest)
})

test('retirement stops writes, invalidates credentials and old approvals, allows recovery until the deadline and then purges', async (t) => {
  const f = await fixture()
  t.after(f.close)
  const { owner, url, id, identity, password, cmd } = await setup(f)
  await owner(url + 'connect', { op: 'key', scope: 'write' })
  const old = await owner(url + 'confirm', identity)
  const manage = async (op: string, revision: number, status = 200, name = 'Test') => {
    const intent = uid(),
      cmd = { op, revision, name }
    const { code } = await owner(url + 'delivery/confirm', { intent, cmd })
    return owner(url + 'delivery', { intent, cmd, code, password }, status)
  }
  await manage('archiveProject', 0, 409, 'Different')
  await manage('archiveProject', 0)
  assert.equal(f.store.lifecycle(id).state, 'archived')
  assert.equal(f.store.get('SELECT * FROM keys WHERE project=?', id), undefined)
  assert.equal((await owner(url + '?compact=1')).p.branches.length, 0)
  await owner(url + 'change', { intent: uid(), cmd }, 409)
  await owner(url + 'connect', { op: 'key', scope: 'write' }, 409)
  await owner(url + 'history')
  await manage('closeProject', 1)
  await owner(url + 'history', undefined, 409)
  const deadline = f.store.lifecycle(id).deadline
  assert.ok(deadline > Date.now() + recoveryWindow - 10000)
  purge(f.store, deadline - 1)
  await manage('restoreProject', 2)
  assert.equal((await owner(url)).p.candidates[0].stale, true)
  await owner(url + 'publish', { ...identity, code: old.code, password }, 409)
  assert.equal((await owner(url)).p.models.limit, 0)
  await manage('archiveProject', 3)
  await manage('closeProject', 4)
  const previous = f.store.read(id)
  purge(f.store, f.store.lifecycle(id).deadline)
  assert.equal((await owner('me')).projects.length, 0)
  assert.throws(() => f.store.save(previous))
  assert.equal(f.store.get('SELECT * FROM projects WHERE id=?', id), undefined)
})
