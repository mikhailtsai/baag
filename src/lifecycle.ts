import { ensure } from './graph.ts'
import { executionTables } from './migrate.ts'
import { type Store } from './store.ts'
import type { Project } from './workflow.ts'
import { z } from 'zod'

export const recoveryWindow = 30 * 86400000
export const lifecycleCommand = z
  .object({
    op: z.enum(['closeProject', 'archiveProject', 'restoreProject']),
    revision: z.number().int().min(0),
    name: z.string().min(1).max(160),
  })
  .strict()
export function transition(
  store: Store,
  p: Project,
  owner: string,
  c: z.infer<typeof lifecycleCommand>,
  now: number,
) {
  const pid = p.id
  const current = store.lifecycle(pid)
  const closing = c.op === 'closeProject'
  const restore = c.op === 'restoreProject'
  ensure(c.name === p.name && c.revision === current.revision, 'Refresh and verify the project name', 409)
  ensure(
    restore
      ? current.state !== 'active'
      : closing
        ? current.state === 'archived'
        : current.state === 'active',
    'Action unavailable in this state',
    409,
  )
  ensure(!current.deadline || now < current.deadline, 'The recovery window has ended', 410)
  ensure(
    !store.get("SELECT id FROM evaluations WHERE project=? AND status='pending'", pid),
    'Wait until the running model call ends',
    409,
  )
  if (!restore) {
    store.run('DELETE FROM keys WHERE project=?', pid)
    store.run('DELETE FROM invites WHERE project=?', pid)
    // Invalidate any saved challenges for this project, including approval in another tab.
    store.run(
      "DELETE FROM challenges WHERE json_extract(data,'$.pid')=? OR json_extract(data,'$.project')=?",
      pid,
      pid,
    )
    for (const c of p.candidates) if (!c.published) c.stale = true
    if (current.state === 'active') {
      p.models = {
        revision: (p.models?.revision ?? 0) + 1,
        disabled: p.models?.disabled ?? [],
        mcpCompare: false,
        limit: 0,
      }
      store.save(p)
    }
  }
  // Whoever stops a deletion gets the archive back. Opening it is a decision of its own.
  const next = closing ? 'closing' : restore && current.state === 'archived' ? 'active' : 'archived'
  store.run(
    'INSERT OR REPLACE INTO lifecycle VALUES(?,?,?,?)',
    pid,
    next,
    current.revision + 1,
    closing ? now + recoveryWindow : 0,
  )
  store.run('INSERT INTO delivery_log VALUES(?,?,?,?,?)', pid, now, owner, c.op, pid)
  return { id: pid }
}
export function purge(store: Store, now: number) {
  const expired = store.all<{ project: string }>(
    "SELECT project FROM lifecycle WHERE state='closing' AND deadline>0 AND deadline<=?",
    now,
  )
  // What fails now is tried again in an hour. The project stays closed until then.
  for (const { project: id } of expired)
    store.aside('Removing the deleted project ' + id, () =>
      store.tx(() => {
        const life = store.lifecycle(id)
        if (life.state !== 'closing' || now < life.deadline) return
        store.run('INSERT OR IGNORE INTO tombstones VALUES(?,?)', id, now)
        store.run(
          'DELETE FROM delivery_results WHERE run IN (SELECT id FROM delivery_runs WHERE project=?)',
          id,
        )
        // An installation that once executed work still has the tables of that time.
        const present = new Set(
          store
            .all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type='table'")
            .map((t) => t.name),
        )
        for (const table of [
          ...executionTables,
          'version_sources',
          'imports',
          'runner_keys',
          'delivery_runs',
          'delivery_log',
          'evaluations',
          'receipts',
          'invites',
          'keys',
          'members',
          'lifecycle',
        ])
          if (present.has(table)) store.run('DELETE FROM ' + table + ' WHERE project=?', id)
        store.run('DELETE FROM projects WHERE id=?', id)
      }),
    )
  store.forgetRefusals(now)
}
