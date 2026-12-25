import type { Conditions, Fact, Range } from './graph.ts'

export type Values = Record<string, string | number>
export const maxCombinations = 10_000

const inside = (r: Range, n: number) =>
  (r.min === null || n > r.min || (n === r.min && r.lower)) &&
  (r.max === null || n < r.max || (n === r.max && r.upper))
const fits = (cell: string[] | Range, value: string | number) =>
  Array.isArray(cell)
    ? typeof value === 'string' && cell.includes(value)
    : typeof value === 'number' && inside(cell, value)

// A fact can have the ID of something that every object has, like constructor.
export const cellOf = ({ when }: Conditions['rows'][number], fact: string) =>
  Object.hasOwn(when, fact) ? when[fact] : undefined

// A missing cell means any value. Row order never decides the answer.
export function answers(table: Conditions, values: Values) {
  return table.rows.filter((row) =>
    Object.entries(row.when).every(([fact, cell]) => fits(cell, values[fact])),
  )
}

// The answer can change only at a boundary. One value on every boundary and
// one on each side of it represent all numbers.
export function boundaries(table: Conditions, fact: Fact) {
  const found = new Set<number>()
  for (const row of table.rows) {
    const cell = cellOf(row, fact.id)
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

// How many rows a set has, where 2 means several.
function size(set: Int32Array) {
  let n = 0
  // Clearing the lowest bit of a word with one row leaves nothing.
  for (const word of set) if (word) n += word & (word - 1) ? 2 : 1
  return Math.min(n, 2)
}

// Every edit checks every table, so the rows are compared with each value once.
// A combination then only intersects sets of rows, one bit for each row.
export function findFault(table: Conditions): Fault | undefined {
  const { facts, rows } = table
  const axes = facts.map((f) => representatives(table, f))
  if (axes.reduce((n, a) => n * a.length, 1) > maxCombinations) return { kind: 'large' }
  // Of two facts with one ID the last one counts, as in values.
  const last = new Map(facts.map((f, i) => [f.id, i]))
  const known = rows.map((row) => Object.keys(row.when).every((id) => last.has(id)))
  const words = Math.ceil(rows.length / 32)
  const setOf = (test: (row: Conditions['rows'][number], i: number) => boolean) => {
    const set = new Int32Array(words)
    rows.forEach((row, i) => {
      if (test(row, i)) set[i >> 5] |= 1 << (i & 31)
    })
    return set
  }
  const matching = axes.map((axis, i) =>
    axis.map((value) =>
      setOf((row) => {
        const cell = last.get(facts[i].id) === i ? cellOf(row, facts[i].id) : undefined
        return !cell || fits(cell, value)
      }),
    ),
  )
  const position = axes.map(() => 0)
  const at = () => Object.fromEntries(facts.map((f, i) => [f.id, axes[i][position[i]]])) as Values
  // The rows left after the facts before each depth, and the rows that fit any
  // values from there on.
  const left = [setOf((_, i) => known[i]), ...axes.map(() => new Int32Array(words))]
  const rest = left.map(() => new Int32Array(words).fill(-1))
  for (let depth = axes.length - 1; depth >= 0; depth--)
    for (let w = 0; w < words; w++)
      rest[depth][w] = matching[depth].reduce((all, set) => all & set[w], rest[depth + 1][w])
  const search = (depth: number): Fault | undefined => {
    const open = left[depth]
    const count = size(open)
    if (!count) return { kind: 'missing', values: at() }
    // One row that answers everything from here on.
    if (count === 1 && open.every((word, w) => !(word & ~rest[depth][w]))) return
    if (depth === axes.length) {
      const [a, b] = rows.filter((_, i) => open[i >> 5] & (1 << (i & 31)))
      return { kind: 'overlap', values: at(), rows: [a.result, b.result] }
    }
    for (const [i, set] of matching[depth].entries()) {
      position[depth] = i
      for (let w = 0; w < words; w++) left[depth + 1][w] = open[w] & set[w]
      const fault = search(depth + 1)
      if (fault) return fault
    }
    position[depth] = 0
  }
  return search(0)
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
  return table.facts.map((f) => f.name + ': ' + describeCell(cellOf(row, f.id), any, f.unit)).join(', ')
}
