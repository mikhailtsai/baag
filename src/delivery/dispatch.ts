import type { AgentRef, ProbeReport, TaskReport, InstalledSkill } from './protocol.ts'
import type { Manifest, Scope } from './repository.ts'
import { uid, ensure } from '../graph.ts'
import type { Plan, Task } from './plan.ts'
import { verifierOf, type Harness, type Engine } from './harness.ts'

export const offerMs = 15_000,
  offlineMs = 45_000,
  leaseMs = 60_000
export const maxWorkMs = (r: Pick<Profile, 'minutes'>) => (r.minutes ?? 10) * 60_000
export const failures = [
  'tool',
  'invalid',
  'timeout',
  'lost',
  'test',
  'cleanup',
  'interrupted',
  'sensitive',
  'clarification',
] as const
export type Failure = (typeof failures)[number]
export type Profile = {
  name: string
  harness: Harness
  machine: string
  repository?: Manifest
  version: string
  account?: string
  installed?: InstalledSkill[]
  model?: string
  minutes?: number
  capacity?: { cpu?: number; memoryMiB?: number }
  guidance?: string
  resources?: string[]
}
export type Runner = Profile & {
  tags?: string[]
  id: string
  key: string
  phase: 'pending' | 'ready' | 'draining' | 'revoked'
  expires: number
  codeHash?: string
  attempts: number
  session: string
  seen: number
  probed: number
  probe?: ProbeReport
  used: number
}
export type Lease = {
  id: string
  runner: string
  session: string
  machine: string
  generation: number
  expires: number
  started?: number
  issued: number
}
export type Finding = {
  key: string
  width?: 390 | 1280
  reason: 'initial' | 'action' | 'outcome' | 'layout'
  evidence?: string
}
type Attempt = {
  number: number
  generation: number
  agent?: AgentRef
  runner: string
  started: number
  ended: number
  failure?: Failure
  digest?: string
  report?: TaskReport
}
export type Job = {
  history?: Attempt[]
  agent?: AgentRef
  id: string
  attempts: number
  generation: number
  lease?: Lease
  result?: { runner: string; digest: string; time: number; images?: boolean }
  failure?: Failure
  finding?: Finding
  previous?: string
  failedRunner?: string
  retryAt?: number
  held?: boolean
  question?: { branch: string; item: string; body: string }
}
export type Run = {
  agents?: AgentRef[]
  id: string
  plan: Plan
  reviewedPlan?: string
  instructions?: string
  // Written by versions that ran an application server. Only history keeps it.
  service?: unknown
  repository?: Scope
  engine: Engine
  jobs: Job[]
  state: 'running' | 'paused' | 'cancelled' | 'verified' | 'superseded'
  started: number
  changed: number
  owner: string
  revision: number
  maxStarts: number
  assigned: string[]
}
export const required = (t: Task, engine: Engine): Harness =>
  t.phase === 'verify' ? verifierOf(engine) : engine
export const alive = (runner: Runner, now: number) =>
  runner.seen > 0 && runner.seen <= now && now < runner.seen + offlineMs
