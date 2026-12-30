import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { ensure, id, uid, Problem } from './graph.ts'
import { aiStudio, configured, googleCloud } from './models.ts'
import { personal, type Agent } from './workflow.ts'
import { hash, type Store } from './store.ts'

export const jobs = ['decision', 'draft', 'vision'] as const
export type Job = (typeof jobs)[number]
const vendors = ['opencode', 'openai', 'jev', 'gemini', 'openrouter'] as const
type Vendor = (typeof vendors)[number]
const levels = ['auto', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export type Effort = (typeof levels)[number]
export const modelName = z
  .string()
  .trim()
  .min(1)
  .max(150)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]*$/)
// How OpenCode serves the model: Chat Completions, or the Go plan with its own address.
const choice = z
  .object({
    provider: id,
    model: modelName,
    effort: z.enum(levels),
    format: z.enum(['chat', 'go']).optional(),
  })
  .strict()
export type Assignment = z.infer<typeof choice>
export type Profile = { model: string; jobs: Job[]; levels: Effort[] }
export type Provider = {
  id: string
  name: string
  host: string
  profiles: Profile[]
  // Tasks that accept any model of this provider. The provider itself lists them.
  open?: Job[]
  source: 'environment' | 'stored' | 'missing' | 'local' | 'custom'
  enabled: boolean
  local: boolean
  project?: string
  url?: string
}
// A service with the decision API of JEV, which other decision models speak too.
const serviceInput = z
  .object({
    name: z.string().trim().min(1).max(48),
    url: z.string().trim().max(200),
  })
  .strict()
const secret = z
  .string()
  .trim()
  .min(1)
  .max(8192)
  .regex(/^[\x21-\x7e]+$/)
export type Route = Assignment & { name: string; host: string; local: boolean; key: string }
const rev = z.number().int().nonnegative()
const daily = z
  .array(
    z
      .object({
        provider: id,
        model: modelName,
        limit: rev.max(1000000),
      })
      .strict(),
  )
  .max(64)
const localInput = z
  .object({
    name: z.string().trim().min(1).max(48),
    url: z.string().trim().max(200),
    model: modelName,
    vision: z.boolean(),
    reasoning: z.boolean(),
  })
  .strict()
