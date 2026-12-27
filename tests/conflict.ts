import assert from 'node:assert/strict'
import type { Browser } from 'playwright-core'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { apply, head, ref, type Agent } from '../src/workflow.ts'
import { fixture } from './fixture.ts'

// Two people edit one item. The second one sees the difference and can go on.
export async function conflicts(browser: Browser) {
  const f = await fixture()
  const context = await browser.newContext({ locale: 'en-US', baseURL: f.origin })
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  try {
    const post = async (path: string, data: unknown) => {
      const r = await context.request.post('/api/' + path, { data, headers: { Origin: f.origin } })
      assert.ok(r.ok(), await r.text())
      return r.json()
    }
    await post('login', { name: 'founder', password: uid() })
    const { id } = await post('projects', { name: 'Forma Studio', graph: studio(), language: 'en' })
    const other: Agent = { user: 'x', name: 'Other', role: 'owner', channel: 'web' }
    const elsewhere = (fields: object) => {
      const p = f.store.read(id)
      apply(p, { op: 'patch', branch: ref(p.branches[0]), item: 'refund', fields, note: 'Edit' }, other)
      f.store.save(p)
    }
    const now = () => head(f.store.read(id).branches[0]).graph.find((n) => n.id === 'refund')!
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    const title = page.getByLabel('Title', { exact: true })
    const conflict = page.getByRole('dialog').filter({ hasText: 'Somebody else saved this branch' })
    await page.goto('/?project=' + id + '&item=refund')
    await click('Edit')
    await title.fill('My title')
    elsewhere({ text: 'Their text', source: 'Their source' })
    await click('Save to branch')
    await conflict.waitFor()
    await page.screenshot({ path: 'test-results/conflict.png' })
    await click('Continue with my version')
    assert.equal(await title.inputValue(), 'My title')
    // It happens once more before the second try.
    elsewhere({ title: 'Their title', source: 'Newer source' })
    await click('Save to branch')
    await conflict.getByText('Their title').first().waitFor({ state: 'attached' })
    await click('Continue with my version')
    await click('Save to branch')
    await conflict.waitFor({ state: 'detached' })
    await page.getByText('Branch saved').waitFor()
    assert.deepEqual([now().title, now().text, now().source], ['My title', 'Their text', 'Newer source'])
    // Keeping the other version shows it as it is now.
    await click('Edit')
    await title.fill('Mine again')
    elsewhere({ title: 'Theirs again' })
    await click('Save to branch')
    await click('Keep current version')
    await page.getByRole('heading', { name: 'Theirs again' }).first().waitFor()
    assert.equal(now().title, 'Theirs again')
  } finally {
    await context.close()
    f.close()
  }
}
