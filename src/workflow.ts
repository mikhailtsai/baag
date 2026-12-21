import { presentationSchema, checkSources, type Presentation } from './presentation.ts'
import type { ModelSettings } from './integrations.ts'
import { z } from 'zod'
import {
  id,
  title,
  graphSchema,
  nodeSchema,
  ensure,
  uid,
  validate,
  equal,
  merge,
  diff,
  type Graph,
  type Issue,
} from './graph.ts'
export type Role = 'owner' | 'editor' | 'viewer'
export interface Agent {
  user: string
  role: Role
  channel: 'web' | 'mcp'
  name: string
}
export type Revision = {
  base: number
  graph: Graph
  author: string
  time: number
  note: string
  questions: Question[]
}
export type Branch = {
  id: string
  name: string
  base: number
  state: 'open' | 'archived' | 'released'
  versions: Revision[]
}
export type Question = {
  id: string
  item: string
  body: string
  author: string
  answer?: string
  answeredBy?: string
}
export type Reference = { id: string; rev: number }
export type Advice = {
  source: string
  target: string
  author: string
  time: number
  model: string
  rubric: string
  label: 'entailment' | 'contradiction' | 'neutral'
  branch: string
  revision: number
}
export type Candidate = {
  presentation?: Presentation
  advice?: Advice[]
  id: string
  num: number
  name: string
  base: number
  refs: Reference[]
  graph: Graph
  issues: Issue[]
  author: string
  time: number
  stale: boolean
  rejection?: string
  published?: number
  review: number
}
export type Release = {
  num: number
  candidate: string
  time: number
  owner: string
  intent: string
  mode: 'spec'
}
export type Project = {
  models?: ModelSettings
  id: string
  name: string
  branches: Branch[]
  candidates: Candidate[]
  releases: Release[]
  events: { time: number; actor: string; what: string }[]
}
export const reference = z.object({ id, rev: z.number().int().positive() }).strict()
export const preparation = z.union([
  z
    .object({
      op: z.literal('branch'),
      name: title,
      from: z.number().int().nonnegative().optional(),
      graph: graphSchema.optional(),
      base: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      op: z.literal('save'),
      branch: reference,
      items: z.array(nodeSchema).max(1500),
      remove: z.array(id).max(1500),
      note: title,
    })
    .strict(),
  z
    .object({
      op: z.literal('patch'),
      branch: reference,
      item: id,
      note: title,
      fields: z
        .object({
          title,
          text: nodeSchema.shape.text,
          context: z.string().max(80),
          source: z.string().max(800),
          links: nodeSchema.shape.links,
          notes: nodeSchema.shape.notes,
          table: nodeSchema.shape.table,
          sample: nodeSchema.shape.sample,
          assertions: nodeSchema.shape.assertions,
        })
        .partial()
        .strict()
        .refine((v) => Object.keys(v).length > 0, 'Нет полей для правки'),
    })
    .strict(),
  z.object({ op: z.literal('question'), branch: reference, item: id, body: title }).strict(),
  z.object({ op: z.literal('rebase'), branch: reference, base: z.number().int().nonnegative() }).strict(),
  z
    .object({
      op: z.literal('build'),
      presentation: presentationSchema.optional(),
      name: title,
      base: z.number().int().nonnegative(),
      branches: z.array(reference).min(1).max(32),
    })
    .strict(),
  z.object({ op: z.literal('recheck'), candidate: id }).strict(),
])
export const action = z.discriminatedUnion('op', [
  ...preparation.options,
  z.object({ op: z.literal('answer'), branch: reference, question: id, answer: title }).strict(),
  z.object({ op: z.literal('archive'), branch: reference }).strict(),
  z.object({ op: z.literal('return'), candidate: id, reason: title }).strict(),
])
export type Action = z.infer<typeof action>
export const stateOf = (c: Candidate) =>
  c.published
    ? 'Выпущен'
    : c.stale
      ? 'Устарел'
      : c.rejection || c.issues.length
        ? 'На доработке'
        : 'Готов к решению'
