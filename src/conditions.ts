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

// A missing cell means any value. Row order decides only in a table that says so.
export function answers(table: Conditions, values: Values) {
  const found = table.rows.filter((row) =>
    Object.entries(row.when).every(([fact, cell]) => fits(cell, values[fact])),
  )
  return table.first ? found.slice(0, 1) : found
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
function representatives(table: Conditions, fact: Fact, archived: boolean): (string | number)[] {
  if (fact.values) return fact.values
  const edges = boundaries(table, fact)
  if (!edges.length) return [0]
  const step = edges.every(Number.isInteger) ? 1 : 0.01
  // As approvals were checked before. It can miss what lies between very close boundaries.
  if (archived)
    return [
      Number((edges[0] - step).toFixed(6)),
      ...edges.flatMap((edge, i) => {
        const next = edges[i + 1]
        if (next === undefined) return [edge, Number((edge + step).toFixed(6))]
        return [edge, next - edge > step ? Number((next - step).toFixed(6)) : (edge + next) / 2]
      }),
    ]
  const bounds = [-Infinity, ...edges, Infinity]
  return bounds.slice(1).flatMap((next, i) => {
    const edge = bounds[i]
    const between = inner(edge, next, step)
    return [...(i ? [edge] : []), ...(between === undefined ? [] : [between])]
  })
}
// A readable number strictly between two boundaries, or any number that is there.
function inner(a: number, b: number, step: number) {
  const near = b === Infinity ? a + step : b - step
  // Between the largest numbers a step changes nothing, and their distance is no number.
  const [low, high] = [Math.max(a, -Number.MAX_VALUE), Math.min(b, Number.MAX_VALUE)]
  const middle = [low + (high - low) / 2, low / 2 + high / 2, low, high]
  return [Number(near.toFixed(6)), near, ...middle].find((n) => n > a && n < b)
}
export type Fault =
  | { kind: 'large' }
  | { kind: 'never'; row: string }
  | { kind: 'missing'; values: Values }
  | { kind: 'overlap'; values: Values; rows: [string, string] }

// How many rows a set has, where 2 means several.
function size(set: Int32Array) {
  let n = 0
  // Clearing the lowest bit of a word with one row leaves nothing.
  for (const word of set) if (word) n += word & (word - 1) ? 2 : 1
  return Math.min(n, 2)
}

const has = (set: Int32Array, i: number) => !!(set[i >> 5] & (1 << (i & 31)))

// Every edit checks every table, so the rows are compared with each value once.
// A combination then only intersects sets of rows, one bit for each row.
// Where order matters, decided gets the first values for which each row decides.
function explore(table: Conditions, decided?: Map<number, Values>, archived = false): Fault | undefined {
  const { facts, rows, first } = table
  const used = new Set<number>()
  const axes = facts.map((f) => representatives(table, f, archived))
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
    // A combination without an answer does not matter when all rows are asked for.
    if (!count) return decided ? undefined : { kind: 'missing', values: at() }
    if (first) {
      const top = rows.findIndex((_, i) => has(open, i))
      if (depth === axes.length || has(rest[depth], top)) {
        used.add(top)
        if (decided && !decided.has(top)) decided.set(top, at())
        return
      }
    }
    // One row that answers everything from here on.
    else if (count === 1 && open.every((word, w) => !(word & ~rest[depth][w]))) return
    if (depth === axes.length) {
      const [a, b] = rows.filter((_, i) => has(open, i))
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
  const fault = search(0)
  const idle = first && !fault ? rows.find((_, i) => !used.has(i)) : undefined
  return idle ? { kind: 'never', row: idle.result } : fault
}
export const findFault = (table: Conditions, archived = false) => explore(table, undefined, archived)
// Values for which this row decides in a table where order matters. All rows are
// answered by one search.
const decisions = new WeakMap<Conditions, Map<number, Values>>()
export function deciding(table: Conditions, row: Conditions['rows'][number]): Values | undefined {
  let decided = decisions.get(table)
  if (!decided) {
    decided = new Map()
    explore(table, decided)
    decisions.set(table, decided)
  }
  return decided.get(table.rows.indexOf(row))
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
