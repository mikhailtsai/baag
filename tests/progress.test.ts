import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { uid } from '../src/graph.ts'
import { productStates } from '../src/product.ts'
import {
  accept,
  backlog,
  carryOver,
  connectionLimits,
  contain,
  distrust,
  newsAfter,
  report,
  silentAfter,
} from '../src/progress.ts'
import { hash, Store } from '../src/store.ts'
import { studio } from '../src/studio.ts'
import {
  action,
  apply,
  head,
  initialize,
  publish,
  ref,
  releaseGraph,
  type Action,
  type Agent,
} from '../src/workflow.ts'
import { fixture } from './fixture.ts'

const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }
const worker = (label: string): Agent => ({
  user: 'u',
  name: 'Owner',
  role: 'viewer',
  channel: 'mcp',
  works: true,
  connection: label,
  label,
})
const roam = worker('Roam')
const tester = worker('Tester')
const start = () => {
  const p = initialize('Test', studio(), owner, 'en')
  // One clock for releases and reports, because statements are compared by time. It
  // never stands still and is never behind the real one, which other edits use.
  let clock = 0
  const tick = () => (clock = Math.max(clock + 1, Date.now()))
  const send = (x: object) => apply(p, action.parse(x), owner)
  const release = (b = p.branches.at(-1)!) => {
    send({ op: 'build', name: 'V', base: p.releases.length, branches: [ref(b)] })
    publish(p, p.candidates.at(-1)!, owner, uid(), tick())
  }
  const change = (x: object) => {
    send({ op: 'branch', name: 'Next', base: p.releases.length })
    const b = p.branches.at(-1)!
    send({ branch: ref(b), note: 'Edit', ...x })
    release(b)
  }
  const say = (a: Agent, x: object) => accept(p, report.parse(x), a, tick())
  const task = (state: string, more: object = {}, a = roam) =>
    say(a, {
      op: 'tasks',
      release: p.releases.length,
      tasks: [
        {
          number: '1',
          title: 'Refunds',
          items: ['refund'],
          state,
          ...(state === 'done' ? { version: 'abc' } : {}),
          ...more,
        },
      ],
    })
  const observe = (a: Agent, result: string, item = 'refund', version = 'abc') =>
    say(a, {
      op: 'observe',
      at: { release: p.releases.length },
      version,
      items: [{ item, result, ...(result === 'differs' ? { note: 'No refund' } : {}) }],
    })
  const now = () => clock
  const state = (id = 'refund') => backlog(p, clock).obligations.find((o) => o.id === id)?.state
  release()
  return { p, send, release, change, say, task, observe, state, now }
}
const wait = () => new Promise((done) => setTimeout(done, 3))

test('an obligation has the state that rule BK1 gives', () => {
  const { task, observe, state } = start()
  assert.equal(state(), 'free')
  task('planned')
  assert.equal(state(), 'open')
  task('done', { version: 'abc' })
  assert.equal(state(), 'done')
  observe(roam, 'matches')
  assert.equal(state(), 'own')
  observe(tester, 'matches')
  assert.equal(state(), 'confirmed')
  // The author repeats it. The confirmation of the tester stays.
  observe(roam, 'matches')
  assert.equal(state(), 'confirmed')
  observe(tester, 'differs')
  assert.equal(state(), 'differs')
  // The word of the author does not end what the tester found.
  observe(roam, 'matches')
  assert.equal(state(), 'differs')
  observe(tester, 'unknown')
  assert.equal(state(), 'own')
  observe(roam, 'unknown')
  assert.equal(state(), 'done')
  task('dropped')
  assert.equal(state(), 'free')
})

test('who worked on an item never confirms it, whatever becomes of the task', () => {
  for (const later of [
    { state: 'dropped' },
    { state: 'done', items: ['step'] },
    { state: 'planned', items: ['step'] },
  ]) {
    const { task, observe, state } = start()
    task('done')
    observe(roam, 'matches')
    task(later.state, later)
    assert.equal(state(), 'own')
    observe(tester, 'matches')
    assert.equal(state(), 'confirmed')
  }
  // Work that was never called done counts as well.
  const { task, observe, state } = start()
  task('working')
  task('dropped')
  observe(roam, 'matches')
  assert.equal(state(), 'own')
})

test('a confirmation is about one version of the product', async () => {
  const { p, task, observe, state, now } = start()
  task('done', { version: 'v1' })
  await wait()
  observe(tester, 'matches', 'refund', 'v1')
  assert.equal(state(), 'confirmed')
  await wait()
  task('done', { version: 'v1' })
  assert.equal(state(), 'confirmed')
  await wait()
  task('done', { version: 'v2' })
  assert.equal(state(), 'done')
  assert.equal(backlog(p, now()).obligations.find((o) => o.id === 'refund')!.statements[0].outdated, true)
  await wait()
  // The check of the earlier version ends late.
  observe(tester, 'matches', 'refund', 'v1')
  assert.equal(state(), 'done')
  await wait()
  observe(tester, 'matches', 'refund', 'v2')
  assert.equal(state(), 'confirmed')
  await wait()
  // Work on something else leaves it alone.
  task('done', { number: '2', items: ['step'], version: 'v3' })
  assert.equal(state(), 'confirmed')
  // The product went back to the version before, which has its check.
  task('done', { version: 'v1' })
  assert.equal(state(), 'confirmed')
})

test('a check of an earlier release does not reach the current one', () => {
  const { p, change, say, state } = start()
  change({ op: 'patch', item: 'goal', fields: { title: 'Other' } })
  for (const result of ['matches', 'differs'])
    assert.throws(
      () =>
        say(tester, {
          op: 'observe',
          at: { release: 1 },
          version: 'abc',
          items: [{ item: 'refund', result, note: 'Late' }],
        }),
      /is the current one/,
    )
  assert.equal(state(), 'free')
  assert.equal(p.observations?.length ?? 0, 0)
})

test('a statement without a connection is shown and confirms nothing', () => {
  const { p, observe, state, now } = start()
  observe(tester, 'matches')
  delete p.observations![0].by
  assert.equal(state(), 'free')
  assert.equal(
    backlog(p, now()).obligations.find((o) => o.id === 'refund')!.statements[0].result,
    'matches',
  )
})

