import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { publicAPI } from '../product/http.ts'
import { Product } from '../product/store.ts'
import { inspectApplication, checksum } from '../product/contract.ts'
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
async function testProduct(html: string, checks: Website['checks']) {
  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const address = listener.address()
  if (!address || typeof address === 'string') throw Error('Browser listener unavailable')
  const origin = 'http://127.0.0.1:' + address.port
  const project = randomUUID()
  const product = new Product(':memory:', project, origin)
  const close = () => {
    listener.closeAllConnections()
    listener.close()
    product.close()
  }
  try {
    const app = inspectApplication(html, checks)
    const trial = await product.prepare({
      format: 'baag-service-1',
      project,
      run: randomUUID(),
      release: 1,
      digest: checksum(html),
      artifact: html,
      base: null,
      checks: checks.map(({ key, expected }) => ({ key, expected })),
    })
    if (!trial.ticket) throw Error('Missing trial')
    product.switch(trial.ticket)
    product.confirm(trial.ticket)
    listener.on('request', publicAPI(product))
    return { url: origin + '/', app, product, close }
  } catch (e) {
    close()
    throw e
  }
}
export async function inspectSite(browser: Browser, { html, checks, repository, service }: Website) {
  let backend: Awaited<ReturnType<typeof testProduct>> | undefined
  if (service) {
    try {
      backend = await testProduct(html, checks)
    } catch {
      return {
        checks: undefined,
        finding: { key: checks[0].key, width: 1280 as const, reason: 'outcome' as const },
      }
    }
  }
  const pageUrl = backend?.url ?? offlineUrl
  let allowAction = false
  const confirmed: { key: string; result: string; revision: 1 }[] = []
  let operation: { action: string; input: unknown; request: string } | undefined
  const bundle = repository ? JSON.parse(html) : undefined
  const assets = new Map<string, string>()
  if (bundle) {
    for (const f of bundle.web ?? bundle.files)
      if (f.path.startsWith('public/')) assets.set(pageUrl + f.path.slice(7), f.text)
  }

  const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block' })
  const observed: { key: string; observed: string }[] = []
  const frames: string[] = []
  let invalid = false
  let finding: Finding | undefined
  try {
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
    await context.route('**/*', async (route) => {
      const req = route.request()
      if (backend) {
        if (req.url().startsWith(pageUrl) && req.frame() === page.mainFrame()) {
          if (req.method() === 'GET') return route.continue()
          if (allowAction && req.method() === 'POST' && req.url() === pageUrl + 'api/act' && !operation) {
            try {
              operation = req.postDataJSON()
              if (operation) return route.continue()
            } catch {}
          }
        }
        invalid = true
        return route.abort()
      }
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
        route.request().url() === pageUrl &&
        route.request().isNavigationRequest() &&
        route.request().frame() === page.mainFrame()
      )
        await route.fulfill({
          status: 200,
          contentType: 'text/html;charset=utf-8',
          headers: { 'Content-Security-Policy': repository ? sitePolicy : csp },
          body: repository ? assets.get(pageUrl + 'index.html')! : html,
        })
      else {
        invalid = true
        await route.abort()
      }
    })
    for (const width of [1280, 390] as const) {
      await page.setViewportSize({ width, height: 840 })
      for (const check of checks) {
        finding = { key: check.key, width, reason: 'initial' }
        if (backend) {
          await context.clearCookies()
          operation = undefined
        }
        await page.goto(pageUrl, { waitUntil: 'domcontentloaded' })
        const button = page.locator('button[data-case="' + check.key + '"]')
        const output = page.locator('[data-result="' + check.key + '"]')
        if ((await output.textContent())?.trim() || !(await button.innerText()).includes(check.label))
          throw Error('Initial state')
        finding.reason = 'action'
        allowAction = true
        await button.click()
        finding.reason = 'outcome'
        await output.waitFor({ state: 'visible' })
        const text = (await output.textContent())?.trim()
        if (invalid || !text || text !== check.expected || page.url() !== pageUrl)
          throw Error('Browser check failed')
        finding.reason = 'layout'
        if (!(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)))
          throw Error('Layout')
        if (check === checks[0]) {
          const image = await page.screenshot({ type: 'jpeg', quality: 72, animations: 'disabled' })
          if (image.byteLength <= 150000) frames.push(image.toString('base64'))
        }
        if (backend) {
          allowAction = false
          finding.reason = 'outcome'
          const sent = operation as { action: string; input: unknown; request: string } | undefined
          const intended = backend.app.cases[checks.indexOf(check)]
          if (!sent || sent.action !== intended.action || !isDeepStrictEqual(sent.input, intended.input))
            throw Error('Wrong server action')
          const session = (await context.cookies(pageUrl)).find(
            (c) => c.name === 'baag-' + new URL(pageUrl).port,
          )
          if (!session) throw Error('Missing visitor')
          const row = backend.product.db
            .prepare('SELECT result,revision FROM actions WHERE owner=? AND request=?')
            .get(checksum(session.value), sent.request)
          const state = await (await context.request.get(pageUrl + 'api/state')).json()
          if (!row || row.revision !== 1 || row.result !== check.expected || state.revision !== 1)
            throw Error('Missing server receipt')
          if (width === 390) confirmed.push({ key: check.key, revision: 1, result: row.result })
        }
        if (width === 390) observed.push({ key: check.key, observed: text })
      }
    }
    return {
      digest: createHash('sha256').update(html).digest('hex'),
      checks: observed,
      ...(backend ? { service: confirmed } : {}),
      frames: frames.length === 2 ? frames : undefined,
    }
  } catch (e) {
    if (!finding) throw e
    return { checks: undefined, finding }
  } finally {
    backend?.close()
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
