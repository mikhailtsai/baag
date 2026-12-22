import { createPublicKey, verify } from 'node:crypto'
import { z } from 'zod'
import { equal, ensure, uid } from '../graph.ts'
import { releaseGraph, type Project } from '../workflow.ts'
import { hash, type Store } from '../store.ts'
import { fleet, log, reconcile, saveRun, saveRunner, slots } from './control.ts'
import {
  begin,
  blockers,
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
import { bytes, command, outputLimit, packet, type Reply, type Input } from './protocol.ts'

function output(store: Store, run: Run, id: string) {
  const previous = store.get<{ output: string }>(
    'SELECT output FROM delivery_results WHERE run=? AND job=? AND output IS NOT NULL ORDER BY rowid DESC LIMIT 1',
    run.id,
    id,
  )
  ensure(
    previous &&
      hash(previous.output) ===
        (run.jobs.find((j) => j.id === id)?.result?.digest ??
          run.jobs.find((j) => j.id === id)?.previous),
    'Нет подтверждённого результата',
    409,
  )
  return previous.output
}
export function artifact(store: Store, run: Run) {
  ensure(run.state === 'verified', 'Сначала нужна проверка', 409)
  return output(store, run, 'build')
}
export function frame(store: Store, run: Run, width: 390 | 1280) {
  ensure(run.state === 'verified' && run.jobs.at(-1)?.result?.images, 'Нет снимка', 404)
  const { frames } = JSON.parse(output(store, run, 'verify'))
  return Buffer.from(frames[width === 390 ? 1 : 0], 'base64')
}
function input(store: Store, p: Project, r: Run, j: Job): Input {
  const task = r.plan.tasks.find((t) => t.id === j.id)!
  if (task.phase === 'verify')
    return { phase: 'verify', checks: r.plan.checks, html: output(store, r, 'build') }
  if (task.phase === 'build')
    return {
      phase: 'build',
      name: r.plan.name,
      lang: r.plan.language,
      repair:
        j.previous && j.finding ? { finding: j.finding, previous: output(store, r, j.id) } : undefined,
      briefs: task.requires.map((id) => output(store, r, id)),
      checks: r.plan.checks,
      removed: r.plan.removed.map((c) => c.title),
    }
  const scope = new Set(task.items)
  const items = releaseGraph(p, r.plan.release).filter((n) => scope.has(n.id))
  return { phase: 'design', name: r.plan.name, area: task.area!, items }
}
function validateOutput(run: Run, job: Job, value: unknown) {
  if (job.id === 'verify') {
    const build = run.jobs.find((j) => j.id === 'build')!
    const proof = z
      .object({
        digest: z.string(),
        frames: z.array(z.string().min(8).max(200000).base64().startsWith('/9j/')).length(2).optional(),
        checks: z.array(z.object({ key: z.string(), observed: z.string() }).strict()),
      })
      .strict()
      .parse(value)
    ensure(
      proof.digest === build.result?.digest &&
        equal(
          proof.checks,
          run.plan.checks.map((c) => ({ key: c.key, observed: c.expected })),
        ),
      'Проверка не совпадает с заданием',
      409,
    )
    return JSON.stringify(proof)
  }
  const data = z
    .string()
    .trim()
    .min(1)
    .max(job.id === 'build' ? outputLimit : 8000)
    .parse(value)
  if (job.id === 'build')
    ensure(
      data.toLowerCase().startsWith('<!doctype html>') && data.toLowerCase().endsWith('</html>'),
      'Нужен автономный HTML',
    )
  return data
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
  ensure(Math.abs(now - time) < 30000, 'Проверьте часы машины', 401)
  const c = command.parse(envelope.message)
  return store.tx(() => {
    const lookup = store.get<{ body: string }>(
      'SELECT body FROM runner_keys WHERE project=? AND id=?',
      pid,
      id,
    )
    const r: Runner | undefined = lookup && JSON.parse(lookup.body)
    const key = r?.key ?? (c.op === 'join' ? c.key : undefined)
    ensure(
      key && hash(key) === id && verifyIdentity(key, signature, bytes(origin, envelope)),
      'Недействительная подпись исполнителя',
      401,
    )
    store.run('DELETE FROM runner_nonces WHERE expires<=?', now)
    ensure(
      store.run('INSERT OR IGNORE INTO runner_nonces VALUES(?,?)', id + nonce, now + 60000).changes === 1,
      'Повтор запроса',
      409,
    )
    if (c.op === 'join' && !r) {
      ensure(store.get('SELECT id FROM projects WHERE id=?', pid), 'Проект не найден', 404)
      ensure(!store.get('SELECT id FROM runner_keys WHERE id=?', id), 'Ключ уже привязан', 409)
      ensure(
        fleet(store, pid).filter((x) => x.phase === 'pending' && x.expires > now).length < 16,
        'Слишком много запросов',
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
      store.run('INSERT INTO runner_keys VALUES(?,?,?)', id, pid, JSON.stringify(worker))
      log(store, pid, now, 'system', 'join', id)
      return { status: 'pending', expires: worker.expires }
    }
    ensure(r && r.phase !== 'revoked', 'Доступ отозван', 403)
    if (c.op === 'poll' || c.op === 'join') {
      const { name, machine, harness, version, model } = r
      ensure(
        equal(c.profile, { name, machine, harness, version, ...(model ? { model } : {}) }),
        'Профиль изменился. Подключите заново.',
        409,
      )
    }
    if (r.phase === 'pending') {
      ensure(r.expires > now, 'Запрос подключения истёк', 410)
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
        ensure(hash(JSON.stringify(c)) === saved.request, 'Результат не совпадает с квитанцией', 409)
        return { status: 'received', receipt: saved.receipt }
      }
    }
    if (r.session !== session) {
      ensure(
        c.op === 'poll' &&
          (!r.seen || now >= r.seen + offlineMs) &&
          !store.get('SELECT machine FROM runner_slots WHERE runner=? AND expires>?', r.id, now),
        'Идентичность уже используется',
        409,
      )
      r.session = session
    }
    const p = store.read(pid)
    const run = reconcile(store, p, now)
    r.seen = now
    if (c.op === 'poll') r.probed = now
    saveRunner(store, pid, r)
    if (c.op === 'clean') {
      store.run('DELETE FROM runner_slots WHERE runner=? AND lease=? AND expires<=?', r.id, c.lease, now)
      return { status: 'clean' }
    }
    if (c.op === 'poll') {
      if (!run || run.state !== 'running' || r.phase !== 'ready' || !run.assigned.includes(r.id))
        return { status: 'idle' }
      const existing = run.jobs.find((j) => j.lease?.runner === r.id)?.lease
      if (existing)
        return {
          status: existing.started === undefined ? 'offer' : 'active',
          lease: existing.id,
          expires: existing.expires,
        }
      const pool = fleet(store, pid)
      const busy = new Set(slots(store).map((s) => s.machine))
      if (availability(r.harness, pool, busy, now, run.assigned).first !== r.id) return { status: 'idle' }
      const j = run.jobs.find(
        (j, i) =>
          required(run.plan.tasks[i], run.engine) === r.harness &&
          blockers(run, j, run.plan.tasks[i], now) === 'queued',
      )
      if (!j) return { status: 'idle' }
      const l = offer(j, r, now)
      store.run('INSERT INTO runner_slots VALUES(?,?,?,?,?,0)', r.machine, pid, r.id, l.id, l.expires)
      saveRunner(store, pid, r)
      saveRun(store, pid, run, now)
      log(store, pid, now, r.name, 'offer', j.id)
      return { status: 'offer', lease: l.id, expires: l.expires }
    }
    ensure(run?.state === 'running', 'Цикл остановлен', 409)
    const job = run.jobs.find((j) => j.lease?.id === c.lease)
    const l = job?.lease
    ensure(
      job &&
        l &&
        matches(l, r, c.lease, now) &&
        store.get('SELECT lease FROM runner_slots WHERE machine=? AND lease=?', r.machine, l.id),
      'Назначение недействительно',
      409,
    )
    if (c.op === 'start' || c.op === 'renew') {
      if (c.op === 'start') {
        if (l.started === undefined) log(store, pid, now, r.name, 'start', job.id)
        begin(job, now)
      } else {
        ensure(l.started !== undefined, 'Не подтверждено', 409)
        l.expires = Math.min(l.started + maxWorkMs, now + leaseMs)
      }
      store.run('UPDATE runner_slots SET started=1,expires=? WHERE lease=?', l.expires, l.id)
      saveRun(store, pid, run, now)
      return {
        status: 'active',
        lease: l.id,
        expires: l.expires,
        input: c.op === 'start' ? input(store, p, run, job) : undefined,
      }
    }
    ensure(
      l.started !== undefined && !!c.failure !== (c.output !== undefined),
      'Нет подтверждённой попытки или результата',
      409,
    )
    ensure(
      !c.finding ||
        (c.failure === 'test' &&
          job.id === 'verify' &&
          run.plan.checks.some((test) => test.key === c.finding!.key)),
      'Неизвестная проверка',
      409,
    )
    const receipt = uid()
    if (c.clean) store.run('DELETE FROM runner_slots WHERE lease=?', l.id)
    else store.run('UPDATE runner_slots SET expires=? WHERE lease=?', now, l.id)
    const value = c.failure || !c.clean ? undefined : validateOutput(run, job, c.output)
    if (value !== undefined) {
      job.result = {
        runner: r.id,
        digest: hash(value),
        time: now,
        images: job.id === 'verify' && !!JSON.parse(value).frames,
      }
      delete job.lease
      delete job.failure
      delete job.retryAt
      delete job.previous
      delete job.finding
      delete job.failedRunner
      if (run.jobs.every((j) => j.result)) run.state = 'verified'
    } else {
      fail(job, c.clean ? c.failure! : 'cleanup', now)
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
