import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  lstatSync,
  mkdtempSync,
  rmSync,
  linkSync,
  copyFileSync,
  constants,
  unlinkSync,
  chmodSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { claimServer } from './process-lock.ts'
import { executesNothing, readableSchema, studioId } from './store.ts'
import { automatic } from './migrate.ts'
import { verify } from './recovery.ts'
import { verifyModelVault } from './providers.ts'
import { ensure } from './graph.ts'
import manifest from '../package.json' with { type: 'json' }

// Intentionally read only. A check never provisions, migrates or contacts a model.
export function checkInstallation(file: string) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    db.exec('BEGIN')
    const schema = Number(db.prepare('PRAGMA user_version').get()?.user_version)
    ensure(
      db.prepare('PRAGMA application_id').get()?.application_id === studioId && readableSchema(schema),
      'Unsupported studio database',
    )
    const releases = verify(db)
    const owner = db.prepare('SELECT owner,body FROM platform WHERE singleton=1').get()
    const projects = Number(db.prepare('SELECT count(*) n FROM projects').get()?.n)
    ensure(
      owner || (!projects && !db.prepare('SELECT 1 FROM users LIMIT 1').get()),
      'Missing installation owner',
    )
    const stops = schema < executesNothing ? unfinished(db) : undefined
    const modelKeys = verifyModelVault(file, owner?.body ? String(owner.body) : null)
    return {
      version: manifest.version,
      schema,
      ownerConfigured: !!owner,
      projects,
      releases,
      modelKeys,
      ...(stops ? { stops } : {}),
    }
  } finally {
    db.close()
  }
}

// What the first start of this version ends. BAAG no longer executes work.
function unfinished(db: DatabaseSync) {
  const present = new Set(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
      .all()
      .map((t) => t.name),
  )
  const count = (table: string, where: string) =>
    present.has(table) ? Number(db.prepare(`SELECT count(*) n FROM ${table} WHERE ${where}`).get()!.n) : 0
  return {
    work: count('delivery_runs', "json_extract(body,'$.state') IN ('running','paused')"),
    machines: count('runner_keys', "json_extract(body,'$.phase')<>'revoked'"),
    invitations: count('runner_invitations', 'runner IS NULL AND expires>' + Date.now()),
    agents: count(
      'agent_profiles',
      'revoked IS NULL AND revision=(SELECT max(revision) FROM agent_profiles x WHERE x.project=agent_profiles.project AND x.agent=agent_profiles.agent)',
    ),
    automatic: count('delivery_policy', automatic),
    // A list or plan for a release that no build used.
    plans: count(
      'backlogs',
      `NOT EXISTS(SELECT 1 FROM delivery_runs r WHERE r.project=backlogs.project AND r.release=backlogs.release)
       AND release=(SELECT max(release) FROM backlogs x WHERE x.project=backlogs.project)`,
    ),
    copies: count('installations', "json_extract(body,'$.current') IS NOT NULL"),
  }
}

// A copy knows nothing of what was closed since. So nobody comes in with it: people sign in
// again, and the owner connects clients anew. The product has to answer once more, because
// what it said that day proves nothing about today.
function closeAccess(file: string) {
  const db = new DatabaseSync(file)
  try {
    const count = (table: string) => Number(db.prepare(`DELETE FROM ${table}`).run().changes)
    const present = new Set(
      db
        .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
        .all()
        .map((t) => String(t.name)),
    )
    db.exec('BEGIN IMMEDIATE')
    const closed = {
      connections: count('keys'),
      sessions: count('sessions'),
      invitations: count('invites'),
    }
    count('challenges')
    // Up to version 0.4 machines signed in with keys of their own.
    if (present.has('runner_keys'))
      closed.connections += Number(
        db
          .prepare(
            "UPDATE runner_keys SET body=json_set(body,'$.phase','revoked') WHERE json_extract(body,'$.phase') IS NOT 'revoked'",
          )
          .run().changes,
      )
    if (present.has('runner_invitations')) closed.invitations += count('runner_invitations')
    if (present.has('version_sources'))
      db.exec(
        "UPDATE version_sources SET body=json_remove(json_set(body,'$.seen.time',0),'$.tried') WHERE json_extract(body,'$.seen') IS NOT NULL",
      )
    db.exec('COMMIT')
    db.exec('PRAGMA journal_mode=DELETE')
    return closed
  } finally {
    db.close()
  }
}

// Only the operator can import a full trusted snapshot into an empty volume.
// The lock prevents startup until the key and database have both been restored.
export function restoreEmpty(source: string, target: string) {
  const summary = checkInstallation(source)
  const release = claimServer(target)
  const created: string[] = []
  let temp: string | undefined
  try {
    for (const suffix of ['', '-wal', '-shm', '-journal', '.model-key']) {
      ensure(!lstatSync(target + suffix, { throwIfNoEntry: false }), 'Use an empty volume')
    }
    for (const suffix of ['-wal', '-journal']) {
      ensure(
        !lstatSync(source + suffix, { throwIfNoEntry: false })?.size,
        'Use a complete offline snapshot',
      )
    }
    if (lstatSync(source + '.model-key', { throwIfNoEntry: false })) {
      const key = readFileSync(source + '.model-key')
      ensure(key.length === 32, 'Invalid model key')
      writeFileSync(target + '.model-key', key, { flag: 'wx', mode: 0o600 })
      created.push(target + '.model-key')
    }
    temp = mkdtempSync(join(dirname(target), '.baag-restore-'))
    const staged = join(temp, 'restored')
    copyFileSync(source, staged, constants.COPYFILE_EXCL)
    chmodSync(staged, 0o600)
    if (created.length) copyFileSync(target + '.model-key', staged + '.model-key')
    const closed = closeAccess(staged)
    checkInstallation(staged)
    linkSync(staged, target)
    created.push(target)
    return { ...summary, closed }
  } catch (e) {
    for (const path of created.reverse()) unlinkSync(path)
    throw e
  } finally {
    try {
      if (temp) rmSync(temp, { recursive: true, force: true })
    } finally {
      release()
    }
  }
}
