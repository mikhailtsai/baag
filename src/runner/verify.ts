import { sitePolicy, typeOf } from '../site-policy.ts'
import { chromium, type Browser } from 'playwright-core'
import { createHash } from 'node:crypto'
import type { Finding } from '../delivery/dispatch.ts'
import type { Input } from '../delivery/protocol.ts'
import { pathToFileURL } from 'node:url'

export type Website = Extract<Input, { phase: 'verify' }>
const offlineUrl = 'http://offline.invalid/'
const csp =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"

// The entry point for untrusted applications runs in a disposable, networkless
// container. Never open a returned site inside the owner's BAAG session.
export async function inspectSite(browser: Browser, { html, checks, repository }: Website) {
  const bundle = repository ? JSON.parse(html) : undefined
  const assets = new Map<string, string>()
  if (bundle) {
    for (const f of bundle.web ?? bundle.files)
      if (f.path.startsWith('public/')) assets.set(offlineUrl + f.path.slice(7), f.text)
  }

  const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block' })
  const observed: { key: string; observed: string }[] = []
  const frames: string[] = []
  let invalid = false
  let finding: Finding | undefined
  try {
    const open = async () => {
      const page = await context.newPage()
      page.setDefaultTimeout(3000)
      page.on('pageerror', () => {
        invalid = true
      })
      page.on('download', () => {
        invalid = true
      })
      page.on('popup', () => {
        invalid = true
      })
      page.on('dialog', async (d) => {
        invalid = true
        await d.dismiss()
      })
      return page
    }
    let page = await open()
    await context.route('**/*', async (route) => {
      const req = route.request()
      const asset = assets.get(req.url())
      const mime = typeOf(req.url())
      if (
        asset !== undefined &&
        req.method() === 'GET' &&
        !req.isNavigationRequest() &&
        req.frame() === page.mainFrame() &&
        mime
      ) {
        await route.fulfill({ status: 200, contentType: mime, body: asset })
      } else if (
        route.request().url() === offlineUrl &&
        route.request().isNavigationRequest() &&
        route.request().frame() === page.mainFrame()
      )
        await route.fulfill({
          status: 200,
          contentType: 'text/html;charset=utf-8',
          headers: { 'Content-Security-Policy': repository ? sitePolicy : csp },
          body: repository ? assets.get(offlineUrl + 'index.html')! : html,
        })
      else {
        invalid = true
        await route.abort()
      }
    })
    for (const width of [1280, 390] as const) {
      await page.setViewportSize({ width, height: 840 })
      for (const [i, check] of checks.entries()) {
        // One browser process keeps the memory of the pages it has left. A new
        // tab returns it, or a large release would exhaust the container.
        if (i && i % 25 === 0) {
          await page.close()
          page = await open()
          await page.setViewportSize({ width, height: 840 })
        }
        finding = { key: check.key, width, reason: 'initial' }
        await page.goto(offlineUrl, { waitUntil: 'domcontentloaded' })
        const button = page.locator('button[data-case="' + check.key + '"]')
        const output = page.locator('[data-result="' + check.key + '"]')
        if ((await output.textContent())?.trim() || !(await button.innerText()).includes(check.label))
          throw Error('Initial state')
        finding.reason = 'action'
        await button.click()
        finding.reason = 'outcome'
        await output.waitFor({ state: 'visible' })
        const text = (await output.textContent())?.trim()
        if (invalid || !text || text !== check.expected || page.url() !== offlineUrl)
          throw Error('Browser check failed')
        finding.reason = 'layout'
        if (!(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)))
          throw Error('Layout')
        if (check === checks[0]) {
          const image = await page.screenshot({ type: 'jpeg', quality: 72, animations: 'disabled' })
          if (image.byteLength <= 150000) frames.push(image.toString('base64'))
        }
        if (width === 390) observed.push({ key: check.key, observed: text })
      }
    }
    return {
      digest: createHash('sha256').update(html).digest('hex'),
      checks: observed,
      frames: frames.length === 2 ? frames : undefined,
    }
  } catch (e) {
    if (!finding) throw e
    return { checks: undefined, finding }
  } finally {
    await context.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.BAAG_BROWSER_CONTAINER !== '1') throw Error('Use the isolated browser image')
  process.stdin.setEncoding('utf8')
  let data = ''
  for await (const chunk of process.stdin) data += chunk
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true })
  try {
    console.log(JSON.stringify(await inspectSite(browser, JSON.parse(data))))
  } catch {
    process.exitCode = 1
  } finally {
    await browser.close()
  }
}
