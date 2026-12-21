import { z } from 'zod'
import { ensure, id, Problem, type Item } from './graph.ts'
import { compare, configured, draft, providers } from './models.ts'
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
export function routes(p: Project) {
  const settings = policy(p)
  const cfg = configured()
  for (const key of settings.disabled) cfg[key] = null
  cfg.limit = Math.min(cfg.limit, settings.limit ?? cfg.limit)
  return cfg
}
export function setPolicy(store: Store, pid: string, a: Agent, data: unknown) {
  personal(a)
  const settings = settingsSchema.parse(data)
  ensure(settings.limit === null || settings.limit <= configured().limit, 'Выше лимита установки')
  ensure(
    !settings.mcpCompare || (configured().local && !settings.disabled.includes('local')),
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
        routes(p).limit +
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
const common = { intent: id, provider: z.enum(modelNames), consent: z.literal(true) }
export const evaluation = z.union([
  z
    .object({
      ...common,
      branch: id,
      revision: z.number().int().positive(),
      source: id,
      target: id.optional(),
    })
    .strict(),
  z.object({ ...common, probe: z.literal(true) }).strict(),
])
export async function evaluateModel(
  store: Store,
  pid: string,
  a: Agent,
  body: z.infer<typeof evaluation>,
) {
  const p = store.read(pid)
  const cfg = routes(p)
  ensure(a.role !== 'viewer', 'Только чтение', 403)
  const probe = 'probe' in body
  if (probe || body.provider !== 'local') personal(a)
  if (a.channel === 'mcp')
    ensure(
      policy(p).mcpCompare && body.provider === 'local',
      'Владелец отключил сравнение через MCP',
      403,
    )
  ensure(cfg[body.provider], 'Модель не подключена к проекту')
  let source: Pick<Item, 'text'> = { text: 'Студия открыта утром.' }
  let target: Pick<Item, 'text'> | undefined = { text: 'По утрам студия работает.' }
  if (!probe) {
    const b = find(p.branches, body.branch)
    ensure(b.state === 'open' && ref(b).rev === body.revision, 'Изменилась версия ветки', 409)
    const g = head(b).graph
    source = find(g, body.source)
    target = body.provider === 'llm' ? undefined : find(g, body.target ?? '')
    ensure(
      source.text.trim() && (!target || (target.text.trim() && body.source !== body.target)),
      'Выберите два разных непустых текста',
    )
  }
  const run = body.intent
  const route = body.provider === 'llm' && cfg.localDraft ? 'draft-local' : body.provider
  store.tx(() => {
    ensure(
      !store.get('SELECT id FROM evaluations WHERE id=?', run),
      'Запрос уже принят. Откройте журнал моделей.',
      409,
    )
    if (route !== 'local' && route !== 'draft-local')
      ensure(countExternal(store, pid) < cfg.limit, 'Лимит вызовов исчерпан', 429)
    store.run(
      'INSERT INTO evaluations VALUES(?,?,?,?,?,?,?,?,?,NULL,?)',
      run,
      pid,
      a.name + (a.channel === 'mcp' ? ' · MCP' : ''),
      probe ? '' : body.branch,
      probe ? 0 : body.revision,
      probe ? '' : body.source,
      probe || body.provider === 'llm' ? '' : body.target!,
      route,
      'pending',
      Date.now(),
    )
  })
  try {
    const result =
      body.provider === 'llm' ? await draft(source.text) : await compare(body.provider, source, target!)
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
