import { answers } from './conditions.ts'
import type { Gap } from './gaps.ts'
import type { Graph, Item, Kind, Range, Relation, Conditions } from './graph.ts'

// What an author does next. The interface opens exactly this and fills in what
// is already known. Agents receive the same instruction through MCP.
export type Fix =
  | { do: 'edit'; field: 'title' | 'text' | 'table' | 'links' | 'choices' }
  | { do: 'create'; kind: Kind }
  // reverse means that the other item stores the link to this one.
  | { do: 'link'; type: Relation; reverse?: true; kinds: Kind[]; within?: string }
  | { do: 'value'; rule: string; value?: number; values?: Record<string, string | number> }
export type Todo = {
  id?: string
  other?: string
  message: string
  fix?: Fix
  blocks: boolean
  check?: Gap['check']
  accepted?: string
}

export const linkFix = {
  actor: { do: 'link', type: 'acts', reverse: true, kinds: ['actor'] },
  process: { do: 'link', type: 'contains', reverse: true, kinds: ['process'] },
  step: { do: 'link', type: 'contains', kinds: ['step'] },
  example: { do: 'link', type: 'tests', reverse: true, kinds: ['example'] },
  tested: { do: 'link', type: 'tests', kinds: ['rule', 'constraint', 'step'] },
  uses: { do: 'link', type: 'uses', kinds: ['process', 'constraint'] },
} satisfies Record<string, Fix>

const inside = (r: Range) => {
  if (r.min !== null) return r.lower ? r.min : r.max === null ? r.min + 1 : (r.min + r.max) / 2
  return r.max === null ? 0 : r.upper ? r.max : r.max - 1
}
// A value that only this row answers, so a new example starts from a real case.
export function rowValues(table: Conditions, row: Conditions['rows'][number]) {
  return Object.fromEntries(
    table.facts.map((f) => {
      const cell = row.when[f.id]
      if (Array.isArray(cell)) return [f.id, cell[0]]
      return [f.id, cell ? inside(cell) : (f.values?.[0] ?? 0)]
    }),
  )
}
export const bandValue = inside

const messages: Record<Gap['check'], string> = {
  unreachable: 'No step leads to this step',
  unused: 'No step, screen or exchange applies this rule',
  hidden: 'Nobody can open this screen',
  unwritten: 'This data is read, but no step creates it',
  idle: 'This actor does nothing',
  duplicate: 'Another item has the same name',
  boundary: 'No example stands exactly on a boundary',
  number: 'The text names a number that the table does not have',
  loose: 'This example describes a table rule only in words',
  exception: 'This process has no refusal or other outcome',
  screen: 'People have nothing to look at. Add a screen',
}
function repair(gap: Gap, g: Graph): Fix {
  const item = g.find((n) => n.id === gap.id)
  switch (gap.check) {
    case 'unreachable':
      return { do: 'link', type: 'next', reverse: true, kinds: ['step'], within: gap.other }
    case 'unused':
      return { do: 'link', type: 'applies', reverse: true, kinds: ['step', 'screen', 'exchange'] }
    case 'hidden':
      return { do: 'link', type: 'visibleTo', kinds: ['actor'] }
    case 'unwritten':
      return { do: 'link', type: 'changes', reverse: true, kinds: ['step'] }
    case 'idle':
      return { do: 'link', type: 'acts', kinds: ['step'] }
    case 'duplicate':
      return { do: 'edit', field: 'title' }
    case 'number':
      return { do: 'edit', field: 'text' }
    case 'boundary':
      return { do: 'value', rule: gap.id!, ...missedValue(item!, g) }
    case 'loose':
      return { do: 'value', rule: gap.other! }
    case 'exception':
      return { do: 'create', kind: 'example' }
    case 'screen':
      return { do: 'create', kind: 'screen' }
  }
}
function missedValue(rule: Item, g: Graph) {
  if (rule.table) {
    const tried = new Set(g.flatMap((e) => (e.sample?.rule === rule.id ? [e.sample.input] : [])))
    const value = rule.table.rows
      .flatMap((r) => [r.min, r.max])
      .find((v): v is number => v !== null && !tried.has(v))
    return value === undefined ? {} : { value }
  }
  const table = rule.conditions
  if (!table) return {}
  for (const row of table.rows)
    for (const f of table.facts) {
      const cell = row.when[f.id]
      if (!cell || Array.isArray(cell)) continue
      for (const edge of [cell.min, cell.max])
        if (edge !== null && !g.some((e) => e.facts?.rule === rule.id && e.facts.values[f.id] === edge)) {
          const values = { ...rowValues(table, row), [f.id]: edge }
          return answers(table, values).length === 1 ? { values } : {}
        }
    }
  return {}
}
export function todo(gap: Gap, g: Graph): Todo {
  const { id, other, detail, accepted, check } = gap
  return {
    check,
    ...(id ? { id } : {}),
    ...(other ? { other } : {}),
    message: messages[check] + (detail ? ' · ' + detail : ''),
    blocks: false,
    fix: repair(gap, g),
    ...(accepted ? { accepted } : {}),
  }
}
