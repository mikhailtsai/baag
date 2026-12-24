import { labels, type Graph, type Kind } from './graph.ts'
import { labels as russian } from './russian.ts'

const normalize = (s: string) => s.toLocaleLowerCase('ru').replaceAll('ё', 'е')
export function lookup(g: Graph, q: string, kind: Kind | '') {
  const terms = normalize(q.trim()).split(/\s+/u)
  return g
    .map((n) => {
      if (kind && n.kind !== kind) return { n, score: 0 }
      if (!q.trim()) return { n, score: 1 }
      const title = normalize(n.title + ' ' + n.id)
      const text = normalize(
        [
          title,
          labels[n.kind],
          russian[n.kind],
          n.kind,
          n.module?.summary,
          ...n.links.flatMap((l) => (l.label ? [l.label] : [])),
          ...(n.choices ?? []).map((c) => c.label + ' ' + c.outcome),
          n.context,
          n.text,
          ...(n.notes ?? []).map((x) => x.title + ' ' + x.text),
        ].join(' '),
      )
      const score =
        normalize(n.id) === normalize(q.trim())
          ? 4
          : terms.every((t) => title.includes(t))
            ? 3
            : terms.every((t) => text.includes(t))
              ? 1
              : 0
      return { n, score }
    })
    .filter((r) => r.score)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.n)
}
