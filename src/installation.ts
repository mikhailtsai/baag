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
import { readableSchema, studioId } from './store.ts'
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
    const modelKeys = verifyModelVault(file, owner?.body ? String(owner.body) : null)
    return {
      version: manifest.version,
      schema,
      ownerConfigured: !!owner,
      projects,
      releases,
      modelKeys,
    }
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
    checkInstallation(staged)
    linkSync(staged, target)
    created.push(target)
    return summary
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
