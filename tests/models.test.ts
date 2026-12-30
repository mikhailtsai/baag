import { offers } from '../src/catalog.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { compare, configured, draft, interpret, post } from '../src/models.ts'
import { studio } from '../src/studio.ts'
import { uid } from '../src/graph.ts'

const scores = { contradiction: 0.97, neutral: 0.02, entailment: 0.01 }
const answers = {
  relation: { type: 'choice', choice: 'contradiction', probabilities: scores, confidence: 0.97 },
}
test('ambiguous or invalid decisions cannot silently become a pass', () => {
  assert.equal(interpret(scores, true).label, 'contradiction')
  assert.equal(interpret({ contradiction: 0.7, neutral: 0.2, entailment: 0.1 }, true).label, 'neutral')
  assert.equal(interpret({ answers }, false).label, 'contradiction')
  assert.throws(() => interpret({ ...scores, neutral: 0.5 }, true))
  assert.throws(() =>
    interpret({ answers: { relation: { ...answers.relation, choice: 'entailment' } } }, false),
  )
  assert.throws(() => interpret({ label: 'neutral' }, true))
  assert.throws(() => interpret({ answers: { relation: { type: 'choice', choice: 'neutral' } } }, false))
  assert.equal(configured({ MODEL_CALL_LIMIT: 'Infinity' }).limit, 0)
  assert.equal(configured({ NLI_URL: 'https://example.com/compare' }).local, null)
  assert.ok(configured({ NLI_URL: 'http://127.0.0.1:8090' }).local)
})
test('Gemini, Jev and MiniLM adapters pass two descriptions only, without project metadata', async (t) => {
  const [a, b] = studio()
  const token = uid()
  const cfg = {
    NLI_URL: 'http://decision:8090',
    GOOGLE_CLOUD_PROJECT: 'test-project',
    GOOGLE_ACCESS_TOKEN: token,
    JEV_API_KEY: token,
    JEV_MODEL: 'jev-test',
  }
  const data = { premise: a.text, hypothesis: b.text }
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (endpoint: URL, options: RequestInit) => {
    const url = endpoint.href
    calls.push(url)
    assert.equal(options.redirect, 'error')
    const body = JSON.parse(String(options.body))
    if (url === cfg.NLI_URL + '/compare') {
      assert.equal(new Headers(options.headers).has('authorization'), false)
      assert.deepEqual(body, data)
      return Response.json(scores)
    }
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + token)
    assert.equal(body.questions.relation.type, 'choice')
    assert.deepEqual(Object.keys(body.questions.relation.criteria).sort(), Object.keys(scores).sort())
    const gemini = url.includes('aiplatform.googleapis.com')
    assert.equal(body.model, gemini ? 'gemini-decision-2' : 'jev-test')
    assert.deepEqual(JSON.parse(body[gemini ? 'input' : 'state']), data)
    assert.equal(JSON.stringify(body).includes(a.source), false)
    return Response.json({ answers })
  })
  for (const provider of ['local', 'gemini', 'jev'] as const) {
    const result = await compare(provider, a, b, cfg)
    assert.equal(result.label, 'contradiction')
    assert.equal(result.provider, provider)
  }
  assert.deepEqual(calls, [
    'http://decision:8090/compare',
    'https://aiplatform.googleapis.com/v1/projects/test-project/locations/global/decisions',
    'https://api.typesafe.ai/v1/systemone',
  ])
})
test('a generative model may only return a complete draft', async (t) => {
  const cfg = { LLM_URL: 'https://provider.invalid/v1/chat/completions', LLM_MODEL: 'test' }
  let finish = 'length'
  const request = t.mock.method(globalThis, 'fetch', async (_: URL, opts: RequestInit) => {
    const body = JSON.parse(String(opts.body))
    assert.deepEqual(body.messages[1], { role: 'user', content: 'Оригинал' })
    assert.equal(body.tools, undefined)
    return Response.json({ choices: [{ finish_reason: finish, message: { content: 'Предложение' } }] })
  })
  await assert.rejects(draft('Оригинал', cfg))
  finish = 'stop'
  assert.deepEqual(await draft('Оригинал', cfg), { model: 'test', text: 'Предложение' })
  await assert.rejects(draft('Оригинал', { ...cfg, LLM_URL: 'http://external.invalid' }))
  assert.equal(request.mock.callCount(), 2)
})

