import { readFileSync } from 'node:fs'
import { readRepository, saveBranch } from '../src/runner/repository.ts'
import { sourceKey } from '../src/delivery/repository.ts'
try {
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === 'check' && !args.length) {
    const { source } = readRepository()
    console.log(JSON.stringify({ source, fingerprint: sourceKey(source) }, null, 2))
  } else if (cmd === 'branch' && args.length === 2) {
    console.log(saveBranch(readFileSync(args[0], 'utf8'), args[1]))
  } else throw Error()
} catch {
  console.error(
    'Check BAAG_REPOSITORY, selected files, HEAD and the package digest. See docs/repository.md.',
  )
  process.exitCode = 1
}
