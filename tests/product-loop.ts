// Synthetic project only. No studio, product data or provider accounts from the operator.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { perform } from '../src/runner/harness.ts'
import { serviceExample } from '../src/runner/application.ts'
import { fixture } from './fixture.ts'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { ref } from '../src/workflow.ts'
import { automationStatus, maintainAutomation } from '../src/delivery/automation.ts'
import { readRun } from '../src/delivery/control.ts'

assert.ok(
  existsSync('dist/index.html'),
  'The studio UI is missing. Run npm run build before test:product.',
)
const dir = mkdtempSync(join(tmpdir(), 'baag-check-'))
const data = join(dir, 'data')
mkdirSync(data, { mode: 0o700 })
const f = await fixture(true)
const chrome = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROMIUM_PATH || execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(),
})
const page = await chrome.newPage({ viewport: { width: 1300, height: 1000 }, locale: 'en-US' })
page.setDefaultTimeout(8500)
const password = uid()
const post = async (path: string, body: unknown) => {
  const res = await page.request.post(f.origin + '/api/' + path, {
    headers: { Origin: f.origin },
    data: body,
  })
  assert.ok(res.ok(), path + ' returned ' + res.status())
  return res.json()
}
const server = createServer()
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const address = server.address()
assert.ok(address && typeof address === 'object')
server.close()
await once(server, 'close')
const origin = 'http://127.0.0.1:' + address.port
await post('login', { name: 'test-owner', password })
const { id } = await post('projects', { name: 'Forma Studio', graph: studio() })
const base = 'projects/' + id + '/'
const project = f.origin + '/?project=' + id
const env = {
  ...process.env,
  BAAG_PRODUCT_DIR: data,
  BAAG_PRODUCT_PROJECT: id,
  BAAG_PRODUCT_PORT: String(address.port),
  BAAG_PRODUCT_USER: process.getuid!() + ':' + process.getgid!(),
}
function compose(...args: string[]) {
  return execFileSync(
    'docker',
    ['compose', '-p', 'baag-product-test-' + id, '-f', 'compose.product.yaml', ...args],
    { env, timeout: 150000, stdio: 'pipe', encoding: 'utf8' },
  )
}
const worker = (kind: string, name: string) => {
  const p = spawn(process.execPath, ['src/runner/client.ts', kind, project, name], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      DOCKER_HOST: process.env.DOCKER_HOST,
      XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
      BAAG_RUNNER_DIR: dir,
      ...(kind === 'devops' ? { BAAG_PRODUCT_SOCKET: join(data, 'control.sock') } : {}),
    },
    stdio: 'pipe',
  })
  let code = ''
  p.stdout.on('data', (buf) => {
    const m = (buf as Buffer).toString().match(/Pairing code (\d{8})/)
    if (m) code = m[1]
  })
  p.stderr.on('data', (buf) => console.log(kind, String(buf).slice(0, 160)))
  return { p, name, code: () => code, exit: once(p, 'exit') }
}
const workers: ReturnType<typeof worker>[] = []
// A cancelled acceptance run must not leave a restarting product on the host.
function removeStack() {
  compose('down')
  rmSync(dir, { recursive: true, force: true })
}
const interrupt = () => {
  for (const w of workers) w.p.kill('SIGTERM')
  try {
    removeStack()
  } finally {
    process.exit(143)
  }
}
process.once('SIGTERM', interrupt)
process.once('SIGINT', interrupt)
const status = () => automationStatus(f.store, id, true, Date.now())
async function until(ready: () => boolean) {
  for (let k = 0; k < 450; k++) {
    if (ready()) return
    assert.ok(
      workers.every((w) => w.p.exitCode === null),
      'Runner stopped',
    )
    await wait(200)
  }
  throw Error('Timed out at ' + JSON.stringify(status().cycle))
}
const timer = setInterval(() => maintainAutomation(f.store, Date.now()), 300)
const btn = (name: string) => page.getByRole('button', { name, exact: true })
const dialog = page.locator('dialog')
const shot = (name: string) => page.screenshot({ path: 'test-results/product-' + name + '.png' })
async function confirm(name: string) {
  await dialog.getByLabel('Account password').fill(password)
  await dialog.getByRole('button', { name, exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
}
async function approve(release: number) {
  const p = f.store.read(id)
  const { id: candidate } = await post(base + 'change', {
    intent: uid(),
    cmd: { op: 'build', name: 'Lessons', base: release - 1, branches: [ref(p.branches.at(-1)!)] },
  })
  await page.goto(project + '&candidate=' + candidate)
  await btn('Approve release').click()
  await dialog.getByRole('checkbox').check()
  await btn('Request confirmation').click()
  await dialog.getByText(origin, { exact: false }).waitFor()
  await dialog.locator('input[type=password]').fill(password)
  const reply = page.waitForResponse((r) => r.url().endsWith('/publish'))
  await btn('Release R' + release).click()
  assert.equal((await reply).status(), 200)
  await page.goto('about:blank')
  await until(() => status().cycle?.release === release && status().cycle?.stage === 'live')
  assert.ok(status().observed)
  console.log('Verified R' + release + ' at the product origin after closing the studio')
}
try {
  const checks = [
    { item: 'a', title: 'Exercise', label: 'Click', expected: 'Done', source: 'a', key: 'case-1' },
  ]
  const mock = serviceExample({
    phase: 'build',
    name: 'Quiz',
    lang: 'en',
    checks,
    briefs: [],
    removed: [],
  })
  mock.html = `<!doctype html><html><body><script src="/baag.js"></script><button data-case="case-1" onclick="document.getElementById('reply').textContent='Done'">Click</button><output id="reply" data-result="case-1"></output></body></html>`
  const image = execFileSync(
    'docker',
    ['image', 'inspect', 'baag-verifier:local', '--format', '{{.Id}}'],
    { encoding: 'utf8' },
  ).trim()
  const fake = await perform(
    'browser',
    image,
    undefined,
    { phase: 'verify', checks, html: JSON.stringify(mock), service: true },
    AbortSignal.timeout(25000),
  )
  assert.equal(fake.finding?.reason, 'outcome')
  console.log('Rejected a page showing the correct text without a server call')
  compose('up', '-d', '--build', '--wait')
  assert.equal((await fetch(origin)).status, 404)
  workers.push(worker('devops', 'School API'), worker('browser', 'Chromium'), worker('local', 'Workshop'))
  await until(() => workers.every((w) => !!w.code()))
  assert.equal((await page.goto(project + '&view=delivery'))?.status(), 200, 'Studio delivery page')
  for (const w of workers) {
    await page
      .locator('.worker')
      .filter({ hasText: w.name })
      .getByRole('button', { name: 'Connect runner' })
      .click()
    await dialog.getByLabel('Pairing code').fill(w.code())
    await confirm('Connect runner')
  }
  await until(() => Object.values(status().roles).every((s) => s === 'ready'))
  await btn('Refresh').click()
  const panel = page.locator('.automation')
  await panel.getByText('Set up delivery on release').click()
  for (const label of ['Build runner', 'Test runner'])
    await panel.getByLabel(label).selectOption({ index: 1 })
  const service = await panel
    .getByLabel('Deployment target')
    .locator('option')
    .filter({ hasText: origin })
    .getAttribute('value')
  assert.ok(service)
  await panel.getByLabel('Deployment target').selectOption(service)
  await panel.evaluate((e) => e.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await shot('settings')
  await btn('Enable automatic delivery').click()
  await confirm('Enable automatic delivery')
  await panel.getByText('On release', { exact: true }).waitFor()
  await approve(1)
  const visitor = await chrome.newPage({ viewport: { width: 390, height: 844 } })
  visitor.setDefaultTimeout(7000)
  await visitor.goto(origin)
  await visitor.locator('button[data-case="case-1"]').click()
  await visitor.locator('output[data-result="case-1"]').waitFor({ state: 'visible' })
  const progress = () => visitor.locator('#progress').filter({ hasText: '1 / 2' }).waitFor()
  await progress()
  await visitor.screenshot({ path: 'test-results/product-lesson.png' })
  compose('stop', 'product')
  await until(() => !status().observed)
  assert.equal(status().cycle?.reason, 'serviceUnavailable')
  compose('start', 'product')
  await until(() => status().observed)
  console.log('Confirmed loss of service and recovery with no new work order')
  await composeReady()
  await visitor.reload()
  await progress()
  const other = await chrome.newPage()
  await other.goto(origin)
  await other.locator('#progress').filter({ hasText: '0 / 2' }).waitFor()
  const fresh = await post(base + 'change', {
    intent: uid(),
    cmd: { op: 'branch', base: 1, name: 'Update' },
  })
  await post(base + 'change', {
    intent: uid(),
    cmd: {
      op: 'patch',
      branch: ref(f.store.read(id).branches.find((b) => b.id === fresh.id)!),
      item: 'refund',
      fields: { title: 'Class credit policy' },
      note: 'New label',
    },
  })
  await approve(2)
  assert.equal(readRun(f.store, id, 2)?.service?.base, readRun(f.store, id, 1)?.id)
  await visitor.reload()
  await progress()
  assert.equal((await (await fetch(origin + '/_baag/health')).json()).release, 2)
  await page.goto(project + '&view=delivery')
  await panel.getByText(/R2.*Deployment verified/).waitFor()
  await shot('live')
  console.log(
    'OK: 3 signed CLI processes, private socket, separate Docker application, Chromium, data retained after restart and upgrade, visitor isolation',
  )
} catch (e) {
  await shot('error').catch(() => {})
  console.error('Last stage', status().cycle?.stage, status().cycle?.reason)
  throw e
} finally {
  clearInterval(timer)
  for (const w of workers) w.p.kill('SIGTERM')
  await Promise.all(workers.map((w) => w.exit))
  await chrome.close()
  f.close()
  process.off('SIGTERM', interrupt)
  process.off('SIGINT', interrupt)
  removeStack()
}
async function composeReady() {
  for (let k = 0; k < 60; k++) {
    if (
      await fetch(origin + '/_baag/health').then(
        (r) => r.ok,
        () => false,
      )
    )
      return
    await wait(150)
  }
  throw Error('Product unavailable after restart')
}
