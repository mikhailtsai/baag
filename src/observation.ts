import { z } from 'zod'
import { id, title } from './graph.ts'

export const comment = z.string().trim().min(1).max(1200)
// Named like the versions in read_spec.
const observedAt = z.union([
  z.object({ release: z.number().int().positive() }).strict(),
  z.object({ branch: id, revision: z.number().int().positive() }).strict(),
])
// A statement about the product, made outside of BAAG. It is not a part of the
// specification, so it needs no branch and changes no candidate.
export type Observation = {
  item: string
  at: z.infer<typeof observedAt>
  // gone: the product no longer does what an earlier release described.
  result: 'matches' | 'differs' | 'gone'
  // The commit, build or release of the product that was compared.
  version: string
  note?: string
  places?: string[]
  author: string
  by?: string
  time: number
}
export const observation = z
  .object({
    op: z.literal('observe'),
    at: observedAt,
    version: title,
    items: z
      .array(
        z
          .object({
            item: id,
            // unknown withdraws an earlier statement of this connection.
            result: z.enum(['matches', 'differs', 'gone', 'unknown']),
            note: comment.optional(),
            places: z.array(z.string().trim().min(1).max(400)).max(50).optional(),
          })
          .strict()
          .refine((v) => v.result !== 'differs' || v.note, 'Say how the product differs'),
      )
      .min(1)
      .max(500),
  })
  .strict()
