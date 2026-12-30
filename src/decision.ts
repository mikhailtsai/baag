import { z } from 'zod'
import { ensure } from './graph.ts'
import { post } from './models.ts'
import { credentials, type Route } from './providers.ts'
import type { Store } from './store.ts'
import { alarmOf, type batch } from './inspection.ts'

const prob = z.number().min(0).max(1)
const reply = z.object({
  model: z.string().min(1).max(160).optional(),
  answers: z.record(
    z.string(),
    z.discriminatedUnion('type', [
      z.object({ type: z.literal('noul'), noul: prob }),
      z.object({
        type: z.literal('choice'),
        choice: z.string(),
        probabilities: z.record(z.string(), prob),
      }),
    ]),
  ),
})
type Batch = ReturnType<typeof batch>
// The chance of a problem for every question that was sent. A reply that leaves one out,
// answers another or does not fit together counts for nothing.
export function decode(raw: unknown, packet: Batch) {
  const { answers, model } = reply.parse(raw)
  const valid = (test: boolean) => ensure(test, 'Inconsistent model response', 502)
  valid(Object.keys(answers).length === Object.keys(packet.questions).length)
  const chances: Record<string, number> = {}
  for (const [key, q] of Object.entries(packet.questions)) {
    const a = Object.hasOwn(answers, key) ? answers[key] : undefined
    valid(a?.type === q.type)
    if (a!.type === 'noul') {
      chances[key] = a!.noul
      continue
    }
    const { choice, probabilities } = a!
    const names = Object.keys(probabilities)
    valid(
      names.length === Object.keys(q.criteria).length &&
        names.every((name) => Object.hasOwn(q.criteria, name)),
    )
    const all = Object.values(probabilities)
    valid(Math.abs(all.reduce((sum, n) => sum + n, 0) - 1) < 0.02)
    valid(Object.hasOwn(q.criteria, choice) && probabilities[choice] === Math.max(...all))
    chances[key] = probabilities[alarmOf(q)]
  }
  return { model, chances }
}
// Calls `out` right before the request leaves.
export async function decide(store: Store, route: Route, packet: Batch, out = () => {}) {
  const { token, project } = credentials(store, route)
  ensure(token, 'Missing provider key')
  const { model, provider } = route
  ensure(provider === 'jev' || (provider === 'gemini' && !!project), 'Check the assigned model.')
  out()
  const raw =
    provider === 'jev'
      ? await post(
          'https://api.typesafe.ai/v1/systemone',
          { model, state: JSON.stringify(packet.state), questions: packet.questions },
          token,
        )
      : await post(
          'https://aiplatform.googleapis.com/v1/projects/' +
            encodeURIComponent(project!) +
            '/locations/global/decisions',
          { model, input: JSON.stringify(packet.state), questions: packet.questions },
          token,
        )
  return decode(raw, packet)
}