test('event numbers go on after a recovery from an older copy', async () => {
  const { p, task } = start()
  const copy = structuredClone(p)
  task('done')
  const { last } = newsAfter(p, 0)
  await wait()
  accept(
    copy,
    report.parse({
      op: 'tasks',
      release: 1,
      tasks: [{ number: '7', title: 'After', items: ['refund'], state: 'done', version: 'x' }],
    }),
    roam,
  )
  assert.equal(newsAfter(copy, last).events.length, 1)
})

test('a difference found in a draft counts while its text is the approved one', () => {
  const { p, send, release, state } = start()
  const author = { ...worker('Author'), works: undefined, role: 'editor' } as Agent
  send({ op: 'branch', name: 'Next', base: 1 })
  const b = p.branches.at(-1)!
  const at = () => ({ branch: b.id, revision: b.versions.length })
  const compare = (item: string, note: string) =>
    apply(
      p,
      action.parse({
        op: 'observe',
        at: at(),
        version: 'draft-version',
        items: [{ item, result: 'differs', note, places: ['draft.ts'] }],
      }),
      author,
    )
  compare('refund', 'About a text that is dropped again')
  compare('step', 'About a text that is approved')
  assert.deepEqual([state(), state('step')], ['differs', 'differs'])
  assert.equal(newsAfter(p, 0).events.filter((e) => e.kind === 'differs').length, 0)
  send({ op: 'patch', branch: ref(b), item: 'refund', fields: { text: 'The visit returns.' }, note: 'x' })
  release(b)
  assert.deepEqual([state(), state('step')], ['free', 'differs'])
  assert.ok(!JSON.stringify(backlog(p, Date.now())).includes('dropped again'))
})

test('finished work is news once for each version', () => {
  const { p, task } = start()
  const done = () => newsAfter(p, 0).events.filter((e) => e.kind === 'done')
  task('working')
  assert.equal(done().length, 0)
  task('done', { version: 'abc' })
  task('done', { version: 'abc' })
  assert.deepEqual(
    done().map(({ time: _, num: __, ...e }) => e),
    [
      {
        kind: 'done',
        release: 1,
        task: '1',
        by: 'Roam',
        items: ['refund'],
        version: 'abc',
        author: 'Owner · Roam',
      },
    ],
  )
  task('done', { version: 'def' })
  assert.equal(done().length, 2)
  // One more item was added to the same work, and one less is no news.
  task('done', { version: 'def', items: ['refund', 'step'] })
  task('done', { version: 'def' })
  assert.equal(done().length, 3)
  assert.throws(() => task('done', { version: undefined }), /which version/)
})

test('one open task keeps an obligation open, and everything has to be confirmed', () => {
  const { p, say, task, observe, state, now } = start()
  task('done')
  say(roam, {
    op: 'tasks',
    release: 1,
    tasks: [{ number: '2', title: 'More', items: ['refund'], state: 'working' }],
  })
  assert.equal(state(), 'open')
  const all = backlog(p, now())
  assert.equal(all.confirmed, false)
  assert.ok(all.obligations.every((o) => !['goal', 'example', 'actor'].includes(o.kind)))
  for (const o of all.obligations) observe(tester, 'matches', o.id)
  assert.equal(backlog(p, now()).confirmed, true)
})

test('a task without news is marked after exactly 24 hours and stays open', () => {
  const { p, task, now } = start()
  task('working')
  const silent = (ms: number) => backlog(p, now() + ms).tasks[0].silent
  assert.equal(silent(silentAfter - 1), undefined)
  assert.equal(silent(silentAfter), true)
  assert.equal(backlog(p, now() + silentAfter).tasks[0].state, 'working')
})

test('a release opens again what it changes and leaves the rest', () => {
  const { p, change, task, state, now } = start()
  task('done')
  const seen = () => backlog(p, now()).tasks[0].items[0].now
  change({ op: 'patch', item: 'goal', fields: { title: 'Other' } })
  assert.deepEqual([state(), seen()], ['done', 'same'])
  change({ op: 'patch', item: 'refund', fields: { text: 'The visit returns.' } })
  assert.deepEqual([state(), seen()], ['free', 'look'])
  assert.throws(
    () => accept(p, report.parse({ op: 'ask', release: 1, item: 'refund', question: 'Why?' }), roam),
    /is the current one/,
  )
  task('working')
  assert.deepEqual([state(), seen()], ['open', 'same'])
})

test('something that was made and is not wanted stays until the product no longer does it', async () => {
  const { p, change, task, observe, state, now } = start()
  task('done')
  observe(tester, 'matches')
  await wait()
  // Planned again: the product should not do it now.
  change({ op: 'patch', item: 'refund', fields: { later: true } })
  assert.equal(state(), 'remove')
  assert.equal(backlog(p, now()).tasks[0].items[0].now, 'remove')
  assert.throws(() => observe(tester, 'gone', 'step'), /left the current release/)
  await wait()
  observe(tester, 'gone')
  assert.equal(state(), undefined)
  await wait()
  // It returns with the same text and has to be made again.
  change({ op: 'patch', item: 'refund', clear: ['later'] })
  assert.equal(state(), 'free')
  assert.equal(productStates(p, releaseGraph(p)).has('refund'), false)
})

test('the backlog and the product agree about a comparison with a draft of the same text', () => {
  const kinds = [roam, tester].flatMap((a) =>
    ['matches', 'differs'].flatMap((result) =>
      ['abc', 'def'].flatMap((version) => [true, false].map((draft) => ({ a, result, version, draft }))),
    ),
  )
  const play = (all: typeof kinds, finished: boolean) => {
    const { p, send, task, observe, state } = start()
    send({ op: 'branch', name: 'Next', base: 1 })
    const { id: branch, rev: revision } = ref(p.branches.at(-1)!)
    if (finished) task('done')
    for (const { a, result, version, draft } of all) {
      const before = structuredClone(p.observations ?? [])
      observe(a, result, 'refund', version)
      // Work reads releases only, so a statement about the draft is put there.
      if (draft) p.observations = [...before, { ...p.observations!.at(-1)!, at: { branch, revision } }]
    }
    return { state: state()!, shown: productStates(p, releaseGraph(p)).get('refund')!.state }
  }
  for (const finished of [false, true])
    for (const first of kinds)
      for (const second of kinds)
        for (const third of kinds) {
          const all = [first, second, third]
          const { state, shown } = play(all, finished)
          const at = JSON.stringify([finished, all.map((x) => [x.a.label, x.result, x.version, x.draft])])
          assert.equal(shown === 'differs', state === 'differs', at + ' ' + state + ' ' + shown)
          if (state !== 'confirmed') continue
          assert.equal(shown, 'matches', at)
          // Never from a draft alone.
          assert.ok(
            all.some((x) => x.result === 'matches' && !x.draft),
            at,
          )
        }
  const say = (a: Agent, result: string, draft: boolean) => ({ a, result, version: 'abc', draft })
  const editor = worker('Editor')
  const found = [say(tester, 'matches', false), say(editor, 'differs', true)]
  assert.deepEqual(play(found, true), { state: 'differs', shown: 'differs' })
  // Its own connection takes it back, and the check counts again.
  assert.equal(play([...found, say(editor, 'matches', true)], true).state, 'confirmed')
  assert.equal(play([say(tester, 'matches', true)], true).state, 'done')
  // A match with a draft does not take back what was found in a release.
  assert.equal(play([say(tester, 'differs', false), say(tester, 'matches', true)], true).state, 'differs')
})

