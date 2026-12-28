import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, resolve } from 'node:path'
import test from 'node:test'
import { releaseNotes } from '../scripts/release-notes.ts'
import { historySchema } from '../src/history.ts'
import { verifyHistory } from '../src/transfer.ts'
import manifest from '../package.json' with { type: 'json' }

const list = existsSync('.git')
  ? execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*.md'], { encoding: 'utf8' })
      .trim()
      .split('\n')
  : ['README.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'docs/describe.md', 'docs/install.md', 'docs/mcp.md']
const files = list.filter((f) => existsSync(f))

// A container build receives only the documents that the tests read.
const partial = !existsSync('README.md') && 'The documents are not complete here'

test('repository links lead to existing files', { skip: partial }, () => {
  for (const file of files) {
    if (/^spec\/approved\/R/.test(file)) continue
    for (const [, target] of readFileSync(file, 'utf8').matchAll(/\]\(([^)\s#]+)(?:#[^)\s]*)?\)/g)) {
      if (/^[a-z]+:/.test(target)) continue
      const path = posix.join(posix.dirname(file), target)
      assert.ok(existsSync(path), file + ' → ' + target)
    }
  }
})
test('the documents install the version of this code', { skip: partial }, () => {
  const read = (file: string) => readFileSync(file, 'utf8')
  const { version } = manifest
  assert.ok(read('README.md').includes(`\n  version=${version}\n`))
  assert.ok(read('docs/install.md').includes(`baag-${version}.tar.gz`))
  assert.ok(read('CHANGELOG.md').includes(`\n## [${version}](`))
  for (const file of ['README.md', 'docs/install.md'])
    for (const [, named] of read(file).matchAll(/baag-(\d+\.\d+\.\d+)/g)) assert.equal(named, version)
  // The text of the release has only links that work outside of the repository.
  const notes = releaseNotes(read('CHANGELOG.md'), version, 'you/baag')
  assert.ok(notes.includes(`](https://github.com/you/baag/blob/v${version}/docs/`))
  assert.doesNotMatch(notes, /\]\((?!https:)|^## /m)
})
test('current documents and the proposal are in English', () => {
  for (const file of files) {
    if (/^(docs\/archive\/ru|spec\/approved\/R)/.test(file)) continue
    let text = readFileSync(file, 'utf8').replace(/\]\([^)]*\)/g, '')
    // An approval in words is quoted as the owner wrote it, next to a translation.
    if (file === 'spec/approved/README.md') text = text.replace(/^ *> .*$/gm, '')
    const found = text.match(/\p{Script=Cyrillic}{2,}/gu)?.filter((w) => w !== 'мин')
    assert.deepEqual(found ?? [], [], file)
  }
  for (const n of [6, 7, 8, 9, 10, 11])
    assert.doesNotMatch(readFileSync(`spec/proposals/r${n}.json`, 'utf8'), /\p{Script=Cyrillic}/u)
})
test('the importable BAAG project holds exactly the approved releases and any open proposal', () => {
  const text = readFileSync('spec/baag-project.json', 'utf8')
  const saved = historySchema.parse(JSON.parse(text))
  verifyHistory(saved)
  // Build it again as the command does, where Git knows nothing. Another time of a release would
  // make the same history a new project.
  const dir = mkdtempSync(join(tmpdir(), 'baag-project-'))
  try {
    cpSync('spec/proposals', join(dir, 'spec/proposals'), { recursive: true })
    for (const { number } of saved.contents.releases)
      cpSync(`spec/approved/R${number}.json`, join(dir, `spec/approved/R${number}.json`))
    execFileSync(process.execPath, [resolve('scripts/project.ts')], { cwd: dir, stdio: 'pipe' })
    // A printed difference of two whole histories needs gigabytes of memory.
    assert.ok(
      readFileSync(join(dir, 'spec/baag-project.json'), 'utf8') === text,
      'Rebuild spec/baag-project.json with npm run spec:project',
    )
  } finally {
    rmSync(dir, { recursive: true })
  }
})
