import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { marked } from 'marked'
import { approved, readArtifact, releaseDocument } from '../scripts/artifact.ts'
import { answers, findFault, type Fault } from '../src/conditions.ts'
import type { Conditions } from '../src/graph.ts'
import { acceptance, built } from '../src/acceptance.ts'
import { difference } from '../src/development.ts'
import { rebased, rebasedList, todo } from '../src/fixes.ts'
import { gaps, openGaps } from '../src/gaps.ts'
import { describeProcess, emptyAnswers, type Answers } from '../src/guide.ts'
import { consistent, graphSchema, validate, type Graph, type Item } from '../src/graph.ts'
import { checkSources, presentationSchema } from '../src/presentation.ts'
import { initialize, apply, ref, releaseGraph } from '../src/workflow.ts'
import { publish, unmixed } from './released.ts'

const n = (
  id: string,
  kind: Item['kind'],
  title: string,
  text: string,
  links: [Item['links'][number]['type'], string][] = [],
  more: Partial<Item> = {},
) => ({ id, kind, title, text, links: links.map(([type, to]) => ({ type, to })), ...more })
const bands = [
  { id: 'back', min: 24, lower: true, max: null, upper: false, result: 'Return' },
  { id: 'keep', min: null, lower: true, max: 24, upper: false, result: 'Keep' },
]
// A complete small specification, as a beginner would write it.
const clinic = (): Graph =>
  graphSchema.parse([
    n('goal', 'goal', 'Fewer empty hours', 'Patients cancel early and by themselves', [
      ['uses', 'cancel'],
    ]),
    n('patient', 'actor', 'Patient', 'Has an appointment', [
      ['acts', 'ask'],
      ['acts', 'see'],
      ['observes', 'day'],
    ]),
    n('clinic', 'actor', 'Clinic', 'The booking system', [['acts', 'free']]),
    n('visit', 'object', 'Appointment', 'Patient, time, status, deposit'),
    n('cancel', 'process', 'Cancel an appointment', 'Starts when the patient opens it', [
      ['contains', 'ask'],
      ['contains', 'free'],
      ['contains', 'see'],
    ]),
    n('ask', 'step', 'Ask to cancel', 'The patient presses Cancel', [
      ['next', 'free'],
      ['reads', 'visit'],
    ]),
    n('free', 'step', 'Free the time', 'The status becomes Cancelled', [
      ['changes', 'visit'],
      ['applies', 'deposit'],
      ['next', 'see'],
    ]),
    n('see', 'step', 'See the result', 'The patient sees whether the deposit comes back'),
    n('screen', 'screen', 'My appointment', 'Time, doctor, the button Cancel', [
      ['visibleTo', 'patient'],
      ['shows', 'ask'],
      ['shows', 'see'],
    ]),
    n('deposit', 'rule', 'Deposit on cancelling', 'It comes back with at least 24 hours notice.', [], {
      table: { unit: 'hours', rows: bands },
    }),
    n('day', 'example', 'A day before', 'Cancelled 24 hours before', [['tests', 'deposit']], {
      sample: { rule: 'deposit', input: 24, expected: 'Return' },
    }),
    n('late', 'example', 'Too late', 'Cancelled 23 hours before', [['tests', 'deposit']], {
      sample: { rule: 'deposit', input: 23, expected: 'Keep' },
    }),
  ])
