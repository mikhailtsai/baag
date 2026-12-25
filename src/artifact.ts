import { z } from 'zod'
import { consistent, graphSchema, title, ensure } from './graph.ts'
import { broken } from './gaps.ts'
import { releaseGraph, type Project } from './workflow.ts'
import { languageSchema } from './languages.ts'

// Public projection only. Exclude participants, provider settings, discussions,
// credentials, receipts, operational identifiers and all other snapshots.
export const artifactSchema = z
  .object({
    format: z.literal('baag-release-1'),
    name: title,
    release: z.number().int().positive(),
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
  ensure(
    !consistent(release.graph).length && !broken(release.graph).length,
    'File integrity check failed',
  )
  return release
}
export function released(p: Project, number: number): Artifact {
  ensure(Number.isSafeInteger(number) && number > 0, 'A release number is required')
  return {
    format: 'baag-release-1',
    name: p.name,
    release: number,
    language: p.language ?? 'ru',
    graph: releaseGraph(p, number),
  }
}
