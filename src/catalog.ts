import { z } from 'zod'
import { ensure, Problem } from './graph.ts'
import { evaluated } from './inspection.ts'
import { gemini, signed, wrongKey } from './models.ts'
import { credentials, isAdmin, modelName, routing, type Assignment } from './providers.ts'
import { personal, type Agent } from './workflow.ts'
import type { Store } from './store.ts'

// The provider says what its key can use. BAAG adds one name of its own: TypeSafe.ai lists
// only names that move to another version, but takes the exact one that BAAG was measured with.
const lists: Record<string, string> = {
  openai: 'https://api.openai.com/v1/models',
  opencode: 'https://opencode.ai/inference/v1/models',
  openrouter: 'https://openrouter.ai/api/v1/models',
  jev: 'https://api.typesafe.ai/v1/models',
}
const goList = 'https://opencode.ai/inference/go/v1/models'
// How AI Studio names the two requests that BAAG makes.
const decides = 'createDecision'
const writes = 'generateContent'
const names = z.array(z.string()).optional().catch(undefined)
const text = z.string().nullish().catch(undefined)
const entry = z.object({
  id: text,
  name: text,
  type: text,
  created: z.number().nullish().catch(undefined),
  release_date: text,
  shutdown_date: text,
  modalities: z.object({ input: names, output: names }).nullish().catch(undefined),
  architecture: z
    .object({ input_modalities: names, output_modalities: names })
    .nullish()
    .catch(undefined),
  supportedGenerationMethods: names,
  api: z.record(z.string(), z.unknown()).nullish().catch(undefined),
})
const entries = z.array(entry).max(5000)
const reply = z.union([
  z.object({ data: entries }).transform((r) => r.data),
  z.object({ models: entries }).transform((r) => r.models),
  z.object({ publisherModels: entries }).transform((r) => r.publisherModels),
])
// images is absent when the provider does not say. OpenAI lists names only.
// decides and writes are absent when it does not say which requests the model answers.
export type Offer = {
  id: string
  decides?: boolean
  writes?: boolean
  images?: boolean
  ends?: string
  format?: Assignment['format']
}

export function offers(provider: string, raw: unknown, now = Date.now(), go = false): Offer[] {
  // A service added by address names its decision models in its own way.
  const added = provider !== 'gemini' && !Object.hasOwn(lists, provider)
  const found: Offer[] = reply
    .parse(raw)
    .map((m) => ({
      ...m,
      // Google returns publishers/google/models/NAME, TypeSafe.ai only a name.
      id: m.id ?? m.name?.split('/').at(-1) ?? '',
      since: m.created ?? (Date.parse(m.release_date ?? '') / 1000 || 0),
    }))
    .filter((m) => {
      const output = m.modalities?.output ?? m.architecture?.output_modalities
      const methods = m.supportedGenerationMethods
      const protocols = go ? ['chat-completions'] : ['responses', 'chat-completions']
      return (
        modelName.safeParse(m.id).success &&
        (added || !m.type || m.type === 'chat') &&
        (added || !output || output.includes('text')) &&
        !(m.shutdown_date && Date.parse(m.shutdown_date) <= now) &&
        (!methods || methods.includes(decides) || methods.includes(writes)) &&
        (provider !== 'opencode' || !m.api || protocols.some((k) => k in m.api!))
      )
    })
    .sort((a, b) => b.since - a.since || a.id.localeCompare(b.id))
    .map((m) => ({
      id: m.id,
      ...(m.supportedGenerationMethods && {
        decides: m.supportedGenerationMethods.includes(decides),
        writes: m.supportedGenerationMethods.includes(writes),
      }),
      images: (m.modalities?.input ?? m.architecture?.input_modalities)?.includes('image'),
      ends: m.shutdown_date ?? undefined,
      format: go
        ? 'go'
        : provider === 'opencode' && m.api && !('responses' in m.api)
          ? 'chat'
          : undefined,
    }))
  const { model: id } = evaluated
  return provider === evaluated.provider && !found.some((m) => m.id === id) ? [{ id }, ...found] : found
}

async function ask(url: string, headers: Record<string, string>): Promise<unknown> {
  let r: Response
  try {
    r = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(10000) })
  } catch {
    throw new Problem('The studio could not reach the provider. Check its outgoing connections.', 502)
  }
  ensure(
    r.status !== 401 && r.status !== 403 && !(await wrongKey(r)),
    'The provider refused this key. Check the key and its permission to list models.',
    502,
  )
  ensure(r.ok, 'The provider did not return its models', 502)
  return r.json()
}

// Reads names only. No project text is sent, no model runs and no call is counted.
export async function availableModels(store: Store, a: Agent, provider: string): Promise<Offer[]> {
  personal(a)
  ensure(isAdmin(store, a.user), 'Installation owner only', 403)
  ensure(
    routing(store).providers.some((p) => p.id === provider && p.enabled && p.open),
    'Connection not found',
    404,
  )
  const { token, project, url } = credentials(store, { provider })
  ensure(token, 'Missing provider key')
  const list = provider === 'gemini' ? gemini(project).models : url ? url + '/models' : lists[provider]
  const headers = signed(list, token)
  if (provider === 'gemini' && project) headers['x-goog-user-project'] = project
  try {
    const found = offers(provider, await ask(list, headers))
    if (provider !== 'opencode') return found
    // Not every key has the Go plan. The main list stands without it.
    const extra = await ask(goList, headers)
      .then((raw) => offers(provider, raw, Date.now(), true))
      .catch(() => [])
    return [...found, ...extra]
  } catch (e) {
    if (e instanceof Problem) throw e
    throw new Problem('The provider did not return its models', 502)
  }
}
