import { buildable } from '../limits.ts'
import { maintainBacklogs, readBacklog, openBacklog, type Preparation } from './backlog.ts'
import { eligible } from './matching.ts'
import { profiles, validateTeam, roleAllowed, lookupProfile, selectRole, assign } from './agents.ts'
import { ensure, uid, equal } from '../graph.ts'
import { hash, type Store } from '../store.ts'
import type { Project, Agent } from '../workflow.ts'
import { fleet, readRun, reconcile, saveRun, log, launchOrder, preview, interrupt } from './control.ts'
import {
  availability,
  recordAttempt,
  accepting,
  begin,
  matches,
  offer,
  leaseMs,
  maxWorkMs,
  type Runner,
  type Job,
} from './dispatch.ts'
import { sourceKey } from './repository.ts'
import { reviewPlan } from './review.ts'
import { occupied, reserveMachine } from './resources.ts'
import { reserveStarts, debit, usage } from './usage.ts'
import { siteStatus, switchSite, live } from './installation.ts'
import { publicFiles, publishWebsite, websiteStatus } from './publication.ts'
import type { AutomationSettings, Control, Command, Reply, Input } from './protocol.ts'
import type { Engine } from './plan.ts'

type Cycle = {
  release: number
  stage: 'plan' | 'verified' | 'build' | 'install' | 'deploy' | 'observe' | 'live' | 'stopped'
  run?: string
  reason?: string
  retryAt?: number
  webRevision?: number
  installRevision?: number
  installation?: string
  digest?: string
  job?: Job
  observed?: number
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
  return !!c && c.stage !== 'verified' && c.stage !== 'live' && c.stage !== 'stopped'
}
export function ownsCycle(db: Store, pid: string) {
  return active(read(db, pid).cycle)
}
function bound(db: Store, pid: string, config: AutomationSettings) {
  const d = config.destination
  return d.kind !== 'studio' || (db.website?.project === pid && db.website.origin === d.origin)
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
  const role = (ids: string[] | undefined, kind: 'builders' | 'browsers' | 'publishers') => {
    const runners = pool.filter((r) =>
      ids
        ? ids.includes(r.id)
        : kind === 'builders'
          ? r.harness !== 'browser' && r.harness !== 'devops'
          : r.harness === (kind === 'browsers' ? 'browser' : 'devops'),
    )
    const approved = runners.filter(
      (r) =>
        r.phase === 'ready' &&
        ((!settings?.agents && !r.tags) ||
          versions.some(
            (v) =>
              eligible(v, r) &&
              v.operations.includes(
                kind === 'builders' ? 'build' : kind === 'browsers' ? 'verify' : 'deploy',
              ),
          )),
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
  const d = settings?.destination
  const builtIn = db.website?.project === pid ? db.website.origin : undefined
  const web = d?.kind === 'studio' ? websiteStatus(db, pid, now) : undefined
  const recent = cycle?.observed && cycle.observed <= now && now - cycle.observed < 86400000
  const probe =
    d?.kind === 'service'
      ? pool.find((r) => r.id === d.runner && r.phase !== 'revoked')?.serviceSeen
      : undefined
  const latest = probe && probe.at > (cycle?.observed ?? 0) ? probe : undefined
  const matching =
    latest?.result &&
    'run' in latest.result &&
    latest.result.run === cycle?.run &&
    latest.result.digest === cycle?.digest &&
    latest.result.release === cycle?.release
  const fresh = (time?: number) => time !== undefined && time <= now && now - time < 90000
  const observed =
    cycle?.stage === 'live' &&
    (d?.kind === 'service'
      ? latest
        ? !!matching && fresh(latest.at)
        : fresh(cycle.observed)
      : d?.kind === 'gitlab'
        ? !!recent
        : web?.state === 'serving' &&
          web.current?.run === cycle.run &&
          web.revision === cycle.webRevision)
  if (cycle?.stage === 'live' && d?.kind === 'service' && !observed) {
    cycle.reason = latest?.result && !matching ? 'serviceConflict' : 'serviceUnavailable'
  }
  const runner = pool.find((r) => r.id === settings?.builders[0])
  const replacements =
    owner && settings && cycle?.reason && active(cycle) && !cycle.job?.lease
      ? [
          ...(cycle.stage === 'plan' || cycle.stage === 'build' ? settings.builders : []),
          ...(cycle.stage !== 'deploy' ? settings.browsers : []),
          ...(cycle.stage === 'deploy' && d && 'runner' in d ? [d.runner] : []),
        ].flatMap((from) => {
          const prior = pool.find((r) => r.id === from)
          if (!prior || db.get('SELECT runner FROM runner_slots WHERE runner=?', from)) return []
          return pool
            .filter(
              (r) =>
                r.id !== from &&
                r.phase === 'ready' &&
                r.harness === prior.harness &&
                (d?.kind !== 'service' || r.harness === 'devops' || r.app) &&
                ((!settings.agents && !r.tags) ||
                  (!!settings.agents && versions.some((a) => eligible(a, r)))) &&
                equal(r.repository, prior.repository) &&
                equal(r.target, prior.target) &&
                !settings.builders.includes(r.id) &&
                !settings.browsers.includes(r.id),
            )
            .map((r) => ({ from, to: r.id }))
        })
      : []
  if (cycle?.stage === 'live' && d?.kind === 'studio' && web?.revision !== cycle.webRevision) {
    cycle.stage = 'stopped'
    cycle.reason = 'targetChanged'
  }
  return {
    revision: policy.revision,
    observed,
    replacements,
    enabled: !!settings,
    preparation: settings ? ('automatic' as const) : policy.preparation,
    unavailable: settings?.agents?.filter((ref) => !lookupProfile(db, pid, ref)),
    settings: owner ? settings : undefined,
    builtIn,
    origin: d && 'target' in d ? d.target.origin : d?.kind === 'studio' ? d.origin : undefined,
    engine: runner?.harness,
    kind: d?.kind,
    roles: {
      build: role(settings?.builders, 'builders'),
      verify: role(settings?.browsers, 'browsers'),
      deploy:
        d?.kind === 'verification'
          ? 'disabled'
          : d && 'runner' in d
            ? role([d.runner], 'publishers')
            : builtIn && (!d || d.origin === builtIn)
              ? 'ready'
              : d
                ? 'missing'
                : role(undefined, 'publishers'),
    },
    cycle: cycle && {
      release: cycle.release,
      stage: cycle.stage,
      reason: cycle.reason,
      retryAt: cycle.retryAt,
      attempts: cycle.job?.attempts,
      agent: cycle.job?.agent,
      history: cycle.job?.history?.map(({ agent, runner, ended, generation, digest, failure }) => ({
        agent,
        runner: owner ? pool.find((r) => r.id === runner)?.name : undefined,
        ended,
        generation,
        digest,
        failure,
      })),
      working: !!cycle.job?.lease,
      observed: observed && matching ? latest?.at : observed && web ? web.observed : cycle.observed,
      digest: cycle.digest,
    },
  }
}
function retire(db: Store, pid: string, policy: Policy, now: number) {
  const c = policy.cycle
  if (!c || !active(c)) return
  if (c.job?.lease) interrupt(db, c.job, now)
  const run = readRun(db, pid, c.release)
  if (run && run.id === c.run && run.state === 'running') {
    for (const j of run.jobs) interrupt(db, j, now)
    run.state = 'paused'
    run.revision++
    saveRun(db, pid, run, now)
  }
  c.stage = 'stopped'
  delete c.retryAt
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
  const d = s.destination
  const group = s.builders.includes(from)
    ? s.builders
    : s.browsers.includes(from)
      ? s.browsers
      : undefined
  ensure(
    prior &&
      next &&
      from !== to &&
      next.phase === 'ready' &&
      prior.harness === next.harness &&
      (d.kind !== 'service' || next.harness === 'devops' || next.app) &&
      equal(prior.repository, next.repository) &&
      equal(prior.target, next.target) &&
      !s.builders.includes(to) &&
      !s.browsers.includes(to) &&
      !siteStatus(db, p, now).until &&
      !db.get('SELECT runner FROM runner_slots WHERE runner=?', from),
    'The selected runners have changed',
    409,
  )
  if (group) {
    ensure(
      c.stage === 'plan' || c.stage === 'build' || (c.stage === 'install' && group === s.browsers),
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
  } else {
    ensure(
      c.stage === 'deploy' && 'runner' in d && d.runner === from && equal(d.target, next.target),
      'The selected runners have changed',
      409,
    )
    d.runner = to
  }
}
export function configure(
  db: Store,
  p: Project,
  a: Agent,
  op: Extract<
    Control,
    { settings: unknown } | { op: 'stopAutomation' | 'retryDelivery' | 'replaceRunner' }
  >,
  now: number,
) {
  const policy = read(db, p.id)
  const c = policy.cycle
  ensure(op.revision === policy.revision, 'Delivery settings changed. Check the settings again.', 409)
  if (op.op === 'automate') {
    const s = op.settings
    const pool = fleet(db, p.id)
    const first = pool.find((r) => r.id === s.builders[0])
    const d = s.destination
    ensure(
      first &&
        first.harness !== 'browser' &&
        first.harness !== 'devops' &&
        (d.kind !== 'service' ||
          (!first.repository &&
            d.target.projectId === p.id &&
            [...s.builders, ...s.browsers].every((id) => pool.some((r) => r.id === id && r.app)))) &&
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
          pool.some((r) => r.id === id && r.phase === 'ready' && r.harness === 'browser'),
        ) &&
        (!('runner' in d)
          ? bound(db, p.id, s)
          : pool.some(
              (r) =>
                r.id === d.runner &&
                r.phase === 'ready' &&
                r.harness === 'devops' &&
                equal(r.target, d.target),
            )),
      'Check the selected runners and deployment target',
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
        c &&
          active(c) &&
          c.release === p.releases.length &&
          c.reason &&
          !c.job?.lease &&
          authorized(db, p.id, policy),
        'Refresh the installation status',
        409,
      )
      if (op.op === 'replaceRunner') {
        replaceRunner(db, p, c, policy.settings, op.from, op.to, now)
        validateTeam(db, p.id, policy.settings, fleet(db, p.id))
        log(db, p.id, now, a.name, 'replaceRunner', op.from + ' → ' + op.to)
      } else
        ensure(
          (c.stage === 'install' || c.stage === 'deploy') &&
            !siteStatus(db, p, now).until &&
            c.reason !== 'targetChanged',
          'Refresh the installation status',
          409,
        )
      if (c.job && c.stage === 'deploy')
        c.job = { id: 'deploy', attempts: 0, generation: c.job.generation, history: c.job.history }
      delete c.reason
      delete c.retryAt
      if (c.stage === 'install' && op.op === 'retryDelivery') {
        delete c.installation
        c.installRevision = siteStatus(db, p, now).revision
      }
    }
  }
  policy.revision++
  save(db, p.id, policy)
  log(db, p.id, now, a.name, op.op, 'v' + policy.revision + ' · R' + p.releases.length)
  return { id: p.id }
}
// Persist the intent with the release, even if planning, runners or GitLab are offline.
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
  policy.cycle = {
    release: p.releases.length,
    stage: 'plan',
    webRevision: websiteStatus(db, p.id, now)?.revision ?? 0,
    installRevision: siteStatus(db, p, now).revision,
  }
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
  const busy = occupied(db, pid)
  const run = reconcile(db, p, now)
  if (s.agents?.some((ref) => !lookupProfile(db, pid, ref))) return 'agentUnavailable'
  if (c.stage === 'deploy' && c.job?.lease) {
    const lease = c.job.lease
    if (lease.expires <= now || !pool.some((r) => r.id === lease.runner && r.phase !== 'revoked')) {
      const started = lease.started !== undefined
      interrupt(db, c.job, now)
      if (started) {
        c.job.failure = 'lost'
        return 'lost'
      }
    } else return
  }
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
      s.destination.kind === 'service' ? s.destination.target : undefined,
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
  if (c.stage === 'build') {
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
    if (s.destination.kind === 'verification') {
      c.stage = 'verified'
      c.digest = run.jobs.find((j) => j.id === 'build')?.result?.digest
      return
    }
    c.stage = 'install'
  }
  const d = s.destination
  if (d.kind === 'verification' || !bound(db, pid, s)) return 'targetChanged'
  if (c.stage === 'observe') {
    const web = websiteStatus(db, pid, now)
    if (!web?.current || web.current.run !== run.id || web.revision !== c.webRevision) {
      c.stage = 'stopped'
      return 'targetChanged'
    }
    if (web.state === 'serving') {
      c.stage = 'live'
      c.observed = web.observed
      return
    }
    return web.state === 'waiting' ? undefined : 'siteUnconfirmed'
  }
  const site = siteStatus(db, p, now, run)
  if (site.until) return
  if (c.stage === 'install') {
    if (c.installation === 'preflight') {
      if (site.state !== 'confirmed') return 'installationFailed'
      c.installRevision = site.revision
      delete c.installation
    }
    if (c.installation && site.current?.run !== run.id) return 'installationFailed'
    if (
      !c.installation &&
      site.current?.run !== run.id &&
      site.revision !== c.installRevision &&
      c.reason !== 'installationFailed'
    )
      return 'targetChanged'
    if (!c.installation || site.state === 'stale') {
      const observer = availability(
        'browser',
        pool.filter((r) => r.harness === 'browser' && roleAllowed(db, pid, s.agents, r, 'verify')),
        busy,
        now,
        s.browsers,
      ).first
      if (!observer) return 'needBrowser'
      const checkOld =
        !!site.current && (site.current.run === run.id || ['stale', 'unknown'].includes(site.state))
      const target = checkOld ? site.current : site.proposal
      if (!target) return 'source'
      const result = switchSite(
        db,
        p,
        'BAAG · v' + policy.revision,
        {
          op: checkOld ? 'observe' : 'install',
          observer,
          revision: site.revision,
          digest: target.digest,
          plan: target.plan,
          until: now + 300000,
          recover: true,
        },
        run,
        pool,
        now,
      )
      c.installation = checkOld && site.current?.run !== run.id ? 'preflight' : result.id
      return
    }
    if (site.state !== 'confirmed' && site.state !== 'restored') return 'installationFailed'
    c.stage = 'deploy'
  }
  if (site.current?.run !== run.id) return 'targetChanged'
  if (site.state === 'stale') {
    c.stage = 'install'
    return
  }
  if (site.state !== 'confirmed' && site.state !== 'restored') return 'installationFailed'
  c.digest = site.current.digest
  if (d.kind === 'studio') {
    const web = websiteStatus(db, pid, now)
    if (!web || web.revision !== c.webRevision) return 'targetChanged'
    publishWebsite(
      db,
      p,
      'BAAG · v' + policy.revision,
      {
        op: 'publishSite',
        revision: web.revision,
        origin: d.origin,
        stage: site.revision,
        digest: site.current.digest,
      },
      now,
    )
    c.webRevision = web.revision + 1
    c.stage = 'observe'
    return
  }
  if (c.job?.failure && (!c.retryAt || c.retryAt > now)) return c.job.failure
  if (!pool.some((r) => r.id === d.runner && accepting(r, now))) return 'needPublisher'
  return usage(db, pid, now)?.cause ?? undefined
}
export function maintainAutomation(db: Store, now: number) {
  maintainBacklogs(db, now)
  for (const { project: pid } of db.all<{ project: string }>(
    "SELECT project FROM delivery_policy WHERE json_extract(body,'$.cycle.stage') IN ('plan','build','install','deploy','observe')",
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
        const why = usage(db, pid, now)?.cause ?? 'deliveryBlocked'
        if (previous.cycle!.reason !== why) {
          previous.cycle!.reason = why
          save(db, pid, previous)
          log(db, pid, now, 'system', why, 'R' + c.release)
        }
      }
    })
  }
}

