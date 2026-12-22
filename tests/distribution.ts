// Run only against an unpacked bundle. All volumes, accounts and passkeys here
// are disposable. No shell configuration, provider account or active studio.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { chromium } from 'playwright-core'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import manifest from '../package.json' with { type: 'json' }

async function port() {
  const s = createServer()
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  const a = s.address()
  assert.ok(a && typeof a === 'object')
  s.close()
  await once(s, 'close')
  return String(a.port)
}
assert.ok(process.argv[2], 'Pass the extracted release directory')
const cwd = resolve(process.argv[2])
assert.match(readFileSync(join(cwd, 'REVISION'), 'utf8').trim(), /^[a-f0-9]{40}$/)
const name = 'baag-check-' + uid()
const env: NodeJS.ProcessEnv = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  DOCKER_HOST: process.env.DOCKER_HOST,
  XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
  COMPOSE_PROJECT_NAME: name,
  BAAG_PORT: await port(),
  COMPOSE_DISABLE_ENV_FILE: '1',
}
const address = 'http://localhost:' + env.BAAG_PORT
function run(command: string, args: string[], fail = false) {
  let output = ''
  try {
    output = execFileSync(command, args, {
      cwd,
      env,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 150000,
      maxBuffer: 12 * 1024 * 1024,
    })
  } catch (e) {
    if (fail && (e as { status: number }).status === 1) return ''
    console.error(String((e as { stderr?: string }).stderr ?? '').slice(-450))
    throw new Error('Failed ' + command + ' ' + args[0])
  }
  assert.ok(!fail, 'Unexpected success of ' + args[0])
  return output
}
const compose = (...args: string[]) => run('docker', ['compose', ...args])
const cmd = (...args: string[]) => run('./baag', args)
const clean = () => {
  const config = JSON.parse(compose('config', '--format', 'json'))
  assert.equal(config.name, name)
  assert.equal(config.volumes.data.name, name + '_data')
  compose('down', '--volumes', '--remove-orphans')
}
const temp = mkdtempSync(join(tmpdir(), 'baag-distribution-'))
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROMIUM_PATH || execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(),
})
const page = await browser.newPage({ viewport: { width: 1350, height: 960 }, locale: 'en-US' })
page.setDefaultTimeout(10000)
const btn = (name: string) => page.getByRole('button', { name, exact: true })
const client = new Client({ name: 'BAAG release verification', version: manifest.version })
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await client.callTool({ name, arguments: args })
  assert.ok(!r.isError, name)
  return JSON.parse((r.content as { text: string }[])[0].text)
}
function runner(harness: 'local' | 'browser', project: string) {
  const worker = spawn(process.execPath, ['src/runner/client.ts', harness, project, harness], {
    cwd,
    env: { ...env, BAAG_RUNNER_DIR: temp },
    stdio: 'pipe',
  })
  let code = ''
  const closed = once(worker, 'close')
  worker.stdout.on('data', (data) => {
    const match = String(data).match(/Pairing code (\d{8})/)
    if (match) code = match[1]
  })
  worker.stderr.on('data', (v) => console.error(harness, String(v).slice(0, 120)))
  return { worker, harness, closed, code: () => code }
}
const workers: ReturnType<typeof runner>[] = []
async function until(test: () => Promise<boolean>) {
  for (let i = 0; i < 160; i++) {
    assert.ok(
      workers.every((w) => w.worker.exitCode === null),
      'Runner stopped',
    )
    if (await test()) return
    await wait(800)
  }
  throw Error('Timed out waiting for the studio')
}