const at = (g: Graph, id: string) => g.find((x) => x.id === id)!
const drop = (g: Graph, id: string, type: string) => {
  at(g, id).links = at(g, id).links.filter((l) => l.type !== type)
}
const add = (g: Graph, ...items: ReturnType<typeof n>[]) => {
  g.push(...graphSchema.parse(items))
}
// What a person without training typically gets wrong. "found" names the item
// where the message appears, so the message can lead to the place to fix.
const mistakes: [string, string, (g: Graph) => void][] = [
  [
    'the text says 48 hours, the table 24',
    'deposit',
    (g) => (at(g, 'deposit').text = 'With 48 hours notice.'),
  ],
  [
    'an example contradicts the table in words',
    'three',
    (g) => add(g, n('three', 'example', 'Three hours', 'The deposit came back.', [['tests', 'deposit']])),
  ],
  ['the process breaks off', 'see', (g) => drop(g, 'free', 'next')],
  [
    'nothing leads to a step',
    'call',
    (g) => {
      add(g, n('call', 'step', 'Call back', 'The clinic calls'))
      at(g, 'cancel').links.push({ type: 'contains', to: 'call' })
      at(g, 'clinic').links.push({ type: 'acts', to: 'call' })
    },
  ],
  [
    'a process goes round forever',
    'ask',
    (g) => {
      at(g, 'free').links = [{ type: 'next', to: 'ask' }]
      at(g, 'cancel').links.pop()
    },
  ],
  ['a rule is used nowhere', 'deposit', (g) => drop(g, 'free', 'applies')],
  ['there is no screen at all', '', (g) => void g.splice(g.indexOf(at(g, 'screen')), 1)],
  ['nobody may open the screen', 'screen', (g) => drop(g, 'screen', 'visibleTo')],
  ['data is read and never created', 'visit', (g) => drop(g, 'free', 'changes')],
  ['an actor does nothing', 'books', (g) => add(g, n('books', 'actor', 'Accountant', 'Counts money'))],
  ['the text waits for an answer', 'see', (g) => (at(g, 'see').text = 'Ask the customer')],
  [
    'the boundary itself is not tried',
    'deposit',
    (g) => {
      at(g, 'day').sample!.input = 100
      at(g, 'late').sample!.input = 1
    },
  ],
  [
    'the same actor twice',
    'copy',
    (g) => add(g, n('copy', 'actor', 'Patient', 'Again', [['acts', 'ask']])),
  ],
  [
    'no refusal is described',
    'cancel',
    (g) => {
      drop(g, 'free', 'applies')
      add(g, n('other', 'step', 'x', 'y', [['applies', 'deposit']]))
    },
  ],
  ['the table skips 12 to 24', 'deposit', (g) => (at(g, 'deposit').table!.rows[1].max = 12)],
  ['an example expects a wrong answer', 'day', (g) => (at(g, 'day').sample!.expected = 'Keep')],
  ['nobody performs a step', 'free', (g) => (at(g, 'clinic').links = [])],
  ['a rule has no example', 'late15', (g) => add(g, n('late15', 'rule', 'Late', 'After 15 minutes'))],
  ['a goal has no process', 'goal', (g) => (at(g, 'goal').links = [])],
  ['a step has no description', 'see', (g) => (at(g, 'see').text = ' ')],
]

