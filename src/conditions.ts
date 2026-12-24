import type { Conditions, Fact, Range } from './graph.ts'

export type Values = Record<string, string | number>
export const maxCombinations = 10_000

const inside = (r: Range, n: number) =>
  (r.min === null || n > r.min || (n === r.min && r.lower)) &&
  (r.max === null || n < r.max || (n === r.max && r.upper))

// A missing cell means any value. Row order never decides the answer.
export function answers(table: Conditions, values: Values) {
  return table.rows.filter((row) =>
    Object.entries(row.when).every(([fact, cell]) => {
      const value = values[fact]
      return Array.isArray(cell)
        ? typeof value === 'string' && cell.includes(value)
        : typeof value === 'number' && inside(cell, value)
    }),
  )
}

// The answer can change only at a boundary. One value on every boundary and
// one on each side of it represent all numbers.
export function boundaries(table: Conditions, fact: Fact) {
  const found = new Set<number>()
  for (const row of table.rows) {
    const cell = row.when[fact.id]
    if (!cell || Array.isArray(cell)) continue
    for (const edge of [cell.min, cell.max]) if (edge !== null) found.add(edge)
  }
  return [...found].sort((a, b) => a - b)
}
function representatives(table: Conditions, fact: Fact): (string | number)[] {
  if (fact.values) return fact.values
  const edges = boundaries(table, fact)
  if (!edges.length) return [0]
  const step = edges.every(Number.isInteger) ? 1 : 0.01
  const out = [Number((edges[0] - step).toFixed(6))]
  for (const [i, edge] of edges.entries()) {
    out.push(edge)
    const next = edges[i + 1]
    if (next === undefined) out.push(Number((edge + step).toFixed(6)))
    else out.push(next - edge > step ? Number((next - step).toFixed(6)) : (edge + next) / 2)
  }
  return out
}
export type Fault =
  | { kind: 'large' }
  | { kind: 'missing'; values: Values }
  | { kind: 'overlap'; values: Values; rows: [string, string] }

export function findFault(table: Conditions): Fault | undefined {
  const axes = table.facts.map((f) => representatives(table, f))
  if (axes.reduce((n, a) => n * a.length, 1) > maxCombinations) return { kind: 'large' }
  const position = axes.map(() => 0)
  while (true) {
    const values: Values = {}
    table.facts.forEach((f, i) => (values[f.id] = axes[i][position[i]]))
    const found = answers(table, values)
    if (!found.length) return { kind: 'missing', values }
    if (found.length > 1) return { kind: 'overlap', values, rows: [found[0].result, found[1].result] }
    let i = axes.length - 1
    while (i >= 0 && ++position[i] === axes[i].length) position[i--] = 0
    if (i < 0) return
  }
}
export function describeValues(table: Conditions, values: Values) {
  return table.facts
    .map((f) => f.name + ': ' + (values[f.id] ?? '?') + (f.unit ? ' ' + f.unit : ''))
    .join(', ')
}
export function describeCell(cell: string[] | Range | undefined, any: string, unit = '') {
  if (!cell) return any
  if (Array.isArray(cell)) return cell.join(' / ')
  const suffix = unit ? ' ' + unit : ''
  if (cell.min !== null && cell.min === cell.max) return '= ' + cell.min + suffix
  const parts = []
  if (cell.min !== null) parts.push((cell.lower ? '≥ ' : '> ') + cell.min)
  if (cell.max !== null) parts.push((cell.upper ? '≤ ' : '< ') + cell.max)
  return parts.length ? parts.join(', ') + suffix : any
}
export function describeRow(table: Conditions, row: Conditions['rows'][number], any = 'any') {
  return table.facts.map((f) => f.name + ': ' + describeCell(row.when[f.id], any, f.unit)).join(', ')
}
