// Where each part of a scheme goes. Every scheme of every executor is arranged by the same
// rules: a group runs from top to bottom in the order in which its nodes were sent. Links that
// skip a node or go back have lanes on the left, and links to other groups end on the right.
import type { Scheme, SchemeLink, SchemeNode } from '../src/progress.ts'

export type Box = { node: SchemeNode; row: number; x: number; y: number; w: number; h: number }
export type Line = { d: string; hot: boolean; arrow?: string }
// `right` is where a label ends. Without it the label begins at x.
export type Label = { x: number; y: number; text: string; hot: boolean; right?: true }
export type Exit = {
  to: SchemeNode
  // It leads to the beginning of another group, so the group says more than the node.
  whole: boolean
  hot: boolean
  x: number
  y: number
  w: number
  // Below its node, with x as the middle. Otherwise to the right of it, with y as the middle.
  below: boolean
}
export type Drawing = { height: number; boxes: Box[]; lines: Line[]; labels: Label[]; exits: Exit[] }

export const nameOf = ({ kind, title, who }: SchemeNode) =>
  // A person or an agent does what the title says. A program is named below it.
  who && (kind === 'agent' || kind === 'person') ? { name: who, does: title } : { name: title }

const arrowAt = (x: number, y: number, dx: number, dy: number) =>
  `M${x} ${y}l${-7 * dx - 4 * dy} ${-7 * dy - 4 * dx}l${8 * dy} ${8 * dx}z`
// How many lines a text takes in a width, by the usual width of a letter.
function linesOf(text: string, width: number, letter = 7) {
  let lines = 1
  let at = 0
  for (const word of text.split(/[ \u00ad]/)) {
    // A word that is longer than a line is broken.
    const own = Math.max(1, Math.ceil((word.length * letter) / width))
    if (at && (at + 1 + word.length) * letter > width) {
      lines += own
      at = word.length
    } else {
      lines += own - 1
      at += (at && 1) + word.length
    }
  }
  return lines
}
function heightOf(node: SchemeNode, w: number) {
  if (node.kind === 'condition') {
    // The text has only the middle of the shape.
    const lines = linesOf(node.title, w * 0.74)
    return [60, 62, 76, 96, 114, 132][lines] ?? 132 + (lines - 5) * 24
  }
  const { name, does } = nameOf(node)
  // A name is bold, and Cyrillic letters are wide.
  const named = linesOf(name, w - 24, 7.8)
  if (node.kind === 'end') return 20 + 16 * named
  return 29 + 17 * named + (does ? 16 * linesOf(does, w - 24) : 0)
}

// An executor chooses the names of its links, so one can be called like something that every
// object has.
export const timesOf = (taken: Record<string, number>) => (id: string) =>
  Object.hasOwn(taken, id) ? taken[id] : 0

