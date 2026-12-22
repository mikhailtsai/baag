import { productDatabaseId } from './store.ts'
import { backup, DatabaseSync } from 'node:sqlite'
import { mkdtempSync, chmodSync, linkSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checksum, deployment, inspectApplication, target, stateSchema } from './contract.ts'

// An online SQLite snapshot includes committed WAL transactions. Restore by
// copying to a new empty directory with the product service stopped.
export async function copyProduct(source: string, destination: string) {
  const dir = mkdtempSync(join(dirname(destination), '.baag-snapshot-'))
  const temp = join(dir, 'product.sqlite')
  try {
    const db = new DatabaseSync(source, { readOnly: true })
    try {
      await backup(db, temp)
    } finally {
      db.close()
    }
    const check = new DatabaseSync(temp, { readOnly: true })
    try {
      if (check.prepare('PRAGMA application_id').get()?.application_id !== productDatabaseId)
        throw Error('Not a product')
      if (check.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw Error('Database damaged')
      const row = check.prepare('SELECT * FROM destination WHERE id=1').get()
      if (!row) throw Error('Not a product')
      const identity = target.parse({ service: row.instance, projectId: row.project, origin: row.origin })
      let release = 0
      for (const entry of [row.previous, row.current]) {
        if (entry === null) continue
        const v = deployment.parse(JSON.parse(String(entry)))
        if (v.project !== identity.projectId || checksum(v.artifact) !== v.digest || v.release <= release)
          throw Error('Mismatched release')
        inspectApplication(v.artifact, v.checks)
        release = v.release
      }
      let visitors = 0
      for (const { state } of check.prepare('SELECT state FROM visitors').iterate()) {
        stateSchema.parse(JSON.parse(String(state)))
        visitors++
      }
      const receipts = check.prepare('SELECT count(*) n FROM actions').get()!.n
      chmodSync(temp, 0o600)
      linkSync(temp, destination)
      return { release, visitors, receipts }
    } finally {
      check.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [source, destination] = process.argv.slice(2)
  try {
    if (!source || !destination) throw Error()
    console.log('Verified product copy', await copyProduct(source, destination))
  } catch {
    console.error(
      'Product copy failed. Check the source and use a new destination path in a private directory.',
    )
    process.exitCode = 1
  }
}
