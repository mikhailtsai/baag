// The keeper has the key of Baag, the clone and the right to publish. The team lead and the
// plugin reach it only through this socket: they can run the commands of `baag` and nothing
// else. In the tests of BAAG there is no keeper, and everything runs directly.
import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { gone, news } from './news.ts'
import type { Lead } from './lead.ts'
import { apart } from './users.ts'

export const path = process.env.BAAG_SOCKET ?? '/run/baag/keeper.sock'
export type Question = { args: string[] } | { news: Lead } | { gone: true }
export type Reply = { out?: string; code?: number; answer?: unknown; error?: string }

export async function answer(q: Question): Promise<unknown> {
  if ('news' in q) return news(q.news)
  if ('gone' in q) return gone()
  throw Error('The keeper does not know this')
}
function reach(q: Question, on: (reply: Reply) => void) {
  return new Promise<void>((done, fail) => {
    const socket = connect(path, () => socket.write(JSON.stringify(q) + '\n'))
    socket.on('error', fail)
    // It repeats an error of the socket, and without a listener that would end the program.
    createInterface({ input: socket })
      .on('error', () => {})
      .on('line', (line) => on(JSON.parse(line)))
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
