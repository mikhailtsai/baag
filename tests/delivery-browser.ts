import assert from 'node:assert/strict'
import type { Browser } from 'playwright-core'
import { readArtifact } from '../scripts/artifact.ts'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { fixture } from './fixture.ts'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { apply, publish, ref } from '../src/workflow.ts'
import { connect, identity, pairing, work } from '../src/runner/client.ts'
import { inspectSite } from '../src/runner/verify.ts'
import { maintainBacklogs } from '../src/delivery/backlog.ts'
import { readRun } from '../src/delivery/control.ts'
import type { Profile } from '../src/delivery/dispatch.ts'

export async function deliveryBrowser(browser: Browser) {
  const f = await fixture(true)
  const page = await browser.newPage({ viewport: { width: 1340, height: 970 }, locale: 'en-US' })
  page.setDefaultTimeout(6000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  const shot = (name: string) => page.screenshot({ path: 'test-results/' + name + '.png' })
  const password = uid()
  const confirm = async (name: string, code?: string) => {
    const d = page.locator('dialog')
    if (code) await d.getByLabel('Pairing code').fill(code)
    await d.getByLabel('Account password').fill(password)
    const result = page.waitForResponse(
      (r) => r.url().endsWith('/delivery') && r.request().method() === 'POST',
    )
    await d.getByRole('button', { name, exact: true }).click()
    assert.equal((await result).status(), 200)
    await d.waitFor({ state: 'hidden' })
  }
  try {
    const post = async (path: string, data: unknown) => {
      const res = await page.request.post(f.origin + '/api/' + path, {
        data,
        headers: { Origin: f.origin },
      })
      assert.ok(res.ok())
      return res.json()
    }
    await post('login', { name: 'operator', password })
    const { id } = await post('projects', { name: 'Forma Studio', graph: studio() })
    f.store.website = { origin: 'http://127.0.0.1:7411', project: id }
    const p = f.store.read(id)
    const actor = { name: 'operator', user: 'operator', channel: 'web', role: 'owner' } as const
    apply(p, { op: 'build', base: 0, name: 'Test', branches: [ref(p.branches[0])] }, actor)
    publish(p, p.candidates[0], actor, uid(), Date.now())
    f.store.save(p)
    const machine = uid()
    function runner(harness: Profile['harness'], name: string) {
      const creds = identity()
      const send = connect(f.origin, id, creds)
      const profile: Profile = { name, machine, harness, version: '1' }
      return { profile, send, creds, poll: () => send({ op: 'poll', profile }) }
    }
    const local = runner('local', 'Workshop')
    const test = runner('browser', 'Chromium')
    const source = runner('local', 'Git builder')
    source.profile.repository = {
      name: 'Lessons',
      base: 'b'.repeat(40),
      adapter: 'sha256:' + '1'.repeat(64),
      files: [{ path: 'src/lesson.ts', digest: null }],
    }
    for (const w of [local, test, source]) await w.send(pairing(w.creds, w.profile))
    const url = f.origin + '/?project=' + id + '&view=delivery'
    await page.goto(url)
    await page.locator('.buildCounts').waitFor()
    await shot('implementation')
    for (const w of [local, test, source]) {
      const row = page.locator('.worker').filter({ hasText: w.profile.name })
      await row.getByRole('button', { name: 'Connect runner' }).click()
      await confirm('Connect runner', w.creds.code)
      await row.getByRole('button', { name: 'Stop new tasks' }).waitFor()
      assert.equal((await w.poll()).status, 'idle')
    }
    const priorMode = process.env.BAAG_PLANNING
    try {
      for (const [mode, reason] of [
        ['off', 'Planner unavailable.'],
        ['preview', 'Plan review unavailable.'],
      ]) {
        process.env.BAAG_PLANNING = mode
        await click('Refresh')
        await page.locator('.delivery').getByText(reason, { exact: false }).waitFor()
        assert.equal(await page.getByRole('button', { name: 'Start work' }).count(), 0)
        assert.equal(await page.getByLabel('Build with').count(), mode === 'off' ? 0 : 1)
      }
    } finally {
      if (priorMode === undefined) delete process.env.BAAG_PLANNING
      else process.env.BAAG_PLANNING = priorMode
    }
    await click('Refresh')
    await page.getByText('Checked against release', { exact: false }).waitFor()
    await page.getByLabel('After each release').selectOption('manual')
    await click('Set backlog policy')
    await confirm('Set backlog policy')
    await click('Prepare backlog')
    await confirm('Prepare backlog')
    await page.getByText('Independent check pending').waitFor()
    assert.ok(!readRun(f.store, id))
    maintainBacklogs(f.store, Date.now())
    await click('Refresh')
    await page.getByRole('button', { name: 'Accept reviewed tasks' }).waitFor()
    assert.equal(await page.getByRole('heading', { name: 'Release backlog', exact: true }).count(), 1)
    assert.equal(await page.getByLabel('After each release').count(), 1)
    assert.equal(await page.getByLabel('After each release').inputValue(), 'manual')
    assert.equal(await page.getByRole('button', { name: 'Prepare backlog', exact: true }).count(), 0)
    await shot('backlog')
    await click('Accept reviewed tasks')
    await confirm('Accept reviewed tasks')
    await page.locator('.teamPanel').getByText('Ready to start', { exact: false }).first().waitFor()
    assert.ok(!readRun(f.store, id))
    await page.getByLabel('Build with').selectOption('local')
    await page.getByLabel('Build source').selectOption({ index: 1 })
    await click('Start work')
    const dialog = page.locator('dialog')
    await dialog.getByText('src/lesson.ts', { exact: false }).waitFor()
    assert.ok((await dialog.textContent())!.includes(source.profile.repository.adapter!))
    await shot('repository-consent')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    assert.ok(!readRun(f.store, p.id))
    await page.getByLabel('Build source').selectOption('')
    await click('Start work')
    await confirm('Start work')
    const run = readRun(f.store, p.id)!
    for (const job of run.jobs) {
      if (job.id === 'verify') break
      const { lease } = await local.poll()
      assert.ok(lease)
      await work(local.send, local.profile, lease, new AbortController().signal)
    }
    const { lease } = await test.poll()
    assert.ok(lease)
    const { input } = await test.send({ op: 'start', lease })
    assert.ok(input?.phase === 'verify')
    const result = await inspectSite(browser, input)
    assert.ok(result.checks)
    assert.equal(result.checks.length, run.plan.checks.length)
    await test.send({ op: 'finish', lease, clean: true, output: result })
    await click('Refresh')
    await page.getByRole('link', { name: 'Download source' }).waitFor()
    const file = await page.request.get(f.origin + '/api/projects/' + id + '/delivery/1/output')
    assert.ok(file.headers()['content-type'].startsWith('text/plain'))
    assert.match(file.headers()['content-disposition'], /attachment/)
    assert.equal(await file.text(), input.html)
    const liveUrl = f.origin + '/api/projects/' + id + '/live'
    assert.equal((await page.request.get(liveUrl)).status(), 409)
    await click('Install locally · R1')
    await confirm('Install locally')
    assert.equal((await page.request.get(liveUrl)).status(), 409)
    const check = await test.poll()
    assert.ok(check.lease)
    const observation = await test.send({ op: 'start', lease: check.lease })
    assert.ok(observation.input?.phase === 'verify')
    assert.equal(observation.input.html, input.html)
    const evidence = await inspectSite(browser, observation.input)
    assert.ok(evidence.checks)
    await test.send({ op: 'finish', lease: check.lease, clean: true, output: evidence })
    await click('Refresh')
    const appLink = page.getByRole('link', { name: 'Open application' })
    await appLink.waitFor()
    await page.locator('.bookingPanel summary').click()
    const scheduled = new Date(Date.now() + 3 * 60 * 60 * 1000)
    await page
      .getByLabel('Event time')
      .fill(
        new Date(scheduled.getTime() - scheduled.getTimezoneOffset() * 60000).toISOString().slice(0, 16),
      )
    await click('Create booking')
    await click('Check cancellation')
    await click('Confirm cancellation')
    await page.getByText('Credits returned · 1', { exact: true }).waitFor()
    await page
      .locator('.bookingPanel')
      .evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await shot('installed-bookings')
    const path = 'projects/' + id + '/live/records'
    const { id: booking } = await post(path, {
      intent: uid(),
      cmd: { op: 'book', revision: 2, starts: scheduled.getTime(), rule: 'refund' },
    })
    const { quote } = await post(path, { intent: uid(), cmd: { op: 'quote', booking } })
    const replies = await Promise.all(
      [0, 1].map(() => post(path, { intent: uid(), cmd: { op: 'confirm', booking, quote } })),
    )
    assert.ok(replies.every((r) => r.final.credit === 1))
    const ledger = await (await page.request.get(liveUrl + '/records')).json()
    assert.equal(ledger.balance, 2)
    assert.equal(ledger.items.length, 2)
    const opened = page.waitForEvent('popup')
    await appLink.click()
    const app = await opened
    app.setDefaultTimeout(4000)
    await app.getByRole('spinbutton').fill('124.5')
    await app.getByRole('button', { name: 'Calculate' }).click()
    assert.equal(await app.locator('form output').textContent(), 'Return one credit')
    await app.getByRole('spinbutton').fill('119.999')
    await app.getByRole('button', { name: 'Calculate' }).click()
    assert.equal(await app.locator('form output').textContent(), 'No refund')
    assert.equal(await app.evaluate(() => window.origin), 'null')
    await app.screenshot({ path: 'test-results/installed-rules.png' })
    await app.close()
    const unauth = await browser.newContext()
    assert.equal((await unauth.request.get(liveUrl)).status(), 401)
    await unauth.close()
    await click('Publish website · R1')
    await page.locator('dialog').getByText('public/index.html', { exact: false }).waitFor()
    await confirm('Publish website')
    await page
      .locator('.website')
      .evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await shot('website-review')
    await click('Take website offline')
    await confirm('Take website offline')
    await page.locator('.designFeedback summary').click()
    const note = 'Make the credit total easier to read'
    await page.locator('.designFeedback textarea').fill(note)
    await click('Phone')
    assert.equal(await page.locator('.designFeedback textarea').inputValue(), note)
    await click('Create feedback branch')
    const feedback = page.getByRole('link', { name: 'Open feedback branch' })
    await feedback.waitFor()
    const updated = f.store.read(id)
    assert.equal(updated.releases.length, 1)
    assert.equal(
      new URL((await feedback.getAttribute('href'))!, url).searchParams.get('branch'),
      updated.branches.at(-1)!.id,
    )
    assert.ok(
      JSON.stringify(updated).includes(
        '390 px · ' + readRun(f.store, id)!.jobs.find((j) => j.id === 'build')!.result!.digest,
      ),
    )
    assert.ok(JSON.stringify(updated).includes(note))
    await shot('design-feedback')
    await page.goto(url + '&lang=ru')
    await page.locator('.installation').getByText('Подтверждено локально', { exact: true }).waitFor()
    await page
      .locator('.installation')
      .evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await shot('installed-local')
    await page.getByRole('link', { name: 'Скачать исходник' }).waitFor()
    const image = page.locator('.proof img')
    await image.evaluate((img: HTMLImageElement) => img.decode())
    assert.equal(await image.evaluate((img: HTMLImageElement) => img.naturalWidth), 1280)
    await image.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await shot('implementation-complete')
    await click('Телефон')
    await image.evaluate((img: HTMLImageElement) => img.decode())
    assert.equal(await image.evaluate((img: HTMLImageElement) => img.naturalWidth), 390)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('.task summary').first().click()
    for (const selector of ['.delivery', '.fleet', '.document'])
      assert.ok(
        await page.locator(selector).evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
        selector,
      )
    await shot('implementation-phone')
    await page.setViewportSize({ width: 1340, height: 970 })
    await page.goto(f.origin + '/?project=' + id + '&lang=en')
    await click('Settings')
    await page.locator('.projectMaintenance').getByRole('link', { name: 'Download history' }).waitFor()
    await click('Archive project')
    await confirm('Archive project')
    await page.locator('.projectMaintenance').getByText('Archived project', { exact: false }).waitFor()
    await shot('archived-local')
    assert.equal((await page.request.get(liveUrl)).status(), 409)
    await click('Restore project')
    await confirm('Restore project')
    await page.getByRole('button', { name: 'Implementation', exact: true }).waitFor()
    await click('Implementation')
    await page.locator('.installation').getByText('No installed package', { exact: true }).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    const { graph } = readArtifact('spec/approved/R3.json')
    const second = await post('projects', { name: 'BAAG', graph, language: 'ru' })
    const baag = f.store.read(second.id)
    apply(
      baag,
      { op: 'build', base: 0, name: 'Coverage rehearsal', branches: [ref(baag.branches[0])] },
      actor,
    )
    publish(baag, baag.candidates[0], actor, uid(), Date.now())
    f.store.save(baag)
    await page.goto(f.origin + '/?project=' + baag.id + '&view=delivery&lang=ru')
    await page.locator('.manualEvidence summary').click()
    assert.match(await page.locator('.manualEvidence summary').innerText(), /66/)
    await page.getByLabel('Найти пример').fill('AC28')
    await page.locator('.manualEvidence article button').click()
    await page
      .locator('.manualEvidence article')
      .getByText('Ожидаемый результат', { exact: true })
      .waitFor()
    await page
      .locator('.manualEvidence')
      .evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }))
    assert.ok(await page.locator('.delivery').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await shot('coverage-phone')
    const { token } = await post('projects/' + baag.id + '/connect', { op: 'key', scope: 'read' })
    const client = new Client({ name: 'Coverage', version: '1' })
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
          requestInit: { headers: { authorization: 'Bearer ' + token } },
        }),
      )
      const result = await client.callTool({ name: 'delivery', arguments: { offset: 2, limit: 2 } })
      assert.ok(!result.isError)
      const report = JSON.parse((result.content as { text: string }[])[0].text)
      assert.equal(report.planReview.state, 'checked')
      assert.equal(report.planReview.covered, 360)
      assert.equal(report.planReview.checks, 19)
      assert.ok(report.tasks.items.every((t: { contextCount?: number }) => !!t.contextCount))
      const priorMode = process.env.BAAG_PLANNING
      try {
        process.env.BAAG_PLANNING = 'preview'
        const limited = await client.callTool({ name: 'delivery', arguments: {} })
        const state = JSON.parse((limited.content as { text: string }[])[0].text)
        assert.equal(state.planReview.state, 'reviewUnavailable')
        assert.equal(state.tasks.total, 11)
        process.env.BAAG_PLANNING = 'off'
        const offline = await client.callTool({ name: 'delivery', arguments: {} })
        const standby = JSON.parse((offline.content as { text: string }[])[0].text)
        assert.equal(standby.planReview.state, 'plannerUnavailable')
        assert.equal(standby.tasks, undefined)
        assert.equal(standby.release, 1)
        assert.equal(standby.localInstallation.state, 'empty')
      } finally {
        if (priorMode === undefined) delete process.env.BAAG_PLANNING
        else process.env.BAAG_PLANNING = priorMode
      }
      assert.equal(report.checks.total, 19)
      assert.equal(report.uncovered.total, 66)
      assert.equal(report.uncovered.items.length, 2)
      assert.deepEqual(report.uncovered.items[0].read, { item: report.uncovered.items[0].id, release: 1 })
      assert.equal(report.run, undefined)
      assert.equal(report.production, 'unknown')
    } finally {
      await client.close()
    }

    // Simulate a publication by a different session while the operator is monitoring delivery.
    const newer = f.store.read(baag.id)
    const title = 'Обновлённая проверка запоздалого ответа'
    apply(newer, { op: 'branch', name: 'Next', base: 1 }, actor)
    const branch = newer.branches.at(-1)!
    apply(
      newer,
      { op: 'patch', branch: ref(branch), item: 'AC28', fields: { title }, note: 'Clarify' },
      actor,
    )
    apply(newer, { op: 'build', base: 1, name: 'Next', branches: [ref(branch)] }, actor)
    publish(newer, newer.candidates.at(-1)!, actor, uid(), Date.now())
    f.store.save(newer)
    await page.locator('.delivery').getByRole('button', { name: 'Обновить', exact: true }).click()
    await page.locator('.buildIntro').getByText('R2 · BAAG', { exact: true }).waitFor()
    await page.locator('.manualEvidence summary').click()
    await page.getByLabel('Найти пример').fill('AC28')
    await page.locator('.manualEvidence article button').filter({ hasText: title }).waitFor()
    assert.deepEqual(errors, [])
    console.log('OK: linked runners, signed work, browser evidence, plain-text download and bilingual UI')
  } catch (e) {
    await shot('implementation-error')
    if (errors.length) console.log(errors)
    throw e
  } finally {
    await page.close()
    f.close()
  }
}
