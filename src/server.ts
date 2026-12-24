import { claimServer } from './process-lock.ts'
import { maintainAutomation } from './delivery/automation.ts'
import { readVersions } from './delivery/version.ts'
import { readFileSync } from 'node:fs'
import { createServer as https } from 'node:https'
import { createServer as http } from 'node:http'
import { studioOrigin } from './origin.ts'
import { purge } from './lifecycle.ts'
import { maintainSites } from './delivery/installation.ts'
import { Store } from './store.ts'
import { createApp } from './app.ts'
const origin = process.env.BAAG_ORIGIN ?? 'http://localhost:7410'
process.umask(0o077)
const url = studioOrigin(origin)
const file = process.env.BAAG_FILE ?? '.data/baag.sqlite'
const releaseLock = claimServer(file)
const store = new Store(file)
if (
  (process.env.BAAG_TLS_CERT || process.env.BAAG_TLS_KEY) &&
  (url.protocol !== 'https:' || url.hostname === 'localhost')
)
  throw Error('Use a private HTTPS DNS origin with TLS credentials')
const app = createApp(store, origin, process.env.BAAG_LOCAL_PASSWORD === '1')
const server =
  url.protocol === 'https:'
    ? https(
        {
          cert: readFileSync(process.env.BAAG_TLS_CERT!),
          key: readFileSync(process.env.BAAG_TLS_KEY!),
          minVersion: 'TLSv1.2',
        },
        app,
      )
    : http(app)
store.run("UPDATE evaluations SET status='interrupted' WHERE status='pending'")
purge(store, Date.now())
const cleanup = setInterval(() => purge(store, Date.now()), 3600000)
cleanup.unref()
maintainSites(store, Date.now())
const maintain = () => {
  const now = Date.now()
  maintainSites(store, now)
  maintainAutomation(store, now)
}
maintainAutomation(store, Date.now())
const sweep = setInterval(maintain, 3000)
sweep.unref()
let reading = false
const versions = setInterval(async () => {
  if (reading) return
  reading = true
  await readVersions(store).catch(() => console.error('Reading a version address failed'))
  reading = false
}, 5000)
versions.unref()
server.listen(Number(process.env.PORT || 7410), process.env.BAAG_BIND ?? '127.0.0.1', () =>
  console.log('BAAG · ' + origin),
)
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () =>
    server.close(() => {
      clearInterval(versions)
      clearInterval(cleanup)
      clearInterval(sweep)
      store.db.close()
      releaseLock()
    }),
  )