test('a connection for work can ask about what left a release and not about a draft', () => {
  const { p, send, observe } = start()
  send({ op: 'branch', name: 'Next', base: 1 })
  const { id: branch, rev: revision } = ref(p.branches.at(-1)!)
  const said = { result: 'matches', version: 'abc', author: 'Owner', by: 'Editor', time: 1 } as const
  p.observations = [
    { ...said, item: 'left', at: { release: 1 } },
    { ...said, item: 'hidden', at: { branch, revision } },
  ]
  observe(tester, 'unknown', 'left')
  assert.throws(() => observe(tester, 'unknown', 'hidden'), /not found in this version: hidden/)
  assert.equal(p.observations.length, 2)
})

test('a connection reports only its own tasks and about items of the release', () => {
  const { p, task } = start()
  task('working')
  assert.throws(() => task('done', {}, tester), /Another connection/)
  assert.throws(() => task('done', { items: ['missing'] }), /Nothing to do/)
  assert.throws(() => task('done', { items: ['goal'] }), /Nothing to do/)
  assert.throws(() => task('waiting'), /waits for/)
  assert.throws(() => task('working', { link: 'javascript:alert(1)' }))
  assert.equal(p.tasks!.length, 1)
  assert.equal(p.tasks![0].reports.length, 1)
})

test('a question from work reaches the owner, and the answer comes back as an event', () => {
  const { p, say, send, release, change } = start()
  const ask = { op: 'ask', release: 1, item: 'refund', question: 'What if the class was moved?' }
  const before = newsAfter(p, 0).last
  const q = say(roam, ask)
  assert.deepEqual(say(roam, ask), q)
  assert.equal(p.branches.filter((b) => b.state === 'open').length, 1)
  assert.equal(p.releases.length, 1)
  const b = p.branches.at(-1)!
  send({ op: 'answer', branch: ref(b), question: q.id, answer: 'The visit returns.' })
  send({ op: 'patch', branch: ref(b), item: 'step', fields: { text: 'Return it.' }, note: 'Rule' })
  assert.equal(head(b).questions[0].answer, 'The visit returns.')
  release(b)
  const { events, last } = newsAfter(p, before)
  assert.deepEqual(
    events.map((e) => e.kind),
    ['answer', 'release', 'closed'],
  )
  assert.deepEqual(newsAfter(p, before).events, events)
  assert.deepEqual(newsAfter(p, last).events, [])
  // The rule was rewritten. The same words are a new question.
  change({ op: 'patch', item: 'refund', fields: { text: 'Other terms.' } })
  const again = say(roam, { ...ask, release: p.releases.length })
  assert.notEqual(again.id, q.id)
  assert.deepEqual(say(roam, { ...ask, release: p.releases.length }), again)
})

test('a question about something planned stays open after the release and is not asked twice', () => {
  const { p, say, send, release, change } = start()
  change({ op: 'patch', item: 'refund', fields: { later: true } })
  const ask = () => ({ op: 'ask', release: p.releases.length, item: 'refund', question: 'Who pays?' })
  const q = say(roam, ask())
  const b = p.branches.at(-1)!
  send({ op: 'patch', branch: ref(b), item: 'goal', fields: { title: 'Other' }, note: 'x' })
  release(b)
  assert.equal(newsAfter(p, 0).events.filter((e) => e.kind === 'closed').length, 0)
  const open = () => backlog(p, Date.now()).questions
  assert.deepEqual(
    open().map(({ id, branch }) => [id, branch]),
    [[q.id, undefined]],
  )
  assert.deepEqual(say(roam, ask()), { id: q.id })
  // Two branches carry it. It is still one question.
  send({ op: 'branch', name: 'A', base: 3 })
  send({ op: 'branch', name: 'B', base: 3 })
  assert.equal(open().length, 1)
  const last = p.branches.at(-1)!
  send({ op: 'answer', branch: ref(last), question: q.id, answer: 'The studio.' })
  assert.equal(open()[0].answer, 'The studio.')
})

test('what a compromised connection confirmed goes back to the backlog', async () => {
  const { p, observe, state, now } = start()
  observe(tester, 'matches')
  observe(tester, 'matches', 'step')
  observe(roam, 'matches', 'step')
  await wait()
  p.distrusted = { Tester: Date.now() }
  assert.deepEqual([state(), state('step')], ['free', 'confirmed'])
  const kept = backlog(p, now()).obligations.find((o) => o.id === 'refund')!.statements
  assert.equal(kept[0].distrusted, true)
  await wait()
  // A new key with this name starts with a clean record.
  observe(tester, 'matches')
  assert.equal(state(), 'confirmed')
  // Nor does it take anything out of the product.
  const other = start()
  other.task('done')
  await wait()
  other.change({ op: 'patch', item: 'refund', fields: { later: true } })
  await wait()
  other.observe(tester, 'gone')
  assert.equal(other.state(), undefined)
  other.p.distrusted = { Tester: Date.now() }
  assert.equal(other.state(), 'remove')
})

