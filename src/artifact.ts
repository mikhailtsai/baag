import { z } from 'zod'
import { graphSchema, title, ensure } from './graph.ts'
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
