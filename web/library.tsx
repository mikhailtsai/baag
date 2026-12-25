import { msg } from './i18n.ts'
import { Preview } from './atlas.tsx'
import { explore } from '../src/explorer.ts'
import { areaGroups, areasOf } from '../src/atlas.ts'
import { words } from './api.ts'
import { Details, Planned } from './table.tsx'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Network,
  Search,
  X,
  ChevronRight,
  Users,
  Boxes,
  GitBranch,
  ListChecks,
  PackageCheck,
  Workflow,
  MonitorCog,
  Rocket,
  Cloud,
  FileText,
  Filter,
  PanelLeft,
  Plus,
} from 'lucide-react'
import { kinds, type Graph, type Item, type Kind, type Relation } from '../src/graph.ts'
import { relations } from './terms.ts'
import { Rows, Tag, Icons } from './ui.tsx'
import { RichText } from './text.tsx'
import { areaOutline, byKind, type RuleView } from '../src/outline.ts'
import { ProductNote, type States } from './product.tsx'
import './library.css'
import { lookup } from '../src/search.ts'

export const largeGraph = (g: Graph) => g.length > 30 || g.some((n) => n.kind === 'domain')
const domains = [Users, Boxes, GitBranch, ListChecks, PackageCheck, Workflow, MonitorCog, Rocket, Cloud]
const categories: Record<Kind, string> = {
  domain: msg('Areas'),
  context: msg('Contexts'),
  goal: msg('Goals'),
  actor: msg('Actors'),
  term: msg('Terms'),
  process: msg('Processes'),
  step: msg('Steps'),
  object: msg('Data'),
  screen: msg('Screens'),
  exchange: msg('Exchanges'),
  decision: msg('Decisions'),
  rule: msg('Rules'),
  constraint: msg('Constraints'),
  example: msg('Examples'),
}
const inverse: Record<Relation, string> = {
  contains: msg('Part of'),
  applies: msg('Applied in'),
  uses: msg('Used in'),
  acts: msg('Performed by'),
  tests: msg('Test cases'),
  reads: msg('Reads'),
  changes: msg('Writes'),
  next: msg('Previous steps'),
  explains: msg('Decision rationale'),
  shows: msg('Shown on'),
  ref: msg('Mentions'),
  visibleTo: msg('Available screens'),
  opens: msg('Links from screens'),
  involves: msg('Exchanges'),
  sender: msg('Sends'),
  recipient: msg('Receives'),
  observes: msg('Observers'),
}
type Pick = (id: string) => void
const code = (n: Item) => (n.id.length < 16 ? n.id : '')
function Entry({
  n,
  pick,
  active = false,
  hint,
}: {
  n: Item
  pick: Pick
  active?: boolean
  hint?: string
}) {
  return (
    <button className={'record ' + (active ? 'current' : '')} onClick={() => pick(n.id)} title={n.title}>
      <Tag kind={n.kind} iconOnly />
      <span>
        {n.title}
        {hint && <small>{hint}</small>}
      </span>
      {code(n) && <small>{code(n)}</small>}
    </button>
  )
}
function Overview({
  graph,
  headings,
  pick,
  name,
  onMap,
  onTour,
}: {
  graph: Graph
  headings: Graph
  pick: Pick
  name: string
  onMap: () => void
  onTour: () => void
}) {
  const { areas } = useMemo(() => areasOf(graph), [graph])
  const groups = areas.filter((a) => a.root)
  const transfers = useMemo(() => (graph.some((n) => n.module) ? explore(graph).transfers : []), [graph])
  const byId = new Map(graph.map((n) => [n.id, n]))
  const route = [
    ['W5', msg('Change branch')],
    ['W8', msg('Build candidate')],
    ['W9', msg('Checks')],
    ['W10', msg('Release')],
  ]
  const baag =
    byId.get('B1')?.kind === 'domain' &&
    byId.get('M2')?.kind === 'rule' &&
    route.every(([id]) => byId.get(id)?.kind === 'process')
  return (
    <>
      <header className="projectIntro">
        <div>
          <div className="bookLabel">
            <BookOpen />
            {msg('Specification overview')}{' '}
          </div>
          <h1>{baag && name === 'BAAG' ? 'Business as a Graph' : name}</h1>
          <p>
            {headings.length
              ? msg('Explore responsibilities, follow the processes or inspect dependencies on the map.')
              : groups.length
                ? msg(
                    'Start with a product area. Choose a process and follow its links to steps, rules, and examples.',
                  )
                : msg(
                    'Choose an item below. Follow links at the end of its description to related items.',
                  )}
          </p>
          <div className="flow wrap">
            <button className="btn primary" onClick={onTour}>
              {msg('Try scenarios')}
              <ArrowRight />
            </button>
            <button className="btn" onClick={onMap}>
              <Network />
              {msg('Open map')}{' '}
            </button>
          </div>
        </div>
        <button
          className="mapPreview"
          onClick={onMap}
          aria-label={transfers.length ? msg('Architecture') : msg('Show the full project graph')}
        >
          {transfers.length ? (
            <span className="transferPreview">
              {transfers.slice(0, 5).map(({ source, target, label }) => (
                <span key={source.id + '-' + target.id}>
                  <span>{source.title}</span>
                  <small>
                    {label}
                    <ArrowRight />
                  </small>
                  <span>{target.title}</span>
                </span>
              ))}
            </span>
          ) : (
            <Preview graph={graph} />
          )}
        </button>
      </header>
      {headings.length > 0 && (
        <section className="readingPath">
          <h4>{msg('Modules')}</h4>
          <div>
            {headings.map((n) => (
              <button key={n.id} onClick={() => pick(n.id)} title={n.module?.summary}>
                {n.title}
              </button>
            ))}
          </div>
        </section>
      )}
      {baag && !headings.length && (
        <section className="readingPath">
          <h4>{msg('Example journey from idea to release')}</h4>
          <div>
            {route.map(([id, title], i) => (
              <div key={id}>
                {i > 0 && <ArrowRight />}
                <button title={byId.get(id)?.title} onClick={() => pick(id)}>
                  {title}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="areaIndex">
        <div className="spread">
          <h2>{groups.length ? msg('What the project covers') : msg('Project items')}</h2>
          <small>
            {groups.length
              ? words(groups.length, msg('area'), msg('areas'), msg('areas|many'))
              : graph.length}
          </small>
        </div>
        {groups.length
          ? groups.map(({ root, items, color }, i) => {
              const n = root!
              const Icon = domains[i % domains.length]
              const processes = items.filter((t) => t.kind === 'process')
              return (
                <div className="areaRow" key={n.id}>
                  <button className="areaCard" onClick={() => pick(n.id)}>
                    <span style={{ color, background: color + '11' }}>
                      <Icon />
                    </span>
                    <div>
                      <strong>{n.title}</strong>
                      <p>{n.text}</p>
                    </div>
                    <small>{words(items.length, msg('item'), msg('items'), msg('items|many'))}</small>
                    <ChevronRight />
                  </button>
                  {!!processes.length && (
                    <div className="areaPath">
                      <span style={{ borderColor: color + '70' }} />
                      <button title={processes[0].title} onClick={() => pick(processes[0].id)}>
                        <Workflow />
                        {processes[0].title}
                      </button>
                      {processes.length > 1 && (
                        <button onClick={() => pick(n.id)}>+{processes.length - 1}</button>
                      )}
                    </div>
                  )}
                </div>
              )
            })
          : graph.map((n) => <Entry key={n.id} n={n} pick={pick} />)}
      </section>
    </>
  )
}
// One example can belong to many rules and one rule to many steps, so a closed
// group builds its content only when somebody opens it. Then it stays.
function Group(props: { title: ReactNode; count: ReactNode; open?: boolean; children: () => ReactNode }) {
  const { title, count, open = false, children } = props
  const [opened, build] = useState(open)
  return (
    <details open={open} onToggle={(e) => e.currentTarget.open && build(true)}>
      <summary>
        {title} <small>{count}</small>
      </summary>
      {opened && children()}
    </details>
  )
}
function Examples({ items, pick }: { items: Graph; pick: Pick }) {
  if (!items.length) return null
  return (
    <Group title={msg('Examples')} count={items.length}>
      {() => <Rows items={items}>{(n) => <Entry key={n.id} n={n} pick={pick} />}</Rows>}
    </Group>
  )
}
function RuleEntries({ rules, pick }: { rules: RuleView[]; pick: Pick }) {
  return (
    <Rows items={rules}>
      {({ rule, examples }) => (
        <div key={rule.id}>
          <Entry n={rule} pick={pick} />
          <Examples items={examples} pick={pick} />
        </div>
      )}
    </Rows>
  )
}
// Processes, their steps and rules. Examples stay closed inside their rule.
function AreaOutline({
  view: { processes, rules },
  pick,
}: {
  view: ReturnType<typeof areaOutline>
  pick: Pick
}) {
  return (
    <section className="areaOutline">
      <h2>{msg('How it works')}</h2>
      <Rows items={processes}>
        {({ process, steps, rules, examples }) => (
          <Group
            key={process.id}
            title={process.title}
            count={words(steps.length, msg('step'), msg('steps'), msg('steps|many'))}
            open={processes.length < 4}
          >
            {() => (
              <>
                <Entry n={process} pick={pick} hint={msg('Description')} />
                <RuleEntries rules={rules} pick={pick} />
                <Examples items={examples} pick={pick} />
                <ol>
                  <Rows items={steps}>
                    {({ step, actors, rules, examples }) => (
                      <li key={step.id}>
                        <Entry n={step} pick={pick} hint={actors.map((a) => a.title).join(', ')} />
                        {rules.length > 0 && (
                          <Group title={msg('Rules')} count={rules.length}>
                            {() => <RuleEntries rules={rules} pick={pick} />}
                          </Group>
                        )}
                        <Examples items={examples} pick={pick} />
                      </li>
                    )}
                  </Rows>
                </ol>
              </>
            )}
          </Group>
        )}
      </Rows>
      {rules.length > 0 && (
        <Group
          title={msg('Rules outside of these processes')}
          count={rules.length}
          open={!processes.length}
        >
          {() => <RuleEntries rules={rules} pick={pick} />}
        </Group>
      )}
    </section>
  )
}
function Connections({
  graph,
  n,
  pick,
  members,
}: {
  graph: Graph
  n: Item
  pick: Pick
  members?: Graph
}) {
  const view = useMemo(
    () => (n.kind === 'domain' && members ? areaOutline(graph, members) : undefined),
    [graph, n, members],
  )
  const outlined = !!view && view.processes.length + view.rules.length > 0
  // What the outline shows is not repeated in the lists below.
  const placed = useMemo(() => {
    const rest = new Set(view?.rest)
    return outlined ? new Set(members!.flatMap((m) => (rest.has(m) ? [] : [m.id]))) : undefined
  }, [view, members])
  const groups = new Map<string, Item[]>()
  const seen = new Set<string>()
  const get = (id: string) => graph.find((n) => n.id === id)
  function add(title: string, node?: Item) {
    if (!node || seen.has(title + '/' + node.id)) return
    seen.add(title + '/' + node.id)
    if (!groups.has(title)) groups.set(title, [])
    groups.get(title)!.push(node)
  }
  if (n.kind === 'domain' && members) {
    for (const member of byKind(outlined ? view.rest : members))
      if (member !== n) add(categories[member.kind], member)
  }
  for (const l of n.links.toSorted(
    (a, b) => Number(b.type === 'contains') - Number(a.type === 'contains'),
  )) {
    const target = get(l.to)
    if (l.type === 'contains' && placed?.has(l.to)) continue
    const label =
      l.type === 'ref' && target
        ? categories[target.kind]
        : l.type === 'contains' && target
          ? categories[target.kind]
          : relations[l.type]
    add(l.label ? label + ' · ' + l.label : label, target)
  }
  for (const t of graph) for (const edge of t.links) if (edge.to === n.id) add(inverse[edge.type], t)
  const outline = outlined && <AreaOutline view={view} pick={pick} />
  if (!groups.size) return outline || null
  return (
    <>
      {outline}
      <section className="linkedRecords">
        <h2>{msg('Links')}</h2>
        {[...groups.entries()].map(([label, nodes], i) => (
          <details key={label} open={i < 2 || nodes.length <= 2}>
            <summary>
              {label}
              <small>{nodes.length}</small>
            </summary>
            <div>
              {nodes.map((node) => (
                <Entry key={node.id} n={node} pick={pick} />
              ))}
            </div>
          </details>
        ))}
      </section>
    </>
  )
}

export function Library({
  graph,
  current,
  pick,
  name,
  actions,
  discussion,
  states,
  onMap,
  onTour,
  add,
}: {
  graph: Graph
  current?: Item
  pick: Pick
  name: string
  actions?: ReactNode
  discussion?: ReactNode
  states: States
  onMap: () => void
  onTour: () => void
  add?: () => void
}) {
  const [query, search] = useState('')
  const [kind, filter] = useState<Kind | ''>('')
  const [drawer, reveal] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLElement>(null)
  const areas = graph.filter((n) => n.kind === 'domain')
  const layout = useMemo(() => areasOf(graph), [graph])
  const { owner } = layout
  const groups = useMemo(
    () => areaGroups(graph, layout)?.filter((g) => g.root?.kind === 'context') ?? [],
    [graph, layout],
  )
  const area = current ? owner.get(current.id) : undefined
  const group = current && groups.find((g) => g.items.includes(current))
  const matches = useMemo(() => lookup(graph, query, kind), [graph, query, kind])
  const searching = !!query.trim() || !!kind
  const index = current ? matches.findIndex((n) => n.id === current.id) : -1
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (document.querySelector('dialog[open]')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        reveal(true)
        requestAnimationFrame(() => input.current?.focus())
      }
      if (e.key === 'Escape') reveal(false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  useEffect(() => {
    body.current?.scrollTo(0, 0)
    reveal(false)
  }, [current?.id])
  function choose(id: string) {
    reveal(false)
    pick(id)
  }
  function reset() {
    search('')
    filter('')
  }
  return (
    <div className="library">
      <button className="libraryMenu" onClick={() => reveal(!drawer)}>
        <PanelLeft /> {drawer ? msg('Close contents') : msg('Contents and search')}
        <Search />
      </button>
      <aside className={'directory ' + (drawer ? 'drawer' : '')} aria-label={msg('Contents')}>
        <div className="finder">
          <Search />
          <input
            ref={input}
            value={query}
            placeholder={msg('Title, code, text')}
            aria-label={msg('Search specification')}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matches.length) choose(matches[0].id)
            }}
          />
          {query ? (
            <button className="icon" aria-label={msg('Clear search')} onClick={() => search('')}>
              <X />
            </button>
          ) : (
            <kbd>{navigator.platform.startsWith('Mac') ? '⌘K' : 'Ctrl K'}</kbd>
          )}
        </div>
        {searching ? (
          <>
            <div className="spread">
              <small>
                {msg('Found ·')} {matches.length}
              </small>
              <button className="subtle" onClick={reset}>
                {msg('Reset')}{' '}
              </button>
            </div>
            <label className="kindFilter">
              <Filter />
              <select
                value={kind}
                aria-label={msg('Filter by type')}
                onChange={(e) => filter(e.target.value as Kind | '')}
              >
                <option value="">{msg('All types')}</option>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {categories[k]}
                  </option>
                ))}
              </select>
            </label>
            <div className="directoryList">
              <Rows
                key={kind + ':' + query}
                items={matches}
                reach={current ? matches.indexOf(current) : 0}
              >
                {(n) => <Entry key={n.id} n={n} pick={choose} active={n === current} />}
              </Rows>
              {!matches.length && <p>{msg('Try a different search or reset the filter.')}</p>}
            </div>
          </>
        ) : (
          <div className="directoryList">
            <button className={'indexItem ' + (!current ? 'active' : '')} onClick={() => choose('')}>
              <BookOpen />
              {msg('Project overview')}{' '}
            </button>
            {areas.length > 0 && (
              <>
                <h4>{msg('Areas')}</h4>
                {areas.map((n) => (
                  <button
                    className={'indexItem ' + (n === area?.root ? 'active' : '')}
                    key={n.id}
                    onClick={() => choose(n.id)}
                  >
                    <span style={{ color: owner.get(n.id)?.color }}>{code(n)}</span>
                    {n.title}
                  </button>
                ))}
              </>
            )}
            <h4>{msg('By type')}</h4>
            {kinds.map((k) => {
              const Icon = Icons[k]
              const count = graph.filter((n) => n.kind === k).length
              return (
                count > 0 && (
                  <button
                    key={k}
                    className="indexItem"
                    onClick={() => {
                      filter(k)
                      input.current?.focus()
                    }}
                  >
                    <Icon />
                    {categories[k]}
                    <small>{count}</small>
                  </button>
                )
              )
            })}
          </div>
        )}
        {add && (
          <button className="btn" onClick={add}>
            <Plus />
            {msg('Add item')}{' '}
          </button>
        )}
      </aside>
      <article ref={body} className="reading scroll">
        <div className="readingPage" key={current?.id ?? 'home'}>
          {current ? (
            <>
              <div className="spread wrap">
                <button className="subtle" onClick={() => choose('')}>
                  <ArrowLeft />
                  {msg('Project overview')}{' '}
                </button>
                <div className="flow wrap">
                  <button className="btn" onClick={onMap}>
                    <Network />
                    {msg('Show links on map')}{' '}
                  </button>
                  {actions}
                </div>
              </div>
              <div className="pageTitle">
                <div className="flow wrap">
                  {group?.root && group.root !== current && (
                    <>
                      <button className="subtle" onClick={() => choose(group.root!.id)}>
                        {group.name}
                      </button>
                      <ChevronRight size={14} />
                    </>
                  )}
                  {area?.root && area.root !== current && (
                    <>
                      <button
                        className="subtle"
                        style={{ color: area.color }}
                        onClick={() => choose(area.root!.id)}
                      >
                        {area.name}
                      </button>
                      <ChevronRight size={14} />
                    </>
                  )}
                  <Tag kind={current.kind} module={!!current.module} />
                  {current.later && <Planned />}
                  {code(current) && <small>{current.id}</small>}
                  {current.context && <small>· {current.context}</small>}
                </div>
                <h1>{current.title}</h1>
              </div>
              <ProductNote state={states.get(current.id)} />
              <RichText text={current.text || msg('No description')} pick={choose} />
              <Details item={current} graph={graph} />
              {current.source && (
                <small className="origin">
                  <FileText /> {current.source}
                </small>
              )}
              {discussion}
              {current.notes?.map((note, i) => (
                <details className="chapter" key={i}>
                  <summary>
                    <BookOpen />
                    {note.title}
                  </summary>
                  <RichText text={note.text} pick={choose} />
                  <small className="origin">{note.source}</small>
                </details>
              ))}
              <Connections graph={graph} n={current} pick={choose} members={area?.items} />
              {index !== -1 && (
                <div className="neighbors">
                  {index > 0 && (
                    <button onClick={() => choose(matches[index - 1].id)}>
                      <ArrowLeft />
                      {matches[index - 1].title}
                    </button>
                  )}
                  {index < matches.length - 1 && (
                    <button onClick={() => choose(matches[index + 1].id)}>
                      {matches[index + 1].title}
                      <ArrowRight />
                    </button>
                  )}
                </div>
              )}
            </>
          ) : (
            <Overview
              onTour={onTour}
              onMap={onMap}
              graph={graph}
              headings={groups.map((g) => g.root!)}
              pick={choose}
              name={name}
            />
          )}
        </div>
      </article>
    </div>
  )
}
