import { z } from 'zod'
import { ensure, id } from './graph.ts'
import { lifecycleCommand, transition } from './lifecycle.ts'
import type { Store } from './store.ts'
import { setVersionSource, sourceUrl } from './version.ts'
import { logEvent, personal, type Agent, type Project } from './workflow.ts'

// What an owner confirms in person besides a release.
export const ownerCommand = z.discriminatedUnion('op', [
  z.object({ op: z.literal('grantOwner'), user: id, member: z.string().max(64) }).strict(),
  z
    .object({
      op: z.literal('versionSource'),
      revision: z.number().int().nonnegative(),
      url: sourceUrl.nullable(),
    })
    .strict(),
  lifecycleCommand,
])
export type OwnerCommand = z.infer<typeof ownerCommand>

export function manage(store: Store, p: Project, a: Agent, cmd: OwnerCommand, now: number) {
  personal(a)
  if ('name' in cmd) return transition(store, p, a.name, cmd, now)
  store.active(p.id)
  if (cmd.op === 'grantOwner') {
    // A second owner must be able to confirm decisions in person at once.
    const member = store.agent(p.id, cmd.user)
    ensure(member.name === cmd.member && member.role !== 'owner', 'This member has changed', 409)
    ensure(store.user(cmd.user).credential, 'The new owner first registers a passkey in settings', 409)
    store.run("UPDATE members SET role='owner' WHERE project=? AND user=?", p.id, cmd.user)
    logEvent(p, a.name, 'Ownership granted · ' + member.name)
    store.save(p)
    store.access(p.id, a.name, 'grantOwner', { user: cmd.user, name: member.name, from: member.role })
  } else {
    setVersionSource(store, p.id, a.name, cmd.revision, cmd.url)
    // What comes after the path can be a key.
    const url = cmd.url && new URL(cmd.url)
    store.access(p.id, a.name, 'versionSource', { url: url ? url.origin + url.pathname : null })
  }
  return { id: p.id }
}
