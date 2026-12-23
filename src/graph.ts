import { marked } from 'marked'
import { z } from 'zod'

export const kinds = [
  'domain',
  'context',
  'goal',
  'term',
  'actor',
  'object',
  'process',
  'step',
  'rule',
  'constraint',
  'screen',
  'exchange',
  'decision',
  'example',
] as const
export type Kind = (typeof kinds)[number]
export const labels: Record<Kind, string> = {
  domain: 'Область',
  context: 'Контекст',
  goal: 'Цель',
  term: 'Термин',
  actor: 'Участник',
  object: 'Данные',
  process: 'Процесс',
  step: 'Шаг',
  rule: 'Правило',
  constraint: 'Ограничение',
  screen: 'Экран',
  exchange: 'Обмен',
  decision: 'Решение',
  example: 'Пример',
}
export const relations = {
  contains: 'Содержит',
  uses: 'Использует',
  reads: 'Читает',
  visibleTo: 'Доступно для',
  opens: 'Открывает',
  sender: 'Отправитель',
  recipient: 'Получатель',
  observes: 'Наблюдает',
  involves: 'Связано с шагом',
  applies: 'Применяет',
  acts: 'Выполняет',
  changes: 'Изменяет',
  next: 'Ведёт к',
  tests: 'Проверяет',
  explains: 'Обосновывает',
  shows: 'Показывает',
  ref: 'Связано с',
} as const
export type Relation = keyof typeof relations
export const id = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-zA-Z0-9_-]+$/)
export const uid = () => crypto.randomUUID()
export const title = z.string().trim().min(1, 'Укажите название').max(160)
export const edge = z
  .object({
    type: z.enum(Object.keys(relations) as [Relation, ...Relation[]]),
    to: id,
    label: title.optional(),
  })
  .strict()
export const band = z
  .object({
    id,
    min: z.number().nullable(),
    lower: z.boolean(),
    max: z.number().nullable(),
    upper: z.boolean(),
    result: title,
  })
  .strict()
export const tableSchema = z
  .object({
    unit: title,
    rows: z.array(band).min(1).max(50),
    cancellation: z.object({ creditRow: id }).strict().optional(),
  })
  .strict()
const assertion = z.object({ rule: id, row: title, column: title, expected: title }).strict()
export const nodeSchema = z
  .object({
    id,
    kind: z.enum(kinds),
    title,
    text: z.string().max(20000),
    notes: z
      .array(z.object({ title, text: z.string().max(40000), source: z.string().max(800) }).strict())
      .max(30)
      .optional(),
    links: z.array(edge).max(150),
    context: z.string().max(80).default(''),
    source: z.string().max(800).default(''),
    module: z
      .object({ layer: z.enum(['product', 'platform']), summary: title })
      .strict()
      .optional(),
    table: tableSchema.optional(),
    choices: z
      .array(
        z
          .object({
            label: title,
            outcome: z.string().trim().min(1).max(800),
            source: id,
            path: z.array(id).min(1).max(80).optional(),
          })
          .strict(),
      )
      .min(2)
      .max(8)
      .optional(),
    assertions: z.array(assertion).min(1).max(64).optional(),
    sample: z.object({ rule: id, input: z.number(), expected: title }).strict().optional(),
  })
  .strict()
export const graphSchema = z
  .array(nodeSchema)
  .max(1500)
  .refine((a) => new Set(a.map((n) => n.id)).size === a.length, 'Повторяющийся ID')
export type Item = z.infer<typeof nodeSchema>
export type Band = z.infer<typeof band>
export type Edge = z.infer<typeof edge>
export type Issue = { id?: string; other?: string; message: string }
export type Graph = Item[]

// A process target permits a named member step. Never select the first step
// implicitly, or treat references and array order as transitions.
export function successors(index: Map<string, Item>, step: Item) {
  const ids = new Set<string>()
  for (const edge of step.links) {
    if (edge.type !== 'next') continue
    const target = index.get(edge.to)
    if (target?.kind === 'step') ids.add(target.id)
    if (target?.kind === 'process')
      for (const l of target.links)
        if (l.type === 'contains' && index.get(l.to)?.kind === 'step') ids.add(l.to)
  }
  return ids
}
export class Problem extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}
export function ensure(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new Problem(message, status)
}

export function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return false
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>
  return (
    Object.keys(left).length === Object.keys(right).length &&
    Object.keys(left).every((k) => Object.hasOwn(right, k) && equal(left[k], right[k]))
  )
}

