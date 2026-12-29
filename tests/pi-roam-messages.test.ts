import assert from 'node:assert/strict'
import test from 'node:test'
import { type Approval, type Development, left, marked } from '../integrations/pi-roam/plugin/baag.ts'
import { begins, longest, message, type Lead } from '../integrations/pi-roam/plugin/lead.ts'
import { isCommit, unreadable } from '../integrations/pi-roam/plugin/manifest.ts'
import { named, rest, usedUp } from '../integrations/pi-roam/plugin/limits.ts'
import { versionManifest } from '../src/version.ts'

test('the team lead gets one message for each approval and is reminded less and less', () => {
  const d: Development = {
    project: { id: 'p', name: 'Shop', language: 'en' },
    release: 2,
    edition: 1,
    name: 'R2',
    state: 'development',
    sent: { time: 5, note: 'Before Monday' },
    blocks: [],
    tasks: [],
    difference: { since: 1, added: 2, changed: 1, removed: 0 },
    uncovered: [],
  }
  let lead: Lead = { sessions: {}, count: 0, at: 0, tries: 0 }
  const say = (run: 'busy' | 'failed' | 'idle' | 'none', now: number, more = {}) => {
    const next = message(lead, { ...d, ...more }, run, now)
    if (next) lead = { ...next.lead, sessions: { 2: 's' } }
    return next?.text
  }
  for (const state of ['idle', 'blocked', 'implemented'])
    assert.equal(say('none', 0, { state }), undefined)
  assert.equal(say('none', 0, { release: null }), undefined)
  assert.match(say('none', 1000)!, /approved R2 of Shop[^]*since? ?|R1[^]*Before Monday/)
  assert.deepEqual([lead.key, lead.count], ['2.1.5', 1])
  assert.equal(say('idle', 2000), undefined)
  assert.equal(say('busy', 10 ** 9), undefined)
  let now = 1000
  const gaps: number[] = []
  for (let i = 0; i < 12; i++) {
    const from = now
    while (!say('idle', now)) now += 60000
    gaps.push((now - from) / 60000)
  }
  assert.deepEqual(
    gaps.slice(0, 5),
    [1, 1, 2, 4, 8].map((n, i) => (i ? 2 ** i : n)),
  )
  assert.equal(gaps.at(-1), longest / 60000)
  // Any progress makes it patient again.
  const active = { step: 'check', task: 1 }
  assert.match(say('failed', now + 60000, { active })!, /your last turn broke off/)
  // The runs say what goes on now instead of one step, and the container knows the last one.
  for (const at of ['build 1', 'tests 1', 'check 1']) {
    now += 2 * 60000
    assert.ok(say('idle', now, { at }))
    assert.equal(lead.tries, 1)
  }

  // The same release again, and its next edition, in the same session.
  const blocks = [{ edition: 1, reason: 'No bank', time: 7 }]
  const again = { blocks, earlier: [{ edition: 1, time: 5 }], sent: { time: 9 } }
  assert.match(say('idle', now, again)!, /same description again[^]*No bank/)
  const next = { ...again, edition: 2, name: 'R2.2', sent: { time: 12 } }
  assert.match(say('idle', now, next)!, /R2\.2 is in development again\. The owner has corrected/)
  assert.deepEqual([lead.key, lead.count], ['2.2.12', 1])
})

