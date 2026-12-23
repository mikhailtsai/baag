import { msg } from './i18n.ts'
import { useState, useMemo, useRef, useEffect, useLayoutEffect } from 'react'
import { Focus, Minus, Plus, Scan, Network, ChevronDown, Layers } from 'lucide-react'
import { type Graph } from '../src/graph.ts'
import { labels } from './terms.ts'
import { atlas, type Dot } from '../src/atlas.ts'
import './atlas.css'

type Plan = ReturnType<typeof atlas>
type Camera = { x: number; y: number; k: number }
type Layer = 'overview' | 'all' | 'focus'
const middle = (plan: Plan) => ({ x: plan.width / 2, y: plan.height / 2, k: 1 })
const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(value, hi))
const shorten = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + '…')

function Links({
  plan,
  layer = 'overview',
  focused,
  zoom = 1,
}: {
  plan: Plan
  layer?: Layer
  focused?: boolean
  zoom?: number
}) {
  if (layer === 'focus' || (layer === 'overview' && focused)) return null
  const all = layer === 'all'
  return (
    <g
      className="atlasLinks"
      stroke="#6179a9"
      fill="none"
      opacity={focused ? 0.42 : 1}
      pointerEvents="none"
    >
      <path
        d={all ? plan.external : plan.overview.areas}
        strokeOpacity={all ? 0.12 : 0.21 * clamp(2 - zoom, 0, 1)}
        strokeWidth={0.85}
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={all ? plan.internal : plan.overview.local}
        strokeOpacity={all ? 0.3 : 0.49}
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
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

// The SVG fills the entire map, including the space behind the floating controls.
// Only fitting and centering use the smaller unobstructed rectangle.
function useFrame() {
  const box = useRef<SVGSVGElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const [frame, resize] = useState({ width: 1000, height: 650, bottom: 70 })
  useLayoutEffect(() => {
    const el = box.current!,
      footer = bar.current!
    function measure() {
      const next = {
        width: el.clientWidth,
        height: el.clientHeight,
        bottom: footer.offsetHeight,
      }
      resize((prev) =>
        prev.width === next.width && prev.height === next.height && prev.bottom === next.bottom
          ? prev
          : next,
      )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    observer.observe(footer)
    measure()
    return () => observer.disconnect()
  }, [])
  const { width, height, bottom } = frame
  const w = Math.max(1, width - 24),
    h = Math.max(1, height - bottom)
  return { box, bar, w, h, width, height, cx: width / 2, cy: h / 2 }
}

type Marker = { dot: Dot; x: number; y: number; r: number; lit: boolean; title?: string }
// Place names in screen pixels, giving priority to the selection and its neighbors.
// A name must clear both the other labels and every visible point.
function placeNames(
  markers: Marker[],
  focus: Dot | undefined,
  scale: number,
  width: number,
  height: number,
) {
  const visible = markers.filter(
    (m) => m.x >= -120 && m.x <= width + 120 && m.y >= -50 && m.y <= height + 50,
  )
  const occupied = visible.map(({ x, y, r }) => ({ x, y, dx: r + 2, dy: r + 2 }))
  const priority = (m: Marker) => (m.dot === focus ? 2 : m.lit ? 1 : 0)
  for (const m of visible.sort((a, b) => priority(b) - priority(a))) {
    const x = m.x,
      y = m.y + m.r + 10
    if (x < 18 || y < 7 || x > width - 18 || y > height - 7) continue
    const room = Math.min(100, x - 3, width - x - 3, scale * 12)
    for (let n = Math.floor(room / 3.6); n >= 6; n -= 3) {
      const title = shorten(m.dot.item.title, n)
      const dx = title.length * 3.6 + 3
      if (
        occupied.some(
          (other) => Math.abs(x - other.x) < dx + other.dx && Math.abs(y - other.y) < 8 + other.dy,
        )
      )
        continue
      occupied.push({ x, y, dx, dy: 8 })
      m.title = title
      break
    }
  }
}

export function Atlas({
  graph,
  selected,
  pick,
}: {
  graph: Graph
  selected?: string
  pick: (id: string) => void
}) {
  const { box, bar, w, h, width, height, cx, cy } = useFrame()
  const [byGroup, setByGroup] = useState(true)
  const plan = useMemo(() => atlas(graph, { w, h }, byGroup), [graph, w, h, byGroup])
  const [view, set] = useState(() => middle(plan))
  const [layer, setLayer] = useState<Layer>('overview')
  const [hint, hover] = useState<Dot>()
  const drag = useRef<{ x: number; y: number; view: Camera; moved: boolean } | undefined>(undefined)
  const active = plan.dots.get(selected ?? '')
  const fit = Math.min(w / plan.width, h / plan.height)
  const scale = fit * view.k
  const px = (x: number) => (x - view.x) * scale + cx
  const py = (y: number) => (y - view.y) * scale + cy
  const limit = Math.max(4, 8 / fit)
  function bounded(view: Camera) {
    if (view.k <= 1) return middle(plan)
    return { ...view, x: clamp(view.x, 0, plan.width), y: clamp(view.y, 0, plan.height) }
  }
  const center = (d: { x: number; y: number }) => {
    hover(undefined)
    set({ x: d.x, y: d.y, k: clamp(Math.min(w / 248, h / 214) / fit, 1, limit) })
  }
  function reset() {
    set(middle(plan))
    hover(undefined)
    if (active) pick('')
  }
  function zoom(factor: number, dx = 0, dy = 0) {
    hover(undefined)
    set((prev) => {
      const k = clamp(prev.k * factor, 1, limit)
      const delta = (1 / prev.k - 1 / k) / fit
      return bounded({ x: prev.x + dx * delta, y: prev.y + dy * delta, k })
    })
  }
  useLayoutEffect(() => {
    set((prev) =>
      active && prev.k > 1 ? { x: active.x, y: active.y, k: Math.min(prev.k, limit) } : middle(plan),
    )
    hover(undefined)
    drag.current = undefined
  }, [plan])
  useEffect(() => {
    if (
      active &&
      view.k > 1 &&
      (Math.abs(px(active.x) - cx) > w / 2 - 22 || Math.abs(py(active.y) - cy) > h / 2 - 22)
    )
      set({ ...view, x: active.x, y: active.y })
  }, [selected])
  useEffect(() => {
    const el = box.current!
    function wheel(e: WheelEvent) {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoom(
        Math.exp(-clamp(e.deltaY, -200, 200) * 0.0025),
        e.clientX - r.left - cx,
        e.clientY - r.top - cy,
      )
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [fit, plan, cx, cy])

  const focus = active ?? hint
  const linked = focus ? plan.edges.filter((e) => e.a === focus || e.b === focus) : []
  const adjacent = new Set(linked.flatMap((e) => [e.a, e.b]))
  const markers: Marker[] = [...plan.dots.values()].map((dot) => {
    const lit = adjacent.has(dot) || dot === active || dot === hint
    const root = dot.item === dot.area.root
    const r = root
      ? clamp(8.6 * scale, 4, 21)
      : clamp((lit ? 5.8 : 4.7) * scale, lit ? 3.5 : 1.8, lit ? 18 : 17)
    return { dot, x: px(dot.x), y: py(dot.y), r, lit }
  })
  if (scale >= 2.8) placeNames(markers, focus, scale, width, height)
  return (
    <div className="atlas">
      <svg
        className="atlasScene"
        ref={box}
        aria-label={msg('Project map')}
        aria-description={msg('Drag to move the map or scroll to zoom.')}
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
          set(bounded({ ...p.view, x: p.view.x - dx / scale, y: p.view.y - dy / scale }))
        }}
        onPointerCancel={() => (drag.current = undefined)}
        onPointerLeave={() => hover(undefined)}
        onClick={(e) => {
          if (e.target === e.currentTarget && !drag.current?.moved && active) pick('')
        }}
        onKeyDown={(e) => {
          if (e.key === 'Home') reset()
          if (e.key === '+' || e.key === '=') zoom(1.3)
          if (e.key === '-') zoom(1 / 1.3)
        }}
      >
        <g transform={'translate(' + px(0) + ' ' + py(0) + ') scale(' + scale + ')'}>
          <Links plan={plan} layer={layer} focused={!!focus} zoom={view.k} />
          {linked.map(({ a, path }, i) => (
            <path
              key={i}
              className="atlasDirect"
              d={path}
              fill="none"
              stroke={a === focus ? '#4f46df' : '#08897e'}
              opacity={linked.length > 24 ? 0.6 : 0.9}
              strokeWidth={1.35}
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          ))}
        </g>
        {markers.map(({ dot: d, x, y, r, lit, title }) => {
          const chosen = d === active
          const codeSize = Math.min(12, (r * 2.36) / Math.max(2, d.item.id.length))
          return (
            <g
              key={d.item.id}
              data-node={d.item.id}
              aria-label={d.item.title}
              aria-current={chosen || undefined}
              transform={'translate(' + x + ' ' + y + ')'}
              className="atlasPoint"
              onPointerEnter={(e) => {
                if (!e.buttons && e.pointerType === 'mouse') hover(d)
              }}
              onPointerLeave={() => hover(undefined)}
              onClick={() => {
                if (!drag.current?.moved) {
                  hover(undefined)
                  pick(d.item.id)
                }
              }}
              onDoubleClick={() => center(d)}
            >
              {chosen && <circle r={r + 3} fill="white" stroke="#202744" strokeWidth={1.8} />}
              <circle
                r={r}
                fill={d.area.color}
                stroke="white"
                strokeWidth={Math.min(1.65, r * 0.24)}
                opacity={!focus || lit ? 1 : 0.44}
              />
              {r >= 10 && codeSize >= 8 && (
                <text
                  fill="white"
                  y={codeSize * 0.35}
                  fontSize={codeSize}
                  fontWeight={700}
                  textAnchor="middle"
                >
                  {d.item.id}
                </text>
              )}
              <circle r={Math.max(Math.min(8, 8.5 * scale), r)} fill="transparent" />
              {title && (
                <text
                  className="atlasName"
                  y={r + 14}
                  textAnchor="middle"
                  fontSize={11}
                  stroke="white"
                  strokeWidth={3}
                  strokeLinejoin="round"
                  paintOrder="stroke"
                  fontWeight={600}
                  fill="#213252"
                  pointerEvents="none"
                >
                  {title}
                </text>
              )}
            </g>
          )
        })}
        {plan.groups.map(({ area, x, y, labelY }, i) => {
          const name = area.bucket
            ? {
                actor: msg('Participants'),
                decision: msg('Project decisions'),
                context: msg('Modules'),
                other: msg('Unassigned items'),
              }[area.bucket]
            : area.generic
              ? area.generic === 'shared'
                ? msg('Shared items')
                : labels[area.generic]
              : area.name
          const w = Math.min((plan.spacing - 16) * scale, 238),
            font = clamp(scale * 14, 10.5, 13)
          const shrink = Math.min(1, (plan.header * scale) / 32, w / 82)
          const selectedArea = active?.area === area
          const max = Math.max(3, Math.floor((w - 48) / (0.61 * font)))
          const split = name.lastIndexOf(' ', max)
          const lines =
            name.length > max && split > 0
              ? [name.slice(0, split), shorten(name.slice(split + 1), max)]
              : [shorten(name, max)]
          return (
            <g
              key={i}
              className="atlasLabel"
              role="button"
              tabIndex={0}
              aria-label={msg('Zoom in ·') + ' ' + name}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  center({ x, y })
                }
              }}
              onClick={() => {
                if (!drag.current?.moved) center({ x, y })
              }}
              transform={'translate(' + px(x) + ' ' + py(labelY) + ') scale(' + shrink + ')'}
            >
              <title>
                {name} · {area.items.length}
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
      {hint && (
        <div
          className="atlasHint"
          style={{
            left: clamp(px(hint.x) + 18, 6, width - 234),
            top: clamp(py(hint.y) - 64, 4, height - 108),
          }}
        >
          <small>
            {labels[hint.item.kind]} · {shorten(hint.item.id, 20)}
          </small>
          {shorten(hint.item.title, 72)}
        </div>
      )}
      <div className={'atlasBar' + (plan.hasGroups ? ' grouped' : '')} ref={bar}>
        {plan.hasGroups && (
          <div className="atlasLayers">
            <Layers />
            <select
              aria-label={msg('Map level')}
              value={byGroup ? 'groups' : 'areas'}
              onChange={(e) => setByGroup(e.target.value === 'groups')}
            >
              <option value="groups">{msg('Area groups')}</option>
              <option value="areas">{msg('Areas')}</option>
            </select>
            <ChevronDown />
          </div>
        )}
        <div className="atlasLayers">
          <Network />
          <select
            aria-label={msg('Link display')}
            value={layer}
            onChange={(e) => setLayer(e.target.value as Layer)}
          >
            <option value="overview">{msg('Link overview')}</option>
            <option value="all">{msg('All links')}</option>
            <option value="focus">{msg('Direct links')}</option>
          </select>
          <ChevronDown />
        </div>
        {focus ? (
          <div className="atlasLegend">
            <span>
              {msg('Incoming')} {linked.filter((e) => e.b === focus).length}
            </span>
            <span>
              {msg('Outgoing')} {linked.filter((e) => e.a === focus).length}
            </span>
          </div>
        ) : view.k < 1.7 ? (
          <div className="mapNote">
            {layer === 'focus'
              ? msg('Select a point to see its links.')
              : msg('Select an area name to zoom in or a point to see its links.')}
          </div>
        ) : null}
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
          <button aria-label={msg('Zoom in')} disabled={view.k >= limit} onClick={() => zoom(1.35)}>
            <Plus />
          </button>
          <button aria-label={msg('Whole project')} title={msg('Whole project')} onClick={reset}>
            <Scan />
            <b>{msg('Whole project')}</b>
          </button>
        </div>
      </div>
    </div>
  )
}
