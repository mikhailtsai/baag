import { z } from 'zod'
import { ensure, graphSchema, id, title, consistent } from './graph.ts'
import { languageSchema } from './languages.ts'
import { presentationSchema, checkSources } from './presentation.ts'

// A question made from a change request joins the marked text and the comment.
const question = z
  .object({ item: id, body: z.string().trim().min(1).max(1600), answer: z.string().max(4000).optional() })
  .strict()
const snapshot = z
  .object({
    base: z.number().int().min(0),
    time: z.number().int().nonnegative(),
    note: z.string().trim().min(1).max(400),
    graph: graphSchema,
    questions: z.array(question),
  })
  .strict()
export const historyContents = z
  .object({
    format: z.literal('baag-history-1'),
    language: languageSchema,
    releases: z.array(
      z
        .object({
          number: z.number().int().positive(),
          candidateNumber: z
            .number()
            .int()
            .positive()
            .max(Number.MAX_SAFE_INTEGER - 1)
            .optional(),
          name: title,
          time: z.number().int().nonnegative(),
          graph: graphSchema,
          presentation: presentationSchema.optional(),
          // Open questions about planned items, only in the current release.
          questions: z.array(question).min(1).optional(),
        })
        .strict(),
    ),
    drafts: z.array(
      z
        .object({ name: title, state: z.enum(['open', 'archived']), versions: z.array(snapshot).min(1) })
        .strict(),
    ),
  })
  .strict()
export const historySchema = z
  .object({ contents: historyContents, digest: z.string().length(64) })
  .strict()

export type HistoryBundle = z.infer<typeof historySchema>

// Validate the full release sequence before creating the project. Drafts may
// still have outstanding edits. Their bases must be present in the archive.
export function checkHistory(c: HistoryBundle['contents']) {
  ensure(c.drafts.length + c.releases.length > 0, 'Empty project file')
  let previous = 0
  for (const [i, r] of c.releases.entries()) {
    ensure(r.number === i + 1 && !consistent(r.graph).length, 'Incomplete release history')
    const candidate = r.candidateNumber ?? r.number
    ensure(candidate > previous, 'Invalid candidate sequence')
    previous = candidate
    if (r.presentation) checkSources(r.presentation, r.graph)
  }
  for (const draft of c.drafts)
    ensure(
      draft.versions.every((v) => v.base <= c.releases.length),
      'Incomplete release history',
    )
}