test('a complete small specification has nothing missing', () => {
  assert.deepEqual(validate(clinic()), [])
  assert.deepEqual(gaps(clinic()), [])
})
test('twenty typical mistakes of a beginner are named on the item to fix, each with an action', () => {
  for (const [name, found, spoil] of mistakes) {
    const g = clinic()
    spoil(g)
    const all = [...validate(g), ...gaps(g).map((gap) => todo(gap, g))]
    const hit = all.filter((x) => (x.id ?? '') === found)
    assert.ok(hit.length, name + ' · ' + JSON.stringify(all.map((x) => [x.id, x.message])))
    assert.ok(
      hit.some((x) => x.fix || x.message.includes('the example expects')),
      name + ' · no action',
    )
  }
})
test('two statements that contradict only in prose stay a question for people', () => {
  const g = clinic()
  add(
    g,
    n('never', 'rule', 'No refunds', 'The deposit never comes back.'),
    n('case', 'example', 'Asked for it', 'The clinic refused.', [['tests', 'never']]),
  )
  at(g, 'free').links.push({ type: 'applies', to: 'never' })
  assert.deepEqual(validate(g), [])
  assert.deepEqual(gaps(g), [])
})
test('a reason explains a gap without hiding it and never explains a blocking defect', () => {
  const g = clinic()
  drop(g, 'screen', 'visibleTo')
  at(g, 'screen').accepted = [{ check: 'hidden', reason: 'Only a sketch' }]
  assert.deepEqual(gaps(g), [{ check: 'hidden', id: 'screen', accepted: 'Only a sketch' }])
  assert.deepEqual(openGaps(g), [])
  at(g, 'screen').text = 'TODO'
  assert.equal(validate(g).length, 1)
  assert.throws(() =>
    graphSchema.parse([{ ...at(g, 'screen'), accepted: [{ check: 'text', reason: 'x' }] }]),
  )
})
test('new blocking checks never close a release approved under earlier ones', () => {
  const g = clinic()
  at(g, 'see').text = 'See [the letter](#item=gone). TBD'
  assert.equal(consistent(g).length, 0)
  assert.equal(validate(g).length, 2)
})
test('a link to a missing item is found in every form that is shown as a link', () => {
  const g = clinic()
  const links = (text: string) => {
    at(g, 'see').text = text
    return validate(g).length
  }
  for (const link of [
    '(#item=gone)',
    '( #item=gone "T")',
    "(#item=gone 'T' )",
    '(#item=gone (T))',
    '(<#item=gone>)',
    '(<#item=gone> "T")',
  ]) {
    const text = 'See [it]' + link
    assert.equal(links(text), 1, link)
    assert.match(JSON.stringify(marked.lexer(text)), /"href":"#item=gone"/, link)
  }
  for (const text of [
    '[see][x]\n\n[x]: #item=gone',
    '[a](#item=gone "A \\"T\\"")',
    '| [a](#item=gone) |\n|---|',
  ])
    assert.equal(links(text), 1, text)
  for (const text of [
    '[a](#item=gone',
    '[a](#item=gone and more)',
    '[a](#item=gone "T)',
    '[a](<#item=gone)',
    'Write `[a](#item=gone)` in the text',
    '\n\n```\n[a](#item=gone)\n```',
  ]) {
    assert.equal(links('See ' + text), 0, text)
    assert.doesNotMatch(JSON.stringify(marked.lexer('See ' + text)), /"href":"#item/, text)
  }
})
test('a link to a missing item is found with a title and in a note', () => {
  const g = clinic()
  at(g, 'see').text = 'See [the letter](#item=gone "Letter") and [this](#item=see "Step").'
  at(g, 'see').notes = [{ title: 'Source', text: '[Old](#item=old)', source: '' }]
  assert.deepEqual(
    validate(g).map((i) => [i.id, i.message, !!i.fix]),
    [
      ['see', 'Link in the text to missing item gone', true],
      ['see', 'Link in the text to missing item old', false],
    ],
  )
})

const refund = (): Graph => {
  const g = clinic().filter((x) => !['day', 'late'].includes(x.id))
  const rule = at(g, 'deposit')
  delete rule.table
  rule.text = 'It depends on who cancelled and how early.'
  const between = (min: number | null, max: number | null) => ({
    min,
    lower: min !== null,
    max,
    upper: false,
  })
  rule.conditions = {
    facts: [
      { id: 'who', name: 'Cancelled by', values: ['Patient', 'Clinic'] },
      { id: 'left', name: 'Time left', unit: 'hours' },
    ],
    rows: [
      { id: 'clinic', when: { who: ['Clinic'] }, result: 'Return' },
      { id: 'early', when: { who: ['Patient'], left: between(24, null) }, result: 'Return' },
      { id: 'late', when: { who: ['Patient'], left: between(null, 24) }, result: 'Keep' },
    ],
  }
  const sample = (id: string, who: string, left: number, expected: string) =>
    n(id, 'example', id, 'A real case', [['tests', 'deposit']], {
      facts: { rule: 'deposit', values: { who, left }, expected },
    })
  add(
    g,
    sample('c', 'Clinic', 1, 'Return'),
    sample('e', 'Patient', 24, 'Return'),
    sample('l', 'Patient', 23, 'Keep'),
  )
  at(g, 'patient').links = at(g, 'patient').links.filter((l) => l.type !== 'observes')
  return g
}
test('several facts decide together and every combination has exactly one answer', () => {
  const g = refund()
  assert.deepEqual(validate(g), [])
  assert.deepEqual(gaps(g), [])
  const table = at(g, 'deposit').conditions!
  assert.equal(answers(table, { who: 'Patient', left: 24 })[0].id, 'early')
  // Every number close to a boundary is tried against an independent answer.
  for (const who of ['Patient', 'Clinic'])
    for (let left = -1; left < 50; left += 0.5) {
      const found = answers(table, { who, left })
      assert.equal(found.length, 1)
      assert.equal(found[0].result, who === 'Clinic' || left >= 24 ? 'Return' : 'Keep')
    }
  table.rows.pop()
  assert.deepEqual(findFault(table), { kind: 'missing', values: { who: 'Patient', left: 23 } })
  const missing = validate(g).find((i) => i.message.includes('no answer for'))
  assert.match(missing!.message, /Cancelled by: Patient, Time left: 23 hours/)
  table.rows.push({ id: 'any', when: {}, result: 'Ask' })
  assert.equal(findFault(table)?.kind, 'overlap')
})
test('a number between any two boundaries is tried, however close they are', () => {
  const table = (min: number, max: number) => ({
    facts: [{ id: 'x', name: 'x' }],
    rows: [
      { id: 'a', when: { x: { min: null, lower: false, max: min, upper: true } }, result: 'A' },
      { id: 'b', when: { x: { min: max, lower: true, max: null, upper: false } }, result: 'B' },
    ],
  })
  const pairs = [
    [0, 0.0100001],
    [0, 0.0000001],
    [1e17, 1e17 + 64],
    [-0.0000003, -0.0000001],
    [5e-324, 1.5e-323],
    [-1e308, 1e308],
    [-Number.MAX_VALUE, Number.MAX_VALUE],
    [Number.MIN_VALUE - 1e308, 1e308],
    [1, 2],
  ]
  for (const [min, max] of pairs) {
    const fault = findFault(table(min, max))
    assert.ok(fault?.kind === 'missing', `${min} ${max}`)
    const x = fault.values.x as number
    assert.ok(x > min && x < max, `${min} ${x} ${max}`)
    // The same numbers with two answers between them.
    const both = table(max, min)
    both.rows[0].when.x.upper = both.rows[1].when.x.lower = false
    assert.equal(findFault(both)?.kind, 'overlap', `${min} ${max}`)
  }
  // An approved release was checked less exactly and stays readable. A new one is refused.
  const old = clinic()
  at(old, 'deposit').conditions = table(100, 100.01)
  delete at(old, 'deposit').table
  for (const id of ['day', 'late']) delete at(old, id).sample
  const missing = (issues: { message: string }[]) =>
    issues.filter((i) => i.message.startsWith('The table has no answer')).length
  assert.deepEqual([missing(consistent(old)), missing(validate(old))], [0, 1])
  // Outside of the outermost boundary too, also where adding 1 changes nothing.
  for (const edge of [1e17, -1e17, 1e-9]) {
    const { facts, rows } = table(edge, edge)
    rows[0].when.x.upper = false
    assert.equal(findFault({ facts, rows }), undefined)
    for (const [i, n] of [Math.abs(edge) * -4, Math.abs(edge) * 4].entries())
      assert.equal(findFault({ facts, rows: [rows[1 - i]] })?.kind, 'missing', String(n))
  }
})
test('examples of a joint table need every fact and the exact answer', () => {
  const g = refund()
  at(g, 'l').facts!.expected = 'Return'
  assert.ok(validate(g).some((i) => i.id === 'l' && i.message.includes('the rule answers Keep')))
  delete at(g, 'l').facts!.values.left
  assert.ok(validate(g).some((i) => i.id === 'l' && i.message.includes('every fact')))
  const h = refund()
  at(h, 'e').facts!.values.left = 30
  const [gap] = gaps(h)
  assert.equal(gap.check, 'boundary')
  // The proposed example stands on the boundary and has one answer.
  const { fix } = todo(gap, h)
  assert.deepEqual(fix, { do: 'value', rule: 'deposit', values: { who: 'Patient', left: 24 } })
  assert.deepEqual(
    acceptance(refund()).map((c) => [c.label, c.expected]),
    [
      ['Cancelled by: Clinic, Time left: 1 hours', 'Return'],
      ['Cancelled by: Patient, Time left: 24 hours', 'Return'],
      ['Cancelled by: Patient, Time left: 23 hours', 'Keep'],
    ],
  )
})
test('a table that is too large to go through is refused instead of being trusted', () => {
  const values = Array.from({ length: 20 }, (_, i) => 'v' + i)
  const facts = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id, values }))
  assert.deepEqual(findFault({ facts, rows: [{ id: 'r', when: {}, result: 'x' }] }), { kind: 'large' })
})

