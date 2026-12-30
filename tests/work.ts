import assert from 'node:assert/strict'
import type { Browser, Locator } from 'playwright-core'
import { studio } from '../src/studio.ts'
import { connectionId } from '../src/store.ts'
import { manage } from '../src/manage.ts'
import {
  accept,
  begin,
  developmentOf,
  implement,
  releaseName,
  releaseState,
  report,
  stop as stopRelease,
} from '../src/development.ts'
import { uid } from '../src/graph.ts'
import { apply, publish, ref, releaseGraph, type Agent, type Project } from '../src/workflow.ts'
import { readVersions, versionManifest } from '../src/version.ts'
import { scheme } from '../integrations/pi-roam/plugin/flow.ts'
import { fixture } from './fixture.ts'
import { withMark } from './released.ts'

// The owner sees who works, at which step, and why the next release has to wait.
export async function development(browser: Browser) {
  const f = await fixture()
  const context = await browser.newContext({
    viewport: { width: 1350, height: 950 },
    locale: 'en-US',
    baseURL: f.origin,
    permissions: ['clipboard-read', 'clipboard-write'],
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
    let p = f.store.read(id)
    const url = 'https://shop.example.com/version.json'
    const source = (revision: number, to: string | null = url) => {
      const set = { op: 'versionSource' as const, revision, url: to }
      f.store.tx(() => manage(f.store, f.store.read(id), owner, set, Date.now()))
    }
    const user = String(f.store.db.prepare('SELECT user FROM members WHERE project=?').get(id)!.user)
    const owner: Agent = { user, name: 'founder', role: 'owner', channel: 'web' }
    const build = () => {
      const branches = [ref(p.branches.at(-1)!)]
      apply(p, { op: 'build', name: 'V', base: p.releases.length, branches }, owner)
      assert.deepEqual(p.candidates.at(-1)!.issues, [])
      return p.candidates.at(-1)!
    }
    const release = () => publish(p, build(), owner, uid(), Date.now())
    release()
    f.store.save(p)
    await show()
    await page.getByText('No executor is connected.', { exact: false }).waitFor()
    await page.getByText('No version address is set.', { exact: false }).waitFor()
    await shot('start')
    await post('projects/' + id + '/connect', { op: 'key', scope: 'work', label: 'Roam' })
    const roam: Agent = {
      user,
      name: 'founder',
      role: 'viewer',
      channel: 'mcp',
      works: true,
      label: 'Roam',
      connection: connectionId(user, 'work', 'Roam'),
    }
    const about = { release: 1, edition: 1 }
    const say = (x: object, time = Date.now()) =>
      accept(p, roam, report.parse({ ...about, mark: p.development![1].sent!.mark, ...x }), time)
    const [a, b, c, d] = developmentOf(p, Date.now())!.uncovered
    const text = 'Write it and a test for it.'
    const tasks = [
      { number: 1, title: 'Cancel a class', text, items: [a, b], state: 'done', version: '3f9c2ab' },
      { number: 2, title: 'Return a credit', text, items: [c], state: 'checking', careful: true },
      { number: 3, title: 'Class card', text, items: [d], after: [2] },
    ]
    // What is left is also there before anybody has planned it.
    const words = {
      en: {
        left: 'Covered by no task · ',
        later: 'not confirmed by a version yet',
        before: ' · nothing was implemented before',
      },
      ru: {
        left: 'Нет ни в одной задаче · ',
        later: 'версией пока не подтверждено',
        before: ' · раньше ничего не было реализовано',
      },
    }
    const leftOver = async (n: number) => {
      for (const lang of ['en', 'ru'] as const) {
        await show(lang)
        await page
          .locator('main .work summary')
          .filter({ hasText: words[lang].left + n })
          .waitFor()
        await page.locator('main summary').filter({ hasText: words[lang].before }).waitFor()
      }
    }
    f.store.save(p)
    await leftOver(developmentOf(p, Date.now())!.uncovered.length)
    say({ op: 'tasks', tasks })
    // An item that a done task gets later is not in the version that it names.
    const planned = structuredClone(p)
    say({ op: 'tasks', tasks: [{ number: 3, items: [] }] })
    say({ op: 'tasks', tasks: [{ number: 1, items: [a, b, d] }] })
    f.store.save(p)
    await leftOver(developmentOf(p, Date.now())!.uncovered.length)
    for (const lang of ['en', 'ru'] as const) {
      const { later } = words[lang]
      await show(lang)
      const done = page.locator('main .work details').filter({ hasText: '1 · Cancel a class' })
      await done
        .locator('summary')
        .filter({ hasText: later + ': 1' })
        .click()
      const title = releaseGraph(p).find((n) => n.id === d)!.title
      assert.deepEqual(await done.locator('small.workAlert').allInnerTexts(), [title + ' · ' + later])
      await shot('later-' + lang)
    }
    await page.setViewportSize({ width: 390, height: 900 })
    await fits()
    await page.setViewportSize({ width: 1350, height: 950 })
    p.development = planned.development
    say({ op: 'finding', task: 1, level: 'High risk', text: 'A class can be cancelled twice.' })
    say({
      op: 'finding',
      task: 1,
      level: 'Low risk',
      stops: false,
      text: 'The page fails with 130,000 classes a day.',
    })
    say({ op: 'finding', level: 'Medium risk', text: 'The credit and the class card disagree.' })
    say({ op: 'step', step: 'Looks at the refund', program: 'gpt-6.3-astra', task: 2 })
    // The next draft waits for this release.
    const next = { op: 'branch' as const, name: 'Next', base: 1 }
    apply(p, next, owner)
    const edit = (title: string) =>
      apply(
        p,
        {
          op: 'patch',
          branch: ref(p.branches.at(-1)!),
          item: 'step',
          fields: { title },
          note: 'Edit',
        },
        owner,
      )
    edit('Cancel in one step')
    const waiting = build().id
    f.store.save(p)
    const everywhere = async (name: string, en: string, ru: string, path?: string) => {
      for (const lang of ['en', 'ru'])
        for (const width of [1350, 390]) {
          // The whole page at once, because its frame scrolls inside.
          await page.setViewportSize({ width, height: 2300 })
          if (path) await page.goto(path + '&lang=' + lang)
          else await show(lang)
          await page
            .getByText(lang === 'en' ? en : ru, { exact: false })
            .first()
            .waitFor()
          const closed = page.locator('main .work details:not([open]) > summary')
          while (await closed.count()) await closed.first().click()
          await fits()
          await shot(name + '-' + lang + '-' + width)
        }
    }
    // The executor says only this line in its own words, so the page has no place for a scheme.
    await everywhere('development', 'Looks at the refund', 'Looks at the refund')
    assert.equal(await page.locator('.scheme').count(), 0)
    // Runs without a scheme are a list.
    p = f.store.read(id)
    const program = 'gpt-6.3-astra'
    const ran = { run: 'a', state: 'done', who: 'Tester', task: 1, program, result: 'Accepted at once' }
    say({ op: 'runs', runs: [ran] })
    f.store.save(p)
    await everywhere('runs', 'Accepted at once', 'Accepted at once')
    assert.equal(await page.locator('.scheme').count(), 0)
    // The scheme of the container is the largest one that BAAG draws here.
    p = f.store.read(id)
    say({ op: 'scheme', ...scheme('en', { branch: 'main', minutes: 90 }) })
    const went = ['check-risk', 'risk-yes']
    const back = { run: 'b', state: 'failed', node: 'check', task: 2, result: 'Findings: 1', went }
    const busy = { run: 'c', state: 'open', node: 'build', task: 2, program: 'claude-opus-5-6' }
    say({ op: 'runs', runs: [back, busy] })
    f.store.save(p)
    await everywhere('scheme', 'How the executor works', 'Как работает исполнитель')
    await page.locator('#scheme-node-build.open').waitFor()
    // Every step has room for its words, also in the wider letters of Russian.
    p = f.store.read(id)
    say({ op: 'scheme', ...scheme('ru', { branch: 'main', minutes: 90 }) })
    f.store.save(p)
    for (const width of [390, 1000, 1350, 1700]) {
      await page.setViewportSize({ width, height: 2300 })
      await show('ru')
      await page.locator('#scheme-node-build.open').waitFor()
      const closed = page.locator('.schemeGroup:not([open]) > summary')
      while (await closed.count()) await closed.first().click()
      const cut = await page.evaluate(() =>
        [...document.querySelectorAll('.schemeNode')].flatMap((node) => {
          const { top, bottom } = node.getBoundingClientRect()
          const out = [...node.children].some((part) => {
            const own = part.getBoundingClientRect()
            // The last line is not allowed to grow, so it gets lower instead.
            const low = part.scrollHeight > part.clientHeight + 2
            return low || own.top < top - 1 || own.bottom > bottom + 1
          })
          return out ? [node.textContent] : []
        }),
      )
      assert.deepEqual(cut, [], 'at ' + width)
    }
    await page.locator('#scheme-node-check').click()
    await page.getByRole('dialog').getByText('Findings: 1').waitFor()
    await shot('scheme-step')
    // An open step follows the scheme, and one that is gone closes.
    const seen = (change: (s: ReturnType<typeof scheme>) => object) => {
      p = f.store.read(id)
      say({ op: 'scheme', ...change(scheme('en', { branch: 'main', minutes: 90 })) })
      f.store.save(p)
      return page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    }
    await seen((s) => ({
      ...s,
      nodes: s.nodes.map((n) => (n.id === 'check' ? { ...n, text: 'Checks a booking.' } : n)),
    }))
    await page.getByRole('dialog').getByText('Checks a booking.').waitFor()
    await seen((s) => ({
      ...s,
      nodes: s.nodes.filter((n) => n.id !== 'check'),
      links: s.links.filter((l) => l.from !== 'check' && l.to !== 'check'),
    }))
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')
    // Everybody can copy what the manifest has to name for the release in development.
    const panel = page.locator('section.running')
    const naming = panel.getByText('The manifest has to name this for the release in development')
    const copied = async () => {
      await page.evaluate(() => navigator.clipboard.writeText('nothing'))
      await panel.getByRole('button', { name: 'Copy', exact: true }).click()
      await panel.getByRole('button', { name: 'Copied', exact: true }).waitFor()
      const text = await page.evaluate(() => navigator.clipboard.readText())
      assert.equal(await panel.locator('.snippet pre').innerText(), text)
      return text
    }
    const role = (to: string) =>
      f.store.db.prepare('UPDATE members SET role=? WHERE project=? AND user=?').run(to, id, user)
    const markOf = (release: number) => f.store.read(id).development![release].sent!.mark
    await show()
    const first = await copied()
    assert.deepEqual(JSON.parse(first), { release: 1, mark: markOf(1) })
    role('viewer')
    await show()
    assert.equal(await copied(), first)
    assert.equal(await panel.locator('details').count(), 0)
    role('owner')
    // If copying is refused, the text stays and can be selected.
    await page.evaluate(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error('Refused'))
    })
    await panel.getByRole('button', { name: 'Copy', exact: true }).click()
    await panel.getByRole('button', { name: 'Select manually' }).waitFor()
    await panel.locator('.snippet pre').selectText()
    assert.equal(await page.evaluate(() => String(getSelection()).trim()), first)
    // A release that was sent before marks existed has none.
    p = f.store.read(id)
    const { mark: known } = p.development![1].sent!
    delete p.development![1].sent!.mark
    f.store.save(p)
    await show()
    assert.deepEqual(JSON.parse(await copied()), { release: 1 })
    p.development![1].sent!.mark = known
    f.store.save(p)
    const review = '/?project=' + id + '&candidate=' + waiting
    await everywhere(
      'gate',
      'This release has to be implemented first',
      'Сначала должен быть реализован',
      review,
    )
    await page.goto(review + '&lang=en')
    await page.getByText('it is not set yet', { exact: false }).waitFor()
    await page.getByText('Set the version address').waitFor()

    p = f.store.read(id)
    say({ op: 'block', reason: 'The payment service cannot return a part.', items: [c] })
    f.store.save(p)
    await everywhere('blocked', 'Why it cannot be built', 'Почему его нельзя')
    await show()
    await panel.waitFor()
    assert.equal(await naming.count(), 0)
    assert.equal(await panel.locator('.snippet').count(), 0)
    // The owner sends the same release again with an explanation.
    await page.setViewportSize({ width: 390, height: 1400 })
    await show()
    await page.getByLabel('Note for the executor').fill('Use the second service')
    // Without an address nobody would notice that the product runs it already.
    await page.getByText('Set the version address first').waitFor()
    const again = page.getByRole('button', { name: 'Send again as it is' })
    assert.equal(await again.isDisabled(), true)
    source(0)
    // There is no product yet that could answer.
    await readVersions(f.store, Date.now, () => Promise.reject(new Error('Nobody answers')))
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await again.click()
    source(1, null)
    await page.getByText('Waits for the executor to take it.').waitFor()
    await page.getByText('Use the second service').waitFor()
    assert.equal(f.store.read(id).development![1].sent!.note, 'Use the second service')
    // The present sending is above the earlier one, which had no note. Each has its own mark.
    const present = page.locator('section .workTask').filter({ hasText: 'Sent to development' })
    const sendings = page.locator('details').filter({ hasText: 'Earlier sendings of this release' })
    // One text for each line, also for an empty one.
    const lines = (box: Locator) => box.locator(':scope > *').allInnerTexts()
    const listed = async () => Promise.all((await sendings.locator('.workTask').all()).map(lines))
    // Closed until somebody opens it.
    const openList = async () => {
      assert.equal(await sendings.getAttribute('open'), null)
      await sendings.locator('summary').click()
    }
    await openList()
    p = f.store.read(id)
    const [before] = p.development![1].earlier!
    const now = p.development![1].sent!
    assert.ok(before.mark && now.mark && before.mark !== now.mark)
    const shown = await lines(present)
    assert.equal(shown.length, 4)
    assert.match(shown[1], /\d.* · founder$/)
    assert.deepEqual(shown.slice(2), ['Mark · ' + now.mark, 'Note of the owner · Use the second service'])
    const [one, ...others] = await listed()
    assert.deepEqual([one.length, others.length], [3, 0])
    assert.match(one[1], /\d.* · founder$/)
    assert.deepEqual([one[0], one[2]], ['R1', 'Mark · ' + before.mark])
    assert.ok((await present.boundingBox())!.y < (await sendings.boundingBox())!.y)
    await fits()
    await shot('sendings')
    say({ op: 'block', reason: 'Not possible either.' })
    release()
    f.store.save(p)
    // The page was open all the time and has the project of R1.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.getByRole('heading', { name: 'R1.2', exact: true }).waitFor()
    await page.getByText('Earlier blocks').waitFor()
    // The list names the edition of each sending, the latest first.
    await present.getByText('Mark · ' + markOf(1)).waitFor()
    assert.equal((await lines(present)).length, 3)
    const names = (all: string[][]) => all.map(([name, , ...rest]) => [name, ...rest])
    const noted = ['R1', 'Mark · ' + now.mark, 'Note of the owner · Use the second service']
    assert.deepEqual(names(await listed()), [noted, ['R1', 'Mark · ' + before.mark]])
    // Each task shows the edition for which it was reported, and an old one without it nothing. One
    // that is opened again covers nothing until it is done.
    say({ op: 'tasks', edition: 2, tasks: [{ number: 1, state: 'working' }] })
    delete p.development![1].tasks[2].edition
    f.store.save(p)
    await show()
    const lineOf = async (n: number) => {
      const one = page.locator('details.workItem').filter({ hasText: n + ' · ' + tasks[n - 1].title })
      await one.locator('summary').click()
      return one.locator('.stack > small').last().innerText()
    }
    assert.match(await lineOf(1), /^founder · Roam · .* · R1\.2$/)
    assert.match(await lineOf(2), / · R1$/)
    assert.doesNotMatch(await lineOf(3), /R1/)
    const open = page.locator('details').filter({ hasText: 'Covered by no task' })
    await open.locator('summary').click()
    const titles = new Map(releaseGraph(p).map((n) => [n.id, n.title]))
    for (const id of [a, b]) await open.getByText(titles.get(id)!, { exact: true }).waitFor()
    await fits()
    await shot('editions')
    // All that has to be built, with its text.
    await page.getByText('To build: added', { exact: false }).click()
    await page.getByText('Changes ·', { exact: false }).first().waitFor()
    await page.getByText('Changed in the next editions').waitFor()
    await page.getByRole('listitem').filter({ hasText: 'Cancel in one step · R1.2' }).waitFor()
    await page.locator('main details summary').filter({ hasText: 'Cancel in one step' }).click()
    await page.locator('.delta.after').filter({ hasText: 'After · Cancel in one step' }).waitFor()
    await fits()
    await shot('difference')
    // After one more sending of the second edition. The first is from before marks existed, and
    // an earlier version has left out others.
    const kept = f.store.read(id)
    p = f.store.read(id)
    const d1 = p.development![1]
    const last = d1.sent!
    delete d1.earlier![0].mark
    d1.older = { earlier: 2 }
    say({ op: 'block', edition: 2, reason: 'Not yet.' })
    begin(p, 'founder', Date.now())
    f.store.save(p)
    for (const [lang, title, mark, note, older] of [
      ['en', 'Earlier sendings of this release', 'Mark', 'Note of the owner', 'not here any more: 2'],
      ['ru', 'Прежние отправки этого релиза', 'Метка', 'Пояснение владельца', 'здесь уже нет: 2'],
    ]) {
      await show(lang)
      const list = page.locator('details').filter({ hasText: title })
      await list.locator('summary').click()
      const all = await Promise.all((await list.locator('.workTask').all()).map(lines))
      assert.deepEqual(names(all), [
        ['R1.2', mark + ' · ' + last.mark],
        ['R1', mark + ' · ' + now.mark, note + ' · Use the second service'],
        ['R1'],
      ])
      await list.getByText(older, { exact: false }).waitFor()
      await fits()
      await shot('sendings-' + lang)
    }
    // Only the count is left. Then it is still said.
    d1.earlier = []
    f.store.save(p)
    await show()
    await openList()
    assert.deepEqual(await listed(), [])
    await sendings.getByText('not here any more: 2', { exact: false }).waitFor()
    // One from before marks existed is shown without a line for it.
    delete d1.sent!.mark
    f.store.save(p)
    await show()
    await present.waitFor()
    assert.equal((await lines(present)).length, 2)
    f.store.save(kept)
    await show()
    const second = await copied()
    assert.deepEqual(JSON.parse(second), { release: 1, edition: 2, mark: markOf(1) })
    assert.notEqual(markOf(1), JSON.parse(first).mark)
    // The product answers with exactly this text, and nothing else is needed.
    source(2)
    await readVersions(f.store, Date.now, async () => versionManifest.parse(JSON.parse(second)))
    await show()
    await page.getByText('The product reported this release.', { exact: false }).waitFor()
    assert.equal(await panel.locator('.snippet').count(), 0)
    source(3, null)
    await shot('implemented')
    // Which releases are implemented is said next to every release.
    await page.setViewportSize({ width: 1350, height: 900 })
    await page.getByRole('button', { name: /^Releases/ }).click()
    const row = (name: string) => page.locator('main section').filter({ hasText: name })
    await row('R1.2 ·').getByText('Implemented ·', { exact: false }).waitFor()
    await row('R1 ·').getByText('Replaced by a next edition').waitFor()
    await fits()
    await shot('releases')
    await page.goto('/?project=' + id + '&view=work&lang=en')
    // Another owner changes the address while this one types.
    const address = page.getByLabel('Version address')
    await page.getByText('Set the version address').click()
    await address.fill('https://shop.example.com/half')
    source(4)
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
    source(5, null)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.getByText('The saved address has been removed meanwhile.').waitFor()
    await page.getByRole('button', { name: 'Discard what I typed' }).click()
    assert.equal(await address.inputValue(), '')

    // The owner waits on the page of the next candidate. The button follows the reason.
    source(6)
    p = f.store.read(id)
    apply(p, { op: 'branch', name: 'Third', base: 2 }, owner)
    edit('Cancel at once')
    const third = build().id
    f.store.save(p)
    await page.goto('/?project=' + id + '&candidate=' + third + '&lang=en')
    const approval = page.getByRole('button', { name: 'Approve release', exact: true })
    await page.getByText('There is no fresh answer from the version address yet').waitFor()
    await page.getByText('the same number could be given to another text', { exact: false }).waitFor()
    assert.equal(await approval.isDisabled(), true)
    await page.goto('/?project=' + id + '&candidate=' + third + '&lang=ru')
    await page.getByText('тот же номер мог бы достаться другому тексту', { exact: false }).waitFor()
    await fits()
    await page.goto('/?project=' + id + '&candidate=' + third + '&lang=en')
    await page.getByText('There is no fresh answer from the version address yet').waitFor()
    const clock = Date.now()
    // Without a mark here it names the right one, and with null it names none.
    const answers = (release: number, edition: number, mark?: string | null) =>
      readVersions(
        f.store,
        () => clock,
        async () =>
          withMark(f.store.read(id), {
            release,
            edition,
            version: '0.0.0',
            ...(mark !== undefined && { mark: mark ?? undefined }),
          }),
      )
    await answers(1, 2)
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('button')].some(
          (b) => b.textContent!.trim() === 'Approve release' && !b.disabled,
        ),
      undefined,
      { timeout: 15000 },
    )
    assert.equal(await page.getByText('no fresh answer', { exact: false }).count(), 0)

    // A blocked release that the product names anyway cannot be sent, and the page says so.
    p = f.store.read(id)
    publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
    apply(p, { op: 'branch', name: 'Fourth', base: 3 }, owner)
    edit('Cancel at any time')
    const fourth = build().id
    f.store.save(p)
    // The product runs the release before, as it should while the next one is built.
    await show('ru')
    await page.getByText('R1.2 · версия продукта 0.0.0').waitFor()
    await page.getByText('Последний релиз: R2 · В разработке').waitFor()
    await fits()
    await shot('running')
    // Nobody has reported about R2, so an approval replaces it, and the dialog says so before the
    // confirmation. Until the server has answered, the button stays off.
    const dialog = page.getByRole('dialog')
    const replacing = [
      {
        lang: 'en',
        approve: 'Approve release',
        ask: 'Request confirmation',
        replaces: 'Nobody has reported about this edition yet, and the approval replaces it · R2.',
        again: 'Whoever does has to read the release again.',
        waits: 'Until the first report about its work a next edition of it can be approved.',
      },
      {
        lang: 'ru',
        approve: 'Утвердить релиз',
        ask: 'Запросить подтверждение',
        replaces: 'Об этой редакции ещё никто не отчитался, и утверждение заменит её · R2.',
        again: 'Тому, кто делает, нужно прочитать релиз заново.',
        waits: 'До первого отчёта о работе можно утвердить его следующую редакцию.',
      },
    ]
    const status = '**/api/projects/' + id + '/development*'
    // Opens the dialog and asks for the confirmation, which is not given.
    const asks = async ({ lang, approve, ask }: (typeof replacing)[number]) => {
      let answer = () => {}
      const held = new Promise<void>((done) => (answer = done))
      await page.route(status, async (route) => {
        await held
        await route.continue()
      })
      await page.goto('/?project=' + id + '&candidate=' + fourth + '&lang=' + lang)
      const button = page.getByRole('button', { name: approve, exact: true })
      await button.waitFor()
      assert.equal(await button.isDisabled(), true)
      answer()
      await button.click()
      await page.unroute(status)
      await dialog.getByRole('checkbox').check()
      await dialog.getByRole('button', { name: ask, exact: true }).click()
      await dialog.locator('input[type=password]').waitFor()
    }
    for (const now of replacing) {
      for (const width of [1350, 390]) {
        await page.setViewportSize({ width, height: 1400 })
        await asks(now)
        assert.match(await dialog.innerText(), /R2\.2/)
        for (const text of [now.replaces, now.again, now.waits])
          await dialog.getByText(text, { exact: false }).waitFor()
        await fits()
        await shot('replaces-' + now.lang + '-' + width)
      }
    }
    await page.setViewportSize({ width: 1350, height: 900 })
    // The first report ends this.
    p = f.store.read(id)
    const begun = {
      op: 'step',
      release: 2,
      edition: 1,
      mark: p.development![2].sent!.mark,
      step: 'Plans',
    }
    accept(p, roam, report.parse(begun))
    f.store.save(p)
    // An open page has the new name of the release as soon as the button works again.
    await page.goto('/?project=' + id + '&candidate=' + fourth + '&lang=en')
    const decision = page.locator('#owner-decision')
    await decision.getByText('R3', { exact: false }).first().waitFor()
    p = f.store.read(id)
    const { mark } = p.development![2].sent!
    accept(p, roam, report.parse({ op: 'block', release: 2, edition: 1, mark, reason: 'No' }))
    f.store.save(p)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await decision.getByText('R2.2', { exact: false }).first().waitFor({ timeout: 15000 })
    // So has the dialog, before it has asked for anything.
    source(7, null)
    source(8)
    await answers(1, 2)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await approval.click()
    await page.getByRole('dialog').getByText('R2.2', { exact: false }).first().waitFor()
    assert.equal(await page.getByRole('dialog').getByText(/R3/).count(), 0)
    // Everybody knows that a blocked release is corrected, so nothing is said about replacing it.
    for (const now of replacing) {
      await asks(now)
      assert.equal(await dialog.getByText(now.replaces, { exact: false }).count(), 0)
      assert.equal(await dialog.getByText(now.again, { exact: false }).count(), 0)
    }
    // The right number alone is no proof, and the page says what is wrong with the mark.
    const reasons = {
      en: [
        'The product names a release with this number that this studio does not know: R2.',
        'The product names this release without its mark, so it is not proven that it is the current one.',
      ],
      ru: [
        'Продукт называет релиз с этим номером, которого эта студия не знает: R2.',
        'Продукт называет этот релиз без его метки, поэтому не доказано, что это текущий релиз.',
      ],
    }
    const says = async (at: number | undefined, name: string) => {
      for (const lang of ['en', 'ru'] as const)
        for (const width of [1350, 390]) {
          await page.setViewportSize({ width, height: 1400 })
          await show(lang)
          await panel.getByText('R2 · ', { exact: false }).first().waitFor()
          for (const [i, text] of reasons[lang].entries())
            assert.equal(await panel.getByText(text, { exact: true }).count(), i === at ? 1 : 0, text)
          // Only the proven one is green, and nothing looks like a failure or like another release.
          assert.equal(await panel.locator('.pill.ready').count(), at === undefined ? 1 : 0)
          assert.equal(await panel.locator('.warning').count(), 0)
          assert.equal(await panel.getByText(/Latest release|Последний релиз/).count(), 0)
          await fits()
          await shot(name + '-' + lang + '-' + width)
        }
    }
    source(9)
    await answers(2, 1, 'other-studio')
    await says(0, 'mark-unknown')
    source(10)
    await answers(2, 1, null)
    await says(1, 'mark-missing')
    source(11)
    await answers(2, 1)
    await says(undefined, 'mark-right')
    await page.setViewportSize({ width: 1350, height: 900 })
    await show()
    await page.getByText('The product already names this release', { exact: false }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Send again as it is' }).isDisabled(), true)
    await fits()
    // A studio put back from a copy: the product has an edition that nobody approved here. A next
    // edition would be refused too, so the page does not advise it.
    source(12, null)
    source(13)
    await answers(2, 2, 'other-studio')
    await show()
    const unknown = 'The product names a release that this project does not know · R2.2.'
    await page.getByText(unknown, { exact: false }).waitFor()
    assert.equal(await page.getByText('already published', { exact: false }).count(), 0)
    assert.equal(await page.getByText('approve it as the next edition', { exact: false }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Send again as it is' }).isDisabled(), true)
    await fits()
    await shot('ahead')
    await show('ru')
    await page
      .getByText('Продукт называет релиз, которого нет в этом проекте · R2.2.', { exact: false })
      .waitFor()
    assert.equal(await page.getByText('уже опубликован', { exact: false }).count(), 0)
    await fits()
    assert.deepEqual(errors, [])
    console.log(
      'OK: development with a waiting draft, a block, a next edition and the product, EN/RU, phone',
    )
  } catch (e) {
    await shot('failed')
    throw e
  } finally {
    await context.close()
    await f.close()
  }
}

// The owner stops a release and reads who did it, since when and what was said last.
export async function stopping(browser: Browser) {
  const f = await fixture()
  const context = await browser.newContext({ locale: 'en-US', baseURL: f.origin })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6000)
  const shot = (name: string) =>
    page.screenshot({ path: 'test-results/stop-' + name + '.png', fullPage: true })
  const words = {
    en: {
      stop: 'Stop this release',
      now: 'Stop now',
      gives: 'The executor gives up the work under way.',
      reason: 'Reason, if you want to give one',
      stopped: 'The owner stopped this release',
      since: 'founder · since ',
      last: 'What the executor said last before:',
      told: 'Builds it · Developer · astra · task 3 · ',
      goesOn: 'A publishing that has already begun goes on.',
      ways: 'approve it as the next edition of this release, or send it again as it is',
      why: 'Why it cannot be built',
      again: 'Send again as it is',
      earlier: 'Earlier blocks',
      refused: 'Nothing was stopped, because',
      changed: 'This release was implemented, blocked or sent again since you opened this question.',
      cancel: 'Cancel',
      runs: 'The product runs this release all the same.',
      published: 'The product already names this release, so it is already published.',
      states: ['In development', 'Implemented'],
    },
    ru: {
      stop: 'Остановить этот релиз',
      now: 'Остановить сейчас',
      gives: 'Исполнитель бросит начатую работу.',
      reason: 'Причина, если хотите её назвать',
      stopped: 'Владелец остановил этот релиз',
      since: 'founder · с ',
      last: 'Что исполнитель сообщил последним до этого:',
      told: 'Builds it · Developer · astra · задача 3 · ',
      goesOn: 'Публикация, которая уже началась, продолжится.',
      ways: 'утвердите его как следующую редакцию этого релиза или отправьте релиз снова',
      why: 'Почему его нельзя сделать',
      again: 'Отправить снова без изменений',
      earlier: 'Прежние блокировки',
      refused: 'Ничего не остановлено:',
      changed:
        'С тех пор как вы открыли этот вопрос, релиз реализовали, заблокировали или отправили ещё раз.',
      cancel: 'Отмена',
      runs: 'Этот релиз всё равно уже работает в продукте.',
      published: 'Продукт уже называет этот релиз, значит, он уже опубликован.',
      states: ['В разработке', 'Реализован'],
    },
  }
  try {
    const post = async (path: string, data: unknown) => {
      const r = await context.request.post('/api/' + path, { data, headers: { Origin: f.origin } })
      assert.ok(r.ok(), await r.text())
      return r.json()
    }
    await post('login', { name: 'founder', password: uid() })
    const { id } = await post('projects', { name: 'Forma Studio', graph: studio(), language: 'en' })
    const user = String(f.store.db.prepare('SELECT user FROM members WHERE project=?').get(id)!.user)
    const owner: Agent = { user, name: 'founder', role: 'owner', channel: 'web' }
    const roam: Agent = {
      ...{ user, name: 'founder', role: 'viewer', channel: 'mcp', works: true, label: 'Roam' },
      connection: connectionId(user, 'work', 'Roam'),
    }
    const change = (work: (p: Project) => void) => {
      const p = f.store.read(id)
      work(p)
      f.store.save(p)
    }
    const now = () => f.store.read(id).development![1]
    const say = (p: Project, x: object) => {
      const { mark } = p.development![1].sent!
      accept(p, roam, report.parse({ release: 1, edition: 1, mark, ...x }))
    }
    change((p) => {
      const branches = [ref(p.branches.at(-1)!)]
      apply(p, { op: 'build', name: 'V', base: 0, branches }, owner)
      publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
    })
    const works = (run: string) =>
      change((p) => {
        const [a, b, c] = developmentOf(p, Date.now())!.uncovered
        const done = { text: 'Do it', state: 'done', version: '3f9c2ab' }
        const tasks = [
          { number: 1, title: 'One', items: [a], ...done },
          { number: 2, title: 'Two', items: [b], ...done },
          { number: 3, title: 'Three', items: [c], text: 'Do it' },
        ]
        if (!p.development![1].tasks.length) say(p, { op: 'tasks', tasks })
        const node = { id: 'build', group: 'g', kind: 'agent', title: 'Builds it', who: 'Developer' }
        say(p, { op: 'scheme', groups: [{ id: 'g', title: 'Work' }], nodes: [node], links: [] })
        say(p, { op: 'runs', runs: [{ run, state: 'open', node: 'build', task: 3, program: 'astra' }] })
      })
    const fits = async () =>
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    const show = async (lang: string) => {
      await page.goto('/?project=' + id + '&view=work&lang=' + lang)
      await page.locator('main .pill').first().waitFor()
    }
    const role = (to: string) =>
      f.store.db.prepare('UPDATE members SET role=? WHERE project=? AND user=?').run(to, id, user)
    const dialog = page.getByRole('dialog')
    const block = page.locator('main section.panel').first()
    const earlier = (title: string) => page.locator('main details').filter({ hasText: title })
    for (const [n, lang] of (['en', 'ru'] as const).entries()) {
      const w = words[lang]
      const stop = page.getByRole('button', { name: w.stop, exact: true })
      const reason = lang === 'en' ? 'One more rule is needed.' : 'Нужно ещё одно правило.'
      works('run-' + lang)
      await page.setViewportSize({ width: 1350, height: 950 })
      for (const other of ['editor', 'viewer']) {
        role(other)
        await show(lang)
        assert.equal(await stop.count(), 0)
      }
      role('owner')
      await page.setViewportSize({ width: 390, height: 900 })
      await show(lang)
      await stop.click()
      await dialog.getByText(w.gives, { exact: false }).waitFor()
      await dialog.getByLabel(w.reason).fill(reason)
      await fits()
      await shot('ask-' + lang)
      assert.equal(releaseState(f.store.read(id), 1), 'development')
      // The first answer is lost before the studio has read the question, and the second one after it.
      // The dialog stays with its reason, and the same decision stops once.
      const intents: string[] = []
      const path = '**/development/stop'
      const progress = '**/api/projects/' + id + '/development?*'
      await page.route(progress, (route) => route.abort())
      await page.route(path, async (route) => {
        intents.push(route.request().postDataJSON().intent)
        if (intents.length === 2) await route.fetch()
        if (intents.length < 3) await route.abort()
        else {
          await page.unroute(progress)
          await route.continue()
        }
      })
      for (const _ of [1, 2]) {
        await dialog.getByRole('button', { name: w.now }).click()
        await dialog.getByRole('alert').waitFor()
        await dialog.getByRole('button', { name: w.now, disabled: false }).waitFor()
      }
      assert.equal(await dialog.getByLabel(w.reason).inputValue(), reason)
      await dialog.getByRole('button', { name: w.now }).click()
      await dialog.waitFor({ state: 'detached' })
      await page.unroute(path)
      assert.deepEqual([intents.length, new Set(intents).size], [3, 1])
      assert.equal(now().blocks.length, 1 + 2 * n)
      // Everybody reads the same, and only the owner has the buttons.
      for (const who of ['owner', 'editor', 'viewer'])
        for (const width of [1350, 390]) {
          role(who)
          await page.setViewportSize({ width, height: 950 })
          await show(lang)
          for (const text of [w.stopped, w.since, reason, w.last, w.told, w.goesOn, w.ways])
            await block.getByText(text, { exact: false }).first().waitFor()
          assert.equal(await page.getByText(w.why).count(), 0)
          assert.equal(await stop.count(), 0)
          assert.equal(await page.getByRole('button', { name: w.again }).count(), who === 'owner' ? 1 : 0)
          await fits()
          await shot(who + '-' + lang + '-' + width)
        }
      role('owner')
      // The same facts stay in the list. A page that is old changes nothing and says so.
      change((p) => begin(p, 'founder', Date.now()))
      await show(lang)
      await earlier(w.earlier).locator('summary').click()
      for (const text of [w.stopped, w.since, reason, w.last, w.told, w.goesOn])
        await earlier(w.earlier).getByText(text, { exact: false }).first().waitFor()
      await fits()
      await shot('earlier-' + lang)
      await stop.click()
      change((p) => {
        say(p, { op: 'block', reason: 'Of the executor' })
        // As an earlier version has stored it.
        delete p.development![1].blocked!.said
      })
      await dialog.getByRole('button', { name: w.now }).click()
      await dialog.waitFor({ state: 'detached' })
      await page.getByRole('alert').filter({ hasText: w.refused }).waitFor()
      await page.getByRole('heading', { name: w.why }).waitFor()
      assert.equal(await block.getByText(w.last).count(), 0)
      assert.equal(await block.getByText(w.stopped).count(), 0)
      assert.equal(now().blocked!.reason, 'Of the executor')
      await shot('refused-' + lang)
      change((p) => begin(p, 'founder', Date.now()))
      // The release goes another way while the owner writes. The page reads this by itself, and the
      // question stays with its reason and says so.
      const other = reason + ' 2'
      const { blocks } = now()
      await show(lang)
      await stop.click()
      await dialog.getByLabel(w.reason).fill(other)
      change((p) => {
        say(p, { op: 'block', reason: 'Of the executor' })
        // The other decision about it is not in the way of the next round.
        p.development![1].blocks = blocks
      })
      const reread = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await reread()
      await page.getByRole('heading', { name: w.why, includeHidden: true }).waitFor()
      await dialog.getByRole('alert').filter({ hasText: w.changed }).waitFor()
      change((p) => begin(p, 'founder', Date.now()))
      await reread()
      await page.getByRole('heading', { name: w.why, includeHidden: true }).waitFor({ state: 'detached' })
      await dialog.getByRole('alert').filter({ hasText: w.changed }).waitFor()
      assert.equal(await dialog.getByLabel(w.reason).inputValue(), other)
      await fits()
      await shot('changed-' + lang)
      // It still means the sending that it was opened for.
      await dialog.getByRole('button', { name: w.now }).click()
      await dialog.waitFor({ state: 'detached' })
      await page.getByRole('alert').filter({ hasText: w.refused }).waitFor()
      assert.equal(releaseState(f.store.read(id), 1), 'development')
      // Opened again it means the present one, and the reason is still there.
      await stop.click()
      assert.equal(await dialog.getByRole('alert').count(), 0)
      assert.equal(await dialog.getByLabel(w.reason).inputValue(), other)
      await dialog.getByRole('button', { name: w.cancel }).click()
    }
    // The words of the executor are there in full, and there is never only a time. The present block and
    // the earlier ones show the same.
    const { development: before } = f.store.read(id)
    const slot = 'Waiting for a deployment slot'
    const long = 'The first line\n' + 'and many more words '.repeat(25).trim() + '\n' + 'x'.repeat(80)
    const spaces = 'Compared:\n    Expected: a  b\n\n    Actual:   a b'
    type Told = [name: string, text?: string][]
    const said = async (place: Locator, lang: 'en' | 'ru', told: Told) => {
      const { last, goesOn } = words[lang]
      const head = place.locator('.workTask > small').filter({ hasText: last })
      await head.waitFor()
      assert.equal(await head.innerText(), last)
      // One line for each entry with its words below, and then what the page says about a stop.
      const rows = await head.locator('xpath=following-sibling::*').allInnerTexts()
      assert.ok(rows.pop()!.startsWith(goesOn))
      for (const [name, text] of told) {
        const line = rows.shift()!
        assert.ok(line.startsWith(name), line)
        // The rest is the time.
        assert.match(line.slice(name.length), /^(\d|[A-Z][a-z]{2} \d)[^·]*\d\d:\d\d[^·]*$/)
        if (text) assert.equal(rows.shift(), text)
      }
      assert.deepEqual(rows, [])
      await fits()
    }
    for (const lang of ['en', 'ru'] as const) {
      const run = lang === 'en' ? 'Run · ' : 'Запуск · '
      const reports = (name: string, state: string, result?: string) => ({
        op: 'runs',
        runs: [{ run: name + '-' + lang, state, result }],
      })
      const failed = 'Upload failed, waiting for more space'
      const step = { op: 'step', step: 'Publishing', note: 'Uploading files' }
      const two = {
        op: 'runs',
        runs: [
          { run: 'one-' + lang, state: 'done', who: 'Tester', result: long },
          { run: 'two-' + lang, state: 'open', result: spaces },
        ],
      }
      const cases: [string, object[], Told][] = [
        ['slot', [reports('slot', 'waiting', slot)], [['', slot]]],
        ['long', [reports('long', 'waiting', long)], [['', long]]],
        // Only the blanks at the ends are cut off.
        ['spaces', [reports('spaces', 'waiting', '\n  ' + spaces + ' \n')], [['', spaces]]],
        ['wordless', [reports('wordless', 'waiting')], [[run]]],
        ['stored', [reports('stored', 'waiting', slot)], [[run]]],
        [
          'step',
          [reports('step', 'open'), step, reports('step', 'waiting', failed)],
          [
            ['', failed],
            ['Publishing · ', 'Uploading files'],
          ],
        ],
        [
          'two',
          [two],
          [
            ['Tester · ', long],
            ['', spaces],
          ],
        ],
      ]
      for (const [what, list, told] of cases) {
        change((p) => {
          p.development![1].blocks = []
          for (const x of list) say(p, x)
          const { mark } = p.development![1].sent!
          stopRelease(p, owner, { release: 1, edition: 1, mark }, Date.now())
          // An entry without words: only the time.
          if (what === 'stored') delete p.development![1].blocked!.said![0].note
        })
        for (const width of [1350, 390]) {
          await page.setViewportSize({ width, height: 950 })
          await show(lang)
          await said(block, lang, told)
          await shot(`said-${what}-${lang}-${width}`)
        }
        change((p) => begin(p, 'founder', Date.now()))
        await show(lang)
        await earlier(words[lang].earlier).locator('summary').click()
        await said(earlier(words[lang].earlier), lang, told)
      }
    }
    change((p) => (p.development = before))
    // Nobody has said anything, and the owner gives no reason.
    await page.setViewportSize({ width: 390, height: 900 })
    await show('en')
    await page.getByRole('button', { name: words.en.stop, exact: true }).click()
    await dialog.getByRole('button', { name: words.en.now }).click()
    await block.getByText(words.en.stopped).waitFor()
    const facts = await block.locator('.workTask').first().locator(':scope > *').allInnerTexts()
    assert.equal(facts.length, 3)
    assert.match(facts[1], /^founder · since /)
    assert.ok(facts[2].startsWith(words.en.goesOn))
    await shot('silent')
    // The product names the stopped release all the same.
    const set = { op: 'versionSource' as const, revision: 0, url: 'https://shop.example.com/v.json' }
    f.store.tx(() => manage(f.store, f.store.read(id), owner, set, Date.now()))
    const { mark } = now().sent!
    const reads = (seen: object, ago = 0) => {
      f.store.run("UPDATE version_sources SET body=json_remove(body,'$.tried')")
      const time = Date.now() - ago
      return readVersions(
        f.store,
        () => time,
        async () => versionManifest.parse(seen),
      )
    }
    for (const lang of ['en', 'ru'] as const) {
      const w = words[lang]
      const again = page.getByRole('button', { name: w.again, exact: true })
      const says = block.getByText(w.runs, { exact: true })
      // None of these proves that the product runs it.
      const others: [object, number?][] = [
        [{ version: '1' }],
        [{ release: 1 }],
        [{ release: 1, mark: uid() }],
        [{ release: 1, mark }, 6 * 60000],
      ]
      for (const [seen, ago] of others) {
        await reads(seen, ago)
        await show(lang)
        await block.getByText(w.stopped).waitFor()
        assert.equal(await says.count(), 0)
        assert.equal(await again.isDisabled(), !!ago)
      }
      await reads({ release: 1, mark })
      for (const who of ['viewer', 'owner'])
        for (const width of [1350, 390]) {
          role(who)
          await page.setViewportSize({ width, height: 950 })
          await show(lang)
          await says.waitFor()
          assert.equal(await page.getByText(w.published, { exact: false }).count(), 0)
          await fits()
          await shot('runs-' + who + '-' + lang + '-' + width)
        }
      const stopped = f.store.read(id)
      await again.click()
      await block.locator('.pill').getByText(w.states[0], { exact: true }).waitFor()
      assert.equal(releaseState(f.store.read(id), 1), 'development')
      const sent = f.store.read(id)
      await reads({ release: 1, mark })
      await show(lang)
      await block.locator('.pill').getByText(w.states[1], { exact: true }).waitFor()
      // Blocked by the executor, it cannot be sent again.
      f.store.save(sent)
      change((p) => say(p, { op: 'block', reason: 'Of the executor' }))
      await show(lang)
      await block.getByText(w.published, { exact: false }).waitFor()
      assert.equal(await says.count(), 0)
      assert.equal(await again.isDisabled(), true)
      f.store.save(stopped)
    }
    assert.deepEqual(errors, [])
    console.log('OK: the owner stops a release, with a lost answer and an old page, EN/RU, phone')
  } catch (e) {
    await shot('failed')
    throw e
  } finally {
    await context.close()
    await f.close()
  }
}