export function diff(before: Graph, after: Graph) {
  const old = new Map(before.map((n) => [n.id, n])),
    current = new Map(after.map((n) => [n.id, n]))
  return [...new Set([...current.keys(), ...old.keys()])].flatMap((id) => {
    const from = old.get(id),
      to = current.get(id)
    return equal(from, to)
      ? []
      : [{ id, from, to, kind: !from ? 'Добавлено' : !to ? 'Удалено' : 'Изменено' }]
  })
}

export function merge(base: Graph, inputs: Graph[]): Graph {
  const next = new Map(base.map((n) => [n.id, n]))
  const original = new Map(next)
  for (const input of inputs) {
    for (const { id, from, to } of diff(base, input)) {
      const current = next.get(id)
      if (equal(current, to)) continue
      if (equal(from, current)) {
        if (to) next.set(id, to)
        else next.delete(id)
        continue
      }
      const name = original.get(id)?.title ?? to?.title ?? id
      ensure(
        current && to && from,
        'Конфликт добавления или удаления «' + name + '». Обновите ветку.',
        409,
      )
      const merged = { ...current }
      for (const k of Object.keys(nodeSchema.shape) as (keyof Item)[]) {
        if (equal(from[k], to[k])) continue
        ensure(
          equal(current[k], from[k]) || equal(current[k], to[k]),
          'Обе версии изменили «' + name + '» (' + k + '). Сравните варианты.',
          409,
        )
        if (to[k] === undefined) delete merged[k]
        else Object.assign(merged, { [k]: to[k] })
      }
      next.set(id, merged)
    }
  }
  return graphSchema.parse([...next.values()])
}
export function impact(before: Graph, after: Graph) {
  const changed = new Set(diff(before, after).map((c) => c.id))
  function trace(g: Graph) {
    const back = new Map<string, string[]>()
    for (const n of g)
      for (const l of n.links) {
        if (l.type === 'ref') continue
        back.set(l.to, [...(back.get(l.to) ?? []), n.id])
      }
    const seen = new Set([...changed].filter((k) => g.some((n) => n.id === k)))
    const paths = [...seen].map((k) => [k])
    const start = paths.length
    for (const p of paths)
      for (const n of back.get(p[0]) ?? []) {
        if (!seen.has(n)) {
          paths.push([n, ...p])
          seen.add(n)
        }
      }
    return paths.slice(start)
  }
  return { before: trace(before), after: trace(after) }
}
export function evaluate(rows: Band[], n: number) {
  return rows.filter(
    (r) =>
      (r.min === null || n > r.min || (n === r.min && r.lower)) &&
      (r.max === null || n < r.max || (n === r.max && r.upper)),
  )
}

