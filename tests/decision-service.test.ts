import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { hash, Store } from '../src/store.ts'
import { head, initialize, ref } from '../src/workflow.ts'
import { routing, updatePlatform, verifyModelVault, type Provider } from '../src/providers.ts'
import { availableModels } from '../src/catalog.ts'
import { evaluateModel, setPolicy } from '../src/integrations.ts'
import { inspect } from '../src/inspect-api.ts'
import { batch } from '../src/inspection.ts'
import { semanticReview } from '../src/carry.ts'
import { owner, simulated } from './decision-fixture.ts'

const model = 'drex-latest'
function installation(file = ':memory:') {
  const store = new Store(file)
  store.run('INSERT INTO users(id,name,password) VALUES(?,?,?)', owner.user, owner.name, 'dummy')
  store.run('INSERT INTO platform(singleton,owner) VALUES(1,?)', owner.user)
  const change = (op: object) =>
    updatePlatform(store, owner, { ...op, revision: routing(store).revision })
  const add = (name: string, url: string, secret = 'fixture-only') => {
    change({ op: 'service', details: { name, url }, secret })
    return routing(store).providers.at(-1)!
  }
  const assign = ({ id }: Provider) => {
    change({ op: 'assign', job: 'decision', choice: { provider: id, model, effort: 'auto' } })
    change({ op: 'daily', limits: [{ provider: id, model, limit: 5 }] })
  }
  const body = () => store.get<{ body: string }>('SELECT body FROM platform')!.body
  return { store, change, add, assign, body }
}

test('any service with the decision API of Jev can be added by address and answers semantic checks', async (t) => {
  const { store, change, add, assign, body } = installation()
  t.after(() => store.db.close())
  const sent: { url: string; auth: string; body?: any }[] = []
  t.mock.method(globalThis, 'fetch', async (dest: URL, opts: RequestInit) => {
    const { authorization: auth } = opts.headers as Record<string, string>
    assert.equal(opts.redirect, 'error')
    if (!opts.body) {
      sent.push({ url: String(dest), auth })
      // The shape that Nace documents for GET /v1/models.
      return Response.json({
        models: [
          { name: 'drex-max-v2', description: '', release_date: '2026-12-11', type: 'decision' },
          { name: model, description: '', release_date: '2026-12-20', alias_for: 'drex-max-v2' },
        ],
      })
    }
    const body = JSON.parse(String(opts.body))
    sent.push({ url: String(dest), auth, body })
    const { answers } = simulated(body.questions)
    // Fields that Nace adds to the reply of Jev.
    for (const a of Object.values(answers)) Object.assign(a, { confidence: 1 })
    return Response.json({ model: 'drex-max-v2', answers, evaluation_time_ms: 1, request_id: 'req_1' })
  })
  const nace = add('Nace', 'https://console.nace.ai/v1', 'first-secret')
  assert.deepEqual(
    [nace.host, nace.local, nace.enabled, nace.open],
    ['console.nace.ai', false, true, ['decision']],
  )
  assert.ok(!body().includes('first-secret'))
  assert.ok(!JSON.stringify(routing(store)).includes('secret'))
  assert.deepEqual(
    (await availableModels(store, owner, nace.id)).map((m) => m.id),
    [model, 'drex-max-v2'],
  )
  assert.deepEqual(sent.pop(), { url: 'https://console.nace.ai/v1/models', auth: 'Bearer first-secret' })
  // It answers semantic checks and nothing else.
  const choice = { provider: nace.id, model, effort: 'auto' }
  assert.throws(() => change({ op: 'assign', job: 'draft', choice }), /incompatible/)
  assign(nace)
  change({ op: 'connect', provider: nace.id, secret: 'second-secret' })
  assert.equal(routing(store).tasks.decision!.provider, nace.id)

  const p = initialize('Studio', studio(), owner)
  store.save(p)
  const probe = () =>
    evaluateModel(store, p.id, owner, {
      ...{ intent: uid(), job: 'decision', routeKey: routing(store).tasks.decision!.key },
      ...{ probe: true, consent: true },
    })
  assert.equal((await probe()).ok, true)
  assert.equal(sent[0].url, 'https://console.nace.ai/v1/systemone')
  sent.length = 0
  const check = async () => {
    const saved = store.read(p.id)
    const task = routing(store).tasks.decision!
    const b = saved.branches[0]
    const { plan, status } = semanticReview(saved, head(b), true, task)
    const packet = batch(plan, status.next, task.provider)
    await inspect(store, p.id, () => owner, {
      ...{ intent: uid(), user: owner.user, consent: true, routeKey: task.key },
      ...{ disclosure: hash(JSON.stringify(packet)), type: 'branch', id: b.id },
      ...{ revision: ref(b).rev, round: head(b).rounds?.length ?? 0 },
    })
  }
  await check()
  const [call] = sent
  assert.equal(call.url, 'https://console.nace.ai/v1/systemone')
  assert.equal(call.auth, 'Bearer second-secret')
  assert.equal(call.body.model, model)
  // Each question carries its own evidence, as for Jev.
  const asked = Object.values<any>(call.body.questions)
  for (const q of asked) assert.ok(q.instructions.evidence)
  assert.deepEqual([...new Set(asked.map((q) => q.type))].sort(), ['choice', 'noul'])
  const [round] = head(store.read(p.id).branches[0]).rounds!
  assert.deepEqual([round.provider, round.model, round.requestedModel], [nace.id, 'drex-max-v2', model])
  assert.equal(store.all('SELECT id FROM evaluations WHERE provider=?', nace.id).length, 2)

  // A project that once refused Jev did not agree to another service of its kind.
  setPolicy(store, p.id, owner, { revision: 0, disabled: ['jev'], limit: null, mcpCompare: false })
  await assert.rejects(check(), /Assignment changed/)
  assert.equal(sent.length, 1)

  change({ op: 'disconnect', provider: nace.id })
  const after = routing(store)
  assert.equal(after.tasks.decision, null)
  assert.ok(!after.providers.some((v) => v.id === nace.id))
  assert.deepEqual(after.daily, [])
  assert.ok(!body().includes(nace.id))
  assert.throws(() => change({ op: 'connect', provider: nace.id, secret: 'x' }), /not found/)
})

