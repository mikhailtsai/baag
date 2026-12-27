import { claimServer } from './process-lock.ts'
import { readVersions } from './version.ts'
import { readFileSync } from 'node:fs'
import { createServer as https } from 'node:https'
import { createServer as http } from 'node:http'
import { createSecureContext } from 'node:tls'
import { studioOrigin } from './origin.ts'
import { purge } from './lifecycle.ts'
import { Store } from './store.ts'
import { createApp } from './app.ts'
const origin = process.env.BAAG_ORIGIN ?? 'http://localhost:7410'
process.umask(0o077)
const url = studioOrigin(origin)
const file = process.env.BAAG_FILE ?? '.data/baag.sqlite'
if (
  (process.env.BAAG_TLS_CERT || process.env.BAAG_TLS_KEY) &&
  (url.protocol !== 'https:' || url.hostname === 'localhost')
)
  throw Error('Use a private HTTPS DNS origin with TLS credentials')
// Whatever can be wrong with the settings is found before the database is opened.
const tls =
  url.protocol === 'https:'
    ? {
        cert: readFileSync(process.env.BAAG_TLS_CERT!),
        key: readFileSync(process.env.BAAG_TLS_KEY!),
        minVersion: 'TLSv1.2' as const,
      }
    : undefined
if (tls) createSecureContext(tls)
const releaseLock = claimServer(file)
const store = new Store(file)
const app = createApp(store, origin, process.env.BAAG_LOCAL_PASSWORD === '1')
const server = tls ? https(tls, app) : http(app)
store.run("UPDATE evaluations SET status='interrupted' WHERE status='pending'")
purge(store, Date.now())
const cleanup = setInterval(() => purge(store, Date.now()), 3600000)
cleanup.unref()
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
      store.db.close()
      releaseLock()
    }),
  )
