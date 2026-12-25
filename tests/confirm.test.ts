import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'
import {
  accept,
  allow,
  backlog,
  carryOver,
  connectionLimits,
  contain,
  distrust,
  report,
} from '../src/progress.ts'
import { productStates } from '../src/product.ts'
import { studio } from '../src/studio.ts'
import {
  action,
  apply,
  initialize,
  publish,
  ref,
  releaseGraph,
  type Agent,
  type Project,
} from '../src/workflow.ts'

// Rule BK1 against its own table and a plain list of everything that ever happened.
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
const items = ['one-x', 'two-x']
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

// The table itself, as the owner reads it.
type Values = Record<string, string>
const { items: spec } = JSON.parse(readFileSync('spec/proposals/r8.json', 'utf8'))
const { facts, rows } = spec.find((n: { id: string }) => n.id === 'BK1').conditions as {
  facts: { id: string; values: string[] }[]
  rows: { when: Record<string, string[]>; result: string }[]
}
const [[nothing, matching, differing], [another, author], [none, unfinished, ready]] = facts.map(
  (f) => f.values,
)
const decide = (values: Values) => {
  const found = rows.filter((r) => Object.entries(r.when).every(([f, v]) => v.includes(values[f])))
  assert.equal(found.length, 1, JSON.stringify(values))
  return found[0].result
}
const called: Record<string, string> = {
  'Works differently': 'differs',
  Confirmed: 'confirmed',
  'Checked only by its author': 'own',
  'Not planned by anyone': 'free',
  'In work': 'open',
  'Reported done': 'done',
}

// Everything that ever happened, in the order in which it happened.
type Work = {
  kind: 'work'
  by: string
  number: string
  items: string[]
  state: string
  version: string
  release: number
}
type Said = {
  kind: 'said'
  by: string
  item: string
  result: string
  version: string
  release: number
}
type Entry = (Work | Said) & { n: number }
type History = {
  entries: Entry[]
  // The text of each item in each release, and which ones were planned.
  texts: Map<string, string>[]
  planned: Set<string>[]
  compromised: Map<string, number>
}
// The rule in the words of the specification. It is written for reading, not for speed,
// and knows nothing about how BAAG stores reports.
function expected(h: History, item: string, counts: (by: string, n: number) => boolean) {
  const release = h.texts.length
  const text = (r: number) => h.texts[r - 1].get(item)
  const current = text(release)
  const work = h.entries.filter((e) => e.kind === 'work') as (Work & { n: number })[]
  const said = h.entries.filter((e) => e.kind === 'said' && e.item === item) as (Said & { n: number })[]
  const honest = (by: string, n: number) => n > (h.compromised.get(by) ?? -1)
  const gone = Math.max(
    -1,
    ...said
      .filter((s) => s.result === 'gone' && honest(s.by, s.n) && counts(s.by, s.n))
      // Withdrawn while the item was away.
      .filter(
        (s) =>
          !said.some(
            (u) =>
              u.result === 'unknown' &&
              u.by === s.by &&
              u.n > s.n &&
              (!text(u.release) || h.planned[u.release - 1].has(item)),
          ),
      )
      .map((s) => s.n),
  )
  const isAuthor = (by: string) => work.some((w) => w.by === by && w.items.includes(item))
  const done = work.filter((w) => w.state === 'done' && w.items.includes(item))
  const last = done.at(-1)
  const reported = (version: string) => done.findLast((w) => w.version === version)?.n
  // About this text, and not withdrawn since by the one who said it.
  const valid = said.filter(
    (s) =>
      s.n > gone &&
      ['matches', 'differs'].includes(s.result) &&
      text(s.release) === current &&
      !said.some(
        (u) => u.result === 'unknown' && u.by === s.by && u.n > s.n && text(u.release) === current,
      ),
  )
  const matches = valid.filter((s) => s.result === 'matches' && honest(s.by, s.n) && counts(s.by, s.n))
  const checks = matches.filter((m) => !isAuthor(m.by))
  const differences = valid.filter(
    (d) =>
      d.result === 'differs' &&
      honest(d.by, d.n) &&
      !valid.some(
        (m) => m.result === 'matches' && m.by === d.by && m.n > d.n && (m.version === d.version || !last),
      ),
  )
  // Another connection ends a difference only with a newer version, never with a match in
  // the same one.
  const ended = (d: Said & { n: number }) =>
    checks.some((m) => {
      const then = reported(d.version)
      const newer = reported(m.version)
      if (newer === undefined) return false
      return then === undefined ? m.n > d.n && newer > d.n : newer > then
    })
  const about = matches.filter(
    (m) =>
      (!last || (m.release === last.release && m.version === last.version)) &&
      !differences.some((d) => {
        const then = reported(d.version)
        const before = then !== undefined && d.version !== last!.version && then < last!.n
        return d.n > m.n && !before
      }),
  )
  const latest = new Map(work.map((w) => [w.number, w]))
  const covering = [...latest.values()].filter(
    (w) =>
      w.items.includes(item) &&
      w.state !== 'dropped' &&
      w.n > gone &&
      text(w.release) === current &&
      // A task about something planned was about taking it out.
      !h.planned[w.release - 1].has(item),
  )
  return decide({
    said: differences.some((d) => !ended(d)) ? differing : about.length ? matching : nothing,
    by: about.some((m) => !isAuthor(m.by)) ? another : author,
    task: !covering.length ? none : covering.some((w) => w.state !== 'done') ? unfinished : ready,
  })
}