// While nobody has reported, one approval after another makes the next edition. Every name on the
// page is the one that the server gives, also if this changes while the page is open.
export async function nextEditions(browser: Browser) {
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
    page.screenshot({ path: 'test-results/editions-' + name + '.png', fullPage: true })
  const words = {
    en: {
      approve: 'Approve release',
      ask: 'Request confirmation',
      cancel: 'Cancel',
      released: (name: string) => 'Specification ' + name + ' released',
      since: (name: string) => 'Changes since ' + name,
      scope: (name: string) => 'Scope is the change from ' + name + '.',
      compare: (name: string) => 'Compare with ' + name,
      build: 'Build candidate',
      attempt: 'Try before building',
      candidate: (name: string) => 'Candidate for ' + name + ' ·',
      heading: (name: string) => 'Release ' + name + ' ·',
      first: 'This release has to be implemented first',
    },
    ru: {
      approve: 'Утвердить релиз',
      ask: 'Запросить подтверждение',
      cancel: 'Отмена',
      released: (name: string) => 'Спецификация ' + name + ' выпущена',
      since: (name: string) => 'Что поменяется по сравнению с ' + name,
      scope: (name: string) => 'Изменения относительно ' + name + '.',
      compare: (name: string) => 'Сравнить с ' + name,
      build: 'Собрать кандидата',
      attempt: 'Попробовать до сборки',
      candidate: (name: string) => 'Кандидат на ' + name + ' ·',
      heading: (name: string) => 'Релиз ' + name + ' ·',
      first: 'Сначала должен быть реализован этот релиз',
    },
  }
  type Lang = keyof typeof words
  try {
    const post = async (path: string, data: unknown) => {
      const r = await context.request.post('/api/' + path, { data, headers: { Origin: f.origin } })
      assert.ok(r.ok(), await r.text())
      return r.json()
    }
    const password = uid()
    await post('login', { name: 'founder', password })
    const { id } = await post('projects', { name: 'Forma Studio', graph: studio(), language: 'en' })
    const user = String(f.store.db.prepare('SELECT user FROM members WHERE project=?').get(id)!.user)
    const owner: Agent = { user, name: 'founder', role: 'owner', channel: 'web' }
    const set = { op: 'versionSource' as const, revision: 0, url: 'https://shop.example.com/v.json' }
    f.store.tx(() => manage(f.store, f.store.read(id), owner, set, Date.now()))
    const runs = (release: number) =>
      readVersions(f.store, Date.now, async () => withMark(f.store.read(id), { release }))
    const change = (work: (p: Project) => void) => {
      const p = f.store.read(id)
      work(p)
      f.store.save(p)
    }
    const draft = (p: Project, title: string) => {
      const base = p.releases.length
      if (base) apply(p, { op: 'branch', name: title, base }, owner)
      const b = p.branches.at(-1)!
      const item = { ...b.versions.at(-1)!.graph.find((n) => n.kind === 'step')!, title }
      apply(p, { op: 'save', branch: ref(b), note: title, items: [item], remove: [] }, owner)
    }
    const build = (p: Project, title: string) => {
      draft(p, title)
      const branches = [ref(p.branches.at(-1)!)]
      apply(p, { op: 'build', name: title, base: p.releases.length, branches }, owner)
      return p.candidates.at(-1)!
    }
    // Five releases are implemented, and the sixth is in development.
    change((p) => {
      for (let n = 1; n <= 6; n++) {
        publish(p, build(p, 'Step ' + n), owner, uid(), Date.now())
        if (n < 6) implement(p, withMark(p, { release: n }), Date.now())
      }
    })
    await runs(5)
    let open = ''
    const candidate = (title: string) => change((p) => void (open = build(p, title).id))
    const show = (lang: Lang) => page.goto('/?project=' + id + '&candidate=' + open + '&lang=' + lang)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const dialog = page.getByRole('dialog')
    const selector = page.locator('.workhead .version')
    const heading = page.locator('.reviewHeading strong')
    const starts = async (box: Locator, text: string) =>
      box.filter({ hasText: text }).first().waitFor({ timeout: 12000 })
    // The names above, in the text and at the decision are always the same one.
    const named = async (lang: Lang, name: string) => {
      const w = words[lang]
      await starts(selector, w.candidate(name))
      await starts(heading, w.heading(name))
      await starts(page.locator('#owner-decision'), name)
      await starts(page.locator('.decisionScope'), name)
    }
    const confirm = async (lang: Lang) => {
      await button(words[lang].approve).click()
      await dialog.getByRole('checkbox').check()
      await dialog.getByRole('button', { name: words[lang].ask, exact: true }).click()
      await dialog.locator('input[type=password]').fill(password)
    }
    const sign = () => dialog.locator('footer .primary').click()
    const now = () => f.store.read(id)

    for (const [lang, before, name] of [
      ['en', 'R6', 'R6.2'],
      ['ru', 'R6.2', 'R6.3'],
      ['en', 'R6.3', 'R6.4'],
    ] as const) {
      const w = words[lang]
      candidate('After ' + before)
      await show(lang)
      await named(lang, name)
      // What it is compared with is a release that exists.
      await page.getByRole('heading', { name: w.since(before), exact: true }).waitFor()
      await page.locator('button[data-checks]').click()
      await dialog.getByText(w.scope(before), { exact: false }).waitFor()
      await page.keyboard.press('Escape')
      await shot('candidate-' + name)
      await confirm(lang)
      await sign()
      await page.getByText(w.released(name), { exact: true }).waitFor()
      await shot('released-' + name)
      assert.equal(releaseName(now(), now().releases.length), name)
      await starts(selector, name + ' ·')
    }
    // So has the prototype of a draft.
    change((p) => draft(p, 'Tried'))
    for (const lang of ['en', 'ru'] as const) {
      const branch = now().branches.at(-1)!.id
      await page.goto('/?project=' + id + '&branch=' + branch + '&lang=' + lang)
      await button(words[lang].build).click()
      await dialog.getByRole('button', { name: words[lang].attempt }).click()
      await dialog.getByRole('button', { name: words[lang].compare('R6.4'), exact: true }).waitFor()
    }

    // The first report arrives while the owner reads the confirmation.
    const say = (p: Project, x: object) => {
      const { edition, mark } = p.development![6].sent!
      const roam: Agent = { ...owner, role: 'viewer', channel: 'mcp', works: true, label: 'Roam' }
      accept(p, roam, report.parse({ release: 6, edition, mark, ...x }), Date.now())
    }
    const unreported = now()
    const reopen = () => f.store.save({ ...structuredClone(unreported) })
    for (const lang of ['en', 'ru'] as const) {
      const w = words[lang]
      if (lang === 'ru') reopen()
      candidate('Late ' + lang)
      await show(lang)
      await named(lang, 'R6.5')
      await confirm(lang)
      change((p) => say(p, { op: 'step', step: 'Plans' }))
      const releases = now().releases.length
      await sign()
      await dialog.getByRole('alert').waitFor()
      assert.equal(now().releases.length, releases)
      await dialog.getByRole('button', { name: w.cancel, exact: true }).click()
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await page.getByText(w.first + ' · R6.4').waitFor()
      await named(lang, 'R7')
      assert.equal(await button(w.approve).isDisabled(), true)
      assert.equal(await page.getByText('R6.5').count(), 0)
      await shot('late-' + lang)
    }
    // The product implements it, and the page is still open.
    change((p) => implement(p, withMark(p, { release: 6, edition: 4 }), Date.now()))
    await readVersions(f.store, Date.now, async () => withMark(now(), { release: 6, edition: 4 }))
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await button(words.ru.approve).click()
    await starts(dialog, words.ru.heading('R7'))
    await page.keyboard.press('Escape')
    await named('ru', 'R7')
    assert.equal(await page.getByText('R6.5').count(), 0)

    // A sending that an earlier version stored, about which only a run was reported.
    reopen()
    candidate('Earlier form')
    change((p) => {
      say(p, { op: 'runs', runs: [{ run: 'a', state: 'open', who: 'Coder' }] })
      delete p.development![6].sent!.reported
    })
    for (const lang of ['en', 'ru'] as const) {
      await show(lang)
      await page.getByText(words[lang].first + ' · R6.4').waitFor()
      await named(lang, 'R7')
      assert.equal(await page.getByText('R6.5').count(), 0)
      // The list of the candidates says the same.
      await page.getByRole('button', { name: /^(Releases|Релизы)/ }).click()
      await page.getByText(words[lang].candidate('R7'), { exact: false }).first().waitFor()
      assert.equal(await page.getByText('R6.5').count(), 0)
    }
    // The page of the work says that it waits for the executor exactly as long as a next edition can be
    // approved, whatever is reported first and also in the form of an earlier version.
    const first = [
      { op: 'finding', text: 'The whole release lacks a test' },
      { op: 'tasks', tasks: [{ number: 1, title: 'Plan', text: 'Do it', items: [] }] },
      { op: 'step', step: 'Plans' },
      { op: 'scheme', ...scheme('en', { branch: 'main', minutes: 90 }) },
      { op: 'runs', runs: [{ run: 'a', state: 'open', who: 'Coder' }] },
    ]
    const progress = {
      en: { waits: 'Waits for the executor to take it.', at: 'In development' },
      ru: { waits: 'Ждёт, пока исполнитель возьмёт его.', at: 'В разработке' },
    }
    for (const lang of ['en', 'ru'] as const) {
      const waits = page.getByText(progress[lang].waits, { exact: true })
      const opened = async () => {
        await page.goto('/?project=' + id + '&view=work&lang=' + lang)
        await page.locator('.pill').filter({ hasText: progress[lang].at }).waitFor()
      }
      reopen()
      await opened()
      assert.equal(await waits.count(), 1, lang)
      const late = { op: 'finding', edition: 3, text: 'About the edition before' }
      assert.throws(() => change((p) => say(p, late)), /R6.4 is in development now/)
      await opened()
      assert.equal(await waits.count(), 1, lang)
      for (const x of first)
        for (const earlier of [false, true]) {
          reopen()
          change((p) => {
            say(p, x)
            if (earlier) delete p.development![6].sent!.reported
          })
          await opened()
          assert.equal(await waits.count(), 0, [lang, x.op, earlier].join())
        }
      reopen()
      change((p) => say(p, first[0]))
      await opened()
      await shot('finding-' + lang)
    }
    // The difference is counted from the edition that the product runs, and the page names it so.
    const counted = async (name: string, from: string) => {
      for (const [lang, build, since] of [
        ['en', 'To build: ', ' · since '],
        ['ru', 'Нужно сделать: ', ' · с '],
      ] as const) {
        await page.goto('/?project=' + id + '&view=work&lang=' + lang)
        await page.getByRole('heading', { name, exact: true }).waitFor()
        const line = await page.locator('main summary').filter({ hasText: build }).innerText()
        assert.ok(line.endsWith(since + from), line)
        await shot('since-' + name + '-' + lang)
      }
    }
    reopen()
    await counted('R6.4', 'R5')
    // The next reading does not wait for its minute.
    f.store.run("UPDATE version_sources SET body=json_remove(body,'$.tried')")
    await readVersions(f.store, Date.now, async () => withMark(now(), { release: 6, edition: 4 }))
    for (const name of ['R7', 'R7.2']) {
      change((p) => publish(p, build(p, 'For ' + name), owner, uid(), Date.now()))
      await counted(name, 'R6.4')
      await page.locator('section.running').getByText('R6.4', { exact: false }).first().waitFor()
    }
    assert.deepEqual(errors, [])
    console.log('OK: next editions before the first report have the same name everywhere, EN/RU')
  } catch (e) {
    await shot('failed')
    throw e
  } finally {
    await context.close()
    await f.close()
  }
}
