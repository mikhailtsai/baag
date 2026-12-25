import assert from 'node:assert/strict'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Browser, Page } from 'playwright-core'
import { uid, type Graph, type Item } from '../src/graph.ts'
import { readArtifact } from '../scripts/artifact.ts'

export async function testAuthenticator(page: Page) {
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
}

type Call = (name: string, args?: Record<string, unknown>) => Promise<any>
// MCP never returns a whole graph at once. As an agent does, read every area
// page by page and then the cards that belong to no area.
export async function readGraph(call: Call, version: Record<string, unknown>): Promise<Graph> {
  async function pages<T>(args: Record<string, unknown>) {
    const items: T[] = []
    let next: Record<string, unknown> | undefined = { ...version, ...args, limit: 60 }
    while (next) {
      const page: { items: T[]; next?: Record<string, unknown> } = await call('read_spec', next)
      items.push(...page.items)
      next = page.next
    }
    return items
  }
  const index = await pages<{ id: string; kind: string }>({})
  const cards = new Map<string, Item>()
  for (const area of index.filter((n) => n.kind === 'domain'))
    for (const n of await pages<Item>({ area: area.id })) cards.set(n.id, n)
  for (const { id } of index)
    if (!cards.has(id)) cards.set(id, (await call('read_spec', { ...version, item: id })).item)
  assert.equal(cards.size, index.length)
  return byId([...cards.values()])
}
export const byId = (g: Graph) => g.toSorted((a, b) => (a.id < b.id ? -1 : 1))

// Only use a newly created, isolated studio. All accounts and releases here
// are disposable. Exercise the exact archive shipped with this checkout.
export async function importRepository(browser: Browser, origin: string, cwd: string) {
  const file = join(cwd, 'spec/approved/R5.json')
  const source = readArtifact(file)
  const page = await browser.newPage({ viewport: { width: 1350, height: 950 }, locale: 'en-US' })
  page.setDefaultTimeout(12000)
  const client = new Client({ name: 'BAAG history check', version: '1' })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args })
    assert.ok(!r.isError, name)
    return JSON.parse((r.content as { text: string }[])[0].text)
  }
  const action = (change: unknown) => call('prepare', { intent: uid(), change })
  try {
    await testAuthenticator(page)
    const password = uid()
    await page.goto(origin + '/?setup=mcp&lang=en')
    await button('Create a project for an agent').click()
    await page.getByLabel('Username').fill('history-owner')
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByLabel('Start with', { exact: true }).selectOption('import')
    const upload = page.getByLabel('Snapshot or project history')
    await upload.setInputFiles({
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...source, graph: source.graph.slice(0, 1) })),
    })
    await page.getByText(/Cannot read this snapshot/).waitFor()
    assert.ok(await button('Create project').isDisabled())
    // A release from before a new check is a good file. Its draft shows the remark.
    const early = source.graph.map((n: { kind: string; links: object[] }) =>
      n.kind === 'goal' ? { ...n, links: n.links.map((l) => ({ ...l, type: 'ref' })) } : n,
    )
    await upload.setInputFiles({
      name: 'early.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...source, graph: early })),
    })
    await page.getByText(/Source snapshot · BAAG R5 · 482 items/).waitFor()
    await upload.setInputFiles(file)
    await page.getByText(/Source snapshot · BAAG R5 · 482 items/).waitFor()
    assert.equal(await page.getByLabel('Project language').inputValue(), 'en')
    await button('Create project').click()
    const issued = page.waitForResponse((r) => r.url().endsWith('/connect'))
    await button('Create token').click()
    const { token } = await (await issued).json()
    await button('I saved the token').click()
    await client.connect(
      new StreamableHTTPClientTransport(new URL(origin + '/mcp'), {
        requestInit: { headers: { authorization: 'Bearer ' + token, connection: 'close' } },
      }),
    )
    const v = await call('versions')
    assert.equal(v.current, 0)
    assert.equal(v.name, 'BAAG')
    assert.equal(v.language, 'en')
    assert.equal(v.branches.length, 1)
    assert.equal(v.branches[0].state, 'open')
    assert.equal(v.delivery.automatic, false)
    assert.equal(v.delivery.preparation, 'off')
    const branch = { id: v.initialDraft.branch, rev: v.initialDraft.revision }
    const graph = byId(source.graph)
    assert.deepEqual(await readGraph(call, { branch: branch.id, revision: branch.rev }), graph)
    await button('Settings').click()
    await page.getByLabel('Account password').fill(password)
    await button('Link passkey').click()
    await page.getByText('Passkey linked', { exact: true }).waitFor()
    const project = origin + '/?project=' + v.id + '&branch=' + branch.id
    await page.goto(project + '#view=map&lens=architecture')
    await page.locator('[data-module="baag-delivery"]').waitFor()
    assert.equal(await page.locator('.blueprint .mapBlock').count(), 8)
    await page.goto(project + '#view=map&lens=processes')
    await page.locator('[data-step="S41"]').waitFor()
    await page.getByLabel('Process or scenario').selectOption('AX3:6')
    await page.locator('[data-step="S42"]').waitFor()
    const freeze = () => action({ op: 'build', base: 0, name: 'Local R1', branches: [branch] })
    const first = await freeze()
    assert.equal(first.targetRelease, 1)
    assert.equal(first.candidateNumber, 1)
    // The owner can receive several candidates for the same future release.
    const rc = await freeze()
    assert.equal(rc.targetRelease, 1)
    assert.equal(rc.candidateNumber, 2)
    const review = await call('review', { candidate: rc.id })
    assert.equal(review.issues.total, 0)
    assert.equal(review.changes.total, 0)
    assert.equal((await call('versions')).current, 0)
    await page.goto(rc.url + '&lang=ru')
    await page.locator('.reviewHeading').getByText('Релиз R1 · кандидат RC-2', { exact: true }).waitFor()
    await page.goto(rc.url + '&lang=en')
    const reference = 'Release R1 · candidate RC-2'
    await page.locator('.reviewHeading').getByText(reference, { exact: true }).waitFor()
    await button('Approve release').click()
    await page.locator('dialog').getByText(reference, { exact: true }).waitFor()
    await page.setViewportSize({ width: 360, height: 800 })
    assert.ok(await page.locator('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await page.setViewportSize({ width: 1350, height: 950 })
    await page.locator('dialog').getByRole('checkbox').check()
    await button('Request confirmation').click()
    const published = page.waitForResponse((r) => r.url().endsWith('/publish'))
    await button('Release R1').click()
    assert.equal((await published).status(), 200)
    const checked = await call('versions')
    assert.equal(checked.current, 1)
    assert.ok(checked.branches.every((b: { state: string }) => b.state === 'released'))
    assert.deepEqual(await readGraph(call, { release: 1 }), graph)
    assert.ok(!(await call('delivery')).run)
    const opened = await action({ op: 'branch', base: 1, name: 'Isolated continuation' })
    const saved = await action({
      op: 'patch',
      branch: opened.head,
      item: 'ARCH',
      fields: { title: 'Rehearsal change' },
      note: 'Independent edit',
    })
    const changed = await call('review', { branch: saved.head.id, revision: saved.head.rev })
    assert.equal(changed.changes.total, 1)
    assert.equal(changed.changes.items[0].id, 'ARCH')
    assert.deepEqual(await readGraph(call, { release: 1 }), graph)
    assert.deepEqual(errors, [])
    console.log(
      'OK: clean R5.json import, map, scenarios, RC-2 to local R1, exact graph, independent MCP continuation',
    )
  } finally {
    await client.close().catch(() => {})
    await page.close()
  }
}
