import { maxChecks } from '../limits.ts'
import { createHash } from 'node:crypto'
import { z } from 'zod'

// Data exchanged between the studio, a verifier, the deployment runner and
// the separate product process. This module never executes a product.
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const key = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/)
  .refine((k) => !Object.hasOwn(Object.prototype, k) && k !== 'prototype')
const primitive = z.union([z.string().max(8192), z.number().finite(), z.boolean()])
const cell = z.union([primitive, z.array(primitive).max(512)])
export const stateSchema = z.record(key, cell).refine((state) => {
  const size = Object.keys(state).length
  return size > 0 && size <= 64 && Buffer.byteLength(JSON.stringify(state)) <= 32768
})
export type State = z.infer<typeof stateSchema>
export const actionInput = z
  .object({
    action: key,
    input: z.record(key, primitive).refine((input) => Buffer.byteLength(JSON.stringify(input)) <= 8192),
  })
  .strict()
export type Action = z.infer<typeof actionInput>
export const response = z.object({ state: stateSchema, result: z.string().min(1).max(4096) }).strict()
export const artifact = z
  .object({
    format: z.literal('baag-app-1'),
    html: z
      .string()
      .max(320000)
      .refine(
        (s) =>
          s.toLowerCase().startsWith('<!doctype html>') &&
          s.toLowerCase().endsWith('</html>') &&
          s.includes('<script src="/baag.js"></script>'),
      ),
    initial: stateSchema,
    server: z.string().min(1).max(80000),
    cases: z
      .array(actionInput.extend({ key: z.string().regex(/^case-\d+$/) }))
      .min(1)
      .max(maxChecks),
  })
  .strict()
export type Application = z.infer<typeof artifact>
export const target = z
  .object({
    service: z.uuid(),
    projectId: z.uuid(),
    origin: z
      .string()
      .max(300)
      .refine((value) => {
        try {
          const u = new URL(value)
          return (
            u.origin === value &&
            ((u.protocol === 'https:' && u.hostname.includes('.')) ||
              (u.protocol === 'http:' && u.hostname === '127.0.0.1'))
          )
        } catch {
          return false
        }
      }),
  })
  .strict()
export type ServiceTarget = z.infer<typeof target>
export const observation = z.union([
  z.object({ run: z.uuid(), release: z.number().int().positive(), digest }).strict(),
  z.object({ empty: z.literal(true) }).strict(),
  z.null(),
])
export type Observation = z.infer<typeof observation>
export const deployment = z
  .object({
    format: z.literal('baag-service-1'),
    project: z.uuid(),
    run: z.uuid(),
    release: z.number().positive().int(),
    digest,
    base: z.uuid().nullable(),
    artifact: z.string().max(550000),
    checks: z
      .array(z.object({ key: z.string().max(32), expected: z.string().max(4096) }).strict())
      .min(1)
      .max(maxChecks),
  })
  .strict()
export type Deployment = z.infer<typeof deployment>
export function checksum(s: string) {
  return createHash('sha256').update(s).digest('hex')
}
export function inspectApplication(raw: unknown, checks: { key: string }[]) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw
  const app = artifact.parse(data)
  if (
    Buffer.byteLength(JSON.stringify(app)) > 550000 ||
    app.cases.length !== checks.length ||
    app.cases.some((c, i) => c.key !== checks[i].key)
  )
    throw Error('Application checks differ')
  return app
}
export function sameShape(old: State, next: State) {
  const type = (v: State[string]) => (Array.isArray(v) ? 'array' : typeof v)
  return Object.entries(old).every(([k, v]) => Object.hasOwn(next, k) && type(v) === type(next[k]))
}
// Project the stored record onto the current model, filling newly added fields.
export function projectState(initial: State, saved: State): State {
  return stateSchema.parse(
    Object.fromEntries(
      Object.entries(initial).map(([k, v]) => [k, Object.hasOwn(saved, k) ? saved[k] : v]),
    ),
  )
}