const owner = { user: 'owner', name: 'Owner', role: 'owner', channel: 'web' } as const
function released(g: Graph) {
  const p = initialize('Clinic', g, owner)
  apply(p, { op: 'build', name: 'First', base: 0, branches: [ref(p.branches[0])] }, owner)
  publish(p, p.candidates[0], owner, 'intent', 1)
  return p
}
test('planned items stay described, leave the backlog and the checks', () => {
  const g = clinic()
  add(
    g,
    n('move', 'process', 'Move an appointment', 'Later', [['contains', 'pick']], { later: true }),
    n('pick', 'step', 'Pick another time', 'The patient chooses', [], { later: true }),
    n('moved', 'example', 'Moved', 'To Tuesday', [['tests', 'pick']], {
      later: true,
      choices: [
        { label: 'Tuesday', outcome: 'Moved to Tuesday', source: 'pick' },
        { label: 'Sunday', outcome: 'The clinic is closed', source: 'pick' },
      ],
    }),
  )
  at(g, 'patient').links.push({ type: 'acts', to: 'pick' })
  const p = released(g)
  const { changes, planned } = difference(p, 1)
  assert.deepEqual(planned, ['move', 'pick', 'moved'])
  assert.ok(changes.length && !changes.some((c) => c.item.id === 'pick'))
  assert.ok(acceptance(releaseGraph(p)).every((c) => c.item !== 'moved'))
  assert.ok(!built(releaseGraph(p)).some((x) => x.later))
  at(g, 'ask').links = [{ type: 'next', to: 'pick' }]
  assert.ok(validate(g).some((i) => i.id === 'ask' && i.message.includes('planned step')))
})

