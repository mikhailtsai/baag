import { ensure } from './graph.ts'
import { type Store } from './store.ts'
import type { Project } from './workflow.ts'
import type { Control } from './delivery/protocol.ts'
import { settleSite } from './delivery/installation.ts'

export const recoveryWindow = 30 * 86400000
export function transition(
  store: Store,
  p: Project,
  owner: string,
  c: Extract<Control, { name: string }>,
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
    !settleSite(store, pid, now)?.check &&
      !store.get('SELECT lease FROM runner_slots WHERE project=?', pid) &&
      !store.get("SELECT id FROM evaluations WHERE project=? AND status='pending'", pid) &&
      !store.get(
        "SELECT id FROM delivery_runs WHERE project=? AND json_extract(body,'$.state')='running'",
        pid,
      ),
    'Stop work first and wait for cleanup and reconciliation',
    409,
  )
  if (!restore) {
    store.run('DELETE FROM delivery_policy WHERE project=?', pid)
    store.run('DELETE FROM runner_invitations WHERE project=?', pid)
    store.run('UPDATE agent_profiles SET revoked=? WHERE project=? AND revoked IS NULL', now, pid)
    store.run('DELETE FROM keys WHERE project=?', pid)
    store.run('DELETE FROM invites WHERE project=?', pid)
    store.run('DELETE FROM quotes WHERE project=?', pid)
    store.run("UPDATE runner_keys SET body=json_set(body,'$.phase','revoked') WHERE project=?", pid)
    store.run(
      "UPDATE delivery_runs SET body=json_set(body,'$.state','cancelled','$.changed',?) WHERE project=? AND json_extract(body,'$.state')='paused'",
      now,
      pid,
    )
    store.run(
      'UPDATE websites SET current=NULL,previous=NULL,revision=revision+1,changed=? WHERE project=?',
      now,
      pid,
    )
    store.run('DELETE FROM installations WHERE project=?', pid)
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
  const next = closing ? 'closing' : restore ? 'active' : 'archived'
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
  for (const { project: id } of expired)
    store.tx(() => {
      const life = store.lifecycle(id)
      if (
        life.state !== 'closing' ||
        now < life.deadline ||
        store.get('SELECT lease FROM runner_slots WHERE project=?', id)
      )
        return
      store.run('INSERT OR IGNORE INTO tombstones VALUES(?,?)', id, now)
      store.run(
        'DELETE FROM delivery_results WHERE run IN (SELECT id FROM delivery_runs WHERE project=?)',
        id,
      )
      for (const table of [
        'allocations',
        'start_ledger',
        'quotes',
        'reservations',
        'installed_packages',
        'installation_events',
        'installations',
        'websites',
        'delivery_policy',
        'runner_invitations',
        'agent_profiles',
        'backlogs',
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
      ]) {
        store.run('DELETE FROM ' + table + ' WHERE project=?', id)
      }
      store.run('DELETE FROM projects WHERE id=?', id)
    })
}
