import { purge } from './lifecycle.ts'
import { maintainSites } from './delivery/installation.ts'
import { Store } from './store.ts'
import { createApp } from './app.ts'
const origin = process.env.BAAG_ORIGIN ?? 'http://localhost:7410'
const store = new Store(process.env.BAAG_FILE ?? '.data/baag.sqlite')
store.run("UPDATE evaluations SET status='interrupted' WHERE status='pending'")
purge(store, Date.now())
const cleanup = setInterval(() => purge(store, Date.now()), 3600000)
cleanup.unref()
maintainSites(store, Date.now())
const sweep = setInterval(() => maintainSites(store, Date.now()), 5000)
sweep.unref()
const server = createApp(store, origin, process.env.BAAG_LOCAL_PASSWORD === '1').listen(
  Number(process.env.PORT || 7410),
  process.env.BAAG_BIND ?? '127.0.0.1',
  () => console.log('BAAG · ' + origin),
)
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () =>
    server.close(() => {
      clearInterval(cleanup)
      clearInterval(sweep)
      store.db.close()
    }),
  )
