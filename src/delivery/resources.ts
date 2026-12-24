import type { Store } from '../store.ts'
import { ensure } from '../graph.ts'
import { isOccupied, type Runner, type Lease } from './dispatch.ts'

// Machine identity is installation-wide. Additional mutexes are named by the
// project owner, scoped to one project and never interpreted as a secret.
export function occupied(store: Store, pid: string) {
  const set = new Set(
    store.all<{ machine: string }>('SELECT machine FROM runner_slots').map((row) => row.machine),
  )
  for (const { name } of store.all<{ name: string }>(
    'SELECT name FROM resource_slots WHERE project=?',
    pid,
  ))
    set.add('@' + name)
  return set
}
export function reserveMachine(store: Store, pid: string, r: Runner, l: Lease) {
  ensure(!isOccupied(r, occupied(store, pid)), 'An active lease holds this slot', 409)
  store.run('INSERT INTO runner_slots VALUES(?,?,?,?,?,0)', r.machine, pid, r.id, l.id, l.expires)
  for (const name of r.resources ?? [])
    store.run('INSERT INTO resource_slots VALUES(?,?,?)', pid, name, l.id)
}
