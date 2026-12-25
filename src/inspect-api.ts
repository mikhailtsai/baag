import { z } from 'zod'
import { id, ensure, Problem } from './graph.ts'
import { hash, type Store } from './store.ts'
import { routing } from './providers.ts'
import { policy, reserveCall } from './integrations.ts'
import { find, fresh, head, personal, logEvent, type Agent } from './workflow.ts'
import { semanticReview } from './carry.ts'
import { inspectionRubric, questionMark, batch, type Reviewable } from './inspection.ts'
import { decide } from './decision.ts'

export const requestSchema = z
  .object({
    intent: id,
    // Who agreed to send. Another person may have signed in to the same browser since.
    user: id.optional(),
    consent: z.literal(true),
    routeKey: id,
    disclosure: id,
    type: z.enum(['branch', 'candidate']),
    id,
    revision: z.number().int().positive(),
    round: z.number().int().nonnegative(),
  })
  .strict()
const inFlight = new Set<string>()
export async function inspect(store: Store, pid: string, access: () => Agent, raw: unknown) {
  const body = requestSchema.parse(raw)
  const a = access()
  personal(a)
  ensure(body.user, 'BAAG was updated. Reload the page.', 409)
  ensure(a.user === body.user, 'Another person signed in. Reload the page.', 403)
  function pinned() {
    const p = store.read(pid)
    const task = routing(store).tasks.decision
    ensure(
      task &&
        task.key === body.routeKey &&
        (task.provider === 'jev' || task.provider === 'gemini') &&
        !policy(p).disabled.includes(task.provider),
      'Assignment changed. Verify the model and recipient again.',
      409,
    )
    const c = body.type === 'candidate' ? find(p.candidates, body.id) : undefined
    const b = c ? undefined : find(p.branches, body.id)
    ensure(
      c
        ? fresh(c) && c.review === body.revision
        : b!.state === 'open' && b!.versions.length === body.revision,
      'Branch version changed',
      409,
    )
    const target = c ?? head(b!)
    ensure(
      target.base === p.releases.length && (target.rounds?.length ?? 0) === body.round,
      'Run checks again',
      409,
    )
    const { plan, status } = semanticReview(p, target, true, task)
    const { next, followUp } = status
    ensure(next.length > 0, 'There are no pending questions.')
    const packet = batch(plan, next, task.provider, followUp)
    ensure(hash(JSON.stringify(packet)) === body.disclosure, 'Run checks again', 409)
    return { p, task, c, target: target as Reviewable, plan, packet, followUp }
  }
  const { p, task, packet, followUp } = pinned()
  const key = pid + ':' + body.type + ':' + body.id
  ensure(!inFlight.has(key), 'Request accepted already. Open the model log.', 409)
  reserveCall(
    store,
    p,
    a,
    task,
    'decision',
    body.intent,
    { branch: body.id, revision: body.revision, source: '', target: '' },
    'inspection',
  )
  inFlight.add(key)
  let sent = false
  try {
    const result = await decide(store, task, packet, () => (sent = true))
    // Where the next call of the same run goes on.
    const next = store.tx(() => {
      const user = access()
      personal(user)
      ensure(user.user === a.user, 'Session changed', 403)
      const { p, target, plan, c } = pinned()
      target.rounds ??= []
      target.rounds.push({
        provider: task.provider,
        model: result.model ?? task.model,
        rubric: inspectionRubric,
        requestedModel: task.model,
        wording: followUp ? 'clarify-1' : 'focused-1',
        author: a.name,
        time: Date.now(),
        answers: result.answers.map((a) => ({
          ...a,
          ...(plan.checks[a.index].noTables && { noTables: true }),
          asked: questionMark(plan, a.index, task.provider),
        })),
      })
      // A release challenge issued before these results is no longer valid.
      if (c) {
        delete c.signoff
        c.review++
      }
      logEvent(
        p,
        a.name,
        (p.language === 'en' ? 'Semantic review' : 'Смысловая проверка') +
          ' · ' +
          task.model +
          ' · ' +
          result.answers.length,
      )
      store.save(p)
      store.run("UPDATE evaluations SET status='ok' WHERE id=?", body.intent)
      return { revision: c?.review ?? body.revision, round: target.rounds.length }
    })
    return { run: body.intent, ...next }
  } catch (error) {
    store.run("UPDATE evaluations SET status='failed' WHERE id=? AND status='pending'", body.intent)
    const problem =
      error instanceof Problem
        ? error
        : new Problem('No reliable answer. Check model settings or proceed manually.', 502)
    problem.sent = sent
    throw problem
  } finally {
    inFlight.delete(key)
  }
}