test('the address decides how a Google key is sent, and a wrong key is named', async (t) => {
  const seen: (string | null)[][] = []
  let bad = false
  t.mock.method(globalThis, 'fetch', async (_: URL, opts: RequestInit) => {
    const headers = new Headers(opts.headers)
    seen.push([headers.get('authorization'), headers.get('x-goog-api-key')])
    if (bad)
      return Response.json({ error: { details: [{ reason: 'API_KEY_INVALID' }] } }, { status: 400 })
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Text' } }] })
  })
  const studio = 'https://generativelanguage.googleapis.com/v1beta/'
  // A studio that an earlier version set up for drafts in the format of OpenAI.
  const LLM_URL = studio + 'openai/chat/completions'
  await draft('Text', { LLM_URL, LLM_MODEL: 'test', LLM_API_KEY: 'key' })
  await post(studio + 'decisions', {}, 'key')
  await post('https://aiplatform.googleapis.com/v1/x', {}, 'token')
  assert.deepEqual(seen, [
    ['Bearer key', null],
    [null, 'key'],
    ['Bearer token', null],
  ])
  bad = true
  await assert.rejects(post(studio + 'decisions', {}, 'key'), /refused this key/)
})

test('model lists keep only what a task can use and prefer what the provider says', () => {
  const now = Date.parse('2026-12-24')
  const text = { input: ['text'], output: ['text'] }
  assert.deepEqual(
    offers(
      'opencode',
      {
        data: [
          { id: 'a', type: 'chat', modalities: text, api: { responses: {} } },
          { id: 'b', type: 'chat', modalities: text, api: { 'chat-completions': {} } },
          { id: 'c', type: 'chat', modalities: text, api: { messages: {} } },
          { id: 'd', type: 'embedding' },
        ],
      },
      now,
    ),
    [
      { id: 'a', images: false, ends: undefined, format: undefined },
      { id: 'b', images: false, ends: undefined, format: 'chat' },
    ],
  )
  const io = (input: string[], output: string[]) => ({
    architecture: { input_modalities: input, output_modalities: output },
  })
  assert.deepEqual(
    offers(
      'openrouter',
      {
        data: [
          { id: 'maker/sees', created: 2, ...io(['text', 'image'], ['text']) },
          { id: 'maker/draws', created: 3, ...io(['text'], ['image']) },
          { id: 'maker/odd', created: 1, architecture: 'changed' },
          { id: 'not a name', created: 4 },
        ],
      },
      now,
    ).map((o) => [o.id, o.images]),
    [
      ['maker/sees', true],
      ['maker/odd', undefined],
    ],
  )
  const jev = {
    models: [
      { name: 'old', release_date: '2026-01-01' },
      { name: 'new', release_date: '2026-09-15' },
    ],
  }
  assert.deepEqual(
    offers('jev', jev, now).map((o) => o.id),
    ['jev-1.16.0', 'new', 'old'],
  )
  // The list of TypeSafe.ai can name the exact version itself one day.
  const exact = { models: [...jev.models, { name: 'jev-1.16.0', release_date: '2026-06-01' }] }
  assert.deepEqual(
    offers('jev', exact, now).map((o) => o.id),
    ['new', 'jev-1.16.0', 'old'],
  )
  const google = { publisherModels: [{ name: 'publishers/google/models/a-model' }] }
  assert.equal(offers('gemini', google, now)[0].id, 'a-model')
  const gone = [{ id: 'x', shutdown_date: '2026-12-11' }]
  assert.deepEqual(offers('openai', { data: gone }, now), [])
  assert.throws(() => offers('openai', { error: 'no' }))
})
