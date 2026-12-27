import { systemText } from './locales/system.ts'
import { msg, locale } from './i18n.ts'
import type { Overview, Job, Effort } from '../src/providers.ts'
import { unpack, type Packed } from '../src/snapshots.ts'
import type { AccessChange, Refusal } from '../src/store.ts'
import type { Project, Role } from '../src/workflow.ts'
import type { configured, compare } from '../src/models.ts'
export type Me = {
  first?: boolean
  user?: { id: string; name: string; passkey: boolean }
  projects: { id: string; name: string; role: Role; state?: 'active' | 'archived' | 'closing' }[]
  origin: string
  localPassword: boolean
}
export type Workspace = {
  // Of the stored project, in bytes. Only the owner gets it.
  size?: number
  lifecycle: { state: 'active' | 'archived' | 'closing'; revision: number; deadline: number }
  p: Project
  role: Role
  // What was refused, for the owner only.
  refusals: Refusal[]
  // Who got or lost access, for the owner only.
  access: AccessChange[]
  members: { user: string; role: Role; name: string; passkey: 0 | 1 }[]
  models: ReturnType<typeof configured>
  available?: ReturnType<typeof configured>
  platform?: Overview
  tasks: Overview['tasks']
  checkedBy: { provider: string; model: string } | null
  policy?: import('../src/integrations.ts').ModelSettings
  keys: {
    id: string
    scope: string
    expires: number
    user: string
    label: string
    lastUsed: number | null
  }[]
  calls: number
  dailyLimits: boolean
  quotas: Partial<Record<Job, ReturnType<typeof import('../src/integrations.ts').allowance>>>
  evaluations: {
    id: string
    branch: string
    revision: number
    source: string
    target: string
    provider: string
    assignment?: { job: Job; provider: string; model: string; effort: Effort }
    status: string
    result: Awaited<ReturnType<typeof compare>> | { model: string; text: string } | null
    time: number
  }[]
}
export class ApiError extends Error {
  status: number
  // Whether the server had called an outside service. Unknown if it did not answer itself.
  sent?: boolean
  constructor(msg: string, status: number, sent?: boolean) {
    super(msg)
    this.sent = sent
    this.status = status
  }
}
export async function api<T = any>(url: string, data?: unknown): Promise<T> {
  const r = await fetch(
    '/api/' + url,
    data === undefined
      ? { cache: 'no-store' }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) },
  )
  const value = await r.json().catch(() => null)
  if (!r.ok || value == null)
    throw new ApiError(
      value?.error ? systemText(value.error) : msg('Could not load the result. Refresh and try again.'),
      r.status,
      value?.error ? !!value.sent : undefined,
    )
  return value
}
export const when = (t: number) =>
  new Date(t).toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
const plurals = new Intl.PluralRules(locale)
export function words(n: number, one: string, few: string, many: string) {
  const category = plurals.select(n)
  return n + ' ' + (category === 'one' ? one : category === 'few' ? few : many)
}

export async function workspace(base: string): Promise<Workspace> {
  const data = await api<Omit<Workspace, 'p'> & { p: Packed | Project }>(base + '?compact=1')
  return { ...data, p: unpack(data.p) }
}
