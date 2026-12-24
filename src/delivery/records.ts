import { z } from 'zod'
import { evaluate, id, uid, ensure, equal } from '../graph.ts'
import { releaseGraph, type Agent, type Project } from '../workflow.ts'
import type { Store } from '../store.ts'
import { built } from '../acceptance.ts'
import { live } from './installation.ts'

export const recordCommand = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('book'),
      rule: id,
      starts: z.number().int().positive(),
      revision: z.number().int().positive(),
    })
    .strict(),
  z.object({ op: z.literal('quote'), booking: id }).strict(),
  z.object({ op: z.literal('confirm'), booking: id, quote: id }).strict(),
])
type RecordCommand = z.infer<typeof recordCommand>
type Outcome = {
  rule: string
  row: string
  text: string
  credit: number
  release: number
  revision: number
  digest: string
}
type Booking = { id: string; rule: string; starts: number; result: string | null }
function rules(store: Store, p: Project, now: number) {
  const { ref, revision } = live(store, p, now)
  ensure(ref.interactive, 'Local rules are required', 409)
  return {
    ref,
    revision,
    tables: built(releaseGraph(p, ref.release)).flatMap((n) =>
      n.table?.cancellation
        ? [{ rule: n.id, title: n.title, rows: n.table.rows, creditRow: n.table.cancellation.creditRow }]
        : [],
    ),
  }
}
export function records(store: Store, p: Project, a: Agent, now: number) {
  const { ref, revision, tables } = rules(store, p, now)
  const items = store.all<Booking>(
    'SELECT id,rule,starts,result FROM reservations WHERE project=? AND user=? ORDER BY created DESC,rowid DESC LIMIT 100',
    p.id,
    a.user,
  )
  const balance = store.get<{ n: number }>(
    "SELECT coalesce(sum(json_extract(result,'$.credit')),0) n FROM reservations WHERE project=? AND user=?",
    p.id,
    a.user,
  )!.n
  return {
    release: ref.release,
    revision,
    balance,
    tables: tables.map(({ rule, title }) => ({ rule, title })),
    items: items.map(({ result, ...item }) => ({
      ...item,
      result: result ? (JSON.parse(result) as Outcome) : null,
    })),
  }
}
// Both the rule and time are resolved on the server. A quote never mutates
// a balance. The conditional row update is the sole ledger entry.
export function recordAction(store: Store, p: Project, a: Agent, c: RecordCommand, now: number) {
  store.active(p.id)
  ensure(a.channel === 'web' && a.role !== 'viewer', 'Read only', 403)
  const { ref, revision, tables } = rules(store, p, now)
  if (c.op === 'book') {
    ensure(
      revision === c.revision && tables.some((t) => t.rule === c.rule),
      'Refresh the installation status',
      409,
    )
    ensure(c.starts > now && c.starts <= now + 366 * 86400000, 'Choose a future time within one year')
    const id = uid()
    store.run(
      'INSERT INTO reservations VALUES(?,?,?,?,?,NULL,?)',
      id,
      p.id,
      a.user,
      c.rule,
      c.starts,
      now,
    )
    return { id }
  }
  const b = store.get<Booking>(
    'SELECT id,rule,starts,result FROM reservations WHERE project=? AND user=? AND id=?',
    p.id,
    a.user,
    c.booking,
  )
  ensure(b, 'Booking not found', 404)
  if (b.result) return { final: JSON.parse(b.result) as Outcome }
  const rule = tables.find((t) => t.rule === b.rule)
  ensure(rule, 'Rule unavailable in this version', 409)
  ensure(now < b.starts, 'This event has started', 409)
  const matches = evaluate(rule.rows, (b.starts - now) / 60000)
  ensure(matches.length === 1, 'The decision is ambiguous', 409)
  const row = matches[0]
  const terms: Outcome = {
    rule: b.rule,
    row: row.id,
    text: row.result,
    credit: Number(row.id === rule.creditRow),
    release: ref.release,
    revision,
    digest: ref.digest,
  }
  if (c.op === 'quote') {
    const quote = uid(),
      expires = Math.min(now + 300000, b.starts)
    store.run('DELETE FROM quotes WHERE expires<=?', now)
    store.run(
      'INSERT INTO quotes VALUES(?,?,?,?,?,?)',
      quote,
      p.id,
      a.user,
      b.id,
      expires,
      JSON.stringify(terms),
    )
    return { quote, terms, expires }
  }
  const q = store.get<{ body: string; expires: number }>(
    'SELECT body,expires FROM quotes WHERE project=? AND user=? AND booking=? AND id=?',
    p.id,
    a.user,
    b.id,
    c.quote,
  )
  ensure(
    q && q.expires > now && equal(JSON.parse(q.body), terms),
    'Terms changed. Check them again.',
    409,
  )
  ensure(
    store.run(
      'UPDATE reservations SET result=? WHERE id=? AND result IS NULL',
      JSON.stringify({ ...terms, time: now }),
      b.id,
    ).changes === 1,
    'Refresh and verify the project name',
    409,
  )
  store.run('DELETE FROM quotes WHERE booking=?', b.id)
  return { final: terms }
}