test('the first message says why the release comes again', () => {
  const text = (edition: number, more: Partial<Development>, sessions: Lead['sessions'] = { 6: 's' }) => {
    const name = edition > 1 ? 'R6.' + edition : 'R6'
    const d: Development = {
      ...{ project: { id: 'p', name: 'Shop', language: 'en' }, release: 6, edition, name },
      ...{ state: 'development', sent: { time: 100 }, blocks: [], tasks: [], uncovered: [] },
      ...{ difference: { since: 5, added: 2, changed: 1, removed: 0 }, ...more },
    }
    return message({ sessions, count: 0, at: 0, tries: 0 }, d, 'none', 1000)!.text
  }
  const corrected = 'R6.2 is in development again. The owner has corrected the description.'
  const same = 'R6 is in development again. The owner has sent the same description again.'
  const facts = 'Compared with R5, the last implemented release: 2 items added, 1 changed, 0 removed.'
  const begin = 'Begin with `baag status`.'
  const compared = (difference: object) =>
    text(1, { difference: { since: 5, added: 2, changed: 1, removed: 0, ...difference } }, {}).split(
      '\n\n',
    )[1]
  // An earlier BAAG says only the number of the release.
  assert.equal(compared({}), facts)
  assert.equal(compared({ sinceName: 'R5' }), facts)
  assert.equal(compared({ sinceName: 'R5.2' }), facts.replace('R5', 'R5.2'))
  assert.equal(
    compared({ since: null }),
    'Compared with nothing, because no release was implemented yet: 2 items added, 1 changed, 0 removed.',
  )
  const is = (said: string, ...parts: string[]) => assert.equal(said, parts.join('\n\n'))
  const earlier = [{ edition: 1, time: 10 }]
  const stop = { edition: 1, reason: '', stopped: true as const, time: 20 }
  const why = { ...stop, reason: 'A rule is missing' }
  const block = { edition: 1, reason: 'No bank', time: 20 }

  const stopped = 'The owner had stopped it because: A rule is missing'
  is(text(2, { earlier, blocks: [why] }), corrected, facts, stopped, begin)
  is(text(1, { earlier, blocks: [why] }), same, facts, stopped, begin)
  is(text(1, { earlier, blocks: [stop] }), same, facts, 'The owner had stopped it.', begin)
  // The executor, or an earlier BAAG, which does not say who it was.
  const blocked = 'It was blocked because: No bank'
  is(text(2, { earlier, blocks: [block] }), corrected, facts, blocked, begin)
  is(text(1, { earlier, blocks: [block] }), same, facts, blocked, begin)
  // An edition without a block, also if there was one before the edition that it replaced, or
  // before the same one was sent again.
  is(text(2, { earlier }), corrected, facts, begin)
  const twice = (edition: number) => [...earlier, { edition, time: 30 }]
  is(text(3, { earlier: twice(2), blocks: [block] }), corrected.replace('R6.2', 'R6.3'), facts, begin)
  is(text(2, { earlier: twice(1), blocks: [why] }), corrected, facts, begin)
  // A container without its session hears it too.
  const approved = 'The owner has approved R6.2 of Shop. Lead its development.'
  const now = approved + ' The owner has corrected the description.'
  is(text(2, { earlier, blocks: [why] }, {}), now, facts, stopped, begin)
  is(text(2, { earlier }, {}), now, facts, begin)
  const unchanged = approved.replace('R6.2', 'R6') + ' The owner has sent the same description again.'
  is(text(1, { earlier, blocks: [block] }, {}), unchanged, facts, blocked, begin)
  // Nothing was sent before the first time.
  is(text(1, {}, {}), approved.replace('R6.2', 'R6'), facts, begin)
  // BAAG says whether a block has ended a sending, whatever clock it had.
  const over = (blocked: boolean) => [{ edition: 1, time: 10, blocked }]
  is(text(2, { earlier: over(true), blocks: [{ ...why, time: 5 }] }), corrected, facts, stopped, begin)
  is(text(2, { earlier: over(false), blocks: [why] }), corrected, facts, begin)
})

test('a lead begins anew with another approval under the same number', () => {
  const approval: Approval = { project: 'p', release: 2, edition: 1, text: 'a' }
  const lead: Lead = {
    project: 'w',
    approval,
    sessions: { 2: 's' },
    key: '2.1.5',
    count: 3,
    at: 1,
    tries: 1,
  }
  const later = { ...approval, edition: 2, text: 'b' }
  assert.deepEqual(begins(lead, later, true), { ...lead, approval: later })
  const lost = { ...approval, text: 'c' }
  const { key: _, ...rest } = lead
  assert.deepEqual(begins(lead, lost, false), { ...rest, approval: lost, sessions: {} })
  // The folder of another project can be another one too.
  const other = { ...lost, project: 'q' }
  assert.equal(begins(lead, other, false).project, undefined)
})

test('only what has left the container waits for the product', () => {
  const d = { project: { id: 'p' }, release: 2, edition: 1, sent: { time: 5 } } as Development
  const approval = { project: 'p', release: 2, edition: 1, text: 'a' }
  const sent = { approval, key: '2.1.5', pushed: 'c' }
  assert.equal(left(sent, d, {}), true)
  assert.equal(left(sent, d, { publish: 'deploy' }), false)
  assert.equal(left({ ...sent, published: 'c' }, d, { publish: 'deploy' }), true)
  // The command has finished for an earlier commit and not yet for this one.
  assert.equal(left({ ...sent, published: 'b' }, d, { publish: 'deploy' }), false)
  // An earlier container has only remembered that it did.
  const published = true as unknown as string
  assert.equal(left(marked({ ...sent, published }), d, { publish: 'deploy' }), true)
  const planned = marked({ ...sent, pushed: undefined, published })
  assert.equal(left({ ...planned, pushed: 'd' }, d, { publish: 'deploy' }), false)
  assert.equal(left(undefined, d, {}), false)
  assert.equal(left({ ...sent, pushed: undefined }, d, {}), false)
  assert.equal(left({ ...sent, key: '2.1.4' }, d, {}), false)
  assert.equal(left({ ...sent, approval: { ...approval, project: 'q' } }, d, {}), false)
  // The same key with another mark is another sending.
  const known = { ...sent, approval: { ...approval, mark: 'a' } }
  assert.equal(left(known, { ...d, mark: 'a' }, {}), true)
  for (const [m, mark] of [
    [known, 'b'],
    [known, undefined],
    [sent, 'a'],
  ] as const)
    assert.equal(left(m, { ...d, mark }, {}), false)
})

