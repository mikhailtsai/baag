import assert from 'node:assert/strict'
import test from 'node:test'
import { accept, allow, backlog, carryOver, connectionLimits, distrust, report } from '../src/progress.ts'
import { studio } from '../src/studio.ts'
import { action, apply, initialize, publish, ref, type Agent, type Project } from '../src/workflow.ts'

// Rule BK1 against a plain list of everything that ever happened. The list knows
// what a restored copy forgets, so it shows any way to confirm one's own work.
const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
const names = ['a', 'b', 'c']
const worker = (label: string): Agent => ({
  user: 'u',
  name: 'Owner',
  role: 'viewer',
  channel: 'mcp',
  works: true,
  connection: label,
  label,
})
// The same numbers for the same seed.
function chance(seed: number) {
  let s = seed
  return (n: number) => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % n
  }
}
const items = ['refund', 'other']
const item = (id: string, text: string, later: boolean) => ({
  id,
  kind: 'object',
  title: id,
  text,
  links: [],
  context: '',
  source: '',
  ...(later ? { later: true } : {}),
})

type Said = { by: string; item: string; result: string; version: string; text: string; time: number }
test('no sequence of reports, releases and restores confirms the work of its author', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const limits = { ...connectionLimits }
  t.after(() => Object.assign(connectionLimits, limits))
  // So that earlier reports are also dropped on the way.
  connectionLimits.items = 4
  let confirmed = 0
  let own = 0
  let refused = 0
  for (let seed = 1; seed <= 400; seed++) {
    const next = chance(seed)
    const tick = () => {
      t.mock.timers.tick(1 + next(3))
      return Date.now()
    }
    let p: Project = initialize('P', studio(), owner, 'en')
    const texts = new Map(items.map((id) => [id, { text: 'one', later: false, there: true }]))
    const release = () => {
      const first = !p.releases.length
      if (!first) apply(p, action.parse({ op: 'branch', name: 'N', base: p.releases.length }), owner)
      const b = p.branches.at(-1)!
      const wanted = items.filter((id) => texts.get(id)!.there)
      apply(
        p,
        action.parse({
          op: 'save',
          branch: ref(b),
          items: wanted.map((id) => item(id + '-x', texts.get(id)!.text, texts.get(id)!.later)),
          remove: items
            .filter(
              (id) => !texts.get(id)!.there && b.versions.at(-1)!.graph.some((n) => n.id === id + '-x'),
            )
            .map((id) => id + '-x'),
          note: 'n',
        }),
        owner,
      )
      apply(
        p,
        action.parse({ op: 'build', name: 'V', base: p.releases.length, branches: [ref(b)] }),
        owner,
      )
      publish(p, p.candidates.at(-1)!, owner, 'i', tick())
    }
    release()
    // The whole truth, also about what a copy does not know.
    const worked = new Set<string>()
    const said: Said[] = []
    const stolen = new Map<string, number>()
    const allowed = new Map<string, number>()
    let restored = 0
    let copy: { p: Project; worked: Set<string>; stolen: Map<string, number> } | undefined
    for (let i = 0; i < 30; i++) {
      const by = names[next(names.length)]
      const id = items[next(items.length)]
      const now = tick()
      const version = 'v' + next(3)
      const what = next(12)
      try {
        if (what < 4) {
          const state = ['planned', 'working', 'waiting', 'done', 'dropped'][next(5)]
          const named = next(4) ? [id] : items
          accept(
            p,
            report.parse({
              op: 'tasks',
              release: p.releases.length,
              tasks: [
                {
                  number: by + next(2),
                  title: 'T',
                  items: named.map((n) => n + '-x'),
                  state,
                  ...(state === 'waiting' ? { reason: 'r' } : {}),
                  ...(state === 'done' ? { version } : {}),
                },
              ],
            }),
            worker(by),
            now,
          )
          for (const n of named) worked.add(by + n)
        } else if (what < 8) {
          const result = ['matches', 'matches', 'matches', 'differs', 'gone', 'unknown'][next(6)]
          accept(
            p,
            report.parse({
              op: 'observe',
              at: { release: p.releases.length },
              version,
              items: [{ item: id + '-x', result, ...(result === 'differs' ? { note: 'n' } : {}) }],
            }),
            worker(by),
          )
          said.push({ by, item: id, result, version, text: texts.get(id)!.text, time: now })
        } else if (what === 8) {
          const text = texts.get(id)!
          // While it is away nothing about it can change.
          const kind = text.there ? next(3) : 1
          if (kind === 0) text.text = text.text === 'one' ? 'two' : 'one'
          else if (kind === 1) text.there = !text.there
          else text.later = !text.later
          release()
        } else if (what === 9 && !next(2)) {
          distrust(p, by, now)
          stolen.set(by, now)
        } else if (what === 10) {
          if (!copy || next(2))
            copy = { p: structuredClone(p), worked: new Set(worked), stolen: new Map(stolen) }
          else {
            // The current studio can be unreadable. Then the copy is all there is.
            const readable = next(2)
            const old = structuredClone(copy.p)
            carryOver(old, readable ? p : undefined, now)
            p = old
            const text = p.candidates.find((c) => c.published === p.releases.length)!.graph
            for (const n of items) {
              const found = text.find((g) => g.id === n + '-x')
              texts.set(n, {
                text: found?.text ?? texts.get(n)!.text,
                later: !!found?.later,
                there: !!found,
              })
            }
            restored = now
            allowed.clear()
            if (!readable) {
              // The owner is told to allow only a connection that lost nothing.
              for (const n of names) {
                const lost =
                  items.some((x) => worked.has(n + x) && !copy!.worked.has(n + x)) ||
                  stolen.get(n) !== copy.stolen.get(n)
                if (lost) allowed.set(n, Infinity)
              }
            }
          }
        } else if (what === 11 && restored && allowed.get(by) !== Infinity) {
          allow(p, by, now)
          allowed.set(by, now)
        }
      } catch (e) {
        // A report about something that is not wanted now is refused.
        assert.ok([404, 409, 413].includes((e as { status: number }).status), String(e))
        refused++
      }
      const list = backlog(p, Date.now()).obligations
      for (const id of items) {
        const state = list.find((o) => o.id === id + '-x')?.state
        if (state === 'own') own++
        if (state !== 'confirmed') continue
        confirmed++
        const honest = said.some(
          (o) =>
            o.item === id &&
            o.result === 'matches' &&
            o.text === texts.get(id)!.text &&
            !worked.has(o.by + id) &&
            o.time > (stolen.get(o.by) ?? 0) &&
            (!restored || o.time > (allowed.get(o.by) ?? Infinity)),
        )
        assert.ok(honest, `seed ${seed}, step ${i}: ${id} is confirmed by its author`)
      }
    }
  }
  // The sequences have to reach the interesting states at all.
  assert.ok(confirmed > 500 && own > 500 && refused > 100, [confirmed, own, refused].join())
})
