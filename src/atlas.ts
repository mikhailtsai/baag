import { labels, type Graph, type Item } from './graph.ts'

const palette = [
  '#5a65df',
  '#0c948b',
  '#a05aca',
  '#ce711f',
  '#3177cf',
  '#d35278',
  '#23855f',
  '#7657d4',
  '#1c8bb3',
  '#65748a',
]
export type Area = { root?: Item; name: string; color: string; items: Graph }

// Contexts are part of the specification. Grouping is a view, never an inferred edge.
export function areasOf(graph: Graph) {
  const byId = new Map(graph.map((n) => [n.id, n]))
  const areas: Area[] = []
  const byContext = new Map<string, Area>()
  const owner = new Map<string, Area>()
  function make(name: string, root?: Item) {
    const group: Area = { name, root, color: palette[areas.length % palette.length], items: [] }
    areas.push(group)
    return group
  }
  for (const root of graph.filter((n) => n.kind === 'domain')) {
    const area = make(root.title, root)
    owner.set(root.id, area)
    for (const l of root.links) {
      const child = byId.get(l.to)
      if (l.type !== 'contains' || !child || child.kind === 'domain') continue
      owner.set(child.id, area)
      if (child.kind === 'context') byContext.set(child.title, area)
    }
  }
  const domains = areas.length
  const other = new Map<string, Area>()
  for (const item of graph) {
    let area = owner.get(item.id) ?? byContext.get(item.context)
    if (!area) {
      const name = domains ? 'Общие элементы' : item.context || labels[item.kind]
      area = other.get(name) ?? make(name)
      other.set(name, area)
    }
    owner.set(item.id, area)
    area.items.push(item)
  }
  return { areas, owner }
}
export type Dot = { item: Item; area: Area; x: number; y: number }
export function atlas(graph: Graph, compact = false) {
  const { areas } = areasOf(graph)
  const size = areas.length
  const columns = compact ? Math.min(2, size) : Math.max(1, Math.ceil(Math.sqrt(size)))
  const rows = Math.ceil(size / (columns || 1))
  const spacing = compact ? 376 : 276
  const width = columns * spacing,
    height = rows * 221
  const dots = new Map<string, Dot>()
  const groups = areas.map((area, index) => {
    let row = 0,
      start = 0
    // Balance rows so an extra area is never alone at the bottom.
    while (row + 1 < rows && index >= Math.round(((row + 1) * size) / rows)) {
      row++
      start = Math.round((row * size) / rows)
    }
    const count = Math.round(((row + 1) * size) / rows) - start
    const x = width / 2 + (index - start - (count - 1) / 2) * spacing,
      y = row * 221 + 129
    const nodes = area.items.toSorted((a, b) => Number(b === area.root) - Number(a === area.root))
    const radius = Math.min(86, Math.max(35, Math.sqrt(nodes.length) * 13))
    nodes.forEach((item, i) => {
      const theta = i * 2.39996 + index
      const r = radius * Math.sqrt(i / nodes.length)
      dots.set(item.id, {
        item,
        area,
        x: Math.round(x + Math.cos(theta) * r * 1.15),
        y: Math.round(y + Math.sin(theta) * r),
      })
    })
    return { area, x, y }
  })
  const edges = [...dots.values()].flatMap((a) =>
    a.item.links.flatMap((link) => {
      const b = dots.get(link.to)
      if (!b) return []
      const cross = b.area !== a.area
      const path =
        a === b
          ? 'M' + a.x + ' ' + a.y + 'c-22 -19 22 -19 0 0'
          : 'M' + a.x + ' ' + a.y + 'L' + b.x + ' ' + b.y
      return [{ a, b, cross, path, link }]
    }),
  )
  const paths = (cross: boolean) =>
    edges
      .filter((e) => e.cross === cross)
      .map((e) => e.path)
      .join('')
  return { width, height, dots, groups, edges, spacing, internal: paths(false), external: paths(true) }
}
