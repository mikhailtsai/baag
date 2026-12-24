import type { DatabaseSync } from 'node:sqlite'
import { fail, type Run } from './delivery/dispatch.ts'
import type { AgentRef } from './delivery/protocol.ts'

// Until schema 3 the studio also published: to its own website, to GitLab Pages
// and to an application server. Now its work ends at a verified result.
//
// Nothing is translated into a new permission. A policy that allowed publishing
// is switched off, publishing machines and agents lose their access, and the
// history of what happened stays.
export function endAtVerifiedResult(db: DatabaseSync, now: number) {
  db.exec(`
 UPDATE delivery_policy SET body=json_remove(body,'$.settings.destination')
  WHERE json_extract(body,'$.settings.destination.kind')='verification';
 INSERT INTO delivery_log SELECT project,${now},'system','publishingRemoved',coalesce(json_extract(body,'$.settings.destination.kind'),'') FROM delivery_policy
  WHERE json_extract(body,'$.settings.destination') IS NOT NULL;
 UPDATE delivery_runs SET body=json_set(body,'$.state','paused')
  WHERE json_extract(body,'$.state')='running' AND project IN (SELECT project FROM delivery_policy WHERE json_extract(body,'$.settings.destination') IS NOT NULL);
 UPDATE delivery_policy SET body=json_set(json_remove(body,'$.settings'),'$.revision',json_extract(body,'$.revision')+1)
  WHERE json_extract(body,'$.settings.destination') IS NOT NULL;
 UPDATE delivery_policy SET body=json_set(body,'$.cycle.stage','verified')
  WHERE json_extract(body,'$.cycle.stage') IN ('install','deploy','observe','live');
 UPDATE delivery_policy SET body=json_set(body,'$.cycle.stage','stopped')
  WHERE json_extract(body,'$.settings') IS NULL AND json_extract(body,'$.cycle.stage') IN ('plan','build');
 UPDATE delivery_policy SET body=json_remove(body,'$.cycle.job','$.cycle.reason','$.cycle.retryAt','$.cycle.webRevision','$.cycle.installRevision','$.cycle.installation','$.cycle.observed');
 UPDATE runner_keys SET body=json_set(body,'$.phase','revoked') WHERE json_extract(body,'$.harness')='devops';
 UPDATE runner_keys SET body=json_remove(body,'$.app','$.serviceSeen');
 UPDATE agent_profiles SET revoked=${now} WHERE json_extract(body,'$.client')='devops' AND revoked IS NULL;
 DELETE FROM runner_slots WHERE runner IN (SELECT id FROM runner_keys WHERE json_extract(body,'$.harness')='devops');
 UPDATE delivery_runs SET body=json_set(body,'$.state','cancelled')
  WHERE json_extract(body,'$.service') IS NOT NULL AND json_extract(body,'$.state') IN ('running','paused');
 DELETE FROM challenges;
 DROP TABLE IF EXISTS websites;
 `)
  forgetPublishers(db)
  endStoppedWork(db, now)
  keepLocalCopies(db, now)
}
type Row = { id: string; body: string }
// A team often had a publisher next to its builder and browser. Work that goes on
// must not wait for that agent, and the owner must be able to resume the rest.
function forgetPublishers(db: DatabaseSync) {
  const gone = db
    .prepare(
      "SELECT project,agent,revision FROM agent_profiles WHERE json_extract(body,'$.client')='devops'",
    )
    .all()
    .map((a) => [a.project, a.agent, a.revision].join())
  for (const [table, key, at] of [
    ['delivery_runs', 'id', 'body'],
    ['installations', 'project', 'body'],
    ['delivery_policy', 'project', 'settings'],
  ]) {
    const rows = db.prepare(`SELECT ${key} AS id,project,body FROM ${table}`).all() as (Row & {
      project: string
    })[]
    for (const { id, project, body } of rows) {
      const record = JSON.parse(body)
      const team: { agents?: AgentRef[] } | undefined = at === 'body' ? record : record.settings
      const kept = team?.agents?.filter((a) => !gone.includes([project, a.key, a.revision].join()))
      if (!team?.agents || kept!.length === team.agents.length) continue
      team.agents = kept
      db.prepare(`UPDATE ${table} SET body=? WHERE ${key}=?`).run(JSON.stringify(record), id)
    }
  }
}
function free(db: DatabaseSync, lease: { id: string; started?: number }, now: number) {
  if (lease.started === undefined) db.prepare('DELETE FROM runner_slots WHERE lease=?').run(lease.id)
  else db.prepare('UPDATE runner_slots SET expires=? WHERE lease=?').run(now, lease.id)
}
// The same end as after Pause: no task keeps a machine or looks unfinished.
function endStoppedWork(db: DatabaseSync, now: number) {
  const rows = db
    .prepare(
      "SELECT id,body FROM delivery_runs WHERE json_extract(body,'$.state') IN ('paused','cancelled')",
    )
    .all() as Row[]
  for (const { id, body } of rows) {
    const run: Pick<Run, 'jobs' | 'revision'> = JSON.parse(body)
    const open = run.jobs?.filter((j) => j.lease) ?? []
    if (!open.length) continue
    for (const j of open) {
      free(db, j.lease!, now)
      db.prepare('UPDATE start_ledger SET held=0 WHERE operation=?').run(j.lease!.id)
      fail(j, 'interrupted', now)
    }
    run.revision++
    db.prepare('UPDATE delivery_runs SET body=? WHERE id=?').run(JSON.stringify(run), id)
  }
}
type Installed = {
  id: string
  revision: number
  op: string
  state: string
  seen?: number
  current?: { service?: boolean; release: number; digest: string; run: string }
  previous?: Installed['current']
  check?: { lease?: { id: string; started?: number } }
}
// One record holds the open copy and the one before it. Only the versions of the
// application server go away. If one was open, the local copy before it returns
// unconfirmed, as after a failed installation, and opens after a new check.
function keepLocalCopies(db: DatabaseSync, now: number) {
  const rows = db.prepare('SELECT project,body FROM installations').all() as {
    project: string
    body: string
  }[]
  for (const { project, body } of rows) {
    const s: Installed = JSON.parse(body)
    if (!s.current?.service && !s.previous?.service) continue
    if (s.previous?.service) delete s.previous
    if (s.current?.service) {
      if (s.check?.lease) free(db, s.check.lease, now)
      db.prepare('UPDATE start_ledger SET held=0 WHERE operation=?').run(s.id)
      s.current = s.previous
      delete s.previous
      delete s.check
      delete s.seen
      s.state = s.current ? 'unknown' : 'empty'
      s.revision++
      const { revision, op, current } = s
      db.prepare('INSERT INTO installation_events VALUES(?,?,?,?,?)').run(
        project,
        now,
        s.id,
        s.state,
        JSON.stringify({
          revision,
          op,
          release: current?.release,
          digest: current?.digest,
          run: current?.run,
        }),
      )
    }
    db.prepare('UPDATE installations SET body=? WHERE project=?').run(JSON.stringify(s), project)
  }
}