test('a comparison leaves the statements of others and of releases alone', async () => {
  const { p, send, observe, state, task } = start()
  // From before connections had names.
  p.observations = [
    {
      item: 'refund',
      at: { release: 1 },
      result: 'differs',
      version: 'old',
      note: 'No refund',
      author: 'Owner · MCP',
      time: Date.now(),
    },
  ]
  await wait()
  observe(roam, 'unknown')
  assert.equal(state(), 'differs')
  // Nobody knows that this version is newer than the one that differed.
  observe(tester, 'matches')
  assert.equal(state(), 'differs')
  observe(tester, 'matches', 'refund', 'old')
  assert.equal(state(), 'differs')
  // The same text in a draft is another statement.
  const author: Agent = { ...owner, channel: 'mcp', connection: 'Author', label: 'Author' }
  const said = (at: object, result: string) =>
    apply(
      p,
      action.parse({ op: 'observe', at, version: 'abc', items: [{ item: 'refund', result }] }),
      author,
    )
  // Nobody can take back a statement without a name, so who prepares replaces it.
  said({ release: 1 }, 'matches')
  assert.equal(state(), 'confirmed')
  p.observations = []
  said({ release: 1 }, 'matches')
  send({ op: 'branch', name: 'Draft', base: 1 })
  said({ branch: p.branches.at(-1)!.id, revision: 1 }, 'matches')
  assert.equal(state(), 'confirmed')
  // The same result again leaves its check alone, and a check of another version
  // neither confirms it nor takes the confirmation away.
  p.observations = []
  task('done')
  await wait()
  observe(tester, 'matches', 'refund', 'newer')
  assert.equal(state(), 'done')
  observe(tester, 'matches')
  assert.equal(state(), 'confirmed')
  await wait()
  task('done')
  observe(tester, 'matches', 'refund', 'newer')
  assert.equal(state(), 'confirmed')
})

test('a check confirms only the release and the version that were reported done last', () => {
  type Step = [who: string, result: string, version?: string]
  const cases: [Step[], string][] = [
    [
      [
        ['dev', 'v1'],
        ['qa', 'matches', 'v1'],
      ],
      'confirmed',
    ],
    // It arrives late.
    [
      [
        ['dev', 'v1'],
        ['dev', 'v2'],
        ['qa', 'matches', 'v1'],
      ],
      'done',
    ],
    // The earlier version was reported by a connection that turned out to be stolen.
    [
      [
        ['thief', 'v1'],
        ['dev', 'v2'],
        ['stolen', 'thief'],
        ['qa', 'matches', 'v1'],
      ],
      'done',
    ],
    // So was the later one. The product can have it nevertheless.
    [
      [
        ['dev', 'v1'],
        ['qa', 'matches', 'v1'],
        ['thief', 'v2'],
        ['stolen', 'thief'],
      ],
      'done',
    ],
    // An earlier version says nothing about a difference in a later one.
    [
      [
        ['dev', 'v1'],
        ['dev', 'v2'],
        ['qa', 'differs', 'v2'],
        ['qb', 'matches', 'v1'],
      ],
      'differs',
    ],
    [
      [
        ['dev', 'v1'],
        ['dev', 'v2'],
        ['qb', 'matches', 'v2'],
        ['qa', 'differs', 'v2'],
        ['qb', 'matches', 'v1'],
      ],
      'differs',
    ],
    [
      [
        ['dev', 'v1'],
        ['qa', 'differs', 'v1'],
        ['qb', 'matches', 'v1'],
      ],
      'differs',
    ],
    // Two testers disagree. It does not matter who was first, or whether there was a task.
    [
      [
        ['dev', 'v1'],
        ['qb', 'matches', 'v1'],
        ['qa', 'differs', 'v1'],
      ],
      'differs',
    ],
    [
      [
        ['qa', 'differs', 'v1'],
        ['qb', 'matches', 'v1'],
      ],
      'differs',
    ],
    // The one who was wrong takes it back.
    [
      [
        ['dev', 'v1'],
        ['qa', 'differs', 'v1'],
        ['qb', 'matches', 'v1'],
        ['qa', 'matches', 'v1'],
      ],
      'confirmed',
    ],
    // Finished work breaks in a version that nobody reported done for this item.
    [
      [
        ['dev', 'v1'],
        ['qa', 'matches', 'v1'],
        ['qa', 'differs', 'v5'],
      ],
      'differs',
    ],
    [
      [
        ['dev', 'v1'],
        ['qa', 'matches', 'v1'],
        ['qa', 'differs', 'v5'],
        ['release', ''],
      ],
      'differs',
    ],
    [
      [
        ['dev', 'v1'],
        ['qa', 'matches', 'v1'],
        ['qb', 'differs', 'v5'],
        ['dev', 'v6'],
        ['qa', 'matches', 'v6'],
      ],
      'confirmed',
    ],
    [
      [
        ['dev', 'v1'],
        ['qa', 'differs', 'v1'],
        ['dev', 'v2'],
        ['qb', 'matches', 'v2'],
      ],
      'confirmed',
    ],
    // A version that nobody reported done is neither newer nor older.
    [
      [
        ['dev', 'v1'],
        ['qa', 'differs', 'v1'],
        ['qb', 'matches', 'v9'],
      ],
      'differs',
    ],
    // What was confirmed and did not change stays, and new work has to be checked.
    [
      [
        ['dev', 'v1'],
        ['qa', 'matches', 'v1'],
        ['release', ''],
      ],
      'confirmed',
    ],
    [
      [
        ['dev', 'v1'],
        ['release', ''],
        ['qa', 'matches', 'v1'],
      ],
      'done',
    ],
    [
      [
        ['dev', 'v1'],
        ['release', ''],
        ['dev', 'v1'],
        ['qa', 'matches', 'v1'],
      ],
      'confirmed',
    ],
    [
      [
        ['dev', 'v1'],
        ['qa', 'matches', 'v1'],
        ['release', ''],
        ['qa', 'matches', 'v3'],
      ],
      'confirmed',
    ],
    // The product did it before anybody worked on it.
    [[['qa', 'matches', 'v1']], 'confirmed'],
  ]
  for (const [steps, wanted] of cases) {
    const { p, task, observe, change, state, now } = start()
    for (const [who, what, version] of steps)
      if (who === 'release')
        change({
          op: 'save',
          items: [
            {
              id: 'extra',
              kind: 'term',
              title: 'Extra',
              text: 'Extra',
              links: [],
              context: '',
              source: '',
            },
          ],
        })
      else if (who === 'stolen') distrust(p, what, now())
      else if (version) observe(worker(who), what, 'refund', version)
      else task('done', { number: who, version: what }, worker(who))
    assert.equal(state(), wanted, JSON.stringify(steps))
  }
})

