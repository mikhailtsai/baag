import { z } from 'zod'
import { ensure, id, Problem } from './graph.ts'
import { dialect } from './inspection.ts'
import { configured, providers } from './models.ts'
import { jobs, routing, ceiling, type Route, type Job } from './providers.ts'
import { infer, imageData, sampleImage } from './inference.ts'
import { find, head, logEvent, personal, ref, type Agent, type Project } from './workflow.ts'
import type { Store } from './store.ts'

export const modelNames = [...providers, 'llm'] as const
export const settingsSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    disabled: z.array(z.enum(modelNames)).max(modelNames.length),
    limit: z.number().int().nonnegative().nullable(),
    mcpCompare: z.boolean(),
  })
  .strict()
export type ModelSettings = z.infer<typeof settingsSchema>
export function policy(p: Project): ModelSettings {
  return p.models ?? { revision: 0, disabled: [], limit: null, mcpCompare: false }
}
export function routes(store: Store, p: Project) {
  const settings = policy(p)
  const cfg = configured()
  for (const key of settings.disabled) cfg[key] = null
  const limit = ceiling(store).limit
  cfg.limit = Math.min(limit, settings.limit ?? limit)
  return cfg
}
export function setPolicy(store: Store, pid: string, a: Agent, data: unknown) {
  personal(a)
  const settings = settingsSchema.parse(data)
  ensure(
    settings.limit === null || settings.limit <= ceiling(store).limit,
    'Above the installation limit',
  )
  ensure(
    !settings.mcpCompare ||
      (routing(store).tasks.decision?.provider === 'local' && !settings.disabled.includes('local')),
    'Local comparison model required',
  )
  store.tx(() => {
    const p = store.read(pid)
    ensure(settings.revision === policy(p).revision, 'Settings changed. Refresh the page.', 409)
    p.models = { ...settings, revision: settings.revision + 1 }
    logEvent(
      p,
      a.name,
      'Model settings changed · MCP ' +
        (settings.mcpCompare ? 'with local comparison' : 'without comparison') +
        ' · limit ' +
        (settings.limit ?? 'set by the installation') +
        ' · disabled ' +
        (settings.disabled.join(', ') || '—'),
    )
    store.save(p)
  })
}
export function countExternal(store: Store, pid: string) {
  return store.get<{ n: number }>(
    "SELECT count(*) n FROM evaluations WHERE project=? AND provider NOT IN ('local','draft-local')",
    pid,
  )!.n
}
// A request is charged when reserved, even on timeout or provider failure.
// A shared model assigned to multiple jobs has one counter in this project.
export function allowance(
  store: Store,
  p: Project,
  task: Pick<Route, 'provider' | 'model'>,
  now = Date.now(),
) {
  const { daily, cap, limit } = ceiling(store)
  const total = countExternal(store, p.id)
  const projectCap = policy(p).limit
  if (!daily) {
    const lifetime = Math.min(limit, projectCap ?? limit)
    return {
      used: total,
      limit: lifetime,
      remaining: Math.max(0, lifetime - total),
      reset: null,
      lifetime,
    }
  }
  const lifetime = projectCap === null ? cap : Math.min(cap ?? projectCap, projectCap)
  const start = Math.floor(now / 86400000) * 86400000
  const max = daily.find((d) => d.provider === task.provider && d.model === task.model)?.limit ?? 0
  const used = store.get<{ n: number }>(
    `SELECT count(*) n FROM evaluations
    WHERE project=? AND provider=? AND time>=? AND time<? AND json_extract(assignment,'$.model')=?`,
    p.id,
    task.provider,
    start,
    start + 86400000,
    task.model,
  )!.n
  return {
    used,
    limit: max,
    remaining: Math.max(0, Math.min(max - used, (lifetime ?? Infinity) - total)),
    reset: start + 86400000,
    lifetime,
  }
}
export function reserveCall(
  store: Store,
  p: Project,
  a: Agent,
  task: Route,
  job: Job,
  run: string,
  record: { branch: string; revision: number; source: string; target: string },
  purpose = 'assistant',
) {
  const route = task.local ? (job === 'decision' ? 'local' : 'draft-local') : task.provider
  store.tx(() => {
    const now = Date.now()
    ensure(
      !store.get('SELECT id FROM evaluations WHERE id=?', run),
      'Request accepted already. Open the model log.',
      409,
    )
    if (!task.local) ensure(allowance(store, p, task, now).remaining > 0, 'Call limit reached', 429)
    store.run(
      'INSERT INTO evaluations(id,project,author,branch,revision,source,target,provider,status,time,assignment) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      run,
      p.id,
      a.name + (a.channel === 'mcp' ? ' · MCP' : ''),
      record.branch,
      record.revision,
      record.source,
      record.target,
      route,
      'pending',
      now,
      JSON.stringify({ job, provider: task.name, model: task.model, effort: task.effort, purpose }),
    )
  })
}
const common = { intent: id, consent: z.literal(true) }
const description = {
  branch: id,
  revision: z.number().int().positive(),
  source: id,
  target: id.optional(),
}
const assigned = { ...common, job: z.enum(jobs), routeKey: id }
const legacy = { ...common, provider: z.enum(modelNames) }
export const evaluation = z.union([
  z.object({ ...assigned, ...description, image: z.string().max(2800000).optional() }).strict(),
  z.object({ ...assigned, probe: z.literal(true) }).strict(),
  z.object({ ...legacy, ...description }).strict(),
  z.object({ ...legacy, probe: z.literal(true) }).strict(),
])
export async function evaluateModel(
  store: Store,
  pid: string,
  a: Agent,
  body: z.infer<typeof evaluation>,
) {
  const p = store.read(pid)
  const cfg = routes(store, p)
  ensure(a.role !== 'viewer', 'Read only', 403)
  const probe = 'probe' in body
  const job: Job = 'job' in body ? body.job : body.provider === 'llm' ? 'draft' : 'decision'
  const catalog = routing(store)
  const task = catalog.tasks[job]
  if (probe || job !== 'decision' || task?.provider !== 'local') personal(a)
  if (a.channel === 'mcp')
    ensure(policy(p).mcpCompare && task?.provider === 'local', 'Local comparison unavailable', 403)
  if (
    'provider' in body &&
    (body.provider === 'jev' ||
      body.provider === 'gemini' ||
      (body.provider === 'llm' && !cfg.localDraft)) &&
    cfg.limit === 0 &&
    probe
  )
    throw new Problem('Call limit reached', 429)
  ensure(task, 'Assign a model to this task in Connections')
  if ('routeKey' in body)
    ensure(body.routeKey === task.key, 'Assignment changed. Verify the model and recipient again.', 409)
  else {
    ensure(body.provider === task.provider, 'Assignment changed. Refresh the page.', 409)
    ensure(task.local || catalog.revision === 0, 'Refresh and confirm the external provider', 409)
  }
  const category = job === 'decision' ? dialect(task.provider) : 'llm'
  ensure(!policy(p).disabled.includes(category), 'Model disabled in this project')
  let source = job === 'vision' ? sampleImage : 'The studio is open in the morning.'
  let target = job === 'decision' ? 'In the mornings the studio is open.' : undefined
  if (!probe) {
    const b = find(p.branches, body.branch)
    ensure(b.state === 'open' && ref(b).rev === body.revision, 'Branch version changed', 409)
    const graph = head(b).graph
    const card = find(graph, body.source)
    const image = 'image' in body ? body.image : undefined
    ensure(job === 'vision' ? !!image : !image, 'Check the attachment')
    source = job === 'vision' ? image! : card.text
    if (job === 'vision') imageData(source)
    ensure(source.trim(), 'Description required')
    if (job === 'decision') {
      target = find(graph, body.target ?? '').text
      ensure(body.target !== card.id && target.trim(), 'Select two different, nonempty texts')
    } else ensure(!body.target, 'Extra description')
  }
  const run = body.intent
  reserveCall(store, p, a, task, job, run, {
    branch: probe ? '' : body.branch,
    revision: probe ? 0 : body.revision,
    source: probe ? '' : body.source,
    target: probe || job !== 'decision' ? '' : body.target!,
  })
  try {
    const result = await infer(store, task, job, source, target, p.language)
    store.run(
      "UPDATE evaluations SET status='ok',result=? WHERE id=?",
      JSON.stringify(probe ? null : result),
      run,
    )
    return probe ? { run, ok: true } : { run, result }
  } catch (err) {
    store.run("UPDATE evaluations SET status='failed' WHERE id=? AND status='pending'", run)
    if (err instanceof Problem) throw err
    throw new Problem('No reliable answer. Check model settings or proceed manually.', 502)
  }
}
