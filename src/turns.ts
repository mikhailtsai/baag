import type { Request, Response } from 'express'
import { setTimeout as rest } from 'node:timers/promises'
import { ensure, Problem } from './graph.ts'
import { maxRequestBytes } from './limits.ts'

// What may be open at the same time: requests, bytes that came with them, versions that
// are sent as a file, and bytes of other answers that nobody has read yet. Anybody can
// make many keys, so a person has a limit too.
export const places = {
  connection: { requests: 50, bytes: 4 * 2 ** 20, files: 2, unread: 16 * 2 ** 20 },
  person: { requests: 100, bytes: 8 * 2 ** 20, files: 2, unread: 32 * 2 ** 20 },
  studio: { requests: 400, bytes: 32 * 2 ** 20, files: 8, unread: 128 * 2 ** 20 },
  // Whoever sends or reads more slowly is cut off.
  sending: 30000,
  reading: 120000,
}
type Held = { requests: number; bytes: number; files: number; unread: number }
const none = { requests: 0, bytes: 0, files: 0, unread: 0 }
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
  // An answer that waits for another service holds up nobody.
  const wait = ({ person, connection }: Sender, res: Response, answer: () => Promise<void>) =>
    new Promise<void>((done, failed) => {
      if (res.destroyed) return done()
      const request = async () => {
        res.off('close', leave)
        const sent = new Promise((ok) => res.once('close', ok))
        const answered = answer()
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
    })
  return {
    held: held as ReadonlyMap<string, Readonly<Held>>,
    // Before anything else of the request is read. The place is free again when it was
    // answered or whoever sent it has left. What comes with it is counted as it comes.
    enter({ person, connection }: Sender, res: Response, file = false) {
      // Nobody would give the place back.
      ensure(!res.destroyed && !res.req.socket.destroyed, 'The connection is closed')
      const levels = [
        ['connection ' + connection, places.connection],
        ['person ' + person, places.person],
        ['studio', places.studio],
      ] as const
      const mine: Held = { ...none }
      let open = true
      const add = (more: Partial<Held>) => {
        const all = Object.entries(more) as [keyof Held, number][]
        for (const [name] of levels) {
          const now = held.get(name) ?? { ...none }
          for (const [what, n] of all) now[what] += n
          held.set(name, now)
        }
        for (const [what, n] of all) mine[what] += n
      }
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
        add(more)
      }
      count({ requests: 1, files: file ? 1 : 0 })
      // Of several requests on one socket, Node tells only the first ones that it closed.
      const { socket } = res.req
      const lost = () => {
        res.destroy()
        res.emit('close')
      }
      // Each waiting request listens, and there can be many.
      socket.setMaxListeners(0)
      socket.once('close', lost)
      res.once('close', () => {
        socket.off('close', lost)
        open = false
        for (const [name] of levels) {
          const now = held.get(name)!
          for (const what of Object.keys(mine) as (keyof Held)[]) now[what] -= mine[what]
          if (!now.requests) held.delete(name)
        }
      })
      // The size of an answer is known only when it is there, and refusing it then would
      // hide what the request has done. So the next one is refused before it begins.
      const room = () => {
        for (const [name, most] of levels)
          ensure(
            held.get(name)!.unread < most.unread,
            'Too many answers were not read yet. Read them before you send the next request.',
            429,
          )
      }
      // What was not sent at once stays in memory until it was read.
      const answered = () => {
        if (!open) return
        if (!file) add({ unread: res.writableLength })
        const late = setTimeout(() => res.destroy(), places.reading)
        res.once('close', () => clearTimeout(late))
      }
      return {
        count(bytes: number) {
          try {
            count({ bytes })
          } catch (e) {
            // What came of it is thrown away. If it still counted until the refusal was
            // sent, another request that fits would be refused too.
            if (open) add({ bytes: -mine.bytes })
            throw e
          }
        },
        turn: (answer: () => unknown) =>
          wait({ person, connection }, res, async () => {
            room()
            try {
              await answer()
            } finally {
              answered()
            }
          }),
      }
    },
  }
}
export type Place = ReturnType<ReturnType<typeof turns>['enter']>

// The body of a request, refused as soon as it is too much.
export function receive(req: Request, count: (bytes: number) => void) {
  return new Promise<string>((done, failed) => {
    // One piece of memory. A body can come in millions of parts, and each part that is
    // kept takes a hundred bytes and more.
    let body = Buffer.alloc(0)
    let size = 0
    const end = (e?: unknown) => {
      clearTimeout(late)
      req.off('data', add)
      req.off('end', whole)
      req.off('close', left)
      const text = e ? '' : body.toString('utf8', 0, size)
      body = Buffer.alloc(0)
      if (!e) return done(text)
      // What still comes is thrown away, so that the answer arrives.
      req.resume()
      failed(e)
    }
    const whole = () => end()
    const left = () => end(new Problem('Invalid request body'))
    const late = setTimeout(() => {
      req.res!.set('Connection', 'close')
      end(new Problem('The request took too long to arrive', 408))
    }, places.sending)
    const add = (part: Buffer) => {
      try {
        ensure(size + part.length <= maxRequestBytes, 'Request too large', 413)
        count(part.length)
      } catch (e) {
        return end(e)
      }
      if (size + part.length > body.length) {
        const larger = Buffer.allocUnsafeSlow(
          Math.min(Math.max(size + part.length, body.length * 2), maxRequestBytes),
        )
        body.copy(larger, 0, 0, size)
        body = larger
      }
      part.copy(body, size)
      size += part.length
    }
    if (Number(req.get('Content-Length')) > maxRequestBytes)
      return end(new Problem('Request too large', 413))
    // A few bytes can unpack to gigabytes, and no client of a key packs what it sends.
    if ((req.get('Content-Encoding') ?? 'identity').toLowerCase() !== 'identity')
      return end(new Problem('Send the request body without compression', 415))
    req.on('data', add)
    req.on('end', whole)
    req.on('close', left)
  })
}
