import { z } from 'zod'
import { consistent, graphSchema, title, ensure } from './graph.ts'
import { mentioned } from './gaps.ts'
import { languageOf, releaseGraph, type Project } from './workflow.ts'
import { editionOf } from './development.ts'
import { languageSchema } from './languages.ts'

// Public projection only. Exclude participants, provider settings, discussions,
// credentials, receipts, operational identifiers and all other snapshots.
export const artifactSchema = z
  .object({
    format: z.literal('baag-release-1'),
    name: title,
    release: z.number().int().positive(),
    // Only a release that was approved again before it was implemented has another than the first.
    edition: z.number().int().positive().optional(),
    language: languageSchema.optional(),
    graph: graphSchema,
  })
  .strict()
export type Artifact = z.infer<typeof artifactSchema>
// A file from any installation. Its release passed the checks of its time, so a
// newer check shows its remark in the draft and does not refuse the file. A
// damaged file is refused, for example with a link in a text to a missing item.
export function readRelease(data: unknown): Artifact {
  const release = artifactSchema.parse(data)
  const ids = new Set(release.graph.map((n) => n.id))
  // As every version checked it. Later checks look at more links than this.
  const lost = release.graph.some((n) =>
    [...n.text.matchAll(/\]\(#item=([^)\s]+)\)/g)].some(
      // Inside code it is no link, so a release can have it.
      ([, to]) => !ids.has(to) && mentioned(n.text).includes(to),
    ),
  )
  ensure(!lost && !consistent(release.graph).length, 'File integrity check failed')
  return release
}
// By the number of the approval.
export function released(p: Project, number: number): Artifact {
  ensure(Number.isSafeInteger(number) && number > 0, 'A release number is required')
  const graph = releaseGraph(p, number)
  const { release, edition } = editionOf(p, number)
  return {
    format: 'baag-release-1',
    name: p.name,
    release,
    ...(edition > 1 ? { edition } : {}),
    language: languageOf(p, number),
    graph,
  }
}
