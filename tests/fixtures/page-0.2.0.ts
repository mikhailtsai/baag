import type { Input } from '../../src/delivery/protocol.ts'

// One page with every part that 0.2.0 could compile.
const at = { item: 'refund', title: 'Refund <rule>', source: 'refund' }
export const input: Extract<Input, { phase: 'build' }> = {
  phase: 'build',
  name: 'School & club',
  lang: 'en',
  briefs: [],
  removed: [],
  checks: [
    { ...at, key: 'case-1', label: '120 min', expected: 'Credit', sample: 'edge' },
    { ...at, key: 'case-2', label: '119 min', expected: 'No credit', sample: 'late' },
    { key: 'case-3', item: 'pay', title: 'Pay', label: 'Card', expected: 'Paid', source: 'step' },
  ],
  rules: [
    {
      id: 'refund',
      title: 'Refund <rule>',
      table: {
        unit: 'min',
        rows: [
          { id: 'late', min: 0, lower: true, max: 120, upper: false, result: 'No credit' },
          { id: 'early', min: 120, lower: true, max: null, upper: false, result: 'Credit' },
        ],
      },
      samples: [
        { key: 'case-1', input: 120 },
        { key: 'case-2', input: 119 },
      ],
    },
  ],
}
