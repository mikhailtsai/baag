import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { projectHistory } from '../scripts/project.ts'
import { releaseNotes } from '../scripts/release-notes.ts'
import { historySchema } from '../src/history.ts'
import { restoreEmpty } from '../src/installation.ts'
import { purge, transition } from '../src/lifecycle.ts'
import { Store } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import { verifyHistory } from '../src/transfer.ts'
import { initialize } from '../src/workflow.ts'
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
test(
  'LP10 a whole backup has the members and projects of its day, and the documented list shows them',
  {
    skip: partial,
  },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'baag-list-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'now.sqlite')
    const store = new Store(file)
    store.run("INSERT INTO users VALUES('u','owner','',NULL),('v','former','',NULL)")
    store.run("INSERT INTO platform(singleton,owner) VALUES(1,'u')")
    const owner = { user: 'u', name: 'owner', role: 'owner', channel: 'web' } as const
    const [shop, erased] = ['Shop', 'Erased'].map((name) => {
      const p = initialize(name, studio(), owner, 'en')
      store.save(p)
      store.run("INSERT INTO members VALUES(?,'u','owner')", p.id)
      return p.id
    })
    store.run("INSERT INTO members VALUES(?,'v','editor')", shop)
    store.createSession('u')
    store.run('PRAGMA wal_checkpoint(TRUNCATE)')
    // The files as they lie on the disk, put back with the documented command.
    const old = join(dir, 'old.sqlite')
    cpSync(file, old)
    store.run("DELETE FROM members WHERE user='v'")
    store.run("INSERT INTO lifecycle VALUES(?,'closing',2,1)", erased)
    purge(store, Date.now())
    store.db.close()
    const back = join(dir, 'back.sqlite')
    assert.equal(restoreEmpty(old, back).closed.sessions, 1)

    const text = readFileSync('docs/operations.md', 'utf8')
    const code = text.match(/^list='([^']+)'$/m)![1]
    const list = (path: string) =>
      execFileSync(process.execPath, ['-e', code, path], { encoding: 'utf8' })
    assert.match(list(file), /Shop/)
    assert.doesNotMatch(list(file), /Erased|former/)
    assert.ok(list(file).includes(erased))
    assert.match(list(back), /Erased[^]*'owner'[^]*'former'/)
  },
)
test(
  'I4 the documented comparison shows when a deletion is due, and the date can be corrected before the start',
  { skip: partial },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'baag-deadline-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const day = 86400000
    const now = Date.now()
    const file = join(dir, 'now.sqlite')
    const store = new Store(file)
    store.run("INSERT INTO users VALUES('u','owner','',NULL)")
    store.run("INSERT INTO platform(singleton,owner) VALUES(1,'u')")
    const owner = { user: 'u', name: 'owner', role: 'owner', channel: 'web' } as const
    const [again, cancelled] = ['Again', 'Cancelled'].map((name) => {
      const p = initialize(name, studio(), owner, 'en')
      store.save(p)
      store.run("INSERT INTO members VALUES(?,'u','owner')", p.id)
      return p.id
    })
    const say = (id: string, op: 'archiveProject' | 'closeProject' | 'restoreProject', time: number) => {
      const p = store.read(id)
      transition(store, p, 'u', { op, revision: store.lifecycle(id).revision, name: p.name }, time)
    }
    for (const id of [again, cancelled]) {
      say(id, 'archiveProject', now - 31 * day)
      say(id, 'closeProject', now - 31 * day)
    }
    store.run('PRAGMA wal_checkpoint(TRUNCATE)')
    const old = join(dir, 'old.sqlite')
    cpSync(file, old)
    for (const id of [again, cancelled]) say(id, 'restoreProject', now - 10 * day)
    say(again, 'closeProject', now - 9 * day)
    const { deadline } = store.lifecycle(again)
    store.db.close()

    const text = readFileSync('docs/operations.md', 'utf8')
    const code = (name: string) => text.match(new RegExp(`^${name}='([^']+)'$`, 'm'))![1]
    const list = (path: string) =>
      execFileSync(process.execPath, ['-e', code('list'), path], { encoding: 'utf8' })
    const keep = (path: string, project: string, date: string) =>
      spawnSync(process.execPath, ['-e', code('keep'), path, project, date], { encoding: 'utf8' })
    const date = new Date(deadline).toISOString()
    assert.ok(list(file).includes(date))
    const back = join(dir, 'back.sqlite')
    restoreEmpty(old, back)
    const passed = new Date(now - day).toISOString()
    assert.equal(list(back).split(passed).length, 3)
    assert.ok(!list(back).includes(date))
    // Without a correction the first start erases both.
    const lost = join(dir, 'lost.sqlite')
    cpSync(back, lost)
    const started = new Store(lost)
    purge(started, now)
    assert.equal(started.all('SELECT id FROM projects').length, 0)
    started.db.close()

    assert.equal(keep(back, again, date).status, 0)
    assert.ok(list(back).includes(date))
    assert.equal(keep(back, cancelled, new Date(now + 3 * day).toISOString()).status, 0)
    assert.notEqual(keep(back, 'unknown', date).status, 0)
    assert.notEqual(keep(back, again, passed).status, 0)
    const next = new Store(back)
    t.after(() => next.db.close())
    purge(next, now)
    assert.equal(next.lifecycle(again).deadline, deadline)
    const p = next.read(cancelled)
    const { revision } = next.lifecycle(cancelled)
    transition(next, p, 'u', { op: 'restoreProject', revision, name: p.name }, now)
    assert.equal(next.lifecycle(cancelled).state, 'archived')
    purge(next, deadline)
    assert.deepEqual(
      next.all<{ name: string }>('SELECT name FROM projects').map((x) => x.name),
      ['Cancelled'],
    )
  },
)
test(
  'the documented comparison reads files from before projects could be deleted',
  { skip: partial },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'baag-early-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'early.sqlite')
    const store = new Store(file)
    store.run("INSERT INTO users VALUES('u','owner','',NULL)")
    store.run("INSERT INTO projects VALUES('p','Shop','{}')")
    store.run("INSERT INTO members VALUES('p','u','owner')")
    store.db.exec('DROP TABLE lifecycle; DROP TABLE tombstones')
    store.db.close()
    const code = readFileSync('docs/operations.md', 'utf8').match(/^list='([^']+)'$/m)![1]
    assert.match(
      execFileSync(process.execPath, ['-e', code, file], { encoding: 'utf8' }),
      /Shop[^]*'owner'/,
    )
  },
)
test(
  'T28 the guide tells a release with nothing to build by what no task covers',
  { skip: partial },
  () => {
    const guide = readFileSync('docs/work.md', 'utf8')
    const about = guide
      .split('\n')
      .find((line) => line.startsWith('A release can have nothing to build'))!
    assert.match(about, /`uncovered` is empty before there is any task/)
    assert.match(about, /`changes` can still list actors, terms and examples/)
    assert.doesNotMatch(guide, /`changes` has no entries|`changes` lists all that has to be built/)
  },
)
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
  const saved = historySchema.parse(JSON.parse(readFileSync('spec/baag-project.json', 'utf8')))
  verifyHistory(saved)
  // A printed difference of two whole histories needs gigabytes of memory.
  assert.ok(
    isDeepStrictEqual(saved, projectHistory(saved.contents.releases.map((r) => r.time))),
    'Rebuild spec/baag-project.json with npm run spec:project',
  )
})
