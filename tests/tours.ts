import assert from 'node:assert/strict'
import type { Browser } from 'playwright-core'
import { fixture } from './fixture.ts'
import { checkAtlas } from './atlas.ts'
import { apply, ref } from '../src/workflow.ts'
import { publish } from './released.ts'
import { uid } from '../src/graph.ts'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

export async function tours(browser: Browser) {
  const f = await fixture()
  const page = await browser.newPage({ viewport: { width: 1330, height: 880 }, locale: 'en-US' })
  const client = new Client({ name: 'BAAG scenario test', version: '1' })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5800)
  const click = async (name: string) => page.getByRole('button', { name, exact: true }).click()
  const shot = async (name: string) => page.screenshot({ path: 'test-results/' + name + '.png' })
  const has = async (name: string) => page.getByText(name, { exact: true }).first().waitFor()
  const fits = async () =>
    assert.ok(await page.locator('.tour').evaluate((el) => el.scrollWidth <= el.clientWidth))
  try {
    const responses: string[] = []
    page.on('request', (request) => responses.push(new URL(request.url()).pathname))
    await page.goto(f.origin + '/?example=studio')
    await has('Class credit refund')
    assert.equal(responses.includes('/baag.json'), false)
    assert.equal((await page.request.get(f.origin + '/baag.json')).status(), 404)
    await page.getByLabel('Interface language').selectOption('ru')
    await page.getByLabel('Входное значение').waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(f.origin + '/?example=studio#view=tour')
    await has('Вернуть одно занятие')
    await click('119 мин')
    await has('Без возврата')
    await page.getByLabel('Входное значение').fill('120')
    await has('Вернуть одно занятие')
    await fits()
    await shot('tour-number')
    await page.setViewportSize({ width: 1330, height: 880 })
    await page.goto(f.origin + '/?example=studio&lang=en#view=tour')
    await click('119 min')
    await has('No refund')
    await click('Get started')
    await page.getByLabel('Username').fill('demo-local')
    await page.getByLabel('Password', { exact: true }).fill(uid())
    await page.getByLabel('Project name', { exact: true }).fill('My studio')
    await page.getByLabel('Start with', { exact: true }).selectOption('studio')
    await page.getByLabel('Project language', { exact: true }).selectOption('ru')
    await click('Create project')
    await page.locator('.node.selected').waitFor()
    const project = new URL(page.url()).searchParams.get('project')!
    const p = f.store.read(project)
    assert.equal(p.language, 'ru')
    assert.equal(p.branches[0].versions[0].graph.length, 10)
    assert.equal(p.branches[0].versions[0].graph[0].title, 'Заполненные занятия')
    const actor = { name: 'demo-local', user: 'demo', channel: 'web', role: 'owner' } as const
    apply(p, { op: 'build', branches: [ref(p.branches[0])], base: 0, name: 'Studio R1' }, actor)
    publish(p, p.candidates[0], actor, uid(), Date.now())
    f.store.save(p)
    await page.goto(f.origin + '/?project=' + project + '#view=tour')
    await has('Вернуть одно занятие')
    await click('119 мин')
    await click('Ask a question')
    await page.locator('.tourDiscuss textarea').fill('What happens at 119?')
    await click('Send question')
    await has('Awaiting reply')
    await shot('tour-owner')
    await click('Connections')
    const pending = page.waitForResponse((r) => r.url().endsWith('/connect'))
    await click('Create token')
    const { token } = await (await pending).json()
    await click('I saved the token')
    await client.connect(
      new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
        requestInit: { headers: { authorization: 'Bearer ' + token } },
      }),
    )
    async function call(name: string, args: Record<string, unknown> = {}) {
      const r = await client.callTool({ name, arguments: args })
      assert.ok(!r.isError)
      return JSON.parse((r.content as { text: string }[])[0].text)
    }
    const v = await call('versions')
    assert.equal(v.language, 'ru')
    assert.equal(v.pendingQuestions.length, 1)
    const review = await call('review', { candidate: v.pendingQuestions[0].at.id })
    const question = review.discussions.items[0]
    assert.equal(question.item, 'refund')
    assert.equal(question.selection, '119 мин')
    await call('prepare', {
      intent: uid(),
      change: { op: 'reply', discussion: question.id, body: 'Посещение списывается.' },
    })
    assert.equal((await call('versions')).pendingQuestions.length, 0)
    await page.goto(f.origin + '/?project=' + project + '#view=tour')
    await page.getByText('Посещение списывается.', { exact: false }).first().waitFor()
    await click('Request a change')
    await page.locator('.tourDiscuss textarea').fill('Изменить границу до 90 минут')
    await shot('tour-change')
    await click('Create branch and request change')
    await page.getByText('Изменить границу до 90 минут', { exact: false }).first().waitFor()
    const updated = f.store.read(project)
    assert.equal(updated.branches.length, 2)
    assert.deepEqual(updated.candidates, p.candidates)
    assert.equal(updated.branches[1].versions.at(-1)!.questions.length, 1)
    const requests = await call('versions')
    assert.equal(requests.changeRequests[0].branch, updated.branches[1].id)
    const branch = ref(updated.branches[1])
    // In a draft the form promises only what happens: other candidates stay ready.
    await page.goto(f.origin + '/?project=' + project + '&branch=' + branch.id + '#view=tour')
    await click('Request a change')
    await page.getByText('from this draft stay ready.', { exact: false }).waitFor()
    const change = await call('prepare', {
      intent: uid(),
      change: {
        op: 'patch',
        branch,
        item: 'boundary',
        note: 'Два действия',
        fields: {
          choices: [
            { label: 'Перенести', outcome: 'Место остаётся занятым', source: 'refund' },
            { label: 'Отменить', outcome: 'Можно вернуть посещение', source: 'refund' },
          ],
        },
      },
    })
    // The new branch may already be open. Change documents so the MCP link
    // fetches its latest revision even if only the fragment differs.
    await page.goto('about:blank')
    await page.goto(change.url + '#view=tour')
    await page.getByRole('button', { name: /Перенести/ }).click()
    await has('Место остаётся занятым')
    await page.getByRole('button', { name: /Отменить/ }).click()
    await has('Можно вернуть посещение')
    await page.getByText('Why this result?').click()
    await page.getByText('Open source item', { exact: false }).waitFor()
    async function importRelease(name: string) {
      await page.locator('.project').click()
      await click('New project')
      await page.getByLabel('New project name').fill('BAAG ' + name)
      await page.getByLabel('Start with', { exact: true }).selectOption('import')
      await page.locator('dialog input[type=file]').setInputFiles('spec/approved/' + name + '.json')
      await click('Create project')
      await click('Try scenarios')
    }
    await importRelease('R2')
    await has('Спросить или вернуть на доработку?')
    await page.getByRole('button', { name: /Уточнить у команды/ }).click()
    await page
      .locator('.tourResult')
      .getByText(/Состояние кандидата сохранится/)
      .waitFor()
    await click('Next scenario')
    await page.getByRole('button', { name: /Действующий релиз/ }).click()
    await page
      .locator('.tourResult')
      .getByText(/откроется новая ветка/)
      .waitFor()
    await click('Next scenario')
    await page
      .locator('.tourOptions')
      .getByRole('button', { name: /Язык проекта/ })
      .click()
    await page
      .locator('.tourResult')
      .getByText(/на английском/)
      .waitFor()
    await click('Map')
    await checkAtlas(page)
    await importRelease('R1')
    await has('Who can approve the release?')
    await page.getByRole('button', { name: /MCP agent/ }).click()
    await has('Cannot approve')
    await page.evaluate(() => document.fonts.ready)
    await shot('tour-en')
    await page.locator('.tourOptions').getByRole('button', { name: /Owner/ }).click()
    await has('Can approve in the browser')
    await click('Next scenario')
    await page.getByRole('button', { name: /Included branch/ }).click()
    await has('The candidate is out of date. Assemble a new one and review it again.')
    await click('Next scenario')
    await has('Planned')
    await page.getByRole('button', { name: /One session/ }).click()
    assert.equal(await page.getByText('Approve release').count(), 0)
    await page.getByLabel('Interface language').selectOption('ru')
    await has('Кто может утвердить релиз?')
    await page.getByRole('button', { name: /Агент через MCP/ }).click()
    await has('Утверждение недоступно')
    await shot('tour-ru')
    await page.setViewportSize({ width: 390, height: 844 })
    await fits()
    await shot('tour-phone')
    assert.deepEqual(errors, [])
    console.log(
      'OK: EN/RU tours, responsive simulation, owner to MCP reply, request from a frozen release',
    )
  } catch (e) {
    await shot('tour-failure')
    throw e
  } finally {
    await client.close()
    await page.close()
    f.close()
  }
}
