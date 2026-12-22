import { test } from 'node:test'
import assert from 'node:assert/strict'
import { studioOrigin } from '../src/origin.ts'
import { Store, verifyPassword } from '../src/store.ts'
import { provision } from '../src/recovery.ts'
import { createApp } from '../src/app.ts'
import { uid } from '../src/graph.ts'

test('local and private origins are exact and ordinary network addresses must use HTTPS and DNS', () => {
  for (const origin of ['http://localhost:7410', 'https://baag.example.org', 'https://studio.lan:7410'])
    assert.equal(studioOrigin(origin).origin, origin)
  for (const wrong of [
    'http://studio.lan',
    'https://studio.lan/',
    'https://x@studio.lan',
    'https://192.0.2.1',
    'https://local',
    'https://a..net',
    'https://a.net.',
    'https://studio.lan/a',
    'https://studio.lan?host=else',
    'http://localhost.example.org:7410',
  ])
    assert.throws(() => studioOrigin(wrong))
})
test('remote self-hosting requires a single provisioned owner and cannot opt into password approvals', async (t) => {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  const site = 'https://studio.example.org'
  assert.throws(() => createApp(db, site))
  const pass = uid()
  await assert.rejects(provision(db, 'operator', 'short'))
  await provision(db, 'Owner', pass)
  await assert.rejects(provision(db, 'operator', uid()))
  const u = db.user(db.get<{ owner: string }>('SELECT owner FROM platform')!.owner)
  assert.equal(u.name, 'owner')
  assert.ok(await verifyPassword(pass, u.password))
  assert.equal(db.get('SELECT sid FROM sessions'), undefined)
  assert.throws(() => createApp(db, site, true))
  assert.ok(createApp(db, site))
})
