import { inspectBundle } from './repository.ts'
import { stableJson } from './plan.ts'
import { z } from 'zod'
import { equal, ensure } from '../graph.ts'
import { hash, type Store } from '../store.ts'
import type { Job, Run } from './dispatch.ts'
import { builtReference, verdict } from './protocol.ts'
import { outputLimit } from '../limits.ts'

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
export function builtResult(store: Store, run: Run) {
  if (run.engine !== 'agent') return
  if (!run.jobs.find((j) => j.id === 'build')?.result) return
  return builtReference.parse(JSON.parse(output(store, run, 'build')))
}
// What confirmed a verified result, also after later releases. A browser records
// the outcome it saw, an own checker may add its own words.
export function proof(store: Store, run: Run) {
  ensure(run.state === 'verified', 'Verify the build first', 409)
  const { result, history } = run.jobs.at(-1)!
  const { checks } = z
    .object({
      checks: z.array(
        z.object({ key: z.string(), observed: z.string().optional(), evidence: z.string().optional() }),
      ),
    })
    .parse(JSON.parse(output(store, run, 'verify')))
  const found = new Map(checks.map((c) => [c.key, c.evidence ?? c.observed]))
  return {
    release: run.plan.release,
    time: result?.time ?? history?.at(-1)?.ended,
    digest: run.jobs.find((j) => j.id === 'build')?.result?.digest,
    images: !!result?.images,
    result: builtResult(store, run),
    examples: run.plan.checks.map(({ key, item, title, label, expected }) => ({
      key,
      item,
      title,
      label,
      expected,
      evidence: found.get(key),
    })),
  }
}
export type Proof = ReturnType<typeof proof>
// An own agent returns a reference and an own checker returns a verdict. The
// studio checks that both are complete. It cannot repeat the work.
function validateOwn(run: Run, job: Job, value: unknown) {
  if (job.id === 'build')
    return stableJson(builtReference.parse(typeof value === 'string' ? JSON.parse(value) : value))
  const build = run.jobs.find((j) => j.id === 'build')!
  const proof = z.object({ digest: z.string(), checks: verdict }).strict().parse(value)
  ensure(
    proof.digest === build.result?.digest &&
      equal(
        proof.checks.map(({ key, passed }) => ({ key, passed })),
        run.plan.checks.map(({ key }) => ({ key, passed: true })),
      ),
    'The evidence does not match this task',
    409,
  )
  return JSON.stringify(proof)
}
export function validateOutput(run: Run, job: Job, value: unknown) {
  if (run.engine === 'agent' && (job.id === 'build' || job.id === 'verify'))
    return validateOwn(run, job, value)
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
      'The evidence does not match this task',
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
      'A self-contained HTML page is required',
    )
  return data
}
