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
  BrainCircuit,
  ShieldCheck,
  ArrowUpRight,
  FileText,
  Filter,
  PanelLeft,
  Plus,
} from 'lucide-react'
import { kinds, relations, type Graph, type Item, type Kind, type Relation } from '../src/graph.ts'
import { Dialog, Tag, Icons, interval } from './ui.tsx'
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
function DirectoryArt() {
  const points = [
    [34, 29],
    [106, 45],
    [173, 20],
    [230, 52],
    [49, 115],
    [187, 110],
    [261, 131],
    [112, 139],
    [131, 89],
  ]
  return (
    <svg className="directory-art" aria-hidden viewBox="0 0 300 170" fill="none">
      <g stroke="#b4c4fc" strokeWidth={1.45}>
        <path d="M34 29 106 45 173 20 230 52 261 131 187 110 112 139 49 115 34 29M230 52 187 110 131 89 49 115M112 139 131 89 106 45 49 115M173 20 131 89 230 52" />
      </g>
      {points.map(([x, y], i) => (
        <g key={i} transform={'translate(' + x + ' ' + y + ')'}>
          {i % 3 === 0 ? (
            <circle r={5} fill="#8d9cf5" stroke="white" strokeWidth="2" />
          ) : (
            <>
              <rect x={-14} y={-14} width={28} height={28} rx={8} stroke="#c6cffb" fill="white" />
              <rect
                x={-6}
                y={-6}
                width={12}
                height={12}
                rx={4}
                fill={['#8596fa', '#ac8af4', '#45b7aa'][i % 3]}
              />
            </>
          )}
        </g>
      ))}
      <rect x="108" y="66" width="46" height="46" rx="13" stroke="white" strokeWidth={3} fill="#5364dd" />
      <Network x={120} y={78} width={22} height={22} color="#fff" />
    </svg>
  )
}
function Overview({ graph, pick, name }: { graph: Graph; pick: Pick; name: string }) {
  const areas = graph.filter((n) => n.kind === 'domain')
  const byId = new Map(graph.map((n) => [n.id, n]))
  const baag =
    byId.get('B1')?.kind === 'domain' &&
    byId.get('W10')?.kind === 'process' &&
    byId.get('M2')?.kind === 'rule'
  const [local, showLocal] = useState(false)
  const description = byId.get('I1')?.notes?.find((x) => x.source === 'docs/local.md')
  const shortcuts = baag
    ? ([
        ['W10', 'Выпуск релиза', ShieldCheck],
        ['M2', 'Решения моделей', BrainCircuit],
        ['F3', 'Доступность раннеров', MonitorCog],
      ] as const)
    : []
  return (
    <>
      <div className="directory-cover">
        <div>
          <div className="eyebrow">
            <BookOpen /> {baag ? 'Целевая спецификация' : 'Содержание проекта'}
          </div>
          <h1>{baag ? 'Business as a Graph' : name}</h1>
          <p>
            {baag
              ? 'Владелец и команда описывают продукт. После решения владельца система планирует работу, назначает исполнителей и проверяет поставку.'
              : 'Откройте область или найдите нужный элемент по имени и содержанию.'}
          </p>
        </div>
        <DirectoryArt />
      </div>
      {baag && (
        <div className="shortcuts">
          {shortcuts.map(
            ([id, title, Icon]) =>
              byId.has(id) && (
                <button key={id} onClick={() => pick(id)}>
                  <Icon />
                  {title}
                  <ArrowUpRight />
                </button>
              ),
          )}
        </div>
      )}
      <section className="directory-section">
        <div className="spread">
          <h2>
            {areas.length ? 'Области продукта' : 'Элементы проекта'}{' '}
            <span>{areas.length || graph.length}</span>
          </h2>
          {baag && description && (
            <button className="subtle" onClick={() => showLocal(true)}>
              Локальная версия
              <ChevronRight />
            </button>
          )}
        </div>
        {local && description && (
          <Dialog wide title={description.title} close={() => showLocal(false)}>
            <RichText
              text={description.text}
              pick={(id) => {
                showLocal(false)
                pick(id)
              }}
            />
          </Dialog>
        )}
        {areas.length ? (
          <div className="areaGrid">
            {areas.map((n, i) => {
              const Icon = domains[i % domains.length]
              return (
                <button key={n.id} className={'areaCard tint' + (i % 6)} onClick={() => pick(n.id)}>
                  <div className="spread">
                    <span>
                      <Icon />
                    </span>
                    <small>{code(n)}</small>
                  </div>
                  <strong>{n.title}</strong>
                  <p>{n.text}</p>
                </button>
              )
            })}
          </div>
        ) : (
          graph.map((n) => <Entry key={n.id} n={n} pick={pick} />)
        )}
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
                    className={'indexItem ' + (n === current ? 'active' : '')}
                    key={n.id}
                    onClick={() => choose(n.id)}
                  >
                    <span>{code(n)}</span>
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
            <Overview graph={graph} pick={choose} name={name} />
          )}
        </div>
      </article>
    </div>
  )
}
