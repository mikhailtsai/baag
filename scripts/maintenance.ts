import { checkInstallation, restoreEmpty } from '../src/installation.ts'
import { applyAllocation } from '../src/delivery/usage.ts'
import { readFileSync } from 'node:fs'
import { Store } from '../src/store.ts'
import { snapshot, recover, resetAccount, provision } from '../src/recovery.ts'
import { existsSync } from 'node:fs'
process.umask(0o077)
const [op, ...args] = process.argv.slice(2)
try {
  if (op === 'doctor' && args.length === 1) console.log(JSON.stringify(checkInstallation(args[0])))
  else if (op === 'restore-empty' && args.length === 2)
    console.log(JSON.stringify(restoreEmpty(args[0], args[1])))
  else if (op === 'allocation' && args.length === 3 && existsSync(args[0])) {
    const store = new Store(args[0])
    try {
      console.log(applyAllocation(store, args[1], JSON.parse(readFileSync(args[2], 'utf8')), Date.now()))
    } finally {
      store.db.close()
    }
  } else if (op === 'snapshot' && args.length === 2) console.log(await snapshot(args[0], args[1]))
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
} catch {
  console.error(
    'Maintenance failed. Check credentials, database paths and initial state. See docs/operations.md.',
  )
  process.exitCode = 1
}
