import { useEffect, useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { Shown } from '../src/development.ts'
import { isOpen, type Run, type Scheme, type SchemeNode } from '../src/progress.ts'
import { when } from './api.ts'
import { msg, type Message } from './i18n.ts'
import { arrange, nameOf, timesOf } from './scheme-layout.ts'
import { Dialog, Rows } from './ui.tsx'
import './scheme.css'

const states: Record<Run['state'], Message> = {
  open: 'In work now',
  waiting: 'Waits',
  done: 'Done',
  failed: 'Failed',
  broken: 'Broken off',
}
const kinds: Record<SchemeNode['kind'], Message> = {
  agent: 'Agent',
  program: 'Program',
  person: 'Person',
  condition: 'Condition',
  end: 'End',
}
const lasted = (ms: number) => {
  const minutes = Math.floor(ms / 60000)
  if (minutes < 1) return Math.max(0, Math.floor(ms / 1000)) + ' ' + msg('s')
  if (minutes < 60) return minutes + ' ' + msg('min')
  return Math.floor(minutes / 60) + ' ' + msg('h') + ' ' + (minutes % 60) + ' ' + msg('min')
}
const spoken = (n: SchemeNode) => {
  const { name, does } = nameOf(n)
  return does ? name + ': ' + does : name
}
const latest = (runs: Run[]) => runs.toSorted((a, b) => b.began - a.began)

export function Runs({
  runs,
  scheme,
  now,
  alone,
}: {
  runs: Run[]
  scheme?: Scheme
  now: number
  // They all belong to one node, which is named above them.
  alone?: boolean
}) {
  const nodes = new Map(scheme?.nodes.map((n) => [n.id, n]))
  return (
    <div className="runs">
      <Rows items={latest(runs)}>
        {(r) => {
          const node = r.node && nodes.get(r.node)
          const name = alone ? undefined : node ? spoken(node) : r.who
          return (
            <div className={'run ' + r.state} key={r.run}>
              <div className="spread">
                <strong>{name ?? r.program ?? msg('Run')}</strong>
                <small>{msg(states[r.state])}</small>
              </div>
              {r.result && <p className="workText">{r.result}</p>}
              <small>
                {[
                  node && r.who !== node.who && r.who,
                  r.task && msg('task') + ' ' + r.task,
                  name && r.program,
                  when(r.began),
                  lasted((r.ended ?? now) - r.began),
                  r.tokens !== undefined && r.tokens.toLocaleString() + ' ' + msg('tokens'),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </div>
          )
        }}
      </Rows>
    </div>
  )
}

type Go = (to: { group: string; node?: string }) => void
const place = ({ group, node }: { group: string; node?: string }) =>
  node ? 'scheme-node-' + node : 'scheme-group-' + group

// One group. Its place on the page gives the width, and everything else follows from that.
function Part({
  group,
  shown,
  scheme,
  now,
  open,
  go,
}: {
  group: string
  scheme: Scheme
  shown: Shown
  now: number
  open: (node: string) => void
  go: Go
}) {
  const box = useRef<HTMLDivElement>(null)
  const [width, measure] = useState(0)
  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => measure(Math.floor(entry.contentRect.width)))
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  const drawing = width ? arrange(scheme, shown.taken, group, width) : undefined
  const titles = new Map(scheme.groups.map((g) => [g.id, g.title]))
  return (
    <div className="schemeMap" ref={box} style={{ height: drawing?.height }}>
      {drawing && (
        <>
          <svg width={width} height={drawing.height} aria-hidden="true">
            {/* What went back lies above the other lines. */}
            {drawing.lines
              .toSorted((a, b) => Number(a.hot) - Number(b.hot))
              .map((l, i) => (
                <g className={l.hot ? 'hot' : ''} key={i}>
                  <path d={l.d} />
                  {l.arrow && <path className="arrow" d={l.arrow} />}
                </g>
              ))}
            {drawing.boxes
              .filter((b) => b.node.kind === 'condition')
              .map(({ node, x, y, w, h }) => (
                <path
                  className="question"
                  key={node.id}
                  d={`M${x} ${y + h / 2}L${x + w / 2} ${y}L${x + w} ${y + h / 2}L${x + w / 2} ${y + h}z`}
                />
              ))}
          </svg>
          {drawing.labels.map((l, i) => (
            <span
              className={'schemeWord ' + (l.hot ? 'hot' : '')}
              key={i}
              style={{ top: l.y, ...(l.right ? { right: width - l.x } : { left: l.x }) }}
            >
              {l.text}
            </span>
          ))}
          {drawing.boxes.map(({ node, x, y, w, h }) => {
            const runs = shown.runs.filter((r) => r.node === node.id && isOpen(r))
            const run = runs.find((r) => r.state === 'open') ?? runs[0]
            const { name, does } = nameOf(node)
            const tasks = [...new Set(runs.flatMap((r) => r.task ?? []))]
            const below = run
              ? [
                  run.state === 'waiting' && msg('Waits'),
                  tasks.length > 0 && msg(tasks.length > 1 ? 'tasks' : 'task') + ' ' + tasks.join(', '),
                  runs.length === 1 && lasted(now - run.began),
                ]
                  .filter(Boolean)
                  .join(' · ')
              : !does && node.who
                ? node.who
                : node.uses && '↳ ' + titles.get(node.uses)
            return (
              <button
                type="button"
                key={node.id}
                id={place({ group, node: node.id })}
                className={['schemeNode', node.kind, run?.state, node.later && 'later']
                  .filter(Boolean)
                  .join(' ')}
                style={{ left: x, top: y, width: w, height: h }}
                onClick={() => open(node.id)}
              >
                <b>{name}</b>
                {does && <span>{does}</span>}
                {below && node.kind !== 'condition' && node.kind !== 'end' && <small>{below}</small>}
              </button>
            )
          })}
          {drawing.exits.map((e, i) => (
            <button
              type="button"
              key={i}
              className={'schemeExit ' + (e.below ? 'below ' : '') + (e.hot ? 'hot' : '')}
              style={{ left: e.x, top: e.y, maxWidth: e.w }}
              onClick={() => go({ group: e.to.group, ...(!e.whole && { node: e.to.id }) })}
            >
              {e.whole ? titles.get(e.to.group) : spoken(e.to)}
            </button>
          ))}
        </>
      )}
    </div>
  )
}

export function SchemeOfWork({ scheme, shown, now }: { scheme: Scheme; shown: Shown; now: number }) {
  // The scheme can change while a step is open, and one that is gone closes.
  const [chosen, open] = useState<string>()
  const node = scheme.nodes.find((n) => n.id === chosen)
  // Several nodes can refer to the same group, so it stands after the way of the work itself.
  const details = new Set(scheme.nodes.flatMap((n) => n.uses ?? []))
  const groups = scheme.groups
    .filter((g) => scheme.nodes.some((n) => n.group === g.id))
    .toSorted((a, b) => Number(details.has(a.id)) - Number(details.has(b.id)))
  const working = new Set(shown.runs.filter(isOpen).map((r) => r.node))
  const active = (group: string) => scheme.nodes.some((n) => n.group === group && working.has(n.id))
  // On a narrow page the parts stand one below the other. Only where the work is now is open.
  const [initially] = useState(() => {
    const all = groups.map((g) => g.id)
    const now = all.filter(active)
    return new Set(matchMedia('(max-width: 900px)').matches ? (now.length ? now : all.slice(0, 1)) : all)
  })
  const go: Go = (to) => {
    open(undefined)
    // The dialog has to be gone, or it takes the focus back.
    setTimeout(() => {
      const part = document.getElementById(place({ group: to.group })) as HTMLDetailsElement | null
      if (!part) return
      const drawn = part.open
      part.open = true
      const show = () => {
        const at = document.getElementById(place(to)) ?? part
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches
        at.scrollIntoView({ block: to.node ? 'center' : 'start', behavior: still ? 'auto' : 'smooth' })
        const focus = to.node ? at : part.querySelector('summary')
        focus?.focus({ preventScroll: true })
      }
      // A part that was closed gets its width and its drawing first.
      if (drawn) show()
      else setTimeout(show, 100)
    })
  }
  const later = scheme.nodes.some((n) => n.later)
  return (
    <section className="panel stack scheme">
      <h2>{msg('How the executor works')}</h2>
      <p>{msg('Open a step to read more about it and to see its runs.')}</p>
      {groups.length > 1 && (
        <nav className="flow wrap" aria-label={msg('Parts of the scheme')}>
          {groups.map((g) => (
            <button
              type="button"
              key={g.id}
              className={'schemeJump ' + (active(g.id) ? 'now' : '')}
              onClick={() => go({ group: g.id })}
            >
              {g.title}
            </button>
          ))}
        </nav>
      )}
      <div className="schemeGroups">
        {groups.map((g) => (
          <details
            className={'schemeGroup ' + (details.has(g.id) ? 'detail' : '')}
            key={g.id}
            id={place({ group: g.id })}
            open={initially.has(g.id)}
          >
            <summary>
              <h3>{g.title}</h3>
              {active(g.id) && <small>{msg('In work now')}</small>}
            </summary>
            <Part group={g.id} {...{ scheme, shown, now, open, go }} />
          </details>
        ))}
      </div>
      <div className="schemeKey">
        <span className="open">{msg('In work now')}</span>
        <span className="waiting">{msg('Waits')}</span>
        <span>{msg('Agent')}</span>
        <span className="program">{msg('Program')}</span>
        <span className="condition">{msg('Condition')}</span>
        {later && <span className="later">{msg('Not in use yet')}</span>}
        <span className="hot">{msg('×2: how often the work went back this way')}</span>
      </div>
      {node && <Details node={node} close={() => open(undefined)} {...{ scheme, shown, now, go }} />}
    </section>
  )
}

function Details({
  node,
  scheme,
  shown,
  now,
  close,
  go,
}: {
  node: SchemeNode
  scheme: Scheme
  shown: Shown
  now: number
  close: () => void
  go: Go
}) {
  const nodes = new Map(scheme.nodes.map((n) => [n.id, n]))
  const runs = shown.runs.filter((r) => r.node === node.id)
  const uses = scheme.groups.find((g) => g.id === node.uses)
  const next = scheme.links.filter((l) => l.from === node.id)
  return (
    <Dialog title={spoken(node)} close={close} wide>
      <div className="stack">
        <small>
          {[msg(kinds[node.kind]), node.who, node.later && msg('Not in use yet')]
            .filter(Boolean)
            .join(' · ')}
        </small>
        {node.text && <p className="workText">{node.text}</p>}
        {uses && (
          <button type="button" className="textBtn" onClick={() => go({ group: uses.id })}>
            {uses.title} <ArrowRight />
          </button>
        )}
        {!!next.length && (
          <div className="stack">
            <h3>{msg('What comes next')}</h3>
            {next.map((l) => {
              const to = nodes.get(l.to)!
              return (
                <button
                  type="button"
                  className="textBtn schemeNext"
                  key={l.id}
                  onClick={() => go({ group: to.group, node: to.id })}
                >
                  <span>
                    {l.word && <b>{l.word}: </b>}
                    {spoken(to)}
                    {!!timesOf(shown.taken)(l.id) && ' · ×' + timesOf(shown.taken)(l.id)}
                  </span>
                  <ArrowRight />
                </button>
              )
            })}
          </div>
        )}
        {!!runs.length && (
          <div className="stack">
            <h3>
              {msg('Runs')} · {runs.length}
            </h3>
            <Runs runs={runs} scheme={scheme} now={now} alone />
          </div>
        )}
      </div>
    </Dialog>
  )
}