function play(
  t: TestContext,
  forgets: boolean,
  check: (state: string | undefined, wanted: string | undefined, at: string) => void,
  gone: (state: string | undefined, at: string) => void = () => {},
) {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  let refused = 0
  for (let seed = 1; seed <= 400; seed++) {
    const next = chance(seed)
    // Forgetting changes nothing else about the sequence.
    const often = chance(-seed)
    let n = 0
    const tick = () => {
      t.mock.timers.tick(1)
      return ++n
    }
    let p: Project = initialize('P', studio(), owner, 'en')
    let h: History = { entries: [], texts: [], planned: [], compromised: new Map() }
    const now = new Map(items.map((id) => [id, { text: 'one', later: false, there: true }]))
    const release = () => {
      if (p.releases.length)
        apply(p, action.parse({ op: 'branch', name: 'N', base: p.releases.length }), owner)
      const b = p.branches.at(-1)!
      const { graph } = b.versions.at(-1)!
      apply(
        p,
        action.parse({
          op: 'save',
          branch: ref(b),
          items: items
            .filter((id) => now.get(id)!.there)
            .map((id) => item(id, now.get(id)!.text, now.get(id)!.later)),
          remove: items.filter((id) => !now.get(id)!.there && graph.some((g) => g.id === id)),
          note: 'n',
        }),
        owner,
      )
      apply(
        p,
        action.parse({ op: 'build', name: 'V', base: p.releases.length, branches: [ref(b)] }),
        owner,
      )
      tick()
      publish(p, p.candidates.at(-1)!, owner, 'i', Date.now())
      const there = items.filter((id) => now.get(id)!.there)
      h.texts.push(new Map(there.map((id) => [id, now.get(id)!.text])))
      h.planned.push(new Set(there.filter((id) => now.get(id)!.later)))
    }
    release()
    let restored = -1
    let allowed = new Map<string, number>()
    let copy: { p: Project; h: History; now: typeof now } | undefined
    for (let i = 0; i < 40; i++) {
      const by = names[next(names.length)]
      const id = items[next(items.length)]
      const version = 'v' + next(3)
      const what = next(14)
      const base = { by, version, release: p.releases.length }
      const time = tick()
      // A refused report is not saved.
      const saved = what < 10 ? structuredClone(p) : p
      try {
        if (what < 4) {
          const state = ['planned', 'working', 'dropped', 'done', 'done', 'done'][next(6)]
          const named = next(4) ? [id] : items
          const number = by + next(2)
          const about = { number, items: named, state }
          accept(
            p,
            report.parse({
              op: 'tasks',
              release: base.release,
              tasks: [{ ...about, title: 'T', ...(state === 'done' ? { version } : {}) }],
            }),
            worker(by),
            Date.now(),
          )
          h.entries.push({ kind: 'work', n: time, ...base, ...about })
        } else if (what < 10) {
          const result = ['matches', 'matches', 'matches', 'differs', 'gone', 'unknown'][next(6)]
          accept(
            p,
            report.parse({
              op: 'observe',
              at: { release: base.release },
              version,
              items: [{ item: id, result, ...(result === 'differs' ? { note: 'n' } : {}) }],
            }),
            worker(by),
          )
          h.entries.push({ kind: 'said', n: time, ...base, item: id, result })
        } else if (what === 10) {
          const text = now.get(id)!
          // While it is away nothing about it can change.
          const kind = text.there ? next(3) : 1
          if (kind === 0) text.text = text.text === 'one' ? 'two' : 'one'
          else if (kind === 1) text.there = !text.there
          else text.later = !text.later
          release()
        } else if (what === 11 && !next(3)) {
          distrust(p, by)
          h.compromised.set(by, time)
        } else if (what === 12) {
          if (!copy || next(2)) copy = structuredClone({ p, h, now })
          else {
            const old = structuredClone(copy)
            carryOver(old.p, p, Date.now())
            // Who worked on what, and who was compromised, comes from the studio.
            for (const e of h.entries)
              if (e.kind === 'work' && !old.h.entries.some((o) => o.n === e.n))
                old.h.entries.push({ ...e, state: 'dropped', number: 'lost' + e.n, release: 1 })
            for (const [who, when] of h.compromised) old.h.compromised.set(who, when)
            p = old.p
            h = old.h
            for (const [key, value] of old.now) now.set(key, value)
            restored = time
            allowed = new Map()
          }
        } else if (what === 13 && restored >= 0) {
          allow(p, by)
          allowed.set(by, time)
        }
      } catch (e) {
        // A report about something that is not wanted now is refused.
        assert.ok([404, 409].includes((e as { status: number }).status), String(e))
        refused++
        p = saved
      }
      if (forgets && !often(4)) {
        // As in the moment when the connection has reached its limit.
        const { bytes } = connectionLimits
        connectionLimits.bytes = -1
        assert.throws(() => contain(p, by), /as much as BAAG keeps/)
        connectionLimits.bytes = bytes
      }
      const list = backlog(p, Date.now()).obligations
      const graph = releaseGraph(p)
      for (const id of items) {
        const at = `seed ${seed}, step ${i}, ${id}`
        const state = list.find((o) => o.id === id)?.state
        if (!h.texts.at(-1)!.has(id) || h.planned.at(-1)!.has(id)) {
          gone(state, at)
          continue
        }
        const wanted = expected(h, id, (by, n) => restored < 0 || n > (allowed.get(by) ?? Infinity))
        check(state, called[wanted], at)
        // Whoever asks about the product gets the same answer.
        const shown = productStates(p, graph).get(id)?.state
        assert.equal(shown === 'differs', state === 'differs', at + ' ' + shown)
        if (state === 'confirmed') assert.equal(shown, 'matches', at)
      }
    }
  }
  assert.ok(refused > 100, String(refused))
}

test('every obligation has exactly the state that the table of rule BK1 gives it', (t) => {
  const seen: Record<string, number> = {}
  play(t, false, (state, wanted, at) => {
    assert.equal(state, wanted, at)
    seen[state!] = (seen[state!] ?? 0) + 1
  })
  // The sequences have to reach every row at all.
  for (const state of Object.values(called)) assert.ok(seen[state] > 300, JSON.stringify(seen))
})

test('what BAAG forgets near the limit of a connection only calls for another look', (t) => {
  // What left the release, in the same sequences without a limit.
  const left = new Map<string, string | undefined>()
  play(
    t,
    false,
    () => {},
    (state, at) => left.set(at, state),
  )
  t.mock.timers.reset()
  let looks = 0
  play(
    t,
    true,
    (state, wanted, at) => {
      if (state === wanted) return
      looks++
      // A difference that somebody found is never lost, and nothing gets better.
      assert.notEqual(wanted, 'differs', at)
      assert.ok(state !== 'confirmed' && (state !== 'own' || wanted === 'confirmed'), at + ' ' + state)
    },
    (state, at) => assert.equal(state, left.get(at), at),
  )
  assert.ok(looks > 20, String(looks))
})
