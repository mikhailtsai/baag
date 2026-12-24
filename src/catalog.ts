import { z } from 'zod'
import { ensure, Problem } from './graph.ts'
import { credentials, isAdmin, modelName, routing } from './providers.ts'
import { personal, type Agent } from './workflow.ts'
import type { Store } from './store.ts'

// Models change faster than BAAG. The provider says what its key can use.
const lists: Record<string, string> = {
  openai: 'https://api.openai.com/v1/models',
  opencode: 'https://opencode.ai/inference/v1/models',
  openrouter: 'https://openrouter.ai/api/v1/models',
}
const names = z.array(z.string()).optional().catch(undefined)
const reply = z.object({
  data: z
    .array(
      z.object({
        id: z.string(),
        type: z.string().nullish().catch(undefined),
        created: z.number().nullish().catch(undefined),
        shutdown_date: z.string().nullish().catch(undefined),
        modalities: z.object({ input: names, output: names }).nullish().catch(undefined),
        architecture: z
          .object({ input_modalities: names, output_modalities: names })
          .nullish()
          .catch(undefined),
        api: z.record(z.string(), z.unknown()).nullish().catch(undefined),
      }),
    )
    .max(5000),
})
// images is absent when the provider does not say. OpenAI lists names only.
export type Offer = { id: string; images?: boolean; ends?: string; format?: 'chat' }

export function offers(provider: string, raw: unknown, now = Date.now()): Offer[] {
  return reply
    .parse(raw)
    .data.filter((m) => {
      const output = m.modalities?.output ?? m.architecture?.output_modalities
      return (
        modelName.safeParse(m.id).success &&
        (!m.type || m.type === 'chat') &&
        (!output || output.includes('text')) &&
        !(m.shutdown_date && Date.parse(m.shutdown_date) <= now) &&
        (provider !== 'opencode' || !m.api || 'responses' in m.api || 'chat-completions' in m.api)
      )
    })
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id))
    .map((m) => ({
      id: m.id,
      images: (m.modalities?.input ?? m.architecture?.input_modalities)?.includes('image'),
      ends: m.shutdown_date ?? undefined,
      format: provider === 'opencode' && m.api && !('responses' in m.api) ? ('chat' as const) : undefined,
    }))
}

// Reads names only. No project text is sent and no model runs.
export async function availableModels(store: Store, a: Agent, provider: string): Promise<Offer[]> {
  personal(a)
  ensure(isAdmin(store, a.user), 'Installation owner only', 403)
  ensure(
    routing(store).providers.some((p) => p.id === provider && p.enabled),
    'Connection not found',
    404,
  )
  if (!Object.hasOwn(lists, provider)) return []
  const { token } = credentials(store, { provider })
  ensure(token, 'Missing provider key')
  try {
    const r = await fetch(lists[provider], {
      headers: { authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    ensure(r.ok, 'The provider did not return its models', 502)
    return offers(provider, await r.json())
  } catch (e) {
    if (e instanceof Problem) throw e
    throw new Problem('The provider did not return its models', 502)
  }
}
