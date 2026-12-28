import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { approved, readArtifact } from '../scripts/artifact.ts'
import { projectHistory } from '../scripts/project.ts'
import { releaseNotes } from '../scripts/release-notes.ts'
import { editions } from '../src/development.ts'
import { restoreEmpty } from '../src/installation.ts'
import { purge, transition } from '../src/lifecycle.ts'
import { stableJson } from '../src/stable.ts'
import { hash, Store } from '../src/store.ts'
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
test(
  'the instructions for the BAAG project keep the studio at the one port where it reads itself',
  {
    skip: partial,
  },
  () => {
    // The container listens at one port, and a studio answers only under its own address. So at
    // another port it cannot read its own version file, at no address.
    const [, outside, inside] = readFileSync('compose.yaml', 'utf8').match(
      /127\.0\.0\.1:\$\{BAAG_PORT:-(\d+)\}:(\d+)/,
    )!
    assert.equal(outside, inside)
    const section = (file: string, title: string) =>
      readFileSync(file, 'utf8').split(`\n## ${title}\n`)[1].split('\n## ')[0]
    const all = [
      section('README.md', 'See BAAG describe itself'),
      section('spec/approved/README.md', 'Continue the BAAG project'),
      readFileSync('spec/proposals/README.md', 'utf8'),
    ]
    for (const text of all) {
      assert.ok(text.includes(`http://localhost:${inside}/baag-project.json`))
      for (const [, port] of text.matchAll(/(?:localhost:|BAAG_PORT=|\bport )(\d+)/g))
        assert.equal(port, inside)
    }
    for (const text of all.slice(0, 2))
      assert.ok(text.includes(`http://localhost:${inside}/version.json`))
  },
)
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
test('the backup of a studio in k3s ends with a new copy or with an error', { skip: partial }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-k3s-copy-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const block = readFileSync('docs/k3s.md', 'utf8').match(/^copy="studio-[^]+?(?=^```)/m)![0]
  // The clock stands still, and the cluster only gives and reads the bytes.
  const stands = `date() { echo 20261228-100000; }
kubectl() { case "$*" in *backup) printf %s "$DATA"; return "$CODE" ;; *verify) test "$(cat)" = "$DATA" ;; esac; }
`
  const run = (DATA: string, CODE = '0') =>
    spawnSync('sh', ['-c', stands + block], { cwd: dir, env: { ...process.env, DATA, CODE } }).status
  const copies = () => readdirSync(dir).filter((name) => name.endsWith('.tgz'))
  assert.notEqual(run('none', '1'), 0)
  assert.deepEqual(copies(), [])
  assert.equal(run('one'), 0)
  assert.notEqual(run('two'), 0)
  assert.deepEqual(copies(), ['studio-20261228-100000.tgz'])
  assert.equal(readFileSync(join(dir, copies()[0]), 'utf8'), 'one')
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
test('the importable BAAG project holds every approved release with its text and time', () => {
  const made = projectHistory()
  verifyHistory(made)
  const { releases } = made.contents
  // The times and texts of the last file that was kept in the repository.
  const early = [
    ['2026-12-22T07:59:47Z', 1],
    ['2026-12-22T07:59:47Z', 2],
    ['2026-12-22T07:59:47Z', 3],
    ['2026-12-22T22:56:53Z', 4],
    ['2026-12-23T13:34:04Z', 5],
    ['2026-12-24T01:33:42Z', 6],
    ['2026-12-24T01:59:06Z', 7],
    ['2026-12-25T21:16:55Z', 8],
    ['2026-12-26T04:06:15Z', 9],
    ['2026-12-26T09:48:31Z', 10],
    ['2026-12-26T15:18:08Z', 11],
    ['2026-12-26T18:08:30Z', 12],
  ] as const
  assert.deepEqual(
    releases.slice(0, 12).map((r) => [r.time, r.name]),
    early.map(([time, n]) => [Date.parse(time), 'BAAG R' + n]),
  )
  // A printed difference of two whole histories needs gigabytes of memory.
  assert.equal(
    hash(stableJson(releases.slice(0, 12))),
    'c7e764734eb3fbc701e9311ce405c407459f69f86cad9fabec530e9502b5910e',
  )
  const last = approved('spec/approved')!
  const texts = editions(releases).map(
    ({ release }) => readArtifact(`spec/approved/R${release}.json`).graph,
  )
  assert.ok(
    isDeepStrictEqual(
      releases.map((r) => r.graph),
      texts,
    ),
  )
  assert.deepEqual(editions(releases).at(-1), { release: last.release, edition: last.edition ?? 1 })
  assert.ok(isDeepStrictEqual(made, projectHistory()), 'two runs are equal')
})
