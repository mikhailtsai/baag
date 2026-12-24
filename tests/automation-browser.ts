import assert from 'node:assert/strict'
import type { Browser } from 'playwright-core'
import { fixture } from './fixture.ts'
import { studio } from '../src/studio.ts'
import { uid } from '../src/graph.ts'
import { ref } from '../src/workflow.ts'
import { polling } from './enroll.ts'
import { identity, pairing, connect, work } from '../src/runner/client.ts'
import { inspectSite } from '../src/runner/verify.ts'
import { readVersions } from '../src/delivery/version.ts'
import { maintainAutomation, automationStatus } from '../src/delivery/automation.ts'

export async function automaticBrowser(browser: Browser) {
  const f = await fixture(true)
  const page = await browser.newPage({ viewport: { width: 1360, height: 980 }, locale: 'en-US' })
  page.setDefaultTimeout(5500)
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
    const base = 'projects/' + id + '/'
    const machine = (harness: 'local' | 'browser', name: string) => {
      const creds = identity(),
        send = connect(f.origin, id, creds),
        profile = { name, machine: uid(), harness, version: '1' }
      return { creds, send, profile, poll: polling(send, profile) }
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
    await panel.getByText('Set up work on release').click()
    await panel.getByLabel('Build runner').selectOption({ index: 1 })
    await panel.getByLabel('Test runner').selectOption({ index: 1 })
    assert.equal(await btn('Enable automatic work').isEnabled(), false)
    await panel.getByLabel(/local · v1/).check()
    await panel.getByLabel(/browser · v1/).check()
    await panel.evaluate((e) => e.scrollIntoView({ block: 'start', behavior: 'instant' }))
    await shot('automatic-setup')
    await btn('Enable automatic work').click()
    await confirm('Enable automatic work')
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
    const warning = dialog.locator('.deliveryNotice')
    await warning.getByText('Publishing stays with your project.', { exact: false }).waitFor()
    await shot('automatic-approval')
    await page.setViewportSize({ width: 390, height: 844 })
    await warning.scrollIntoViewIfNeeded()
    assert.ok(await warning.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await shot('automatic-approval-phone')
    await page.setViewportSize({ width: 1360, height: 980 })
    await dialog.locator('input[type=password]').fill(password)
    const published = page.waitForResponse((r) => r.url().endsWith('/publish'))
    await btn('Release R1').click()
    assert.equal((await published).status(), 200)
    const status = () => automationStatus(f.store, id, true, Date.now()).cycle!
    const tick = () => maintainAutomation(f.store, Date.now())
    await page.goto('about:blank')
    tick()
    for (let i = 0; i < 2; i++) {
      const l = await local.poll()
      assert.ok(l.lease)
      await work(local.send, local.profile, l.lease, AbortSignal.timeout(10000))
    }
    const { lease } = await test.poll()
    assert.ok(lease)
    const { input } = await test.send({ op: 'start', lease })
    assert.ok(input?.phase === 'verify')
    const output = await inspectSite(browser, input)
    assert.ok(output.checks)
    await test.send({ op: 'finish', lease, clean: true, output })
    tick()
    assert.equal(status().stage, 'verified')
    assert.equal((await test.poll()).status, 'idle')
    await page.goto(url + '&lang=ru')
    await page.locator('.deliveryProgress').getByText('Результат проверен', { exact: false }).waitFor()
    await page.locator('.deliveryProgress').click()
    await panel.getByText('Результат проверен', { exact: false }).waitFor()

    // The project publishes in its own way and only reports its version.
    const version = page.locator('.running')
    await version.getByText('Адрес версии не задан').waitFor()
    await version.getByText('Задать адрес версии').click()
    await version.getByLabel('Адрес версии').fill('https://user:secret@shop.example.com/version.json')
    await btn('Сохранить адрес').click()
    await dialog.getByLabel('Пароль учётной записи').fill(password)
    await dialog.locator('form .primary').click()
    await dialog.locator('[role=alert]').waitFor()
    await page.keyboard.press('Escape')
    await version.getByLabel('Адрес версии').fill('https://shop.example.com/version.json')
    await btn('Сохранить адрес').click()
    await dialog.getByLabel('Пароль учётной записи').fill(password)
    await dialog.locator('form .primary').click()
    await version.getByText('Ждём первое чтение').waitFor()
    await readVersions(f.store, Date.now, async () => ({ version: '1.4.2', release: 1 }))
    await btn('Обновить').first().click()
    await version.getByText('R1 · 1.4.2').waitFor()
    await version.getByText('Работает текущий релиз.').waitFor()
    await version.scrollIntoViewIfNeeded()
    await shot('running-version')
    await panel.scrollIntoViewIfNeeded()
    await shot('automatic-verified')
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await shot('automatic-phone')
    console.log(
      'OK: owner configures delivery before R1, approval launches work, the browser check completes it without further owner actions',
    )
  } catch (e) {
    await shot('automatic-failure')
    throw e
  } finally {
    await page.close()
    f.close()
  }
}
