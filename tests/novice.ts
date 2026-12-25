import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import type { Browser } from 'playwright-core'
import { openGaps } from '../src/gaps.ts'
import { validate } from '../src/graph.ts'
import { fixture } from './fixture.ts'

// A business analyst without technical knowledge describes a clinic by hand,
// in the browser only, until nothing blocks a release and no remark is open.
export async function novice(browser: Browser) {
  mkdirSync('test-results', { recursive: true })
  const f = await fixture(false)
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US' })
  page.setDefaultTimeout(6000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
  const label = (name: string | RegExp) => page.getByLabel(name)
  const shot = (name: string) => page.screenshot({ path: 'test-results/novice-' + name + '.png' })
  const next = () => button('Next').click()
  const draft = () => f.store.read(pid).branches[0].versions.at(-1)!.graph
  let pid = ''
  try {
    await page.goto(f.origin)
    await button('Get started').click()
    await label('Username').fill('anna')
    await label('Password').fill('a long password')
    await label('Project name').fill('Clinic')
    await button('Create project').click()
    await page.getByRole('heading', { name: 'Describe how your product works' }).waitFor()
    pid = new URL(page.url()).searchParams.get('project')!
    await shot('first-screen')

    // Leaving and coming back keeps the answers.
    await button('Describe a process').first().click()
    await label('Process name').fill('Cancel an appointment')
    await label('Part of the business').fill('Appointments')
    await next()
    await label('Who gets which result?').fill(
      'Patients cancel without calling, and others get the free time.',
    )
    await button('Close').click()
    await page.reload()
    await button('Describe a process').first().click()
    assert.match(await label('Who gets which result?').inputValue(), /without calling/)
    await next()
    await label('It starts when…').fill('the patient cannot come')
    await label('It is finished when…').fill('the time is free')
    await next()
    const steps = [
      ['Patient', 'Ask to cancel', 'The clinic knows which visit is meant.'],
      ['Clinic', 'Free the time', 'The time can be booked again.'],
      ['Patient', 'See the answer', ''],
    ]
    for (const [i, [who, title, result]] of steps.entries()) {
      if (i) await button('Add step').click()
      const step = page.getByRole('group', { name: 'Step ' + (i + 1) })
      await step.getByLabel('Who acts?').fill(who)
      await step.getByLabel('What do they do?').fill(title)
      await step.getByLabel('What is the result?').fill(result)
    }
    await shot('steps')
    await next()
    await label('Patient').fill('Comes to the clinic and may cancel their own visits.')
    await next()
    await button('Add case').click()
    await label('What happened?').fill('The visit starts in ten minutes')
    await label('What must happen then?').fill('The clinic asks the patient to call. The visit stays.')
    await label('Then the process…').selectOption({ label: 'goes to «See the answer»' })
    await next()
    await label('What does it decide?').fill('Free cancellation')
    await label('Say the rule in your own words').fill(
      'Until 3 hours before the visit the patient cancels alone.',
    )
    await label('It depends on a number').check()
    await label('Which number is the boundary?').fill('3')
    await label('Unit').fill('hours')
    await label(/below it/).fill('Ask to call')
    await label(/exactly at it/).fill('Cancel at once')
    await label('At which step does it decide?').selectOption({ label: '2. Free the time' })
    await shot('rule')
    await next()
    await next()
    await page.getByRole('heading', { name: 'Is this how it works?' }).waitFor()
    await shot('preview')
    await button('Save to branch').click()

    // Skipped answers come back as gaps, one at a time, with the fix in place.
    const list = page.locator('.missing')
    await list.waitFor()
    await shot('missing')
    const before = validate(draft()).length
    assert.ok(before >= 2)
    await list.getByText('Description required').first().waitFor()
    for (let i = 0; i < 12; i++) {
      const active = list.locator('.gap.active')
      if (!(await active.count())) break
      const message = await active.locator('strong').innerText()
      const revision = f.store.read(pid).branches[0].versions.length
      const area = active.locator('textarea')
      if (message === 'Description required') await area.fill('Written by the analyst.')
      else if (message.startsWith('People have nothing')) {
        await active.getByLabel('Title').fill('My appointments')
        await area.fill('The patient sees visits and cancels one of them.')
        await active.locator('select').selectOption({ label: 'Patient' })
      } else throw new Error('Unexpected gap: ' + message)
      await button('Save and continue').click()
      for (let wait = 0; f.store.read(pid).branches[0].versions.length === revision; wait++) {
        assert.ok(wait < 60, 'The fix was not saved: ' + message)
        await page.waitForTimeout(50)
      }
      await page
        .waitForFunction(
          ([old, count]) =>
            document.querySelector('.gap.active strong')?.textContent !== old ||
            document.querySelectorAll('.missing .gap').length !== count,
          [message, await list.locator('.gap').count()] as const,
          { timeout: 1500 },
        )
        .catch(() => {})
    }
    assert.deepEqual(validate(draft()), [])
    assert.deepEqual(openGaps(draft()), [])
    await list.getByText('Nothing blocks a release').waitFor()
    await shot('clean')
    await list.getByRole('button', { name: 'Build candidate' }).click()
    await button('Build and check').click()
    await page.getByText('Exact examples to check the product against').first().waitFor()
    await shot('candidate')
    assert.deepEqual(errors, [])
  } catch (e) {
    await shot('failed')
    throw e
  } finally {
    await page.close()
    await f.close()
  }
}

// The same person writes a rule with two facts, links it from its own side,
// marks a later part and shares ownership.
export async function analyst(browser: Browser) {
  const f = await fixture()
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US' })
  page.setDefaultTimeout(6000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
  const label = (name: string) => page.getByLabel(name, { exact: true })
  const password = 'a long password'
  try {
    await page.goto(f.origin)
    await button('Get started').click()
    await label('Username').fill('anna')
    await label('Password').fill(password)
    await label('Start with').selectOption('studio')
    await button('Create project').click()
    await page.locator('.node.selected').waitFor()
    const pid = new URL(page.url()).searchParams.get('project')!
    const draft = () => f.store.read(pid).branches[0].versions.at(-1)!.graph

    await button('Item').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Title', { exact: true }).fill('Who may cancel')
    await dialog.getByLabel('Description', { exact: true }).fill('A season pass gives more freedom.')
    await dialog.getByLabel('What decides?').selectOption('facts')
    await dialog.getByLabel('What is it?').fill('Ticket')
    await dialog.getByLabel('Possible values, separated by commas').fill('single, season pass')
    await dialog.getByRole('button', { name: 'Add fact' }).click()
    const second = dialog.getByRole('group', { name: 'Fact 2' })
    await second.getByLabel('What is it?').fill('Time left')
    await second.getByLabel('What kind of answer?').selectOption('number')
    await second.getByLabel('Unit').fill('hours')
    const one = dialog.getByRole('group', { name: 'Case 1' })
    await one.getByLabel('season pass').check()
    await one.getByLabel('What happens then?').fill('Cancel')
    const two = dialog.getByRole('group', { name: 'Case 2' })
    await two.getByLabel('single').check()
    await two.getByLabel('From').fill('2')
    await two.getByLabel('What happens then?').fill('Cancel')
    await dialog.getByRole('button', { name: 'Add incoming link' }).click()
    await dialog.getByLabel('Link ← 1', { exact: true }).selectOption('applies')
    await dialog.getByLabel('Incoming links 1', { exact: true }).selectOption('step')
    await button('Save to branch').click()
    await page.locator('.toast').waitFor()
    const rule = () => draft().find((n) => n.title === 'Who may cancel')!
    assert.ok(
      draft()
        .find((n) => n.id === 'step')!
        .links.some((l) => l.type === 'applies' && l.to === rule().id),
    )

    // The list names the case without an answer and leads to the table.
    await page.locator('[data-checks]').click()
    const active = page.locator('.gap.active')
    const choose = async (text: string) => {
      const row = page.locator('button.gap').filter({ hasText: text }).first()
      if (await row.count()) await row.click()
      await active.getByText(text, { exact: false }).first().waitFor()
    }
    await choose('The table has no answer for · Ticket: single, Time left: 1 hours')
    await active.getByRole('button', { name: 'Correct the table' }).click()
    await dialog.getByRole('button', { name: 'Add case' }).click()
    const three = dialog.getByRole('group', { name: 'Case 3' })
    await three.getByLabel('single').check()
    await three.getByLabel('To', { exact: true }).fill('2')
    await three.getByLabel('What happens then?').fill('Too late')
    await button('Save to branch').click()

    // Every row and boundary gets an example with an answer from the business.
    await page.locator('.missing').waitFor()
    for (let i = 0; i < 6 && validate(draft()).length + openGaps(draft()).length; i++) {
      const revision = f.store.read(pid).branches[0].versions.length
      await active.locator('select').last().waitFor()
      const late = /Too late/.test(await active.locator('strong').innerText())
      await active.getByLabel('What must happen?').selectOption(late ? 'Too late' : 'Cancel')
      await button('Save and continue').click()
      for (let wait = 0; f.store.read(pid).branches[0].versions.length === revision; wait++) {
        assert.ok(wait < 60, 'The example was not saved')
        await page.waitForTimeout(50)
      }
      await page.waitForTimeout(150)
    }
    assert.deepEqual(validate(draft()), [])
    assert.deepEqual(openGaps(draft()), [])
    await page.getByText('Nothing blocks a release').waitFor()
    await button('Close').click()

    // Ownership needs a second person with a passkey and a personal consent.
    f.store.run("INSERT INTO users(id,name,password,credential) VALUES('second','boris','x','{}')")
    f.store.run("INSERT INTO members VALUES(?,'second','editor')", pid)
    await page.reload()
    await page.locator('.nav').filter({ hasText: 'Settings' }).click()
    await label('Access boris').selectOption('owner')
    await dialog.getByLabel('Account password').fill(password)
    await dialog.getByRole('button', { name: 'Make owner' }).click()
    await label('Access anna').waitFor()
    assert.equal(f.store.agent(pid, 'second').role, 'owner')
    await label('Access anna').selectOption('viewer')
    await button('Give up ownership').click()
    await page.waitForURL((url) => url.pathname === '/')
    await page.locator('.identity').getByText('Viewer').waitFor()
    assert.deepEqual(errors, [])
  } catch (e) {
    await page.screenshot({ path: 'test-results/analyst-failed.png' })
    throw e
  } finally {
    await page.close()
    await f.close()
  }
}
