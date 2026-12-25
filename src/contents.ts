import { z } from 'zod'
import type { Obligation } from './progress.ts'

// Which reported work a build contains. The project says at its version address which
// commit runs, and an executor says what is in it. Both are compared by the full commit
// only: two deployments can share a version number.
export const fullCommit = z
  .string()
  .regex(/^([0-9a-f]{40}|[0-9a-f]{64})$/i)
  .toLowerCase()
export const contents = z
  .object({
    op: z.literal('contents'),
    commit: fullCommit,
    contains: z.array(fullCommit).max(2000),
  })
  .strict()
export type Contents = { commit: string; contains: string[]; by: string; author: string; time: number }
export const keptContents = 50

// What a commit contains never changes, so a repeated record changes nothing. The
// oldest of a connection leave, and an old build that runs again is then unknown.
export function withContents(all: Contents[] = [], next: Contents) {
  // One record for each commit, so an older one never comes back when the latest leaves.
  const others = all.filter((c) => c.commit !== next.commit)
  const mine = others.filter((c) => c.by === next.by)
  return [
    ...others.filter((c) => c.by !== next.by),
    ...mine.slice(-(keptContents - 1)),
    { ...next, contains: [...new Set(next.contains)] },
  ]
}

type Reading = { state: string; seen?: { commit?: string } }
type List = {
  obligations: Obligation[]
  // The versions that finished the work on an item, or nothing if that is in doubt.
  finished: Map<string, string[] | undefined>
}
export type Production =
  // Nobody has to guess why.
  | { state: 'unknown'; missing: 'reading' | 'commit' | 'contents' }
  | { state: 'known'; commit: string; author: string; time: number; live: string[]; ready: string[] }
// Rule PD1. live: all work reported about the item is in the running commit. ready: the
// work is done, and it is not certain that it is there.
export function production(known: Contents[], { state, seen }: Reading, list: List): Production {
  if (state !== 'running') return { state: 'unknown', missing: 'reading' }
  if (!seen?.commit) return { state: 'unknown', missing: 'commit' }
  const said = known.findLast((c) => c.commit === seen.commit)
  if (!said) return { state: 'unknown', missing: 'contents' }
  const { commit, author, time } = said
  const inside = new Set([commit, ...said.contains])
  const live: string[] = []
  const ready: string[] = []
  for (const o of list.obligations) {
    if (!list.finished.has(o.id)) continue
    const versions = list.finished.get(o.id)
    const there = versions?.every((v) => inside.has(v.toLowerCase()))
    ;(there ? live : ready).push(o.id)
  }
  return { state: 'known', commit, author, time, live, ready }
}
