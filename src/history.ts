import { z } from 'zod'
import {
  ensure,
  Problem,
  type Graph,
  graphSchema,
  id,
  type Item,
  mark,
  nodeSchema,
  title,
  consistent,
} from './graph.ts'
import { languageSchema } from './languages.ts'
import { presentationSchema, checkSources } from './presentation.ts'
import { collect, type Entry, open, reader } from './snapshots.ts'

// A question made from a change request joins the marked text and the comment.
// One question can be in several drafts and in the release they were made from.
// Then all its copies have the same number. Without it the same text is no proof.
const shared = z.number().int().positive().optional()
// Someone who took part, by a number of this file. It says who did the same things and never
// who that was.
const person = z.number().int().positive().optional()
const count = z.number().int().positive().optional()
// What the project had and the file does not. It lies next to the contents, so that the same
// history has the same digest, also after a transfer.
const left = z
  .object({
    revisions: count,
    candidates: count,
    discussions: count,
    events: count,
    tasks: count,
    sendings: count,
    findings: count,
    blocks: count,
    schemes: count,
    runs: count,
    reviews: count,
  })
  .strict()
export type Left = z.infer<typeof left>
const question = z
  .object({
    item: id,
    body: z.string().trim().min(1).max(1600),
    answer: z.string().trim().min(1).max(4000).optional(),
    shared,
    author: person,
    answeredBy: person,
  })
  .strict()
const snapshot = <T extends z.ZodType>(graph: T) =>
  z
    .object({
      base: z.number().int().min(0),
      time: z.number().int().nonnegative(),
      note: z.string().trim().min(1).max(400),
      graph,
      author: person,
      questions: z.array(question),
    })
    .strict()
const contents = <F extends z.ZodType, T extends z.ZodType>(format: F, graph: T) => ({
  format,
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
        graph,
        author: person,
        owner: person,
        presentation: presentationSchema.optional(),
        // About planned and removed items: left open, or answered with this release.
        questions: z.array(question).min(1).optional(),
        // Of all times when it was given to an executor.
        marks: z.array(mark).min(1).optional(),
      })
      .strict(),
  ),
  drafts: z.array(
    z
      .object({
        name: title,
        state: z.enum(['open', 'archived']),
        versions: z.array(snapshot(graph)).min(1),
      })
      .strict(),
  ),
})
export const historyContents = z.object(contents(z.literal('baag-history-1'), graphSchema)).strict()
// The same with each revision of an item and each text once, as the studio stores a project.
// So a file is not larger than the project, however often a specification was saved.
const packedContents = z
  .object({
    ...contents(z.literal('baag-history-2'), z.array(z.number().int().nonnegative())),
    bank: z.array(
      z.looseObject({
        text: z.number().int().nonnegative(),
        notes: z.array(z.looseObject({ text: z.number().int().nonnegative() })).optional(),
      }),
    ),
    blocks: z.array(z.string()),
  })
  .strict()
type Contents = z.infer<typeof historyContents>
export type PackedContents = z.infer<typeof packedContents>
const file = <T extends z.ZodType>(contents: T) =>
  z
    .object({
      contents,
      digest: z.string().length(64),
      left: left.optional(),
      seal: z.string().length(64).optional(),
    })
    .strict()
export const historySchema = file(historyContents)
export const historyFormats = ['baag-history-1', 'baag-history-2']

const graphs = <A, B>(
  c: { releases: { graph: A }[]; drafts: { versions: { graph: A }[] }[] },
  to: (graph: A) => B,
) => ({
  releases: c.releases.map((r) => ({ ...r, graph: to(r.graph) })),
  drafts: c.drafts.map((d) => ({
    ...d,
    versions: d.versions.map((v) => ({ ...v, graph: to(v.graph) })),
  })),
})
export function packContents(c: Contents): PackedContents {
  const { bank, blocks, index } = collect()
  const packed = graphs(c, (graph: Graph) => graph.map(index))
  return { ...c, ...packed, format: 'baag-history-2', bank, blocks } as unknown as PackedContents
}
// Reads a file of either format. `signed` is what its digest is about.
type Opened = { contents: Contents; digest: string; left?: Left; seal?: string; signed: object }
export function openHistory(input: unknown): Opened {
  const format = (input as { contents?: { format?: unknown } } | undefined)?.contents?.format
  if (format !== 'baag-history-2') {
    const { contents, ...about } = historySchema.parse(input)
    return { contents, ...about, signed: contents }
  }
  const { contents: packed, ...about } = file(packedContents).parse(input)
  const { bank, blocks, ...c } = packed
  // Each revision is checked once, and the versions only name it.
  let items: Item[]
  try {
    items = open(bank as unknown as Entry[], blocks).map((n) => nodeSchema.parse(n))
  } catch {
    throw new Problem('File integrity check failed')
  }
  const read = reader(items)
  const whole = graphs(c, (list: number[]) => {
    ensure(
      list.every((i) => i < items.length),
      'File integrity check failed',
    )
    const graph = list.map(read)
    ensure(new Set(graph.map((n) => n.id)).size === graph.length, 'Duplicate ID')
    return graph
  })
  return {
    contents: { ...c, ...whole, format: 'baag-history-1' } as Contents,
    ...about,
    signed: packed,
  }
}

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
  // Each mark stands for one handover of one approved text.
  const marks = c.releases.flatMap((r) => r.marks ?? [])
  ensure(new Set(marks).size === marks.length, 'A mark is there twice')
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
