import assert from 'node:assert/strict'
import test from 'node:test'
import { compare, configured, draft, interpret } from '../src/models.ts'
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
