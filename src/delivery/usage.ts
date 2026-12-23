import { z } from 'zod'
import { ensure, title, id } from '../graph.ts'
import type { Store } from '../store.ts'
import { stableJson } from './plan.ts'

// Units are runner starts, never money or the provider's model tokens.
// Operator input is an ordered snapshot, not an increment to a balance.
export const allocation = z
  .object({
    event: id,
    sequence: z.number().int().positive(),
    name: title,
    from: z.number().int().nonnegative(),
    until: z.number().int().positive(),
    included: z.number().int().min(0).max(100000000),
    parallel: z.number().int().min(0).max(10000),
  })
  .strict()
  .refine((v) => v.from < v.until)
type Allocation = z.infer<typeof allocation>
function current(store: Store, pid: string): Allocation | undefined {
  const p = store.get<{ body: string }>(
    'SELECT body FROM allocations WHERE project=? ORDER BY sequence DESC LIMIT 1',
    pid,
  )
  return p && JSON.parse(p.body)
}
export function applyAllocation(store: Store, pid: string, input: unknown, now: number) {
  const policy = allocation.parse(input)
  return store.tx(() => {
    ensure(store.get('SELECT id FROM projects WHERE id=?', pid), 'Project not found', 404)
    store.active(pid)
    const prior = store.get<{ body: string }>(
      'SELECT body FROM allocations WHERE project=? AND event=?',
      pid,
      policy.event,
    )
    const body = stableJson(policy)
    if (prior) {
      ensure(prior.body === body, 'This event was already used', 409)
      return 'duplicate'
    }
    const active = current(store, pid)
    ensure(!active || policy.sequence > active.sequence, 'Outdated event', 409)
    ensure(
      !active || policy.from === active.from || policy.from >= active.until,
      'The periods overlap',
      409,
    )
    ensure(policy.from <= now, 'The period has not started', 409)
    ensure(
      !store.get('SELECT 1 FROM runner_slots WHERE project=?', pid),
      'Wait until the runners are free',
      409,
    )
    store.run('INSERT INTO allocations VALUES(?,?,?,?)', pid, policy.sequence, policy.event, body)
    return 'applied'
  })
}
export function usage(store: Store, pid: string, now: number) {
  const plan = current(store, pid)
  if (!plan) return
  const { used, held } = store.get<{ used: number; held: number }>(
    'SELECT coalesce(sum(used),0) used,coalesce(sum(CASE WHEN expires>? THEN held ELSE 0 END),0) held FROM start_ledger WHERE project=? AND time>=? AND time<?',
    now,
    pid,
    plan.from,
    plan.until,
  )!
  const inUse = store.get<{ n: number }>(
    'SELECT count(*) n FROM runner_slots WHERE project=? AND (started=1 OR expires>?)',
    pid,
    now,
  )!.n
  const remaining = Math.max(0, plan.included - used - held)
  const cause =
    now < plan.from || now >= plan.until
      ? 'periodEnded'
      : !remaining
        ? 'emptyBudget'
        : inUse >= plan.parallel
          ? 'parallelLimit'
          : null
  return {
    name: plan.name,
    from: plan.from,
    until: plan.until,
    included: plan.included,
    parallel: plan.parallel,
    inUse,
    held,
    used,
    remaining,
    cause,
  }
}
export function reserveStarts(
  store: Store,
  pid: string,
  operation: string,
  units: 1 | 2,
  now: number,
  until: number,
) {
  const a = usage(store, pid, now)
  if (a && (a.cause || a.remaining < units || until > a.until)) return false
  store.run('INSERT INTO start_ledger VALUES(?,?,?,?,?,0)', pid, operation, now, until, units)
  return true
}
export function debit(store: Store, pid: string, operation: string, now: number) {
  ensure(
    store.run(
      'UPDATE start_ledger SET held=held-1,used=used+1 WHERE project=? AND operation=? AND held>0 AND expires>?',
      pid,
      operation,
      now,
    ).changes === 1,
    'The reservation expired',
    409,
  )
  const a = usage(store, pid, now)
  if (a)
    for (const threshold of [80, 100])
      if (a.used * 100 >= a.included * threshold) {
        const action = threshold === 80 ? 'quotaWarning' : 'emptyBudget'
        store.run(
          "INSERT INTO delivery_log SELECT ?,?,'system',?,? WHERE NOT EXISTS(SELECT 1 FROM delivery_log WHERE project=? AND action=? AND subject=?)",
          pid,
          now,
          action,
          String(a.from),
          pid,
          action,
          String(a.from),
        )
      }
}
export function releaseStarts(store: Store, operation: string) {
  store.run('UPDATE start_ledger SET held=0 WHERE operation=?', operation)
}
