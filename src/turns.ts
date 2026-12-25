import type { Response } from 'express'
import { setTimeout as rest } from 'node:timers/promises'
import { ensure } from './graph.ts'

// What may wait at the same time: requests, and bytes of what was sent with them.
export const places = {
  key: { requests: 100, bytes: 8 * 2 ** 20 },
  studio: { requests: 400, bytes: 32 * 2 ** 20 },
}
// Requests of keys wait for each other. The studio does one thing at a time, so a
// hundred of them at once would keep everybody else waiting until the last one is
// done. The keys take turns, and after each request the studio is free for as long as
// the request took. People who work in it come in between.
export function turns() {
  const waiting = new Map<string, (() => Promise<void>)[]>()
  const held = new Map<string, { requests: number; bytes: number }>()
  const studio = { requests: 0, bytes: 0 }
  let busy = false
  async function work() {
    busy = true
    for (let next; (next = waiting.entries().next().value);) {
      const [key, requests] = next
      waiting.delete(key)
      const start = performance.now()
      const request = requests.shift()
      // This key goes to the end of the line, also if more of its requests come now.
      if (requests.length) waiting.set(key, requests)
      await request?.()
      await rest(Math.min(performance.now() - start, 1000))
    }
    busy = false
  }
  return {
    // Before anything else of the request is read. The place is free again when it was
    // answered or whoever sent it has left.
    enter(key: string, res: Response, bytes = 0) {
      const mine = held.get(key) ?? { requests: 0, bytes: 0 }
      for (const [now, most] of [
        [mine, places.key],
        [studio, places.studio],
      ])
        ensure(
          now.requests < most.requests && now.bytes + bytes <= most.bytes,
          'Too many requests are waiting. Send the next one after an answer.',
          429,
        )
      held.set(key, mine)
      for (const now of [mine, studio]) {
        now.requests++
        now.bytes += bytes
      }
      res.once('close', () => {
        for (const now of [mine, studio]) {
          now.requests--
          now.bytes -= bytes
        }
        if (!mine.requests) held.delete(key)
      })
    },
    // An answer that waits for another service holds up nobody.
    turn: (key: string, res: Response, answer: () => unknown) =>
      new Promise<void>((done, failed) => {
        if (res.destroyed) return done()
        const request = async () => {
          res.off('close', leave)
          const sent = new Promise((ok) => res.once('close', ok))
          const answered = Promise.resolve().then(answer)
          answered.then(() => done(), failed)
          await Promise.race([sent, rest(50)])
        }
        const leave = () => {
          const others = waiting.get(key)?.filter((r) => r !== request)
          if (others?.length) waiting.set(key, others)
          else waiting.delete(key)
          done()
        }
        res.once('close', leave)
        const known = waiting.get(key)
        if (known) known.push(request)
        else waiting.set(key, [request])
        if (!busy) void work()
      }),
  }
}
