import { ProjectSwitch } from './projects.tsx'
import { Expectations } from './brief.tsx'
import { useState, useEffect, useRef, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Waypoints,
  GitBranch,
  GitPullRequest,
  History,
  Plus,
  Search,
  List,
  ChevronDown,
  ChevronRight,
  X,
  ArrowRight,
  Settings2,
  Cable,
  UserRound,
  CheckCircle2,
  Network,
  Menu,
  LogOut,
  SquarePen,
  BookOpen,
  MessageSquareText,
  Trash2,
  GitCompareArrows,
  Download,
  BrainCircuit,
  FileStack,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react'
import '@fontsource-variable/inter/index.css'
import './style.css'
import {
  type Item,
  type Graph,
  labels,
  relations,
  uid,
  validate,
  graphSchema,
  Problem,
} from '../src/graph.ts'
import {
  initialize,
  apply,
  releaseGraph,
  head,
  ref,
  stateOf,
  type Branch,
  type Action,
} from '../src/workflow.ts'
import { studio } from '../src/studio.ts'
import { workspace as fetchWorkspace, api, when, words, type Workspace, type Me } from './api.ts'
import { Brand, Dialog, Tag, Empty, Row, roles, Message, interval } from './ui.tsx'
import { Checks, Changes, Report, ReleaseDialog } from './review.tsx'
import { Process } from './process.tsx'
import { Editor } from './editor.tsx'
import { lookup } from '../src/search.ts'
import { Library, largeGraph } from './library.tsx'
import { RichText } from './text.tsx'
import { GraphMap } from './map.tsx'
import { Connections, SetupIntro } from './connections.tsx'
import { Advisor, Settings } from './settings.tsx'

const params = new URLSearchParams(location.search)
const useStudio = params.get('example') === 'studio'
const publicReview = params.get('example') === 'baag' && params.get('review') === '1'
const setupBaag = params.has('setup') && params.get('template') === 'baag'
const selectedItem = () => new URLSearchParams(location.hash.slice(1)).get('item')
const mapRequested = () => new URLSearchParams(location.hash.slice(1)).get('view') === 'map'
function setRoute(id: string, map = false, replace = false) {
  const hash = new URLSearchParams()
  if (id) hash.set('item', id)
  if (map) hash.set('view', 'map')
  const url = new URL(location.href)
  url.hash = hash.toString()
  if (url.href === location.href) return
  if (replace) history.replaceState(null, '', url)
  else history.pushState(null, '', url)
}
function publicProject(graph: Graph) {
  const project = initialize(useStudio ? 'Студия «Форма»' : 'BAAG', useStudio ? studio() : graph, {
    user: 'demo',
    role: 'owner',
    name: 'Пример',
    channel: 'web',
  })
  if (publicReview)
    apply(
      project,
      {
        op: 'build',
        base: 0,
        branches: [ref(project.branches[0])],
        name: 'BAAG · первый выпуск спецификации',
      },
      { user: 'preview', name: 'Предпросмотр', role: 'editor', channel: 'web' },
    )
  return project
}
const blank = (): Me => ({
  user: undefined,
  projects: [],
  origin: '',
  localPassword: false,
})
const invite = new URLSearchParams(location.hash.slice(1)).get('invite') ?? undefined
const nav = {
  graph: ['Спецификация', Waypoints],
  branches: ['Ветки', GitBranch],
  releases: ['Релизы', GitPullRequest],
  history: ['Журнал', History],
  connect: ['Подключения', Cable],
  settings: ['Настройки', Settings2],
} as const
type Page = keyof typeof nav
type Mode = 'read' | 'map' | 'list' | 'changes' | 'report'
type Modal =
  | 'process'
  | 'account'
  | 'project'
  | 'branch'
  | 'edit'
  | 'candidate'
  | 'checks'
  | 'models'
  | 'remove'
  | 'return'
  | 'confirm'
  | 'question'
  | 'answer'
  | 'export'
  | 'versions'
  | 'passkey'
  | 'conflict'
  | null

function summaryText(text: string) {
  const lead = text.split('\n\n').find((p) => !p.trim().startsWith('|')) ?? ''
  return lead.length > 320 ? lead.slice(0, 320) + '…' : lead
}
function download(data: unknown, filename = 'baag-spec.json') {
  const a = document.createElement('a'),
    href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  a.href = href
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

function App({ catalog }: { catalog: Graph }) {
  const [preview] = useState(() => publicProject(catalog))
  const exampleBranch = preview.candidates[0]?.id ?? preview.branches[0].id
  const [me, setMe] = useState<Me>(blank)
  const [work, setWork] = useState<Workspace>()
  const [locationKey, locate] = useState(exampleBranch)
  const [page, show] = useState<Page>(params.has('setup') ? 'connect' : 'graph')
  const [afterLogin, viaMcp] = useState(params.has('setup'))
  const [firstName, nameFirst] = useState('')
  const [mode, display] = useState<Mode>(
    mapRequested() || useStudio ? 'map' : publicReview && !selectedItem() ? 'report' : 'read',
  )
  const [modal, setModal] = useState<Modal>(null)
  const [side, setSide] = useState(false),
    [mobileInfo, info] = useState(false)
  const [focus, select] = useState(() => selectedItem() ?? (useStudio ? 'refund' : ''))
  const [filter, search] = useState('')
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [notification, toast] = useState('')
  const [init, ready] = useState(false)
  const [editing, setEditing] = useState<Item>()
  const [branchChoice, choose] = useState<string[]>([])
  const [draftText, setText] = useState('')
  const [imported, loadGraph] = useState<Graph>()
  const [template, setTemplate] = useState(
    params.has('setup') && !setupBaag ? 'empty' : useStudio ? 'studio' : 'baag',
  )
  const [question, ask] = useState('')
  const [conflict, setConflict] = useState<{ theirs: Graph; ours: Item; branch: Branch }>()
  const [version, setVersion] = useState(0)
  const [login, setLogin] = useState(''),
    [password, secret] = useState('')
  const lock = useRef(false)
  const p = work?.p ?? preview
  const base = 'projects/' + p.id
  const candidate = p.candidates.find((c) => c.id === locationKey)
  const branch =
    p.branches.find((b) => b.id === locationKey) ??
    (!candidate ? (p.branches.find((b) => b.state === 'open') ?? p.branches.at(-1)) : undefined)
  const last = branch ? head(branch) : null
  const revision = (version && branch?.versions[version - 1]) || last
  const graph = candidate?.graph ?? revision?.graph ?? []
  const before = releaseGraph(p, candidate?.base ?? revision?.base ?? branch?.base)
  const large = largeGraph(graph)
  const current = graph.find((n) => n.id === focus)
  const issues = [
    ...validate(graph),
    ...(revision?.questions ?? [])
      .filter((q) => !q.answer)
      .map((q) => ({ id: q.item, message: 'Вопрос владельцу · ' + q.body })),
  ]
  const active = p.branches.filter((b) => b.state === 'open')
  const owner = work?.role === 'owner',
    write = work && work.role !== 'viewer'
  const editable = write && branch?.state === 'open' && !version
  const visiting = !work
  const viewer = work?.role === 'viewer'
  const name = candidate
    ? (candidate.published ? 'R' + candidate.published : 'RC-' + candidate.num) + ' · ' + candidate.name
    : branch?.name
  const present = filter ? lookup(graph, filter, '') : graph
  const initialGraph = () =>
    template === 'baag' ? catalog : template === 'studio' ? studio() : (imported ?? [])
  const status = candidate
    ? visiting
      ? 'Предпросмотр'
      : stateOf(candidate)
    : version
      ? 'Версия ' + version
      : branch?.state === 'archived'
        ? 'Архив'
        : branch?.state === 'released'
          ? 'Закрыта'
          : 'Черновик'
  function open(modal: Modal, text = '') {
    setText(text)
    setError('')
    setModal(modal)
    setSide(false)
  }
  function close() {
    setModal(null)
    setError('')
  }
  function read(id: string, replace = false) {
    if (id && !graph.some((n) => n.id === id)) {
      setError('Карточка не найдена в этой версии')
      return
    }
    select(id)
    display('read')
    info(false)
    setError('')
    if (!version) setRoute(id, false, replace)
  }
  function mapView() {
    display('map')
    info(false)
    if (!large && !current) select(graph[0]?.id ?? '')
    if (large && !version) setRoute(current?.id ?? '', true)
  }
  function switchMode(next: Mode) {
    display(next)
    info(false)
    if (large && !version) setRoute(next === 'report' ? '' : (current?.id ?? ''), false, true)
  }
  useEffect(() => {
    function follow() {
      const url = new URLSearchParams(location.search)
      if (
        (url.get('project') ?? '') !== (work?.p.id ?? '') ||
        (url.get('candidate') ?? url.get('branch') ?? locationKey) !== locationKey
      ) {
        location.reload()
        return
      }
      const key = selectedItem()
      if (large || key) {
        go('graph')
        if (mapRequested()) {
          select(key ?? '')
          display('map')
        } else read(key ?? '', true)
      }
    }
    window.addEventListener('popstate', follow)
    return () => window.removeEventListener('popstate', follow)
  }, [locationKey, work, version])
  function pick(id: string) {
    select(id)
    info(!!id)
    if (large && mode === 'map' && !version) setRoute(id, true, true)
  }
  function view(id: string, pj = p, next?: Mode) {
    const cand = pj.candidates.some((c) => c.id === id)
    show('graph')

    locate(id)
    search('')
    setVersion(0)
    info(false)
    close()
    const g =
      pj.candidates.find((c) => c.id === id)?.graph ??
      pj.branches.find((b) => b.id === id)?.versions.at(-1)?.graph ??
      []
    const initial = next ?? (cand ? 'report' : largeGraph(g) ? 'read' : 'map')
    display(initial)
    select(
      initial === 'read' || largeGraph(g) ? '' : (g.find((n) => n.id === 'refund')?.id ?? g[0]?.id ?? ''),
    )
    if (pj === preview) setRoute('', false, true)
    if (pj !== preview)
      history.replaceState(
        null,
        '',
        '/?project=' + pj.id + '&' + (cand ? 'candidate' : 'branch') + '=' + id,
      )
  }
  function go(next: Page, setup?: string | null) {
    setSide(false)
    info(false)
    show(next)
    const url = new URL(location.href)
    if (next === 'connect') url.searchParams.set('setup', setup ?? url.searchParams.get('setup') ?? 'mcp')
    else url.searchParams.delete('setup')
    history.replaceState(null, '', url)
    close()
  }
  async function load(pid: string) {
    const workspace = await fetchWorkspace('projects/' + pid)
    setWork(workspace)
    return workspace
  }
  async function refresh() {
    const data = await api<Me>('me')
    setMe({ ...blank(), ...data })
    return data
  }
  async function enter(pid: string, requested?: string, restore = false) {
    const { p } = await load(pid)
    const key =
      requested ??
      p.releases.at(-1)?.candidate ??
      p.branches.find((b) => b.state === 'open')?.id ??
      p.branches[0].id
    if (!p.candidates.some((c) => c.id === key) && !p.branches.some((b) => b.id === key))
      throw new Problem('Версия не найдена')
    const route = restore ? selectedItem() : null
    const onMap = restore && mapRequested()
    setSide(false)
    const published = p.candidates.find((c) => c.id === key)
    view(
      key,
      p,
      published?.published && !requested ? (largeGraph(published.graph) ? 'read' : 'map') : undefined,
    )
    if (onMap && !route) {
      select('')
      display('map')
      setRoute('', true, true)
    }
    if (route) {
      const snapshot = published?.graph ?? p.branches.find((b) => b.id === key)?.versions.at(-1)?.graph
      if (snapshot?.some((n) => n.id === route)) {
        select(route)
        display(onMap || !largeGraph(snapshot) ? 'map' : 'read')
        setRoute(route, onMap, true)
      } else setError('Карточка не найдена в этой версии')
    }
  }
  async function boot() {
    try {
      const m = await refresh()
      if (invite) {
        open('account')
        return
      }
      if (params.get('example') === 'baag' || useStudio) return
      if (!m.user) {
        if (params.has('project')) open('account')
        return
      }
      if (params.has('setup') && !params.has('project') && (m.projects.length === 0 || setupBaag)) {
        open('project', setupBaag ? 'BAAG' : 'Мой проект')
        return
      }
      const pid = params.get('project') ?? m.projects[0]?.id
      if (pid && m.projects.some((i) => i.id === pid))
        await enter(pid, params.get('candidate') ?? params.get('branch') ?? undefined, true)
      else if (pid) throw new Error('Нет доступа к проекту')
      else open('project', 'Мой проект')
      if (pid && params.has('setup')) go('connect', params.get('setup'))
    } catch (err: any) {
      setError(err.message)
    } finally {
      ready(true)
    }
  }
  useEffect(() => {
    void boot()
  }, [])
  useEffect(() => {
    if (notification) {
      const timer = setTimeout(() => toast(''), 3600)
      return () => clearTimeout(timer)
    }
  }, [notification])
  useEffect(() => {
    if (!work) return
    function reload() {
      if (!lock.current && !modal)
        void load(p.id).catch((err) => {
          if ([401, 403].includes(err.status)) location.assign('/')
        })
    }
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [p.id, modal])
  async function run(fn: () => Promise<unknown>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e: any) {
      if (e.status === 401 && me.user) location.assign('/')
      else setError(e.message || 'Ошибка')
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  function connectFirst() {
    viaMcp(true)
    if (me.user && me.projects.length > 0 && !setupBaag && !publicReview) {
      run(async () => {
        await enter(me.projects[0].id)
        go('connect')
      })
    } else {
      const baag = setupBaag || publicReview
      setTemplate(baag ? 'baag' : 'empty')
      open(me.user ? 'project' : 'account', baag ? 'BAAG' : 'Мой проект')
    }
  }
  function start() {
    viaMcp(page === 'connect')
    if (!me.user) open('account')
    else {
      loadGraph(undefined)
      setTemplate(visiting && !useStudio ? 'baag' : 'empty')
      open('project', visiting && !useStudio ? 'BAAG' : 'Мой проект')
    }
  }
  async function create(name: string, graph: Graph) {
    const at = !work && graph === catalog ? selectedItem() : null
    const r = await api('projects', { name, graph })
    await refresh()
    await enter(r.id)
    if (at && graph.some((n) => n.id === at)) {
      select(at)
      display('read')
      history.replaceState(null, '', location.pathname + location.search + '#item=' + at)
    }
  }
  async function change(cmd: Action, done?: (id: string, w: Workspace) => void) {
    const intent = uid()
    const result = await api(base + '/change', { intent, cmd })
    const w = await load(p.id)
    close()
    if (done) done(result.id, w)
    else toast('Сохранено')
  }
  function edit(n?: Item) {
    if (visiting) {
      start()
      return
    }
    setEditing(n)
    open('edit')
  }
  async function saveItem(n: Item, b = branch!) {
    try {
      await change(
        {
          op: 'save',
          branch: ref(b),
          note: ((editing ? 'Изменено' : 'Добавлено') + ' · ' + n.title).slice(0, 160),
          items: [n],
          remove: [],
        },
        () => {
          select(n.id)
          if (mode === 'read') setRoute(n.id, false, true)
          else {
            info(true)
            if (mode === 'map' && large) setRoute(n.id, true, true)
          }
          toast('Ветка сохранена')
        },
      )
    } catch (e: any) {
      if (e.status !== 409) throw e
      const w = await fetchWorkspace(base)
      const other = w.p.branches.find((x) => x.id === b.id)!
      setConflict({ branch: other, theirs: head(other).graph, ours: n })
      open('conflict')
    }
  }
  function build() {
    if (!write) {
      start()
      return
    }
    choose(branch?.state === 'open' ? [branch.id] : [])
    open('candidate', branch?.name ?? 'Изменения продукта')
  }
  function newBranch() {
    if (!write) return start()
    open('branch')
  }
  const loginMode = invite ? 'Приглашение в проект' : me.first ? 'Первый владелец' : 'Вход в BAAG'
  const closeModal = () => {
    if (!busy) {
      secret('')
      close()
    }
  }
  function form(
    title: string,
    submit: () => Promise<unknown>,
    content: ReactNode,
    action: string,
    disabled = false,
  ) {
    return (
      <Dialog title={title} close={closeModal}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void run(submit)
          }}
        >
          {content}
          <Message error={error} />
          <footer>
            <button type="button" className="btn" onClick={closeModal}>
              Отмена
            </button>
            <button className="btn primary" disabled={busy || disabled}>
              {busy ? 'Подождите…' : action}
            </button>
          </footer>
        </form>
      </Dialog>
    )
  }
  const field = (name: string, hint?: string) => (
    <label>
      {name}
      <input
        placeholder={hint}
        required
        autoFocus
        maxLength={160}
        value={draftText}
        onChange={(e) => setText(e.target.value)}
      />
    </label>
  )
  const inputProject = (
    <>
      <label>
        Начать с
        <select
          value={template}
          onChange={(e) => {
            if (modal === 'project' && ['Мой проект', 'BAAG', 'Студия «Форма»'].includes(draftText))
              setText(
                e.target.value === 'baag'
                  ? 'BAAG'
                  : e.target.value === 'studio'
                    ? 'Студия «Форма»'
                    : 'Мой проект',
              )
            setTemplate(e.target.value)
            loadGraph(undefined)
          }}
        >
          <option value="baag">BAAG · вся спецификация платформы</option>
          <option value="studio">Пример · Студия «Форма»</option>
          <option value="empty">Пустой проект</option>
          <option value="import">Импортировать снимок JSON</option>
        </select>
      </label>
      {template === 'import' && (
        <input
          type="file"
          required
          accept=".json"
          onChange={(e) => {
            const f = e.target.files?.[0]
            loadGraph(undefined)
            if (f)
              void run(async () => {
                const data = JSON.parse(await f.text())
                loadGraph(graphSchema.parse(data.graph ?? data))
              })
          }}
        />
      )}
      <small>Начальный состав будет сохранён в отдельной ветке. Релизов пока нет.</small>
    </>
  )
  if (!init)
    return (
      <main className="loading">
        <Brand />
      </main>
    )

  const discussion = current && (
    <>
      {' '}
      {revision?.questions
        .filter((q) => q.item === current.id)
        .map((q) => (
          <section key={q.id} className="callout stack">
            <b>{q.author}</b>
            <span>{q.body}</span>
            {q.answer ? (
              <small>
                {q.answeredBy} · {q.answer}
              </small>
            ) : (
              editable &&
              owner && (
                <button
                  className="subtle"
                  onClick={() => {
                    ask(q.id)
                    open('answer')
                  }}
                >
                  Ответить
                </button>
              )
            )}
          </section>
        ))}
      {editable && (
        <section className="stack">
          <button className="btn" onClick={() => open('models')}>
            <BrainCircuit />
            Помощник модели
          </button>
          <div className="spread">
            <button className="subtle" onClick={() => open('question')}>
              <MessageSquareText />
              Задать вопрос
            </button>
            <button
              className="icon red"
              title="Удалить"
              aria-label="Удалить"
              onClick={() => open('remove')}
            >
              <Trash2 />
            </button>
          </div>
        </section>
      )}
    </>
  )
  const appPage = (
    <>
      <div className="toolbar">
        <div className="crumbs">
          <button className="icon mobile" aria-label="Меню" onClick={() => setSide(true)}>
            <Menu />
          </button>
          <span>{p.name}</span>
          <ChevronRight size={15} />
          <strong>{nav[page][0]}</strong>
        </div>
        <div className="flow">
          {visiting ? (
            <>
              {me.first && page !== 'connect' ? (
                <button className="btn setupLink" onClick={connectFirst}>
                  <Cable />
                  Начать с MCP
                </button>
              ) : (
                <span className="demo">Режим просмотра</span>
              )}
              <button className="btn primary" onClick={start}>
                {me.first || me.user ? 'Начать работу' : 'Войти'}
                <ArrowRight />
              </button>
            </>
          ) : (
            <>
              <button
                className="icon"
                title="Экспортировать снимок"
                aria-label="Экспортировать снимок"
                onClick={() => open('export')}
              >
                <Download />
              </button>
              {owner &&
                page === 'graph' &&
                candidate &&
                !candidate.published &&
                !candidate.rejection &&
                !candidate.stale && (
                  <button
                    className="btn"
                    onClick={() => {
                      if (mode !== 'report') switchMode('report')
                      else document.getElementById('owner-decision')?.focus()
                    }}
                  >
                    {mode === 'report' ? 'К решению' : 'Обзор кандидата'}
                    <ArrowRight />
                  </button>
                )}
              {write &&
                ((page === 'graph' && !candidate) || page === 'branches' || page === 'releases') && (
                  <button className="btn primary" onClick={build}>
                    <GitPullRequest />
                    Собрать кандидата
                  </button>
                )}
            </>
          )}
        </div>
      </div>
      {!modal && <Message error={error} />}
      {page === 'graph' && (
        <>
          <div className="workhead">
            <div>
              <div className="flow">
                <button className="version" title="Выбрать версию" onClick={() => open('versions')}>
                  <GitBranch />
                  <b>{name}</b>
                  <ChevronDown />
                </button>
                <span className="pill">{status}</span>
              </div>
              <small>
                {words(graph.length, 'элемент', 'элемента', 'элементов')}
                <span className="dot">·</span>
                {words(
                  graph.reduce((n, i) => n + i.links.length, 0),
                  'связь',
                  'связи',
                  'связей',
                )}
              </small>
            </div>
            <div className="flow">
              <div className="tabs">
                {large && (
                  <button className={mode === 'read' ? 'on' : ''} onClick={() => read(current?.id ?? '')}>
                    <BookOpen />
                    Чтение
                  </button>
                )}
                {candidate && (
                  <button
                    className={mode === 'report' ? 'on' : ''}
                    onClick={() => switchMode('report')}
                    title="Презентация"
                  >
                    <BookOpen />
                    Обзор
                  </button>
                )}
                <button className={mode === 'map' ? 'on' : ''} onClick={mapView}>
                  <Network />
                  Карта
                </button>
                <button className={mode === 'list' ? 'on' : ''} onClick={() => switchMode('list')}>
                  <List />
                  Список
                </button>
                <button
                  aria-label="Сравнение"
                  className={mode === 'changes' ? 'on' : ''}
                  title="Сравнение"
                  onClick={() => switchMode('changes')}
                >
                  <GitCompareArrows />
                </button>
              </div>
              <button className="btn" onClick={() => open('checks')} title="Проверить структуру">
                {issues.length ? (
                  <AlertTriangle className="orange" />
                ) : (
                  <CheckCircle2 className="green" />
                )}
                <span className="wideText">Проверка</span>
                {issues.length || null}
              </button>
            </div>
          </div>

          <div className="stage">
            {mode === 'read' ? (
              <Library
                key={locationKey}
                {...{ graph, current, name: p.name }}
                pick={(id) => read(id)}
                add={editable ? () => edit() : undefined}
                actions={
                  editable ? (
                    <button className="btn primary" onClick={() => edit(current)}>
                      <SquarePen />
                      Изменить
                    </button>
                  ) : undefined
                }
                onMap={mapView}
                discussion={discussion}
              />
            ) : mode === 'report' && candidate ? (
              <div className="scroll">
                <Report
                  key={candidate.id}
                  preview={visiting}
                  c={candidate}
                  p={p}
                  open={(k) => {
                    if (large) read(k)
                    else {
                      display('list')
                      pick(k)
                    }
                  }}
                  exportRelease={() =>
                    run(async () => {
                      const r = await api(base + '/releases/' + candidate.published + '/export')
                      download(r, 'R' + r.release + '.json')
                    })
                  }
                  owner={owner}
                  write={!!write}
                  reject={(reason) => open('return', reason)}
                  recheck={() => run(() => change({ op: 'recheck', candidate: candidate.id }))}
                  publish={() => open(me.user?.passkey || me.localPassword ? 'confirm' : 'passkey')}
                  copy={() =>
                    run(async () => {
                      await navigator.clipboard.writeText(
                        location.origin + location.pathname + location.search,
                      )
                      toast('Ссылка скопирована')
                    })
                  }
                />
              </div>
            ) : mode === 'changes' ? (
              <div className="scroll">
                <div className="document">
                  <Changes before={before} after={graph} />
                </div>
              </div>
            ) : (
              <>
                <div className={'graphZone ' + mode + (large ? ' large' : '')}>
                  <div className="tools">
                    <div className="search">
                      <Search />
                      <input
                        placeholder="Найти элемент"
                        aria-label="Найти элемент"
                        value={filter}
                        onChange={(e) => search(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') search('')
                          if (e.key === 'Enter' && filter.trim() && present.length) {
                            pick(present[0].id)
                            if (mode === 'map') search('')
                          }
                        }}
                      />
                      {filter && (
                        <button className="icon" aria-label="Очистить" onClick={() => search('')}>
                          <X />
                        </button>
                      )}
                      {filter && mode === 'map' && (
                        <div className="results">
                          {!present.length && <small>Ничего не найдено</small>}
                          {present.map((n) => (
                            <Row
                              key={n.id}
                              n={n}
                              onClick={() => {
                                pick(n.id)
                                search('')
                              }}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                    {editable || visiting ? (
                      <button className="btn" onClick={() => edit()}>
                        <Plus />
                        Элемент
                      </button>
                    ) : (
                      write && (
                        <button className="btn" onClick={newBranch}>
                          <GitBranch />
                          Новая ветка
                        </button>
                      )
                    )}
                  </div>
                  {!graph.length ? (
                    <Empty>
                      <h2>Начните с цели</h2>
                      <p>
                        Опишите, что должно измениться для клиента. Затем добавьте процесс и участников.
                      </p>
                      {editable && (
                        <button className="btn primary" onClick={() => open('process')}>
                          <Plus />
                          Описать процесс
                        </button>
                      )}
                    </Empty>
                  ) : mode === 'map' ? (
                    <GraphMap graph={graph} selected={current?.id} pick={pick} />
                  ) : (
                    <div className="scroll items">
                      {present.map((n) => (
                        <div key={n.id} className={focus === n.id ? 'chosen' : ''}>
                          <Row
                            n={n}
                            extra={labels[n.kind] + ' · ' + n.text.slice(0, 125)}
                            onClick={() => pick(n.id)}
                          />
                        </div>
                      ))}
                      {!present.length && <Empty>Ничего не найдено</Empty>}
                    </div>
                  )}
                </div>
                {current && (
                  <aside className={'inspector ' + (mobileInfo ? 'visible' : '')} key={current.id}>
                    <div className="spread">
                      <Tag kind={current.kind} />
                      <div className="flow">
                        {(editable || visiting) && (
                          <button
                            className="icon"
                            title="Изменить"
                            aria-label="Изменить"
                            onClick={() => edit(current)}
                          >
                            <SquarePen />
                          </button>
                        )}
                        <button
                          className="icon"
                          title="Закрыть карточку"
                          aria-label="Закрыть карточку"
                          onClick={() => {
                            pick('')
                          }}
                        >
                          <X />
                        </button>
                      </div>
                    </div>
                    <h2>{current.title}</h2>
                    {current.context && (
                      <small className="context">
                        <FileStack />
                        {current.context}
                      </small>
                    )}
                    {large ? (
                      <>
                        <button className="subtle readFull" onClick={() => read(current.id)}>
                          <BookOpen />
                          Читать полностью · {current.id}
                        </button>
                        <RichText text={summaryText(current.text)} pick={(id) => read(id)} />
                      </>
                    ) : (
                      <p className="bodyText">{current.text || 'Нет описания'}</p>
                    )}
                    {current.table && (
                      <section>
                        <h4>Условия · {current.table.unit}</h4>
                        <div className="bands">
                          {current.table.rows.map((r, i) => (
                            <div key={i}>
                              <b>{interval(r)}</b>
                              <span>{r.result}</span>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                    <Expectations item={current} />
                    {current.sample && (
                      <section className="callout">
                        {current.sample.input} → {current.sample.expected}
                      </section>
                    )}
                    <section className="links">
                      <h4>Связи</h4>
                      {current.links.map((l, i) => {
                        const n = graph.find((x) => x.id === l.to)
                        return n ? (
                          <Row
                            key={i}
                            n={n}
                            extra={'→ ' + relations[l.type]}
                            onClick={() => pick(n.id)}
                          />
                        ) : (
                          <small key={i}>Нет элемента · {l.to}</small>
                        )
                      })}
                      {graph.map((n) =>
                        n.links
                          .filter((l) => l.to === current.id)
                          .map((l, i) => (
                            <Row
                              key={n.id + i}
                              n={n}
                              extra={'← ' + relations[l.type]}
                              onClick={() => pick(n.id)}
                            />
                          )),
                      )}
                      {!current.links.length &&
                        !graph.some((n) => n.links.some((l) => l.to === current.id)) && (
                          <small>Нет связей</small>
                        )}
                    </section>
                    {current.source && <small>Источник · {current.source}</small>}
                    {discussion}
                  </aside>
                )}
              </>
            )}
          </div>
        </>
      )}
      {page !== 'graph' && (
        <div key={page} className="scroll">
          <div className="document">
            <div className="spread">
              <h1>{nav[page][0]}</h1>
              {page === 'branches' && !viewer && (
                <button className="btn primary" onClick={newBranch}>
                  <Plus />
                  Новая ветка
                </button>
              )}
            </div>
            {page === 'branches' && (
              <>
                <p>Изменения в черновике не затрагивают действующий релиз.</p>
                {p.branches.toReversed().map((b) => (
                  <section className="panel stack" key={b.id}>
                    <div className="spread">
                      <button className="textBtn" onClick={() => view(b.id)}>
                        <GitBranch />
                        {b.name}
                        <ChevronRight />
                      </button>
                      <span className="pill">
                        {{ open: 'Черновик', released: 'Выпущена', archived: 'Архив' }[b.state]}
                      </span>
                    </div>
                    <small>
                      Основа R{b.base} · v{b.versions.length} · {head(b).author} · {when(head(b).time)}
                    </small>
                    {head(b)
                      .questions.filter((q) => !q.answer)
                      .map((q) => (
                        <div className="callout spread" key={q.id}>
                          <span>{q.body}</span>
                          {owner && b.state === 'open' && (
                            <button
                              className="subtle"
                              onClick={() => {
                                view(b.id)
                                ask(q.id)
                                open('answer')
                              }}
                            >
                              Ответить
                            </button>
                          )}
                        </div>
                      ))}
                    {b.state !== 'released' && write && (
                      <div className="flow wrap">
                        {b.base !== p.releases.length && (
                          <button
                            className="btn"
                            onClick={() =>
                              run(() => change({ op: 'rebase', base: p.releases.length, branch: ref(b) }))
                            }
                          >
                            Обновить до R{p.releases.length}
                          </button>
                        )}
                        <button
                          className="subtle"
                          onClick={() => run(() => change({ op: 'archive', branch: ref(b) }))}
                        >
                          {b.state === 'open' ? 'В архив' : 'Открыть снова'}
                        </button>
                      </div>
                    )}
                  </section>
                ))}
              </>
            )}
            {page === 'releases' && (
              <>
                <p>
                  Каждый релиз сохраняет свой снимок спецификации. Для восстановления создаётся ветка,
                  которую нужно провести через проверку и утверждение.
                </p>
                {!p.candidates.length && (
                  <Empty>
                    <p>Кандидатов пока нет</p>
                    {visiting && (
                      <button className="btn" onClick={start}>
                        Начать работу
                      </button>
                    )}
                  </Empty>
                )}
                {p.candidates.toReversed().map((c) => (
                  <section key={c.id} className="panel stack">
                    <div className="spread">
                      <button className="textBtn" onClick={() => view(c.id)}>
                        <GitPullRequest />
                        {c.published ? 'R' + c.published : 'RC-' + c.num} · {c.name}
                        <ChevronRight />
                      </button>
                      <span className="pill">{stateOf(c)}</span>
                    </div>
                    <small>
                      {c.author} · {when(c.time)} · Проверка №{c.review}
                    </small>
                    {!!c.published && write && c.published < p.releases.length && (
                      <button
                        className="subtle"
                        onClick={() =>
                          run(() =>
                            change(
                              {
                                op: 'branch',
                                name: 'Восстановить R' + c.published,
                                base: p.releases.length,
                                from: c.published,
                              },
                              (id, w) => view(id, w.p),
                            ),
                          )
                        }
                      >
                        <RotateCcw />
                        Восстановить через ветку
                      </button>
                    )}
                  </section>
                ))}
              </>
            )}
            {page === 'history' &&
              p.events.map((e, i) => (
                <div className="event" key={i}>
                  <History />
                  <div>
                    {e.what}
                    <small>
                      {e.actor} · {when(e.time)}
                    </small>
                  </div>
                </div>
              ))}
            {page === 'connect' &&
              (work ? (
                <Connections
                  key={p.id}
                  {...{ work, me, run, busy }}
                  reload={() => load(p.id)}
                  settings={() => go('settings')}
                />
              ) : (
                <SetupIntro first={!!me.first} logged={!!me.user} start={connectFirst} />
              ))}
            {page === 'settings' &&
              (work ? (
                <Settings {...{ work, me, run, busy, refresh }} reload={() => load(p.id)} />
              ) : (
                <Empty>
                  <p>Приглашения и подтверждение релиза станут доступны после входа.</p>
                  <button className="btn" onClick={start}>
                    Начать работу
                  </button>
                </Empty>
              ))}
          </div>
        </div>
      )}
    </>
  )
  return (
    <>
      <div className="shell">
        {side && <button className="overlay" aria-label="Закрыть меню" onClick={() => setSide(false)} />}
        <aside className={'rail ' + (side ? 'visible' : '')}>
          <Brand />
          <ProjectSwitch
            me={me}
            current={work?.p.id}
            name={p.name}
            busy={busy}
            start={start}
            choose={(id) => {
              setSide(false)
              if (work?.p.id === id) return
              const setup = new URLSearchParams(location.search).get('setup')
              void run(async () => {
                await enter(id)
                if (page === 'connect') go('connect', setup)
              })
            }}
          />
          <h4>Проект</h4>
          {(Object.keys(nav) as Page[]).map((k) => {
            const [title, Icon] = nav[k]
            return (
              <button key={k} className={'nav ' + (k === page ? 'on' : '')} onClick={() => go(k)}>
                <Icon />
                {title}
                {k === 'branches' && <span>{active.length}</span>}
                {k === 'releases' && p.releases.length > 0 && <span>{p.releases.length}</span>}
              </button>
            )
          })}
          <div className="spacer" />
          <div className="local">
            <span />
            Локальный режим
          </div>
          <div className="identity">
            <button className="flow" onClick={() => (me.user ? go('settings') : start())}>
              <span className="avatar">
                <UserRound />
              </span>
              <div>
                {me.user?.name ?? 'Гость'}
                <small>
                  {work ? roles[work.role] : useStudio ? 'Демо-проект' : 'Открытая спецификация'}
                </small>
              </div>
            </button>
            {me.user && (
              <button
                className="icon"
                aria-label="Выйти"
                title="Выйти"
                onClick={() =>
                  run(async () => {
                    await api('logout', {})
                    location.assign('/')
                  })
                }
              >
                <LogOut />
              </button>
            )}
          </div>
        </aside>
        <main className="main">{appPage}</main>
      </div>
      {notification && (
        <div className="toast" role="status">
          <CheckCircle2 />
          {notification}
        </div>
      )}
      {modal === 'account' &&
        form(
          loginMode,
          async () => {
            const first = me.first
            const r = await api('login', { name: login, password, invite })
            secret('')
            const m = await refresh()
            if (first && !invite)
              await create(
                firstName.trim() ||
                  (template === 'baag'
                    ? 'BAAG'
                    : template === 'studio'
                      ? 'Студия «Форма»'
                      : 'Мой проект'),
                initialGraph(),
              )
            else if (
              afterLogin &&
              !invite &&
              !params.has('project') &&
              (m.projects.length === 0 || setupBaag || publicReview)
            ) {
              open('project', setupBaag || publicReview ? 'BAAG' : 'Мой проект')
              return
            } else if (m.projects.length)
              await enter(
                r.project ?? params.get('project') ?? m.projects[0].id,
                params.get('candidate') ?? params.get('branch') ?? undefined,
                true,
              )
            else open('project', 'Мой проект')
            if (!invite && afterLogin && (first || m.projects.length)) go('connect', params.get('setup'))
          },
          <>
            <p>
              {invite
                ? 'Введите логин из приглашения и свой пароль. Если вы здесь впервые, придумайте пароль.'
                : me.first
                  ? 'Создайте локальную учётную запись. Первый пользователь управляет проектом и подключениями моделей для всей установки.'
                  : 'Используйте свою локальную учётную запись.'}
            </p>
            <label>
              Логин
              <input
                autoFocus
                autoComplete="username"
                required
                minLength={2}
                maxLength={64}
                value={login}
                onChange={(e) => setLogin(e.target.value)}
              />
            </label>
            <label>
              Пароль
              <input
                type="password"
                required
                minLength={10}
                maxLength={256}
                autoComplete={me.first ? 'new-password' : 'current-password'}
                placeholder="Не менее 10 символов"
                value={password}
                onChange={(e) => secret(e.target.value)}
              />
            </label>
            {me.first && (
              <label>
                Название проекта
                <input
                  maxLength={160}
                  value={firstName}
                  placeholder={
                    template === 'baag' ? 'BAAG' : template === 'studio' ? 'Студия «Форма»' : 'Мой проект'
                  }
                  onChange={(e) => nameFirst(e.target.value)}
                />
              </label>
            )}
            {me.first && inputProject}
            {me.first && (
              <label className="check">
                <input type="checkbox" checked={afterLogin} onChange={(e) => viaMcp(e.target.checked)} />
                После создания подключить агента по MCP
              </label>
            )}
          </>,
          me.first ? 'Создать проект' : invite ? 'Принять приглашение' : 'Войти',
          me.first && template === 'import' && !imported,
        )}
      {modal === 'project' &&
        form(
          'Новый проект',
          async () => {
            await create(draftText, initialGraph())
            if (afterLogin) go('connect', params.get('setup'))
          },
          <>
            {field('Название нового проекта')}
            {inputProject}
          </>,
          'Создать проект',
          template === 'import' && !imported,
        )}
      {modal === 'branch' &&
        form(
          'Новая ветка',
          () =>
            change({ op: 'branch', name: draftText, base: p.releases.length }, (id, w) => view(id, w.p)),
          <>
            <p>
              {p.releases.length
                ? 'Основа · R' + p.releases.length
                : 'Без выпущенных версий ветка будет пустой.'}
            </p>
            {field('Название ветки', 'Например, перенос занятия')}
          </>,
          'Открыть ветку',
        )}
      {modal === 'process' && (
        <Process
          {...{ busy, error }}
          close={closeModal}
          save={(items) =>
            run(() =>
              change(
                { op: 'save', branch: ref(branch!), note: 'Описание процесса', items, remove: [] },
                () => {
                  pick(items[0].id)
                  toast('Описание сохранено')
                },
              ),
            )
          }
        />
      )}
      {modal === 'edit' && (
        <Editor
          graph={graph}
          initial={editing}
          save={(n) => run(() => saveItem(n))}
          close={closeModal}
          busy={busy}
          error={error}
        />
      )}
      {modal === 'candidate' &&
        form(
          'Собрать кандидата',
          () =>
            change(
              {
                op: 'build',
                name: draftText,
                base: p.releases.length,
                branches: active.filter((b) => branchChoice.includes(b.id)).map(ref),
              },
              (id, w) => view(id, w.p),
            ),
          <>
            {field('Название релиза')}
            <p>Выберите ветки для проверки. Решение о выпуске владелец примет отдельно.</p>
            {!active.length && (
              <button className="btn" type="button" onClick={newBranch}>
                Создать ветку
              </button>
            )}
            {active.map((b) => (
              <label className="check" key={b.id}>
                <input
                  type="checkbox"
                  checked={branchChoice.includes(b.id)}
                  onChange={(e) =>
                    choose(
                      e.target.checked ? [...branchChoice, b.id] : branchChoice.filter((i) => i !== b.id),
                    )
                  }
                />
                {b.name} · v{b.versions.length} {b.base !== p.releases.length && '· Обновите основу'}
              </label>
            ))}
          </>,
          'Собрать и проверить',
          !branchChoice.length,
        )}
      {modal === 'checks' && (
        <Dialog title="Проверка спецификации" close={close}>
          <Checks
            issues={candidate?.issues ?? issues}
            g={graph}
            pick={(k) => {
              close()
              if (large) read(k)
              else {
                display('list')
                pick(k)
              }
            }}
          />
        </Dialog>
      )}
      {modal === 'versions' && (
        <Dialog title="Версии спецификации" close={close}>
          <div className="stack">
            {p.releases.toReversed().map((r) => (
              <button className="textBtn" onClick={() => view(r.candidate)} key={r.num}>
                R{r.num} · {p.candidates.find((c) => c.id === r.candidate)?.name}
              </button>
            ))}
            {p.branches.map((b) => (
              <details key={b.id} open={b === branch}>
                <summary>
                  {b.name}
                  <small>v{b.versions.length}</small>
                </summary>
                {b.versions
                  .map((v, i) => (
                    <button
                      key={i}
                      className="row"
                      onClick={() => {
                        view(b.id)
                        setVersion(i === b.versions.length - 1 ? 0 : i + 1)
                        select(largeGraph(v.graph) ? '' : (v.graph[0]?.id ?? ''))
                      }}
                    >
                      v{i + 1}
                      <span>
                        {v.note}
                        <small>
                          {v.author} · {when(v.time)}
                        </small>
                      </span>
                    </button>
                  ))
                  .reverse()}
              </details>
            ))}
            {write && (
              <button className="btn" onClick={newBranch}>
                Новая ветка
              </button>
            )}
          </div>
        </Dialog>
      )}
      {modal === 'question' &&
        current &&
        form(
          'Вопрос владельцу',
          () => change({ op: 'question', branch: ref(branch!), item: current.id, body: draftText }),
          <>
            {field('Что нужно уточнить?')}
            <small>До ответа владельца выпуск будет заблокирован.</small>
          </>,
          'Задать вопрос',
        )}
      {modal === 'answer' &&
        form(
          'Ответ владельца',
          () => change({ op: 'answer', branch: ref(branch!), question, answer: draftText }),
          <>
            <p>{revision?.questions.find((q) => q.id === question)?.body}</p>
            {field('Решение')}
          </>,
          'Сохранить решение',
        )}
      {modal === 'remove' &&
        current &&
        form(
          'Удалить элемент?',
          () =>
            change({
              op: 'save',
              branch: ref(branch!),
              items: [],
              remove: [current.id],
              note: ('Удалено · ' + current.title).slice(0, 160),
            }),
          <p>«{current.title}» останется в истории. Проверьте входящие ссылки перед выпуском.</p>,
          'Удалить из ветки',
        )}
      {modal === 'return' &&
        candidate &&
        form(
          'Вернуть кандидата',
          () => change({ op: 'return', candidate: candidate.id, reason: draftText }),
          <>
            <p>Ветка останется открытой. Для выпуска после исправлений потребуется новый кандидат.</p>
            <label>
              Что нужно доработать?
              <textarea
                required
                autoFocus
                maxLength={160}
                value={draftText}
                onChange={(e) => setText(e.target.value)}
                rows={4}
                placeholder="Например, отделите требования к редактору от планов автоматизации."
              />
              <small>{draftText.length} / 160</small>
            </label>
          </>,
          'Вернуть',
        )}
      {modal === 'passkey' && (
        <Dialog title="Нужен ключ доступа" close={close}>
          <div className="stack">
            <p>
              Для первого выпуска привяжите ключ в настройках. Затем вернитесь к кандидату через
              «Спецификация».
            </p>
            <button className="btn primary" onClick={() => go('settings')}>
              Открыть настройки
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'confirm' && candidate && (
        <ReleaseDialog
          c={candidate}
          p={p}
          me={me}
          close={close}
          finish={async (num) => {
            const w = await load(p.id)
            view(w.p.releases[num - 1].candidate, w.p)
            toast('Спецификация R' + num + ' выпущена')
          }}
        />
      )}
      {modal === 'models' && current && work && branch && (
        <Advisor
          {...{ current, me, work, graph, branch, close: closeModal, error, run, busy }}
          question={(other) =>
            open(
              'question',
              ('Согласуются ли «' + current.title + '» и «' + other.title + '»?').slice(0, 160),
            )
          }
          draft={(text) => edit({ ...current, text })}
          reload={() => load(p.id)}
        />
      )}
      {modal === 'export' &&
        form(
          'Экспорт снимка',
          async () => {
            download({ format: 'baag-graph-1', name: p.name, version: name, graph })
            close()
          },
          <p>
            В JSON попадут описания, связи и примеры из «{name}». Отдельно храните историю и права
            доступа.
          </p>,
          'Скачать JSON',
        )}
      {modal === 'conflict' && conflict && (
        <Dialog title="Ветка изменилась" close={close}>
          <div className="stack">
            <p>Сохранение остановлено. Сравните версии, прежде чем перенести свои правки.</p>
            <Changes
              before={conflict.theirs.filter((n) => n.id === conflict.ours.id)}
              after={[conflict.ours]}
            />
            <button
              className="btn"
              onClick={() => {
                view(conflict.branch.id)
                pick(conflict.ours.id)
              }}
            >
              Оставить текущую версию
            </button>
            {conflict.branch.state === 'open' && (
              <button className="btn primary" onClick={() => edit(conflict.ours)}>
                Продолжить с моим вариантом
              </button>
            )}
          </div>
        </Dialog>
      )}
    </>
  )
}
const root = createRoot(document.getElementById('root')!)
root.render(
  <main className="loading">
    <Brand />
  </main>,
)
fetch('/baag.json', { cache: 'no-cache' })
  .then(async (r) => {
    if (!r.ok) throw Error('Снимок BAAG недоступен')
    const data = await r.json()
    root.render(<App catalog={graphSchema.parse(data.graph)} />)
  })
  .catch(() =>
    root.render(
      <main className="loading">
        <p>Не удалось загрузить каталог BAAG. Обновите страницу.</p>
      </main>,
    ),
  )
