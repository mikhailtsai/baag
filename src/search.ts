import { labels, type Graph, type Item, type Kind } from './graph.ts'
import { labels as russian } from './russian.ts'

const normalize = (s: string) => s.toLocaleLowerCase('ru').replaceAll('ё', 'е')
const sources = (n: Item) => [n.source, ...(n.notes ?? []).map((x) => x.source)].filter(Boolean)
// The items that name this source, for example a file of the code.
export function from(g: Graph, source: string) {
  const part = normalize(source.trim())
  return g.filter((n) => sources(n).some((s) => normalize(s).includes(part)))
}
const content = (n: Item) => [
  n.module?.summary,
  ...n.links.flatMap((l) => (l.label ? [l.label] : [])),
  ...(n.choices ?? []).map((c) => c.label + ' ' + c.outcome),
  n.context,
  n.text,
  ...(n.notes ?? []).map((x) => x.title + ' ' + x.text),
  ...sources(n),
]
export function lookup(g: Graph, q: string, kind: Kind | '') {
  const terms = normalize(q.trim()).split(/\s+/u)
  return g
    .map((n) => {
      if (kind && n.kind !== kind) return { n, score: 0 }
      if (!q.trim()) return { n, score: 1 }
      const title = normalize(n.title + ' ' + n.id)
      const text = normalize([title, labels[n.kind], russian[n.kind], n.kind, ...content(n)].join(' '))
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

// For a search without a result: the items that have at least half of its words,
// also with another ending. The best first.
export function near(g: Graph, q: string, kind: Kind | '') {
  const words = [...new Set(normalize(q).match(/[\p{L}\p{N}]{3,}/gu) ?? [])]
  const stems = words.map((w) => (w.length > 4 ? w.slice(0, Math.max(4, Math.ceil(w.length * 0.7))) : w))
  if (!stems.length) return []
  return g
    .flatMap((n) => {
      if (kind && n.kind !== kind) return []
      const title = normalize(n.title + ' ' + n.id)
      const text = normalize(content(n).join(' '))
      const named = stems.filter((s) => title.includes(s)).length
      const inside = stems.filter((s) => title.includes(s) || text.includes(s))
      // The name of a kind alone says too little.
      const names = normalize([labels[n.kind], russian[n.kind], n.kind].join(' '))
      const found = inside.length && stems.filter((s) => inside.includes(s) || names.includes(s)).length
      return found && found * 2 >= stems.length ? [{ n, score: found + named / (stems.length + 1) }] : []
    })
    .sort((a, b) => b.score - a.score)
    .map((r) => r.n)
}
