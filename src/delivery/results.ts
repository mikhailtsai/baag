import { inspectApplication, sameShape } from '../product/contract.ts'
import { inspectBundle } from './repository.ts'
import { stableJson } from './plan.ts'
import { z } from 'zod'
import { equal, ensure } from '../graph.ts'
import { hash, type Store } from '../store.ts'
import type { Job, Run } from './dispatch.ts'
import { outputLimit } from './protocol.ts'

export function output(store: Store, run: Run, id: string) {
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
    'No confirmed result',
    409,
  )
  return previous.output
}
export function artifact(store: Store, run: Run) {
  ensure(run.state === 'verified', 'Verify the build first', 409)
  return output(store, run, 'build')
}
export function frame(store: Store, run: Run, width: 390 | 1280) {
  ensure(run.state === 'verified' && run.jobs.at(-1)?.result?.images, 'Screenshot unavailable', 404)
  const { frames } = JSON.parse(output(store, run, 'verify'))
  return Buffer.from(frames[width === 390 ? 1 : 0], 'base64')
}
export function priorApplication(db: Store, run: Run) {
  if (!run.service?.base) return
  const row = db.get<{ body: string }>(
    'SELECT body FROM delivery_runs WHERE id=? AND project=?',
    run.service.base,
    run.service.target.projectId,
  )
  ensure(row, 'No confirmed result', 409)
  const previous = JSON.parse(row.body) as Run
  ensure(
    previous.service?.target.service === run.service.target.service,
    'The package or its criteria changed',
    409,
  )
  return artifact(db, previous)
}
export function validateOutput(run: Run, job: Job, value: unknown, store?: Store) {
  if (job.id === 'verify') {
    const build = run.jobs.find((j) => j.id === 'build')!
    const proof = z
      .object({
        digest: z.string(),
        service: z
          .array(z.object({ key: z.string(), revision: z.literal(1), result: z.string() }).strict())
          .optional(),
        frames: z.array(z.string().min(8).max(200000).base64().startsWith('/9j/')).length(2).optional(),
        checks: z.array(z.object({ key: z.string(), observed: z.string() }).strict()),
      })
      .strict()
      .parse(value)
    ensure(
      proof.digest === build.result?.digest &&
        (run.service
          ? equal(
              proof.service,
              run.plan.checks.map((c) => ({ key: c.key, revision: 1, result: c.expected })),
            )
          : !proof.service) &&
        equal(
          proof.checks,
          run.plan.checks.map((c) => ({ key: c.key, observed: c.expected })),
        ),
      'The evidence does not match this task',
      409,
    )
    return JSON.stringify(proof)
  }
  if (run.service && job.id === 'build') {
    const app = inspectApplication(value, run.plan.checks)
    const prior = store && priorApplication(store, run)
    if (prior)
      ensure(sameShape(JSON.parse(prior).initial, app.initial), 'The package or its criteria changed', 409)
    return stableJson(app)
  }
  if (run.repository && job.id === 'build') {
    const bundle = inspectBundle(typeof value === 'string' ? JSON.parse(value) : value, run.repository)
    return stableJson(bundle)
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
      'A self-contained HTML page is required',
    )
  return data
}
