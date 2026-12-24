import { areasOf } from '../atlas.ts'
import * as graphNames from '../graph.ts'
import * as russian from '../russian.ts'
import type { Graph, Item } from '../graph.ts'

// 1 has no shared context. 2 adds it. 3 also leaves planned items out.
export type ScopeVersion = 1 | 2 | 3
type Brief = { area: string; items: string[]; context?: string[] }

// Project actors, decisions and module headings provide reference material.
// Only a domain (or a real unassigned requirement) creates a unit of work.
export function scopeOf(graph: Graph, name: string, language: string, version: ScopeVersion) {
  const { areas, owner } = areasOf(graph)
  const planned = new Set(version >= 3 ? graph.filter((n) => n.later).map((n) => n.id) : [])
  const domains = new Set(areas.flatMap((a) => (a.root ? [a.root.id] : [])))
  const hasDomains = domains.size > 0
  const shared = new Map<string, Item>()
  if (version >= 2 && hasDomains)
    for (const n of graph)
      if (
        !planned.has(n.id) &&
        !owner.get(n.id)?.root &&
        (n.kind === 'actor' ||
          n.kind === 'decision' ||
          (n.kind === 'context' && n.links.some((l) => l.type === 'contains' && domains.has(l.to))))
      )
        shared.set(n.id, n)

  const briefs: Brief[] = []
  const owned = new Map<string, number>()
  const rows = graph.some((n) => n.kind === 'domain' || n.context)
    ? areas
    : [{ name, items: graph, root: undefined, generic: undefined }]
  for (const row of rows) {
    const items = row.items.filter((n) => !shared.has(n.id) && !planned.has(n.id)).map((n) => n.id)
    if (!items.length) continue
    let area = row.name
    // Plans signed before version 3 stored Russian names of generic groups.
    const names = version < 3 || language === 'ru' ? russian.labels : graphNames.labels
    if (row.generic)
      area =
        row.generic !== 'shared'
          ? names[row.generic]
          : version < 3 || language === 'ru'
            ? 'Общие элементы'
            : 'Shared items'
    // Preserve the exact legacy display value in signed plans, including
    // projects without domains that used the old fallback as a context name.
    if (version === 1 && row.generic === 'shared' && language !== 'ru')
      area = 'Shared items'
    if (version >= 2 && !row.root && hasDomains)
      area = language === 'ru' ? 'Требования без области' : 'Unassigned requirements'
    for (const id of items) owned.set(id, briefs.length)
    briefs.push({ area, items })
  }

  const contexts = briefs.map(() => new Set<string>())
  function attach(subject: string, ref: string) {
    const i = owned.get(subject)
    if (i !== undefined && shared.has(ref)) contexts[i].add(ref)
  }
  if (shared.size) {
    for (const n of graph)
      for (const l of n.links) {
        attach(n.id, l.to)
        attach(l.to, n.id)
      }
    // A decision describing the whole module also applies to its own domains.
    // Never transitively expand through actors, arbitrary refs or other domains.
    for (const n of shared.values())
      if (n.kind === 'decision')
        for (const l of n.links)
          if (l.type === 'contains' && shared.get(l.to)?.kind === 'context')
            for (const child of shared.get(l.to)!.links)
              if (child.type === 'contains') attach(child.to, n.id)
    contexts.forEach((c, i) => {
      if (c.size) briefs[i].context = [...c]
    })
  }
  return { briefs, owned, shared, planned }
}
