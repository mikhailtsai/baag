import { manifest, type Scope } from './repository.ts'
import { z } from 'zod'
import { maxChecks } from '../limits.ts'
import { id } from '../graph.ts'
import { protocol, type Case } from './plan.ts'
import { engines, verifiers } from './harness.ts'
import { failures, type Profile, type Finding } from './dispatch.ts'
import type { Graph, Item } from '../graph.ts'

const printable = z
  .string()
  .trim()
  .min(1)
  .max(90)
  .regex(/^[^\p{C}]+$/u)
const skillMetadata = z
  .object({ key: id, version: printable, digest: z.string().regex(/^[0-9a-f]{64}$/) })
  .strict()
const installed = z
  .array(skillMetadata)
  .min(1)
  .max(8)
  .refine((items) => new Set(items.map((s) => s.key)).size === items.length)
export type InstalledSkill = z.infer<typeof skillMetadata>
export const profile = z
  .object({
    name: printable,
    harness: z.enum([...engines, ...verifiers]),
    machine: id,
    repository: manifest.optional(),
    version: printable,
    account: id.optional(),
    installed: installed.optional(),
    model: printable.optional(),
    // The operator of an own agent can allow it more time than a built-in client.
    minutes: z.number().int().min(10).max(240).optional(),
    capacity: z
      .object({
        cpu: z.number().positive().finite().optional(),
        memoryMiB: z.number().int().positive().safe().optional(),
      })
      .strict()
      .optional(),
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
const tags = z
  .array(id)
  .max(12)
  .refine((a) => new Set(a).size === a.length)
const slug = z.string().regex(/^[a-z][a-z0-9_-]{0,62}$/)
export const agentSchema = z
  .object({
    key: slug,
    label: printable,
    client: profile.shape.harness,
    account: id.optional(),
    installed: installed.optional(),
    model: printable.optional(),
    tags,
    machines: z
      .array(fingerprint)
      .max(32)
      .refine((a) => new Set(a).size === a.length),
    instructions: z.string().trim().max(4000),
    skills: z
      .array(
        z.object({ key: slug, version: printable, body: z.string().trim().min(1).max(4000) }).strict(),
      )
      .max(8)
      .refine((a) => new Set(a.map((s) => s.key)).size === a.length),
    operations: z
      .array(z.enum(['design', 'build', 'verify', 'repository']))
      .min(1)
      .max(4)
      .refine((a) => new Set(a).size === a.length),
    parallel: z.number().int().min(1).max(32).optional(),
    priority: z.number().int().min(1).max(100),
    areas: z.array(id).max(80).default([]),
  })
  .strict()
export type AgentProfile = z.infer<typeof agentSchema>
export const agentRef = z.object({ key: slug, revision: z.number().int().positive() }).strict()
export type AgentRef = z.infer<typeof agentRef>
const agents = z
  .array(agentRef)
  .min(1)
  .max(30)
  .refine((a) => new Set(a.map((s) => s.key)).size === a.length)
const revision = z.number().int().nonnegative()
export const teamCommand = z.discriminatedUnion('op', [
  z
    .object({ op: z.literal('backlogPolicy'), revision, mode: z.enum(['off', 'manual', 'automatic']) })
    .strict(),
  z.object({ op: z.literal('prepareBacklog'), revision, candidate: id }).strict(),
  z.object({ op: z.literal('acceptBacklog'), revision, plan: fingerprint }).strict(),
  z.object({ op: z.literal('saveAgent'), revision, profile: agentSchema }).strict(),
  z.object({ op: z.literal('revokeAgent'), agent: agentRef }).strict(),
  z.object({ op: z.literal('inviteRunner'), slug, tags, digest: fingerprint }).strict(),
  z.object({ op: z.literal('cancelInvitation'), slug, digest: fingerprint }).strict(),
])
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
const evidence = z.string().trim().min(1).max(500)
export const finding = z
  .object({
    key: id,
    // A browser says at which width. An own checker can say what it saw.
    width: z.union([z.literal(1280), z.literal(390)]).optional(),
    reason: z.enum(['initial', 'action', 'outcome', 'layout']),
    evidence: evidence.optional(),
  })
  .strict()
const cleanUrl = z
  .string()
  .max(500)
  .refine((value) => {
    try {
      const u = new URL(value)
      return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash
    } catch {
      return false
    }
  })
// What an own agent built. BAAG keeps the reference and never fetches it.
export const reference = z
  .object({
    kind: z.string().regex(/^[a-z][a-z0-9 -]{0,29}$/),
    id: z
      .string()
      .min(1)
      .max(300)
      .regex(/^[^\p{C}\s]+$/u),
    url: cleanUrl.optional(),
  })
  .strict()
export type Reference = z.infer<typeof reference>
export const builtReference = z.object({ reference, summary: evidence.optional() }).strict()
export const verdict = z
  .array(z.object({ key: id, passed: z.boolean(), evidence: evidence.optional() }).strict())
  .max(maxChecks)
  // Two verdicts for one example contradict each other or hide a mistake.
  .refine((checks) => new Set(checks.map((c) => c.key)).size === checks.length)
// Optional runner-supplied evidence. Never follow a link or interpret it as a pass.
export const taskReport = z
  .object({
    summary: z.string().trim().min(1).max(500),
    source: z
      .string()
      .regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/)
      .optional(),
    mergeRequest: cleanUrl
      .refine((value) =>
        /^\/[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)+\/(-\/merge_requests|pull)\/[1-9][0-9]*$/.test(
          new URL(value).pathname,
        ),
      )
      .optional(),
  })
  .strict()
export type TaskReport = z.infer<typeof taskReport>
// What the runner found out about its own machine, without project data. A part
// that it could not verify is unknown and never counts as a capability.
const outcome = z.enum(['verified', 'failed', 'unknown'])
export const probeReport = z
  .object({
    compatibility: outcome,
    tools: outcome,
    isolation: outcome,
    cleanup: outcome,
    resources: outcome,
  })
  .strict()
export type ProbeReport = z.infer<typeof probeReport>
export const command = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('join'),
      key: z.string().max(200),
      profile,
      codeHash: fingerprint,
      invitation: fingerprint.optional(),
    })
    .strict(),
  z.object({ op: z.literal('poll'), profile }).strict(),
  z.object({ op: z.literal('probe'), profile, report: probeReport }).strict(),
  z.object({ op: z.literal('start'), lease: id }).strict(),
  z.object({ op: z.literal('renew'), lease: id }).strict(),
  z
    .object({
      op: z.literal('finish'),
      lease: id,
      clean: z.boolean(),
      output: z.unknown().optional(),
      report: taskReport.optional(),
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
    agents: agents.optional(),
    builders: assignedRole,
    browsers: assignedRole,
    instructions: z.string().trim().max(2000),
  })
  .strict()
