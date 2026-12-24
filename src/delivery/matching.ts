import type { AgentProfile, AgentRef } from './protocol.ts'
import type { Runner } from './dispatch.ts'
import type { Task } from './plan.ts'
import { verifierOf, type Engine } from './harness.ts'

// The browser previews the same pure selection that the studio re-runs inside
// the launch transaction. No heartbeat or transient slot state changes a pin.
type Machine = Pick<
  Runner,
  'id' | 'harness' | 'tags' | 'model' | 'account' | 'installed' | 'repository' | 'phase'
>
export function compatible(a: AgentProfile, r: Machine) {
  return (
    a.client === r.harness &&
    a.tags.every((t) => r.tags?.includes(t)) &&
    (!a.model || a.model === r.model) &&
    a.account === r.account &&
    (!a.installed ||
      a.installed.every((x) =>
        r.installed?.some((s) => s.key === x.key && s.version === x.version && s.digest === x.digest),
      )) &&
    (!r.repository || a.operations.includes('repository'))
  )
}
export function eligible(a: AgentProfile, r: Machine) {
  return a.machines.includes(r.id) && compatible(a, r)
}
export function allowed(a: AgentProfile, r: Machine, phase: Task['phase'], t?: Task) {
  return (
    eligible(a, r) &&
    a.operations.includes(phase) &&
    (!a.areas.length || (phase === 'design' && !!t?.items.some((id) => a.areas.includes(id))))
  )
}
type Choice = { ref: AgentRef; profile: AgentProfile }
export function selections(
  tasks: Task[],
  engine: Engine,
  agents: Choice[],
  pool: Machine[],
  pinned: (AgentRef | undefined)[] = [],
) {
  const load = new Map<string, number>()
  return tasks.map((t, i) => {
    const client = t.phase === 'verify' ? verifierOf(engine) : engine
    const options = agents.filter(
      ({ profile: a }) =>
        a.client === client && pool.some((r) => r.phase === 'ready' && allowed(a, r, t.phase, t)),
    )
    options.sort(
      (a, b) =>
        a.profile.priority - b.profile.priority ||
        (load.get(a.ref.key) ?? 0) - (load.get(b.ref.key) ?? 0) ||
        (a.ref.key < b.ref.key ? -1 : a.ref.key === b.ref.key ? 0 : 1),
    )
    const ref = pinned[i] ?? options[0]?.ref
    if (!ref) return
    load.set(ref.key, (load.get(ref.key) ?? 0) + 1)
    return ref
  })
}