export const fresh = (c: Candidate) => !c.stale && !c.published && !c.rejection
export function find<T extends { id: string }>(a: T[], id: string) {
  const item = a.find((i) => i.id === id)
  ensure(item, 'Объект не найден', 404)
  return item
}
export function releaseGraph(p: Project, num = p.releases.length) {
  if (num === 0) return []
  const release = p.releases.find((r) => r.num === num)
  ensure(release, 'Релиз не найден', 404)
  return find(p.candidates, release.candidate).graph
}
export function head(b: Branch) {
  return b.versions[b.versions.length - 1]
}
export function ref(b: Branch): Reference {
  return { id: b.id, rev: b.versions.length }
}
function exact(p: Project, r: Reference) {
  const b = find(p.branches, r.id)
  ensure(b.versions.length === r.rev, 'Версия ветки изменилась. Сравните текущий черновик со своим.', 409)
  return b
}
export function initialize(name: string, graph: Graph, a: Agent): Project {
  const p: Project = { id: uid(), name, branches: [], releases: [], candidates: [], events: [] }
  apply(
    p,
    {
      op: 'branch',
      name: graph.some((n) => n.kind === 'domain')
        ? 'Описание продукта'
        : (graph.find((n) => n.kind === 'process')?.title ?? 'Первая версия'),
      graph,
      base: 0,
    },
    a,
  )
  return p
}
export function logEvent(p: Project, actor: string, what: string) {
  p.events.unshift({ actor, what, time: Date.now() })
}

