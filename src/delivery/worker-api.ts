import { lookupProfile, agentBusy, redeem, recipients, agentInstructions } from './agents.ts'
import { websiteOrigin } from '../origin.ts'
import { deployWork } from './automation.ts'
import { occupied, reserveMachine } from './resources.ts'
import { reserveStarts, debit } from './usage.ts'
import { reviewPlan, requireReview } from './review.ts'
import { observe } from './installation.ts'
import { executableRules } from '../runner/site.ts'
import { createPublicKey, verify } from 'node:crypto'
import { z } from 'zod'
import { equal, ensure, uid, id as itemId, title } from '../graph.ts'
import { apply, ref, releaseGraph, type Project, type Agent } from '../workflow.ts'
import { hash, type Store } from '../store.ts'
import { fleet, log, reconcile, saveRun, saveRunner } from './control.ts'
import {
  begin,
  blockers,
  recordAttempt,
  fail,
  leaseMs,
  matches,
  maxWorkMs,
  offer,
  required,
  availability,
  offlineMs,
  type Runner,
  type Job,
  type Run,
} from './dispatch.ts'
import { bytes, command, packet, type Reply, type Input } from './protocol.ts'

import { priorApplication, output, validateOutput } from './results.ts'
export { artifact, frame } from './results.ts'

function input(store: Store, p: Project, r: Run, j: Job): Input {
  const instructions = agentInstructions(store, p.id, r, j.agent)
  const task = r.plan.tasks.find((t) => t.id === j.id)!
  if (task.phase === 'verify')
    return {
      phase: 'verify',
      ...(r.service ? { service: true } : {}),
      checks: r.plan.checks,
      html: output(store, r, 'build'),
      ...(r.repository ? { repository: true } : {}),
    }
  if (task.phase === 'build')
    return {
      phase: 'build',
      ...(r.service ? { service: { previous: priorApplication(store, r) } } : {}),
      ...(instructions ? { instructions } : {}),
      ...(r.repository ? { repository: r.repository } : {}),
      name: r.plan.name,
      lang: r.plan.language,
      repair:
        j.previous && j.finding ? { finding: j.finding, previous: output(store, r, j.id) } : undefined,
      rules: executableRules(releaseGraph(p, r.plan.release), r.plan.checks),
      briefs: task.requires.map((id) => output(store, r, id)),
      checks: r.plan.checks,
      removed: r.plan.removed.map((c) => c.title),
    }
  const scope = new Set(task.items)
  const graph = releaseGraph(p, r.plan.release)
  const items = graph.filter((n) => scope.has(n.id))
  const context = new Set(task.context)
  return {
    phase: 'design',
    ...(instructions ? { instructions } : {}),
    name: r.plan.name,
    area: task.area!,
    items,
    ...(context.size ? { context: graph.filter((n) => context.has(n.id)) } : {}),
  }
}
const clarification = z
  .object({ clarification: z.object({ item: itemId, question: title }).strict() })
  .strict()
function questionFor(store: Store, p: Project, run: Run, j: Job, data: unknown) {
  const task = run.plan.tasks.find((t) => t.id === j.id)!
  if (task.phase !== 'design' || run.engine === 'local' || typeof data !== 'string') return
  let parsed: unknown
  try {
    parsed = JSON.parse(data)
  } catch {
    return
  }
  if (!parsed || typeof parsed !== 'object' || !('clarification' in parsed)) return
  const { item, question } = clarification.parse(parsed).clarification
  ensure(task.items.includes(item), 'Question is outside the task scope', 409)
  const agent: Agent = { user: run.id, name: 'BAAG · ' + run.engine, role: 'editor', channel: 'web' }
  const base = run.plan.release
  const id = apply(
    p,
    {
      op: 'branch',
      name: 'R' + base + ' · ' + item + ' · ' + (p.language === 'en' ? 'Clarification' : 'Уточнение'),
      base,
    },
    agent,
  )
  const branch = p.branches.at(-1)!
  apply(p, { op: 'question', branch: ref(branch), item, body: question }, agent)
  store.save(p)
  return { branch: id, item, body: question }
}
function verifyIdentity(key: string, signature: string, data: Buffer) {
  try {
    const publicKey = createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' })
    return (
      publicKey.asymmetricKeyType === 'ed25519' &&
      publicKey.export({ type: 'spki', format: 'der' }).toString('base64') === key &&
      verify(null, data, publicKey, Buffer.from(signature, 'base64'))
    )
  } catch {
    return false
  }
}

