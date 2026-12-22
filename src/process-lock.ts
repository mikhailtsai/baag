import { DatabaseSync } from 'node:sqlite'
import { lstatSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

// A separate SQLite lock leaves online snapshots and administrative reads
// available. The OS releases it on process exit, including an unclean exit.
export function claimServer(file: string) {
  if (file === ':memory:') return () => {}
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const path = file + '.server-lock'
  const entry = lstatSync(path, { throwIfNoEntry: false })
  if (entry && (!entry.isFile() || entry.nlink !== 1)) throw Error('Invalid server lock path')
  const lock = new DatabaseSync(path)
  try {
    lock.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE')
    return () => lock.close()
  } catch {
    lock.close()
    throw Error('Another BAAG process is using this data directory or the lock is unavailable')
  }
}