test('what is built now needs nothing that is only planned', () => {
  const messages = (change: (g: Graph) => void) => {
    const g = clinic()
    change(g)
    return validate(g).map((i) => i.id + ' · ' + i.message)
  }
  const later = (...ids: string[]) => messages((g) => ids.forEach((id) => (at(g, id).later = true)))
  assert.deepEqual(later('deposit'), [
    'free · This needs a planned item «Deposit on cancelling»',
    'day · This needs a planned item «Deposit on cancelling»',
    'late · This needs a planned item «Deposit on cancelling»',
  ])
  assert.deepEqual(later('deposit', 'day', 'late', 'free').length, 1)
  // Without these links nothing uses the planned rule, and that is no gap.
  const apart = clinic()
  at(apart, 'deposit').later = true
  for (const x of apart) x.links = x.links.filter((l) => l.to !== 'deposit')
  assert.ok(!gaps(apart).some((x) => x.id === 'deposit' && x.check === 'unused'))
  delete at(apart, 'deposit').later
  assert.ok(gaps(apart).some((x) => x.id === 'deposit' && x.check === 'unused'))
  assert.deepEqual(later('day'), [
    'deposit · Without the planned items · Missing numeric example for «Return»',
  ])
  assert.deepEqual(later('clinic'), ['free · Without the planned items · Say who performs this step'])
  // The only way out of a circle is planned.
  const circle = (g: Graph) => {
    at(g, 'free').links.push({ type: 'next', to: 'ask' })
    at(g, 'screen').links = at(g, 'screen').links.filter((l) => l.to !== 'see')
  }
  assert.deepEqual(messages(circle), [])
  assert.deepEqual(
    messages((g) => {
      circle(g)
      at(g, 'see').later = true
    }),
    ['ask · Without the planned items · The process never ends after the step «Ask to cancel»'],
  )
  // Mentioning it is no need.
  assert.deepEqual(
    messages((g) => {
      add(g, n('sms', 'exchange', 'Text message', 'Later', [['recipient', 'patient']], { later: true }))
      at(g, 'see').text += ' [Later](#item=sms)'
      at(g, 'see').links.push({ type: 'ref', to: 'sms' })
    }),
    [],
  )
})