export function receive(store: Store, origin: string, payload: unknown, now = Date.now()): Reply {
  const { signature, ...envelope } = packet.parse(payload)
  const { runner: id, project: pid, nonce, session, time } = envelope
  ensure(Math.abs(now - time) < 30000, 'Check the machine clock', 401)
  const c = command.parse(envelope.message)
  return store.tx(() => {
    store.active(pid)
    const lookup = store.get<{ body: string }>(
      'SELECT body FROM runner_keys WHERE project=? AND id=?',
      pid,
      id,
    )
    const r: Runner | undefined = lookup && JSON.parse(lookup.body)
    const key = r?.key ?? (c.op === 'join' ? c.key : undefined)
    ensure(
      key && hash(key) === id && verifyIdentity(key, signature, bytes(origin, envelope)),
      'Invalid runner signature',
      401,
    )
    store.run('DELETE FROM runner_nonces WHERE expires<=?', now)
    ensure(
      store.run('INSERT OR IGNORE INTO runner_nonces VALUES(?,?)', id + nonce, now + 60000).changes === 1,
      'Request already processed',
      409,
    )
    if (c.op === 'join' && !r) {
      if (c.profile.target && 'service' in c.profile.target)
        websiteOrigin(c.profile.target.origin, new URL(origin))
      ensure(
        (!c.profile.installed || ['pi', 'claude'].includes(c.profile.harness)) &&
          (!c.profile.guidance || c.profile.harness === 'pi' || c.profile.harness === 'claude') &&
          (c.profile.harness === 'devops') === !!c.profile.target &&
          (!c.profile.target || !('service' in c.profile.target) || c.profile.target.projectId === pid) &&
          (!['browser', 'devops'].includes(c.profile.harness) || !c.profile.repository),
        'The runner repository differs from the approved source',
        409,
      )
      ensure(store.get('SELECT id FROM projects WHERE id=?', pid), 'Project not found', 404)
      ensure(!store.get('SELECT id FROM runner_keys WHERE id=?', id), 'This key is already paired', 409)
      ensure(
        fleet(store, pid).filter((x) => x.phase === 'pending' && x.expires > now).length < 16,
        'Too many requests',
        429,
      )
      const worker: Runner = {
        ...c.profile,
        id,
        key,
        phase: 'pending',
        attempts: 0,
        session,
        codeHash: c.codeHash,
        expires: now + 600000,
        seen: 0,
        probed: 0,
        used: 0,
      }
      redeem(store, pid, worker, c.invitation, now)
      store.run('INSERT INTO runner_keys VALUES(?,?,?)', id, pid, JSON.stringify(worker))
      log(store, pid, now, 'system', 'join', id)
      return { status: 'pending', expires: worker.expires }
    }
    ensure(r && r.phase !== 'revoked', 'Access revoked', 403)
    if (c.op === 'poll' || c.op === 'join') {
      const { name, machine, harness, version, model, resources, repository, target, guidance, app } = r
      const { capacity, ...advertised } = c.profile
      r.capacity = capacity
      ensure(
        equal(advertised, {
          name,
          machine,
          harness,
          version,
          ...(model ? { model } : {}),
          ...(r.account ? { account: r.account } : {}),
          ...(r.installed ? { installed: r.installed } : {}),
          ...(guidance ? { guidance } : {}),
          ...(app ? { app } : {}),
          ...(resources ? { resources } : {}),
          ...(target ? { target } : {}),
          ...(repository ? { repository } : {}),
        }),
        'The profile changed. Pair the runner again.',
        409,
      )
    }
    if (r.phase === 'pending') {
      ensure(r.expires > now, 'This pairing request expired', 410)
      return { status: 'pending', expires: r.expires }
    }
    if (c.op === 'join') return { status: r.phase }
    if (c.op === 'finish') {
      const saved = store.get<{ request: string; receipt: string }>(
        'SELECT request,receipt FROM delivery_results WHERE runner=? AND lease=?',
        id,
        c.lease,
      )
      if (saved) {
        ensure(hash(JSON.stringify(c)) === saved.request, 'The result differs from the receipt', 409)
        return { status: 'received', receipt: saved.receipt }
      }
    }
    if (r.session !== session) {
      ensure(
        c.op === 'poll' &&
          (!r.seen || now >= r.seen + offlineMs) &&
          !store.get('SELECT machine FROM runner_slots WHERE runner=? AND expires>?', r.id, now),
        'This runner identity is in use',
        409,
      )
      r.session = session
    }
    const p = store.read(pid)
    const run = reconcile(store, p, now)
    r.seen = now
    if (c.op === 'poll') {
      r.probed = now
      if (c.observation !== undefined) {
        ensure(
          r.harness === 'devops' && r.target && 'service' in r.target,
          'Invalid assignment',
          409,
        )
        r.serviceSeen = { at: now, result: c.observation }
      }
    }
    saveRunner(store, pid, r)
    if (c.op === 'clean') {
      store.run('DELETE FROM runner_slots WHERE runner=? AND lease=? AND expires<=?', r.id, c.lease, now)
      return { status: 'clean' }
    }
    if (r.harness === 'devops') return deployWork(store, p, r, c, now)
    const inspection = observe(store, p, r, c, now)
    if (inspection) return inspection
    if (c.op === 'poll') {
      if (!run || run.state !== 'running' || r.phase !== 'ready' || !run.assigned.includes(r.id))
        return { status: 'idle' }
      if (reviewPlan(p, run.plan, run.reviewedPlan).state !== 'checked') return { status: 'idle' }
      const existing = run.jobs.find((j) => j.lease?.runner === r.id)?.lease
      if (existing)
        return {
          status: existing.started === undefined ? 'offer' : 'active',
          lease: existing.id,
          expires: existing.expires,
        }
      const pool = fleet(store, pid)
      const busy = occupied(store, pid)
      const j = run.jobs.find(
        (j, i) =>
          required(run.plan.tasks[i], run.engine) === r.harness &&
          blockers(run, j, run.plan.tasks[i], now) === 'queued' &&
          !agentBusy(store, pid, run, i) &&
          availability(r.harness, pool, busy, now, recipients(store, pid, run, i, pool)).first === r.id,
      )
      if (!j) return { status: 'idle' }
      const l = offer(j, r, now)
      if (!reserveStarts(store, pid, l.id, 1, now, l.expires)) return { status: 'idle' }
      reserveMachine(store, pid, r, l)
      saveRunner(store, pid, r)
      saveRun(store, pid, run, now)
      log(store, pid, now, r.name, 'offer', j.id)
      return { status: 'offer', lease: l.id, expires: l.expires }
    }
    ensure(run?.state === 'running', 'The run has stopped', 409)
    const job = run.jobs.find((j) => j.lease?.id === c.lease)
    const l = job?.lease
    ensure(
      job &&
        l &&
        matches(l, r, c.lease, now) &&
        recipients(store, pid, run, run.jobs.indexOf(job), [r]).includes(r.id) &&
        store.get('SELECT lease FROM runner_slots WHERE machine=? AND lease=?', r.machine, l.id),
      'Invalid assignment',
      409,
    )
    if (c.op === 'start' || c.op === 'renew') {
      if (c.op === 'start') {
        if (l.started === undefined) {
          requireReview(p, run.plan, run.reviewedPlan)
          debit(store, pid, l.id, now)
          log(store, pid, now, r.name, 'start', job.id)
        }
        begin(job, now)
      } else {
        ensure(l.started !== undefined, 'Start not confirmed', 409)
        l.expires = Math.min(l.started + maxWorkMs, now + leaseMs)
      }
      store.run('UPDATE runner_slots SET started=1,expires=? WHERE lease=?', l.expires, l.id)
      saveRun(store, pid, run, now)
      return {
        status: 'active',
        lease: l.id,
        expires: l.expires,
        installed:
          c.op === 'start' && job.agent ? lookupProfile(store, pid, job.agent)?.installed : undefined,
        input: c.op === 'start' ? input(store, p, run, job) : undefined,
      }
    }
    ensure(
      l.started !== undefined && !!c.failure !== (c.output !== undefined),
      'Missing attempt or result',
      409,
    )
    ensure(
      !c.finding ||
        (c.failure === 'test' &&
          job.id === 'verify' &&
          run.plan.checks.some((test) => test.key === c.finding!.key)),
      'Unknown test case',
      409,
    )
    const receipt = uid()
    if (c.clean) store.run('DELETE FROM runner_slots WHERE lease=?', l.id)
    else store.run('UPDATE runner_slots SET expires=? WHERE lease=?', now, l.id)
    const marker = process.env.BAAG_BLOCKED_OUTPUT
    if (c.report) {
      ensure(
        !c.failure &&
          c.clean &&
          (!c.report.source || (job.id === 'build' && c.report.source === run.repository?.source.base)) &&
          (!c.report.mergeRequest || !!c.report.source),
        'The report must match this build and its source revision',
        409,
      )
    }
    const sensitive =
      c.failure === 'sensitive' ||
      !!(
        marker &&
        marker.length >= 8 &&
        c.output !== undefined &&
        JSON.stringify([c.output, c.report]).includes(marker)
      )
    const question =
      !sensitive && c.clean && !c.failure ? questionFor(store, p, run, job, c.output) : undefined
    const value =
      c.failure || !c.clean || sensitive || question
        ? undefined
        : validateOutput(run, job, c.output, store)
    if (value !== undefined) {
      job.result = {
        runner: r.id,
        digest: hash(value),
        time: now,
        images: job.id === 'verify' && !!JSON.parse(value).frames,
      }
      recordAttempt(job, now, { digest: job.result.digest, report: c.report })
      delete job.lease
      delete job.failure
      delete job.retryAt
      delete job.previous
      delete job.finding
      delete job.failedRunner
      if (run.jobs.every((j) => j.result)) run.state = 'verified'
    } else {
      fail(
        job,
        !c.clean ? 'cleanup' : sensitive ? 'sensitive' : question ? 'clarification' : c.failure!,
        now,
      )
      if (sensitive || question) job.held = true
      if (question) job.question = question
      // A failing acceptance case invalidates the build, not its design inputs.
      // Preserve the evidence, budget, previous source and attempt numbers.
      if (c.clean && c.finding) {
        job.finding = c.finding
        const build = run.jobs.find((j) => j.id === 'build')!
        if (run.engine !== 'local' && build.result && build.attempts < 3 && job.attempts < 3) {
          const failedBuilder = build.result.runner
          build.previous = build.result.digest
          build.finding = c.finding
          delete build.result
          build.retryAt = job.retryAt
          if (job.held) {
            build.failedRunner = failedBuilder
            build.held = true
            delete job.held
          }
        }
      }
    }
    store.run(
      "INSERT INTO delivery_results VALUES(?,?,?,?,?,?,NULLIF(?,''))",
      l.id,
      r.id,
      run.id,
      job.id,
      hash(JSON.stringify(c)),
      receipt,
      value ?? '',
    )
    saveRun(store, pid, run, now)
    log(store, pid, now, r.name, value !== undefined ? 'done' : job.failure!, job.id)
    return { status: 'received', receipt }
  })
}
