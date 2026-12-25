import type { DatabaseSync } from 'node:sqlite'

// Until schema 4 the studio also planned, built and checked releases, and kept
// its machines, tasks and practice copies in tables of its own.
//
// Verified results stay readable in delivery_runs and delivery_results. The rest
// stays stored and is not shown. Children come before the tables they refer to.
export const executionTables = [
  'allocations',
  'start_ledger',
  'quotes',
  'reservations',
  'installed_packages',
  'installation_events',
  'installations',
  'delivery_policy',
  'agent_profiles',
  'backlogs',
]

// Automatic preparation of a list, automatic work, or a plan that is under way.
export const automatic =
  "json_extract(body,'$.settings') IS NOT NULL OR json_extract(body,'$.preparation')='automatic' OR json_extract(body,'$.cycle.stage') IN ('plan','build')"

// Nothing is translated into a new permission: unfinished work ends, and every
// machine, invitation and agent of that time loses its access.
export function endExecution(db: DatabaseSync, now: number) {
  const present = new Set(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
      .all()
      .map((t) => String(t.name)),
  )
  const when = (table: string, sql: string) => {
    if (present.has(table)) db.exec(sql)
  }
  db.exec(`
 INSERT INTO delivery_log SELECT project,${now},'system','workStopped','R'||release FROM delivery_runs
  WHERE json_extract(body,'$.state') IN ('running','paused');
 UPDATE delivery_runs SET body=json_set(body,'$.state','cancelled','$.changed',${now})
  WHERE json_extract(body,'$.state') IN ('running','paused');
 UPDATE runner_keys SET body=json_set(body,'$.phase','revoked');
 DELETE FROM challenges;
 `)
  // What the owner had set stays readable in the database, but switched off.
  when(
    'delivery_policy',
    `INSERT INTO delivery_log SELECT project,${now},'system','automationStopped',coalesce('R'||json_extract(body,'$.cycle.release'),'') FROM delivery_policy WHERE ${automatic};
 UPDATE delivery_policy SET body=json_object('ended',json(body)) WHERE json_extract(body,'$.ended') IS NULL`,
  )
  when('agent_profiles', `UPDATE agent_profiles SET revoked=${now} WHERE revoked IS NULL`)
  when(
    'installations',
    `INSERT INTO delivery_log SELECT project,${now},'system','copyClosed',coalesce('R'||json_extract(body,'$.current.release'),'') FROM installations;
 DELETE FROM installations`,
  )
  // Resources refer to slots, so they go first.
  for (const table of [
    'resource_slots',
    'runner_slots',
    'runner_nonces',
    'runner_invitations',
    'websites',
  ])
    db.exec('DROP TABLE IF EXISTS ' + table)
}