test('an edit that meets another one keeps what only the other author has changed', () => {
  const g = clinic()
  const base = at(g, 'free')
  const [ref, uses, acts] = ['a', 'b', 'c'].map((to) => ({ type: 'ref' as const, to }))
  const ours = { ...base, title: 'Mine', links: [...base.links.slice(1), ref] }
  const theirs = { ...base, title: 'Theirs', text: 'Their text', links: [...base.links, uses] }
  assert.deepEqual(rebased(base, ours, theirs), {
    ...base,
    title: 'Mine',
    text: 'Their text',
    links: [...base.links.slice(1), ref, uses],
  })
  // A field that one of them has removed or added.
  const table = at(g, 'deposit')
  const { table: _, ...plain } = table
  assert.equal(rebased(table, plain, { ...table, title: 'T' }).table, undefined)
  assert.equal(rebased(table, { ...table, title: 'T' }, plain).table, undefined)
  assert.equal(rebased(plain, plain, table).table, table.table)
  assert.equal(rebased(undefined, ours, theirs), ours)
  assert.equal(rebased(base, ours, undefined), ours)
  assert.deepEqual(rebasedList([ref, uses], [ref, acts], [uses]), [acts])
  // The order of steps in a process belongs to whoever has changed it.
  const order = (a: string, b: string, c: string) => rebasedList([...a], [...b], [...c]).join('')
  assert.equal(order('abc', 'abc', 'cab'), 'cab')
  assert.equal(order('abc', 'bca', 'abc'), 'bca')
  assert.equal(order('abc', 'axbc', 'cab'), 'caxb')
  assert.equal(order('abc', 'xabc', 'cbay'), 'xcbay')
  assert.equal(order('abc', 'ab', 'cbad'), 'bad')
})

// Everything about publishing, its targets, visitors and rollouts.
const removedInR7 =
  'W19 W20 H10 H12 O19 O21 O29 S39 S40 S41 S42 S43 X8 X9 J9 J10 D3 D5 AC36 AC37 AC38 AC39 AC40 AC51 ARCH-FUTURE BG11 BX11 SH06 ST06 SH07 ST07 AD04 AT04 AD05 AT05 AD06 AT06 PS01 PT01 PS02 PT02 PS03 PT03 PS04 PT04 PS05 PT05 PS06 PT06 H19 S64 O31 E27 PS06-1 PS06-2 D6 D6-1 D4-1'.split(
    ' ',
  )
// Everything about plans, machines, agents of its own, builds and their checks.
const removedInR8 =
  'B6 K6 Z6 B7 K7 Z7 W12 W13 W14 W15 W16 W17 W18 T9 T10 T11 T12 T13 T14 H6 H7 H8 H9 O13 O14 O15 O16 O17 O18 O20 O22 O30 S24 S25 S26 S27 S28 S29 S30 S31 S32 S33 S34 S35 S36 S37 S38 E14 E16 E17 X6 X7 J7 J8 P1 P2 P3 P4 P5 F1 F2 F3 F4 F5 D2 AC19 AC20 AC21 AC23 AC24 AC25 AC26 AC27 AC28 AC29 AC31 AC32 AC33 AC34 AC35 AC41 AC49 AC50 AC52 ME4 ON5 LP02 LT02 LP03 LT03 LP05 LT05 LP06 LT06 LP07 LT07 LP08 LT08 baag-agents baag-runners baag-orchestrator B11 K12 Z12 W28 S59 S60 W29 S61 W30 S62 XA1 XA2 XA3 AG2 AX2 BO2 BO3 BE2 BE3 BG01 BX01 BG02 BX02 BG03 BX03 BG04 BX04 BG05 BX05 BG06 BX06 BG07 BX07 BG08 BX08 BG09 BX09 BG10 BX10 BG12 BX12 SH02 ST02 SH03 ST03 SH04 ST04 SH05 ST05 AD01 AT01 AD02 AT02 AD03 AT03 AG4 AX4 T17 VS1 S63 W31 VS-1 VS-2 VS-3 VS-4 UP-1 P4-1 P4-2 P4-3 BG03-1 BG03-2 BG03-3 BG03-4 BG04-1 BG04-2 F5-1 F5-2 F5-3 LP06-1 LP06-2 LP07-1 LP07-2 P1-1 AR1 AR1-1'.split(
    ' ',
  )
