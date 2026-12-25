import { z } from 'zod'
import type { Case } from './acceptance.ts'
import { ensure } from './graph.ts'
import { hash, type Store } from './store.ts'

// Earlier versions of BAAG built and checked releases. Their results stay with
// the release and can be read. Nothing here starts, repeats or confirms work.
type Job = {
  id: string
  previous?: string
  result?: { runner: string; digest: string; time?: number; images?: boolean }
  history?: { ended?: number }[]
}
type Run = {
  id: string
  engine: string
  owner?: string
  started?: number
  repository?: unknown
  service?: unknown
  jobs: Job[]
  plan: { checks: Case[] }
}
const checked = z.object({
  checks: z.array(
    z.object({ key: z.string(), observed: z.string().optional(), evidence: z.string().optional() }),
  ),
  frames: z.array(z.string()).optional(),
})
const reference = z.object({
  reference: z.object({ kind: z.string(), id: z.string(), url: z.string().optional() }),
  summary: z.string().optional(),
})

export const earlierResults = (store: Store, pid: string) =>
  store
    .all<{ release: number }>(
      "SELECT release FROM delivery_runs WHERE project=? AND json_extract(body,'$.state')='verified' ORDER BY release DESC",
      pid,
    )
    .map((r) => r.release)

function find(store: Store, pid: string, release: number): Run {
  const row = store.get<{ body: string }>(
    "SELECT body FROM delivery_runs WHERE project=? AND release=? AND json_extract(body,'$.state')='verified'",
    pid,
    release,
  )
  ensure(row, 'No result of an earlier version', 404)
  return JSON.parse(row.body)
}
function output(store: Store, run: Run, id: 'build' | 'verify') {
  const saved = store.get<{ output: string }>(
    'SELECT output FROM delivery_results WHERE run=? AND job=? AND output IS NOT NULL ORDER BY rowid DESC LIMIT 1',
    run.id,
    id,
  )
  const job = run.jobs.find((j) => j.id === id)
  ensure(
    saved && hash(saved.output) === (job?.result?.digest ?? job?.previous),
    'No confirmed result',
    409,
  )
  return saved.output
}
export function earlierFile(store: Store, pid: string, release: number) {
  const run = find(store, pid, release)
  const page = !run.repository && !run.service && run.engine !== 'agent'
  return {
    body: output(store, run, 'build'),
    name: 'BAAG-R' + release + (page ? '.html.txt' : '.baag.json'),
  }
}
export function earlierImage(store: Store, pid: string, release: number, narrow: boolean) {
  const { frames } = checked.parse(JSON.parse(output(store, find(store, pid, release), 'verify')))
  const image = frames?.[narrow ? 1 : 0]
  ensure(image, 'Screenshot unavailable', 404)
  return Buffer.from(image, 'base64')
}
export function earlierResult(store: Store, pid: string, release: number) {
  const run = find(store, pid, release)
  const { checks, frames } = checked.parse(JSON.parse(output(store, run, 'verify')))
  const said = new Map(checks.map((c) => [c.key, c.evidence ?? c.observed]))
  const build = run.jobs.find((j) => j.id === 'build')?.result
  const last = run.jobs.find((j) => j.id === 'verify')
  const made = build && machine(store, build.runner)
  const checker = last?.result && machine(store, last.result.runner)
  return {
    release,
    time: last?.result?.time ?? last?.history?.at(-1)?.ended,
    owner: run.owner,
    made,
    checker,
    digest: build?.digest,
    images: !!frames?.length,
    ...(run.engine === 'agent'
      ? { result: reference.parse(JSON.parse(output(store, run, 'build'))) }
      : {}),
    examples: run.plan.checks.map(({ key, item, title, label, expected }) => ({
      key,
      item,
      title,
      label,
      expected,
      evidence: said.get(key),
    })),
  }
}
export type EarlierResult = ReturnType<typeof earlierResult>
const machine = (store: Store, id: string) =>
  store.get<{ name: string | null }>(
    "SELECT json_extract(body,'$.name') AS name FROM runner_keys WHERE id=?",
    id,
  )?.name ?? undefined
