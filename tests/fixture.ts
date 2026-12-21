import { createServer } from 'node:http'
import { once } from 'node:events'
import { Store } from '../src/store.ts'
import { createApp } from '../src/app.ts'
export async function fixture(password = true) {
  const store = new Store(':memory:')
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('No port')
  const origin = 'http://localhost:' + address.port
  server.on('request', createApp(store, origin, password))
  return {
    origin,
    store,
    close() {
      server.close()
      server.closeAllConnections()
      store.db.close()
    },
  }
}
