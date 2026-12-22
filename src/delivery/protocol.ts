import {
  target as productTarget,
  observation,
  type ServiceTarget,
  type Deployment,
} from '../product/contract.ts'
import { manifest, type Scope } from './repository.ts'
import { z } from 'zod'
import { id } from '../graph.ts'
import { engines, protocol, type Case } from './plan.ts'
import { failures, type Profile, type Finding } from './dispatch.ts'
import type { Graph } from '../graph.ts'

const printable = z
  .string()
  .trim()
  .min(1)
  .max(90)
  .regex(/^[^\p{C}]+$/u)
const secureOrigin = z
  .string()
  .max(300)
  .refine((value) => {
    try {
      const u = new URL(value)
      return (
        u.origin === value &&
        (u.protocol === 'https:' ||
          (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)))
      )
    } catch {
      return false
    }
  })
export const gitlabTarget = z
  .object({
    host: secureOrigin,
    project: z.number().int().positive().safe(),
    branch: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.\/-]*$/)
      .refine((v) => !v.includes('..')),
    origin: secureOrigin,
  })
  .strict()
  .refine((v) => new URL(v.host).hostname !== new URL(v.origin).hostname)
export type GitlabTarget = z.infer<typeof gitlabTarget>
export const profile = z
  .object({
    name: printable,
    harness: z.enum([...engines, 'browser', 'devops']),
    target: z.union([gitlabTarget, productTarget]).optional(),
    machine: id,
    repository: manifest.optional(),
    version: printable,
    model: printable.optional(),
    app: z.literal(true).optional(),
    guidance: z.string().trim().min(1).max(2000).optional(),
    resources: z
      .array(id)
      .min(1)
      .max(8)
      .refine((a) => a.length === new Set(a).size)
      .optional(),
  })
  .strict()
export const fingerprint = z.string().regex(/^[a-f0-9]{64}$/)
export const packet = z
  .object({
    version: z.literal(protocol),
    project: id,
    runner: fingerprint,
    session: id,
    nonce: z.uuid(),
    time: z.number().int().positive(),
    signature: z.string().max(128),
    message: z.unknown(),
  })
  .strict()
export type Packet = z.infer<typeof packet>
export function bytes(origin: string, p: Omit<Packet, 'signature'>) {
  return Buffer.from(
    JSON.stringify([origin, p.version, p.project, p.runner, p.session, p.nonce, p.time, p.message]),
  )
}
export const finding = z
  .object({
    key: id,
    width: z.union([z.literal(1280), z.literal(390)]),
    reason: z.enum(['initial', 'action', 'outcome', 'layout']),
  })
  .strict()
export const command = z.discriminatedUnion('op', [
  z.object({ op: z.literal('join'), key: z.string().max(200), profile, codeHash: fingerprint }).strict(),
  z.object({ op: z.literal('poll'), profile, observation: observation.optional() }).strict(),
  z.object({ op: z.literal('start'), lease: id }).strict(),
  z.object({ op: z.literal('renew'), lease: id }).strict(),
  z
    .object({
      op: z.literal('finish'),
      lease: id,
      clean: z.boolean(),
      output: z.unknown().optional(),
      failure: z.enum(failures).optional(),
      finding: finding.optional(),
    })
    .strict(),
  z.object({ op: z.literal('clean'), lease: id }).strict(),
])
export type Command = z.infer<typeof command>
export const siteCommand = z
  .object({
    op: z.enum(['install', 'rollback', 'observe']),
    revision: z.number().int().min(0),
    plan: fingerprint,
    digest: fingerprint,
    observer: fingerprint,
    until: z.number().int().positive(),
    recover: z.literal(true),
  })
  .strict()
export type SiteCommand = z.infer<typeof siteCommand>
const assignedRole = z
  .array(fingerprint)
  .min(1)
  .max(12)
  .refine((v) => new Set(v).size === v.length)
export const automationSettings = z
  .object({
    builders: assignedRole,
    browsers: assignedRole,
    destination: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('studio'), origin: secureOrigin }).strict(),
      z.object({ kind: z.literal('service'), runner: fingerprint, target: productTarget }).strict(),
      z.object({ kind: z.literal('gitlab'), runner: fingerprint, target: gitlabTarget }).strict(),
    ]),
    instructions: z.string().trim().max(2000),
  })
  .strict()
export type AutomationSettings = z.infer<typeof automationSettings>
export const ownerCommand = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('replaceRunner'),
      revision: z.number().int().positive(),
      release: z.number().int().positive(),
      from: fingerprint,
      to: fingerprint,
    })
    .strict(),
  z
    .object({
      op: z.literal('automate'),
      revision: z.number().int().nonnegative(),
      settings: automationSettings,
      consent: z.literal(true),
    })
    .strict(),
  z
    .object({
      op: z.enum(['stopAutomation', 'retryDelivery']),
      revision: z.number().int().positive(),
      release: z.number().int().nonnegative(),
    })
    .strict(),
  siteCommand,
  z
    .object({
      op: z.enum(['publishSite', 'revertSite', 'unpublishSite']),
      origin: z.string().max(320),
      revision: z.number().int().nonnegative(),
      digest: fingerprint,
      stage: z.number().int().positive().optional(),
    })
    .strict(),
  z
    .object({
      op: z.enum(['closeProject', 'archiveProject', 'restoreProject']),
      revision: z.number().int().min(0),
      name: z.string().min(1).max(160),
    })
    .strict(),
  z
    .object({ op: z.literal('withdraw'), revision: z.number().int().positive(), digest: fingerprint })
    .strict(),
  z.object({ op: z.literal('admit'), runner: fingerprint, code: z.string().regex(/^\d{8}$/) }).strict(),
  z
    .object({
      op: z.enum(['drain', 'enable', 'revoke', 'clear']),
      runner: fingerprint,
      lease: id.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('launch'),
      plan: fingerprint,
      engine: z.enum(engines),
      source: fingerprint.optional(),
      assigned: z.array(fingerprint).max(32),
      maxStarts: z.number().int().min(1).max(5000),
      consent: z.literal(true),
    })
    .strict(),
  z
    .object({
      op: z.enum(['pause', 'resume', 'cancel']),
      run: id,
      revision: z.number().positive().int(),
      assigned: z.array(fingerprint).max(32).optional(),
      maxStarts: z.number().int().positive().max(5000).optional(),
    })
    .strict(),
])
export type Control = z.infer<typeof ownerCommand>
export type RuleInput = {
  id: string
  title: string
  table: NonNullable<Graph[number]['table']>
  samples: { key: string; input: number }[]
}
export type Input =
  | { phase: 'design'; name: string; area: string; items: Graph; instructions?: string }
  | { phase: 'deploy'; target: GitlabTarget; bundle: PublishedBundle }
  | { phase: 'deploy'; service: true; target: ServiceTarget; bundle: Deployment }
  | {
      phase: 'build'
      instructions?: string
      service?: { previous?: string }
      repository?: Scope
      name: string
      lang: string
      checks: Case[]
      rules?: RuleInput[]
      briefs: string[]
      removed: string[]
      repair?: { finding: Finding; previous: string }
    }
  | { phase: 'verify'; checks: Case[]; html: string; repository?: boolean; service?: boolean }
export type PublishedBundle = {
  format: 'baag-site-1'
  project: string
  release: number
  run: string
  digest: string
  files: { path: string; text: string }[]
}
export type Reply = {
  status: string
  lease?: string
  expires?: number
  input?: Input
  profile?: Profile
  receipt?: string
}
export const outputLimit = 600000
