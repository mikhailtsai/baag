import { planningMode, reviewPlan, requireReview } from './review.ts'
import { occupied } from './resources.ts'
import { releaseStarts, usage } from './usage.ts'
import { transition } from '../lifecycle.ts'
import { settleSite, siteStatus, switchSite, withdraw } from './installation.ts'
import { ensure, uid } from '../graph.ts'
import { hash, type Store } from '../store.ts'
import { personal, type Agent, type Project } from '../workflow.ts'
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
import { releasePlan, type Engine } from './plan.ts'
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
  if (planningMode() === 'off') return
  const prior = store.get<{ release: number }>(
    "SELECT release FROM delivery_runs WHERE project=? AND release<? AND json_extract(body,'$.state')='verified' ORDER BY release DESC LIMIT 1",
    p.id,
    p.releases.length,
  )
  return p.releases.length ? releasePlan(p, p.releases.length, prior?.release) : undefined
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
function confirmFleet(assigned: string[], available: Runner[], engine: Engine) {
  ensure(
    new Set(assigned).size === assigned.length &&
      assigned.every((id) =>
        available.some(
          (r) => r.id === id && r.phase === 'ready' && (r.harness === engine || r.harness === 'browser'),
        ),
      ),
    'Состав исполнителей изменился',
    409,
  )
  ensure(assigned.length > 0, 'Выберите хотя бы одного исполнителя')
}
export function control(store: Store, p: Project, a: Agent, op: Control, now: number) {
  personal(a)
  if ('name' in op) return transition(store, p, a.name, op, now)
  store.active(p.id)
  const pool = fleet(store, p.id)
  const run = reconcile(store, p, now)
  if (op.op === 'withdraw') return withdraw(store, p.id, a.name, op.revision, op.digest, now)
  if ('observer' in op) return switchSite(store, p, a.name, op, run, pool, now)
  if (op.op === 'launch') {
    ensure(p.releases.length > (p.importedThrough ?? 0), 'Нужен собственный релиз этой установки', 409)
    const plan = preview(store, p)
    const reviewed = requireReview(p, plan)
    ensure(
      plan && plan.id === op.plan && (!run || run.plan.release !== plan.release),
      'Обновите план',
      409,
    )
    ensure(plan.checks.length > 0 && plan.checks.length <= 128, 'Нужно от 1 до 128 проверяемых вариантов')
    ensure(
      op.maxStarts === plan.tasks.length || op.maxStarts === 3 * plan.tasks.length,
      'Недопустимое число попыток',
    )
    confirmFleet(op.assigned, pool, op.engine)
    const r: Run = {
      id: uid(),
      state: 'running',
      owner: a.name,
      started: now,
      changed: now,
      engine: op.engine,
      reviewedPlan: reviewed.plan,
      plan,
      revision: 1,
      assigned: op.assigned,
      maxStarts: op.maxStarts,
      jobs: plan.tasks.map((t) => ({ id: t.id, attempts: 0, generation: 0 })),
    }
    store.run('INSERT INTO delivery_runs VALUES(?,?,?,?)', r.id, p.id, plan.release, JSON.stringify(r))
    log(store, p.id, now, a.name, 'launch', r.id)
    return { id: r.id }
  }
  if ('runner' in op) {
    const r = pool.find((n) => n.id === op.runner)
    ensure(r, 'Исполнитель не найден', 404)
    if (op.op === 'admit') {
      ensure(r.phase === 'pending' && now < r.expires && r.attempts < 5, 'Запрос подключения истёк', 409)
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
        'Занято действующим назначением',
        409,
      )
      store.run('DELETE FROM runner_slots WHERE lease=?', slot.lease)
    } else {
      ensure(
        r.phase !== 'revoked' && (r.phase !== 'pending' || op.op === 'revoke'),
        'Недоступное состояние',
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
    'Цикл изменился',
    409,
  )
  if (op.op === 'resume') {
    ensure(
      run.state === 'paused' && run.plan.release === p.releases.length,
      'Нет приостановленного цикла',
      409,
    )
    ensure(!run.jobs.some((j) => j.question), 'Сначала уточните требование в новой версии', 409)
    requireReview(p, run.plan, run.reviewedPlan)
    const assigned = op.assigned ?? run.assigned
    confirmFleet(assigned, pool, run.engine)
    if (op.maxStarts !== undefined) {
      ensure(
        op.maxStarts === run.maxStarts || op.maxStarts === 3 * run.jobs.length,
        'Недопустимое число попыток',
        409,
      )
      run.maxStarts = op.maxStarts
    }
    for (const [i, j] of run.jobs.entries())
      if (j.held) {
        const harness = required(run.plan.tasks[i], run.engine)
        ensure(
          j.attempts < 3 && run.jobs.every((x) => x.result || x.attempts < 3),
          'Лимит запусков исчерпан',
          409,
        )
        ensure(
          !assigned.includes(j.failedRunner!) &&
            pool.some((r) => r.harness === harness && assigned.includes(r.id)),
          'Требуется замена исполнителя',
          409,
        )
        delete j.held
      }
    run.assigned = assigned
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
            model: r.model,
            resources: r.resources,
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
    candidate: p.releases.at(-1)?.candidate,
    planReview: reviewPlan(p, plan, run?.reviewedPlan),
    site: siteStatus(store, p, now, run),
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
      assigned: owner ? run.assigned : [],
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
