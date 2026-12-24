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
 DELETE FROM installations WHERE json_extract(body,'$.current.service')=1 OR json_extract(body,'$.previous.service')=1;
 DROP TABLE IF EXISTS websites;
 `)
}
