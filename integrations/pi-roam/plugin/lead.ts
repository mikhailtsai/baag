// When the team lead gets a message, and which one.
import { type Approval, type Development, keyOf } from './baag.ts'

export type Lead = {
  project?: string
  // What the sessions were opened for.
  approval?: Approval
  // A release goes on in its own session, whenever it is sent again and in every edition.
  sessions: Record<number, string>
  // What was handed over last: the release, its edition and when the owner sent it.
  key?: string
  // How many messages there were about it. Pi Roam takes each number only once.
  count: number
  at: number
  // How often in a row it was reminded without any progress.
  tries: number
  seen?: string
}
export type Run = 'busy' | 'failed' | 'idle' | 'none'
const minute = 60000
export const longest = 4 * 60 * minute

// What stays of the memory for an approval. The same release goes on in its session. Any other
// one begins anew, also under the same number, because the session knows another text.
export function begins(before: Lead, approval: Approval, follows: boolean): Lead {
  if (follows) return { ...before, approval }
  const { key: _, project, ...rest } = before
  const same = before.approval?.project === approval.project
  return { ...rest, ...(same && project ? { project } : {}), approval, sessions: {} }
}

export function message(
  before: Lead,
  d: Development,
  run: Run,
  now: number,
): { lead: Lead; text: string } | undefined {
  if (!d.release || d.state !== 'development') return
  const key = keyOf(d)
  const seen = JSON.stringify([
    d.tasks.map((t) => [t.number, t.state]),
    d.active?.step,
    d.active?.task,
    d.at,
  ])
  if (before.key !== key) {
    const lead = { ...before, key, seen, count: 1, at: now, tries: 0 }
    return { lead, text: opening(d, !!before.sessions[d.release]) }
  }
  if (run === 'busy') return
  const tries = before.seen === seen ? before.tries : 0
  if (now - before.at < Math.min(longest, minute * 2 ** tries)) return
  return {
    lead: { ...before, seen, count: before.count + 1, at: now, tries: tries + 1 },
    text: `${d.name} is not finished${run === 'failed' ? ', and your last turn broke off' : ''}. Run \`baag status\` and go on with what it says.`,
  }
}
function opening(d: Development, again: boolean) {
  const { since, sinceName = 'R' + since, added, changed, removed } = d.difference
  const before = d.earlier?.at(-1)
  const last = d.blocks.at(-1)
  // Only a block that ended the last sending is why the release comes again. If BAAG does not say
  // whether one did, the times do.
  const block = before && last && (before.blocked ?? last.time >= before.time) ? last : undefined
  return [
    (again
      ? `${d.name} is in development again.`
      : `The owner has approved ${d.name} of ${d.project.name}. Lead its development.`) +
      // Also for a new session, which has not seen the sending before.
      (before
        ? ` The owner has ${before.edition < d.edition ? 'corrected the description' : 'sent the same description again'}.`
        : ''),
    `Compared with ${since ? sinceName + ', the last implemented release' : 'nothing, because no release was implemented yet'}: ${added} items added, ${changed} changed, ${removed} removed.`,
    ...(block?.stopped
      ? [block.reason ? `The owner had stopped it because: ${block.reason}` : 'The owner had stopped it.']
      : block
        ? [`It was blocked because: ${block.reason}`]
        : []),
    ...(d.sent?.note ? [`A note of the owner: ${d.sent.note}`] : []),
    'Begin with `baag status`.',
  ].join('\n\n')
}
