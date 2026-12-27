import { z } from 'zod'
import { ensure, graphSchema, id, title, consistent } from './graph.ts'
import { languageSchema } from './languages.ts'
import { presentationSchema, checkSources } from './presentation.ts'

// A question made from a change request joins the marked text and the comment.
// One question can be in several drafts and in the release they were made from.
// Then all its copies have the same number. Without it the same text is no proof.
const shared = z.number().int().positive().optional()
const question = z
  .object({
    item: id,
    body: z.string().trim().min(1).max(1600),
    answer: z.string().trim().min(1).max(4000).optional(),
    shared,
  })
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
          // The next edition of the release before it.
          rework: z.literal(true).optional(),
          // Only if the language of the project has changed since.
          language: languageSchema.optional(),
          time: z.number().int().nonnegative(),
          graph: graphSchema,
          presentation: presentationSchema.optional(),
          // About planned and removed items: left open, or answered with this release.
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

const built = (n?: { later?: true }) => !!n && !n.later

export type HistoryBundle = z.infer<typeof historySchema>

// Validate the full release sequence before creating the project. Drafts may
// still have outstanding edits. Their bases must be present in the archive.
export function checkHistory(c: HistoryBundle['contents']) {
  ensure(c.drafts.length + c.releases.length > 0, 'Empty project file')
  let previous = 0
  for (const [i, r] of c.releases.entries()) {
    ensure(r.number === i + 1 && !consistent(r.graph).length, 'Incomplete release history')
    ensure(i > 0 || !r.rework, 'The first release cannot be a next edition')
    const candidate = r.candidateNumber ?? r.number
    ensure(candidate > previous, 'Invalid candidate sequence')
    previous = candidate
    if (r.presentation) checkSources(r.presentation, r.graph)
    const items = new Map(r.graph.map((n) => [n.id, n]))
    ensure(
      (r.questions ?? []).every((q) => (q.answer ? items.has(q.item) : !built(items.get(q.item)))),
      'A release keeps only questions about planned or removed items',
    )
    const next = new Set(c.releases[i + 1]?.questions?.map((q) => q.shared))
    ensure(
      i + 1 === c.releases.length ||
        (r.questions ?? []).every((q) => q.answer || (q.shared && next.has(q.shared))),
      'A release loses an open question',
    )
  }
  const texts = new Map<number, string>()
  const lists = [
    ...c.releases.map((r) => r.questions ?? []),
    ...c.drafts.flatMap((d) => d.versions.map((v) => v.questions)),
  ]
  for (const list of lists) {
    const numbers = list.flatMap((q) => q.shared ?? [])
    ensure(new Set(numbers).size === numbers.length, 'A shared question is twice in one version')
    for (const { shared, item, body } of list) {
      if (!shared) continue
      const text = JSON.stringify([item, body])
      ensure((texts.get(shared) ?? text) === text, 'A shared question differs between versions')
      texts.set(shared, text)
    }
  }
  for (const draft of c.drafts)
    ensure(
      draft.versions.every((v) => v.base <= c.releases.length),
      'Incomplete release history',
    )
}
