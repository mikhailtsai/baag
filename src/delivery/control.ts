import { readBacklog, propose, acceptBacklog, openBacklog, backlogView } from './backlog.ts'
import {
  profiles,
  invitations,
  issueInvitation,
  saveProfile,
  assign,
  recipients,
  agentBusy,
} from './agents.ts'
import {
  setPreparation,
  automationStatus,
  configure,
  ownsCycle,
  stopForManualAction,
} from './automation.ts'
import { website, publishWebsite, publicationFiles } from './publication.ts'
import { artifact } from './results.ts'
import { changedPaths, inspectBundle, sourceKey } from './repository.ts'
import { reviewPlan, requireReview } from './review.ts'
import { occupied } from './resources.ts'
import { releaseStarts, usage } from './usage.ts'
import { transition } from '../lifecycle.ts'
import { settleSite, siteStatus, switchSite, withdraw } from './installation.ts'
import { equal, ensure, uid } from '../graph.ts'
import { hash, type Store } from '../store.ts'
import { logEvent, personal, type Agent, type Project } from '../workflow.ts'
import {
  alive,
  availability,
  isOccupied,
  fail,
  blockers,
  required,
  type Run,
  type Runner,
  type Job,
} from './dispatch.ts'
import { type Engine } from './plan.ts'
import type { Control } from './protocol.ts'

