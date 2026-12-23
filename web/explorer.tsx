import { useLayoutEffect, useRef, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Boxes,
  ChevronRight,
  Database,
  GitFork,
  Layers,
  Network,
  Users,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { dependants, explore, type Explorer, type Link } from '../src/explorer.ts'
import { type Graph, type Item } from '../src/graph.ts'
import { labels, relations } from './terms.ts'
import { msg, type Message } from './i18n.ts'
import './explorer.css'

const views = {
  architecture: [Boxes, 'Architecture'],
  processes: [Workflow, 'Processes'],
  participants: [Users, 'Participants'],
  data: [Database, 'Data'],
  dependencies: [GitFork, 'Dependencies'],
  graph: [Network, 'Full graph'],
} as const satisfies Record<string, readonly [LucideIcon, Message]>
export type Lens = keyof typeof views
const keys = Object.keys(views) as Lens[]
export function requestedLens() {
  const params = new URLSearchParams(location.hash.slice(1))
  return params.get('view') === 'map' ? keys.find((key) => params.get('lens') === key) : undefined
}

export function MapTabs({ value, change }: { value: Lens; change: (key: Lens) => void }) {
  const Icon = views[value][0]
  return (
    <div className="mapTabs">
      <div role="group" aria-label={msg('Map view')}>
        {keys.map((k) => {
          const [Glyph, name] = views[k]
          return (
            <button key={k} onClick={() => change(k)} aria-pressed={value === k}>
              <Glyph />
              {msg(name)}
            </button>
          )
        })}
      </div>
      <label>
        <Icon />
        <select
          aria-label={msg('Map view')}
          value={value}
          onChange={(e) => change(e.target.value as Lens)}
        >
          {keys.map((k) => (
            <option value={k} key={k}>
              {msg(views[k][1])}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
type Props = { v: Explorer; selected?: string; pick: (id: string) => void }
function Open({ n, pick, children }: { n: Item; pick: Props['pick']; children?: ReactNode }) {
  return (
    <button type="button" className="viewOpen" onClick={() => pick(n.id)}>
      {children ?? n.title}
      <ArrowUpRight />
    </button>
  )
}
function Choose({
  list,
  value,
  set,
  label,
}: {
  list: Graph
  value: string
  set: (id: string) => void
  label: string
}) {
  return (
    <select aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
      {list.map((n) => (
        <option value={n.id} key={n.id}>
          {n.title} · {n.id}
        </option>
      ))}
    </select>
  )
}
function Nothing() {
  return <p className="lensEmpty">{msg('No matching items in this version.')}</p>
}

type Line = { d: string; x: number; y: number }
// The same ordered transfers are used at both widths. Measure the actual
// buttons after wrapping, including when the inspector changes the map width.
function ModuleFlow({ children, captions }: { children: ReactNode; captions: string[] }) {
  const root = useRef<HTMLDivElement>(null)
  const [lines, setLines] = useState<Line[]>([])
  useLayoutEffect(() => {
    const net = root.current!
    const blocks = Array.from(net.querySelectorAll('button'))
    function layout() {
      const b = net.getBoundingClientRect()
      const nodes = blocks.map((el) => {
        const r = el.getBoundingClientRect(),
          x = r.left - b.left,
          y = r.top - b.top
        return {
          x,
          y,
          right: x + r.width,
          bottom: y + r.height,
          cx: x + r.width / 2,
          cy: y + r.height / 2,
        }
      })
      const [start, center, end, ...others] = nodes
      if (!b.width) return
      if (center.y > start.y) {
        const x = center.x - 5
        const first = {
          d:
            'M' +
            (start.x - 3) +
            ' ' +
            start.cy +
            'H18q-10 0 -10 10V' +
            (center.cy - 20) +
            'q0 10 10 10H' +
            x,
          x: x / 2 + 3,
          y: center.cy - 18,
        }
        const outputs = nodes.slice(2).map((target, i) => {
          const y = target.cy
          const d = i
            ? 'M8 ' + y + 'H' + x
            : 'M' + (center.x - 3) + ' ' + (center.cy + 10) + 'H18q-10 0 -10 10V' + nodes.at(-1)!.cy
          return { d: i ? d : d + 'M8 ' + y + 'H' + x, x: x / 2 + 3, y: y - 8 }
        })
        setLines([first, ...outputs])
        return
      }
      const across = (a: typeof start, z: typeof end) => ({
        d: 'M' + (a.right + 4) + ' ' + a.cy + 'H' + (z.x - 5),
        x: (a.right + z.x) / 2,
        y: a.cy - 8,
      })
      const vertical = others.map((target) => {
        const dir = Math.sign(target.cx - center.cx)
        const x = center.cx + dir * 32
        const y = center.bottom + 36
        const d = 'M' + x + ' ' + (center.bottom + 4)
        if (!dir)
          return { d: d + 'V' + (y + 4) + 'M' + x + ' ' + (y + 28) + 'V' + (target.y - 5), x, y: y + 20 }
        return {
          d:
            d +
            'V' +
            (y - 10) +
            'q0 10 ' +
            dir * 10 +
            ' 10H' +
            (target.cx - dir * 10) +
            'q' +
            dir * 10 +
            ' 0 ' +
            dir * 10 +
            ' 10V' +
            (target.y - 5),
          x: (x + target.cx) / 2,
          y: y - 8,
        }
      })
      setLines([across(start, center), across(center, end), ...vertical])
    }
    const observer = new ResizeObserver(layout)
    observer.observe(net)
    blocks.forEach((el) => observer.observe(el))
    layout()
    return () => observer.disconnect()
  }, [captions.length])
  return (
    <div ref={root} className={'mapFlow count' + (captions.length - 1)}>
      <svg width="100%" height="100%" aria-hidden="true">
        <defs>
          <marker
            id="mapArrow"
            markerWidth="10"
            markerHeight="10"
            refX="8"
            refY="5"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            <path
              d="M2 1L8 5 2 9"
              fill="none"
              stroke="#7388b3"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </marker>
        </defs>
        {lines.map((l, i) => (
          <g key={i}>
            <path d={l.d} fill="none" stroke="#859ac2" strokeWidth={1.4} markerEnd="url(#mapArrow)" />
            <text
              x={l.x}
              y={l.y}
              textAnchor="middle"
              fill="#4d6284"
              stroke="#f8faff"
              paintOrder="stroke"
              strokeWidth={4}
            >
              {captions[i]}
            </text>
          </g>
        ))}
      </svg>
      {children}
    </div>
  )
}

function Architecture({ v, selected, pick }: Props) {
  const { platform, product, hub, transfers, ungrouped } = v
  const current = selected && v.owner(selected)
  const inputs = transfers.filter((t) => t.target === hub && product.includes(t.source))
  const outputs = transfers.filter((t) => t.source === hub && product.includes(t.target))
  const main = [inputs[0]?.source, hub, ...outputs.map((t) => t.target)].filter(Boolean)
  const diagram =
    !!hub &&
    inputs.length === 1 &&
    outputs.length >= 1 &&
    outputs.length <= 4 &&
    new Set(main).size === main.length &&
    [...inputs, ...outputs].every((t, i) => (t.label ?? '').length <= (i < 2 ? 11 : 14)) &&
    main.every((n) => n.title.length <= 34)
  const drawn = new Set(diagram ? [...inputs, ...outputs] : [])
  const extra = transfers.filter((t) => !drawn.has(t))
  const rest = diagram ? product.filter((m) => !main.includes(m)) : product
  const open = v.roots.find((n) => n === current) ?? hub
  function block(n: Item, feature = false) {
    const group = v.groups?.find((g) => g.root === n)
    const Glyph = n === hub && diagram ? Workflow : n.module?.layer === 'platform' ? Layers : Boxes
    return (
      <button
        type="button"
        key={n.id}
        className={'mapBlock' + (feature ? ' feature' : '')}
        data-module={n.id}
        aria-pressed={n === current}
        onClick={() => pick(n.id)}
        style={
          {
            '--tone': n.module?.layer === 'platform' ? '#0a8878' : (group?.color ?? '#5260dc'),
          } as CSSProperties
        }
      >
        <Glyph />
        <span>
          <strong>{n.title}</strong>
          <small>{n.module?.summary ?? n.text.slice(0, 160)}</small>
        </span>
      </button>
    )
  }
  const caption = (l: Explorer['transfers'][number]) => l.label ?? relations.uses
  const section = (title: string, list: Graph) =>
    list.length ? (
      <section>
        <h3>{title}</h3>
        <div className="moduleList">{list.map((n) => block(n))}</div>
      </section>
    ) : null
  return (
    <div className="blueprint">
      {diagram && (
        <section>
          <h3>{msg('Requests and events')}</h3>
          <ModuleFlow captions={[caption(inputs[0]), ...outputs.map(caption)]}>
            {block(inputs[0].source)}
            {block(hub!, true)}
            {outputs.map((t) => block(t.target))}
          </ModuleFlow>
          <div className="visuallyHidden">
            {[...inputs, ...outputs]
              .map((t) => t.source.title + ' → ' + caption(t) + ' → ' + t.target.title)
              .join('. ')}
          </div>
        </section>
      )}
      {section(diagram ? msg('More modules') : msg('Product modules'), rest)}
      {section(msg('Platform modules'), platform)}
      {section(v.roots.length ? msg('Domains without a module') : msg('Areas'), ungrouped)}
      {!v.roots.length &&
        !ungrouped.length &&
        section(
          msg('Goals'),
          v.graph.filter((n) => n.kind === 'goal'),
        )}
      {!v.roots.length && !ungrouped.length && !v.graph.some((n) => n.kind === 'goal') && <Nothing />}
      {extra.length > 0 && (
        <section>
          <h3>{msg('Module links')}</h3>
          {extra.map((x, i) => (
            <div key={i} className="transfer">
              <Open n={x.source} pick={pick} />
              <span>
                {caption(x)} <ArrowRight />
              </span>
              <Open n={x.target} pick={pick} />
            </div>
          ))}
        </section>
      )}
      {open && (
        <div className="mapEvidence">
          <div className="spread wrap">
            <Open n={open} pick={pick} />
            <small>{open.id}</small>
          </div>
          <div className="moduleTags">
            <small>{msg('Areas')}</small>
            {v.outgoing
              .get(open.id)
              ?.filter((x) => x.edge.type === 'contains' && x.node.kind === 'domain')
              .map(({ node }) => (
                <Open n={node} pick={pick} key={node.id}>
                  {node.title}
                </Open>
              ))}
          </div>
        </div>
      )}
      {v.decisions.length > 0 && (
        <section>
          <h3>{msg('Project decisions')}</h3>
          <div className="projectDecisions">
            {v.decisions.map((n) => (
              <Open key={n.id} n={n} pick={pick} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function Connections({
  v,
  rows,
  pick,
  heading,
}: {
  v: Explorer
  rows: Link[]
  pick: Props['pick']
  heading: string
}) {
  const [limit, more] = useState(32)
  if (!rows.length) return null
  return (
    <div className="connectionSet">
      <h3>
        {heading} · {rows.length}
      </h3>
      {rows.slice(0, limit).map(({ node, edge }, i) => (
        <button key={i} className="factRow" onClick={() => pick(node.id)}>
          <span>
            {node.title}
            {edge.label && <small>{edge.label}</small>}
          </span>
          <small>{v.owner(node.id)?.title ?? labels[node.kind]}</small>
          <ChevronRight />
        </button>
      ))}
      {rows.length > limit && (
        <button className="subtle" onClick={() => more(limit + 32)}>
          {msg('Show more')}
        </button>
      )}
    </div>
  )
}
function Directory({ v, selected, pick, people }: { people: boolean } & Props) {
  const list = people ? v.participants : v.records
  const [choice, set] = useState('')
  const current = list.find((n) => n.id === choice) ?? list.find((n) => n.id === selected) ?? list[0]
  if (!current) return <Nothing />
  const map: [Message, Link[]][] = people
    ? [
        ['Performs', v.outgoing.get(current.id)!.filter((x) => x.edge.type === 'acts')],
        ['Observes', v.outgoing.get(current.id)!.filter((x) => x.edge.type === 'observes')],
        [
          'Available screens',
          (v.incoming.get(current.id) ?? []).filter((x) => x.edge.type === 'visibleTo'),
        ],
        ['Sends', (v.incoming.get(current.id) ?? []).filter((x) => x.edge.type === 'sender')],
        ['Receives', (v.incoming.get(current.id) ?? []).filter((x) => x.edge.type === 'recipient')],
      ]
    : [
        ['Writes', (v.incoming.get(current.id) ?? []).filter((x) => x.edge.type === 'changes')],
        ['Reads', (v.incoming.get(current.id) ?? []).filter((x) => x.edge.type === 'reads')],
        ['Shown on', (v.incoming.get(current.id) ?? []).filter((x) => x.edge.type === 'shows')],
        ['Applied rules', v.outgoing.get(current.id)!.filter((x) => x.edge.type === 'applies')],
        ['Used in', (v.incoming.get(current.id) ?? []).filter((x) => x.edge.type === 'uses')],
      ]
  return (
    <>
      <div className="lensSelect">
        <Choose
          list={list}
          set={set}
          value={current.id}
          label={people ? msg('Participants') : msg('Data')}
        />
        <Open n={current} pick={pick}>
          {msg('Open item')}
        </Open>
      </div>
      <small>
        {people
          ? msg('Participation describes the product. It grants no access.')
          : msg('Read and write links come from the selected specification.')}
      </small>
      {!map.some(([, rows]) => rows.length) && <Nothing />}
      {map.map(([heading, rows]) => (
        <Connections key={current.id + heading} {...{ v, rows, pick }} heading={msg(heading)} />
      ))}
    </>
  )
}
function Processes({ v, pick, selected }: Props) {
  const { routes, processes } = v
  const [key, set] = useState('')
  const initial =
    routes.find((r) => r.example.id === selected)?.key ??
    processes.find((p) => p.id === selected)?.id ??
    routes[0]?.key ??
    processes[0]?.id
  const value = routes.some((r) => r.key === key) || processes.some((p) => p.id === key) ? key : initial
  const route = routes.find((r) => r.key === value)
  const subject = route?.example ?? v.index.get(value)
  if (!subject) return <Nothing />
  const steps = route
    ? route.steps
    : v.outgoing
        .get(subject.id)!
        .flatMap(({ node, edge }) => (edge.type === 'contains' && node.kind === 'step' ? [node] : []))
  return (
    <>
      <div className="lensSelect">
        <select
          value={value}
          onChange={(e) => set(e.target.value)}
          aria-label={msg('Process or scenario')}
        >
          {!!routes.length && (
            <optgroup label={msg('Scenario paths')}>
              {routes.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.choice.label} · {r.example.title}
                </option>
              ))}
            </optgroup>
          )}
          {!!processes.length && (
            <optgroup label={msg('Processes')}>
              {processes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} · {p.id}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <Open n={subject} pick={pick}>
          {msg('Open item')}
        </Open>
      </div>
      {route && steps ? (
        <div className="routeEnd">
          <strong>{route.choice.label}</strong>
          <p>{route.choice.outcome}</p>
          {v.index.has(route.choice.source) && <Open n={v.index.get(route.choice.source)!} pick={pick} />}
        </div>
      ) : (
        <small>
          {route
            ? msg('This path has missing steps or transitions.')
            : msg('Only explicit transitions are shown. Steps can branch or repeat.')}
        </small>
      )}
      <div className={route ? 'stepSequence' : 'stepList'}>
        {steps?.map((n, i) => {
          const owner = v.owner(n.id)
          const actors = (v.incoming.get(n.id) ?? []).filter((x) => x.edge.type === 'acts')
          const next = v.outgoing.get(n.id)!.filter((x) => x.edge.type === 'next')
          const caption = route && subject.links.find((l) => l.type === 'uses' && l.to === n.id)?.label
          return (
            <div className="stepEntry" key={i}>
              <button
                className="factRow"
                data-step={n.id}
                onClick={() => pick(n.id)}
                aria-pressed={selected === n.id}
              >
                {route && <span className="sequencePoint">{i + 1}</span>}
                <span>
                  {caption ?? n.title}
                  <small>{actors.map((x) => x.node.title).join(' · ')}</small>
                </span>
                <small>
                  {owner?.title} · {n.id}
                </small>
                <ChevronRight />
              </button>
              {!route && next.length > 0 && (
                <div className="outcomes">
                  {next.map(({ node, edge }) => (
                    <button
                      key={node.id}
                      onClick={() => (node.kind === 'process' ? set(node.id) : pick(node.id))}
                    >
                      <ArrowRight />
                      {edge.label ? edge.label + ' · ' : ''}
                      {node.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}
function Dependencies({ v, pick, selected }: Props) {
  const [choice, set] = useState('')
  const current =
    v.index.get(choice) ||
    v.index.get(selected ?? '') ||
    v.graph.find((n) => n.kind === 'rule') ||
    v.graph[0]
  const reverse = useMemo(() => dependants(v, current.id), [v, current])
  const [limit, more] = useState(20)
  const outgoing = v.outgoing.get(current.id)!
  const refs = (v.incoming.get(current.id) ?? []).filter((x) => x.edge.type === 'ref')
  const direct = [...reverse.values()].filter((x) => x.hops === 1).length
  return (
    <>
      <div className="lensSelect">
        <Choose
          list={v.graph}
          label={msg('Change to explore')}
          value={current.id}
          set={(id) => {
            set(id)
            more(20)
          }}
        />
        <Open n={current} pick={pick}>
          {msg('Open item')}
        </Open>
      </div>
      <h3>
        {msg('Potential impact')} · {reverse.size}
      </h3>
      <small>
        {msg('Direct')} · {direct}　{msg('Indirect')} · {reverse.size - direct}　
        {msg('References are excluded.')}
      </small>
      <div className="impactList">
        {[...reverse].slice(0, limit).map(([id, info]) => {
          const n = v.index.get(id)!
          const path = [id]
          while (reverse.has(path.at(-1)!)) path.push(reverse.get(path.at(-1)!)!.via)
          return (
            <details key={id}>
              <summary>
                {n.title}
                <small>
                  {relations[info.edge.type]} · {info.hops}
                </small>
              </summary>
              <div className="impactPath">
                {path.map((k) => (
                  <span key={k}>
                    <Open n={v.index.get(k)!} pick={pick} />
                    {reverse.has(k) && (
                      <small>
                        {relations[reverse.get(k)!.edge.type]} <ArrowRight />
                      </small>
                    )}
                  </span>
                ))}
              </div>
            </details>
          )
        })}
      </div>
      {reverse.size > limit && (
        <button className="subtle" onClick={() => more(limit + 30)}>
          {msg('Show more')}
        </button>
      )}
      {Object.entries(relations).map(([type, name]) => (
        <Connections
          key={type}
          v={v}
          pick={pick}
          heading={name}
          rows={outgoing.filter((x) => x.edge.type === type)}
        />
      ))}
      <Connections v={v} pick={pick} heading={msg('Mentions')} rows={refs} />
    </>
  )
}

export function MapReader({
  graph,
  lens,
  selected,
  pick,
}: {
  graph: Graph
  lens: Lens
  selected?: string
  pick: Props['pick']
}) {
  const v = useMemo(() => explore(graph), [graph])
  const props = { v, selected, pick }
  return (
    <div className="explorePage scroll" key={lens}>
      <div className="lensBody">
        {lens === 'architecture' ? (
          <Architecture {...props} />
        ) : lens === 'processes' ? (
          <Processes {...props} />
        ) : lens === 'dependencies' ? (
          <Dependencies {...props} />
        ) : (
          <Directory {...props} people={lens === 'participants'} />
        )}
      </div>
    </div>
  )
}
