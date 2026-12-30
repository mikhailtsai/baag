import assert from 'node:assert/strict'
import type { Browser, Route } from 'playwright-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { fixture } from './fixture.ts'
import { uid } from '../src/graph.ts'
import { hash } from '../src/store.ts'
import { apply, ref } from '../src/workflow.ts'
import { assign, owner, simulated, decision, draft } from './decision-fixture.ts'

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
    // It is off anyway until the server has said what an approval does now.
    await page.waitForLoadState('networkidle')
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
    const start = await call('review', { candidate: second.id, limit: 1 })
    const next = await call('review', start.next)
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

// The owner checks everything that is left with one confirmation.
export async function checkAll(browser: Browser) {
  const f = await fixture(false)
  const page = await browser.newPage({ viewport: { width: 1360, height: 960 }, locale: 'ru-RU' })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5000)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const realFetch = globalThis.fetch
  const sent: string[] = []
  let mode: 'answer' | 'fail' = 'answer'
  let release = () => {}
  let gate = Promise.resolve()
  const hold = () => (gate = new Promise((done) => (release = done)))
  globalThis.fetch = async (url, opts) => {
    const dest = new URL(url instanceof Request ? url.url : url)
    if (dest.origin === f.origin) return realFetch(url, opts)
    const { questions } = JSON.parse(String(opts?.body))
    await gate
    if (mode === 'fail') return Response.json({}, { status: 529 })
    sent.push(...Object.keys(questions))
    const reply = simulated(questions)
    for (const a of Object.values(reply.answers)) {
      const best = ['consistent', 'covered', 'skip'].find((v) => v in a.probabilities)!
      a.choice = best
      for (const v of Object.keys(a.probabilities)) a.probabilities[v] = v === best ? 1 : 0
    }
    return Response.json(reply)
  }
  try {
    const post = async (path: string, data: unknown) => {
      const r = await page.request.post(f.origin + '/api/' + path, {
        ...{ data, headers: { Origin: f.origin } },
      })
      assert.ok(r.ok(), await r.text())
      return r.json()
    }
    await post('login', { name: 'owner', password: uid() })
    const item = { context: '', source: '', links: [] }
    const graph = Array.from({ length: 26 }, (_, i) => ({
      ...{ ...item, id: 's' + i, kind: 'step', title: 'Шаг ' + i, text: 'Описание шага ' + i },
    }))
    const { id } = await post('projects', { name: 'Много вопросов', graph, language: 'ru' })
    const change = assign(f.store, f.store.get<{ owner: string }>('SELECT owner FROM platform')!.owner)
    const daily = (limit: number) =>
      change({
        op: 'daily',
        limits: [
          { ...decision, limit },
          { ...draft, limit: 1 },
        ],
      })
    daily(4)
    const { branches } = f.store.read(id)
    const url = f.origin + '/?project=' + id + '&branch=' + branches[0].id + '#view=checks'
    const saved = () => f.store.read(id).branches[0].versions.at(-1)!.rounds?.length ?? 0
    const text = (value: string | RegExp) => page.locator('.inspection').getByText(value).first()
    // What the owner has opened to confirm stays as it is, and a run says how it ended.
    async function interrupted() {
      const owner = { user: 'owner', name: 'owner', role: 'owner', channel: 'web' } as const
      const edit = (n: number) => {
        const p = f.store.read(id)
        const b = p.branches[0]
        const items = Array.from({ length: 26 }, (_, i) => ({
          ...{ ...item, id: 's' + i, kind: 'step' as const, title: 'Шаг ' + i },
          text: 'Описание ' + n + ' шага ' + i,
        }))
        apply(p, { op: 'save', branch: ref(b), note: 'Edit', items, remove: [] }, owner)
        f.store.save(p)
      }
      edit(1)
      daily(60)
      // The page asks for the new limit at the turn of the day, here in two seconds.
      let limits = [1, 9]
      await page.route('**/api/projects/' + id + '?compact=1', async (route) => {
        const response = await route.fetch()
        const body = await response.json()
        if (limits.length)
          Object.assign(body.quotas.decision, { remaining: limits.shift(), reset: Date.now() + 2000 })
        await route.fulfill({ response, json: body })
      })
      const reopen = async () => {
        await page.goto('about:blank')
        await page.goto(url)
      }
      for (const [limit, says] of [
        [9, /Вызовов по лимиту осталось: 9/],
        [0, /Лимит внешних вызовов/],
      ] as const) {
        limits = [1, limit]
        await reopen()
        await click('Проверить все оставшиеся')
        await text(/18 вопросов · 1 вызов/).waitFor()
        await text(says).waitFor()
        await text(/18 вопросов · 1 вызов/).waitFor()
        const send = page.getByRole('button', { name: 'Отправить все эти вызовы', exact: true })
        assert.equal(await send.isDisabled(), limit === 0)
      }
      // The answers are there although the checks were closed when the run ended.
      limits = []
      await reopen()
      hold()
      await click('Проверить все оставшиеся')
      await click('Отправить все эти вызовы')
      await text('Проверяю оставшиеся вопросы').waitFor()
      await page.keyboard.press('Escape')
      const all = page.waitForResponse((r) => r.url().endsWith('?compact=1'))
      release()
      await all
      assert.equal(saved(), 5)
      const checks = page.locator('[data-checks]')
      await checks.click()
      await text('78 / 78').waitFor()
      // An edit ends a run, and the page says so.
      edit(2)
      await reopen()
      hold()
      await click('Проверить все оставшиеся')
      await click('Отправить все эти вызовы')
      await text('Проверяю оставшиеся вопросы').waitFor()
      edit(3)
      release()
      await text('Версия изменилась, поэтому запуск прервался.').waitFor()
      await page.locator('.checksRun').screenshot({ path: 'test-results/checks-run-edited.png' })
      // New answers never take away text that is not saved. The page says that it waits.
      const startRun = async () => {
        hold()
        await click('Проверить все оставшиеся')
        await click('Отправить все эти вызовы')
        await text('Проверяю оставшиеся вопросы').waitFor()
      }
      const field = page.locator('.tourDiscuss textarea')
      const typeInTour = async () => {
        await page.keyboard.press('Escape')
        await click('Сценарии')
        await click('Попросить изменить')
        await field.fill('Мой текст')
      }
      const refocus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
      const ready = page.getByText('Ответы проверок готовы.')
      edit(4)
      await reopen()
      await startRun()
      await typeInTour()
      release()
      await ready.waitFor()
      await page.screenshot({ path: 'test-results/checks-run-waits.png' })
      await page.setViewportSize({ width: 390, height: 844 })
      await page.screenshot({ path: 'test-results/checks-run-waits-phone.png' })
      await page.setViewportSize({ width: 1360, height: 960 })
      edit(5)
      await refocus()
      await page.waitForTimeout(700)
      assert.equal(await field.inputValue(), 'Мой текст')
      await click('Отмена')
      await ready.waitFor({ state: 'detached' })
      // The text of a candidate never changes, so the tour goes on with the new answers.
      {
        const p = f.store.read(id)
        apply(p, { op: 'build', name: 'RC', base: 0, branches: [ref(p.branches[0])] }, owner)
        f.store.save(p)
        await page.goto('about:blank')
        await page.goto(url.replace(/branch=.*#/, 'candidate=' + p.candidates.at(-1)!.id + '#'))
      }
      await startRun()
      await typeInTour()
      const answers = page.waitForResponse((r) => r.url().endsWith('?compact=1'))
      release()
      await answers
      await refocus()
      await page.waitForTimeout(700)
      assert.equal(await field.inputValue(), 'Мой текст')
      await checks.click()
      await text('78 / 78').waitFor()
      // A search is no draft, so the page still learns that the candidate came back.
      await page.keyboard.press('Escape')
      await click('Вернуться к спецификации')
      await page.getByText('Весь состав первой версии').click()
      await page.getByLabel('Найти изменение').last().fill('Шаг 1')
      {
        const p = f.store.read(id)
        const candidate = p.candidates.at(-1)!.id
        apply(p, { op: 'return', candidate, reason: 'Не тот шаг' }, owner)
        f.store.save(p)
      }
      await refocus()
      await page.getByText('Не тот шаг').first().waitFor()
      // Neither is the name of a connection that exists already.
      await page.goto(f.origin + '/?project=' + id + '&setup=mcp')
      await page.getByLabel('Название подключения').fill('Робот')
      await click('Создать токен')
      await page.getByText('Ожидаем первый вызов инструмента').waitFor()
      f.store.run('UPDATE keys SET lastUsed=?', Date.now())
      await refocus()
      await page.getByText('Клиент обращался к проекту').waitFor()
      // The page tries again if it could not load the answers.
      edit(6)
      await reopen()
      await startRun()
      let broken = 0
      await page.route('**/api/projects/' + id + '?compact=1', (route) =>
        broken++ ? route.fallback() : route.abort(),
      )
      release()
      await text(/страница не смогла их загрузить/).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Проверить все оставшиеся' }).count(), 0)
      await text('78 / 78').waitFor()
      // Without access it does not try for ever.
      edit(7)
      await reopen()
      await startRun()
      let denied = 0
      const api = '**/api/projects/' + id + '?compact=1'
      const deny = (route: Route) => (denied++, route.fulfill({ status: 403, json: { error: 'No' } }))
      await page.route(api, deny)
      release()
      await text(/больше нет доступа/).waitFor()
      await page.waitForTimeout(1500)
      assert.equal(denied, 1)
      await page.unroute(api, deny)
      edit(8)
      // Nothing goes out in the name of another person of the same browser.
      const before = sent.length
      await reopen()
      await click('Проверить все оставшиеся')
      const invite = uid()
      const expires = Date.now() + 60000
      f.store.run(
        'INSERT INTO invites(token,project,role,name,expires) VALUES(?,?,?,?,?)',
        ...[hash(invite), id, 'editor', 'other', expires],
      )
      await post('login', { name: 'other', password: uid(), invite })
      f.store.run("UPDATE members SET role='owner' WHERE project=?", id)
      await click('Отправить все эти вызовы')
      await text(/вошёл другой человек/).waitFor()
      assert.deepEqual([sent.length, saved()], [before, 0])
    }
    // 78 questions take five calls, and today's limit has four.
    await page.goto(url)
    await text(/78 вопросов осталось · 5 вызовов/).waitFor()
    await click('Проверить все оставшиеся')
    await text(/72 вопроса · 4 вызова/).waitFor()
    await text(/На потом останется: 6/).waitFor()
    await page.getByText('Что будет отправлено · 4').click()
    await page.getByText('Вызов 2 · 18').click()
    const seen = JSON.parse(await page.locator('.sentCall pre').innerText())
    assert.equal(sent.length, 0)
    // The run goes on in another view and stops after the call that is under way.
    hold()
    await click('Отправить все эти вызовы')
    await text('Проверяю оставшиеся вопросы').waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('.checksRun').screenshot({ path: 'test-results/checks-run-phone.png' })
    assert.ok(await page.locator('.inspection').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await page.setViewportSize({ width: 1360, height: 960 })
    await click('Остановить')
    await text('Остановлюсь после этого вызова…').waitFor()
    release()
    await text('Остановлено').waitFor()
    await text(/60 вопросов осталось · 4 вызова/).waitFor()
    assert.deepEqual([sent.length, saved()], [18, 1])
    // A failure keeps the answers that came before it.
    mode = 'fail'
    await click('Проверить все оставшиеся')
    await click('Отправить все эти вызовы')
    await text('Запуск прервался из-за ошибки').waitFor()
    assert.deepEqual([sent.length, saved()], [18, 1])
    mode = 'answer'
    daily(9)
    await page.goto('about:blank')
    await page.goto(url)
    await click('Проверить все оставшиеся')
    await text(/60 вопросов · 4 вызова/).waitFor()
    await click('Отправить все эти вызовы')
    await text('Все вызовы этого запуска выполнены.').waitFor()
    await text(/Модель не нашла ни/).waitFor()
    await page.locator('.inspection').screenshot({ path: 'test-results/checks-run.png' })
    // Every question was asked once, as the owner had seen it.
    assert.deepEqual([sent.length, new Set(sent).size, saved()], [78, 78, 5])
    assert.deepEqual(sent.slice(18, 36), Object.keys(seen.questions))
    // After an edit only the questions about that step are asked again.
    const p = f.store.read(id)
    const items = p.branches[0].versions.at(-1)!.graph
    const save = {
      ...{ op: 'save' as const, note: 'Правка', remove: [] },
      branch: { id: p.branches[0].id, rev: p.branches[0].versions.length },
      items: [{ ...items[0], text: 'Другой текст' }],
    }
    apply(p, save, owner)
    f.store.save(p)
    await page.goto('about:blank')
    await page.goto(url)
    await text(/Проверено вопросов 75 \/ 78/).waitFor()
    await text(/Без замечаний · 75/).click()
    await page.locator('.inspection summary', { hasText: 'из прежней проверки' }).first().click()
    await text('из прежней проверки').waitFor()
    await page.locator('.inspection').screenshot({ path: 'test-results/checks-earlier.png' })
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await page.locator('.inspection').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await page.locator('.inspection').screenshot({ path: 'test-results/checks-earlier-phone.png' })
    await click('Проверить изменения')
    await click('Отправить один пакет')
    await text(/Проверено вопросов 78 \/ 78/).waitFor()
    assert.equal(sent.length, 81)
    assert.deepEqual(errors, [])
    await interrupted()
    console.log('OK: all remaining checks in one run, limit, stop, failure and going on')
  } catch (e) {
    await page.screenshot({ path: 'test-results/checks-run-error.png' })
    throw e
  } finally {
    globalThis.fetch = realFetch
    release()
    await page.close()
    f.close()
  }
}