test('nobody reports about an imported release before the owner approves one here', () => {
  const { p, task } = start()
  p.releases[0].imported = true
  assert.throws(() => task('done'), /came from another installation/)
  delete p.releases[0].imported
  task('done')
})

test('one connection has limits, and what matters stays', () => {
  const { p, say, task, state, observe } = start()
  const limits = { ...connectionLimits }
  try {
    connectionLimits.items = 5
    connectionLimits.log = 3
    for (let i = 0; i < 20; i++) task(i % 2 ? 'working' : 'planned', { title: 'T' + i })
    assert.ok(p.tasks![0].reports.length <= 5)
    assert.equal(p.events.filter((e) => e.actor === 'Owner · Roam').length, 3)
    task('dropped')
    observe(roam, 'matches')
    assert.equal(state(), 'own')
    const many = (n: number) => () =>
      say(roam, {
        op: 'tasks',
        release: 1,
        tasks: Array.from({ length: n }, (_, i) => ({
          number: 'n' + i,
          title: 'x',
          items: ['refund'],
          state: 'planned',
        })),
      })
    assert.throws(many(9), /as much as BAAG keeps/)
  } finally {
    Object.assign(connectionLimits, limits)
  }
  // Checks of versions that are no longer the last one leave first.
  const long = start()
  const room = connectionLimits.bytes
  try {
    connectionLimits.bytes = 4000
    for (let i = 0; i < 50; i++) {
      long.task('done', { version: 'v' + i })
      if (i % 2) long.observe(tester, 'differs', 'refund', 'v' + i)
      long.p.tasks![0].reports.splice(0, long.p.tasks![0].reports.length - 1)
      long.task('done', { version: 'w' + i })
      long.observe(tester, 'matches', 'refund', 'w' + i)
      assert.equal(long.state(), 'confirmed')
    }
    assert.ok(long.p.observations!.length < 30)
  } finally {
    connectionLimits.bytes = room
  }
  const wide = { title: 'x', items: Array.from({ length: 500 }, (_, i) => 'i' + i), state: 'planned' }
  const tasks = Array.from({ length: 11 }, (_, i) => ({ ...wide, number: 'w' + i }))
  assert.throws(() => report.parse({ op: 'tasks', release: 1, tasks }), /up to 5000 items/)
})

