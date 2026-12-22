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
export function validateOutput(run: Run, job: Job, value: unknown) {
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
      'Нужен автономный HTML',
    )
  return data
}