function checks(p: Project, refs: Reference[], g: Graph) {
  const questions = refs.flatMap((r) =>
    head(exact(p, r))
      .questions.filter((q) => !q.answer)
      .map((q) => ({ id: q.item, message: 'Вопрос владельцу: ' + q.body })),
  )
  return [...questions, ...validate(g)]
}
export function personal(a: Agent) {
  ensure(a.channel === 'web' && a.role === 'owner', 'Нужно личное действие владельца в интерфейсе', 403)
}
export function apply(p: Project, x: Action, a: Agent) {
  ensure(a.role !== 'viewer', 'Только чтение', 403)
  const actor = a.name + (a.channel === 'mcp' ? ' · MCP' : '')
  const base = p.releases.length
  const revision = (graph: Graph, note: string, questions: Question[] = [], basis = base): Revision => ({
    base: basis,
    graph,
    note,
    author: actor,
    questions,
    time: Date.now(),
  })
  function done(id: string, what: string) {
    logEvent(p, actor, what)
    return id
  }
  if ('base' in x) ensure(x.base === base, 'Изменилась текущая версия. Обновите данные.', 409)
  if (x.op === 'branch') {
    ensure(x.from == null || !x.graph, 'Укажите один источник')
    const graph = x.graph ?? releaseGraph(p, x.from)
    const id = uid()
    const note = x.from != null ? 'Восстановление R' + x.from : 'Основа R' + base
    p.branches.push({ id, name: x.name, base, state: 'open', versions: [revision(graph, note)] })
    return done(id, 'Создана ветка «' + x.name + '». ' + note)
  }
  if (x.op === 'build') {
    ensure(new Set(x.branches.map((r) => r.id)).size === x.branches.length, 'Ветка указана дважды')
    const branches = x.branches.map((r) => exact(p, r))
    ensure(
      branches.every((b) => b.base === base && b.state === 'open'),
      'Сначала обновите основу или откройте ветки',
      409,
    )
    const old = releaseGraph(p)
    const graph = merge(
      old,
      branches.map((b) => head(b).graph),
    )
    ensure(diff(old, graph).length, 'Нет изменений относительно текущего релиза')
    if (x.presentation) checkSources(x.presentation, graph)
    const c: Candidate = {
      ...(x.presentation ? { presentation: x.presentation } : {}),
      id: uid(),
      num: p.candidates.length + 1,
      name: x.name,
      base,
      refs: x.branches,
      graph,
      issues: checks(p, x.branches, graph),
      author: actor,
      time: Date.now(),
      stale: false,
      review: 1,
    }
    p.candidates.push(c)
    return done(c.id, 'Собран RC-' + c.num + ' «' + x.name + '»')
  }
  if (x.op === 'return' || x.op === 'recheck') {
    const c = find(p.candidates, x.candidate)
    ensure(fresh(c), 'Кандидат закрыт или устарел', 409)
    if (x.op === 'return') {
      personal(a)
      c.rejection = x.reason
      return done(c.id, 'RC-' + c.num + ' возвращён. ' + x.reason)
    }
    c.issues = checks(p, c.refs, c.graph)
    c.review++
    return done(c.id, 'Повторная проверка RC-' + c.num)
  }
  const b = exact(p, x.branch)
  ensure(b.state === 'open' || (x.op === 'archive' && b.state === 'archived'), 'Эта ветка закрыта', 409)
  const prev = head(b)
  let v: Revision
  if (x.op === 'archive') {
    b.state = b.state === 'open' ? 'archived' : 'open'
    v = revision(
      prev.graph,
      b.state === 'open' ? 'Ветка открыта' : 'Ветка в архиве',
      prev.questions,
      b.base,
    )
  } else if (x.op === 'patch') {
    const item = find(prev.graph, x.item)
    return apply(
      p,
      { op: 'save', branch: x.branch, items: [{ ...item, ...x.fields }], remove: [], note: x.note },
      a,
    )
  } else if (x.op === 'save') {
    const ids = [...x.items.map((n) => n.id), ...x.remove]
    ensure(new Set(ids).size === ids.length, 'Элемент изменён дважды в одном наборе')
    const nodes = new Map(prev.graph.map((n) => [n.id, n]))
    for (const k of x.remove) ensure(nodes.delete(k), 'Элемент для удаления не найден')
    for (const item of x.items) {
      const prior = b.versions.flatMap((v) => v.graph).find((i) => i.id === item.id)
      ensure(!prior || prior.kind === item.kind, 'Тип элемента нельзя изменить')
      nodes.set(item.id, item)
    }
    const graph = graphSchema.parse([...nodes.values()])
    if (equal(graph, prev.graph)) return b.id
    v = revision(
      graph,
      x.note,
      prev.questions.map((q) => {
        if (!q.answer || !ids.includes(q.item)) return q
        const { answer, answeredBy, ...rest } = q
        return rest
      }),
      b.base,
    )
  } else if (x.op === 'question') {
    find(prev.graph, x.item)
    v = revision(
      prev.graph,
      'Вопрос владельцу',
      [...prev.questions, { id: uid(), item: x.item, author: actor, body: x.body }],
      b.base,
    )
  } else if (x.op === 'answer') {
    personal(a)
    const q = find(prev.questions, x.question)
    ensure(!q.answer, 'На вопрос уже ответили')
    v = revision(
      prev.graph,
      'Ответ владельца',
      prev.questions.map((t) => (t === q ? { ...t, answer: x.answer, answeredBy: actor } : t)),
      b.base,
    )
  } else {
    ensure(b.base !== base, 'Основа уже актуальна')
    const graph = merge(releaseGraph(p, b.base), [releaseGraph(p), prev.graph])
    v = revision(
      graph,
      'Обновлена основа до R' + base,
      prev.questions.map(({ answer, answeredBy, ...rest }) => rest),
    )
    b.base = base
  }
  b.versions.push(v)
  for (const c of p.candidates) if (!c.published && c.refs.some((r) => r.id === b.id)) c.stale = true
  return done(b.id, b.name + ' · v' + b.versions.length + ' · ' + v.note)
}

export function ready(p: Project, c: Candidate) {
  ensure(
    fresh(c) && c.base === p.releases.length && c.issues.length === 0,
    'Кандидат не готов или устарел',
    409,
  )
  ensure(
    c.refs.every((r) => exact(p, r).state === 'open') && checks(p, c.refs, c.graph).length === 0,
    'Нужна новая проверка',
    409,
  )
}
export function publish(p: Project, c: Candidate, a: Agent, intent: string, time: number) {
  personal(a)
  ready(p, c)
  const num = p.releases.length + 1
  c.published = num
  for (const b of p.branches) if (c.refs.some((r) => r.id === b.id)) b.state = 'released'
  for (const other of p.candidates) if (!other.published) other.stale = true
  const r: Release = { num, candidate: c.id, time, owner: a.name, intent, mode: 'spec' }
  p.releases.push(r)
  logEvent(p, a.name, 'Выпущен R' + num + ' · RC-' + c.num + ' · Только спецификация')
  return r
}