// Grant only the payload for this runner and destination. Never send application logic to Pages.
export function deployWork(db: Store, p: Project, r: Runner, cmd: Command, now: number): Reply {
  const policy = read(db, p.id),
    c = policy.cycle,
    d = policy.settings?.destination
  const idle = { status: 'idle' }
  if (
    !c ||
    c.stage !== 'deploy' ||
    !c.digest ||
    !c.run ||
    c.release !== p.releases.length ||
    !d ||
    !('runner' in d) ||
    d.runner !== r.id ||
    !roleAllowed(db, p.id, policy.settings?.agents, r, 'deploy') ||
    !equal(d.target, r.target) ||
    !authorized(db, p.id, policy)
  ) {
    ensure(cmd.op === 'poll', 'Invalid assignment', 409)
    return idle
  }
  const j = (c.job ??= { id: 'deploy', attempts: 0, generation: 0 })
  if (cmd.op === 'poll') {
    const site = siteStatus(db, p, now)
    if (
      (site.state !== 'confirmed' && site.state !== 'restored') ||
      site.current?.run !== c.run ||
      site.current.digest !== c.digest ||
      (j.lease && j.lease.expires <= now)
    )
      return idle
  }
  const installed = live(db, p, now)
  ensure(
    installed.ref.run === c.run && installed.ref.digest === c.digest,
    'The package or its criteria changed',
    409,
  )
  if (cmd.op === 'poll') {
    if (j.lease)
      return {
        status: j.lease.started === undefined ? 'offer' : 'active',
        lease: j.lease.id,
        expires: j.lease.expires,
      }
    if (
      r.phase !== 'ready' ||
      (j.failure && (!c.retryAt || c.retryAt > now)) ||
      j.attempts >= 3 ||
      !availability('devops', [r], occupied(db, p.id), now).first ||
      reviewPlan(p, installed.run.plan, installed.run.reviewedPlan).state !== 'checked'
    )
      return idle
    j.agent = selectRole(db, p.id, policy.settings?.agents, r, 'deploy')
    const l = offer(j, r, now)
    if (!reserveStarts(db, p.id, l.id, 1, now, l.expires)) return idle
    reserveMachine(db, p.id, r, l)
    delete c.retryAt
    delete c.reason
    save(db, p.id, policy)
    log(db, p.id, now, r.name, 'offer', 'deploy')
    return { status: 'offer', lease: l.id, expires: l.expires }
  }
  const lease = j.lease
  ensure(
    lease &&
      equal(j.agent, selectRole(db, p.id, policy.settings?.agents, r, 'deploy')) &&
      'lease' in cmd &&
      matches(lease, r, cmd.lease, now) &&
      db.get(
        'SELECT lease FROM runner_slots WHERE runner=? AND lease=? AND project=?',
        r.id,
        lease.id,
        p.id,
      ),
    'Invalid assignment',
    409,
  )
  const identity = { run: c.run, project: p.id, release: c.release, digest: c.digest }
  ensure(
    d.kind === 'service' ? equal(d.target, installed.run.service?.target) : !installed.run.service,
    'The package or its criteria changed',
    409,
  )
  const payload: Extract<Input, { phase: 'deploy' }> =
    d.kind === 'service'
      ? {
          phase: 'deploy',
          service: true,
          target: d.target,
          bundle: {
            format: 'baag-service-1',
            ...identity,
            artifact: installed.html,
            base: installed.run.service!.base,
            checks: installed.run.plan.checks.map(({ key, expected }) => ({ key, expected })),
          },
        }
      : {
          phase: 'deploy',
          target: d.target,
          bundle: { format: 'baag-site-1', ...identity, files: publicFiles(installed) },
        }
  if (cmd.op === 'start' || cmd.op === 'renew') {
    if (cmd.op === 'start') {
      ensure(
        r.phase === 'ready' &&
          reviewPlan(p, installed.run.plan, installed.run.reviewedPlan).state === 'checked',
        'Plan rejected',
        409,
      )
      if (lease.started === undefined) debit(db, p.id, lease.id, now)
      begin(j, now)
    } else ensure(lease.started !== undefined, 'Start not confirmed', 409)
    lease.expires = Math.min(lease.started! + maxWorkMs, now + leaseMs)
    db.run('UPDATE runner_slots SET started=1,expires=? WHERE lease=?', lease.expires, lease.id)
    save(db, p.id, policy)
    return {
      status: 'active',
      lease: lease.id,
      expires: lease.expires,
      input: cmd.op === 'start' ? payload : undefined,
    }
  }
  ensure(
    cmd.op === 'finish' &&
      lease.started !== undefined &&
      !cmd.finding &&
      !!cmd.failure !== (cmd.output !== undefined),
    'Missing attempt or result',
    409,
  )
  const receipt = uid()
  if (cmd.clean) db.run('DELETE FROM runner_slots WHERE lease=?', lease.id)
  else db.run('UPDATE runner_slots SET expires=? WHERE lease=?', now, lease.id)
  recordAttempt(
    j,
    now,
    cmd.failure || !cmd.clean ? { failure: cmd.clean ? cmd.failure : 'cleanup' } : { digest: c.digest },
  )
  delete j.lease
  if (cmd.failure || !cmd.clean) {
    c.reason = j.failure = cmd.clean ? cmd.failure! : 'cleanup'
    if (
      j.attempts < 3 &&
      ['gitlabDenied', 'gitlabAuth', 'gitlabUnavailable', 'siteUnconfirmed'].includes(c.reason)
    )
      // AD05: an address needs more time to recover than a build.
      c.retryAt = now + (j.attempts === 1 ? 60_000 : 300_000)
  } else {
    ensure(
      equal(cmd.output, { observed: hash(JSON.stringify(payload.bundle)) }),
      'The package or its criteria changed',
      409,
    )
    c.observed = now
    c.stage = 'live'
    delete j.failure
    delete c.reason
  }
  db.run(
    "INSERT INTO delivery_results VALUES(?,?,?,?,?,?,NULLIF(?,''))",
    lease.id,
    r.id,
    c.run,
    'deploy',
    hash(JSON.stringify(cmd)),
    receipt,
    c.observed && d.kind === 'service' ? JSON.stringify({ digest: c.digest, at: c.observed }) : '',
  )
  log(db, p.id, now, r.name, c.reason ?? 'live', 'R' + c.release)
  save(db, p.id, policy)
  return { status: 'received', receipt }
}
