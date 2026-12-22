import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { Browser } from 'playwright-core'
import { fixture } from './fixture.ts'
import { studio } from '../src/studio.ts'
import { uid } from '../src/graph.ts'
import { ref } from '../src/workflow.ts'
import { identity, pairing, connect, work } from '../src/runner/client.ts'
import { inspectSite } from '../src/runner/verify.ts'
import { checkWebsite, websiteHandler } from '../src/website.ts'
import { maintainAutomation, automationStatus } from '../src/delivery/automation.ts'

export async function automaticBrowser(browser: Browser) {
  const f = await fixture(true)
  const page = await browser.newPage({ viewport: { width: 1360, height: 980 }, locale: 'en-US' })
  page.setDefaultTimeout(5500)
  const site = createServer()
  const shot = (name: string) => page.screenshot({ path: 'test-results/' + name + '.png' })
  try {
    const password = uid()
    const post = async (path: string, data: unknown) => {
      const res = await page.request.post(f.origin + '/api/' + path, {
        headers: { Origin: f.origin },
        data,
      })
      assert.ok(res.ok(), path)
      return res.json()
    }
    await post('login', { name: 'operator', password })
    const { id } = await post('projects', { name: 'Forma Studio', graph: studio() })
    site.listen(0, '127.0.0.1')
    await once(site, 'listening')
    const addr = site.address()
    assert.ok(addr && typeof addr !== 'string')
    const origin = 'http://127.0.0.1:' + addr.port
    f.store.website = { project: id, origin }
    site.on('request', websiteHandler(f.store, new URL(origin)))
    const base = 'projects/' + id + '/'
    const machine = (harness: 'local' | 'browser', name: string) => {
      const creds = identity(),
        send = connect(f.origin, id, creds),
        profile = { name, machine: uid(), harness, version: '1' }
      return { creds, send, profile, poll: () => send({ op: 'poll', profile }) }
    }
    const local = machine('local', 'local-dev-runner'),
      test = machine('browser', 'qa-runner')
    const url = f.origin + '/?project=' + id
    await page.goto(url + '&view=delivery')
    const btn = (name: string) => page.getByRole('button', { name, exact: true })
    const dialog = page.locator('dialog')
    async function confirm(name: string) {
      await dialog.getByLabel('Account password').fill(password)
      await dialog.getByRole('button', { name, exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
    }
    for (const w of [local, test]) {
      await page.getByLabel('Runner key').fill(w.profile.name)
      await page.getByLabel('Tags (comma separated)').fill(w.profile.harness)
      await btn('Invite runner').click()
      await confirm('Invite runner')
      const token = (await page.locator('.teamSecret code').first().innerText()).split('.')
      assert.equal(token[0], w.profile.name)
      assert.equal(token[1].length, 64)
      assert.ok(!JSON.stringify(f.store.all('SELECT * FROM runner_invitations')).includes(token[1]))
      await w.send(pairing(w.creds, w.profile, token[1]))
      await btn('Hide invitation').click()
      await btn('Refresh').click()
      const row = page.locator('.worker').filter({ hasText: w.profile.name })
      await row.getByRole('button', { name: 'Connect runner' }).click()
      await dialog.getByLabel('Pairing code').fill(w.creds.code)
      await confirm('Connect runner')
      await w.poll()
      await btn('Create agent').click()
      const editor = page.locator('.editAgent')
      await editor.getByLabel('Agent key').fill(w.profile.harness)
      await editor.getByLabel('Display name').fill(w.profile.harness === 'local' ? 'Developer' : 'QA')
      await editor.getByLabel('Runner client').selectOption(w.profile.harness)
      await editor.getByLabel('Required tags').fill(w.profile.harness)
      await editor.getByLabel(w.profile.name, { exact: false }).check()
      await page.setViewportSize({ width: 390, height: 844 })
      await editor.scrollIntoViewIfNeeded()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await shot('machine-agent-phone')
      await page.setViewportSize({ width: 1360, height: 980 })
      await editor.getByRole('button', { name: 'Save agent version' }).click()
      await confirm('Save agent version')
      await editor.waitFor({ state: 'hidden' })
    }
    await btn('Refresh').click()
    const panel = page.locator('.automation')
    await panel.getByText('Set up delivery on release').click()
    await panel.getByLabel('Build runner').selectOption({ index: 1 })
    await panel.getByLabel('Test runner').selectOption({ index: 1 })
    await panel.getByLabel('Deployment target').selectOption('studio')
    assert.equal(await btn('Enable automatic delivery').isEnabled(), false)
    await panel.getByLabel(/local · v1/).check()
    await panel.getByLabel(/browser · v1/).check()
    await panel.evaluate((e) => e.scrollIntoView({ block: 'start', behavior: 'instant' }))
    await shot('automatic-setup')
    await btn('Enable automatic delivery').click()
    await confirm('Enable automatic delivery')
    await panel.getByText('On release', { exact: true }).waitFor()
    assert.equal(await page.getByRole('heading', { name: 'Release backlog', exact: true }).count(), 1)
    assert.equal(await page.getByLabel('After each release').count(), 0)
    assert.equal(automationStatus(f.store, id, true, Date.now()).cycle, undefined)
    const { id: candidate } = await post(base + 'change', {
      intent: uid(),
      cmd: {
        op: 'build',
        name: 'Spanish school',
        base: 0,
        branches: [ref(f.store.read(id).branches[0])],
      },
    })
    await page.goto(url + '&candidate=' + candidate)
    await btn('Approve release').click()
    await dialog.getByRole('checkbox').check()
    await btn('Request confirmation').click()
    await dialog.getByText(origin).waitFor()
    await shot('automatic-approval')
    await page.setViewportSize({ width: 390, height: 844 })
    const warning = dialog.locator('.deliveryNotice')
    await warning.scrollIntoViewIfNeeded()
    assert.ok(
      await warning.evaluate((e) => {
        const address = e.querySelector('b')!.getBoundingClientRect()
        return (
          address.width > 160 &&
          address.top >= e.querySelector('p')!.getBoundingClientRect().bottom &&
          e.scrollWidth <= e.clientWidth + 1
        )
      }),
    )
    await shot('automatic-approval-phone')
    await page.setViewportSize({ width: 1360, height: 980 })
    await dialog.locator('input[type=password]').fill(password)
    const published = page.waitForResponse((r) => r.url().endsWith('/publish'))
    await btn('Release R1').click()
    assert.equal((await published).status(), 200)
    const ctx = page.context()
    const status = () => automationStatus(f.store, id, true, Date.now()).cycle!
    const tick = () => maintainAutomation(f.store, Date.now())
    await page.goto('about:blank')
    tick()
    for (let i = 0; i < 2; i++) {
      const l = await local.poll()
      assert.ok(l.lease)
      await work(local.send, local.profile, l.lease, AbortSignal.timeout(10000))
    }
    for (let i = 0; i < 2; i++) {
      assert.equal((await ctx.request.get(origin)).status(), 404)
      const { lease } = await test.poll()
      assert.ok(lease)
      const { input } = await test.send({ op: 'start', lease })
      assert.ok(input?.phase === 'verify')
      const output = await inspectSite(browser, input)
      assert.ok(output.checks)
      await test.send({ op: 'finish', lease, clean: true, output })
      tick()
    }
    assert.equal(status().stage, 'observe')
    await checkWebsite(f.store, new URL(origin), addr.port)
    tick()
    assert.equal(status().stage, 'live')
    await page.goto(origin)
    await page.getByRole('spinbutton').fill('120')
    await btn('Calculate').click()
    assert.equal(await page.locator('form output').textContent(), 'Return one credit')
    await page.goto(url + '&lang=ru')
    await page.locator('.deliveryProgress').getByText('Публикация проверена', { exact: false }).waitFor()
    await page.locator('.deliveryProgress').click()
    await panel.getByText('Публикация проверена', { exact: false }).waitFor()
    await shot('automatic-live')
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await shot('automatic-phone')
    console.log(
      'OK: owner configures delivery before R1, approval launches work, two browser passes and product observed without further owner actions',
    )
  } catch (e) {
    await shot('automatic-failure')
    throw e
  } finally {
    await page.close()
    site.close()
    site.closeAllConnections()
    f.close()
  }
}