test('a key for work reads releases, reports and cannot touch a draft', async (t) => {
  const f = await fixture(false)
  t.after(f.close)
  let cookie = ''
  const web = async (path: string, body: unknown, status = 200) => {
    const r = await fetch(f.origin + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: f.origin, Cookie: cookie },
      body: JSON.stringify(body),
    })
    assert.equal(r.status, status, await r.clone().text())
    if (r.headers.has('Set-Cookie')) cookie = r.headers.getSetCookie()[0].split(';')[0]
    return r.json()
  }
  await web('login', { name: 'user', password: uid() })
  const { id } = await web('projects', { name: 'Test', graph: studio() })
  const p = f.store.read(id)
  const b = p.branches[0]
  apply(p, { op: 'build', name: 'V', base: 0, branches: [ref(b)] }, owner)
  publish(p, p.candidates[0], owner, uid(), Date.now())
  apply(p, { op: 'branch', name: 'Draft', base: 1 }, owner)
  // The owner's own questions, which the release left open or closed.
  p.releases[0].questions = [
    { id: uid(), item: 'refund', author: 'Owner', body: 'hidden-question' },
    { id: uid(), item: 'refund', author: 'Owner', body: 'hidden-closed', answer: 'hidden-answer' },
  ]
  f.store.save(p)
  const connect = async (scope: string, label: string) => {
    const { token } = await web('projects/' + id + '/connect', { op: 'key', scope, label })
    const c = new Client({ name: 'test', version: '1' })
    t.after(() => c.close())
    await c.connect(
      new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
        requestInit: { headers: { authorization: 'Bearer ' + token } },
      }),
    )
    const raw = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await c.callTool({ name, arguments: args })
      return { failed: !!r.isError, text: (r.content as { text: string }[])[0].text }
    }
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await raw(name, args)
      assert.ok(!r.failed, r.text)
      return JSON.parse(r.text)
    }
    const tools = (await c.listTools()).tools.map((x) => x.name).sort()
    return { token, raw, call, tools }
  }
  const work = await connect('work', 'Roam')
  assert.deepEqual(work.tools, ['backlog', 'events', 'product', 'read_spec', 'report', 'requirements'])
  const author = await connect('write', 'Author')
  assert.ok(author.tools.includes('backlog') && !author.tools.includes('report'))
  assert.equal((await work.call('read_spec', { item: 'refund' })).item.id, 'refund')
  const draft = p.branches.at(-1)!.id
  for (const [name, args] of [
    ['read_spec', { branch: draft }],
    ['product', { branch: draft }],
    ['read_spec', { candidate: p.candidates[0].id }],
  ] as const)
    assert.match((await work.raw(name, args)).text, /releases only/)
  // What was compared with a draft, and what the owner was asked, leave no trace in
  // any answer.
  await author.call('prepare', {
    intent: 'draft',
    change: {
      op: 'observe',
      at: { branch: draft, revision: 1 },
      version: 'hidden-version',
      items: [{ item: 'refund', result: 'differs', note: 'hidden-note', places: ['hidden-place'] }],
    },
  })
  assert.ok((await author.raw('product')).text.includes('hidden-note'))
  const inBacklog = await author.call('backlog', { item: 'refund' })
  assert.deepEqual([inBacklog.state, inBacklog.statements[0].note], ['differs', 'hidden-note'])
  assert.equal(inBacklog.statements[0].draft, true)
  // Nor does a refusal tell what is in the draft.
  const add = { id: 'only-draft', kind: 'rule', title: 'Only here', text: 'A rule.', links: [] }
  await author.call('prepare', {
    intent: 'add',
    change: { op: 'save', branch: { id: draft, rev: 1 }, note: 'Add', items: [add] },
  })
  await author.call('prepare', {
    intent: 'compare',
    change: {
      op: 'observe',
      at: { branch: draft, revision: 2 },
      version: 'hidden-version',
      items: [{ item: 'only-draft', result: 'matches' }],
    },
  })
  const about = (item: string) => ({
    op: 'observe',
    at: { release: 1 },
    version: 'abc',
    items: [{ item, result: 'unknown' }],
  })
  const [inDraftOnly, nowhere] = await Promise.all(
    ['only-draft', 'nowhere'].map((x) => work.raw('report', { intent: 'ask-' + x, report: about(x) })),
  )
  assert.ok(inDraftOnly.failed)
  assert.equal(inDraftOnly.text.replaceAll('only-draft', 'nowhere'), nowhere.text)
  for (const [name, args] of [
    ['backlog', {}],
    ['backlog', { item: 'refund' }],
    ['events', {}],
    ['read_spec', {}],
    ['read_spec', { item: 'refund' }],
    ['read_spec', { items: ['refund'] }],
    ['read_spec', { query: 'refund' }],
    ['product', {}],
    ['product', { state: 'differs' }],
  ] as [string, Record<string, unknown>][])
    assert.ok(!(await work.raw(name, args)).text.includes('hidden'), name)
  const file = (query: string) =>
    fetch(f.origin + '/mcp?' + query, { headers: { Authorization: 'Bearer ' + work.token } })
  const whole = await (await file('release=1')).text()
  assert.equal(JSON.parse(whole).graph.length, studio().length)
  assert.ok(!whole.includes('hidden'))
  assert.equal((await file('branch=' + draft + '&revision=1')).status, 403)
  const all = await work.call('backlog', { limit: 1 })
  assert.equal(all.totals.confirmed, 0)
  const rest = await work.call('backlog', { ...all.next, limit: 200 })
  assert.equal(1 + rest.items.length, all.totals.free)
  const tasks = {
    op: 'tasks',
    release: 1,
    tasks: [{ number: 'R-1', title: 'Refunds', items: ['refund'], state: 'done', version: 'abc' }],
  }
  const first = await work.call('report', { intent: 'one', report: tasks })
  assert.equal(first.totals.done, 1)
  assert.equal(first.totals.differs, 0)
  assert.deepEqual(await work.call('report', { intent: 'one', report: tasks }), first)
  assert.equal(f.store.read(id).tasks![0].reports.length, 1)
  const matches = {
    op: 'observe',
    at: { release: 1 },
    version: 'abc',
    items: [{ item: 'refund', result: 'matches' }],
  }
  await work.call('report', { intent: 'two', report: matches })
  assert.equal((await work.call('backlog', { item: 'refund' })).state, 'own')
  const inDraft = { ...matches, at: { branch: draft, revision: 1 } }
  assert.ok((await work.raw('report', { intent: 'three', report: inDraft })).failed)
  // The author of the specification is another connection of the same person.
  await author.call('prepare', { intent: 'four', change: matches })
  assert.equal((await author.call('backlog', { item: 'refund' })).state, 'confirmed')
  await author.call('prepare', {
    intent: 'withdrawn',
    change: { ...inDraft, version: 'hidden-version', items: [{ item: 'refund', result: 'unknown' }] },
  })
  // After a restore the owner allows each connection again.
  const restored = f.store.read(id)
  carryOver(restored, undefined, Date.now())
  f.store.save(restored)
  assert.equal((await author.call('backlog', { item: 'refund' })).state, 'done')
  const page = await (
    await fetch(f.origin + '/api/projects/' + id + '/progress', { headers: { Cookie: cookie } })
  ).json()
  const waiting = page.suspended as { id: string; label: string }[]
  assert.deepEqual(waiting.map((c) => c.label).sort(), ['Author', 'Roam'])
  await author.call('prepare', { intent: 'again', change: matches })
  assert.equal((await author.call('backlog', { item: 'refund' })).state, 'done')
  await web('projects/' + id + '/tasks', { allow: 'nobody' }, 404)
  await web('projects/' + id + '/tasks', { allow: waiting.find((c) => c.label === 'Author')!.id })
  await wait()
  await author.call('prepare', { intent: 'allowed', change: matches })
  assert.equal((await author.call('backlog', { item: 'refund' })).state, 'confirmed')
  // A new key with the same name goes on with the tasks.
  const renewed = await connect('work', 'Roam')
  tasks.tasks[0].state = 'working'
  await renewed.call('report', { intent: 'five', report: tasks })

  const events = (after: number, token = work.token) =>
    fetch(f.origin + '/api/events?after=' + after, { headers: { Authorization: 'Bearer ' + token } })
  const seen = await (await events(0)).json()
  assert.ok(!JSON.stringify(seen).includes('hidden'))
  assert.deepEqual(
    [seen.release, seen.events.map((e: { kind: string }) => e.kind)],
    [1, ['release', 'done']],
  )
  assert.deepEqual((await (await events(seen.last)).json()).events, [])
  assert.equal((await events(0, 'wrong')).status, 401)

  process.env.BAAG_BLOCKED_OUTPUT = 'marker-of-a-secret'
  t.after(() => delete process.env.BAAG_BLOCKED_OUTPUT)
  const ask = { op: 'ask', release: 1, item: 'refund', question: 'Is marker-of-a-secret right?' }
  assert.match((await work.raw('report', { intent: 'six', report: ask })).text, /not stored/)
  assert.ok(!JSON.stringify(f.store.db.prepare('SELECT * FROM receipts').all()).includes('marker-of-a'))
  // The log says that it was refused and why, once, and never shows the marker.
  await work.raw('report', { intent: 'six', report: ask })
  await author.raw('prepare', {
    intent: 'secret',
    change: { op: 'branch', name: 'marker-of-a-secret', base: 1 },
  })
  const log = () =>
    f.store
      .refusals(id)
      .filter((r) => r.subject === secret)
      .map((r) => [r.actor, r.action, r.subject])
  const secret = 'The report contains a secret and was not stored'
  assert.deepEqual(log().sort(), [
    ['user · Author', 'refused', secret],
    ['user · Roam', 'refused', secret],
  ])
  assert.ok(!JSON.stringify(f.store.all('SELECT * FROM delivery_log')).includes('marker-of-a'))
  for (let i = 0; i < 200; i++) f.store.refused(id, 'user · Roam', 'refused', 'reason ' + i)
  assert.equal(f.store.all('SELECT * FROM delivery_log').length, 101)
  // A full allowance hides no failed confirmation.
  f.store.refused(id, 'user · Roam', 'confirmationFailed', 'Invalid confirmation')
  assert.equal(f.store.refusals(id).filter((r) => r.action === 'confirmationFailed').length, 1)
  // The number of a task comes from outside, so only the answer repeats it.
  const other = await connect('work', 'Other')
  tasks.tasks[0].state = 'working'
  assert.match((await other.raw('report', { intent: 'seven', report: tasks })).text, /reports task/)
  assert.equal(
    f.store.refusals(id).find((r) => r.actor === 'user · Other')?.subject,
    'Another connection reports this task',
  )
  f.store.run('DELETE FROM delivery_log')

  // One call at a time, and only so many.
  const post = (body: unknown) =>
    fetch(f.origin + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + work.token,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(body),
    })
  const one = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'report', arguments: {} } }
  assert.equal((await post([one, one])).status, 400)
  let last = 200
  for (let i = 0; i < 61 && last === 200; i++) last = (await post(one)).status
  assert.equal(last, 429)
  assert.equal((await post({ ...one, params: { name: 'backlog', arguments: {} } })).status, 200)

  const by = f.store.read(id).tasks![0].by
  await web('projects/' + id + '/tasks', { drop: by }, 409)
  const keys = f.store.all<{ id: string }>("SELECT substr(token,1,16) AS id FROM keys WHERE label='Roam'")
  // A connection can be closed in a full project too, for example when it filled it.
  const room = f.store.projectBytes
  f.store.projectBytes = 1
  // Only new content of a key is refused.
  const full = await Promise.all([
    renewed.raw('report', { intent: 'full', report: tasks }),
    author.raw('prepare', { intent: 'full', change: { op: 'branch', name: 'Full', base: 1 } }),
  ])
  for (const { text } of full) assert.match(text, /can use up to/)
  await web('projects/' + id + '/connect', { op: 'key', scope: 'read', label: 'Any' })
  await web('projects/' + id + '/tasks', { allow: waiting.find((c) => c.label === 'Author')!.id })
  const more = { op: 'branch', name: 'Full', base: 1 }
  await web('projects/' + id + '/change', { intent: uid(), cmd: more }, 413)
  await web('projects/' + id + '/connect', { op: 'revoke', key: keys[0].id, compromised: true })
  f.store.projectBytes = room
  // Both keys of this connection are closed.
  assert.deepEqual([(await events(0)).status, (await events(0, renewed.token)).status], [401, 401])
  // The key expired or the password was reset. Its connection can still be closed.
  const now = f.store.read(id)
  delete now.distrusted
  f.store.save(now)
  await web('projects/' + id + '/tasks', { compromised: by })
  assert.ok(f.store.read(id).distrusted![by])
  await web('projects/' + id + '/tasks', { compromised: 'unknown' }, 404)
  await web('projects/' + id + '/tasks', { drop: by })
  assert.equal(backlog(f.store.read(id), Date.now()).tasks[0].state, 'dropped')
})

