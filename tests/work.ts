import assert from 'node:assert/strict'
import type { Browser } from 'playwright-core'
import { studio } from '../src/studio.ts'
import { connectionId } from '../src/store.ts'
import { manage } from '../src/manage.ts'
import { accept, backlog, carryOver, report } from '../src/progress.ts'
import { uid } from '../src/graph.ts'
import { apply, publish, ref, type Agent } from '../src/workflow.ts'
import { fixture } from './fixture.ts'

// The owner sees where the work stands without reading a report of an agent.
export async function releaseProgress(browser: Browser) {
  const f = await fixture()
  const context = await browser.newContext({
    viewport: { width: 1350, height: 950 },
    locale: 'en-US',
    baseURL: f.origin,
  })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6000)
  const shot = (name: string) =>
    page.screenshot({ path: 'test-results/work-' + name + '.png', fullPage: true })
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  // Enough steps to show every state at once.
  const graph = studio()
  const more = ['Tell the coach', 'Offer the place to the next person', 'Show the balance']
  for (const [i, title] of more.entries()) {
    const step = 'more' + i
    graph.push({ id: step, kind: 'step', title, text: title + '.', links: [], context: '', source: '' })
    graph.find((n) => n.kind === 'process')!.links.push({ type: 'contains', to: step })
    graph.find((n) => n.kind === 'actor')!.links.push({ type: 'acts', to: step })
  }
  try {
    const post = async (path: string, data: unknown) => {
      const r = await context.request.post('/api/' + path, { data, headers: { Origin: f.origin } })
      assert.ok(r.ok(), await r.text())
      return r.json()
    }
    await post('login', { name: 'founder', password: uid() })
    const { id } = await post('projects', { name: 'Forma Studio', graph, language: 'en' })
    const show = async (lang = 'en') => {
      await page.goto('/?project=' + id + '&view=work&lang=' + lang)
      await page.locator('main').first().waitFor()
      await page.evaluate(() => document.fonts.ready)
    }
    await show()
    await page.getByText('Approve the first release.', { exact: false }).waitFor()
    const p = f.store.read(id)
    const user = String(f.store.db.prepare('SELECT user FROM members WHERE project=?').get(id)!.user)
    const owner: Agent = { user: user, name: 'founder', role: 'owner', channel: 'web' }
    const release = () => {
      const b = p.branches.at(-1)!
      const build = { op: 'build' as const, name: 'V', base: p.releases.length, branches: [ref(b)] }
      apply(p, build, owner)
      assert.deepEqual(p.candidates.at(-1)!.issues, [])
      publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
    }
    release()
    f.store.save(p)
    await show()
    await page.getByText('No executor is connected.', { exact: false }).waitFor()
    await shot('start')
    for (const label of ['Roam', 'Tester'])
      await post('projects/' + id + '/connect', { op: 'key', scope: 'work', label })
    const works = (label: string): Agent => ({
      user: user,
      name: 'founder',
      role: 'viewer',
      channel: 'mcp',
      works: true,
      label,
      connection: connectionId(user, 'work', label),
    })
    const roam = works('Roam')
    const tester = works('Tester')
    let clock = Date.now()
    const say = (a: Agent, x: object) => accept(p, report.parse(x), a, ++clock)
    const items = backlog(p, clock).obligations.map((o) => o.id)
    assert.ok(items.length >= 5)
    const [a, b, c, d, e] = items
    const task = (number: string, title: string, items: string[], state: string, more = {}) => ({
      number,
      title,
      items,
      state,
      ...more,
    })
    const tasks = [
      task('41', 'Cancel a class', [a, b], 'done', { version: '3f9c2ab' }),
      task('42', 'Return a credit', [c, d], 'done', {
        version: '3f9c2ab',
        link: 'https://example.org/tasks/42',
      }),
      task('43', 'Class card', [e], 'waiting', { reason: 'Two rules contradict each other' }),
    ]
    say(roam, { op: 'tasks', release: 1, tasks })
    const seen = (who: Agent, item: string, result: string, note?: string) =>
      say(who, {
        op: 'observe',
        at: { release: 1 },
        version: '3f9c2ab',
        items: [{ item, result, ...(note && { note }) }],
      })
    seen(tester, a, 'matches')
    seen(roam, b, 'matches')
    seen(tester, c, 'differs', 'The credit is returned after 119 minutes too.')
    say(roam, { op: 'ask', release: 1, item: e, question: 'Which of the two rules is right?' })
    f.store.save(p)
    for (const lang of ['en', 'ru'])
      for (const width of [1350, 390]) {
        // The whole page at once, because its frame scrolls inside.
        await page.setViewportSize({ width, height: 2300 })
        await show(lang)
        await page
          .getByText(lang === 'en' ? 'Works differently' : 'Работает иначе')
          .first()
          .waitFor()
        for (const s of await page.locator('main details:not([open]) > summary').all())
          if (await s.isVisible()) await s.click()
        await fits()
        await shot(lang + '-' + width)
      }
    // The product says which commit runs, and the executor what is in it.
    const [done, build] = ['3f9c2ab1', 'c04d5e6f'].map((x) => x.repeat(5))
    const running = (commit?: string) =>
      f.store.run(
        'INSERT OR REPLACE INTO version_sources VALUES(?,?)',
        id,
        JSON.stringify({
          revision: 1,
          owner: user,
          url: 'https://shop.example.com/version.json',
          tried: Date.now(),
          seen: { version: '1.4.0', release: 1, commit, time: Date.now() },
        }),
      )
    running()
    await show()
    await page.getByText('the version address does not name the full commit', { exact: false }).waitFor()
    running(build)
    await show()
    await page.getByText('no executor said what this commit contains', { exact: false }).waitFor()
    say(roam, { op: 'tasks', release: 1, tasks: [{ ...tasks[0], version: done }] })
    say(roam, { op: 'contents', commit: build, contains: [done] })
    f.store.save(p)
    for (const lang of ['en', 'ru'])
      for (const width of [1350, 390]) {
        await page.setViewportSize({ width, height: 2300 })
        await show(lang)
        const closed = page.locator('details.workGroup:not([open]) > summary')
        await closed.first().waitFor()
        while (await closed.count()) await closed.first().click()
        const marks = page.locator('.workItem .pill.ready')
        await marks.first().waitFor()
        assert.equal(await marks.count(), 2)
        await fits()
        await shot('production-' + lang + '-' + width)
      }
    f.store.run('DELETE FROM version_sources WHERE project=?', id)
    // The work went on, so the earlier check no longer counts. Then the owner
    // finds out that the connection of the tester was stolen.
    const next = f.store.read(id)
    const later = { op: 'tasks', release: 1, tasks: [{ ...tasks[0], version: '7a1b0de' }] }
    accept(next, report.parse(later), roam, Date.now())
    f.store.save(next)
    await page.setViewportSize({ width: 390, height: 1400 })
    await show()
    const group = page.locator('details.workGroup', { has: page.locator('i.done') })
    await group.locator(':scope > summary').click()
    await group.locator('.workItem > summary').first().click()
    await group.getByText('This one was not checked.', { exact: false }).first().waitFor()
    await group.getByRole('button', { name: 'It was compromised' }).first().click()
    await fits()
    await shot('compromised')
    await group.getByRole('button', { name: 'Close the connection' }).click()
    await page.getByText('This connection was compromised.', { exact: false }).first().waitFor()
    assert.ok(f.store.read(id).distrusted![tester.connection!])
    assert.equal(f.store.all("SELECT 1 FROM keys WHERE label='Tester'").length, 0)
    // The studio was restored from a copy. The connections wait for the owner.
    const old = f.store.read(id)
    carryOver(old, undefined, Date.now())
    f.store.save(old)
    await show()
    const waiting = page.locator('section', { hasText: 'Restored from a copy' })
    await waiting.getByRole('button', { name: 'Let it confirm' }).first().waitFor()
    await fits()
    await shot('restored')
    const left = await waiting.getByRole('button').count()
    await waiting.getByRole('button').first().click()
    if (left > 1)
      await waiting
        .getByRole('button')
        .nth(left - 1)
        .waitFor({ state: 'detached' })
    else await waiting.waitFor({ state: 'detached' })
    // Another owner changes the address while this one types.
    const address = page.getByLabel('Version address')
    await page.getByText('Set the version address').click()
    await address.fill('https://shop.example.com/half')
    const url = 'https://shop.example.com/version.json'
    const founder: Agent = { user, name: 'founder', role: 'owner', channel: 'web' }
    const set = { op: 'versionSource' as const, revision: 0, url }
    f.store.tx(() => manage(f.store, f.store.read(id), founder, set, Date.now()))
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.getByText('Change the address').waitFor()
    assert.equal(await address.inputValue(), 'https://shop.example.com/half')
    // Nothing is saved over the other address until this owner has decided.
    const save = page.getByRole('button', { name: 'Save the address' })
    const other = page.getByRole('alert').filter({ hasText: url })
    await other.waitFor()
    await shot('address')
    assert.equal(await save.isDisabled(), true)
    assert.equal(await page.getByRole('button', { name: 'Remove the address' }).isDisabled(), true)
    await other.getByRole('button', { name: 'Keep what I typed' }).click()
    await other.waitFor({ state: 'detached' })
    assert.equal(await save.isDisabled(), false)
    assert.equal(await address.inputValue(), 'https://shop.example.com/half')
    f.store.tx(() =>
      manage(f.store, f.store.read(id), founder, { ...set, revision: 1, url: null }, Date.now()),
    )
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.getByText('The saved address has been removed meanwhile.').waitFor()
    await page.getByRole('button', { name: 'Discard what I typed' }).click()
    assert.equal(await address.inputValue(), '')
    assert.equal(Object.keys(f.store.read(id).allowed!).length, 1)
    assert.deepEqual(errors, [])
    console.log('OK: release progress with free, done, own, confirmed and different work, EN/RU, phone')
  } catch (e) {
    await shot('failed')
    throw e
  } finally {
    await context.close()
    await f.close()
  }
}
