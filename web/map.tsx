import { msg } from './i18n.ts'
import { Atlas } from './atlas.tsx'
import { largeGraph } from './library.tsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Minus, Plus, Scan, Focus } from 'lucide-react'
import { type Graph } from '../src/graph.ts'
import { relations } from './terms.ts'
import { Tag } from './ui.tsx'

type Point = { x: number; y: number }
const cardW = 175,
  cardH = 86
const places: Record<string, number[]> = {
  goal: [12, 396],
  client: [12, 36],
  desk: [12, 213],
  process: [247, 396],
  screen: [247, 36],
  step: [247, 213],
  balance: [483, 36],
  refund: [483, 274],
  boundary: [717, 182],
  late: [717, 367],
}
const compactPlaces: Record<string, number[]> = {
  goal: [212, 12],
  process: [212, 122],
  client: [12, 122],
  desk: [12, 232],
  step: [212, 232],
  screen: [12, 342],
  balance: [12, 452],
  refund: [212, 409],
  boundary: [12, 562],
  late: [212, 562],
}
function layout(g: Graph, compact: boolean) {
  const positions = compact ? compactPlaces : places
  const example = g.filter((n) => Object.hasOwn(places, n.id)).length >= 6
  const cols = compact ? 2 : Math.max(2, Math.ceil(Math.sqrt(g.length * 0.85)))
  let i = 0
  const nodes = g.map((n) => {
    const fixed = example && Object.hasOwn(places, n.id) ? positions[n.id] : null
    const p = fixed ?? [
      12 + 225 * (i % cols),
      12 + Math.floor(i / cols) * 145 + (example ? (compact ? 690 : 552) : 0),
    ]
    if (!fixed) i++
    return { n, x: p[0], y: p[1] }
  })
  const byId = new Map(nodes.map((p) => [p.n.id, p]))
  const edges = nodes.flatMap((a) =>
    a.n.links.flatMap((l) => {
      const b = byId.get(l.to)
      if (!b || b === a) return []
      const dx = b.x - a.x,
        dy = b.y - a.y
      const h = Math.abs(dx) >= Math.abs(dy) * (compact ? 1.2 : 0.8)
      const vx = h ? (Math.sign(dx) * cardW) / 2 : 0,
        vy = h ? 0 : (Math.sign(dy) * cardH) / 2
      const x = a.x + cardW / 2 + vx,
        y = a.y + cardH / 2 + vy
      const endX = b.x + cardW / 2 - vx,
        endY = b.y + cardH / 2 - vy
      const cx = (endX - x) * 0.53,
        cy = (endY - y) * 0.53
      const d = [
        'M',
        x,
        y,
        'C',
        h ? x + cx : x,
        h ? y : y + cy,
        h ? endX - cx : endX,
        h ? endY : endY - cy,
        endX,
        endY,
      ].join(' ')
      return [
        {
          a: a.n.id,
          b: b.n.id,
          d,
          x,
          y,
          endX,
          endY,
          label: a.n.title + ' · ' + relations[l.type] + ' · ' + b.n.title,
        },
      ]
    }),
  )
  return {
    nodes,
    edges,
    w: Math.max(...nodes.map((p) => p.x), 0) + cardW + 12,
    h: Math.max(...nodes.map((p) => p.y), 0) + cardH + 12,
  }
}
function Canvas({
  graph,
  selected,
  pick,
}: {
  graph: Graph
  selected?: string
  pick: (id: string) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<Point | null>(null)
  const [compact, narrow] = useState(false)
  const { nodes, edges, w, h } = useMemo(() => layout(graph, compact), [graph, compact])
  const [view, set] = useState({ x: 0, y: 0, k: 1 })
  const [fitScale, setFit] = useState(1)
  function fit() {
    if (!box.current) return
    const { clientWidth: width, clientHeight: height } = box.current!
    narrow(width < 580)
    const k = Math.min(1.32, Math.max(0.01, Math.min((width - 46) / w, (height - 132) / h)))
    setFit(k)
    set({ k, x: (width - w * k) / 2, y: (height - h * k) / 2 + 1 })
  }
  useEffect(() => {
    const ro = new ResizeObserver(fit)
    ro.observe(box.current!)
    fit()
    return () => ro.disconnect()
  }, [w, h])
  function zoom(k: number) {
    const { clientWidth: width, clientHeight: height } = box.current!
    set((v) => {
      const next = Math.max(Math.min(0.2, fitScale), Math.min(2.3, k))
      return {
        x: width / 2 - ((width / 2 - v.x) * next) / v.k,
        y: height / 2 - ((height / 2 - v.y) * next) / v.k,
        k: next,
      }
    })
  }
  const toCenter = (id?: string) => {
    const node = nodes.find((p) => p.n.id === id),
      el = box.current!
    if (!node) return
    const k = Math.max(1, view.k)
    set({
      x: el.clientWidth / 2 - (node.x + cardW / 2) * k,
      y: el.clientHeight / 2 - (node.y + cardH / 2) * k,
      k,
    })
  }
  return (
    <div
      className="canvas"
      ref={box}
      onPointerDown={(e) => {
        if ((e.target as Element).closest('button')) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX - view.x, y: e.clientY - view.y }
      }}
      onPointerMove={(e) => {
        if (drag.current) set({ ...view, x: e.clientX - drag.current.x, y: e.clientY - drag.current.y })
      }}
      onLostPointerCapture={() => (drag.current = null)}
      onPointerUp={() => (drag.current = null)}
    >
      <div
        className="scene"
        style={{
          width: w,
          height: h,
          transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.k + ')',
        }}
      >
        <svg width={w} height={h} className="edges" aria-hidden>
          <defs>
            {['#b5c1d2', '#5267e9'].map((fill, k) => (
              <marker
                key={k}
                id={'arrow' + k}
                viewBox="0 0 8 8"
                refX="8"
                refY="4"
                markerWidth="7"
                markerHeight="7"
                orient="auto"
              >
                <path d="M0 0L8 4L0 8Z" fill={fill} />
              </marker>
            ))}
          </defs>
          {edges.map((e, i) => {
            const active = e.a === selected || e.b === selected
            return (
              <g key={i}>
                <title>{e.label}</title>
                <path
                  d={e.d}
                  fill="none"
                  stroke={active ? '#5267e9' : '#b5c1d2'}
                  strokeWidth={(active ? 2 : 1.4) / Math.max(1, view.k)}
                  markerEnd={'url(#arrow' + Number(active) + ')'}
                />
                <circle
                  cx={e.x}
                  cy={e.y}
                  r="3.8"
                  stroke={active ? '#5267e9' : '#b5c1d2'}
                  fill="white"
                  strokeWidth="2"
                />
              </g>
            )
          })}
        </svg>
        {nodes.map(({ n, x, y }) => (
          <button
            type="button"
            className={'node ' + (n.id === selected ? 'selected' : '')}
            style={{ left: x, top: y, width: cardW, height: cardH }}
            key={n.id}
            title={n.title}
            aria-pressed={n.id === selected}
            onClick={() => pick(n.id)}
            onDoubleClick={() => toCenter(n.id)}
          >
            <Tag kind={n.kind} />
            <strong>{n.title}</strong>
          </button>
        ))}
      </div>
      <div className="zoom">
        <button aria-label={msg('Zoom out')} onClick={() => zoom(view.k / 1.2)}>
          <Minus />
        </button>
        <button onClick={() => zoom(fitScale)}>{Math.round(view.k * 100)}%</button>
        <button aria-label={msg('Zoom in')} onClick={() => zoom(view.k * 1.2)}>
          <Plus />
        </button>
        <button aria-label={msg('Fit to view')} onClick={fit}>
          <Scan />
        </button>
        <button aria-label={msg('Center')} disabled={!selected} onClick={() => toCenter(selected)}>
          <Focus />
        </button>
      </div>
    </div>
  )
}

export function GraphMap(props: { graph: Graph; selected?: string; pick: (id: string) => void }) {
  return largeGraph(props.graph) ? <Atlas {...props} /> : <Canvas {...props} />
}
