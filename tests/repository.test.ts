import test from 'node:test'
import assert from 'node:assert/strict'
import { hash } from '../src/store.ts'
import { uid } from '../src/graph.ts'
import {
  paths,
  inspectBundle,
  changedPaths,
  webFiles,
  sourceKey,
  type Scope,
} from '../src/delivery/repository.ts'
import { applyChanges, repositoryPackage } from '../src/runner/repository.ts'

const source = {
  name: 'School',
  base: 'b'.repeat(40),
  files: [
    { path: 'src/notes.txt', digest: hash('private') },
    { path: 'public/index.html', digest: null },
  ],
}
const scope: Scope = { project: uid(), release: 2, plan: hash('plan'), source }
const files = [
  { path: 'src/notes.txt', text: 'private' },
  { path: 'public/index.html', text: '<title>School</title>' },
]
test('committed text selection rejects ambiguous paths and collisions', () => {
  for (const values of [
    ['/tmp/a'],
    ['../a'],
    ['.git/config'],
    ['a/.env'],
    ['filename.'],
    ['c:/foo'],
    ['con.js'],
    ['a\\b'],
    ['a', 'A'],
    ['a', 'A/b'],
    ['a/b', 'a'],
    ['*.js'],
    ['x#y'],
    ['a\nb'],
  ]) {
    assert.equal(paths.safeParse(values).success, false, values.join(','))
  }
  assert.ok(paths.safeParse(['public/data-1.json', 'src/app.ts']).success)
})
test('canonical bundle includes each selected file once and binds the approved scope', () => {
  const raw = repositoryPackage(scope, files)
  const b = inspectBundle(JSON.parse(raw), scope)
  assert.deepEqual(changedPaths(b), ['public/index.html'])
  assert.deepEqual(webFiles(b), [files[1]])
  assert.equal(sourceKey(b.source), sourceKey(source))
  for (const delta of [
    { project: uid() },
    { release: 3 },
    { plan: hash('other') },
    { source: { ...source, base: 'd'.repeat(40) } },
    { web: [files[1]] },
    { files: [files[1]] },
    { files: [...files, { path: 'other', text: 'x' }] },
    { files: [...files].reverse() },
    { shell: 'build' },
  ]) {
    assert.throws(() => inspectBundle({ ...b, ...delta }, scope))
  }
  assert.throws(() => repositoryPackage(scope, [{ ...files[0], text: 'я'.repeat(1100000) }, files[1]]))
  assert.throws(() => applyChanges([files[0]], scope, { changes: [{ path: 'private.txt', text: 'x' }] }))
  assert.throws(() => applyChanges([files[0]], scope, { changes: [files[0]] }))
  assert.throws(() => applyChanges(files, scope, { changes: [{ ...files[0], text: 'a\0b' }] }))
  assert.deepEqual(applyChanges([files[0]], scope, { changes: [files[1]] }), files)
})
test('only a locally selected offline adapter can supply a separate public tree', () => {
  const adapter = { ...scope, source: { ...source, adapter: 'sha256:' + hash('compiler') } }
  assert.throws(() => repositoryPackage(adapter, files))
  assert.throws(() => repositoryPackage(adapter, files, files))
  assert.throws(() =>
    repositoryPackage(adapter, files, [files[1], { path: 'public/run.sh', text: 'echo' }]),
  )
  const raw = repositoryPackage(adapter, files, [{ ...files[1], text: 'compiled' }])
  assert.throws(() => inspectBundle(JSON.parse(raw), scope))
  assert.deepEqual(webFiles(inspectBundle(JSON.parse(raw), adapter)), [{ ...files[1], text: 'compiled' }])
})
