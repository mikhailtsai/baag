import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { siteStatus } from '../src/delivery/installation.ts'
import { recordAction, records } from '../src/delivery/records.ts'
import { example } from '../src/runner/site.ts'
import { hash, Store } from '../src/store.ts'
import type { Agent } from '../src/workflow.ts'
import { input } from './fixtures/page-0.2.0.ts'

// The studio compiles an installed page again and compares every byte. If a
// hash changes here, an upgrade takes working applications offline: restore the
// old page and add a variant. Never update a hash.
test('a page with plain tables stays exactly what 0.2.0 compiled', () => {
  for (const [lang, digest] of [
    ['en', '40fcc380fe78695635911a6ce29f36ddfe21341e48bf77c60baf9732ce1b30a2'],
    ['ru', '6359e9a23a3907cc766df26e3b1ac0282616c8cd070a96d279f7715c7d9d9e81'],
  ] as const)
    assert.equal(hash(example({ ...input, lang })), digest)
})

// The database was written by the released 0.2.0 code: one project, a confirmed
// local installation and an open booking 180 minutes ahead.
test('an application installed in 0.2.0 keeps working after the upgrade', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'baag-upgrade-'))
  const file = join(dir, 'studio.sqlite')
  writeFileSync(file, gunzipSync(readFileSync('tests/fixtures/studio-0.2.0.db.gz')), { mode: 0o600 })
  const store = new Store(file)
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true })
  })
  const { id } = store.get<{ id: string }>('SELECT id FROM projects')!
  const p = store.read(id)
  const owner: Agent = { channel: 'web', role: 'owner', name: 'Owner', user: 'owner' }
  const { created } = store.get<{ created: number }>('SELECT created FROM reservations')!
  const now = created + 600000
  const site = () => store.tx(() => siteStatus(store, p, now))
  assert.equal(site().state, 'confirmed')
  assert.equal(site().reason, undefined)
  const act = (c: Parameters<typeof recordAction>[3]) =>
    store.tx(() => recordAction(store, p, owner, c, now))
  const [booking] = records(store, p, owner, now).items
  const { quote, terms } = act({ op: 'quote', booking: booking.id })
  assert.equal(terms?.credit, 1)
  assert.equal(act({ op: 'confirm', booking: booking.id, quote: quote! }).final?.credit, 1)
  assert.equal(records(store, p, owner, now).balance, 1)

  // Compatibility never hides a package that really changed.
  store.run("UPDATE installed_packages SET body=body||' '")
  assert.equal(site().state, 'unknown')
  assert.equal(site().reason, 'drift')
  assert.throws(() => records(store, p, owner, now))
})
