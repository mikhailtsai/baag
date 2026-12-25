import type { Request, Response } from 'express'
import type { Readable } from 'node:stream'
import { setTimeout as rest } from 'node:timers/promises'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { ensure, Problem } from './graph.ts'
import { maxRequestBytes } from './limits.ts'

// What may be open at the same time: requests, bytes that came with them, and versions
// that are sent as a file. Anybody can make many keys, so a person has a limit too.
export const places = {
  connection: { requests: 50, bytes: 4 * 2 ** 20, files: 2 },
  person: { requests: 100, bytes: 8 * 2 ** 20, files: 2 },
  studio: { requests: 400, bytes: 32 * 2 ** 20, files: 8 },
  // Whoever sends or reads more slowly is cut off.
  sending: 30000,
  reading: 120000,
}
type Held = { requests: number; bytes: number; files: number }
export type Sender = { person: string; connection: string }
type Answer = () => Promise<void>

// Requests of keys wait for each other. The studio does one thing at a time, so a
// hundred of them at once would keep everybody else waiting until the last one is
// done. People take turns with their keys, and so do the connections of one person.
// After each request the studio is free for as long as the request took. Whoever works
// in it comes in between.
export function turns(pause: (ms: number) => Promise<unknown> = rest) {
  const waiting = new Map<string, Map<string, Answer[]>>()
  const held = new Map<string, Held>()
  let busy = false
  // Whoever is first goes to the end of the line.
  function take() {
    const [person, connections] = waiting.entries().next().value!
    const [connection, requests] = connections.entries().next().value!
    waiting.delete(person)
    connections.delete(connection)
    const request = requests.shift()!
    if (requests.length) connections.set(connection, requests)
    if (connections.size) waiting.set(person, connections)
    return request
  }
  async function work() {
    busy = true
    while (waiting.size) {
      const start = performance.now()
      await take()()
      await pause(Math.min(performance.now() - start, 1000))
    }
    busy = false
  }
  return {
    // Before anything else of the request is read. The place is free again when it was
    // answered or whoever sent it has left. What comes with it is counted as it comes.
    enter({ person, connection }: Sender, res: Response, file = false) {
      const levels = [
        ['connection ' + connection, places.connection],
        ['person ' + person, places.person],
        ['studio', places.studio],
      ] as const
      const mine: Held = { requests: 0, bytes: 0, files: 0 }
      let open = true
      const count = (more: Partial<Held>) => {
        ensure(open, 'Invalid request body')
        const all = Object.entries(more) as [keyof Held, number][]
        for (const [name, most] of levels)
          for (const [what, n] of all)
            ensure(
              (held.get(name)?.[what] ?? 0) + n <= most[what],
              'Too many requests are waiting. Send the next one after an answer.',
              429,
            )
        for (const [name] of levels) {
          const now = held.get(name) ?? { requests: 0, bytes: 0, files: 0 }
          for (const [what, n] of all) now[what] += n
          held.set(name, now)
        }
        for (const [what, n] of all) mine[what] += n
      }
      count({ requests: 1, files: file ? 1 : 0 })
      res.once('close', () => {
        open = false
        for (const [name] of levels) {
          const now = held.get(name)!
          for (const what of ['requests', 'bytes', 'files'] as const) now[what] -= mine[what]
          if (!now.requests) held.delete(name)
        }
      })
      return (bytes: number) => count({ bytes })
    },
    // An answer that waits for another service holds up nobody.
    turn: ({ person, connection }: Sender, res: Response, answer: () => unknown) =>
      new Promise<void>((done, failed) => {
        if (res.destroyed) return done()
        const request = async () => {
          res.off('close', leave)
          const sent = new Promise((ok) => res.once('close', ok))
          const answered = Promise.resolve().then(answer)
          answered.then(() => done(), failed)
          await Promise.race([sent, rest(50)])
        }
        const connections = waiting.get(person) ?? new Map<string, Answer[]>()
        const requests = connections.get(connection) ?? []
        const leave = () => {
          requests.splice(requests.indexOf(request), 1)
          if (!requests.length) connections.delete(connection)
          if (!connections.size) waiting.delete(person)
          done()
        }
        res.once('close', leave)
        requests.push(request)
        connections.set(connection, requests)
        waiting.set(person, connections)
        if (!busy) void work()
      }),
  }
}

const packed: Record<string, () => NodeJS.ReadWriteStream> = {
  gzip: createGunzip,
  deflate: createInflate,
  br: createBrotliDecompress,
}
// The body of a request, refused as soon as it is too much.
export function receive(req: Request, count: (bytes: number) => void) {
  return new Promise<string>((done, failed) => {
    const parts: Buffer[] = []
    let size = 0
    let from: Readable = req
    const end = (e?: unknown) => {
      clearTimeout(late)
      from.off('data', add)
      req.off('close', left)
      if (!e) return done(Buffer.concat(parts).toString())
      parts.length = 0
      // What still comes is thrown away, so that the answer arrives.
      req.unpipe()
      req.resume()
      failed(e)
    }
    const left = () => end(new Problem('Invalid request body'))
    const late = setTimeout(() => {
      req.res!.set('Connection', 'close')
      end(new Problem('The request took too long to arrive', 408))
    }, places.sending)
    const add = (part: Buffer) => {
      try {
        size += part.length
        ensure(size <= maxRequestBytes, 'Request too large', 413)
        count(part.length)
        parts.push(part)
      } catch (e) {
        end(e)
      }
    }
    if (Number(req.get('Content-Length')) > maxRequestBytes)
      return end(new Problem('Request too large', 413))
    const encoding = req.get('Content-Encoding') ?? 'identity'
    if (encoding !== 'identity') {
      if (!Object.hasOwn(packed, encoding)) return end(new Problem('Unknown content encoding', 415))
      from = req.pipe(packed[encoding]()) as unknown as Readable
      from.on('error', left)
      req.on('close', () => req.complete || left())
    } else req.on('close', left)
    from.on('data', add)
    from.on('end', () => end())
  })
}