// A studio with a released project, without its web address.
const stored = (t: { after: (f: () => void) => void }) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  store.run("INSERT INTO users VALUES('u','Owner','',NULL)")
  const { p } = start()
  store.save(p)
  store.run("INSERT INTO members VALUES(?,'u','owner')", p.id)
  const reports = (id = p.id) => store.read(id).tasks!.map((t) => t.reports.length)
  return { store, id: p.id, reports }
}

test('a repeated request is known again, however many requests another connection makes', (t) => {
  const { store, id, reports } = stored(t)
  const send = (a: Agent, intent: string, version: string) =>
    store.report(
      id,
      a,
      intent,
      report.parse({
        op: 'tasks',
        release: 1,
        tasks: [{ number: a.label, title: 'T', items: ['refund'], state: 'done', version }],
      }),
    )
  const first = send(roam, 'first', 'v1')
  send(roam, 'second', 'v2')
  const flood = store.db.prepare("INSERT INTO receipts VALUES(?,'u',?,?,'{}')")
  const of = JSON.stringify({ type: 'report', by: 'Tester', digest: '' })
  for (let i = 0; i < 2300; i++) flood.run(id, 'o' + i, of)
  for (let i = 0; i < 200; i++) send(tester, 't' + i, 'v1')
  const left = store.get<{ n: number }>('SELECT count(*) AS n FROM receipts')!.n
  assert.ok(left < 2203, String(left))
  assert.deepEqual(send(roam, 'first', 'v1'), first)
  assert.equal(reports()[0], 2)
})

test('the same large statement again does not fill the database', (t) => {
  const { store, id } = stored(t)
  const author: Agent = { ...owner, channel: 'mcp', connection: 'Author', label: 'Author' }
  const cmd = action.parse({
    op: 'observe',
    at: { release: 1 },
    version: 'abc',
    items: [
      { item: 'refund', result: 'matches', places: Array.from({ length: 50 }, () => 'p'.repeat(390)) },
    ],
  })
  const first = store.act(id, author, 'o0', cmd)
  const size = store.bytes(id)
  for (let i = 1; i < 30; i++) store.act(id, author, 'o' + i, cmd)
  // The log has a line about each one.
  assert.ok(store.bytes(id) - size < 10000)
  const kept = store.get<{ n: number }>(
    'SELECT sum(length(request)+length(result)) AS n FROM receipts',
  )!.n
  assert.ok(kept < 30 * 500, String(kept))
  assert.deepEqual(store.act(id, author, 'o0', cmd), first)
  assert.throws(() => store.act(id, author, 'o0', { ...cmd, version: 'other' } as Action), /already used/)
  // An earlier version of BAAG kept the whole request.
  store.run("UPDATE receipts SET request=? WHERE intent='o0'", JSON.stringify({ type: 'change', cmd }))
  assert.deepEqual(store.act(id, author, 'o0', cmd), first)
  const limits = { ...connectionLimits }
  try {
    connectionLimits.bytes = 1000
    assert.throws(() => store.act(id, author, 'much', cmd), /as much as BAAG keeps/)
  } finally {
    Object.assign(connectionLimits, limits)
  }
})

test('who only reads gets the project as it is now', (t) => {
  const { store, id } = stored(t)
  const before = store.view(id)
  assert.equal(store.view(id), before)
  const p = store.read(id)
  p.name = 'New'
  store.save(p)
  assert.equal(store.view(id).name, 'New')
  // A change that did not happen is not seen either.
  assert.throws(() =>
    store.tx(() => {
      store.save({ ...p, name: 'Never' })
      assert.equal(store.view(id).name, 'Never')
      throw Error('No')
    }),
  )
  assert.equal(store.view(id).name, 'New')
})

