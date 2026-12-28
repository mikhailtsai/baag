// Run only against an unpacked bundle. All volumes, accounts and passkeys here
// are disposable. No shell configuration, provider account or active studio.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { chromium } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { uid } from '../src/graph.ts'
import { byId, importRepository, readGraph, testAuthenticator } from './history-browser.ts'
import { hash, schemaVersion } from '../src/store.ts'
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
try {
  cmd('up')
  assert.deepEqual(await (await fetch(address + '/api/health')).json(), {
    ok: true,
    version: manifest.version,
  })
  await importRepository(browser, address, cwd)
  clean()
  cmd('up')
  await testAuthenticator(page)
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
  assert.ok(tools.includes('development') && !tools.includes('publish') && !tools.includes('report'))
  const v = await call('versions')
  assert.equal(v.current, 0)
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
  const url = address + '/?project=' + v.id
  const dialog = page.locator('dialog')
  // An executor with a connection of its own.
  await page.goto(url + '&setup=mcp')
  const works = async (label: string) => {
    await page.getByLabel('MCP permissions').selectOption('work')
    await page.getByLabel('Name of the connection').fill(label)
    const issued = page.waitForResponse((r) => r.url().endsWith('/connect'))
    await btn('Create token').click()
    const { token } = await (await issued).json()
    await btn('I saved the token').click()
    const headers = { authorization: 'Bearer ' + token, connection: 'close' }
    const own = new Client({ name: label, version: manifest.version })
    await own.connect(
      new StreamableHTTPClientTransport(new URL(address + '/mcp'), { requestInit: { headers } }),
    )
    return {
      report: async (report: unknown) => {
        const r = await own.callTool({ name: 'report', arguments: { intent: uid(), report } })
        assert.ok(!r.isError, JSON.stringify(r.content))
      },
      read: async (name: string, args: Record<string, unknown> = {}) => {
        const r = await own.callTool({ name, arguments: args })
        assert.ok(!r.isError, JSON.stringify(r.content))
        return JSON.parse((r.content as { text: string }[])[0].text)
      },
      close: () => own.close(),
    }
  }
  const executor = await works('Executor')
  assert.equal((await executor.read('development')).state, undefined)
  await page.goto(rc.url)
  await btn('Approve release').click()
  await dialog.getByRole('checkbox').check()
  await btn('Request confirmation').click()
  await dialog.getByText('Executor · founder').waitFor()
  const published = page.waitForResponse((r) => r.url().endsWith('/publish'))
  await btn('Approve release R1').click()
  assert.equal((await published).status(), 200)
  const found = await executor.read('development')
  const about = { release: 1, edition: 1, mark: found.mark }
  assert.equal(found.state, 'development')
  const { changes } = await executor.read('changes', { release: 1, limit: 100 })
  const task = {
    number: 1,
    title: 'Everything',
    text: 'Build the whole release.',
    items: changes.map((c: { item: { id: string } }) => c.item.id),
    state: 'done',
    version: 'abc',
  }
  await executor.report({ op: 'tasks', ...about, tasks: [task] })
  await executor.report({ op: 'step', ...about, step: 'publish', role: 'lead' })
  await page.goto(url + '&view=work')
  await page.getByText('1 · Everything').first().waitFor()
  // The product reports nothing here, so the next release waits.
  assert.equal((await call('development')).state, 'development')
  assert.equal((await call('versions')).work.running.state, 'unset')
  await page.close()
  await executor.close()
  console.log('OK: release approved with a passkey, work reported by another connection')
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
  // The copy knows the token, but nobody comes in with it any more.
  await assert.rejects(call('versions'))
  const key = 'token,project,user,scope,expires,label'
  compose(
    'exec',
    '-T',
    'studio',
    'node',
    '-e',
    `const db = new (require('node:sqlite').DatabaseSync)('/app/.data/baag.sqlite');
     db.exec("INSERT INTO keys(${key}) SELECT '${hash(token)}',project,user,'write',${Date.now() + 86400000},'MCP' FROM members")`,
  )
  assert.equal((await call('versions')).current, 1)
  assert.deepEqual(await readGraph(call, { release: 1 }), byId(studio()))
  console.log(
    'OK: backup, damaged archive rejection, overwrite protection, recovery into empty storage and preserved MCP history',
  )

  // An earlier version has written the database, and nobody has made a copy yet.
  const node = (code: string) => compose('exec', '-T', 'studio', 'node', '-e', code)
  const schema = () =>
    JSON.parse(compose('run', '--rm', '-T', '--no-deps', 'studio', 'node', ...doctor)).schema
  const doctor = ['scripts/maintenance.ts', 'doctor', '/app/.data/baag.sqlite']
  node(
    "new (require('node:sqlite').DatabaseSync)('/app/.data/baag.sqlite').exec('PRAGMA user_version=4')",
  )
  cmd('stop')
  run('./baag', ['up'], true)
  assert.equal(schema(), 4)
  const before = join(temp, 'before.tgz')
  cmd('backup', before)
  assert.equal(schema(), 4)
  env.BAAG_END_EXECUTION = '1'
  cmd('up')
  assert.equal(schema(), schemaVersion)
  assert.equal((await call('versions')).current, 1)
  // The way back: this version restores the copy and leaves it to the earlier one.
  clean()
  cmd('restore', before)
  assert.equal(schema(), 4)
  const open = `for (const t of ['keys','sessions','invites','challenges'])
    if (new (require('node:sqlite').DatabaseSync)('/app/.data/baag.sqlite').prepare('SELECT 1 FROM ' + t).get()) throw t`
  compose('run', '--rm', '-T', '--no-deps', 'studio', 'node', '-e', open)
  console.log(
    'OK: a database of an earlier version changes only after a warning, a stopped one can be copied',
  )
} finally {
  await client.close().catch(() => {})
  await browser.close()
  clean()
  rmSync(temp, { recursive: true, force: true })
}
