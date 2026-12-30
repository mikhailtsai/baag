import assert from 'node:assert/strict'
import type { Browser } from 'playwright-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { fixture } from './fixture.ts'
import { uid } from '../src/graph.ts'

export async function onboarding(browser: Browser) {
  const f = await fixture(false)
  const p = await browser.newPage({ viewport: { width: 1340, height: 905 }, locale: 'ru-RU' })
  const client = new Client({ name: 'BAAG walkthrough', version: '1' })
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(6000)
  const button = (name: string) => p.getByRole('button', { name, exact: true })
  const click = async (name: string) => button(name).click()
  const shot = (name: string) => p.screenshot({ path: 'test-results/' + name + '.png' })
  try {
    await p.goto(f.origin)
    await click('Подключения')
    await click('Создать проект для агента')
    assert.equal(await p.getByLabel('Начать с', { exact: true }).inputValue(), 'empty')
    await p.getByLabel('Логин').fill('local-owner')
    await p.getByLabel('Пароль').fill(uid())
    await p.getByLabel('Название проекта').fill('Мастерская')
    await click('Создать проект')
    await button('Создать токен').waitFor()
    await p.evaluate(() => document.fonts.ready)
    await shot('connect')
    assert.ok((await p.locator('pre').first().textContent())?.includes(f.origin + '/mcp'))
    await p.setViewportSize({ width: 390, height: 844 })
    await p.getByLabel('Приложение').selectOption('Claude Code')
    assert.ok((await p.locator('pre').first().textContent())?.includes('${BAAG_MCP_TOKEN}'))
    await shot('connect-phone')
    assert.ok(await p.locator('.scroll').evaluate((e) => e.scrollWidth <= e.clientWidth))
    await p.setViewportSize({ width: 1340, height: 905 })
    await p.getByLabel('Приложение').selectOption('OpenCode')
    assert.ok((await p.locator('pre').first().textContent())?.includes('{env:BAAG_MCP_TOKEN}'))
    const pending = p.waitForResponse((r) => r.url().endsWith('/connect'))
    await click('Создать токен')
    const { token } = await (await pending).json()
    await click('Токен сохранён')
    assert.ok(token && !(await p.locator('body').innerText()).includes(token))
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
    assert.equal(v.name, 'Мастерская')
    assert.equal((await call('read_spec', v.initialDraft)).total, 0)
    await click('Обновить статус')
    await p.getByText('Клиент обращался к проекту').waitFor()
    await click('Модели')
    await p.getByText('Внешние вызовы', { exact: true }).waitFor()
    await p.waitForTimeout(160)
    await shot('models')
    if (!process.env.BAAG_TEST_MODELS) {
      await p.locator('.providerCell').filter({ hasText: 'OpenAI' }).click()
      await p.getByLabel('Ключ API OpenAI').fill('example-only')
      await p.locator('dialog').getByRole('button', { name: 'Подключить', exact: true }).click()
      await p.locator('dialog').waitFor({ state: 'detached' })
      const vision = p.getByLabel('Модель · Анализ изображений')
      // The list comes from the provider. A failure says why and can be repeated.
      let listed = ['gpt-6.1-terra', 'words-only']
      let fails = true
      await p.route('**/providers/openai/models', (r) =>
        fails
          ? r.fulfill({
              status: 502,
              json: {
                error: 'The provider refused this key. Check the key and its permission to list models.',
              },
            })
          : r.fulfill({ json: { models: listed.map((id) => ({ id, images: id !== 'words-only' })) } }),
      )
      const row = p.locator('.assignment').filter({ hasText: 'Анализ изображений' })
      await p.getByLabel('Провайдер · Анализ изображений').selectOption('openai')
      await row.getByText('Провайдер отклонил ключ.', { exact: false }).waitFor()
      await shot('models-refused')
      assert.ok(await row.getByRole('button', { name: 'Сохранить', exact: true }).isDisabled())
      fails = false
      await row.getByRole('button', { name: 'Загрузить снова' }).click()
      await vision.selectOption('|gpt-6.1-terra')
      assert.deepEqual(await vision.locator('option').allTextContents(), ['gpt-6.1-terra'])
      assert.equal(await p.locator('.modelPage input[list]').count(), 0)
      await shot('models-choice')
      await p.getByLabel('Рассуждение · Анализ изображений').selectOption('high')
      await click('Сохранить')
      await p.getByText('Назначение сохранено для всех проектов.').waitFor()
      await p.reload()
      await p.locator('.modelPage').waitFor()
      assert.equal(await vision.inputValue(), '|gpt-6.1-terra')
      assert.equal(await p.getByLabel('Рассуждение · Анализ изображений').inputValue(), 'high')
      // A saved model can disappear. The others stay in reach.
      listed = ['another-model']
      await p.reload()
      await row.getByText('Провайдер больше не предлагает эту модель.', { exact: false }).waitFor()
      await shot('models-gone')
      assert.deepEqual(await vision.locator('option').allTextContents(), [
        'gpt-6.1-terra · нет в списке провайдера',
        'another-model',
      ])
      await p.getByLabel('Общий предел на проект').fill('10')
      await click('Сохранить предел')
      await p.getByText('Использовано 0 из 10', { exact: false }).waitFor()
      await p.getByLabel('Лимит проекта').fill('3')
      await click('Сохранить лимит')
      await p.getByText('Использовано 0 из 3', { exact: false }).waitFor()
      for (const form of await p.locator('.limitForm').all()) {
        const input = await form.locator('input').boundingBox(),
          btn = await form.locator('button').boundingBox()
        assert.ok(input && btn && Math.abs(input.y - btn.y) < 1)
      }
      await shot('limits')
      const visionRow = p.locator('.assignment').filter({ hasText: 'Анализ изображений' })
      const probe = visionRow.getByRole('button', { name: 'Проверить соединение' })
      await probe.click()
      await probe.click()
      await button('Разрешить один вызов').waitFor()
      await click('Отмена')
      assert.equal(f.store.all('SELECT id FROM evaluations').length, 0)
      await p.locator('.providerCell').filter({ hasText: 'Google Gemini' }).click()
      await p.locator('dialog select').selectOption('cloud')
      await p.getByLabel('Идентификатор проекта Google Cloud').waitFor()
      await p.locator('dialog select').selectOption('studio')
      await p.getByLabel('Идентификатор проекта Google Cloud').waitFor({ state: 'detached' })
      await shot('gemini-key')
      await p.locator('dialog input[name=secret]').fill('fixture-only')
      await p.locator('dialog').getByRole('button', { name: 'Подключить', exact: true }).click()
      await p.locator('dialog').waitFor({ state: 'detached' })
      await click('Добавить модель решений')
      await shot('decision-service')
      await p.locator('dialog input[name=name]').fill('Nace')
      await p.locator('dialog input[name=url]').fill('https://console.nace.ai/v1')
      await p.locator('dialog input[name=secret]').fill('fixture-only')
      await click('Добавить')
      await p.locator('.providerCell').filter({ hasText: 'Nace' }).waitFor()
      await click('Добавить локального провайдера')
      await p.locator('dialog input[name=name]').fill('Ollama')
      await p.locator('dialog input[name=model]').fill('example-model')
      await click('Добавить')
      await p.locator('.providerCell').filter({ hasText: 'Ollama' }).waitFor()
      await p.setViewportSize({ width: 390, height: 844 })
      await p.locator('.modelPage').evaluate((el) => el.scrollIntoView())
      await shot('models-phone')
      assert.ok(await p.locator('.modelPage').evaluate((el) => el.scrollWidth <= el.clientWidth))
      await p.setViewportSize({ width: 1340, height: 905 })
    }
    if (process.env.BAAG_TEST_MODELS) {
      await button('Проверить соединение').first().click()
      await p.getByText('Получен корректный ответ на тестовый запрос.').waitFor({ timeout: 35000 })
      const saved = p.waitForResponse((r) => r.url().endsWith('/models'))
      await p.getByLabel('Разрешить локальное сравнение', { exact: false }).click()
      assert.equal((await saved).status(), 200)
      await p
        .getByLabel('Разрешить локальное сравнение', { exact: false })
        .and(p.locator(':checked'))
        .waitFor()
      assert.ok((await client.listTools()).tools.some((t) => t.name === 'compare_local'))
    }
    const action = (change: unknown) => call('prepare', { intent: uid(), change })
    const items = [
      ['g', 'goal', 'Вернуть заказ клиенту', 'uses', 'p'],
      ['person', 'actor', 'Мастер', 'acts', 's'],
      ['p', 'process', 'Выдать заказ', 'contains', 's'],
      ['s', 'step', 'Отметить выдачу'],
      ['ex', 'example', 'Выданный заказ закрыт', 'tests', 's'],
    ].map(([id, kind, title, type, to]) => ({
      id,
      kind,
      title,
      text: title,
      links: type ? [{ type, to }] : [],
    }))
    const change = await action({
      op: 'save',
      branch: { id: v.initialDraft.branch, rev: 1 },
      items,
      remove: [],
      note: 'Предложение по выдаче заказа',
    })
    assert.equal(
      (await call('review', { branch: change.head.id, revision: change.head.rev })).issues.total,
      0,
    )
    if (process.env.BAAG_TEST_MODELS) {
      const result = await call('compare_local', {
        intent: uid(),
        branch: change.head.id,
        revision: change.head.rev,
        source: 'p',
        target: 's',
      })
      assert.equal(result.result.provider, 'local')
    }
    const presentation = {
      overview: 'Мастер отмечает выдачу заказа в мастерской.',
      topics: [
        {
          title: 'Когда заказ закрыт',
          outcome: 'После выдачи мастер закрывает заказ.',
          example: 'Выдали вещь клиенту и отметили выдачу.',
          stage: 'requirement',
          items: ['p', 's', 'ex'],
        },
      ],
      consideration: 'Уточните, что увидит мастер при повторной выдаче.',
    }
    const rc = await action({
      op: 'build',
      base: 0,
      name: 'Первая выдача',
      branches: [change.head],
      presentation,
    })
    assert.deepEqual((await call('review', { candidate: rc.id })).presentation, presentation)
    await p.goto(rc.url)
    await button('Утвердить релиз').waitFor()
    await p.getByText('Первая выдача', { exact: true }).first().waitFor()
    if (process.env.BAAG_TEST_MODELS) await p.getByText('Подсказки при подготовке').waitFor()
    await p.getByText(presentation.overview).waitFor()
    await p.getByText(presentation.consideration).waitFor()
    await p.locator('.moreStory summary').click()
    await p.getByText(presentation.topics[0].example).waitFor()
    await shot('first-review')
    assert.equal(f.store.read(v.id).releases.length, 0)
    await click('Подключения')
    await click('Отозвать')
    await click('Отключить')
    await p.getByText('Действующих токенов пока нет.').waitFor()
    await assert.rejects(client.listTools())
    assert.deepEqual(errors, [])
    console.log('OK: new owner, blank project, client templates, MCP to web review, revoke')
  } catch (e) {
    await shot('onboarding-error')
    throw e
  } finally {
    await client.close()
    await p.close()
    f.close()
  }
}
