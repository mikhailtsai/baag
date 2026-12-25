import assert from 'node:assert/strict'
import type { Browser } from 'playwright-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { fixture } from './fixture.ts'
import { uid } from '../src/graph.ts'
import { assign, simulated } from './decision-fixture.ts'

export async function semanticReview(browser: Browser) {
  const f = await fixture(false)
  const page = await browser.newPage({ viewport: { width: 1360, height: 960 }, locale: 'ru-RU' })
  const client = new Client({ name: 'BAAG review test', version: '1' })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const click = (name: string) => button(name).click()
  const shot = (name: string) => page.screenshot({ path: 'test-results/' + name + '.png' })
  const fits = async (selector: string) =>
    assert.ok(await page.locator(selector).evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
  const realFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async (url, opts) => {
    const dest = new URL(url instanceof Request ? url.url : url)
    if (dest.origin === f.origin) return realFetch(url, opts)
    assert.equal(dest.href, 'https://api.typesafe.ai/v1/systemone')
    const body = JSON.parse(String(opts?.body))
    assert.doesNotMatch(body.state, /hola/)
    assert.match(JSON.stringify(body.questions), /hola/)
    assert.doesNotMatch(JSON.stringify(body), /Мой испанский|fixture-only|privacy-test/)
    calls++
    const reply = simulated(body.questions)
    // An explicit lack of evidence is different from a close vote.
    if (calls === 1) {
      reply.answers.q1.choice = 'uncertain'
      reply.answers.q1.probabilities = { consistent: 0, conflict: 0, unrelated: 0, uncertain: 1 }
    } else assert.deepEqual(Object.keys(body.questions), ['q2'])
    reply.answers.q2.probabilities = { covered: 0.38, missing: 0.62, uncertain: 0, irrelevant: 0 }
    return Response.json(reply)
  }
  try {
    await page.goto(f.origin)
    await click('Подключения')
    await click('Создать проект для агента')
    await page.getByLabel('Логин').fill('owner')
    await page.getByLabel('Пароль').fill(uid())
    await page.getByLabel('Название проекта').fill('Мой испанский')
    await click('Создать проект')
    await button('Создать токен').waitFor()
    const pending = page.waitForResponse((r) => r.url().endsWith('/connect'))
    await click('Создать токен')
    const { token } = await (await pending).json()
    await click('Токен сохранён')
    await client.connect(
      new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
        requestInit: { headers: { authorization: 'Bearer ' + token } },
      }),
    )
    async function call(name: string, args: Record<string, unknown> = {}) {
      const r = await client.callTool({ name, arguments: args })
      const data = (r.content as { text: string }[])[0].text
      assert.ok(!r.isError, data.slice(0, 200))
      return JSON.parse(data)
    }
    const v = await call('versions')
    assign(f.store, f.store.get<{ owner: string }>('SELECT owner FROM platform')!.owner)
    await page.reload()
    await click('Модели')
    await page.getByLabel('Суточные лимиты для каждой модели в каждом проекте').check()
    const quota = (name: string) => page.locator('.quotaRow').filter({ hasText: name }).locator('input')
    await quota('JEV').fill('200')
    await quota('DeepSeek').fill('100')
    await click('Сохранить суточные лимиты')
    await page.getByText('Осталось 200 / 200').waitFor()
    await page.getByText('Осталось 100 / 100').waitFor()
    await page.locator('.quotas').evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await shot('model-quotas')
    await page.setViewportSize({ width: 390, height: 844 })
    await fits('.modelPage')
    await page.setViewportSize({ width: 1360, height: 960 })
    const action = (change: unknown) => call('prepare', { intent: uid(), change })
    const items = [
      ['g', 'goal', 'Запомнить приветствия', 'uses', 'p'],
      ['student', 'actor', 'Ученик', 'acts', 's'],
      ['p', 'process', 'Упражнение с переводом', 'contains', 's'],
      ['s', 'step', 'Выбрать перевод слова hola'],
      ['screen', 'screen', 'Сразу показать результат и баллы', 'shows', 's'],
      ['ex', 'example', 'Как перевести hola?', 'tests', 's'],
    ].map(([id, kind, title, type, to]) => ({
      id,
      kind,
      title,
      text:
        id === 'screen'
          ? 'За правильный ответ ученик получает два балла.'
          : id === 's'
            ? 'За правильный ответ ученик получает один балл.'
            : title,
      source: 'privacy-test',
      links: type ? [{ type, to }] : [],
      ...(id === 'ex'
        ? {
            choices: [
              { label: 'Привет', outcome: 'Верно, +1 балл.', source: 's' },
              { label: 'Пока', outcome: 'Попробуйте ещё раз.', source: 's' },
            ],
          }
        : {}),
    }))
    const { head } = await action({
      op: 'save',
      branch: { id: v.initialDraft.branch, rev: 1 },
      items,
      remove: [],
      note: 'Добавить приветствие',
    })
    const review = await call('review', { branch: head.id, revision: head.rev })
    assert.deepEqual(review.issues.items, [])
    assert.equal(review.semantic.checked, 0)
    await page.goto(review.semantic.ownerUrl)
    await click('Проверить изменения')
    await page.getByText('Что будет отправлено').click()
    const preview = await page.locator('.sendReview pre').innerText()
    assert.match(preview, /hola/)
    assert.doesNotMatch(preview, /privacy-test/)
    assert.equal(calls, 0)
    await click('Отправить один пакет')
    await page.locator('.probe.conflict').first().waitFor()
    assert.equal(calls, 1)
    await page.getByText('Модель не смогла решить · 2').click()
    await page.getByText('Модель не смогла решить', { exact: true }).waitFor()
    assert.equal(await page.locator('.inspection').getByText('%').count(), 0)
    await page.getByText('Не хватает данных', { exact: true }).waitFor()
    const first = (await call('review', { branch: head.id, revision: head.rev })).semantic
    assert.equal(first.uncertain, 2)
    assert.equal(first.canClarify, 1)
    assert.equal(first.needsContext, 1)
    await click('Посмотреть уточнённые вопросы')
    await page.getByText('Что будет отправлено').click()
    const follow = JSON.parse(await page.locator('.sendReview pre').innerText())
    assert.deepEqual(Object.keys(follow.questions), ['q2'])
    const a = JSON.parse(preview).questions.q2.instructions
    const b = follow.questions.q2.instructions
    assert.deepEqual(a.evidence, b.evidence)
    assert.notEqual(a.question, b.question)
    assert.equal(calls, 1)
    await click('Отправить один пакет')
    await page.getByText('После уточнения остались сомнения.', { exact: false }).waitFor()
    assert.equal(calls, 2)
    await page.getByText('Правила проверки проекта').click()
    await click('Включить строгий режим')
    await page.getByText('Строгий режим', { exact: true }).waitFor()
    const rc = await action({ op: 'build', name: 'Первое упражнение', base: 0, branches: [head] })
    const current = await call('review', { candidate: rc.id })
    assert.ok(current.semantic.blocked && current.semantic.strict && current.semantic.warnings)
    assert.equal(current.semantic.checks.items[0].verdict, 'conflict')
    assert.equal(current.semantic.prototype, 'prototype')
    assert.equal(current.semantic.remaining, 0)
    assert.equal(current.semantic.canClarify, 0)
    assert.equal(current.semantic.needsContext, 1)
    assert.equal(current.semantic.rounds, 2)
    assert.deepEqual(current.semantic.screenEvidence.items, ['screen'])
    // What stayed open is counted next to what was checked.
    await page.goto(rc.url)
    await page.locator('.reviewScan').getByText('Модель не смогла решить 2').waitFor()
    await page.goto('about:blank')
    await page.goto(current.semantic.ownerUrl)
    assert.equal(await page.getByText('Модель не нашла ни', { exact: false }).count(), 0)
    await page.locator('.probe.conflict summary').first().click()
    assert.ok(await button('Утвердить релиз').isDisabled())
    await shot('semantics')
    await page.setViewportSize({ width: 390, height: 844 })
    await fits('dialog')
    await fits('.inspection')
    await shot('semantic-phone')
    await page.getByText('Зафиксировать ручную проверку').click()
    await page
      .getByLabel('Обоснование решения')
      .fill('Результат виден сразу. За повтор балл не начисляем.')
    await click('Сохранить проверку без выпуска')
    await page.locator('.inspection .success').waitFor()
    assert.equal((await call('review', { candidate: rc.id })).semantic.blocked, false)
    // The owner tries one option and returns the candidate. The agent resumes from versions alone.
    await page.goto('about:blank')
    await page.goto(rc.url + '#view=tour')
    await page
      .locator('.tourOptions')
      .getByRole('button', { name: /Привет/ })
      .click()
    await click('Попросить изменить')
    const body = 'Начислять один балл только за первый правильный ответ.'
    await page.locator('.tourDiscuss textarea').fill(body)
    const returned = page.waitForResponse((r) => r.url().endsWith('/change'))
    await click('Вернуть кандидата')
    assert.ok((await returned).ok())
    const queue = await call('versions')
    assert.equal(queue.returnedCandidates.length, 1)
    assert.deepEqual(queue.returnedCandidates[0].refs, [head])
    assert.deepEqual(queue.returnedCandidates[0].heads, [head])
    assert.equal(queue.returnedCandidates[0].item, 'ex')
    const { candidate } = queue.returnedCandidates[0]
    const feedback = await call('review', { candidate })
    assert.equal(feedback.current, false)
    assert.deepEqual(feedback.returnRequest, { item: 'ex', selection: 'Привет', body })
    const edit = await action({
      op: 'save',
      branch: queue.returnedCandidates[0].heads[0],
      note: 'Уточнить повторную попытку',
      items: items
        .filter((n) => n.id === 's' || n.id === 'screen')
        .map((n) => ({
          ...n,
          text: n.id === 's' ? body : 'Показать +1 за первый успех. При повторе счёт не меняется.',
        })),
      remove: [],
      replace: ['s', 'screen'],
    })
    const pendingReturn = (await call('versions')).returnedCandidates[0]
    assert.deepEqual(pendingReturn.refs, [head])
    assert.deepEqual(pendingReturn.heads, [edit.head])
    const second = await action({
      op: 'build',
      base: 0,
      branches: [edit.head],
      name: 'Баллы за первый успех',
    })
    assert.deepEqual((await call('versions')).returnedCandidates, [])
    const next = await call('review', { candidate: second.id, limit: 1, offset: 1 })
    assert.equal(next.current, true)
    assert.equal(next.changes.total, items.length)
    assert.equal(next.sinceReturn.candidate, rc.id)
    assert.deepEqual(next.sinceReturn.request, feedback.returnRequest)
    assert.equal(next.sinceReturn.changes.total, 2)
    assert.equal(next.sinceReturn.changes.items.length, 1)
    assert.equal(next.semantic.blocked, true)
    assert.equal(next.semantic.rounds, 0)
    assert.equal(next.semantic.signoff, undefined)
    await page.goto(second.url)
    const comparison = page.locator('.returnComparison')
    await comparison.getByText(body, { exact: true }).first().waitFor()
    assert.match(await comparison.innerText(), /Как перевести hola\? · Привет/)
    assert.equal(await comparison.locator('details').count(), 2)
    await comparison.locator('summary').first().click()
    assert.match(
      await comparison.locator('details[open] .delta.before').innerText(),
      /получает один балл/,
    )
    assert.ok((await comparison.locator('details[open] .delta.after').innerText()).includes(body))
    await fits('.returnComparison')
    await comparison.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await shot('return-phone')
    await page.setViewportSize({ width: 1360, height: 960 })
    await fits('.returnComparison')
    await comparison.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await shot('return-desktop')
    assert.equal(f.store.read(v.id).releases.length, 0)
    assert.equal(calls, 2)
    assert.deepEqual(errors, [])
    console.log(
      'OK: daily quotas, MCP to owner review, disclosure, strict mode, manual resolution, returned candidate and scoped revision on mobile',
    )
  } catch (e) {
    await shot('semantic-error')
    if (errors.length) console.log(errors)
    throw e
  } finally {
    globalThis.fetch = realFetch
    await client.close()
    await page.close()
    f.close()
  }
}
