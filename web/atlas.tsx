import { msg } from './i18n.ts'
import { useState, useMemo, useRef, useEffect, useLayoutEffect } from 'react'
import { Focus, Minus, Plus, Scan, ArrowRight } from 'lucide-react'
import { type Graph } from '../src/graph.ts'
import { labels } from './terms.ts'
import { atlas, type Dot } from '../src/atlas.ts'
import './atlas.css'

type Plan = ReturnType<typeof atlas>
type Camera = { x: number; y: number; k: number }
const middle = (plan: Plan) => ({ x: plan.width / 2, y: plan.height / 2, k: 1 })

function Links({ plan, faded }: { plan: Plan; faded?: boolean }) {
  return (
    <g stroke="#6179a9" fill="none" opacity={faded ? 0.38 : 1} strokeWidth={1.2} pointerEvents="none">
      <path d={plan.external} strokeOpacity={0.048} />
      <path d={plan.internal} strokeOpacity={0.28} />
    </g>
  )
}
export function Preview({ graph }: { graph: Graph }) {
  const plan = useMemo(() => atlas(graph), [graph])
  return (
    <svg aria-hidden viewBox={'0 0 ' + plan.width + ' ' + plan.height}>
      <Links plan={plan} />
      {[...plan.dots.values()].map((d) => (
        <circle
          key={d.item.id}
          cx={d.x}
          cy={d.y}
          r={d.item === d.area.root ? 16 : 7.5}
          fill={d.area.color}
        />
      ))}
    </svg>
  )
}
const shorten = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + '…')