test('the address of a decision service is a public HTTPS name', (t) => {
  const { store, add } = installation()
  t.after(() => store.db.close())
  const url = (raw: string) => add(uid(), raw).url
  assert.equal(url('https://console.nace.ai'), 'https://console.nace.ai/v1')
  assert.equal(url('https://console.nace.ai/v1/systemone'), 'https://console.nace.ai/v1')
  assert.equal(url('https://example.com:8443/a/v1/'), 'https://example.com:8443/a/v1')
  for (const raw of [
    'http://console.nace.ai/v1',
    'https://localhost/v1',
    'https://127.0.0.1/v1',
    'https://2130706433/v1',
    'https://[::1]/v1',
    'https://host.docker.internal/v1',
    'https://metadata.google.internal./v1',
    'https://user:pass@example.com/v1',
    'https://example.com/v1?key=1',
    'not an address',
  ])
    assert.throws(() => url(raw), /public HTTPS address/, raw)
  add('Nace', 'https://console.nace.ai')
  assert.throws(() => add('nace', 'https://example.com'), /already taken/)
})

test('a backup check opens the keys of decision services too', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-service-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'db')
  const { store, add, change, body } = installation(file)
  t.after(() => store.db.close())
  add('Nace', 'https://console.nace.ai')
  change({ op: 'connect', provider: 'jev', secret: 'fixture-only' })
  assert.equal(verifyModelVault(file, body()), 2)
  const damaged = JSON.parse(body())
  damaged.services[0].secret = damaged.stored.jev.secret
  assert.throws(() => verifyModelVault(file, JSON.stringify(damaged)))
  // Settings of the version before know no services.
  delete damaged.services
  assert.equal(verifyModelVault(file, JSON.stringify(damaged)), 1)
})