export function arrange(
  { nodes, links }: Pick<Scheme, 'nodes' | 'links'>,
  taken: Record<string, number>,
  group: string,
  width: number,
): Drawing {
  const boxes: Box[] = []
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const ends = (id: string) =>
    JSON.stringify([
      links.filter((l) => l.to === id).map((l) => l.from),
      links.filter((l) => l.from === id).map((l) => l.to),
    ])
  // Neighbours with the same links before and after them stand side by side.
  const rows: Box[][] = []
  for (const node of nodes) {
    if (node.group !== group) continue
    const last = rows.at(-1)
    const beside =
      last &&
      last.length < 3 &&
      node.kind !== 'condition' &&
      last[0].node.kind !== 'condition' &&
      ends(last[0].node.id) === ends(node.id)
    const box = { node, row: beside ? rows.length - 1 : rows.length, x: 0, y: 0, w: 0, h: 0 }
    boxes.push(box)
    if (beside) last.push(box)
    else rows.push([box])
  }
  const by = new Map(boxes.map((b) => [b.node.id, b]))
  const own = links.filter((l) => by.has(l.from))
  const inside = own.filter((l) => by.has(l.to))
  const times = timesOf(taken)
  const hot = (l: SchemeLink) => !!l.back && !!times(l.id)
  const down = (l: SchemeLink) => by.get(l.to)!.row - by.get(l.from)!.row === 1
  const side = inside.filter((l) => !down(l))
  // Every goal has a lane. Lanes that do not meet share one place.
  const lanes: { a: number; b: number }[][] = []
  const trunks = [...new Set(side.map((l) => l.to))]
    .map((id) => {
      const into = side.filter((l) => l.to === id)
      const at = [id, ...into.map((l) => l.from)].map((k) => by.get(k)!.row)
      return { id, into, a: Math.min(...at), b: Math.max(...at) }
    })
    .sort((p, q) => p.b - p.a - q.b + q.a)
    .map((t) => {
      const free = lanes.findIndex((others) => others.every((o) => o.b < t.a || o.a > t.b))
      const lane = free < 0 ? lanes.push([]) - 1 : free
      lanes[lane].push(t)
      return { ...t, lane }
    })
  const pad = side.some(hot) ? 12 : 0
  // Many lanes come closer together instead of taking the place of the nodes.
  const gap = Math.min(10, (width * 0.25) / Math.max(1, lanes.length))
  const left = trunks.length ? 34 + pad + gap * lanes.length : 16
  const right = own.some((l) => !by.has(l.to)) ? (width < 340 ? 108 : 118) : 16
  const one = Math.max(90, Math.min(210, width - left - right))
  const middle = left + (width - left - right) / 2

  const free = (b: Box) => !inside.some((l) => l.from === b.node.id && down(l))
  const exitsOf = (b: Box) =>
    own
      .filter((l) => l.from === b.node.id && !by.has(l.to))
      .sort((p, q) => Number(!!p.back) - Number(!!q.back))
  const lefts = (b: Box) => side.filter((l) => l.from === b.node.id)
  let y = 6
  for (const row of rows) {
    const n = row.length
    const w = n > 1 ? Math.min(150, (width - left - 10 - 10 * (n - 1)) / n) : one
    const center = n > 1 ? (left + width - 10) / 2 : middle
    const from = center - (w * n + 10 * (n - 1)) / 2
    const h = Math.max(...row.map((b) => heightOf(b.node, w)))
    // Exits beside a node begin above its middle, and the way to it is not always long enough.
    const above = row.map((b) => (free(b) ? 0 : (exitsOf(b).length - 1) * 34 + 24 - h / 2))
    y += Math.max(0, ...above.map((a) => a - (row === rows[0] ? 6 : 20)))
    row.forEach((b, i) => Object.assign(b, { x: from + i * (w + 10), y, w, h }))
    y += h + 28
    if (row === rows.at(-1) || !free(row[0])) continue
    // Exits below a node need a place of their own.
    y += 48 * Math.max(0, exitsOf(row[0]).length - 1)
    if (exitsOf(row[0]).length < 2 && lefts(row[0]).length > 1) y += 22
  }
  let height = Math.max(0, y - 28)
  const drawing: Drawing = { height, boxes, lines: [], labels: [], exits: [] }
  const cx = (b: Box) => b.x + b.w / 2
  const cy = (b: Box) => b.y + b.h / 2
  const label = (x: number, y: number, l: SchemeLink, right?: true) => {
    const text = [l.word, hot(l) && '×' + times(l.id)].filter(Boolean).join(' ')
    if (text) drawing.labels.push({ x, y, text, hot: hot(l), ...(right && { right }) })
  }
  for (const l of inside.filter(down)) {
    const [a, b] = [by.get(l.from)!, by.get(l.to)!]
    const [from, m] = [a.y + a.h, (a.y + a.h + b.y) / 2]
    drawing.lines.push({
      d: `M${cx(a)} ${from}C${cx(a)} ${m} ${cx(b)} ${m} ${cx(b)} ${b.y - 5}`,
      hot: hot(l),
      arrow: arrowAt(cx(b), b.y, 0, 1),
    })
    label(Math.max(cx(a), cx(b)) + 5, from + 4, l)
  }
  for (const t of trunks) {
    const b = by.get(t.id)!
    const x = left - 30 - pad - t.lane * gap
    const top = b.node.kind === 'condition'
    const round = b.node.kind === 'person' || b.node.kind === 'end'
    const goal = top ? b.y - 9 : round ? cy(b) : b.y + Math.min(16, b.h / 2)
    for (const l of t.into) {
      const a = by.get(l.from)!
      // Of two links to the left one leaves from below.
      const low = free(a) && lefts(a).length > 1 && lefts(a).at(-1) === l
      const met = inside.some((k) => k.to === a.node.id && !down(k))
      const from = low ? a.y + a.h + 16 : a.node.kind === 'condition' || !met ? cy(a) : a.y + a.h - 12
      const turn = from > goal ? -1 : 1
      if (low) height = Math.max(height, from + 8)
      const start = low
        ? `M${cx(a)} ${a.y + a.h}V${from - 7}Q${cx(a)} ${from} ${cx(a) - 7} ${from}`
        : `M${a.x} ${from}`
      const lane = `H${x + 7}Q${x} ${from} ${x} ${from + turn * 7}V${goal - turn * 7}Q${x} ${goal} ${x + 7} ${goal}`
      const end = top ? `H${cx(b) - 22}Q${cx(b) - 14} ${goal} ${cx(b) - 10} ${b.y + 3}` : `H${b.x - 5}`
      drawing.lines.push({
        d: start + lane + end,
        hot: hot(l),
        arrow: top ? `M${cx(b) - 9} ${b.y + 7}l-6 -5l7 -2z` : arrowAt(b.x, goal, 1, 0),
      })
      if (low) label(cx(a) + 5, a.y + a.h + 1, l)
      else label(a.x + (a.node.kind === 'condition' ? 6 : -4), from - 17, l, true)
    }
  }
  const first = new Map<string, string>()
  for (const n of nodes) if (!first.has(n.group)) first.set(n.group, n.id)
  for (const b of boxes) {
    const out = exitsOf(b)
    const last = b.row === rows.length - 1
    out.forEach((l, i) => {
      const to = byId.get(l.to)!
      const exit = { to, whole: first.get(to.group) === to.id, hot: hot(l) }
      // One goes to the right, where it does not cross the way down. The others go below.
      const right = out.length === 1 ? !(free(b) && last) : i === out.length - 1
      const before = b.y + b.h + 48 * i
      if (free(b) && !right) {
        drawing.lines.push({
          d: `M${cx(b)} ${b.y + b.h}V${before + 19}`,
          hot: exit.hot,
          arrow: arrowAt(cx(b), before + 24, 0, 1),
        })
        label(cx(b) + 5, before + 2, l)
        drawing.exits.push({ ...exit, x: cx(b), y: before + 24, w: one, below: true })
        height = Math.max(height, before + 62)
      } else {
        const at = b.x + b.w
        // Beside a node there is a place for each of them, one under the other.
        const beside = right ? 0 : i + 1 - out.length
        const from = cy(b) + beside * 34
        drawing.lines.push({
          d: beside ? `M${at - 8} ${from}h25` : `M${at} ${from}h17`,
          hot: exit.hot,
          arrow: arrowAt(at + 22, from, 1, 0),
        })
        label(at - 2, from - 17, l)
        drawing.exits.push({ ...exit, x: at + 22, y: from, w: width - at - 25, below: false })
      }
    })
  }
  return { ...drawing, height }
}