export const pairRules: Partial<Record<Relation, [Kind[], Kind[]]>> = {
  reads: [['step'], ['object']],
  visibleTo: [['screen'], ['actor']],
  opens: [['screen'], ['screen']],
  sender: [['exchange'], ['actor']],
  recipient: [['exchange'], ['actor']],
  observes: [['actor'], ['example']],
  involves: [['exchange'], ['step']],
  applies: [
    ['step', 'process', 'screen', 'object'],
    ['rule', 'constraint'],
  ],
  acts: [['actor'], ['step', 'process']],
  tests: [['example'], ['rule', 'step', 'constraint']],
  changes: [['step'], ['object']],
  next: [['step'], ['step', 'process']],
  shows: [['screen'], ['object', 'step', 'rule']],
}
function checkBands(rows: Band[]) {
  if (new Set(rows.map((r) => r.id)).size !== rows.length) return 'Повторяется адрес строки'
  const sorted = [...rows].sort(
    (a, b) => (a.min ?? -Infinity) - (b.min ?? -Infinity) || (a.max ?? Infinity) - (b.max ?? Infinity),
  )
  if (sorted[0].min !== null || sorted.at(-1)!.max !== null)
    return 'Таблица должна описывать и крайние интервалы'
  for (const [i, b] of sorted.entries()) {
    if (
      b.min !== null &&
      b.max !== null &&
      (b.max < b.min || (b.min === b.max && (!b.upper || !b.lower)))
    )
      return 'Пустой интервал в строке «' + b.result + '»'
    if (!i) continue
    const a = sorted[i - 1]
    if (a.max === null || b.min === null || a.max > b.min || (a.max === b.min && a.upper && b.lower))
      return (
        'Пересекаются условия «' +
        a.result +
        '» и «' +
        b.result +
        '» у границы ' +
        (b.min ?? a.max ?? 'без ограничения')
      )
    if (a.max < b.min || (!a.upper && !b.lower))
      return 'Пропущен случай между «' + a.result + '» и «' + b.result + '» у границы ' + a.max
  }
}
// Each assertion addresses a literal cell in a Markdown decision table. Only
// plain text and code are accepted as labels. We never interpret the prose.
export function indexCells(text: string) {
  const values = new Map<string, string[]>()
  function literal(cell: { tokens: { type: string; text?: string }[] }) {
    const [t] = cell.tokens
    return cell.tokens.length === 1 && (t.type === 'text' || t.type === 'codespan')
      ? t.text?.trim()
      : undefined
  }
  for (const t of marked.lexer(text)) {
    if (t.type !== 'table') continue
    const columns = t.header.map(literal)
    for (const row of t.rows) {
      const label = literal(row[0])
      if (!label) continue
      for (let i = 1; i < columns.length; i++) {
        if (!columns[i]) continue
        const address = JSON.stringify([label, columns[i]])
        const existing = values.get(address) ?? []
        existing.push(literal(row[i]) ?? '')
        values.set(address, existing)
      }
    }
  }
  return values
}
export function validate(g: Graph): Issue[] {
  const issues: Issue[] = []
  const index = new Map(g.map((n) => [n.id, n]))
  // Only containment is a hierarchy. Cycles in a business process are allowed.
  const active = new Set<string>(),
    done = new Set<string>()
  function visit(n: Item) {
    if (done.has(n.id)) return
    active.add(n.id)
    for (const link of n.links) {
      if (link.type !== 'contains') continue
      const next = index.get(link.to)
      if (!next) continue
      if (active.has(next.id))
        issues.push({ id: n.id, other: next.id, message: 'Цикл вложенности через «' + next.title + '»' })
      else visit(next)
    }
    active.delete(n.id)
    done.add(n.id)
  }
  for (const n of g) visit(n)
  const matrices = new Map<string, ReturnType<typeof indexCells>>()
  const terms = new Map<string, string>()
  const tested = new Set(
    g
      .filter((n) => n.kind === 'example')
      .flatMap((n) => n.links.filter((l) => l.type === 'tests').map((l) => l.to)),
  )
  if (!g.some((n) => n.kind === 'goal')) issues.push({ message: 'Опишите цель продукта' })
  if (!g.some((n) => n.kind === 'process')) issues.push({ message: 'Добавьте процесс с шагами' })
  if (!g.some((n) => n.kind === 'actor')) issues.push({ message: 'Назовите хотя бы одного участника' })
  if (!g.some((n) => n.kind === 'example'))
    issues.push({ message: 'Добавьте пример с ожидаемым результатом' })
  const actors = new Set(
    g
      .filter((n) => n.kind === 'actor')
      .flatMap((n) => n.links.filter((l) => l.type === 'acts').map((l) => l.to)),
  )
  const contained = new Set(
    g
      .filter((n) => n.kind === 'process')
      .flatMap((n) => n.links.filter((l) => l.type === 'contains').map((l) => l.to)),
  )
  for (const n of g) {
    const issue = (message: string, other?: string) => issues.push({ id: n.id, message, other })
    if (
      n.module &&
      (n.kind !== 'context' ||
        !n.links.some((l) => l.type === 'contains' && index.get(l.to)?.kind === 'domain') ||
        g.some((d) => d.kind === 'domain' && d.links.some((l) => l.type === 'contains' && l.to === n.id)))
    )
      issue('A module must be a project context containing at least one domain')
    if (n.choices) {
      if (n.kind !== 'example') issue('Действия сценария доступны только для примера')
      if (new Set(n.choices.map((c) => c.label)).size !== n.choices.length)
        issue('Повторяется действие сценария')
      for (const c of n.choices) {
        if (!index.has(c.source) || !n.links.some((l) => l.type === 'tests' && l.to === c.source))
          issue('Свяжите действие сценария с проверяемым правилом или шагом', c.source)
        let prev: Item | undefined
        for (const id of c.path ?? []) {
          const step = index.get(id)
          if (step?.kind !== 'step' || !n.links.some((l) => l.type === 'uses' && l.to === id)) {
            issue('A scenario path needs a Uses link to each step', id)
            break
          }
          if (prev && !successors(index, prev).has(id)) {
            issue('Missing process transition · ' + prev.id + ' → ' + id, id)
            break
          }
          prev = step
        }
      }
    }
    if (!n.text.trim()) issue('Описание не заполнено')
    if (n.kind === 'term') {
      const name = JSON.stringify(
        [n.context, n.title].map((s) => s.trim().toLowerCase().split(/\s+/u).join(' ')),
      )
      if (terms.has(name)) issue('В этом контексте уже есть такой термин', terms.get(name))
      terms.set(name, n.id)
    }
    if (
      n.kind === 'goal' &&
      !n.links.some((l) => ['process', 'constraint'].includes(index.get(l.to)?.kind ?? ''))
    )
      issue('Свяжите цель с процессом или ограничением')
    if (
      n.kind === 'process' &&
      !n.links.some((l) => l.type === 'contains' && index.get(l.to)?.kind === 'step')
    )
      issue('Добавьте связь «Содержит» с шагом')
    if (n.kind === 'step') {
      if (!contained.has(n.id)) issue('Процесс должен содержать этот шаг')
      if (!actors.has(n.id)) issue('Укажите участника со связью «Выполняет» к шагу')
    }
    if (['rule', 'constraint'].includes(n.kind) && !tested.has(n.id))
      issue('Нужен пример со связью «Проверяет»')
    if (n.kind === 'example' && !n.links.some((l) => l.type === 'tests'))
      issue('Выберите проверяемый шаг, правило или ограничение')
    const seen = new Set<string>()
    for (const l of n.links) {
      const t = index.get(l.to),
        pair = l.type + ':' + l.to
      if (!t) issue('Связь ведёт к удалённому элементу ' + l.to)
      else if (l.to === n.id || seen.has(pair)) issue('Самоссылка или дублирующаяся связь')
      else {
        const allowed = pairRules[l.type]
        if (allowed && (!allowed[0].includes(n.kind) || !allowed[1].includes(t.kind)))
          issue('Недопустимая связь «' + relations[l.type] + '» с «' + t.title + '»', t.id)
      }
      seen.add(pair)
    }
    if (n.table) {
      if (n.kind !== 'rule') issue('Таблица условий относится только к правилу')
      if (new Set(n.table.rows.map((row) => row.id)).size !== n.table.rows.length)
        issue('Повторяющийся идентификатор интервала')
      if (
        n.table.cancellation &&
        (!['min', 'мин'].includes(n.table.unit) ||
          !n.table.rows.some((r) => r.id === n.table!.cancellation!.creditRow))
      )
        issue('Выберите интервал возврата и единицу min или мин')
      const problem = checkBands(n.table.rows)
      if (problem) issue(problem)
      for (const row of n.table.rows) {
        if (!g.some((e) => e.sample?.rule === n.id && evaluate([row], e.sample.input).length === 1))
          issue('Нет числового примера для «' + row.result + '»')
      }
    }
    for (const check of n.assertions ?? []) {
      const rule = index.get(check.rule)
      if (
        n.kind !== 'example' ||
        !rule ||
        !['rule', 'constraint'].includes(rule.kind) ||
        !n.links.some((l) => l.type === 'tests' && l.to === rule.id)
      ) {
        issue('Ожиданию примера нужна связь «Проверяет» с правилом или ограничением', check.rule)
        continue
      }
      if (!matrices.has(rule.id)) matrices.set(rule.id, indexCells(rule.text))
      const matches = matrices.get(rule.id)!.get(JSON.stringify([check.row, check.column])) ?? []
      if (matches.length !== 1 || matches[0] !== check.expected) {
        const actual =
          matches.length > 1
            ? 'несколько совпадений'
            : matches[0]
              ? '«' + matches[0].slice(0, 160) + '»'
              : 'нет однозначного значения'
        issue(
          rule.id +
            ' → ' +
            n.id +
            ' · ' +
            check.row +
            ' · ' +
            check.column +
            ' · ожидается «' +
            check.expected +
            '», в таблице ' +
            actual,
          rule.id,
        )
      }
    }
    if (n.sample) {
      const r = index.get(n.sample.rule),
        s = n.sample
      if (
        n.kind !== 'example' ||
        !r?.table ||
        !n.links.some((l) => l.type === 'tests' && l.to === s.rule)
      )
        issue('Числовому примеру нужна ссылка «Проверяет» на таблицу правила')
      else {
        const matches = evaluate(r.table.rows, s.input)
        if (matches.length !== 1 || matches[0].result !== s.expected)
          issue(
            'При ' +
              s.input +
              ' ' +
              r.table.unit +
              ' ожидается «' +
              s.expected +
              '», по правилу — ' +
              (matches.map((m) => m.result).join(' / ') || 'нет ответа'),
            r.id,
          )
      }
    }
  }
  return issues
}
