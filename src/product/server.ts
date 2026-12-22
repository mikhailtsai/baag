import { createServer } from 'node:http'
import { createServer as secure } from 'node:https'
import { lstatSync, readFileSync, chmodSync, unlinkSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import { once } from 'node:events'
import { connect } from 'node:net'
import { publicAPI, operatorAPI } from './http.ts'
import { claimServer } from '../process-lock.ts'
import { Product } from './store.ts'

process.umask(0o077)
const socket = process.env.BAAG_PRODUCT_SOCKET
const file = process.env.BAAG_PRODUCT_DB
const origin = process.env.BAAG_PRODUCT_ORIGIN
const project = process.env.BAAG_PRODUCT_PROJECT
if (!project || !origin || !socket || !file || !isAbsolute(socket) || !isAbsolute(file))
  throw Error('Configure the product project, origin, socket and database')
for (const path of [socket, file]) {
  const directory = lstatSync(dirname(path))
  if (!directory.isDirectory() || directory.mode & 0o077) throw Error('Use a private product directory')
}
const url = new URL(origin)
const port = Number(process.env.BAAG_PRODUCT_PORT || url.port || 443)
const releaseLock = claimServer(file)
const app = new Product(file, project, origin)
const admin = createServer(operatorAPI(app))
const serve = publicAPI(app)
const web =
  url.protocol === 'https:'
    ? secure(
        {
          key: readFileSync(process.env.BAAG_PRODUCT_KEY!),
          cert: readFileSync(process.env.BAAG_PRODUCT_CERT!),
        },
        serve,
      )
    : createServer(serve)
web.requestTimeout = 10000
web.headersTimeout = 8000
web.maxConnections = 128
const entry = lstatSync(socket, { throwIfNoEntry: false })
if (entry) {
  if (!entry.isSocket()) throw Error('Invalid product socket')
  const peer = connect(socket)
  try {
    await once(peer, 'connect')
    peer.destroy()
    throw Error('Already serving this product')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ECONNREFUSED') throw e
  }
  unlinkSync(socket)
}
admin.listen(socket)
await once(admin, 'listening')
chmodSync(socket, 0o600)
web.listen(port, process.env.BAAG_PRODUCT_BIND || '127.0.0.1')
await once(web, 'listening')
console.log('Product ready', origin, 'instance', app.target.service)
const timer = setInterval(() => app.expire(), 1000)
timer.unref()
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    clearInterval(timer)
    admin.close(() =>
      web.close(() => {
        app.close()
        releaseLock()
      }),
    )
  })
