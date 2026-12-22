import type { Graph, Kind, Relation } from './graph.ts'

export const studioName = 'Forma Studio'

// Authored content stays in English regardless of the interface language.
// Return a fresh graph so edits to one copy cannot affect another project.
export function studio(): Graph {
  const graph: Graph = []
  function add(id: string, kind: Kind, title: string, text: string, links: [Relation, string][] = []) {
    graph.push({
      id,
      kind,
      title,
      text,
      links: links.map(([type, to]) => ({ type, to })),
      context: 'Bookings',
      source: 'Studio example',
    })
    return graph.at(-1)!
  }

  add(
    'goal',
    'goal',
    'Studio occupancy',
    'Offer newly available places to customers before class starts.',
    [['uses', 'process']],
  )
  add('client', 'actor', 'Customer', 'Confirms a booking cancellation in their account.', [
    ['acts', 'step'],
  ])
  add(
    'desk',
    'actor',
    'Administrator',
    'Explains the refund policy before cancelling a booking by phone.',
    [['acts', 'step']],
  )
  add(
    'process',
    'process',
    'Cancel a booking',
    'The customer or administrator opens an active booking. Confirmation frees the place exactly once.',
    [['contains', 'step']],
  )
  add(
    'step',
    'step',
    'Confirm cancellation',
    'Check that class has not started. Ask again if the terms have changed. A second cancellation leaves the balance unchanged.',
    [
      ['applies', 'refund'],
      ['changes', 'balance'],
    ],
  )
  add('balance', 'object', 'Class pass', 'The balance counts class credits. Apply each refund only once.')
  const refund = add(
    'refund',
    'rule',
    'Class credit refund',
    'Customers get one credit back if they cancel at least two hours before class. A later cancellation uses the credit.',
  )
  refund.table = {
    unit: 'min',
    cancellation: { creditRow: 'early' },
    rows: [
      { id: 'late', min: null, lower: false, max: 120, upper: false, result: 'No refund' },
      { id: 'early', min: 120, lower: true, max: null, upper: false, result: 'Return one credit' },
    ],
  }
  add(
    'screen',
    'screen',
    'Booking details',
    'Before cancelling, customers see whether they will get a credit back. If the terms change, ask again.',
    [['shows', 'step']],
  )
  for (const [id, title, input, expected] of [
    ['boundary', 'Exactly two hours before class', 120, 'Return one credit'],
    ['late', 'Late cancellation', 119, 'No refund'],
  ] as const) {
    const example = add(
      id,
      'example',
      title,
      'The customer cancels ' + input + ' minutes before class. Expected outcome — ' + expected + '.',
      [['tests', 'refund']],
    )
    example.sample = { rule: 'refund', input, expected }
  }
  return graph
}
