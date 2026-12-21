import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { fixture } from './fixture.ts'

const site = process.env.BAAG_TEST_URL
const local = site ? null : await fixture(false)
const origin = site ?? local!.origin
const executablePath =
  process.env.CHROMIUM_PATH || execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim()
const browser = await chromium.launch({ headless: true, executablePath })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'ru-RU' })
const errors: string[] = []
page.on('pageerror', (e) => errors.push(e.message))
page.setDefaultTimeout(6000)
const button = (name: string) => page.getByRole('button', { name, exact: true })
const click = async (name: string) => button(name).click()
const shot = (name: string) => page.screenshot({ path: 'test-results/' + name + '.png' })
try {
  const session = await page.context().newCDPSession(page)
  await session.send('WebAuthn.enable')
  await session.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  await page.goto(origin)
  await page.getByText('Business as a Graph', { exact: true }).waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await page.locator('.areaCard').count(), 9)
  await shot('baag')
  await click('Начать работу')
  assert.equal(await page.locator('dialog select').inputValue(), 'baag')
  await click('Отмена')
  await page.getByText('Выпуск релиза', { exact: true }).click()
  await page.getByRole('heading', { name: 'Принять решение о выпуске' }).waitFor()
  await page.locator('.linkedRecords .record').filter({ hasText: 'S20' }).first().click()
  await page
    .getByText('Проверить полномочия, намерение и действительность решения', { exact: true })
    .first()
    .waitFor()
  assert.ok(page.url().endsWith('#item=S20'))
  await page.goBack()
  await page.getByRole('heading', { name: 'Принять решение о выпуске' }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await click('Оглавление и поиск')
  const finder = page.getByLabel('Поиск в спецификации')
  await finder.fill('AC50')
  await finder.press('Enter')
  await page.locator('.pageTitle').filter({ hasText: 'AC50' }).waitFor()
  await shot('baag-mobile')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(origin + '/?example=studio')
  await page.locator('.node.selected').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await shot('graph')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('mobile')
  await page.locator('.node.selected').click()
  await page.locator('.inspector.visible').waitFor()
  await shot('card')
  await click('Закрыть карточку')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.locator('.node').filter({ hasText: 'Возврат посещения' }).click()
  if (!(await button('Начать работу').isVisible())) throw Error('Use a fresh test volume.')
  const password = crypto.randomUUID()
  await click('Начать работу')
  await page.getByLabel('Логин').fill('local-test')
  await page.getByLabel('Пароль').fill(password)
  await click('Создать проект')
  await click('Изменить')
  const input = page.locator('dialog textarea')
  await input.fill((await input.inputValue()) + ' Срок считается по времени студии.')
  await shot('edit')
  await click('Сохранить в ветке')
  await page.locator('.inspector').getByText('Срок считается', { exact: false }).waitFor()
  const models = !!site || !!process.env.BAAG_TEST_MODELS
  if (models) {
    await click('Проверить смысл')
    await page.locator('dialog select').first().selectOption('local')
    await click('Сравнить')
    await page.locator('dialog [role="status"]').waitFor()
    await shot('model')
    if (process.env.BAAG_TEST_GENERATION === '1') {
      const provider = page.locator('dialog select').first()
      await provider.selectOption('llm')
      assert.ok((await provider.locator('option:checked').textContent())?.includes('локальный черновик'))
      await click('Предложить текст')
      await page.locator('dialog [role=status]').waitFor({ timeout: 35000 })
      await shot('draft')
      if (await button('Перенести в редактор').isVisible()) {
        await click('Перенести в редактор')
        assert.ok((await input.inputValue()).trim().length)
        await page.locator('dialog footer').getByText('Отмена').click()
      } else {
        await page.getByText('Модель вернула исходный текст без изменений.').waitFor()
        await page.locator('dialog footer').getByText('Закрыть').click()
      }
      assert.ok((await page.locator('.inspector .bodyText').innerText()).includes('по времени студии'))
    } else await page.locator('dialog footer').getByText('Закрыть').click()
  }
  await click('Настройки')
  await page.getByLabel('Пароль учётной записи').fill(password)
  await click('Привязать ключ доступа')
  await page.getByText('Ключ доступа привязан').waitFor()
  await click('Собрать RC')
  await click('Собрать и проверить')
  await button('Утвердить релиз').waitFor()
  await shot('review')
  if (models) await page.getByText('Подсказки при подготовке').waitFor()
  await click('Утвердить релиз')
  await page.getByRole('checkbox').check()
  await click('Запросить подтверждение')
  await page.route(
    '**/publish',
    async (route) => {
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      await route.abort()
    },
    { times: 1 },
  )
  await click('Выпустить R1')
  await click('Проверить статус')
  await page.locator('.document .notice.success').filter({ hasText: 'Выпущен R1' }).waitFor()
  await page.reload()
  await page.getByText('Выпущен R1', { exact: false }).waitFor()
  await click('Карта')
  await click('Новая ветка')
  await page.getByLabel('Название ветки').fill('Уточнение')
  await click('Открыть ветку')
  await page.locator('.version').filter({ hasText: 'Уточнение' }).waitFor()
  await page.locator('.project').click()
  await page.getByLabel('Название нового проекта').fill('Мастерская')
  await page.locator('dialog select').selectOption('empty')
  await click('Создать проект')
  await click('Описать процесс')
  await page.getByLabel('Название процесса').fill('Выдача заказа')
  await page.locator('dialog textarea').fill('Клиент забирает свой заказ')
  await click('Далее')
  await page.getByLabel('Кто выполняет действие?').fill('Мастер')
  await page.locator('dialog textarea').fill('Меняет статус заказа')
  await click('Далее')
  await page.locator('dialog textarea').first().fill('Заказ выдан')
  await click('Создать описание')
  await page.locator('.node').nth(5).waitFor()
  await page.getByTitle('Проверить структуру').click()
  await page.locator('dialog').getByText('Описание не заполнено', { exact: false }).waitFor()
  await click('Закрыть')
  await page.locator('.project').click()
  await page.locator('dialog select').selectOption('baag')
  await click('Создать проект')
  await page.locator('.areaCard').first().waitFor()
  await finder.fill('RL1')
  await finder.press('Enter')
  await page.locator('.reading table').first().waitFor()
  await click('Связи на карте')
  await page.locator('.nearCard.center').filter({ hasText: 'RL1' }).waitFor()
  await shot('baag-map')
  await click('Чтение')
  await click('Изменить')
  const desc = page.locator('dialog textarea').first()
  await desc.fill((await desc.inputValue()) + '\n\nИзменение в собственной копии.')
  await click('Сохранить в ветке')
  await page.locator('.reading .rich').first().getByText('Изменение в собственной копии.').waitFor()
  await page.reload()
  await page.locator('.reading .rich').first().getByText('Изменение в собственной копии.').waitFor()
  await click('Собрать RC')
  await click('Собрать и проверить')
  await button('Утвердить релиз').waitFor()
  assert.ok(await button('Утвердить релиз').isEnabled())
  await shot('baag-rc')
  await click('Открыть содержание')
  await page.locator('.areaCard').first().waitFor()
  await finder.fill('M2')
  await finder.press('Enter')
  await page.locator('.pageTitle').filter({ hasText: 'M2' }).waitFor()
  assert.equal(await button('Изменить').count(), 0)
  await page.goto(origin + '/?example=baag#item=RL1')
  await page.locator('.reading table').first().waitFor()
  assert.equal(await page.getByText('Изменение в собственной копии.').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'OK: BAAG overview, traversal, mobile search, private copy, large RC, demo, edit, ' +
      (models ? 'local ONNX, ' : '') +
      (process.env.BAAG_TEST_GENERATION ? 'Qwen, ' : '') +
      'WebAuthn, RC, lost response, receipt, reload, next branch, blank project, missing exception',
  )
} catch (error) {
  await shot('failure')
  console.error(errors, await page.locator('[role=alert]').allInnerTexts())
  throw error
} finally {
  await browser.close()
  local?.close()
}
