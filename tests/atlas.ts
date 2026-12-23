import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { Browser, Page } from 'playwright-core'
import { fixture } from './fixture.ts'
import { uid } from '../src/graph.ts'
import { apply, publish, ref } from '../src/workflow.ts'

export async function checkAtlas(page: Page) {
  const scene = page.locator('.atlasScene')
  const layer = page.getByLabel('Link display')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const shot = (name: string) => page.screenshot({ path: 'test-results/atlas-' + name + '.png' })
  await scene.waitFor()
  await page.mouse.move(0, 0)
  assert.equal(await scene.locator('.atlasPoint').count(), 350)
  async function fitted() {
    await page.waitForFunction(() => {
      const bounds = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      const zone = bounds('.graphZone'),
        svg = bounds('.atlasScene')
      const top = bounds('.graphZone .tools').bottom,
        bottom = bounds('.atlasBar').top
      const controls = bounds('.atlasZoom')
      if (
        Math.abs(top - svg.top) > 1 ||
        Math.abs(zone.bottom - svg.bottom) > 1 ||
        Math.abs(zone.width - svg.width) > 1 ||
        controls.right > zone.right + 1
      )
        return false
      return Array.from(
        document.querySelectorAll('.atlasPoint circle:first-child, .atlasLabel rect'),
      ).every((n) => {
        const r = n.getBoundingClientRect()
        return r.top >= top - 1 && r.bottom <= bottom + 1 && r.left >= zone.left && r.right <= zone.right
      })
    })
  }
  for (const [width, height] of [
    [390, 844],
    [320, 640],
    [1280, 660],
    [1920, 1080],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await fitted()
    if (width === 390) await shot('mobile')
  }
  await shot('r2')
  const segments = () =>
    scene
      .locator('.atlasLinks path')
      .evaluateAll((paths) => paths.map((p) => p.getAttribute('d')!.split('M').length - 1))
  assert.deepEqual(await segments(), [41, 325])
  await layer.selectOption('all')
  assert.deepEqual(await segments(), [926, 1212])
  await scene.locator('.atlasLabel').first().click()
  for (let i = 0; i < 3; i++) await button('Zoom in').click()
  const strokes = await scene.locator('.atlasLinks path').evaluateAll((paths) =>
    paths.map((p) => {
      const style = getComputedStyle(p)
      return [style.vectorEffect, parseFloat(style.strokeWidth)]
    }),
  )
  assert.deepEqual(strokes, [
    ['non-scaling-stroke', 0.85],
    ['non-scaling-stroke', 1],
  ])
  await shot('all')
  await layer.selectOption('overview')
  await shot('zoom')
  // Drag the root into each formerly clipped band and hit-test the actual SVG.
  const root = scene.locator('[data-node="B1"]')
  const box = (await scene.boundingBox())!
  for (const dy of [34, box.height - 34]) {
    const c = (await root.locator('circle').first().boundingBox())!
    const x = c.x + c.width / 2
    await page.mouse.move(x, c.y + c.height / 2)
    await page.mouse.down()
    await page.mouse.move(x, box.y + dy, { steps: 6 })
    await page.mouse.up()
    await page.waitForFunction(
      ({ x, y }) =>
        document.elementFromPoint(x, y)?.closest('[data-node]')?.getAttribute('data-node') === 'B1',
      { x, y: box.y + dy },
    )
  }
  await layer.selectOption('focus')
  assert.equal(await scene.locator('.atlasLinks').count(), 0)
  await scene.locator('[data-node="B1"]').click()
  await scene.locator('[data-node="B1"][aria-current]').waitFor()
  assert.ok((await scene.locator('.atlasDirect').count()) > 0)
  await button('Whole project').click()
  await fitted()
  assert.equal(await scene.locator('.atlasDirect').count(), 0)
  assert.equal(await page.locator('.atlasZoom span').innerText(), '100%')
  await layer.selectOption('overview')
  await scene.locator('.atlasLabel').first().click()
  await button('Zoom in').click()
  await shot('area')
  await page.setViewportSize({ width: 1330, height: 880 })
}

export async function groupedAtlas(browser: Browser) {
  const f = await fixture()
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1380, height: 870 } })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5500)
  const file = (name: string) => JSON.parse(readFileSync('spec/' + name + '.json', 'utf8'))
  const graph = [...file('approved/R3').graph, ...file('proposals/local-profile').items]
  const change = file('proposals/architecture')
  const post = async (path: string, data: unknown) => {
    const res = await page.request.post(f.origin + '/api/' + path, {
      data,
      headers: { Origin: f.origin },
    })
    assert.ok(res.ok(), path)
    return res.json()
  }
  try {
    await post('login', { name: 'operator', password: uid() })
    const { id } = await post('projects', { name: 'BAAG', graph, language: 'en' })
    const p = f.store.read(id)
    const actor = { user: 'operator', name: 'operator', role: 'owner', channel: 'web' } as const
    apply(p, { op: 'build', base: 0, name: 'Baseline', branches: [ref(p.branches[0])] }, actor)
    publish(p, p.candidates[0], actor, uid(), Date.now())
    apply(p, { op: 'branch', name: change.name, base: 1 }, actor)
    const branch = p.branches.at(-1)!
    apply(
      p,
      { op: 'save', branch: ref(branch), items: change.items, remove: [], note: change.name },
      actor,
    )
    f.store.save(p)
    const root = f.origin + '/?project=' + id
    const draft = root + '&branch=' + branch.id
    await page.goto(root + '#view=map')
    await page.locator('.atlasScene').waitFor()
    assert.equal(await page.getByLabel('Map level').count(), 0)
    await page.goto(draft + '#item=ARCH')
    const reading = page.locator('.readingPage')
    await reading.locator('.inlineLink').filter({ hasText: 'Tasks' }).first().click()
    await reading.getByRole('heading', { name: 'Tasks', exact: true }).waitFor()
    await reading.locator('.inlineLink').filter({ hasText: 'backlog' }).click()
    await reading.getByRole('heading', { name: 'Backlog and acceptance' }).waitFor()
    await reading.getByRole('button', { name: 'Project overview' }).click()
    assert.equal(await reading.locator('.readingPath button').count(), 8)
    assert.equal(await reading.locator('.transferPreview>span').count(), 5)
    await reading.getByRole('button', { name: 'Architecture', exact: true }).click()
    await page.locator('.mapFlow').waitFor()
    await page.reload()
    const choose = async (key: string, name: string) => {
      const drop = page.locator('.mapTabs select')
      if (await drop.isVisible()) await drop.selectOption(key)
      else await page.locator('.mapTabs').getByRole('button', { name, exact: true }).click()
    }
    const fitted = async () => {
      const result = await page
        .locator('.explorePage')
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
      assert.ok(result, 'No horizontal scrolling in the selected map view')
    }
    const diagram = page.locator('.mapFlow')
    await diagram.waitFor()
    assert.equal(await page.locator('.blueprint .mapBlock').count(), 8)
    assert.equal(await diagram.locator('svg text').count(), 5)
    for (const width of [1380, 390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await fitted()
      await page.waitForFunction(() => {
        const root = document.querySelector('.mapFlow')!
        const targets = root.querySelectorAll('button')
        return [...root.querySelectorAll<SVGPathElement>('path[marker-end]')].every((p, i) => {
          const end = p.getPointAtLength(p.getTotalLength())
          const pt = new DOMPoint(end.x, end.y).matrixTransform(p.getScreenCTM()!)
          const box = targets[i + 1].getBoundingClientRect()
          return (
            pt.x >= box.left - 8 &&
            pt.x <= box.right &&
            pt.y >= box.top - 8 &&
            pt.y <= box.bottom &&
            (pt.y < box.top || pt.x < box.left)
          )
        })
      })
      await page.screenshot({ path: 'test-results/architecture-' + width + '.png' })
      await choose('processes', 'Processes')
      const path = page.getByLabel('Process or scenario')
      await path.selectOption('AX3:3')
      assert.equal(await page.locator('.stepEntry').last().getAttribute('class'), 'stepEntry')
      assert.equal(await page.locator('[data-step]').last().getAttribute('data-step'), 'S32')
      assert.equal(await page.locator('[data-step="S33"]').count(), 0)
      await fitted()
      await path.selectOption('AX3:6')
      assert.equal(await page.locator('[data-step]').last().getAttribute('data-step'), 'S42')
      await path.selectOption('W16')
      await page.locator('.outcomes').first().waitFor()
      await choose('participants', 'Participants')
      await page.locator('.lensSelect select').selectOption('H6')
      await page
        .locator('.connectionSet')
        .getByText('Assign an agent revision without reserving a machine')
        .waitFor()
      await fitted()
      await choose('data', 'Data')
      await page.locator('.lensSelect select').selectOption('BO3')
      await page
        .locator('.connectionSet')
        .getByText('Assign an agent revision without reserving a machine')
        .waitFor()
      await fitted()
      await choose('dependencies', 'Dependencies')
      await page.locator('.lensSelect select').selectOption('BG07')
      await page.locator('.impactList summary').first().click()
      await page.locator('.impactPath').first().waitFor()
      await fitted()
      await choose('architecture', 'Architecture')
    }
    await page.setViewportSize({ width: 1380, height: 870 })
    await page.locator('[data-module="baag-delivery"]').click()
    await page.locator('.inspector').getByText('Delivery', { exact: true }).first().waitFor()
    await choose('graph', 'Full graph')
    await page.locator('[data-node="baag-delivery"][aria-current]').waitFor()
    await page.reload()
    await page.locator('[data-node="baag-delivery"][aria-current]').waitFor()
    await page.getByRole('button', { name: 'Close item' }).click()
    const level = page.getByLabel('Map level')
    await level.waitFor()
    assert.equal(await level.inputValue(), 'groups')
    const labels = page.locator('.atlasLabel')
    for (const [width, height] of [
      [1380, 870],
      [390, 844],
      [320, 640],
      [1280, 720],
    ]) {
      await page.setViewportSize({ width, height })
      for (const value of ['groups', 'areas']) {
        await level.selectOption(value)
        await page.waitForFunction(() => {
          const bounds = (s: string) => document.querySelector(s)!.getBoundingClientRect()
          const zone = bounds('.graphZone')
          const top = bounds('.graphZone .tools').bottom
          const bottom = bounds('.atlasBar').top
          return Array.from(
            document.querySelectorAll(
              '.atlasLabel rect, .atlasPoint circle:first-child, .atlasBar select, .atlasZoom',
            ),
          ).every((el) => {
            const r = el.getBoundingClientRect()
            return (
              r.left >= zone.left - 1 &&
              r.right <= zone.right + 1 &&
              (el.closest('.atlasBar')
                ? r.bottom <= zone.bottom + 1
                : r.top >= top - 1 && r.bottom <= bottom + 1)
            )
          })
        })
        assert.equal(await labels.count(), value === 'groups' ? 10 : 14)
        assert.equal(await page.locator('.atlasPoint').count(), 482)
        if (value === 'groups') {
          assert.ok((await labels.allTextContents()).some((s) => s.includes('Tasks')))
          if (width === 1380 || width === 390)
            await page.screenshot({ path: 'test-results/area-groups-' + width + '.png' })
        }
      }
    }
    await page.locator('[data-node="B10"]').click()
    await page.locator('[data-node="B10"][aria-current]').waitFor()
    await level.selectOption('groups')
    await page.locator('[data-node="B10"][aria-current]').waitFor()
    assert.equal(new URL(page.url()).searchParams.get('branch'), branch.id)
    apply(
      p,
      {
        op: 'build',
        base: 1,
        name: change.name,
        branches: [ref(branch)],
        presentation: change.presentation,
      },
      actor,
    )
    f.store.save(p)
    const frozen = root + '&candidate=' + p.candidates.at(-1)!.id
    await page.goto(frozen + '#view=map&lens=architecture')
    await page.locator('.mapFlow').waitFor()
    await page.getByRole('button', { name: 'Candidate overview', exact: true }).first().waitFor()
    await page.goto(frozen + '#view=map&lens=processes')
    await page.reload()
    await page.locator('[data-step="S41"]').waitFor()
    assert.equal(new URL(page.url()).searchParams.get('candidate'), p.candidates.at(-1)!.id)
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
    f.close()
  }
}
