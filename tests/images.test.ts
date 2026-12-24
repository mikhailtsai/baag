import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import test from 'node:test'

// This image copies selected files. A missing one stops the container only at
// start, so follow the imports of its entry point here.
const stage = (text: string, name: string) =>
  text.split(/^FROM /m).find((s) => new RegExp(' AS ' + name + '\\n').test(s))!
const copied = (text: string) =>
  [...text.matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap((m) => m[1].split(' '))

test(
  'the verifier image contains every module it imports',
  {
    skip: !existsSync('Dockerfile') && 'No Dockerfile in this copy',
  },
  () => {
    const files = copied(stage(readFileSync('Dockerfile', 'utf8'), 'verifier'))
    const seen = new Set<string>()
    const follow = (path: string) => {
      if (seen.has(path)) return
      seen.add(path)
      assert.ok(files.includes(path), 'The image needs ' + path)
      // Type imports disappear before the code runs.
      const code = readFileSync(path, 'utf8').matchAll(
        /^(?:import|export)\s+(?!type\b)[^'"]*?from '(\.[^']+)'/gm,
      )
      for (const [, target] of code) follow(posix.join(posix.dirname(path), target))
    }
    follow('src/runner/verify.ts')
    assert.ok(seen.size > 1)
  },
)
