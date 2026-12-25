import type { Response } from 'express'
import { setTimeout as rest } from 'node:timers/promises'

// Requests of keys wait for each other. The studio does one thing at a time, so a
// hundred of them at once would keep everybody else waiting until the last one is
// done. The keys take turns, and after each request the studio is free for as long as
// the request took. People who work in it come in between.
export function turns() {
  const waiting = new Map<string, (() => Promise<void>)[]>()
  let busy = false
  async function work() {
    busy = true
    for (let next; (next = waiting.entries().next().value);) {
      const [key, requests] = next
      waiting.delete(key)
      const start = performance.now()
      await requests.shift()!()
      // This key goes to the end of the line.
      if (requests.length) waiting.set(key, [...requests, ...(waiting.get(key) ?? [])])
      await rest(Math.min(performance.now() - start, 1000))
    }
    busy = false
  }
  // An answer that waits for another service holds up nobody.
  return (key: string, res: Response, answer: () => unknown) =>
    new Promise<void>((done, failed) => {
      const known = waiting.get(key)
      const request = async () => {
        if (res.destroyed) return done()
        const sent = new Promise((ok) => res.once('close', ok))
        const answered = Promise.resolve().then(answer)
        answered.then(() => done(), failed)
        await Promise.race([sent, rest(50)])
      }
      if (known) known.push(request)
      else waiting.set(key, [request])
      if (!busy) void work()
    })
}
