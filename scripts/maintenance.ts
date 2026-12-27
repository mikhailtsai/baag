import { checkInstallation, restoreEmpty } from '../src/installation.ts'
import { schemaVersion, Store } from '../src/store.ts'
import { snapshot, recover, resetAccount, provision } from '../src/recovery.ts'
import { Problem } from '../src/graph.ts'
import { existsSync } from 'node:fs'
process.umask(0o077)
const [op, ...args] = process.argv.slice(2)
try {
  if (op === 'doctor' && args.length === 1) console.log(JSON.stringify(checkInstallation(args[0])))
  else if (op === 'ending' && args.length === 1) {
    // Not a failure: the operator has to decide.
    const question = 3
    // A new installation has no database yet.
    const found = existsSync(args[0]) ? checkInstallation(args[0]) : undefined
    if (found && found.schema < schemaVersion) {
      console.log(
        `This version changes the database from schema ${found.schema} to ${schemaVersion}. No earlier version can open it then, so the only way back is a copy from before.`,
      )
      process.exitCode = question
    }
    const stops = found?.stops
    if (stops && Object.values(stops).some(Boolean)) {
      console.log(
        `This version no longer executes work. It stops unfinished work: ${stops.work}, disconnects machines: ${stops.machines}, withdraws invitations of machines: ${stops.invitations}, ends agents: ${stops.agents}, turns off automatic work in projects: ${stops.automatic}, leaves unused plans: ${stops.plans}, closes practice copies: ${stops.copies}. Verified results stay readable.`,
      )
      process.exitCode = question
    }
  } else if (op === 'restore-empty' && args.length === 2)
    console.log(JSON.stringify(restoreEmpty(args[0], args[1])))
  else if (op === 'snapshot' && args.length === 2) console.log(await snapshot(args[0], args[1]))
  else if (op === 'recover' && args.length === 3) console.log(await recover(args[0], args[1], args[2]))
  else if (
    (op === 'init-owner' || (op === 'reset-account' && existsSync(args[0]))) &&
    args.length === 2 &&
    !process.stdin.isTTY
  ) {
    let input = ''
    process.stdin.setEncoding('utf8')
    for await (const chunk of process.stdin) {
      input += chunk
      if (input.length > 260) throw Error()
    }
    const store = new Store(args[0])
    try {
      await (op === 'init-owner' ? provision : resetAccount)(store, args[1], input.replace(/\r?\n$/, ''))
    } finally {
      store.db.close()
    }
    console.log(
      op === 'init-owner'
        ? 'Owner created. Sign in and register a passkey.'
        : 'Account reset. Register a new passkey.',
    )
  } else throw Error()
} catch (e) {
  // Only this one says what to do. Any other could repeat what was typed.
  if (e instanceof Problem && e.status === 409) console.error(e.message)
  console.error(
    'Maintenance failed. Check credentials, database paths and initial state. See docs/operations.md.',
  )
  process.exitCode = 1
}
