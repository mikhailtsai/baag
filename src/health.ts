import { readFileSync } from 'node:fs'
import { get as https } from 'node:https'
import { get as http } from 'node:http'

const url = new URL(process.env.BAAG_ORIGIN ?? 'http://localhost:7410')
const options = {
  hostname: '127.0.0.1',
  port: Number(process.env.PORT ?? 7410),
  path: '/api/health',
  headers: { host: url.host },
}
const status = (r: { statusCode?: number }) => process.exit(r.statusCode === 200 ? 0 : 1)
if (url.protocol === 'https:')
  https(
    {
      ...options,
      servername: url.hostname,
      ca: readFileSync(process.env.BAAG_TLS_CERT!),
      allowPartialTrustChain: true,
    },
    status,
  )
else http(options, status)