test('answers stay small, whatever was reported', async (t) => {
  const f = await fixture(false)
  t.after(f.close)
  const { p, task, observe } = start()
  observe(worker('Other'), 'differs', 'refund', 'v0')
  for (let i = 0; i < 40; i++) observe(tester, 'matches', 'refund', 'v' + i)
  for (let i = 0; i < 300; i++) task('waiting', { number: 'n' + i, reason: 'r' })
  const { releases } = p
  p.news = []
  const items = Array.from({ length: 500 }, (_, i) => 'i' + i)
  for (let i = 0; i < 40; i++)
    p.news.push({
      num: i + 1,
      time: 1,
      author: 'a',
      kind: 'done',
      release: 1,
      task: 't',
      by: 'b',
      items,
      version: 'v',
    })
  let seen = 0
  for (let after = 0, more = true; more;) {
    const page = newsAfter({ releases, news: p.news }, after)
    assert.ok(page.events.length > 0 && page.events.length <= 11)
    seen += page.events.length
    after = page.last
    more = page.more
  }
  assert.equal(seen, 40)
  f.store.run("INSERT INTO users VALUES('u','Owner','',NULL)")
  f.store.save(p)
  f.store.run("INSERT INTO members VALUES(?,'u','owner')", p.id)
  f.store.run(
    'INSERT INTO keys(token,project,user,scope,label,expires) VALUES(?,?,?,?,?,?)',
    hash('key'),
    p.id,
    'u',
    'work',
    'Roam',
    Date.now() + 60000,
  )
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(f.origin + '/mcp'), {
      requestInit: { headers: { Authorization: 'Bearer key' } },
    }),
  )
  for (const args of [{}, { item: 'refund' }]) {
    const { content } = await client.callTool({ name: 'backlog', arguments: args })
    const { text } = (content as { text: string }[])[0]
    assert.ok(text.length < 30000, String(text.length))
    assert.ok(text.includes('"total":300'))
    const { state, statements, difference } = JSON.parse(text)
    if (!('item' in args)) continue
    // The reason for the state is there, however much was said since.
    assert.equal(state, 'differs')
    assert.equal(statements.latest.length, 20)
    assert.equal(difference.version, 'v0')
  }
  await client.close()
})

test('thousands of reports about one item are gone through once', () => {
  const { p, observe, state } = start()
  const items = ['refund']
  const time = Date.now()
  p.tasks = Array.from({ length: 200 }, (_, t) => ({
    number: 't' + t,
    by: 'Roam',
    author: 'Owner · Roam',
    reports: Array.from({ length: 490 }, (_, r) => ({
      state: 'done' as const,
      time: time + 2000 + r,
      release: 1,
      title: 'x',
      items,
      version: r + '-' + t,
    })),
  }))
  p.observations = Array.from({ length: 5000 }, (_, i) => ({
    item: 'refund',
    at: { release: 1 },
    result: 'differs' as const,
    version: 'd' + i,
    author: 'Owner · Tester',
    by: 'Tester',
    time,
  }))
  const before = performance.now()
  assert.equal(state(), 'differs')
  observe(worker('Other'), 'matches', 'refund', '489-199')
  // Going through all versions for each difference takes minutes.
  assert.ok(performance.now() - before < 5000)
})

test('whatever a key writes counts towards the same limit', async (t) => {
  const f = await fixture(false)
  t.after(f.close)
  const { p } = start()
  f.store.run("INSERT INTO users VALUES('u','Owner','',NULL)")
  f.store.save(p)
  f.store.run("INSERT INTO members VALUES(?,'u','owner')", p.id)
  f.store.run(
    'INSERT INTO keys(token,project,user,scope,label,expires) VALUES(?,?,?,?,?,?)',
    hash('first'),
    p.id,
    'u',
    'write',
    'first',
    Date.now() + 600000,
  )
  const write = async (change: object) =>
    (
      await fetch(f.origin + '/mcp', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer first',
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'prepare', arguments: { intent: uid(), change } },
        }),
      })
    ).status
  const statement = {
    op: 'observe',
    at: { release: 1 },
    version: 'v',
    items: [{ item: 'refund', result: 'matches' }],
  }
  let status = 200
  let n = 0
  for (; n < 61 && status === 200; n++) status = await write(statement)
  assert.deepEqual([n, status], [61, 429])
})

test('near the limit a check of each draft stays until one of them is approved', () => {
  for (const full of [false, true]) {
    const p = initialize('P', studio(), owner, 'en')
    const act = (a: Agent, cmd: object) => apply(p, action.parse(cmd), a)
    const author: Agent = { ...owner, channel: 'mcp', connection: 'Author', label: 'Author' }
    const release = (id: string) => {
      const b = p.branches.find((b) => b.id === id)!
      act(owner, { op: 'build', name: 'R', branches: [ref(b)], base: p.releases.length })
      publish(p, p.candidates.at(-1)!, owner, 'i' + p.releases.length, Date.now())
    }
    release(p.branches[0].id)
    const drafts = ['One text', 'Another text'].map((text) => {
      const id = act(author, { op: 'branch', name: text, base: 1 })
      const patch = { op: 'patch', item: 'refund', fields: { text }, note: 'n' }
      act(author, { ...patch, branch: { id, rev: 1 } })
      const items = [{ item: 'refund', result: 'matches' }]
      act(author, { op: 'observe', at: { branch: id, revision: 2 }, version: 'v1', items })
      return id
    })
    const { bytes } = connectionLimits
    try {
      if (full) connectionLimits.bytes = -1
      if (full) assert.throws(() => contain(p, 'Author'), /as much as BAAG keeps/)
    } finally {
      connectionLimits.bytes = bytes
    }
    const state = () => backlog(p, Date.now()).obligations.find((o) => o.id === 'refund')?.state
    release(drafts[0])
    assert.equal(state(), 'confirmed')
    const id = act(owner, { op: 'branch', name: 'Without', base: 2 })
    act(owner, {
      op: 'patch',
      branch: { id, rev: 1 },
      item: 'refund',
      fields: { later: true },
      note: 'n',
    })
    release(id)
    assert.equal(state(), 'remove')
  }
})
