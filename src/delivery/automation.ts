import { buildable } from '../limits.ts'
import { maintainBacklogs, readBacklog, openBacklog, type Preparation } from './backlog.ts'
import { eligible } from './matching.ts'
import { profiles, validateTeam, lookupProfile, assign } from './agents.ts'
import { ensure, equal } from '../graph.ts'
import type { Store } from '../store.ts'
import type { Project, Agent } from '../workflow.ts'
import { fleet, readRun, reconcile, saveRun, log, launchOrder, preview, interrupt } from './control.ts'
import { accepting } from './dispatch.ts'
import { sourceKey } from './repository.ts'
import { reviewPlan } from './review.ts'
import { occupied } from './resources.ts'
import { usage } from './usage.ts'
import { siteStatus } from './installation.ts'
import type { AutomationSettings, Control } from './protocol.ts'
import { isEngine, verifierOf, type Engine } from './harness.ts'

type Cycle = {
  release: number
  stage: 'plan' | 'build' | 'verified' | 'stopped'
  run?: string
  reason?: string
  digest?: string
}
type Policy = {
  preparation?: Preparation
  revision: number
  owner: string
  settings?: AutomationSettings
  cycle?: Cycle
}
function read(db: Store, pid: string): Policy {
  const row = db.get<{ body: string }>('SELECT body FROM delivery_policy WHERE project=?', pid)
  return row ? JSON.parse(row.body) : { revision: 0, owner: '' }
}
function save(db: Store, pid: string, policy: Policy) {
  db.run('INSERT OR REPLACE INTO delivery_policy VALUES(?,?)', pid, JSON.stringify(policy))
}
function active(c?: Cycle) {
  return c?.stage === 'plan' || c?.stage === 'build'
}
export function ownsCycle(db: Store, pid: string) {
  return active(read(db, pid).cycle)
}
function authorized(db: Store, pid: string, policy: Policy) {
  return !!db.get(
    "SELECT user FROM members WHERE project=? AND user=? AND role='owner'",
    pid,
    policy.owner,
  )
}
export function setPreparation(
  db: Store,
  pid: string,
  owner: string,
  op: Extract<Control, { op: 'backlogPolicy' }>,
) {
  const policy = read(db, pid)
  ensure(
    !policy.settings && !active(policy.cycle) && policy.revision === op.revision,
    'Refresh delivery settings',
    409,
  )
  policy.preparation = op.mode === 'off' ? undefined : op.mode
  policy.owner = owner
  policy.revision++
  save(db, pid, policy)
}
export function automationStatus(db: Store, pid: string, owner: boolean, now: number) {
  const policy = read(db, pid)
  const { settings, cycle } = policy
  const pool = fleet(db, pid)
  const busy = occupied(db, pid)
  const versions =
    settings?.agents?.flatMap((ref) => {
      const profile = lookupProfile(db, pid, ref)
      return profile ? [profile] : []
    }) ?? profiles(db, pid).filter((v) => v.revoked === null)
  const role = (ids: string[] | undefined, kind: 'build' | 'verify') => {
    const runners = pool.filter((r) =>
      ids ? ids.includes(r.id) : isEngine(r.harness) === (kind === 'build'),
    )
    const approved = runners.filter(
      (r) =>
        r.phase === 'ready' &&
        ((!settings?.agents && !r.tags) ||
          versions.some((v) => eligible(v, r) && v.operations.includes(kind))),
    )
    if (!approved.length && runners.some((r) => r.phase === 'ready')) return 'noAgent'
    const ready = approved.filter((r) => accepting(r, now))
    return !runners.some((r) => r.phase === 'ready')
      ? 'missing'
      : !ready.length
        ? 'offline'
        : ready.some((r) => !busy.has(r.machine) && !r.resources?.some((v) => busy.has('@' + v)))
          ? 'ready'
          : 'busy'
  }
  const runner = pool.find((r) => r.id === settings?.builders[0])
  const replacements =
    owner && settings && cycle?.reason && active(cycle)
      ? [...settings.builders, ...settings.browsers].flatMap((from) => {
          const prior = pool.find((r) => r.id === from)
          if (!prior || db.get('SELECT runner FROM runner_slots WHERE runner=?', from)) return []
          return pool
            .filter(
              (r) =>
                r.id !== from &&
                r.phase === 'ready' &&
                r.harness === prior.harness &&
                ((!settings.agents && !r.tags) ||
                  (!!settings.agents && versions.some((a) => eligible(a, r)))) &&
                equal(r.repository, prior.repository) &&
                !settings.builders.includes(r.id) &&
                !settings.browsers.includes(r.id),
            )
            .map((r) => ({ from, to: r.id }))
        })
      : []
  return {
    revision: policy.revision,
    replacements,
    enabled: !!settings,
    preparation: settings ? ('automatic' as const) : policy.preparation,
    unavailable: settings?.agents?.filter((ref) => !lookupProfile(db, pid, ref)),
    settings: owner ? settings : undefined,
    engine: runner?.harness,
    roles: {
      build: role(settings?.builders, 'build'),
      verify: role(settings?.browsers, 'verify'),
    },
    cycle: cycle && {
      release: cycle.release,
      stage: cycle.stage,
      reason: cycle.reason,
      digest: cycle.digest,
    },
  }
}
function retire(db: Store, pid: string, policy: Policy, now: number) {
  const c = policy.cycle
  if (!c || !active(c)) return
  const run = readRun(db, pid, c.release)
  if (run && run.id === c.run && run.state === 'running') {
    for (const j of run.jobs) interrupt(db, j, now)
    run.state = 'paused'
    run.revision++
    saveRun(db, pid, run, now)
  }
  c.stage = 'stopped'
}
export function stopForManualAction(db: Store, p: Project, now: number) {
  const policy = read(db, p.id)
  retire(db, p.id, policy, now)
  save(db, p.id, policy)
}
// Without a project, stop everything this person authorized.
export function revokeAutomation(db: Store, owner: string, now: number, only?: string) {
  for (const { project } of db.all<{ project: string }>(
    "SELECT project FROM delivery_policy WHERE json_extract(body,'$.owner')=?",
    owner,
  )) {
    if (only && project !== only) continue
    const policy = read(db, project)
    retire(db, project, policy, now)
    save(db, project, { owner: '', revision: policy.revision + 1 })
  }
}
function replaceRunner(
  db: Store,
  p: Project,
  c: Cycle,
  s: AutomationSettings,
  from: string,
  to: string,
  now: number,
) {
  const pool = fleet(db, p.id)
  const prior = pool.find((r) => r.id === from)
  const next = pool.find((r) => r.id === to)
  const run = readRun(db, p.id, c.release)
  const group = s.builders.includes(from) ? s.builders : s.browsers
  ensure(
    prior &&
      next &&
      from !== to &&
      next.phase === 'ready' &&
      prior.harness === next.harness &&
      group.includes(from) &&
      equal(prior.repository, next.repository) &&
      !s.builders.includes(to) &&
      !s.browsers.includes(to) &&
      !siteStatus(db, p, now).until &&
      !db.get('SELECT runner FROM runner_slots WHERE runner=?', from),
    'The selected runners have changed',
    409,
  )
  group[group.indexOf(from)] = to
  if (run && run.id === c.run && (run.state === 'running' || run.state === 'paused')) {
    run.assigned = [...run.assigned.filter((id) => id !== from), to]
    assign(db, p.id, run, fleet(db, p.id))
    run.revision++
    saveRun(db, p.id, run, now)
  }
}
export function configure(
  db: Store,
  p: Project,
  a: Agent,
  op: Extract<Control, { settings: unknown } | { op: 'stopAutomation' | 'replaceRunner' }>,
  now: number,
) {
  const policy = read(db, p.id)
  const c = policy.cycle
  ensure(op.revision === policy.revision, 'Delivery settings changed. Check the settings again.', 409)
  if (op.op === 'automate') {
    const s = op.settings
    const pool = fleet(db, p.id)
    const first = pool.find((r) => r.id === s.builders[0])
    const engine = first?.harness
    ensure(
      first &&
        engine &&
        isEngine(engine) &&
        s.builders.every((id) =>
          pool.some(
            (r) =>
              r.id === id &&
              r.phase === 'ready' &&
              r.harness === first.harness &&
              equal(r.repository, first.repository),
          ),
        ) &&
        s.browsers.every((id) =>
          pool.some((r) => r.id === id && r.phase === 'ready' && r.harness === verifierOf(engine)),
        ),
      'Check the selected runners',
      409,
    )
    ensure(!active(c), 'Turn off automatic delivery first', 409)
    validateTeam(db, p.id, s, pool)
    policy.settings = s
    policy.owner = a.user
    delete policy.cycle
  } else {
    ensure(
      policy.settings && op.release === (c?.release ?? 0),
      'Delivery settings changed. Check the settings again.',
      409,
    )
    if (op.op === 'stopAutomation') {
      retire(db, p.id, policy, now)
      delete policy.settings
    } else {
      ensure(
        c && active(c) && c.release === p.releases.length && c.reason && authorized(db, p.id, policy),
        'The selected runners have changed',
        409,
      )
      replaceRunner(db, p, c, policy.settings, op.from, op.to, now)
      validateTeam(db, p.id, policy.settings, fleet(db, p.id))
      delete c.reason
    }
  }
  policy.revision++
  save(db, p.id, policy)
  const detail = op.op === 'replaceRunner' ? op.from + ' → ' + op.to : 'R' + p.releases.length
  log(db, p.id, now, a.name, op.op, 'v' + policy.revision + ' · ' + detail)
  return { id: p.id }
}
// Persist the intent with the release, even if planning or runners are offline.
export function queueRelease(db: Store, p: Project, actor: Agent, revision: number, now: number) {
  const policy = read(db, p.id)
  ensure(policy.revision === revision, 'Delivery settings changed. Check the settings again.', 409)
  if (!policy.settings) {
    if (policy.preparation) openBacklog(db, p, policy.preparation, now)
    return
  }
  if (policy.cycle?.release === p.releases.length) return
  ensure(
    policy.owner === actor.user && authorized(db, p.id, policy),
    'Delivery settings changed. Check the settings again.',
    409,
  )
  openBacklog(db, p, 'automatic', now)
  retire(db, p.id, policy, now)
  policy.cycle = { release: p.releases.length, stage: 'plan' }
  save(db, p.id, policy)
  log(db, p.id, now, actor.name, 'queued', 'R' + p.releases.length + ' · v' + revision)
}
function advance(
  db: Store,
  p: Project,
  policy: Policy,
  c: Cycle,
  s: AutomationSettings,
  now: number,
): string | undefined {
  const pid = p.id
  if (
    !authorized(db, pid, policy) ||
    p.releases.length !== c.release ||
    c.release <= (p.importedThrough ?? 0)
  ) {
    retire(db, pid, policy, now)
    return 'superseded'
  }
  const pool = fleet(db, pid)
  const run = reconcile(db, p, now)
  if (s.agents?.some((ref) => !lookupProfile(db, pid, ref))) return 'agentUnavailable'
  const plan = c.run ? run?.plan : preview(db, p)
  const review = reviewPlan(p, plan, c.run ? run?.reviewedPlan : undefined)
  if (!plan || review.state !== 'checked') return review.state
  const allowed = pool
    .filter((r) => r.phase === 'ready' && (s.builders.includes(r.id) || s.browsers.includes(r.id)))
    .map((r) => r.id)
  if (c.stage === 'plan') {
    const backlog = readBacklog(db, p.id, c.release)
    if (backlog && !backlog.ready) return 'reviewUnavailable'
    if (!buildable(plan.checks.length)) return 'criteria'
    if (run?.plan.release === c.release) return 'source'
    const builder = pool.find((r) => s.builders.includes(r.id) && r.phase === 'ready')
    if (!builder) return 'needBuilder'
    c.run = launchOrder(
      db,
      p,
      'BAAG · v' + policy.revision,
      {
        op: 'launch',
        consent: true,
        engine: builder.harness as Engine,
        plan: plan.id,
        assigned: allowed,
        agents: s.agents,
        source: builder.repository && sourceKey(builder.repository),
        maxStarts: plan.tasks.length * 3,
      },
      now,
      s.instructions,
    ).id
    c.stage = 'build'
    return
  }
  if (
    !run ||
    run.id !== c.run ||
    run.plan.release !== c.release ||
    run.state === 'cancelled' ||
    run.state === 'superseded'
  ) {
    c.stage = 'stopped'
    return 'superseded'
  }
  if (run.state === 'paused') return 'paused'
  if (run.state !== 'verified') {
    // A runner may have been draining at launch. Only the identities in
    // this signed policy can return to the same work order.
    const returning = allowed.filter((id) => !run.assigned.includes(id))
    if (returning.length) {
      run.assigned.push(...returning)
      run.revision++
      saveRun(db, pid, run, now)
    }
    const held = run.jobs.find((j) => j.held)
    if (held) return held.failure ?? 'stopped'
    const building = run.jobs.find((j) => j.id === 'build')?.result
    if (!pool.some((r) => (building ? s.browsers : s.builders).includes(r.id) && accepting(r, now)))
      return building ? 'needBrowser' : 'needBuilder'
    return usage(db, pid, now)?.cause ?? undefined
  }
  // The work of BAAG ends here. The project takes the verified result further.
  c.stage = 'verified'
  c.digest = run.jobs.find((j) => j.id === 'build')?.result?.digest
}
export function maintainAutomation(db: Store, now: number) {
  maintainBacklogs(db, now)
  for (const { project: pid } of db.all<{ project: string }>(
    "SELECT project FROM delivery_policy WHERE json_extract(body,'$.cycle.stage') IN ('plan','build')",
  )) {
    db.tx(() => {
      const policy = read(db, pid)
      const c = policy.cycle
      if (!c || !active(c) || !policy.settings) return
      const before = JSON.stringify(policy),
        stage = c.stage,
        reason = c.reason
      db.db.exec('SAVEPOINT cycle')
      try {
        c.reason = advance(db, db.read(pid), policy, c, policy.settings, now)
        if (before !== JSON.stringify(policy)) save(db, pid, policy)
        if (stage !== c.stage || reason !== c.reason)
          log(db, pid, now, 'system', c.reason ?? c.stage, 'R' + c.release)
        db.db.exec('RELEASE cycle')
      } catch {
        db.db.exec('ROLLBACK TO cycle; RELEASE cycle')
        const previous = JSON.parse(before) as Policy
        const why = usage(db, pid, now)?.cause ?? 'workBlocked'
        if (previous.cycle!.reason !== why) {
          previous.cycle!.reason = why
          save(db, pid, previous)
          log(db, pid, now, 'system', why, 'R' + c.release)
        }
      }
    })
  }
}
