// Optional acceptance test with the real local CLIs and a synthetic loopback
// provider. Never copy the operator's CLI configuration into this directory.
import { execFileSync } from 'node:child_process'
import { readRepository } from '../src/runner/repository.ts'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { repositoryFixture } from './git-fixture.ts'
import { uid } from '../src/graph.ts'
import { inspectBundle } from '../src/delivery/repository.ts'
import { hash } from '../src/store.ts'
import assert from 'node:assert/strict'
import { probe, perform } from '../src/runner/harness.ts'
import { serviceExample } from '../src/runner/application.ts'
import { inspectApplication } from '../src/product/contract.ts'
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
let response = html
let context = ''
delete process.env.BAAG_REPOSITORY
const repo = repositoryFixture(home)
const scope = { project: uid(), plan: hash('plan'), release: 1, source: repo.source }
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
  context = JSON.stringify(body.messages)
  if (context.includes('Synthetic school')) seen++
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
  const answer = {
    ...message,
    content: [{ type: 'text', text: response }],
    stop_reason: 'end_turn',
    usage,
  }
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
  event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: response } })
  event('content_block_stop', { index: 0 })
  event('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage })
  event('message_stop', {})
  res.end()
})
try {
  if (process.env.BAAG_TEST_REPO === '1') {
    const image = execFileSync('docker', ['build', '--quiet', 'examples/site-builder'], {
      encoding: 'utf8',
    })
      .trim()
      .split('\n')
      .at(-1)!
    const adapter = execFileSync('docker', ['image', 'inspect', image, '--format', '{{.Id}}'], {
      encoding: 'utf8',
    }).trim()
    await mkdir(join(repo.dir, 'src'))
    const script = html.split('<script>').at(-1)!.split('</script>')[0]
    await writeFile(join(repo.dir, 'src/app.ts'), 'const typed: number = 1;\n' + script)
    await writeFile(
      join(repo.dir, 'public/index.html'),
      html.replace('<script>' + script + '</script>', '<script src="/app.js"></script>'),
    )
    repo.git('add', 'src/app.ts', 'public/index.html')
    repo.git('commit', '-qm', 'Adapter fixture')
    repo.select(['public/index.html', 'src/app.ts'], adapter)
    const repository = { ...scope, source: readRepository().source }
    const built = await perform(
      'local',
      await probe('local'),
      undefined,
      { ...job, repository },
      AbortSignal.timeout(20000),
    )
    assert.ok(built.clean && typeof built.output === 'string')
    const bundle = inspectBundle(JSON.parse(built.output), repository)
    assert.deepEqual(
      bundle.web?.map((f) => f.path),
      ['public/index.html', 'public/app.js'],
    )
    assert.ok(!bundle.web![1].text.includes(': number'))
    const verified = await perform(
      'browser',
      await probe('browser'),
      undefined,
      { phase: 'verify', repository: true, checks: cases, html: built.output },
      AbortSignal.timeout(45000),
    )
    assert.ok(verified.clean && verified.output && !verified.failure)
    console.log('OK: fixed offline build image, TypeScript sources, browser checks of the emitted assets')
    repo.select()
    scope.source = readRepository().source
  }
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
    response = html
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
    const previous = serviceExample(job)
    const app = { ...previous, initial: { ...previous.initial, points: 0 } }
    response = JSON.stringify(app)
    const resultApp = await perform(
      h,
      version,
      h === 'pi' ? 'fixture/lesson' : undefined,
      { ...job, service: { previous: JSON.stringify(previous) } },
      AbortSignal.timeout(25000),
    )
    assert.equal(resultApp.failure, undefined)
    assert.deepEqual(inspectApplication(resultApp.output, cases), app)
    assert.ok(
      context.includes('baag-app-1') && context.includes('baag.act') && context.includes('previous'),
    )
    assert.equal(tools, false)
    console.log(h, 'application and server contract received, additive update validated')
    const script = html.split('<script>').at(-1)!.split('</script>')[0]
    const page = html.replace('<script>' + script + '</script>', '<script src="/app.js"></script>')
    response = JSON.stringify({
      changes: [
        { path: 'public/index.html', text: page },
        { path: 'public/app.js', text: script },
      ],
    })
    const repoResult = await perform(
      h,
      version,
      h === 'pi' ? 'fixture/lesson' : undefined,
      { ...job, repository: scope },
      AbortSignal.timeout(25000),
    )
    assert.ok(repoResult.clean && typeof repoResult.output === 'string')
    assert.ok(
      context.includes('Original asset') &&
        !context.includes('staged local change') &&
        !context.includes('unselected fixture marker'),
    )
    assert.equal(tools, false)
    const b = inspectBundle(JSON.parse(repoResult.output), scope)
    assert.equal(b.files[0].text, script)
    if (process.env.BAAG_TEST_REPO === '1') {
      const ready = await perform(
        'browser',
        await probe('browser'),
        undefined,
        { phase: 'verify', repository: true, checks: cases, html: repoResult.output },
        AbortSignal.timeout(45000),
      )
      assert.ok(ready.clean && ready.output && !ready.failure)
    }
    console.log(h, 'repository edits validated, only selected committed files disclosed')
  }
} finally {
  server.close()
  server.closeAllConnections()
  await rm(home, { recursive: true, force: true })
}
