import { hash, type Store } from '../src/store.ts'
import { uid } from '../src/graph.ts'
import { fleet, saveRunner } from '../src/delivery/control.ts'
import type { Command, Control, ProbeReport, Reply } from '../src/delivery/protocol.ts'
import type { Profile } from '../src/delivery/dispatch.ts'

export const healthy: ProbeReport = {
  compatibility: 'verified',
  tools: 'verified',
  isolation: 'verified',
  cleanup: 'verified',
  resources: 'verified',
}
// What the owner does under Invite runner. Returns the secret half of the invitation.
export function invite(act: (cmd: Control) => unknown, name: string, tags: string[] = []) {
  const token = hash(uid())
  act({ op: 'inviteRunner', slug: name, tags, digest: hash(token) })
  return token
}
// Versions up to 0.4 also paired runners without an invitation. Their records have no tags.
export function uninvited(store: Store, project: string, id: string) {
  const runner = fleet(store, project).find((r) => r.id === id)!
  delete runner.tags
  saveRunner(store, project, runner)
}
type Answer = Reply | Promise<Reply>
// Ask for work as a runner does. It checks its machine first when the studio says so.
export function polling<T extends Answer>(send: (cmd: Command) => T, profile: Profile): () => T {
  const poll = () => send({ op: 'poll', profile })
  const answer = (reply: Reply): Answer => {
    if (reply.status !== 'probe') return reply
    const checked: Answer = send({ op: 'probe', profile, report: healthy })
    return checked instanceof Promise ? checked.then(poll) : poll()
  }
  return () => {
    const reply: Answer = poll()
    return (reply instanceof Promise ? reply.then(answer) : answer(reply)) as T
  }
}
