import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './fixture.ts'
import { graphSchema, uid, type Item } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { from, lookup, near } from '../src/search.ts'
import { hash } from '../src/store.ts'
import { action, apply, head, ref, saved, type Agent } from '../src/workflow.ts'
import { publish } from './released.ts'

const a: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
const rule = (id: string, title: string, text: string, more: Partial<Item> = {}): Item => ({
  id,
  kind: 'rule',
  title,
  text,
  links: [],
  context: '',
  source: '',
  ...more,
})
const ids = (g: Item[]) => g.map((n) => n.id)

test('a search finds the items that name a file, also in a note', () => {
  const g = [
    rule('one', 'Refund', 'Text', { source: 'src/billing/refund.ts' }),
    rule('two', 'Price', 'Text', {
      notes: [{ title: 'Code', text: 'Text', source: 'SRC/billing/price.ts:12' }],
    }),
    rule('three', 'Other', 'src/billing is mentioned here'),
  ]
  assert.deepEqual(ids(from(g, 'src/billing/')), ['one', 'two'])
  assert.deepEqual(ids(from(g, 'price.ts')), ['two'])
  assert.deepEqual(ids(lookup(g, 'refund.ts', '')), ['one'])
})

test('a search without a full match offers the closest items', () => {
  const g = [
    rule('refund', 'Возврат оплаты', 'Клиент отменяет запись заранее.'),
    rule('price', 'Цена занятия', 'Оплата списывается сразу.'),
    rule('light', 'Свет в зале', 'Включается в девять.'),
  ]
  const query = 'возвраты при отмене оплаты'
  assert.deepEqual(lookup(g, query, ''), [])
  assert.deepEqual(ids(near(g, query, '')), ['refund'])
  assert.deepEqual(near(g, query, 'step'), [])
  // It looks where the full search looks.
  const later = rule('later', 'Next', 'Text', {
    choices: [{ source: 'S', label: 'Pay later', outcome: 'An invoice' }],
  })
  assert.deepEqual(ids(near([...g, later], 'pay invoice monthly', '')), ['later'])
  assert.deepEqual(near(g, 'космический корабль', ''), [])
  assert.deepEqual(near(g, '? -', ''), [])
})

test('one note is added, replaced or removed without the others', () => {
  const note = (title: string, text = 'Text') => ({ title, text, source: '' })
  const before = graphSchema.parse([rule('x', 'X', 'Text', { notes: [note('A'), note('B'), note('C')] })])
  const edit = (more: object) => {
    const branch = { id: 'b', rev: 1 }
    const cmd = action.parse({ op: 'patch', branch, item: 'x', note: 'Edit', ...more })
    assert.ok(cmd.op === 'patch')
    return saved(before, cmd)[0].notes?.map((n) => n.title + ' ' + n.text)
  }
  assert.deepEqual(edit({ setNotes: [note('B', 'New'), note('D')], dropNotes: ['A'] }), [
    'B New',
    'C Text',
    'D Text',
  ])
  assert.equal(edit({ dropNotes: ['A', 'B', 'C'] }), undefined)
  assert.throws(() => edit({ dropNotes: ['Z'] }), /No such note to remove/)
  assert.throws(() => edit({ setNotes: [note('A')], dropNotes: ['A'] }), /Duplicate change/)
  assert.throws(
    () => edit({ setNotes: [note('A')], fields: { notes: [note('B')] } }),
    /all links or notes/,
  )
  assert.throws(() => edit({ setNotes: [note('A')], clear: ['notes'] }), /all links or notes/)
  // Two notes with one title cannot be told apart.
  before[0].notes!.push(note('A', 'Second'))
  assert.throws(() => edit({ dropNotes: ['A'] }), /Several notes/)
})

test('a program loads one exact version with the token of its connection', async (t) => {
  const f = await fixture()
  t.after(f.close)
  let cookie = ''
  const web = async (path: string, body: unknown) => {
    const r = await fetch(f.origin + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: f.origin, Cookie: cookie },
      body: JSON.stringify(body),
    })
    if (r.headers.has('Set-Cookie')) cookie = r.headers.getSetCookie()[0].split(';')[0]
    return r.json()
  }
  await web('login', { name: 'user', password: uid() })
  const { id } = await web('projects', { name: 'Test', graph: studio() })
  const { id: other } = await web('projects', { name: 'Other', graph: studio() })
  const { token } = await web('projects/' + id + '/connect', { op: 'key', scope: 'read', label: 'A' })
  const p = f.store.read(id)
  const branch = p.branches[0]
  const cid = apply(p, action.parse({ op: 'build', name: 'V', base: 0, branches: [ref(branch)] }), a)
  publish(
    p,
    p.candidates.find((c) => c.id === cid)!,
    a,
    uid(),
    Date.now(),
  )
  f.store.save(p)
  const load = (query: string, key = token) =>
    fetch(f.origin + '/mcp' + query, { headers: { authorization: 'Bearer ' + key } })
  const release = await load('?release=1')
  assert.equal(release.headers.get('cache-control'), 'no-store')
  for (const path of ['/MCP', '/mcp/', '/API/me', '/api/missing'])
    assert.equal(
      (
        await fetch(f.origin + path + '?release=1', { headers: { authorization: 'Bearer ' + token } })
      ).headers.get('cache-control'),
      'no-store',
    )
  const file = await release.json()
  assert.deepEqual([file.format, file.release, file.graph], ['baag-release-1', 1, head(branch).graph])
  const draft = await (await load('?branch=' + branch.id + '&revision=1')).json()
  assert.deepEqual([draft.format, draft.revision, draft.graph], ['baag-draft-1', 1, head(branch).graph])

  const status = async (query: string, key?: string) => (await load(query, key)).status
  // A client of the protocol has to learn that there is no stream.
  assert.equal(await status(''), 405)
  assert.equal(await status('?release=2'), 404)
  for (const number of ['0x1', '01', '1.0', '1e0', '-1', ''])
    assert.equal(await status('?release=' + number), 400)
  assert.equal(await status('?release=1&branch=' + branch.id), 400)
  assert.equal(await status('?branch=' + branch.id), 400)
  assert.equal(await status('?branch=' + f.store.read(other).branches[0].id + '&revision=1'), 404)
  assert.equal(await status('?release=1', 'wrong'), 401)
  assert.equal((await fetch(f.origin + '/mcp?release=1', { headers: { Cookie: cookie } })).status, 401)
  // Unreadable requests do not count, and other keys keep their own number.
  let loads = 0
  while ((await status('?release=1')) === 200 && loads < 30) loads++
  assert.ok(loads > 5 && loads < 20)
  assert.equal(await status('?release=1'), 429)
  f.store.run('UPDATE keys SET expires=0 WHERE token=?', hash(token))
  assert.equal(await status('?release=1'), 401)
})
