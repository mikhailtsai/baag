import type { DatabaseSync } from 'node:sqlite'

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
 DROP TABLE IF EXISTS websites;
 `)
  keepLocalCopies(db, now)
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
      const lease = s.check?.lease
      if (lease?.started === undefined)
        db.prepare('DELETE FROM runner_slots WHERE lease=?').run(lease?.id ?? '')
      else db.prepare('UPDATE runner_slots SET expires=? WHERE lease=?').run(now, lease.id)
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
