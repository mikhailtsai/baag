import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import type { Browser } from 'playwright-core'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import type { Agent } from '../src/workflow.ts'
import { fixture } from './fixture.ts'

// The owner sends a draft for a review, reads what the executor has found, and goes on.
export async function specReview(browser: Browser) {
  mkdirSync('test-results', { recursive: true })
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
    page.screenshot({ path: 'test-results/spec-review-' + name + '.png', fullPage: true })
  const button = (name: string | RegExp) => page.getByRole('button', { name })
  const seen = (text: string) => page.getByText(text, { exact: false }).first().waitFor()
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  try {
    const post = async (path: string, data: unknown) => {
      const r = await context.request.post('/api/' + path, { data, headers: { Origin: f.origin } })
      assert.ok(r.ok(), await r.text())
      return r.json()
    }
    await post('login', { name: 'founder', password: uid() })
    const { id } = await post('projects', { name: 'Forma Studio', graph: studio(), language: 'en' })
    const user = String(f.store.db.prepare('SELECT user FROM members WHERE project=?').get(id)!.user)
    const executor: Agent = {
      user,
      name: 'founder',
      role: 'viewer',
      channel: 'mcp',
      works: true,
      connection: 'Roam',
      label: 'Roam',
    }
    const say = (report: Parameters<typeof f.store.reviewed>[3]) =>
      f.store.reviewed(id, executor, uid(), report)
    const open = () => f.store.read(id).specReviews!.at(-1)!.id
    const branch = f.store.read(id).branches[0].id

    await page.goto('/?project=' + id + '&branch=' + branch + '&lang=en')
    await page.locator('[data-review]').click()
    await seen('A review holds nothing')
    await page.getByLabel('What should the executor look at?').fill('Is the refund clear?')
    await shot('start')
    await button('Send this version for review').click()
    await seen('Waits for the executor')
    await seen('No executor is connected.')
    // The address leads back to the same page.
    await page.reload()
    await seen('Is the refund clear?')
    await button('Withdraw the request').click()
    await seen('Withdrawn')
    await button('Send this version again').click()
    await seen('Waits for the executor')

    say({ op: 'take', review: open() })
    say({
      op: 'report',
      review: open(),
      model: 'Reader 1',
      summary: 'Two rules about the refund cannot both hold. Correct this first.',
      unread: ['docs/large.md'],
      findings: [
        {
          level: 'small',
          kind: 'structure',
          title: 'A rule hides in an example',
          items: ['refund'],
          quotes: [],
          what: 'The example decides something that no rule says.',
        },
        {
          level: 'serious',
          kind: 'contradiction',
          title: 'A late cancellation is free and is not free',
          items: ['refund', 'gone'],
          quotes: [
            { from: 'refund', text: 'The credit is returned in full.' },
            { from: 'gone', text: 'Never', missing: true },
          ],
          what: 'For exactly three hours both rules apply, and they say different things.',
          leadsTo: 'The release would be blocked.',
          proposal: 'Say which rule counts at exactly three hours.',
        },
      ],
    })
    await page.reload()
    await page.getByRole('heading', { name: 'A late cancellation is free and is not free' }).waitFor()
    const titles = await page.locator('.finding h3').allTextContents()
    assert.deepEqual(titles, [
      'A late cancellation is free and is not free',
      'A rule hides in an example',
    ])
    await seen('There is no such item in this version')
    await page.getByText('Exact words · 2').click()
    await seen('These words were not found there')
    await shot('report')
    await page.setViewportSize({ width: 390, height: 844 })
    await fits()
    await shot('phone')
    await page.setViewportSize({ width: 1350, height: 950 })

    // From a finding straight into the item, and the report then says that it has changed.
    await page.locator('.finding.serious').getByRole('button', { name: /^Edit/ }).click()
    await page.getByRole('dialog').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click()
    const b = f.store.read(id).branches[0]
    await post('projects/' + id + '/change', {
      intent: uid(),
      cmd: {
        op: 'patch',
        branch: { id: b.id, rev: b.versions.length },
        item: 'refund',
        note: 'Edit',
        fields: { title: 'Refund of a credit' },
      },
    })
    await page.reload()
    await seen('This report is out of date.')
    await seen('Changed since the review')

    // A candidate without a review can be approved, and one with its report shows how many there are.
    const now = f.store.read(id).branches[0]
    const { id: candidate } = await post('projects/' + id + '/change', {
      intent: uid(),
      cmd: { op: 'build', name: 'First', base: 0, branches: [{ id: now.id, rev: now.versions.length }] },
    })
    await page.goto('/?project=' + id + '&candidate=' + candidate + '&lang=en')
    await seen('This version was not reviewed.')
    await page.locator('.specReviewNotice').click()
    await button('Send this version for review').click()
    await seen('Waits for the executor')
    say({
      op: 'report',
      review: open(),
      model: 'Reader 1',
      summary: 'Nothing.',
      findings: [],
      unread: [],
    })
    await page.reload()
    await seen('That does not prove that the specification is right.')
    await button('Go on to the decision').click()
    await seen('Nothing found')
    await shot('decision')
    assert.ok(await button('Approve release').isVisible())

    // The report comes while the owner reads the page of the decision.
    const { id: second } = await post('projects/' + id + '/change', {
      intent: uid(),
      cmd: { op: 'build', name: 'Second', base: 0, branches: [{ id: now.id, rev: now.versions.length }] },
    })
    await post('projects/' + id + '/reviews', {
      intent: uid(),
      request: { op: 'send', candidate: second },
    })
    await page.goto('/?project=' + id + '&candidate=' + second + '&lang=en')
    const notice = page.locator('.specReviewNotice')
    await notice.getByText('Waits for the executor').waitFor()
    const one = { level: 'serious' as const, title: 'Late', items: ['refund'], quotes: [], what: 'Late.' }
    const reported = { op: 'report' as const, summary: 'One.', unread: [] }
    say({ ...reported, model: 'Reader 1', review: open(), findings: [one] })
    await notice.getByText('Serious 1').waitFor({ timeout: 12000 })

    // The report comes while an item is open in the editor, after somebody else has changed it.
    // The page must not take the newer version for the one that is being edited.
    const rev = () => f.store.read(id).branches[0].versions.length
    await post('projects/' + id + '/reviews', {
      intent: uid(),
      request: { op: 'send', branch, revision: rev() },
    })
    await page.goto('/?project=' + id + '&branch=' + branch + '&lang=en#view=review')
    await seen('Waits for the executor')
    await page.locator('.finding.serious').getByRole('button', { name: /^Edit/ }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    await post('projects/' + id + '/change', {
      intent: uid(),
      cmd: {
        op: 'patch',
        branch: { id: branch, rev: rev() },
        item: 'refund',
        note: 'Edit',
        fields: { text: 'The words of a colleague' },
      },
    })
    const polled = page.waitForResponse(
      async (r) => r.url().includes('/reviews?') && (await r.text()).includes('Reader 2'),
      { timeout: 12000 },
    )
    say({ ...reported, model: 'Reader 2', review: open(), findings: [one] })
    await polled
    await page.waitForTimeout(500)
    await dialog.getByLabel('Title', { exact: false }).first().fill('The title of the owner')
    await dialog.getByRole('button', { name: /^Save/ }).click()
    await seen('Branch changed')
    const kept = f.store
      .read(id)
      .branches[0].versions.at(-1)!
      .graph.find((n) => n.id === 'refund')!
    assert.equal(kept.text, 'The words of a colleague')

    await page.goto('/?project=' + id + '&branch=' + branch + '&lang=ru#view=review')
    await seen('Ревью исполнителем')
    await seen('Все ревью')
    await page.getByText('Все ревью', { exact: false }).click()
    await shot('ru')
    assert.deepEqual(errors, [])
    console.log('OK: a version sent for a review, its report, a later edit and the decision, EN/RU')
  } finally {
    await context.close()
    f.close()
  }
}