export function log(store: Store, pid: string, now: number, actor: string, op: string, subject: string) {
  store.run('INSERT INTO delivery_log VALUES(?,?,?,?,?)', pid, now, actor, op, subject)
}
export function fleet(store: Store, pid: string) {
  return store
    .all<{ body: string }>('SELECT body FROM runner_keys WHERE project=? ORDER BY rowid', pid)
    .map((r) => JSON.parse(r.body) as Runner)
}
export function saveRunner(store: Store, pid: string, r: Runner) {
  store.run('UPDATE runner_keys SET body=? WHERE project=? AND id=?', JSON.stringify(r), pid, r.id)
}
export function readRun(store: Store, pid: string, release?: number): Run | undefined {
  const r =
    release === undefined
      ? store.get<{ body: string }>(
          'SELECT body FROM delivery_runs WHERE project=? ORDER BY release DESC LIMIT 1',
          pid,
        )
      : store.get<{ body: string }>(
          'SELECT body FROM delivery_runs WHERE project=? AND release=?',
          pid,
          release,
        )
  if (r) return JSON.parse(r.body)
}
export function saveRun(store: Store, pid: string, r: Run, now: number) {
  r.changed = now
  store.run('UPDATE delivery_runs SET body=? WHERE project=? AND id=?', JSON.stringify(r), pid, r.id)
}
export function preview(store: Store, p: Project) {
  const b = readBacklog(store, p.id, p.releases.length)
  return b ? b.plan : propose(store, p)
}
export type Slot = { machine: string; runner: string; lease: string; expires: number; started: number }
export function slots(store: Store) {
  return store.all<Slot>('SELECT machine,runner,lease,expires,started FROM runner_slots')
}
export function interrupt(store: Store, job: Job, now: number) {
  const l = job.lease
  if (!l) return
  releaseStarts(store, l.id)
  if (l.started === undefined) store.run('DELETE FROM runner_slots WHERE lease=?', l.id)
  else store.run('UPDATE runner_slots SET expires=? WHERE lease=?', now, l.id)
  fail(job, 'interrupted', now)
}
// A started lease is not a free machine. Only an authenticated cleanup (or an
// explicit inspection by the owner) can release a quarantined slot.
export function reconcile(store: Store, p: Project, now: number) {
  store.run('DELETE FROM runner_slots WHERE started=0 AND expires<=?', now)
  settleSite(store, p.id, now)
  const run = readRun(store, p.id)
  if (!run || (run.state !== 'running' && run.state !== 'paused')) return run
  let changed = false
  if (p.releases.at(-1)?.candidate !== run.plan.candidate) {
    run.state = 'superseded'
    run.revision++
    log(store, p.id, now, 'system', 'superseded', run.id)
    for (const j of run.jobs) interrupt(store, j, now)
    changed = true
  } else
    for (const j of run.jobs) {
      if (j.lease && j.lease.expires <= now) {
        log(store, p.id, now, 'system', 'expired', j.id)
        if (j.lease.started === undefined) store.run('DELETE FROM runner_slots WHERE lease=?', j.lease.id)
        fail(j, 'lost', now)
        changed = true
      }
    }
  if (changed) saveRun(store, p.id, run, now)
  return run
}
function confirmFleet(assigned: string[], available: Runner[], engine: Engine, source?: string) {
  ensure(
    new Set(assigned).size === assigned.length &&
      assigned.every((id) =>
        available.some(
          (r) => r.id === id && r.phase === 'ready' && (r.harness === engine || r.harness === 'browser'),
        ),
      ),
    'The selected runners have changed',
    409,
  )
  ensure(assigned.length > 0, 'Select at least one runner')
  const builders = available.filter((r) => assigned.includes(r.id) && r.harness === engine)
  ensure(
    (!source || builders.length > 0) &&
      builders.every((r) => (r.repository ? sourceKey(r.repository) : undefined) === source),
    'The runner repository differs from the approved source',
    409,
  )
  return builders[0]?.repository
}
export function launchOrder(
  store: Store,
  p: Project,
  owner: string,
  op: Extract<Control, { op: 'launch' }>,
  now: number,
  instructions?: string,
  target?: NonNullable<Run['service']>['target'],
) {
  const run = reconcile(store, p, now)
  const pool = fleet(store, p.id)
  ensure(p.releases.length > (p.importedThrough ?? 0), 'Publish a new release here to start work', 409)
  const plan = preview(store, p)
  const reviewed = requireReview(p, plan)
  ensure(
    plan && plan.id === op.plan && (!run || run.plan.release !== plan.release),
    'Refresh the plan',
    409,
  )
  ensure(
    op.maxStarts === plan.tasks.length || op.maxStarts === 3 * plan.tasks.length,
    'Invalid attempt limit',
  )
  const b = readBacklog(store, p.id, p.releases.length)
  if (b)
    ensure(b.ready && b.plan?.id === plan.id, 'Accept the reviewed backlog before starting work', 409)
  const source = confirmFleet(op.assigned, pool, op.engine, op.source)
  const previous =
    target &&
    store.get<{ id: string }>(
      `SELECT r.id FROM delivery_runs r
       JOIN delivery_results receipt ON receipt.run=r.id
       WHERE r.project=? AND receipt.job='deploy' AND receipt.output IS NOT NULL
         AND json_extract(r.body,'$.service.target.service')=? ORDER BY r.release DESC LIMIT 1`,
      p.id,
      target.service,
    )
  const r: Run = {
    ...(target ? { service: { target, base: previous?.id ?? null } } : {}),
    id: uid(),
    state: 'running',
    owner: owner,
    started: now,
    changed: now,
    engine: op.engine,
    reviewedPlan: reviewed.plan,
    ...(instructions ? { instructions } : {}),
    ...(source ? { repository: { source, project: p.id, release: plan.release, plan: plan.id } } : {}),
    plan,
    revision: 1,
    assigned: op.assigned,
    agents: op.agents,
    maxStarts: op.maxStarts,
    jobs: plan.tasks.map((t) => ({ id: t.id, attempts: 0, generation: 0 })),
  }
  assign(store, p.id, r, pool)
  store.run('INSERT INTO delivery_runs VALUES(?,?,?,?)', r.id, p.id, plan.release, JSON.stringify(r))
  log(store, p.id, now, owner, 'launch', r.id)
  return { id: r.id }
}
export function control(store: Store, p: Project, a: Agent, op: Control, now: number) {
  personal(a)
  if ('name' in op) return transition(store, p, a.name, op, now)
  store.active(p.id)
  if ('settings' in op || 'release' in op) return configure(store, p, a, op, now)
  const record = (subject: string) => {
    log(store, p.id, now, a.name, op.op, subject)
    return { id: p.id }
  }
  if (op.op === 'grantOwner') {
    // A second owner must be able to confirm decisions in person at once.
    const member = store.agent(p.id, op.user)
    ensure(member.name === op.member && member.role !== 'owner', 'This member has changed', 409)
    ensure(store.user(op.user).credential, 'The new owner first registers a passkey in settings', 409)
    store.run("UPDATE members SET role='owner' WHERE project=? AND user=?", p.id, op.user)
    logEvent(p, a.name, 'Ownership granted · ' + member.name)
    store.save(p)
    return record(op.user)
  }
  if (op.op === 'backlogPolicy') {
    setPreparation(store, p.id, a.user, op)
    return record(op.mode)
  }
  if (op.op === 'prepareBacklog') {
    ensure(
      !ownsCycle(store, p.id) &&
        op.candidate === p.releases.at(-1)?.candidate &&
        !readRun(store, p.id, p.releases.length),
      'Refresh the release before planning',
      409,
    )
    const b = openBacklog(store, p, 'manual', now, op.revision)
    return record('R' + b.release + ' · v' + b.revision)
  }
  if (op.op === 'acceptBacklog') {
    acceptBacklog(store, p, op.revision, op.plan, a.name, now)
    return record(op.plan)
  }
  if (op.op === 'inviteRunner') {
    issueInvitation(store, p.id, op, fleet(store, p.id), now)
    return record(op.slug)
  }
  if (op.op === 'cancelInvitation') {
    ensure(
      store.run(
        'DELETE FROM runner_invitations WHERE project=? AND slug=? AND digest=? AND runner IS NULL',
        p.id,
        op.slug,
        op.digest,
      ).changes === 1,
      'Invitation no longer active',
      409,
    )
    return record(op.slug)
  }
  if (op.op === 'saveAgent') {
    saveProfile(store, p.id, op, fleet(store, p.id))
    return record(op.profile.key + ' @ ' + (op.revision + 1))
  }
  if (op.op === 'revokeAgent') {
    const ref = op.agent
    ensure(
      store.run(
        'UPDATE agent_profiles SET revoked=? WHERE project=? AND agent=? AND revision=? AND revoked IS NULL',
        now,
        p.id,
        ref.key,
        ref.revision,
      ).changes === 1,
      'Agent version unavailable',
      409,
    )
    const settings = automationStatus(store, p.id, true, now).settings
    if (settings?.agents?.some((x) => equal(x, ref))) stopForManualAction(store, p, now)
    const run = readRun(store, p.id)
    if (run?.state === 'running' && run.agents?.some((x) => equal(x, ref))) {
      for (const j of run.jobs) interrupt(store, j, now)
      run.state = 'paused'
      run.revision++
      saveRun(store, p.id, run, now)
    }
    settleSite(store, p.id, now)
    return record(ref.key + ' @ ' + ref.revision)
  }
  if (ownsCycle(store, p.id) && !('runner' in op)) {
    if (
      op.op === 'cancel' ||
      op.op === 'withdraw' ||
      op.op === 'unpublishSite' ||
      op.op === 'revertSite' ||
      op.op === 'rollback'
    )
      stopForManualAction(store, p, now)
    else if (op.op !== 'pause' && op.op !== 'resume')
      ensure(false, 'Turn off automatic delivery first', 409)
    else if (op.op === 'resume')
      ensure(
        !op.agents &&
          (!op.assigned ||
            equal([...op.assigned].sort(), [...(readRun(store, p.id)?.assigned ?? [])].sort())),
        'Turn off automatic delivery first',
        409,
      )
  }
  if ('origin' in op) return publishWebsite(store, p, a.name, op, now)
  const pool = fleet(store, p.id)
  const run = reconcile(store, p, now)
  if (op.op === 'withdraw') return withdraw(store, p.id, a.name, op.revision, op.digest, now)
  if ('observer' in op) return switchSite(store, p, a.name, op, run, pool, now)
  if (op.op === 'launch') return launchOrder(store, p, a.name, op, now)
  if ('runner' in op) {
    const r = pool.find((n) => n.id === op.runner)
    ensure(r, 'Runner not found', 404)
    if (op.op === 'admit') {
      ensure(
        r.phase === 'pending' && now < r.expires && r.attempts < 5,
        'This pairing request expired',
        409,
      )
      if (hash(op.code) !== r.codeHash) {
        r.attempts++
        if (r.attempts === 5) r.phase = 'revoked'
        log(store, p.id, now, a.name, 'denied', r.id)
        saveRunner(store, p.id, r)
        return { id: r.id, denied: true }
      }
      delete r.codeHash
      r.phase = 'ready'
      r.seen = 0
      r.probed = 0
    } else if (op.op === 'clear') {
      const slot = store.get<Slot>('SELECT * FROM runner_slots WHERE project=? AND runner=?', p.id, r.id)
      ensure(
        slot && slot.lease === op.lease && slot.expires <= now,
        'An active lease holds this slot',
        409,
      )
      store.run('DELETE FROM runner_slots WHERE lease=?', slot.lease)
    } else {
      ensure(
        r.phase !== 'revoked' && (r.phase !== 'pending' || op.op === 'revoke'),
        'Action unavailable in this state',
        409,
      )
      r.phase = op.op === 'drain' ? 'draining' : op.op === 'enable' ? 'ready' : 'revoked'
      if (r.phase === 'revoked') settleSite(store, p.id, now, r.id)
      if (run && r.phase !== 'ready') {
        for (const j of run.jobs)
          if (j.lease?.runner === r.id && (r.phase === 'revoked' || j.lease.started === undefined))
            interrupt(store, j, now)
        saveRun(store, p.id, run, now)
      }
    }
    log(store, p.id, now, a.name, op.op, r.id)
    saveRunner(store, p.id, r)
    return { id: r.id }
  }
  ensure(
    run &&
      run.id === op.run &&
      run.revision === op.revision &&
      (run.state === 'paused' || run.state === 'running'),
    'The run changed',
    409,
  )
  if (op.op === 'resume') {
    ensure(run.state === 'paused' && run.plan.release === p.releases.length, 'No paused run', 409)
    ensure(!run.jobs.some((j) => j.question), 'Clarify this requirement in a new release first', 409)
    requireReview(p, run.plan, run.reviewedPlan)
    const assigned = op.assigned ?? run.assigned
    confirmFleet(assigned, pool, run.engine, run.repository && sourceKey(run.repository.source))
    if (op.maxStarts !== undefined) {
      ensure(
        op.maxStarts === run.maxStarts || op.maxStarts === 3 * run.jobs.length,
        'Invalid attempt limit',
        409,
      )
      run.maxStarts = op.maxStarts
    }
    for (const [i, j] of run.jobs.entries())
      if (j.held) {
        const harness = required(run.plan.tasks[i], run.engine)
        ensure(
          j.attempts < 3 && run.jobs.every((x) => x.result || x.attempts < 3),
          'Task start limit reached',
          409,
        )
        ensure(
          !assigned.includes(j.failedRunner!) &&
            pool.some((r) => r.harness === harness && assigned.includes(r.id)),
          'Replace the failed runner first',
          409,
        )
        delete j.held
      }
    run.assigned = assigned
    if (op.agents) run.agents = op.agents
    assign(store, p.id, run, pool)
    run.state = 'running'
  } else {
    run.state = op.op === 'pause' ? 'paused' : 'cancelled'
    for (const j of run.jobs) interrupt(store, j, now)
  }
  run.revision++
  saveRun(store, p.id, run, now)
  log(store, p.id, now, a.name, op.op, run.id)
  return { id: run.id }
}
// A compact read for the project overview. Never include runner names,
// directions, model choices, invitations or task output.
export function progress(db: Store, p: Project, now: number) {
  const release = p.releases.length
  if (!release) return
  const run = readRun(db, p.id, release)
  const b = readBacklog(db, p.id, release)
  const automation = automationStatus(db, p.id, false, now)
  const c = automation.cycle?.release === release ? automation.cycle : undefined
  if (!b && !run && !c) return
  const stage = c && c.stage !== 'stopped' ? c.stage : (run?.state ?? (b?.ready ? 'ready' : 'new'))
  return {
    release,
    stage,
    total: run?.jobs.length ?? b?.plan?.tasks.length ?? 0,
    submitted: run?.jobs.filter((j) => j.result).length ?? 0,
    accepted: run?.state === 'verified',
    observed: c?.stage === 'live' && automation.observed,
    observedAt: c?.observed,
    issue:
      c?.reason ??
      run?.jobs.find((j) => j.held)?.failure ??
      (b?.review && b.review.state !== 'checked' ? b.review.state : undefined),
  }
}
export function status(store: Store, p: Project, owner: boolean, now: number) {
  const active = reconcile(store, p, now)
  const run = active?.plan.release === p.releases.length ? active : undefined
  const plan = run?.plan ?? preview(store, p)
  const pool = fleet(store, p.id)
  const records = slots(store)
  const busy = occupied(store, p.id)
  const capacity = (['pi', 'claude', 'local', 'browser'] as const).map((harness) => {
    const { count, online, free, status } = availability(harness, pool, busy, now, run?.assigned)
    return { harness, count, online, free, status }
  })
  const runners = owner
    ? pool.flatMap((r) => {
        const slot = records.find((s) => s.runner === r.id)
        if ((r.phase === 'pending' && r.expires <= now) || (r.phase === 'revoked' && !slot)) return []
        return [
          {
            id: r.id,
            name: r.name,
            version: r.version,
            tags: r.tags,
            account: r.account,
            installed: r.installed,
            capacity: r.capacity,
            probed: r.probed,
            model: r.model,
            app: r.app,
            guidance: r.guidance,
            resources: r.resources,
            target: r.target,
            repository: r.repository,
            source: r.repository && sourceKey(r.repository),
            harness: r.harness,
            phase: r.phase,
            seen: r.seen,
            expires: r.expires,
            online: alive(r, now),
            busy: isOccupied(r, busy),
            quarantine: slot && slot.expires <= now ? slot.lease : undefined,
          },
        ]
      })
    : []
  const jobs = run?.jobs.map((j, i) => ({
    id: j.id,
    phase: run.plan.tasks[i].phase,
    agent: j.agent,
    history: j.history?.map(({ runner, report, ...attempt }) => ({
      ...attempt,
      runner: owner ? pool.find((r) => r.id === runner)?.name : undefined,
      report: owner ? report : undefined,
    })),
    placement:
      blockers(run, j, run.plan.tasks[i], now) === 'queued'
        ? agentBusy(store, p.id, run, i)
          ? 'agentBusy'
          : availability(
              required(run.plan.tasks[i], run.engine),
              pool,
              busy,
              now,
              recipients(store, p.id, run, i, pool),
            ).status
        : undefined,
    acceptance: j.result ? (run.state === 'verified' ? 'accepted' : 'submitted') : undefined,
    attempts: j.attempts,
    status: blockers(run, j, run.plan.tasks[i], now),
    harness: required(run.plan.tasks[i], run.engine),
    failure: j.failure,
    question: j.question,
    finding: j.finding,
    retryAt: j.retryAt,
    until: j.lease?.expires,
    digest: j.result?.digest,
    images: j.result?.images,
    runner: pool.find((r) => r.id === (j.lease?.runner ?? j.result?.runner))?.name,
  }))
  let changedFiles: string[] | undefined
  if (owner && run?.repository && run.state === 'verified') {
    try {
      changedFiles = changedPaths(inspectBundle(JSON.parse(artifact(store, run)), run.repository))
    } catch {
      // A failed integrity check must not hide the controls to withdraw a site.
    }
  }
  const prior =
    run?.state === 'verified' && plan?.verified ? readRun(store, p.id, plan.verified) : undefined
  const before = prior?.plan.checks[0],
    after = plan?.checks[0]
  const compare =
    prior?.jobs.at(-1)?.result?.images &&
    before &&
    after &&
    before.item === after.item &&
    before.sample === after.sample &&
    before.label === after.label
      ? { release: prior.plan.release, outcome: before.expected }
      : undefined
  const history = store.all<{
    release: number
    state: Run['state']
    engine: Engine
    id: string
    time: number
  }>(
    "SELECT id,release,json_extract(body,'$.state') AS state,json_extract(body,'$.engine') AS engine,json_extract(body,'$.changed') AS time FROM delivery_runs WHERE project=? ORDER BY release DESC",
    p.id,
  )
  return {
    now,
    backlog: backlogView(store, p),
    agents: owner ? profiles(store, p.id) : [],
    invitations: owner ? invitations(store, p.id, now) : [],
    automation: automationStatus(store, p.id, owner, now),
    compare,
    candidate: p.releases.at(-1)?.candidate,
    planReview: reviewPlan(p, plan, run?.reviewedPlan),
    site: siteStatus(store, p, now, run),
    website: website(store, p.id, now),
    publicationFiles: owner ? publicationFiles(store, p, now) : undefined,
    usage: usage(store, p.id, now),
    plan,
    runners,
    capacity,
    jobs,
    history,
    run: run && {
      id: run.id,
      revision: run.revision,
      engine: run.engine,
      state: run.state,
      started: run.started,
      owner: run.owner,
      maxStarts: run.maxStarts,
      agents: run.agents,
      assigned: owner ? run.assigned : [],
      service: !!run.service,
      repository: owner ? run.repository?.source : undefined,
      source: run.repository && sourceKey(run.repository.source),
      base: run.repository?.source.base,
      changedFiles,
    },
    events: owner
      ? store.all<{ actor: string; time: number; action: string; subject: string }>(
          'SELECT actor,time,action,subject FROM delivery_log WHERE project=? ORDER BY rowid DESC LIMIT 20',
          p.id,
        )
      : [],
  }
}
export type Status = ReturnType<typeof status>
