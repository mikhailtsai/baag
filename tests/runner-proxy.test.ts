import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type RequestListener } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { control, status } from '../src/delivery/control.ts'
import { connect, identity, work } from '../src/runner/client.ts'
import { createApp } from '../src/app.ts'
import { studioHeader } from '../src/origin.ts'
import { Store } from '../src/store.ts'
import { initialize } from '../src/workflow.ts'
import { uid } from '../src/graph.ts'
import { invite } from './enroll.ts'
import type { Control } from '../src/delivery/protocol.ts'
import { studio } from '../src/studio.ts'

async function listen(handler: RequestListener) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('No port')
  return {
    origin: 'http://localhost:' + address.port,
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}

test('a paired runner outlives proxy answers for a restarting studio and stops on revocation', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-proxy-'))
  const store = new Store(':memory:')
  let proxy = 0
  let app: RequestListener
  const front = await listen((req, res) => {
    if (proxy) res.writeHead(proxy).end('proxy')
    else app(req, res)
  })
  app = createApp(store, front.origin, true)
  const owner = { channel: 'web', role: 'owner', name: 'Test', user: uid() } as const
  const p = initialize('Synthetic', studio(), owner)
  store.save(p)
  const act = (cmd: Control) => store.tx(() => control(store, p, owner, cmd, Date.now()))
  const token = 'builder.' + invite(act, 'builder')
  const start = (paired: boolean) => {
    const child = spawn(
      process.execPath,
      ['src/runner/client.ts', 'local', front.origin + '/?project=' + p.id, 'builder'],
      {
        env: {
          PATH: process.env.PATH,
          BAAG_RUNNER_DIR: dir,
          ...(paired ? { BAAG_RUNNER_PAIRED_ONLY: '1' } : { BAAG_RUNNER_TOKEN: token }),
        },
        stdio: 'pipe',
        timeout: 60000,
      },
    )
    let log = ''
    for (const s of [child.stdout, child.stderr]) s.on('data', (v) => (log += v))
    const closed = once(child, 'close')
    t.after(() => child.kill())
    return {
      child,
      closed,
      async see(pattern: RegExp) {
        for (let i = 0; i < 300 && child.exitCode === null; i++) {
          const found = pattern.exec(log)
          if (found) {
            log = log.slice(found.index + found[0].length)
            return found
          }
          await delay(50)
        }
        throw Error('Runner did not report ' + pattern + ': ' + log)
      },
    }
  }
  t.after(() => {
    front.close()
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const first = start(false)
  const code = (await first.see(/Pairing code (\d{8})/))[1]
  first.child.kill()
  await first.closed
  const runner = store.tx(() => status(store, p, true, Date.now())).runners[0].id
  act({ op: 'admit', runner, code })
  const service = start(true)
  await service.see(/\bidle\b/)
  // Traefik answers 502 or 503 without a pod, 404 without a route. SSO answers 401.
  for (proxy of [502, 404, 401]) await service.see(new RegExp('HTTP ' + proxy + ' from a proxy'))
  proxy = 0
  await service.see(/\bidle\b/)
  act({ op: 'revoke', runner })
  assert.equal((await service.closed)[0], 77)
})

test('a finished result waits for a restarting studio and accepts its refusal', async (t) => {
  const seen: string[] = []
  let refuse = false
  const lease = uid()
  const front = await listen((req, res) => {
    let body = ''
    req.on('data', (v) => (body += v))
    req.on('end', () => {
      const { op } = JSON.parse(body).message
      seen.push(op)
      if (op === 'finish' && refuse) return res.writeHead(403, { [studioHeader]: '1' }).end()
      // One full round of quick retries fails before the studio is back.
      if (op === 'finish' && seen.filter((v) => v === 'finish').length <= 3)
        return res.writeHead(502).end()
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify(
          op === 'start'
            ? {
                status: 'active',
                lease,
                expires: Date.now() + 60000,
                input: { phase: 'design', name: 'Test', area: 'Rules', items: [] },
              }
            : { status: 'received', receipt: 'saved' },
        ),
      )
    })
  })
  t.after(front.close)
  const worker = { machine: uid(), name: 'builder', harness: 'local' as const, version: 'test' }
  const run = () =>
    work(connect(front.origin, uid(), identity()), worker, lease, AbortSignal.timeout(20000))
  await run()
  assert.deepEqual(seen, ['start', 'finish', 'finish', 'finish', 'finish'])
  refuse = true
  seen.length = 0
  await assert.rejects(run())
  assert.deepEqual(seen, ['start', 'finish'])
})
