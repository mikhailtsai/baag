import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { symlinkSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { copyProduct } from '../src/product/copy.ts'
import { Product } from '../src/product/store.ts'
import { checksum, type Application, type Deployment } from '../src/product/contract.ts'
import { Engine } from '../src/product/engine.ts'
import { publicAPI, operatorAPI } from '../src/product/http.ts'
import { activate, serviceTarget } from '../src/runner/service.ts'
import { serviceExample } from '../src/runner/application.ts'
import { stableJson } from '../src/delivery/plan.ts'

const checks = [
  { key: 'case-1', label: 'Answer', item: 'test', source: 'rule', title: 'Quiz', expected: 'Correct' },
]
const template = serviceExample({
  phase: 'build',
  name: 'Quiz',
  lang: 'en',
  checks,
  briefs: [],
  removed: [],
})
const app: Application = {
  ...template,
  initial: { points: 0 },
  cases: [{ action: 'answer', key: 'case-1', input: { word: 'hola' } }],
  server:
    '({state,action,input})=>{if(action!=="answer")throw Error(); const ok=input.word==="hola"; return {state:{...state,points:state.points+Number(ok)},result:ok?"Correct":"Try again"}}',
}
function release(project: string, number: number, base: string | null, application = app): Deployment {
  const artifact = stableJson(application)
  return {
    format: 'baag-service-1',
    run: randomUUID(),
    project,
    release: number,
    base,
    artifact,
    digest: checksum(artifact),
    checks: checks.map(({ key, expected }) => ({ key, expected })),
  }
}
test('only guest JSON crosses the runtime boundary, field types and execution budgets hold after a failure', async (t) => {
  const e = new Engine()
  t.after(() => e.close())
  const attempt = (server: string) =>
    e.run({ ...app, server }, app.initial, { action: 'answer', input: { word: 'hola' } })
  const visible = await attempt(
    '({state})=>({state,result:[typeof process,typeof fetch,typeof require,typeof Worker,typeof setTimeout].join("/")})',
  )
  assert.equal(visible.result, 'undefined/undefined/undefined/undefined/undefined')
  await assert.rejects(attempt('({state})=>({state:{points:false},result:"wrong"})'))
  await assert.rejects(attempt('({state})=>({state:{points:1,extra:"oops"},result:"wrong"})'))
  await assert.rejects(attempt('()=>{for(;;){}}'))
  assert.equal((await attempt(app.server)).state.points, 1)
})
test('starting a product never repurposes a studio database or a symbolic link', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'product-identity-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'studio.sqlite'),
    link = join(dir, 'link')
  const original = new DatabaseSync(file)
  original.exec('CREATE TABLE studio(value TEXT)')
  original.close()
  symlinkSync(file, link)
  for (const path of [file, link])
    assert.throws(() => new Product(path, randomUUID(), 'http://127.0.0.1:7420'), /wrongDatabase/)
  const check = new DatabaseSync(file, { readOnly: true })
  assert.deepEqual(
    check
      .prepare('SELECT name FROM sqlite_schema')
      .all()
      .map((x) => x.name),
    ['studio'],
  )
  check.close()
  await assert.rejects(copyProduct(file, join(dir, 'copy')))
})
test('a trial rejects writes and expires safely, an interrupted switch reopens on the last confirmed version', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'product-'))
  const file = join(root, 'service.sqlite'),
    id = randomUUID()
  const start = () => new Product(file, id, 'http://127.0.0.1:7420')
  let product = start()
  t.after(() => {
    product.close()
    rmSync(root, { recursive: true, force: true })
  })
  const one = release(id, 1, null)
  const first = await product.prepare(one)
  assert.ok(first.ticket)
  assert.equal(product.active(), undefined)
  product.switch(first.ticket)
  await assert.rejects(
    product.act('one', {
      request: randomUUID(),
      revision: 0,
      release: one.run,
      action: 'answer',
      input: {},
    }),
    /updating/,
  )
  product.confirm(first.ticket)
  const second = await product.prepare(release(id, 2, one.run))
  product.switch(second.ticket!)
  product.expire(Date.now() + 32000)
  assert.equal(product.active()?.meta.run, one.run)
  assert.throws(() => product.confirm(second.ticket!))
  const third = await product.prepare(release(id, 3, one.run))
  product.switch(third.ticket!)
  product.close()
  product = start()
  assert.equal(product.active()?.meta.run, one.run)
  assert.throws(() => new Product(file, randomUUID(), product.target.origin), /wrongInstallation/)
  assert.throws(() => product.confirm(third.ticket!))
})
test('real HTTP and private deployment socket: per-visitor writes, atomic revisions, migration, rollback and recovery', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'product-http-'))
  const web = createServer()
  web.listen(0, '127.0.0.1')
  await once(web, 'listening')
  const address = web.address()
  assert.ok(address && typeof address === 'object')
  const origin = 'http://127.0.0.1:' + address.port
  const project = randomUUID()
  const product = new Product(join(dir, 'db.sqlite'), project, origin)
  const api = publicAPI(product)
  let drop = false
  web.on('request', (req, res) => {
    if (drop && req.url === '/_baag/health' && !req.headers['x-baag-probe']) {
      res.writeHead(503).end()
      return
    }
    api(req, res)
  })
  const old = process.env.BAAG_PRODUCT_SOCKET
  process.env.BAAG_PRODUCT_SOCKET = join(dir, 'control.sock')
  const control = createServer(operatorAPI(product))
  control.listen(process.env.BAAG_PRODUCT_SOCKET)
  await once(control, 'listening')
  t.after(() => {
    for (const listener of [web, control]) {
      listener.closeAllConnections()
      listener.close()
    }
    product.close()
    if (old === undefined) delete process.env.BAAG_PRODUCT_SOCKET
    else process.env.BAAG_PRODUCT_SOCKET = old
    rmSync(dir, { recursive: true, force: true })
  })
  const destination = await serviceTarget()
  assert.deepEqual(destination, product.target)
  const deploy = (bundle: Deployment) => activate(destination, bundle, AbortSignal.timeout(12000))
  const first = release(project, 1, null)
  assert.equal((await fetch(origin)).status, 404)
  const complete = await deploy(first)
  assert.deepEqual(complete, { output: { observed: checksum(JSON.stringify(first)) } })
  assert.deepEqual(await deploy(first), complete)
  assert.deepEqual(await deploy({ ...first, checks: [{ key: 'case-1', expected: 'Changed' }] }), {
    failure: 'serviceConflict',
  })
  assert.deepEqual(await deploy({ ...first, base: randomUUID() }), { failure: 'serviceConflict' })
  assert.equal(product.db.prepare("SELECT count(*) n FROM events WHERE event='confirmed'").get()?.n, 1)
  const root = await fetch(origin)
  const cookie = (await fetch(origin + '/api/state')).headers.getSetCookie()[0]
  assert.match(cookie, /HttpOnly; SameSite=Strict/)
  const session = cookie.split(';')[0]
  const body = await root.text()
  assert.ok(!body.includes(app.server))
  assert.equal((await fetch(origin + '/control')).status, 404)
  const read = async (key = '') =>
    (await fetch(origin + '/api/state', { headers: { cookie: key } })).json()
  const send = (command: unknown, from = origin) =>
    fetch(origin + '/api/act', {
      method: 'POST',
      headers: { cookie: session, origin: from, 'content-type': 'application/json' },
      body: JSON.stringify(command),
    })
  const command = {
    request: randomUUID(),
    release: first.run,
    revision: 0,
    action: 'answer',
    input: { word: 'hola' },
  }
  assert.equal((await send(command, 'https://untrusted.invalid')).status, 403)
  const responses = await Promise.all([send(command), send(command)])
  assert.deepEqual(await Promise.all(responses.map((r) => r.json())), [
    { result: 'Correct', revision: 1 },
    { result: 'Correct', revision: 1 },
  ])
  assert.equal((await send({ ...command, input: { word: 'wrong' } })).status, 409)
  assert.equal((await read(session)).state.points, 1)
  assert.equal((await read()).state.points, 0)
  const race = await Promise.all(
    [0, 1].map(() => send({ ...command, revision: 1, request: randomUUID() })),
  )
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409])
  const incompatible = release(project, 2, first.run, { ...app, initial: { points: 'wrong' } })
  assert.deepEqual(await deploy(incompatible), { failure: 'schemaConflict' })
  const wrong = release(project, 2, first.run, { ...app, server: '({state})=>({state,result:"Wrong"})' })
  assert.deepEqual(await deploy(wrong), { failure: 'serviceCheck' })
  const second = release(project, 2, first.run, { ...app, initial: { ...app.initial, badges: [] } })
  drop = true
  assert.deepEqual(await deploy(second), { failure: 'siteUnconfirmed' })
  drop = false
  assert.equal(product.active()?.meta.run, first.run)
  assert.deepEqual((await read(session)).state, { points: 2 })
  assert.ok('output' in (await deploy(second)))
  assert.deepEqual((await read(session)).state, { points: 2, badges: [] })
  assert.equal((await send({ ...command, revision: 2, request: randomUUID() })).status, 409)
  assert.equal(
    (await send({ ...command, release: second.run, revision: 2, request: randomUUID() })).status,
    200,
  )
  assert.equal((await read(session)).state.points, 3)
  assert.deepEqual(await deploy(first), { failure: 'serviceConflict' })
  assert.deepEqual(await deploy(release(project, 3, first.run)), { failure: 'serviceConflict' })
  assert.deepEqual(
    await activate({ ...destination, service: randomUUID() }, second, AbortSignal.timeout(1000)),
    { failure: 'deployConfig' },
  )
  assert.ok(product.check())
  const archive = join(dir, 'archive.sqlite')
  assert.deepEqual(await copyProduct(join(dir, 'db.sqlite'), archive), {
    release: 2,
    visitors: 1,
    receipts: 3,
  })
  assert.equal(statSync(archive).mode & 0o777, 0o600)
  await assert.rejects(copyProduct(join(dir, 'db.sqlite'), archive))
  const restoredPath = join(dir, 'recovered.sqlite')
  await copyProduct(archive, restoredPath)
  const recovered = new Product(restoredPath, project, origin)
  try {
    assert.equal(recovered.target.service, product.target.service)
    assert.equal(recovered.active()?.meta.run, second.run)
    assert.deepEqual(recovered.read(checksum(session.split('=')[1])).state, { points: 3, badges: [] })
  } finally {
    recovered.close()
  }
})