try {
  cmd('up')
  assert.deepEqual(await (await fetch(address + '/api/health')).json(), {
    ok: true,
    version: manifest.version,
  })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  const password = uid()
  await page.goto(address + '/?setup=mcp&lang=en')
  await btn('Create a project for an agent').click()
  await page.getByLabel('Username').fill('founder')
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByLabel('Project name').fill('Language workshop')
  await btn('Create project').click()
  const issued = page.waitForResponse((r) => r.url().endsWith('/connect'))
  await btn('Create token').click()
  const { token } = await (await issued).json()
  await btn('I saved the token').click()
  await client.connect(
    new StreamableHTTPClientTransport(new URL(address + '/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + token, connection: 'close' } },
    }),
  )
  const tools = (await client.listTools()).tools.map((t) => t.name)
  assert.ok(tools.includes('delivery') && !tools.includes('publish'))
  const v = await call('versions')
  assert.equal(v.current, 0)
  assert.equal(v.delivery.automatic, false)
  await btn('Settings').click()
  await page.getByLabel('Account password').fill(password)
  await btn('Link passkey').click()
  await page.getByText('Passkey linked', { exact: true }).waitFor()
  const action = (change: unknown) => call('prepare', { intent: uid(), change })
  const saved = await action({
    op: 'save',
    branch: { id: v.initialDraft.branch, rev: 1 },
    items: studio(),
    remove: [],
    note: 'Class cancellation examples',
  })
  const rc = await action({ op: 'build', base: 0, name: 'First class', branches: [saved.head] })
  assert.equal((await call('review', { candidate: rc.id })).issues.total, 0)
  console.log('OK: first owner, virtual passkey, blank project, real MCP draft and candidate')
  env.BAAG_SITE_PROJECT = v.id
  env.BAAG_SITE_PORT = await port()
  env.COMPOSE_FILE = 'compose.yaml:compose.override.yaml:compose.site.yaml'
  cmd('up')
  assert.equal((await call('versions')).current, 0)
  const site = 'http://127.0.0.1:' + env.BAAG_SITE_PORT
  assert.equal((await fetch(site)).status, 404)
  const url = address + '/?project=' + v.id
  workers.push(runner('local', url), runner('browser', url))
  await until(async () => workers.every((w) => !!w.code()))
  await page.goto(url + '&view=delivery')
  const dialog = page.locator('dialog')
  const confirm = async (label: string) => {
    await dialog.getByRole('button', { name: label, exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  for (const w of workers) {
    await page
      .locator('.worker')
      .filter({ hasText: w.harness })
      .getByRole('button', { name: 'Connect runner' })
      .first()
      .click()
    await dialog.getByLabel('Pairing code').fill(w.code())
    await confirm('Connect runner')
  }
  await until(async () =>
    Object.values((await call('delivery')).automation.roles).every((r) => r === 'ready'),
  )
  await btn('Refresh').click()
  const panel = page.locator('.automation')
  await panel.getByText('Set up delivery on release').click()
  for (const label of ['Build runner', 'Test runner'])
    await panel.getByLabel(label).selectOption({ index: 1 })
  await panel.getByLabel('Deployment target').selectOption('studio')
  await btn('Enable automatic delivery').click()
  await confirm('Enable automatic delivery')
  const policy = (await call('versions')).delivery
  assert.ok(policy.automatic)
  assert.equal(policy.origin, site)
  await page.goto(rc.url)
  await btn('Approve release').click()
  await dialog.getByRole('checkbox').check()
  await btn('Request confirmation').click()
  await dialog.getByText(site, { exact: false }).waitFor()
  const published = page.waitForResponse((r) => r.url().endsWith('/publish'))
  await btn('Release R1').click()
  assert.equal((await published).status(), 200)
  await page.close()
  await until(async () => (await call('delivery')).production === 'observed')
  const guest = await browser.newPage()
  await guest.goto(site)
  await guest.getByRole('spinbutton').fill('120')
  await guest.getByRole('button', { name: 'Calculate' }).click()
  await guest
    .locator('form output')
    .filter({ hasText: /^Return one credit$/ })
    .waitFor()
  assert.equal((await call('versions')).current, 1)
  console.log(
    'OK: delivery authorized with a passkey, browser closed, real runners published the correct result at a separate origin',
  )
  for (const w of workers) w.worker.kill()
  await Promise.all(workers.map((w) => w.closed))
  const backup = join(temp, 'studio.tgz')
  cmd('backup', backup)
  assert.equal(statSync(backup).mode & 0o777, 0o600)
  run('./baag', ['backup', backup], true)
  const broken = join(temp, 'damaged.tgz')
  writeFileSync(broken, readFileSync(backup).subarray(0, 64))
  run('./baag', ['verify', broken], true)
  run('./baag', ['restore', backup], true)
  clean()
  cmd('restore', backup)
  cmd('up')
  assert.equal((await call('versions')).current, 1)
  assert.deepEqual((await call('read_spec', { release: 1 })).graph, studio())
  console.log(
    'OK: backup, damaged archive rejection, overwrite protection, recovery into empty storage and preserved MCP history',
  )
} finally {
  for (const w of workers) if (w.worker.exitCode === null) w.worker.kill()
  await client.close().catch(() => {})
  await browser.close()
  clean()
  rmSync(temp, { recursive: true, force: true })
}