export const operation = z.discriminatedUnion('op', [
  z.object({ op: z.literal('daily'), revision: rev, limits: daily }).strict(),
  z
    .object({
      op: z.literal('budget'),
      revision: rev,
      limit: z.number().int().nonnegative().max(1000000),
    })
    .strict(),
  z
    .object({
      op: z.literal('connect'),
      revision: rev,
      // One of the vendors, or a service that was added before and gets a new key.
      provider: id,
      secret,
      project: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .regex(/^[a-zA-Z0-9_-]+$/)
        .optional(),
    })
    .strict(),
  z.object({ op: z.literal('local'), revision: rev, details: localInput }).strict(),
  z.object({ op: z.literal('service'), revision: rev, details: serviceInput, secret }).strict(),
  z.object({ op: z.literal('disconnect'), revision: rev, provider: id }).strict(),
  z.object({ op: z.literal('enable'), revision: rev, provider: id }).strict(),
  z
    .object({ op: z.literal('assign'), revision: rev, job: z.enum(jobs), choice: choice.nullable() })
    .strict(),
])
type Local = z.infer<typeof localInput> & { id: string }
type Service = z.infer<typeof serviceInput> & { id: string; secret: string }
type State = {
  limit?: number
  daily?: z.infer<typeof daily>
  stored: Partial<Record<Vendor, { secret: string; project?: string }>>
  locals: Local[]
  // Absent in settings that a version before this kind of connection has saved.
  services?: Service[]
  disabled: string[]
  assignments: Record<Job, Assignment | null>
}
const api: Record<Vendor, { name: string; host: string; env: string }> = {
  opencode: { name: 'OpenCode', host: 'opencode.ai', env: 'OPENCODE_API_KEY' },
  openai: { name: 'OpenAI', host: 'api.openai.com', env: 'OPENAI_API_KEY' },
  jev: { name: 'TypeSafe.ai', host: 'api.typesafe.ai', env: 'JEV_API_KEY' },
  gemini: { name: 'Google Gemini', host: googleCloud, env: 'GOOGLE_ACCESS_TOKEN' },
  openrouter: { name: 'OpenRouter', host: 'openrouter.ai', env: 'OPENROUTER_API_KEY' },
}
const normal: Effort[] = ['low', 'medium', 'high']
const multimodal: Job[] = ['draft', 'vision']
// What each API can do, whichever model it runs. Semantic checks need fixed answers
// with probabilities, so they stay with the APIs that return them.
const open: Record<Vendor, Job[]> = {
  opencode: multimodal,
  openai: multimodal,
  jev: ['decision'],
  gemini: [...jobs],
  openrouter: multimodal,
}
export function isAdmin(store: Store, user: string) {
  return !!store.get('SELECT 1 FROM platform WHERE owner=?', user)
}
function read(store: Store) {
  const row = store.get<{ revision: number; body: string | null }>(
    'SELECT revision,body FROM platform WHERE singleton=1',
  )
  ensure(row, 'Create an owner first', 403)
  if (row.body) {
    const data = JSON.parse(row.body) as State
    // Versions up to 0.4.0 knew one Go model by its name and saved no format.
    const old = data.assignments.draft
    if (old?.provider === 'opencode' && old.model === 'deepseek-v4.1-flash' && !old.format)
      old.format = 'go'
    return { revision: row.revision, data }
  }
  const cfg = configured()
  const primary = cfg.local ? 'local' : cfg.jev ? 'jev' : cfg.gemini ? 'gemini' : null
  const data: State = {
    stored: {},
    locals: [],
    disabled: [],
    assignments: {
      decision: primary ? { provider: primary, model: cfg[primary]!, effort: 'auto' } : null,
      draft: cfg.llm ? { provider: 'llm', model: cfg.llm, effort: 'auto' } : null,
      vision: null,
    },
  }
  return { revision: row.revision, data }
}
// Only the operator's loopback or the explicit Docker host gateway is eligible.
// A local provider cannot receive the key of any other connection.
function localBase(raw: string) {
  const url = URL.parse(raw)
  ensure(
    url &&
      ['localhost', '127.0.0.1', '[::1]', 'host.docker.internal'].includes(url.hostname) &&
      ['http:', 'https:'].includes(url.protocol) &&
      url.port &&
      Number(url.port) >= 1024 &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      ['/', '/v1', '/v1/'].includes(url.pathname),
    'Use a local address with a port of 1024 or higher and path /v1. In Docker use host.docker.internal.',
  )
  return url.origin + '/v1'
}
// The key leaves with every request, so the address is a public name behind HTTPS.
function serviceBase(raw: string) {
  const url = URL.parse(raw)
  ensure(
    url &&
      url.protocol === 'https:' &&
      // A name with a dot whose last part is no number: no localhost and no IP address.
      /\.[a-z][a-z0-9-]*$/.test(url.hostname) &&
      !/\.(local|localhost|internal)$/.test(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash,
    'Use the public HTTPS address of the API, for example https://console.nace.ai/v1.',
  )
  // The address of the endpoint itself is accepted as well.
  const path = url.pathname.replace(/\/+$/, '').replace(/\/systemone$/, '')
  return url.origin + (path || '/v1')
}
function catalog(data: State) {
  const cfg = configured()
  const list: Provider[] = vendors.map((v) => {
    const binding = data.stored[v]
    const { name, env } = api[v]
    // A stored key without a project is one of AI Studio, whatever project the server names.
    const project =
      v === 'gemini' ? (binding ? binding.project : process.env.GOOGLE_CLOUD_PROJECT) : undefined
    const host = v === 'gemini' && binding && !project ? aiStudio : api[v].host
    const ready = !!(binding || (process.env[env] && (v !== 'gemini' || project)))
    return {
      id: v,
      name,
      host,
      profiles: [],
      open: open[v],
      project,
      enabled: ready && !data.disabled.includes(v),
      source: binding ? 'stored' : ready ? 'environment' : 'missing',
      local: false,
    }
  })
  if (cfg.local)
    list.push({
      id: 'local',
      name: 'MiniLM',
      host: new URL(process.env.NLI_URL!).host,
      enabled: !data.disabled.includes('local'),
      source: 'local',
      local: true,
      profiles: [{ model: cfg.local, jobs: ['decision'], levels: [] }],
    })
  if (cfg.llm && cfg.llmHost)
    list.push({
      id: 'llm',
      name: cfg.localDraft ? 'Qwen' : 'Chat Completions',
      host: cfg.llmHost,
      local: cfg.localDraft,
      enabled: !data.disabled.includes('llm'),
      source: cfg.localDraft ? 'local' : 'environment',
      profiles: [{ model: cfg.llm, jobs: ['draft'], levels: [] }],
    })
  for (const local of data.locals)
    list.push({
      id: local.id,
      name: local.name,
      host: new URL(local.url).host,
      url: local.url,
      source: 'custom',
      local: true,
      enabled: true,
      profiles: [
        {
          model: local.model,
          jobs: local.vision ? multimodal : ['draft'],
          levels: local.reasoning ? normal : [],
        },
      ],
    })
  for (const { id, name, url } of data.services ?? [])
    list.push({
      id,
      name,
      host: new URL(url).host,
      url,
      source: 'custom',
      local: false,
      enabled: true,
      profiles: [],
      open: open.jev,
    })
  return list
}
function selected(providers: Provider[], job: Job, a: Assignment) {
  const provider = providers.find((p) => p.id === a.provider && p.enabled)
  if (!provider || (a.format && provider.id !== 'opencode')) return null
  if (provider.open)
    return provider.open.includes(job) && (job !== 'decision' || a.effort === 'auto') ? provider : null
  const profile = provider.profiles.find((m) => m.model === a.model && m.jobs.includes(job))
  if (!profile || (a.effort !== 'auto' && !profile.levels.includes(a.effort))) return null
  return provider
}
export function ceiling(store: Store) {
  const { data } = read(store)
  const cap = process.env.MODEL_CALL_LIMIT?.trim() ? configured().limit : null
  // In daily mode this is the largest optional project cap accepted by
  // the settings form. Only an explicit project/server cap limits all-time use.
  return {
    limit: data.daily ? (cap ?? 1000000) : Math.min(data.limit ?? cap ?? 0, cap ?? 1000000),
    cap,
    daily: data.daily,
  }
}
export function routing(store: Store) {
  const { revision, data } = read(store)
  const providers = catalog(data)
  const tasks = {} as Record<Job, Route | null>
  for (const job of jobs) {
    const a = data.assignments[job]
    const provider = a && selected(providers, job, a)
    if (!a || !provider) {
      tasks[job] = null
      continue
    }
    const { host, local, name } = provider
    // Pin the destination shown on the consent screen, including after a restart.
    const key = hash(JSON.stringify([revision, job, a, host, provider.project, provider.source, local]))
    tasks[job] = { ...a, host, local, name, key }
  }
  return { revision, providers, tasks, assignments: data.assignments, ...ceiling(store) }
}
export type Overview = ReturnType<typeof routing>
function vault(store: Pick<Store, 'memoryKey' | 'file'>, creating: boolean) {
  if (store.memoryKey) return store.memoryKey
  const path = store.file + '.model-key'
  try {
    const bytes = readFileSync(path)
    ensure(bytes.length === 32, 'Check the installation key')
    return bytes
  } catch (e) {
    if (!creating || (e as NodeJS.ErrnoException).code !== 'ENOENT')
      throw new Problem('Model storage key missing. Restore from backup.', 503)
    const bytes = randomBytes(32)
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 })
    return bytes
  }
}
function seal(store: Store, provider: string, secret: string, data: State) {
  const first = !Object.keys(data.stored).length && !data.services?.length
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', vault(store, first), nonce)
  cipher.setAAD(Buffer.from(provider))
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url')
}
export function credentials(store: Store, route: Pick<Route, 'provider'>) {
  const { data } = read(store)
  const service = data.services?.find((s) => s.id === route.provider)
  if (service) return { token: unlock(store, service.id, service.secret), url: service.url }
  const v = vendors.find((k) => k === route.provider)
  if (!v) return { url: data.locals.find((l) => l.id === route.provider)?.url }
  const binding = data.stored[v]
  if (!binding) return { token: process.env[api[v].env], project: process.env.GOOGLE_CLOUD_PROJECT }
  return { token: unlock(store, v, binding.secret), project: binding.project }
}
function unlock(store: Pick<Store, 'memoryKey' | 'file'>, v: string, secret: string) {
  try {
    const b = Buffer.from(secret, 'base64url')
    const decipher = createDecipheriv('aes-256-gcm', vault(store, false), b.subarray(0, 12))
    decipher.setAAD(Buffer.from(v))
    decipher.setAuthTag(b.subarray(12, 28))
    return Buffer.concat([decipher.update(b.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    throw new Problem('Could not open the provider key. Check installation storage.', 503)
  }
}
// Check stored bindings offline without returning any credentials or calling providers.
export function verifyModelVault(file: string, body: string | null) {
  const data = body ? (JSON.parse(body) as State) : undefined
  const bindings = [
    ...Object.entries(data?.stored ?? {}),
    ...(data?.services ?? []).map((s) => [s.id, s] as const),
  ]
  for (const [name, binding] of bindings) {
    ensure(binding?.secret && unlock({ file }, name, binding.secret), 'Missing provider key')
  }
  return bindings.length
}
export function updatePlatform(store: Store, a: Agent, raw: unknown) {
  personal(a)
  ensure(isAdmin(store, a.user), 'Installation owner only', 403)
  const op = operation.parse(raw)
  return store.tx(() => {
    const { revision, data } = read(store)
    ensure(op.revision === revision, 'Settings changed. Refresh the page.', 409)
    const providers = catalog(data)
    if (op.op === 'daily') {
      const seen = new Set<string>()
      for (const { provider, model } of op.limits) {
        ensure(
          providers.some(
            (v) => v.id === provider && !v.local && (v.open || v.profiles.some((p) => p.model === model)),
          ),
          'Check the assigned model.',
        )
        const key = provider + '|' + model
        ensure(!seen.has(key), 'The model is listed twice.')
        seen.add(key)
      }
      data.daily = op.limits
      delete data.limit
    } else if (op.op === 'budget') {
      const { cap } = ceiling(store)
      ensure(cap === null || op.limit <= cap, 'Above the server limit')
      data.limit = op.limit
      delete data.daily
    } else if (op.op === 'connect') {
      ensure(op.provider === 'gemini' || !op.project, 'Specify a Google Cloud project only for Gemini')
      const service = data.services?.find((s) => s.id === op.provider)
      const vendor = vendors.find((v) => v === op.provider)
      ensure(service || vendor, 'Connection not found')
      const sealed = seal(store, op.provider, op.secret, data)
      if (service) service.secret = sealed
      if (vendor) data.stored[vendor] = { secret: sealed, project: op.project }
      data.disabled = data.disabled.filter((v) => v !== op.provider)
    } else if (op.op === 'service') {
      const services = (data.services ??= [])
      ensure(services.length < 16, 'Up to 16 decision models can be added')
      const url = serviceBase(op.details.url)
      ensure(
        !providers.some((p) => p.name.toLowerCase() === op.details.name.toLowerCase()),
        'This name is already taken',
      )
      const id = uid()
      services.push({ name: op.details.name, url, id, secret: seal(store, id, op.secret, data) })
    } else if (op.op === 'local') {
      ensure(data.locals.length < 16, 'Up to 16 local providers can be added')
      ensure(
        !providers.some((p) => p.name.toLowerCase() === op.details.name.toLowerCase()),
        'This name is already taken',
      )
      data.locals.push({ ...op.details, id: uid(), url: localBase(op.details.url) })
    } else if (op.op === 'assign') {
      if (op.choice)
        ensure(
          selected(providers, op.job, op.choice),
          'Provider, model, or reasoning level incompatible with this task',
        )
      data.assignments[op.job] = op.choice
    } else {
      const target = providers.find((p) => p.id === op.provider)
      ensure(target && target.source !== 'missing', 'Connection not found')
      if (op.op === 'enable') data.disabled = data.disabled.filter((v) => v !== target.id)
      else {
        if (target.source === 'custom') {
          data.locals = data.locals.filter((p) => p.id !== target.id)
          data.services = data.services?.filter((p) => p.id !== target.id)
          data.daily = data.daily?.filter((d) => d.provider !== target.id)
        } else {
          if (target.source === 'stored') delete data.stored[target.id as Vendor]
          if (!data.disabled.includes(target.id)) data.disabled.push(target.id)
        }
        for (const job of jobs)
          if (data.assignments[job]?.provider === target.id) data.assignments[job] = null
      }
    }
    store.run(
      'UPDATE platform SET revision=?,body=? WHERE singleton=1',
      revision + 1,
      JSON.stringify(data),
    )
    store.run(
      'INSERT INTO platform_events VALUES(?,?,?,?)',
      revision + 1,
      Date.now(),
      op.op,
      op.op === 'assign'
        ? op.job
        : op.op === 'local' || op.op === 'service'
          ? op.details.name
          : op.op === 'budget'
            ? String(op.limit)
            : op.op === 'daily'
              ? JSON.stringify(op.limits)
              : op.provider,
    )
  })
}
