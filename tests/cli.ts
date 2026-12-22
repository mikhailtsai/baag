// Optional acceptance test with the real local CLIs and a synthetic loopback
// provider. Never copy the operator's CLI configuration into this directory.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { probe, perform } from '../src/runner/harness.ts'
import { example } from '../src/runner/site.ts'

const home = await mkdtemp(join(tmpdir(), 'baag-cli-test-'))
const cases = [
  {
    key: 'case-1',
    label: 'Try again',
    expected: 'Points stay the same.',
    item: 'attempt',
    title: 'Lesson',
    source: 'rule',
  },
]
const input = {
  phase: 'build',
  lang: 'en',
  name: 'Synthetic school',
  checks: cases,
  briefs: ['Repeat a Spanish lesson.'],
  removed: [],
} as const
const job = { ...input, briefs: [...input.briefs], removed: [] }
const html = example(job)
let seen = 0,
  tools = false
const server = createServer(async (req, res) => {
  let data = ''
  req.setEncoding('utf8')
  for await (const chunk of req) data += chunk
  const body = JSON.parse(data || '{}')
  if (!body.messages) {
    res.writeHead(404)
    res.end('{}')
    return
  }
  if (JSON.stringify(body.messages).includes('Synthetic school')) seen++
  if (body.tools?.length) tools = true
  const message = {
    id: 'msg_local',
    model: body.model,
    type: 'message',
    role: 'assistant',
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 24, output_tokens: 1 },
  }
  const usage = { input_tokens: 24, output_tokens: 200 }
  const answer = { ...message, content: [{ type: 'text', text: html }], stop_reason: 'end_turn', usage }
  if (!body.stream) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(answer))
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  function event(type: string, fields: object) {
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields }) + '\n\n')
  }
  event('message_start', { message })
  event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
  event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: html } })
  event('content_block_stop', { index: 0 })
  event('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage })
  event('message_stop', {})
  res.end()
})
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const origin = 'http://127.0.0.1:' + addr.port
  for (const k of ['HOME', 'XDG_CONFIG_HOME', 'PI_CODING_AGENT_DIR', 'CLAUDE_CONFIG_DIR'])
    process.env[k] = home
  delete process.env.XDG_RUNTIME_DIR
  process.env.ANTHROPIC_BASE_URL = origin
  process.env.ANTHROPIC_API_KEY = 'synthetic-local-only'
  await writeFile(
    join(home, 'models.json'),
    JSON.stringify({
      providers: {
        fixture: {
          baseUrl: origin,
          api: 'anthropic-messages',
          apiKey: 'synthetic-local-only',
          models: [{ id: 'lesson' }],
        },
      },
    }),
  )
  for (const h of ['pi', 'claude'] as const) {
    const version = await probe(h)
    seen = 0
    tools = false
    const result = await perform(
      h,
      version,
      h === 'pi' ? 'fixture/lesson' : undefined,
      job,
      AbortSignal.timeout(25000),
    )
    console.log(h, version, 'local requests', seen, 'tools', tools, 'result', result.failure ?? 'ok')
    assert.ok(seen > 0)
    assert.equal(tools, false)
    assert.ok(result.clean && result.output === html)
  }
} finally {
  server.close()
  server.closeAllConnections()
  await rm(home, { recursive: true, force: true })
}
