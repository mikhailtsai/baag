import { Preview } from './atlas.tsx'
import { areasOf } from '../src/atlas.ts'
import { words } from './api.ts'
import { Expectations } from './brief.tsx'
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
import { kinds, relations, type Graph, type Item, type Kind, type Relation } from '../src/graph.ts'
import { Tag, Icons, interval } from './ui.tsx'
import { RichText } from './text.tsx'
import './library.css'
import { lookup } from '../src/search.ts'

export const largeGraph = (g: Graph) => g.length > 30 || g.some((n) => n.kind === 'domain')
const domains = [Users, Boxes, GitBranch, ListChecks, PackageCheck, Workflow, MonitorCog, Rocket, Cloud]
const categories: Record<Kind, string> = {
  domain: 'Области',
  context: 'Контексты',
  goal: 'Цели',
  actor: 'Участники',
  term: 'Термины',
  process: 'Процессы',
  step: 'Шаги',
  object: 'Данные',
  screen: 'Экраны',
  exchange: 'Обмен',
  decision: 'Решения',
  rule: 'Правила',
  constraint: 'Ограничения',
  example: 'Примеры',
}
const inverse: Record<Relation, string> = {
  contains: 'Входит в',
  applies: 'Применяется в',
  uses: 'Используется в',
  acts: 'Исполнители',
  tests: 'Проверочные примеры',
  reads: 'Чтение',
  changes: 'Запись',
  next: 'Предыдущие шаги',
  explains: 'Основание решения',
  shows: 'Показано на экране',
  ref: 'Упоминания',
  visibleTo: 'Доступные экраны',
  opens: 'Переходы со страниц',
  involves: 'Обмен',
  sender: 'Отправляет',
  recipient: 'Получает',
  observes: 'Наблюдатели',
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
  pick,
  name,
  onMap,
}: {
  graph: Graph
  pick: Pick
  name: string
  onMap: () => void
}) {
  const { areas } = useMemo(() => areasOf(graph), [graph])
  const groups = areas.filter((a) => a.root)
  const byId = new Map(graph.map((n) => [n.id, n]))
  const route = [
    ['W5', 'Ветка изменений'],
    ['W8', 'Сборка кандидата'],
    ['W9', 'Проверка'],
    ['W10', 'Выпуск релиза'],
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
            Обзор спецификации
          </div>
          <h1>{baag && name === 'BAAG' ? 'Business as a Graph' : name}</h1>
          <p>
            {groups.length
              ? 'Начните с области продукта. Внутри выберите процесс и по связям перейдите к шагам, правилам и примерам.'
              : 'Выберите элемент ниже. В конце описания есть переходы к связанным элементам.'}
          </p>
          <button className="btn primary" onClick={onMap}>
            <Network />
            Открыть карту
          </button>
        </div>
        <button className="mapPreview" onClick={onMap} aria-label="Показать весь граф проекта">
          <Preview graph={graph} />
        </button>
      </header>
      {baag && (
        <section className="readingPath">
          <h4>Пример пути от идеи до релиза</h4>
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
          <h2>{groups.length ? 'Что описано в проекте' : 'Элементы проекта'}</h2>
          <small>
            {groups.length ? words(groups.length, 'область', 'области', 'областей') : graph.length}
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
                    <small>{words(items.length, 'элемент', 'элемента', 'элементов')}</small>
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
function Connections({ graph, n, pick }: { graph: Graph; n: Item; pick: Pick }) {
  const groups = new Map<string, Item[]>()
  const seen = new Set<string>()
  const get = (id: string) => graph.find((n) => n.id === id)
  function add(title: string, node?: Item) {
    if (!node || seen.has(title + '/' + node.id)) return
    seen.add(title + '/' + node.id)
    if (!groups.has(title)) groups.set(title, [])
    groups.get(title)!.push(node)
  }
  if (n.kind === 'domain') {
    const keys = n.links
      .map((l) => get(l.to))
      .filter((t) => t?.kind === 'context')
      .map((t) => t!.title)
    const members = graph.filter((t) => keys.includes(t.context))
    for (const kind of [
      'process',
      'screen',
      'rule',
      'constraint',
      'exchange',
      'decision',
      'object',
      'term',
      'example',
      'goal',
      'step',
    ] as Kind[]) {
      for (const member of members) if (member.kind === kind) add(categories[kind], member)
    }
  }
  for (const l of n.links.toSorted(
    (a, b) => Number(b.type === 'contains') - Number(a.type === 'contains'),
  )) {
    const target = get(l.to)
    const label =
      l.type === 'ref' && target
        ? categories[target.kind]
        : l.type === 'contains' && target
          ? categories[target.kind]
          : relations[l.type]
    add(label, target)
  }
  for (const t of graph) for (const edge of t.links) if (edge.to === n.id) add(inverse[edge.type], t)
  if (!groups.size) return null
  return (
    <section className="linkedRecords">
      <h2>Связи</h2>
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
  )
}

export function Library({
  graph,
  current,
  pick,
  name,
  actions,
  discussion,
  onMap,
  add,
}: {
  graph: Graph
  current?: Item
  pick: Pick
  name: string
  actions?: ReactNode
  discussion?: ReactNode
  onMap: () => void
  add?: () => void
}) {
  const [query, search] = useState('')
  const [kind, filter] = useState<Kind | ''>('')
  const [drawer, reveal] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLElement>(null)
  const areas = graph.filter((n) => n.kind === 'domain')
  const { owner } = useMemo(() => areasOf(graph), [graph])
  const area = current ? owner.get(current.id) : undefined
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
        <PanelLeft /> {drawer ? 'Закрыть оглавление' : 'Оглавление и поиск'}
        <Search />
      </button>
      <aside className={'directory ' + (drawer ? 'drawer' : '')} aria-label="Оглавление">
        <div className="finder">
          <Search />
          <input
            ref={input}
            value={query}
            placeholder="Название, код, текст"
            aria-label="Поиск в спецификации"
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matches.length) choose(matches[0].id)
            }}
          />
          {query ? (
            <button className="icon" aria-label="Очистить запрос" onClick={() => search('')}>
              <X />
            </button>
          ) : (
            <kbd>{navigator.platform.startsWith('Mac') ? '⌘K' : 'Ctrl K'}</kbd>
          )}
        </div>
        {searching ? (
          <>
            <div className="spread">
              <small>Найдено · {matches.length}</small>
              <button className="subtle" onClick={reset}>
                Сбросить
              </button>
            </div>
            <label className="kindFilter">
              <Filter />
              <select
                value={kind}
                aria-label="Фильтр по типу"
                onChange={(e) => filter(e.target.value as Kind | '')}
              >
                <option value="">Все типы</option>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {categories[k]}
                  </option>
                ))}
              </select>
            </label>
            <div className="directoryList">
              {matches.map((n) => (
                <Entry key={n.id} n={n} pick={choose} active={n === current} />
              ))}
              {!matches.length && <p>Попробуйте другой запрос или сбросьте фильтр.</p>}
            </div>
          </>
        ) : (
          <div className="directoryList">
            <button className={'indexItem ' + (!current ? 'active' : '')} onClick={() => choose('')}>
              <BookOpen />
              Обзор проекта
            </button>
            {areas.length > 0 && (
              <>
                <h4>Области</h4>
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
            <h4>По типу</h4>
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
            Добавить элемент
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
                  Обзор проекта
                </button>
                <div className="flow wrap">
                  <button className="btn" onClick={onMap}>
                    <Network />
                    Связи на карте
                  </button>
                  {actions}
                </div>
              </div>
              <div className="pageTitle">
                <div className="flow wrap">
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
                  <Tag kind={current.kind} />
                  {code(current) && <small>{current.id}</small>}
                  {current.context && <small>· {current.context}</small>}
                </div>
                <h1>{current.title}</h1>
              </div>
              <RichText text={current.text || 'Нет описания'} pick={choose} />
              {current.table && (
                <div className="rich">
                  <table>
                    <tbody>
                      {current.table.rows.map((b) => (
                        <tr key={b.id}>
                          <td>
                            {interval(b)} {current.table?.unit}
                          </td>
                          <td>{b.result}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <Expectations item={current} />
              {current.sample && (
                <p>
                  {current.sample.input} → {current.sample.expected}
                </p>
              )}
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
              <Connections graph={graph} n={current} pick={choose} />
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
            <Overview onMap={onMap} graph={graph} pick={choose} name={name} />
          )}
        </div>
      </article>
    </div>
  )
}
