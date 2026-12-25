import { z } from 'zod'
import { id, ensure, Problem } from './graph.ts'
import { hash, type Store } from './store.ts'
import { routing } from './providers.ts'
import { policy, reserveCall } from './integrations.ts'
import { find, fresh, head, personal, logEvent, semanticPlan, type Agent } from './workflow.ts'
import { semanticReview } from './carry.ts'
import { inspectionRubric, questionMark, batch, separate, type Reviewable } from './inspection.ts'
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
    return { p, task, c, target: target as Reviewable & typeof target }
  }
  const { p, task, target } = pinned()
  const { language } = p
  const { plan, status } = semanticReview(p, target, true, task)
  const { next: questions, followUp } = status
  ensure(questions.length > 0, 'There are no pending questions.')
  const packet = batch(plan, questions, task.provider, followUp)
  ensure(hash(JSON.stringify(packet)) === body.disclosure, 'Run checks again', 409)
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
      const { p, target, c } = pinned()
      // What to ask next can depend on other versions by now. The answers are paid, and
      // each counts as long as this version still asks the same. In another language of
      // the project a table reads differently. Then only a conflict is kept.
      const now = semanticPlan(p, target, true)
      const mark = (at: typeof plan, i: number) => questionMark(at, i, task.provider)
      const answers = result.answers.filter(
        ({ index, verdict }) => verdict === 'conflict' || mark(now, index) === mark(plan, index),
      )
      target.rounds ??= []
      target.rounds.push({
        provider: task.provider,
        model: result.model ?? task.model,
        rubric: inspectionRubric,
        requestedModel: task.model,
        wording: followUp ? 'clarify-1' : 'focused-1',
        author: a.name,
        time: Date.now(),
        language: language ?? 'ru',
        ...(result.model && !separate(task.provider) && { saw: questions.map((i) => mark(plan, i)!) }),
        answers: answers.map((a) => ({
          ...a,
          ...(plan.checks[a.index].noTables && { noTables: true }),
          // Without the name of the model nobody can say later whether it is the same.
          ...(result.model && { asked: mark(plan, a.index) }),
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
