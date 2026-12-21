import { z } from 'zod'
import { ensure, id, type Graph } from './graph.ts'

// Explanatory text travels with the candidate. It can never set system facts
// (approval scope, check results, permissions or delivery mode).
const sentence = (length: number) => z.string().trim().min(1).max(length)
export const presentationSchema = z
  .object({
    overview: sentence(480),
    topics: z
      .array(
        z
          .object({
            title: sentence(100),
            outcome: sentence(410),
            example: sentence(400),
            stage: z.enum(['available', 'planned', 'requirement']).default('requirement'),
            items: z.array(id).min(1).max(12),
          })
          .strict(),
      )
      .min(1)
      .max(8),
    consideration: sentence(400),
  })
  .strict()
export type Presentation = z.output<typeof presentationSchema>
export function checkSources(guide: Presentation, graph: Graph) {
  const keys = new Set(graph.map((i) => i.id))
  for (const topic of guide.topics) {
    ensure(
      topic.items.every((key) => keys.has(key)),
      'В пояснении есть ссылка за пределами кандидата',
    )
    ensure(new Set(topic.items).size === topic.items.length, 'В пояснении повторяется ссылка')
  }
}
