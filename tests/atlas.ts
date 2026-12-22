import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'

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
        Math.abs(zone.top - svg.top) > 1 ||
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