export type AutomationSettings = z.infer<typeof automationSettings>
// Where a project reports its running version. See version.ts for how it is read.
export const sourceUrl = z
  .string()
  .max(500)
  .refine((value) => {
    try {
      const u = new URL(value)
      return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password && !u.hash
    } catch {
      return false
    }
  }, 'Use an HTTP or HTTPS address without a name or password')
export const ownerCommand = z.discriminatedUnion('op', [
  ...teamCommand.options,
  z.object({ op: z.literal('grantOwner'), user: id, member: z.string().max(64) }).strict(),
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
      op: z.literal('stopAutomation'),
      revision: z.number().int().positive(),
      release: z.number().int().nonnegative(),
    })
    .strict(),
  siteCommand,
  z
    .object({
      op: z.literal('versionSource'),
      revision: z.number().int().nonnegative(),
      url: sourceUrl.nullable(),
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
      agents: agents.optional(),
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
      agents: agents.optional(),
      maxStarts: z.number().int().positive().max(5000).optional(),
    })
    .strict(),
])
export type Control = z.infer<typeof ownerCommand>
export type RuleInput = {
  id: string
  title: string
} & (
  | {
      table: NonNullable<Item['table']>
      conditions?: undefined
      samples: { key: string; input: number }[]
    }
  | {
      conditions: NonNullable<Item['conditions']>
      table?: undefined
      samples: { key: string; values: Record<string, string | number> }[]
    }
)
export type Input =
  | { phase: 'design'; name: string; area: string; items: Graph; context?: Graph; instructions?: string }
  | {
      phase: 'build'
      instructions?: string
      repository?: Scope
      name: string
      lang: string
      checks: Case[]
      rules?: RuleInput[]
      briefs: string[]
      removed: string[]
      repair?: { finding: Finding; previous: string }
    }
  | { phase: 'verify'; checks: Case[]; html: string; repository?: boolean }
export type Reply = {
  status: string
  lease?: string
  expires?: number
  installed?: InstalledSkill[]
  input?: Input
  profile?: Profile
  receipt?: string
}
export const outputLimit = 600000
