import { z } from 'zod'
import { ensure, id, Problem } from './graph.ts'
import { configured, providers } from './models.ts'
import { jobs, routing, ceiling, type Job } from './providers.ts'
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
  ensure(settings.limit === null || settings.limit <= ceiling(store).limit, 'Выше лимита установки')
  ensure(
    !settings.mcpCompare ||
      (routing(store).tasks.decision?.provider === 'local' && !settings.disabled.includes('local')),
    'Нужна локальная модель сравнения',
  )
  store.tx(() => {
    const p = store.read(pid)
    ensure(settings.revision === policy(p).revision, 'Настройки изменились. Обновите страницу.', 409)
    p.models = { ...settings, revision: settings.revision + 1 }
    logEvent(
      p,
      a.name,
      'Изменены настройки моделей · MCP ' +
        (settings.mcpCompare ? 'с локальным сравнением' : 'без сравнения') +
        ' · лимит ' +
        routes(store, p).limit +
        ' · отключены ' +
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
  ensure(a.role !== 'viewer', 'Только чтение', 403)
  const probe = 'probe' in body
  const job: Job = 'job' in body ? body.job : body.provider === 'llm' ? 'draft' : 'decision'
  const catalog = routing(store)
  const task = catalog.tasks[job]
  if (probe || job !== 'decision' || task?.provider !== 'local') personal(a)
  if (a.channel === 'mcp')
    ensure(policy(p).mcpCompare && task?.provider === 'local', 'Локальное сравнение недоступно', 403)
  if (
    'provider' in body &&
    (body.provider === 'jev' ||
      body.provider === 'gemini' ||
      (body.provider === 'llm' && !cfg.localDraft)) &&
    cfg.limit === 0 &&
    probe
  )
    throw new Problem('Лимит вызовов исчерпан', 429)
  ensure(task, 'Назначьте модель этой задаче в подключениях')
  if ('routeKey' in body)
    ensure(body.routeKey === task.key, 'Назначение изменилось. Проверьте модель и адресата заново.', 409)
  else {
    ensure(body.provider === task.provider, 'Назначение изменилось. Обновите страницу.', 409)
    ensure(
      task.local || catalog.revision === 0,
      'Для внешней модели обновите страницу и подтвердите адресата',
      409,
    )
  }
  const category = job === 'decision' ? (task.provider as (typeof providers)[number]) : 'llm'
  ensure(!policy(p).disabled.includes(category), 'Модель отключена в проекте')
  let source = job === 'vision' ? sampleImage : 'Студия открыта утром.'
  let target = job === 'decision' ? 'По утрам студия работает.' : undefined
  if (!probe) {
    const b = find(p.branches, body.branch)
    ensure(b.state === 'open' && ref(b).rev === body.revision, 'Изменилась версия ветки', 409)
    const graph = head(b).graph
    const card = find(graph, body.source)
    const image = 'image' in body ? body.image : undefined
    ensure(job === 'vision' ? !!image : !image, 'Проверьте вложение')
    source = job === 'vision' ? image! : card.text
    if (job === 'vision') imageData(source)
    ensure(source.trim(), 'Нужно описание')
    if (job === 'decision') {
      target = find(graph, body.target ?? '').text
      ensure(body.target !== card.id && target.trim(), 'Выберите два разных непустых текста')
    } else ensure(!body.target, 'Лишнее описание')
  }
  const run = body.intent
  const route = task.local ? (job === 'decision' ? 'local' : 'draft-local') : task.provider
  store.tx(() => {
    ensure(
      !store.get('SELECT id FROM evaluations WHERE id=?', run),
      'Запрос уже принят. Откройте журнал моделей.',
      409,
    )
    if (!task.local) ensure(countExternal(store, pid) < cfg.limit, 'Лимит вызовов исчерпан', 429)
    store.run(
      'INSERT INTO evaluations(id,project,author,branch,revision,source,target,provider,status,time,assignment) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      run,
      pid,
      a.name + (a.channel === 'mcp' ? ' · MCP' : ''),
      probe ? '' : body.branch,
      probe ? 0 : body.revision,
      probe ? '' : body.source,
      probe || job !== 'decision' ? '' : body.target!,
      route,
      'pending',
      Date.now(),
      JSON.stringify({ job, provider: task.name, model: task.model, effort: task.effort }),
    )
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
    throw new Problem('Нет достоверного ответа. Проверьте настройки модели или продолжите вручную.', 502)
  }
}
