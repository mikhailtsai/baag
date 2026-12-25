import { z } from 'zod'
import { ensure } from './graph.ts'
import { post } from './models.ts'
import { credentials, type Route } from './providers.ts'
import type { Store } from './store.ts'
import { sure, type Verdict, type Answer, type batch } from './inspection.ts'

const prob = z.number().min(0).max(1)
const reply = z.object({
  model: z.string().min(1).max(160).optional(),
  answers: z.record(
    z.string(),
    z.object({
      type: z.literal('choice'),
      choice: z.string(),
      probabilities: z.record(z.string(), prob),
      confidence: prob.optional(),
    }),
  ),
})
type Batch = ReturnType<typeof batch>
export function decode(raw: unknown, packet: Batch) {
  const { answers, model } = reply.parse(raw)
  const valid = (test: boolean) => ensure(test, 'Inconsistent model response', 502)
  valid(Object.keys(answers).length === Object.keys(packet.questions).length)
  const results: Answer[] = []
  for (const [key, q] of Object.entries(packet.questions)) {
    const a = answers[key]
    valid(!!a)
    const scores = Object.entries(a.probabilities).sort((a, b) => b[1] - a[1])
    valid(
      scores.length === Object.keys(q.criteria).length &&
        scores.every(([k]) => Object.hasOwn(q.criteria, k)),
    )
    valid(Math.abs(scores.reduce((sum, [, n]) => sum + n, 0) - 1) < 0.02)
    // JEV derives its confidence from the same probability, so it adds nothing.
    const score = scores[0][1]
    valid(Object.hasOwn(q.criteria, a.choice) && a.probabilities[a.choice] === score)
    const confident = score >= sure.score && score - scores[1][1] >= sure.lead
    const verdict: Verdict = confident ? (a.choice as Verdict) : 'uncertain'
    const answer: Answer = { index: Number(key.slice(1)), verdict, score }
    // A confident abstention describes a gap in the evidence, not a weak vote.
    if (verdict === 'uncertain') answer.reason = confident ? 'insufficient_evidence' : 'low_score'
    results.push(answer)
  }
  return { model, answers: results }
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