// Everything about statements on single items, events and questions from work.
const removedInR10 =
  'LP04 LT04 T21 O33 PC1 PC1-1 PC1-2 PC1-3 PC1-4 PC1-5 S68 W33 S69 T25 O35 S72 S73 J14 J15 BK1 BK1-1 BK1-2 BK1-3 BK1-4 BK1-5 BK1-6 BK2 BK2-1 TK1 TK1-1 TK1-2 TK1-3 TK2 TK2-1 TK2-2 TK2-3 TK2-4 EV1 EV1-1 BK1-7 BK1-8 BK1-9 BK1-10 BK1-11'.split(
    ' ',
  )
for (const [release, left] of [
  [6, []],
  [7, removedInR7],
  [8, removedInR8],
  [9, []],
  [10, removedInR10],
  [11, []],
  [12, []],
] as const)
  test(`BAAG R${release} is the proposal unchanged, has no defects and no unexplained gaps, and only planned work is left out`, () => {
    const proposal = JSON.parse(readFileSync(`spec/proposals/r${release}.json`, 'utf8'))
    const graph = graphSchema.parse(proposal.items)
    assert.equal(proposal.base, release - 1)
    const archive = readArtifact(`spec/approved/R${release}.json`)
    assert.deepEqual(archive.graph, graph)
    assert.equal(releaseDocument(archive), readFileSync(`spec/approved/R${release}.md`, 'utf8'))
    assert.equal(proposal.language, 'en')
    assert.doesNotMatch(JSON.stringify(proposal), /\p{Script=Cyrillic}/u)
    // The check of planned items came after R12.
    const known = validate(graph).filter((i) => !i.message.startsWith('This needs a planned item'))
    assert.deepEqual(known, [])
    assert.deepEqual(openGaps(graph), [])
    checkSources(presentationSchema.parse(proposal.presentation), graph)
    // Stable addresses. Nothing leaves the approved release unnoticed or changes its type.
    const approved = graphSchema.parse(
      JSON.parse(readFileSync(`spec/approved/R${release - 1}.json`, 'utf8')).graph,
    )
    const ids = new Set(graph.map((x) => x.id))
    assert.deepEqual(
      approved.filter((x) => !ids.has(x.id)).map((x) => x.id),
      left,
    )
    for (const old of approved)
      if (ids.has(old.id)) assert.equal(at(graph, old.id).kind, old.kind, old.id)
    const wanted = new Set(difference(released(unmixed(graph)), 1).changes.map((c) => c.item.id))
    assert.ok(graph.every((x) => !x.later || !wanted.has(x.id)))
  })

test('the guide turns plain answers into linked items and leaves skipped answers as gaps', () => {
  const first = clinic()
  const ids = ['a', 'b', 'c']
  const full: Answers = {
    ...emptyAnswers(),
    name: 'Move an appointment',
    goal: 'Patients keep their visit',
    starts: 'the patient cannot come',
    ends: 'the new time is confirmed',
    steps: [
      { id: 'a', title: 'Choose another time', who: ' patient ', result: 'A free time is chosen' },
      { id: 'b', title: 'Hold the new time', who: 'Clinic', result: 'Nobody else can take it' },
      { id: 'c', title: 'Tell the doctor', who: 'Reception', result: 'The doctor knows the new time' },
    ],
    people: { Reception: 'Answers the phone' },
    troubles: [
      { id: 't', step: 'b', situation: 'Someone took it first', outcome: 'Choose again', to: 'a' },
    ],
    rule: {
      ...emptyAnswers().rule,
      title: 'How late a move is possible',
      text: 'The doctor needs time to prepare.',
      step: 'b',
      numeric: true,
      unit: 'hours',
      edge: '3',
      below: 'Call the clinic',
      from: 'Move online',
    },
    example: { title: 'Moved from Monday to Friday', outcome: 'The visit is on Friday' },
  }
  const made = describeProcess(full, first, 'en')
  assert.doesNotThrow(() => graphSchema.parse(made))
  const merged = [...new Map([...first, ...made].map((x) => [x.id, x])).values()]
  assert.deepEqual(validate(merged), [])
  assert.deepEqual(gaps(merged), [])
  // Existing actors are reused by name and keep everything they had.
  assert.equal(merged.filter((x) => x.kind === 'actor').length, 3)
  assert.equal(at(merged, 'patient').text, 'Has an appointment')
  assert.ok(at(merged, 'patient').links.some((l) => l.type === 'acts' && l.to === 'a'))
  assert.deepEqual(
    at(merged, 'b').links.filter((l) => l.type === 'next'),
    [
      { type: 'next', to: 'c' },
      { type: 'next', to: 'a', label: 'Someone took it first' },
    ],
  )
  assert.deepEqual(first, clinic())
  // Skip everything optional. Nothing is invented and the gaps say what is missing.
  const bare = describeProcess(
    { ...emptyAnswers(), name: 'Move', steps: ids.map((id) => ({ id, title: id, who: '', result: '' })) },
    first,
    'en',
  )
  assert.deepEqual(
    bare.map((x) => [x.kind, x.title]),
    [
      ['process', 'Move'],
      ['step', 'a'],
      ['step', 'b'],
      ['step', 'c'],
    ],
  )
  const left = [...first, ...bare]
  assert.ok(validate(left).some((i) => i.id === 'a' && i.message.includes('who performs')))
  assert.ok(gaps(left).some((x) => x.check === 'exception'))
})

