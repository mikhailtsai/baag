// The keeper has the key of Baag, the clone and the right to publish. The team lead and the
// plugin reach it only through this socket: they can run the commands of `baag` and nothing
// else. In the tests of BAAG there is no keeper, and everything runs directly.
import { spawn } from 'node:child_process'
import { chmodSync, chownSync, rmSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { gone, news } from './news.ts'
import type { Lead } from './lead.ts'
import { apart } from './users.ts'

const path = process.env.BAAG_SOCKET ?? '/run/baag/keeper.sock'
export type Question = { args: string[] } | { news: Lead } | { gone: true }
type Reply = { out?: string; code?: number; answer?: unknown; error?: string }

async function answer(q: Question): Promise<unknown> {
  if ('news' in q) return news(q.news)
  if ('gone' in q) return gone()
  throw Error('The keeper does not know this')
}
function reach(q: Question, on: (reply: Reply) => void) {
  return new Promise<void>((done, fail) => {
    const socket = connect(path, () => socket.write(JSON.stringify(q) + '\n'))
    socket.on('error', fail)
    createInterface({ input: socket }).on('line', (line) => on(JSON.parse(line)))
    socket.on('close', () => done())
  })
}
export async function ask<T>(q: Question): Promise<T | undefined> {
  if (!apart) return (await answer(q)) as T | undefined
  let last: Reply | undefined
  await reach(q, (reply) => (last = reply))
  if (!last) throw Error('The keeper of the container gave no answer')
  if (last.error !== undefined) throw Error(last.error)
  return last.answer as T | undefined
}
// Runs a command of `baag` for somebody who must not do it alone.
export async function command(args: string[]) {
  let code: number | undefined
  await reach({ args }, (reply) => {
    if (reply.out) process.stdout.write(reply.out)
    code = reply.code ?? code
  })
  return code ?? 1
}

function serve(socket: Socket) {
  const say = (reply: Reply) => socket.writable && socket.write(JSON.stringify(reply) + '\n')
  socket.on('error', () => {})
  let asked = false
  createInterface({ input: socket }).on('line', (line) => {
    if (asked) return
    asked = true
    let q: Question
    try {
      q = JSON.parse(line)
    } catch {
      return void socket.destroy()
    }
    if (!q || typeof q !== 'object') return void socket.destroy()
    if (!('args' in q))
      return void answer(q)
        .then(
          (answer) => say({ answer }),
          (e: Error) => say({ error: e.message }),
        )
        .finally(() => socket.end())
    const args = Array.isArray(q.args) ? q.args.map(String) : []
    if (args[0] === 'setup') {
      say({ out: 'Only the person sets this up: docker compose exec pi-roam baag setup\n', code: 1 })
      return void socket.end()
    }
    const child = spawn(process.execPath, [join(import.meta.dirname, 'work.ts'), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    for (const stream of [child.stdout, child.stderr])
      stream.setEncoding('utf8').on('data', (out: string) => say({ out }))
    // A command ends with whoever has called it. This side stays open to answer, so the end
    // of the other one is what counts.
    for (const event of ['end', 'close']) socket.on(event, () => child.kill('SIGKILL'))
    child.on('error', (e) => say({ out: e.message + '\n' }))
    child.on('close', (code) => {
      say({ code: code ?? 1 })
      socket.end()
    })
  })
}
export function listen(group: number) {
  rmSync(path, { force: true })
  const server = createServer({ allowHalfOpen: true }, serve)
  server.listen(path, () => {
    chownSync(path, 0, group)
    chmodSync(path, 0o660)
  })
}
