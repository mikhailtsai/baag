import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import test from 'node:test'

// These two images copy selected files. A missing one stops the container only
// at start, so follow the imports of each entry point here.
const stage = (text: string, name: string) =>
  text.split(/^FROM /m).find((s) => new RegExp(' AS ' + name + '\\n').test(s))!
const copied = (text: string) =>
  [...text.matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap((m) => m[1].split(' '))

test(
  'the product and verifier images contain every module they import',
  {
    skip: !existsSync('Dockerfile') && 'No Dockerfile in this copy',
  },
  () => {
    const dockerfile = readFileSync('Dockerfile', 'utf8')
    const product = copied(stage(dockerfile, 'product'))
    const verifier = [...product, ...copied(stage(dockerfile, 'verifier'))]
    for (const [entry, files] of [
      ['src/product/server.ts', product],
      ['src/runner/verify.ts', verifier],
    ] as const) {
      const seen = new Set<string>()
      const follow = (path: string) => {
        if (seen.has(path)) return
        seen.add(path)
        assert.ok(
          files.some((f) => (f.endsWith('/') ? path.startsWith(f) : path === f)),
          entry + ' needs ' + path,
        )
        // Type imports disappear before the code runs.
        const code = readFileSync(path, 'utf8').matchAll(
          /^(?:import|export)\s+(?!type\b)[^'"]*?from '(\.[^']+)'/gm,
        )
        for (const [, target] of code) follow(posix.join(posix.dirname(path), target))
      }
      follow(entry)
      assert.ok(seen.size > 3)
    }
  },
)