// Every combination in order, each compared with every row.
function slowFault(table: Conditions, axes: Record<string, (string | number)[]>): Fault | undefined {
  const all = table.facts.reduce<Record<string, string | number>[]>(
    (list, f) => list.flatMap((v) => axes[f.id].map((x) => ({ ...v, [f.id]: x }))),
    [{}],
  )
  const unused = new Set(table.first ? table.rows : [])
  for (const values of all) {
    const found = answers(table, values)
    if (!found.length) return { kind: 'missing', values }
    if (found.length > 1) return { kind: 'overlap', values, rows: [found[0].result, found[1].result] }
    unused.delete(found[0])
  }
  for (const { result } of unused) return { kind: 'never', row: result }
}
test('the quick check of a table finds the same first fault as trying everything', () => {
  let seed = 7
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const axes = { who: ['a', 'b', 'c'], how: ['x', 'y'], left: [1, 2, 3, 4, 5] }
  const facts = [
    { id: 'who', name: 'Who', values: axes.who },
    { id: 'left', name: 'Left' },
    { id: 'how', name: 'How', values: axes.how },
  ]
  const some = (list: string[]) => list.slice(pick(list.length), list.length)
  const seen = new Set<string | undefined>()
  for (let round = 0; round < 3000; round++) {
    // Edges at 2 and 4 keep the values above the only ones worth trying.
    const edges = ['a', 'b', 'c'].map((who, i): Conditions['rows'][number] => ({
      id: 'edge' + i,
      result: 'Edge ' + i,
      when: { who: [who], left: { min: 2, max: 4, lower: true, upper: true } },
    }))
    const outside = [
      { min: null, max: 2, lower: false, upper: false },
      { min: 4, max: null, lower: false, upper: false },
    ].map((left, i) => ({ id: 'out' + i, result: 'Out ' + i, when: { left } }))
    if (pick(3) === 0) edges.splice(pick(edges.length), 1)
    const rows: Conditions['rows'] = [...edges, ...outside]
    // Copies fill more than one word of the row set.
    for (let n = pick(3) ? 0 : pick(45); n > 0; n--)
      rows.splice(pick(rows.length + 1), 0, {
        id: 'more' + n,
        result: 'More ' + n,
        when: { who: some(axes.who), ...(pick(2) ? { how: some(axes.how) } : {}) },
      })
    const table: Conditions = { facts, rows, ...(pick(2) && { first: true as const }) }
    const fault = findFault(table)
    assert.deepEqual(fault, slowFault(table, axes))
    seen.add(fault?.kind)
  }
  assert.deepEqual([...seen].sort(), ['missing', 'never', 'overlap', undefined])
})

// BAAG reads this file in a running studio to learn which release of itself works there.
test('the studio names the last approved release of BAAG', () => {
  const { release, edition } = approved('spec/approved')!
  const named = JSON.parse(readFileSync('static/version.json', 'utf8'))
  assert.deepEqual([named.release, named.edition], [release, edition])
})
