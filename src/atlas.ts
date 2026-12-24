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
export type Area = {
  root?: Item
  name: string
  color: string
  items: Graph
  // The heading is a generic name, not a title or context from the specification.
  generic?: Item['kind'] | 'shared'
  bucket?: 'actor' | 'decision' | 'context' | 'other'
}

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
      const name = domains ? 'Shared items' : item.context || labels[item.kind]
      area = other.get(name)
      if (!area) {
        area = make(name)
        if (domains) area.generic = 'shared'
        else if (!item.context) area.generic = item.kind
      }
      other.set(name, area)
    }
    owner.set(item.id, area)
    area.items.push(item)
  }
  return { areas, owner }
}

// A context above domains gives readers a coarser view. Keep it separate
// from areasOf: execution plans and per-domain checks use the original areas.
export function areaGroups(graph: Graph, { areas, owner } = areasOf(graph)): Area[] | undefined {
  const domains = new Map(areas.filter((a) => a.root).map((a) => [a.root!.id, a]))
  const grouped = new Map<Area, Area>()
  const headings = new Set<Item>()
  const groups: Area[] = []
  for (const root of graph) {
    if (root.kind !== 'context' || owner.get(root.id)?.root) continue
    const children = root.links.flatMap((l) => {
      const area = l.type === 'contains' && domains.get(l.to)
      return area ? [area] : []
    })
    if (!children.length) continue
    const group = {
      root,
      name: root.title,
      color: palette[groups.length % palette.length],
      items: [root],
    }
    for (const child of children) {
      // Ambiguous membership must never duplicate or hide an item.
      if (grouped.has(child)) return
      grouped.set(child, group)
      for (const item of child.items) group.items.push(item)
    }
    headings.add(root)
    groups.push(group)
  }
  if (!groups.length) return
  for (const area of areas) {
    if (grouped.has(area)) continue
    const items = area.items.filter((n) => !headings.has(n))
    if (items.length) groups.push({ ...area, items, color: palette[groups.length % palette.length] })
  }
  return groups
}
export type Dot = { item: Item; area: Area; x: number; y: number }
type Space = { w: number; h: number }
type Edge = { a: Dot; b: Dot; path: string; cross: boolean }

// Reserve screen pixels for the headings before fitting the scalable part of each row.
function grid(count: number, space: Space) {
  const { w, h } = space
  const slot = (columns: number) => {
    const rows = Math.ceil(count / columns)
    const heading = Math.min(40, (h / rows) * 0.36)
    const scale = Math.min(w / (columns * 294), (h / rows - heading) / 188)
    return { columns, rows, scale, heading }
  }
  let best = slot(1)
  for (let n = 2; n <= Math.min(count, Math.floor(w / 138)); n++) {
    const next = slot(n)
    if (next.scale > best.scale * 1.035) best = next
  }
  const { columns, rows, scale, heading } = best
  const spacing = Math.min(560, w / columns / scale)
  const rowHeight = 188 + heading / scale
  return { columns, rows, spacing, rowHeight, header: heading / scale }
}

// A minimum spanning forest preserves each area's connected components. Short
// real links keep the overview legible. The complete directed edge list stays intact.
function overviewPaths(edges: Edge[], centers: Map<Area, { x: number; y: number; radius: number }>) {
  const parents = new Map<Dot, Dot>()
  function root(d: Dot) {
    while (parents.has(d)) {
      const parent = parents.get(d)!
      if (parents.has(parent)) parents.set(d, parents.get(parent)!)
      d = parent
    }
    return d
  }
  const length = ({ a, b }: Edge) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2
  const local = edges.filter((e) => !e.cross).sort((a, b) => length(a) - length(b))
  const tree = local.filter(({ a, b }) => {
    const u = root(a),
      v = root(b)
    if (u === v) return false
    parents.set(u, v)
    return true
  })
  // Each pair of areas gets one undirected connector. Aggregate links end
  // outside the clusters, never on a node that might imply a specific relation.
  const seen = new Set<string>()
  const paths: string[] = []
  for (const { a, b, cross } of edges) {
    if (!cross) continue
    const u = centers.get(a.area)!,
      v = centers.get(b.area)!
    const key = [u.x + ',' + u.y, v.x + ',' + v.y].sort().join(':')
    if (seen.has(key)) continue
    seen.add(key)
    const dx = v.x - u.x,
      dy = v.y - u.y,
      length = Math.hypot(dx, dy)
    const ux = dx / length,
      uy = dy / length
    const bend = Math.min(44, length * 0.12)
    paths.push(
      'M' +
        (u.x + ux * u.radius) +
        ' ' +
        (u.y + uy * u.radius) +
        ' Q' +
        ((u.x + v.x) / 2 - uy * bend) +
        ' ' +
        ((u.y + v.y) / 2 + ux * bend) +
        ' ' +
        (v.x - ux * v.radius) +
        ' ' +
        (v.y - uy * v.radius),
    )
  }
  return { local: tree.map((e) => e.path).join(''), areas: paths.join('') }
}
export function atlas(graph: Graph, space: Space = { w: 1104, h: 680 }, byGroup = true) {
  const layout = areasOf(graph)
  const grouped = areaGroups(graph, layout)
  // The full graph must keep even unattached nodes. When a project has a
  // module level, make the non-domain groups explicit in both projections.
  const areas: Area[] = !grouped
    ? layout.areas
    : (byGroup ? grouped : layout.areas).flatMap((area) => {
        if (area.root) return [area]
        const buckets = new Map<string, Area>()
        for (const item of area.items) {
          const bucket =
            item.kind === 'actor' || item.kind === 'decision' || item.kind === 'context'
              ? item.kind
              : 'other'
          if (!buckets.has(bucket))
            buckets.set(bucket, {
              bucket,
              name: bucket,
              color: palette[(layout.areas.length + buckets.size) % palette.length],
              items: [],
            })
          buckets.get(bucket)!.items.push(item)
        }
        return [...buckets.values()]
      })
  const size = areas.length
  const { rows, spacing, columns, rowHeight, header } = grid(Math.max(1, size), space)
  const width = columns * spacing,
    height = rows * rowHeight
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
      y = row * rowHeight + header + 94
    const nodes = area.items.toSorted((a, b) => Number(b === area.root) - Number(a === area.root))
    const radius = Math.min(86, Math.max(35, Math.sqrt(nodes.length) * 13))
    nodes.forEach((item, i) => {
      const theta = i * 2.39996 + index
      // Leave room for the larger root, even in a dense area.
      const inner = area.root ? 14 : 0
      const r = i ? Math.sqrt(inner ** 2 + ((radius ** 2 - inner ** 2) * i) / nodes.length) : 0
      dots.set(item.id, {
        item,
        area,
        x: Math.round(x + Math.cos(theta) * r * 1.15),
        y: Math.round(y + Math.sin(theta) * r),
      })
    })
    return { area, x, y, radius: radius * 1.12 + 6, labelY: row * rowHeight + header / 2 }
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
  const overview = overviewPaths(edges, new Map(groups.map((g) => [g.area, g])))
  return {
    width,
    height,
    dots,
    groups,
    hasGroups: !!grouped,
    edges,
    spacing,
    header,
    overview,
    internal: paths(false),
    external: paths(true),
  }
}