// A client that runs with the rights of its operator cannot prove its isolation
// from the rest of the machine. The owner sees that. Everything else must hold.
export function proven({ harness, probe }: Pick<Runner, 'harness' | 'probe'>) {
  return (
    !!probe &&
    probe.compatibility === 'verified' &&
    probe.tools === 'verified' &&
    probe.cleanup === 'verified' &&
    probe.resources !== 'failed' &&
    (probe.isolation === 'verified' ||
      (probe.isolation === 'unknown' && harness !== 'browser' && harness !== 'local'))
  )
}
export function probeDue(runner: Runner, now: number) {
  const again = proven(runner) ? 6 * 60 * 60 * 1000 : 5 * 60 * 1000
  return runner.phase === 'ready' && (!runner.probe || now >= runner.probed + again)
}
export function accepting(runner: Runner, now: number) {
  return (
    runner.phase === 'ready' &&
    alive(runner, now) &&
    proven(runner) &&
    now < runner.probed + 24 * 60 * 60 * 1000
  )
}
export function isOccupied(r: Profile, busy: Set<string>) {
  return busy.has(r.machine) || !!r.resources?.some((name) => busy.has('@' + name))
}
export function availability(
  harness: Harness,
  fleet: Runner[],
  busy: Set<string>,
  now: number,
  assigned?: string[],
) {
  const known = fleet.filter(
    (r) =>
      r.harness === harness &&
      r.phase !== 'pending' &&
      r.phase !== 'revoked' &&
      (!assigned || assigned.includes(r.id)),
  )
  const capable = known.filter((r) => accepting(r, now))
  const free = capable
    .filter((r) => !isOccupied(r, busy))
    .sort((a, b) => a.used - b.used || a.id.localeCompare(b.id))
  return {
    count: known.length,
    online: capable.length,
    free: free.length,
    first: free[0]?.id,
    status: !known.length
      ? fleet.some((r) => r.harness === harness && r.phase !== 'pending')
        ? ('unauthorized' as const)
        : ('missing' as const)
      : !capable.length
        ? ('offline' as const)
        : !free.length
          ? ('busy' as const)
          : ('ready' as const),
  }
}
export function matches(
  lease: Lease,
  runner: Pick<Runner, 'id' | 'machine' | 'session' | 'phase'>,
  id: string,
  now: number,
) {
  return (
    lease.id === id &&
    runner.id === lease.runner &&
    runner.machine === lease.machine &&
    runner.session === lease.session &&
    runner.phase !== 'revoked' &&
    runner.phase !== 'pending' &&
    now >= lease.issued &&
    now < lease.expires
  )
}
export function offer(job: Job, runner: Runner, now: number) {
  ensure(
    !job.lease && !job.result && job.attempts < 3 && accepting(runner, now),
    'This task is unavailable',
    409,
  )
  job.lease = {
    id: uid(),
    generation: ++job.generation,
    runner: runner.id,
    session: runner.session,
    machine: runner.machine,
    issued: now,
    expires: now + offerMs,
  }
  runner.used = now
  return job.lease
}
export function begin(job: Job, now: number) {
  const l = job.lease
  ensure(l && now < l.expires, 'The offer expired', 409)
  if (l.started === undefined) {
    job.attempts++
    l.started = now
    l.expires = now + leaseMs
  }
}
export function recordAttempt(
  job: Job,
  now: number,
  result: Pick<Attempt, 'failure' | 'digest' | 'report'>,
) {
  const l = job.lease
  if (l?.started === undefined) return
  ;(job.history ??= []).push({
    number: job.attempts,
    generation: l.generation,
    runner: l.runner,
    agent: job.agent,
    started: l.started,
    ended: now,
    ...result,
  })
}
const retryDelay = (attempts: number) => (attempts === 1 ? 30_000 : 120_000)
export function fail(job: Job, reason: Failure, now: number) {
  if (job.lease?.started !== undefined) {
    recordAttempt(job, now, { failure: reason })
    job.failedRunner = job.lease.runner
    job.held = job.failure === reason || job.attempts >= 3 || reason === 'cleanup'
    job.failure = reason
    job.retryAt = now + retryDelay(job.attempts)
  }
  delete job.lease
}
export function blockers(run: Run, job: Job, task: Task, now: number) {
  if (job.result) return 'done'
  if (job.lease) return job.lease.started === undefined ? 'offered' : 'working'
  if (run.state !== 'running') return run.state
  if (job.held) return 'stopped'
  if (!task.requires.every((id) => run.jobs.some((j) => j.id === id && j.result))) return 'waiting'
  if (job.attempts && run.maxStarts === run.jobs.length) return 'limit'
  if (job.retryAt && job.retryAt > now) return 'backoff'
  if (
    run.jobs.reduce((n, j) => n + j.attempts + Number(!!j.lease && j.lease.started === undefined), 0) >=
    run.maxStarts
  )
    return 'limit'
  return 'queued'
}
