import { useSyncExternalStore } from 'react'
import { api, ApiError } from './api.ts'
import { uid } from '../src/graph.ts'
import { batch } from '../src/inspection.ts'

export type Packet = ReturnType<typeof batch>
export type Subject = {
  project: string
  user: string
  type: 'branch' | 'candidate'
  id: string
  revision: number
  round: number
  routeKey: string
}
export type Run = {
  project: string
  subject: string
  // The version as the server left it after the last saved call.
  revision: number
  // The page has loaded the answers since the run ended.
  loaded?: boolean
  // The server refused a call because what it was about had changed.
  refused?: boolean
  // The revision that is there instead of the one that the run was about.
  changed?: number
  // Its text is another one too, so the answers of the run are about an earlier text.
  edited?: boolean
  state: 'running' | 'stopping' | 'stopped' | 'failed' | 'done'
  calls: number
  // Calls whose answers are saved.
  saved: number
  questions: number
  checked: number
  error?: string
  // The server refused the call that failed before anything went out.
  unsent?: boolean
}

export async function fingerprint(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

// A run belongs to the page and not to one of its views, so it goes on while the
// owner looks at something else. The server saves the answers of every call at once.
let current: Run | undefined
const listeners = new Set<() => void>()
function set(next?: Run) {
  current = next
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useRun = () => useSyncExternalStore(subscribe, () => current)
export const active = (run?: Run) => run?.state === 'running' || run?.state === 'stopping'
export const dismiss = () => {
  if (!active(current)) set()
}
// What the page finds in the version once it has loaded it after the run.
export function loaded(run: Run, found?: { revision: number; stale: boolean }) {
  if (current !== run) return
  const changed = !!run.refused && !!found && (found.revision !== run.revision || found.stale)
  set({ ...run, loaded: true, ...(changed && { changed: found.revision, edited: found.stale }) })
}
export const stop = () => {
  if (current?.state === 'running') set({ ...current, state: 'stopping' })
}

// Sends exactly the packets that the owner has seen, one after another. The server
// refuses one that is no longer the next, and the first failure ends the run.
export async function start(subject: Subject, packets: Packet[]) {
  if (active(current)) return
  const { project, user, type, id, routeKey } = subject
  let { revision, round } = subject
  const count = (p: Packet) => Object.keys(p.questions).length
  set({
    project,
    subject: id,
    revision,
    state: 'running',
    calls: packets.length,
    saved: 0,
    questions: packets.reduce((n, p) => n + count(p), 0),
    checked: 0,
  })
  for (const packet of packets) {
    if (current!.state === 'stopping') return set({ ...current!, state: 'stopped' })
    try {
      const next = await api<{ revision: number; round: number }>('projects/' + project + '/inspect', {
        ...{ intent: uid(), user, consent: true, routeKey, type, id, revision, round },
        disclosure: await fingerprint(packet),
      })
      revision = next.revision
      round = next.round
    } catch (e) {
      const refused = e instanceof ApiError && e.status === 409
      const unsent = e instanceof ApiError && e.status < 500 && !e.sent
      return set({ ...current!, state: 'failed', refused, unsent, error: (e as Error).message })
    }
    set({ ...current!, revision, saved: current!.saved + 1, checked: current!.checked + count(packet) })
  }
  set({ ...current!, state: 'done' })
}