export function Atlas({
  graph,
  selected,
  pick,
}: {
  graph: Graph
  selected?: string
  pick: (id: string) => void
}) {
  const box = useRef<SVGSVGElement>(null)
  const [size, resize] = useState({ w: 1000, h: 650 })
  const plan = useMemo(() => atlas(graph, size.w < 550), [graph, size.w < 550])
  const [view, set] = useState(() => middle(plan))
  const [hint, hover] = useState<Dot>()
  const drag = useRef<{ x: number; y: number; view: Camera; moved: boolean } | undefined>(undefined)
  const active = plan.dots.get(selected ?? '')
  const fit = Math.min(size.w / plan.width, size.h / plan.height)
  const scale = fit * view.k
  const px = (x: number) => (x - view.x) * scale + size.w / 2
  const py = (y: number) => (y - view.y) * scale + size.h / 2
  const center = (d: { x: number; y: number }) =>
    set({ x: d.x, y: d.y, k: Math.max(1, Math.min(14, Math.min(size.w / 285, size.h / 236) / fit)) })
  const zoom = (factor: number, dx = 0, dy = 0) =>
    set((prev) => {
      const k = Math.min(Math.max(prev.k * factor, 1), Math.max(16, 6 / fit))
      const delta = (1 / prev.k - 1 / k) / fit
      return k === 1 ? middle(plan) : { x: prev.x + dx * delta, y: prev.y + dy * delta, k }
    })
  useLayoutEffect(() => {
    const el = box.current!
    const observer = new ResizeObserver(() => resize({ w: el.clientWidth || 1, h: el.clientHeight || 1 }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    set(middle(plan))
    hover(undefined)
  }, [plan])
  useEffect(() => {
    if (
      active &&
      view.k > 1 &&
      (px(active.x) < 15 || px(active.x) > size.w - 15 || py(active.y) < 15 || py(active.y) > size.h - 15)
    )
      set({ ...view, x: active.x, y: active.y })
  }, [selected])
  useEffect(() => {
    const el = box.current!
    function wheel(e: WheelEvent) {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoom(
        Math.exp(-Math.max(-200, Math.min(200, e.deltaY)) * 0.0025),
        e.clientX - r.left - r.width / 2,
        e.clientY - r.top - r.height / 2,
      )
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [fit, plan])
  const focus = hint ?? active
  const linked = focus ? plan.edges.filter((e) => e.a === focus || e.b === focus) : []
  const adjacent = new Set(linked.flatMap((e) => [e.a, e.b]))
  function activate(d: Dot) {
    if (drag.current?.moved) return
    hover(undefined)
    pick(d.item.id)
  }
  const overview = view.k < 1.7
  return (
    <div className="atlas">
      <svg
        className="atlasScene"
        ref={box}
        aria-label={msg('Project map')}
        tabIndex={0}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, view, moved: false }
        }}
        onPointerMove={(e) => {
          const p = drag.current
          if (!p || !e.buttons) return
          const dx = e.clientX - p.x,
            dy = e.clientY - p.y
          if (Math.hypot(dx, dy) < 4 && !p.moved) return
          e.currentTarget.setPointerCapture(e.pointerId)
          p.moved = true
          hover(undefined)
          set({ ...view, x: p.view.x - dx / scale, y: p.view.y - dy / scale })
        }}
        onPointerLeave={() => hover(undefined)}
        onKeyDown={(e) => {
          if (e.key === 'Home') set(middle(plan))
          if (e.key === '+' || e.key === '=') zoom(1.3)
          if (e.key === '-') zoom(1 / 1.3)
        }}
      >
        <g transform={'translate(' + px(0) + ' ' + py(0) + ') scale(' + scale + ')'}>
          <Links plan={plan} faded={!!focus} />
          {linked.map(({ a, path }, i) => (
            <path
              key={i}
              d={path}
              fill="none"
              stroke={a === focus ? '#4f46df' : '#08897e'}
              opacity={0.85}
              strokeWidth={1.65}
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          ))}
          {[...plan.dots.values()].map((d) => {
            const chosen = d === active
            const key = d.item === d.area.root
            const highlight = adjacent.has(d) || chosen || hint === d
            const r = key ? 8.5 : chosen ? 7 : highlight ? 5.8 : 4.75
            const code = scale > 1.7 && d.item.id.length <= 5
            return (
              <g
                key={d.item.id}
                data-node={d.item.id}
                aria-label={d.item.title}
                aria-current={chosen || undefined}
                transform={'translate(' + d.x + ' ' + d.y + ')'}
                className="atlasPoint"
                onPointerEnter={(e) => {
                  if (!e.buttons && e.pointerType === 'mouse') hover(d)
                }}
                onPointerLeave={() => hover(undefined)}
                onClick={() => activate(d)}
                onDoubleClick={() => center(d)}
              >
                {chosen && (
                  <circle
                    r={r + 5}
                    fill="white"
                    stroke="#202744"
                    strokeWidth={2.5}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                <circle
                  r={r}
                  fill={d.area.color}
                  stroke="white"
                  strokeWidth={1.25}
                  opacity={!focus || highlight || key ? 1 : 0.55}
                />
                {code && (
                  <text
                    fill="white"
                    y={1.5}
                    fontSize={d.item.id.length > 3 ? 3 : 4.1}
                    fontWeight={700}
                    textAnchor="middle"
                  >
                    {d.item.id}
                  </text>
                )}
                <circle r={Math.max(7, r)} fill="transparent" />
                {scale >= 4.4 && (
                  <text
                    y={8.5}
                    textAnchor="middle"
                    fontSize={2.3}
                    stroke="white"
                    strokeWidth={0.9}
                    paintOrder="stroke"
                    fontWeight={600}
                    fill="#213252"
                  >
                    {shorten(d.item.title, 12)}
                  </text>
                )}
              </g>
            )
          })}
        </g>
        {plan.groups.map(({ area, x, y }, i) => {
          const w = Math.min((plan.spacing - 20) * scale, 238),
            font = Math.min(13, Math.max(10.5, scale * 14))
          const selectedArea = active?.area === area
          const max = Math.max(3, Math.floor((w - 48) / (0.61 * font)))
          const split = area.name.lastIndexOf(' ', max)
          const lines =
            area.name.length > max && split > 0
              ? [area.name.slice(0, split), shorten(area.name.slice(split + 1), max)]
              : [shorten(area.name, max)]
          return (
            <g
              key={i}
              className="atlasLabel"
              role="button"
              tabIndex={0}
              aria-label={msg('Zoom in ·') + ' ' + area.name}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  center({ x, y })
                }
              }}
              onClick={() => {
                if (!drag.current?.moved) center({ x, y })
              }}
              transform={'translate(' + px(x) + ' ' + py(y - 103) + ')'}
            >
              <title>
                {area.name} · {area.items.length}
              </title>
              <rect
                x={-w / 2}
                width={w}
                y={-14}
                height={28}
                rx={9}
                fill={selectedArea ? area.color : 'white'}
                stroke={selectedArea ? area.color : '#dce2f1'}
              />
              <circle cx={-w / 2 + 12} r="4" fill={selectedArea ? 'white' : area.color} />
              <text
                fontSize={font}
                x={-w / 2 + 22}
                y="4"
                fill={selectedArea ? 'white' : '#212e4b'}
                fontWeight={620}
              >
                {lines.map((line, i) => (
                  <tspan key={i} x={-w / 2 + 22} y={lines.length === 1 ? 4 : i ? 10 : -2}>
                    {line}
                  </tspan>
                ))}
              </text>
              <text
                x={w / 2 - 8}
                y="4"
                fontSize={font - 1}
                fill={selectedArea ? 'white' : '#51627d'}
                textAnchor="end"
              >
                {area.items.length}
              </text>
            </g>
          )
        })}
      </svg>
      {active && !hint && (
        <div className="atlasLegend">
          <span>{msg('Incoming')}</span>
          <span>{msg('Outgoing')}</span>
        </div>
      )}
      {hint && (
        <div
          className="atlasHint"
          style={{
            left: Math.max(6, Math.min(size.w - 234, px(hint.x) + 12)),
            top: Math.max(4, Math.min(size.h - 95, py(hint.y) - 52)),
          }}
        >
          <small>
            {labels[hint.item.kind]} · {shorten(hint.item.id, 20)}
          </small>
          {shorten(hint.item.title, 64)}
        </div>
      )}
      <div className="atlasBar">
        <div className="mapNote">
          {active ? (
            <button onClick={() => pick(active.item.id)}>
              <i style={{ background: active.area.color }} />
              {active.area.name} <ArrowRight /> <b>{active.item.title}</b>
            </button>
          ) : overview ? (
            msg('Select a name to zoom in on an area. Select a point to read the item.')
          ) : (
            msg('Drag to move the map or scroll to zoom.')
          )}
        </div>
        <div className="atlasZoom">
          {active && (
            <button
              title={msg('Show selected item')}
              aria-label={msg('Show selected item')}
              onClick={() => center(active)}
            >
              <Focus />
            </button>
          )}
          <button aria-label={msg('Zoom out')} disabled={view.k <= 1} onClick={() => zoom(1 / 1.35)}>
            <Minus />
          </button>
          <span>{Math.round(view.k * 100)}%</span>
          <button aria-label={msg('Zoom in')} onClick={() => zoom(1.35)}>
            <Plus />
          </button>
          <button onClick={() => set(middle(plan))}>
            <Scan />
            {msg('Whole project')}{' '}
          </button>
        </div>
      </div>
    </div>
  )
}