test('the container refuses exactly the manifests that Baag does not read', () => {
  const versions = [
    undefined,
    null,
    1,
    '',
    ' ',
    '1.4.2',
    ' 1 ',
    'a'.repeat(90),
    '😀'.repeat(90),
    '😀'.repeat(91),
    'a'.repeat(91),
    'a\nb',
    'a\u200bb',
    'я',
  ]
  for (const version of versions) {
    const file = { version, release: 2 }
    const readable = versionManifest.safeParse(JSON.parse(JSON.stringify(file))).success
    assert.equal(unreadable(JSON.stringify(file)), readable ? undefined : 'version', String(version))
  }
  for (const text of ['', 'no', '[]', 'null', '1']) assert.equal(unreadable(text), 'json')
  const long = (bytes: number) => JSON.stringify({ a: 'x'.repeat(bytes - 8) })
  assert.equal(long(16384).length, 16384)
  assert.equal(unreadable(long(16384)), undefined)
  assert.equal(unreadable(long(16385)), 'size')
  for (const commit of ['a'.repeat(40), 'A'.repeat(64), 'a'.repeat(41), '__COMMIT__', '', undefined])
    assert.equal(isCommit(commit), !!versionManifest.parse({ release: 1, commit }).commit)
})

const claude = "You've hit your session limit · resets "
const codex = 'ERROR: You’ve hit your usage limit. Upgrade to Pro, or try again '
test('the words of a limit and the time in them', () => {
  const now = new Date(2026, 11, 26, 14, 30).getTime()
  const at = (text: string) => {
    const until = named(text, now)
    return until && new Date(until - 60000).toString().slice(0, 21)
  }
  assert.equal(at(claude + '3:45pm'), 'Sat Dec 26 2026 15:45')
  assert.equal(at(claude + '3pm (America/Montevideo)'), 'Sat Dec 26 2026 15:00')
  assert.equal(at(claude + '9am'), 'Sun Dec 27 2026 09:00')
  assert.equal(at(claude + 'Mon 12:00am'), 'Mon Dec 28 2026 00:00')
  assert.equal(at(claude + 'Sat 1pm'), 'Sat Jan 02 2027 13:00')
  assert.equal(at(claude + 'Jan 2 at 12pm'), 'Sat Jan 02 2027 12:00')
  assert.equal(at(codex + 'at 3:45 PM.'), 'Sat Dec 26 2026 15:45')
  assert.equal(at(codex + 'at Jan 2nd, 2027 3:36 PM.'), 'Sat Jan 02 2027 15:36')
  assert.equal(at(codex + 'at Mar 20th, 2028 3:36 PM.'), undefined)
  assert.equal(at(codex + 'later.'), undefined)
  assert.equal(at('5-hour limit reached ∙ resets 3pm'), 'Sat Dec 26 2026 15:00')
  assert.equal(
    at('ERROR: You’ve hit your usage limit. Try again in 2 hours 5 minutes.'),
    'Sat Dec 26 2026 16:35',
  )
  assert.equal(at('Try again in 1 day, 1 hour'), 'Sun Dec 27 2026 15:30')
  assert.equal(at('Claude AI usage limit reached|' + (now / 1000 + 3600)), 'Sat Dec 26 2026 15:30')
  // Just over, so it is not the same time tomorrow.
  assert.equal(at(claude + '2:29pm'), undefined)

  for (const line of [
    claude + '3pm',
    // As Claude Code 2.1.358 says it for the window of five hours.
    "You've hit your 5-hour limit · resets 8:15am (Europe/Berlin)",
    '5-hour limit reached ∙ resets 3pm',
    'Claude AI usage limit reached|1798300000',
    'ERROR: Quota exceeded. Check your plan and billing details.',
    'Your organization is out of usage credits',
    'Your workspace is out of credits',
    'You hit your spend cap',
    'Credit balance is too low',
    "You've hit your weekly limit",
    "You've hit your Opus limit · resets 3:45pm",
    "You've hit your monthly spend limit",
    "You're out of usage credits",
    codex,
  ])
    assert.equal(usedUp(['Something', line]), line.trim())
  for (const line of [
    'I read "You\'ve hit your session limit" in the text',
    'Server is temporarily limiting requests (not your usage limit)',
    'The limit of refunds is 120',
    "Error: You've reached your limit of 3 refunds",
  ])
    assert.equal(usedUp([line]), undefined)

  // Without a time the pause grows, and the next success ends it.
  let last = rest('a', 'x', undefined, now)
  const pauses = [last]
  for (let i = 0; i < 6; i++) pauses.push((last = rest('a', 'x', last, last.until)))
  assert.deepEqual(
    pauses.map((p, i) => (p.until - (i ? pauses[i - 1].until : now)) / 60000),
    [15, 30, 60, 120, 240, 360, 360],
  )
})
