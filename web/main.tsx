import { version as studioVersion } from '../package.json'
import { msg, languages, switchLanguage, locale, type Language } from './i18n.ts'
import { accessText } from './access.ts'
import { DraftPrototype } from './prototype.tsx'
import { Tour } from './tour.tsx'
import { ProjectSwitch } from './projects.tsx'
import { lazy, Suspense, useState, useMemo, useEffect, useRef, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Waypoints,
  Workflow,
  Languages,
  CirclePlay,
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
  SearchCheck,
} from 'lucide-react'
import '@fontsource-variable/inter/index.css'
import './style.css'
import { type Item, type Graph, uid, graphSchema, Problem } from '../src/graph.ts'
import { checkHistory, historyFormats, type HistoryBundle, openHistory } from '../src/history.ts'
import { maxTransferBytes } from '../src/limits.ts'
import { stableJson } from '../src/stable.ts'
import { readRelease, type Artifact } from '../src/artifact.ts'
import { systemText } from './locales/system.ts'
import { labels, relations, versionLabel } from './terms.ts'
import {
  initialize,
  apply,
  blockers,
  issuesOf,
  fresh,
  waiting,
  releaseGraph,
  head,
  ref,
  type Branch,
  type Action,
} from '../src/workflow.ts'
import { candidateState as stateOf } from './terms.ts'
import { studio, studioName } from '../src/studio.ts'
import { workspace as fetchWorkspace, api, when, words, type Workspace, type Me } from './api.ts'
import { Brand, Dialog, Tag, Empty, Row, Rows, roles, Message } from './ui.tsx'
import { Inspection } from './inspection.tsx'
import { semanticReview } from '../src/carry.ts'
import { saved, unsaved } from './unsaved.ts'
import { useRun, active as underWay, loaded } from './checks-run.ts'
import { Changes, Report, ReleaseDialog } from './review.tsx'
import { ReviewNotice, SpecReview } from './spec-review.tsx'
import { Missing, useMissing } from './missing.tsx'
import { Details, Planned } from './table.tsx'
import { incoming, rebased, rebasedList, withIncoming, type Incoming } from '../src/fixes.ts'
import { Process } from './process.tsx'
import { Editor } from './editor.tsx'
import { lookup } from '../src/search.ts'
import { Outcome, ProgressLine, ReleaseGate } from './work.tsx'
import { editions, nameOf, releaseName } from '../src/development.ts'
import { Library, largeGraph } from './library.tsx'
import { RichText } from './text.tsx'
import { GraphMap } from './map.tsx'
import { MapReader, MapTabs, requestedLens, type Lens } from './explorer.tsx'
import { Connections, SetupIntro } from './connections.tsx'
import { Advisor, Settings } from './settings.tsx'

document.documentElement.lang = locale
document.title = 'BAAG · ' + msg('Specification')
const params = new URLSearchParams(location.search)
const checkRequested = new URLSearchParams(location.hash.slice(1)).get('view') === 'checks'
// Old public links can only open the small, read-only example.
const example = !params.has('project') && params.has('example')
const publicReview = example && params.get('review') === '1'
if (example && params.get('example') === 'baag') {
  const url = new URL(location.href)
  url.searchParams.set('example', 'studio')
  if (url.hash.includes('item=')) url.hash = ''
  history.replaceState(null, '', url)
}
const selectedItem = () => new URLSearchParams(location.hash.slice(1)).get('item')
const tourRequested = () => new URLSearchParams(location.hash.slice(1)).get('view') === 'tour'
const mapRequested = () => new URLSearchParams(location.hash.slice(1)).get('view') === 'map'
const reviewRequested = () => new URLSearchParams(location.hash.slice(1)).get('view') === 'review'
const refusals = { refused: 'Refused', confirmationFailed: 'Confirmation failed' } as const
function setRoute(id: string, map = false, replace = false, tour = false, lens?: Lens) {
  const hash = new URLSearchParams()
  if (id) hash.set('item', id)
  if (map) hash.set('view', 'map')
  // An item on the map without a lens has always linked to its full graph.
  if (map && lens && !(id && lens === 'graph')) hash.set('lens', lens)
  if (tour) hash.set('view', 'tour')
  const url = new URL(location.href)
  url.hash = hash.toString()
  if (url.href === location.href) return
  if (replace) history.replaceState(null, '', url)
  else history.pushState(null, '', url)
}
function publicProject() {
  const project = initialize(
    studioName,
    studio(locale),
    { user: 'demo', role: 'owner', name: 'Example', channel: 'web' },
    locale,
  )
  if (publicReview)
    apply(
      project,
      {
        op: 'build',
        base: 0,
        branches: [ref(project.branches[0])],
        name: msg('Booking cancellation policy'),
      },
      { user: 'preview', name: 'Preview', role: 'editor', channel: 'web' },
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
const ProjectMaintenance = lazy(() =>
  import('./confirm.tsx').then((m) => ({ default: m.ProjectMaintenance })),
)
const Work = lazy(() => import('./work.tsx'))
const nav = {
  graph: [msg('Specification'), Waypoints],
  branches: [msg('Branches'), GitBranch],
  releases: [msg('Releases'), GitPullRequest],
  work: [msg('Release progress'), Workflow],
  history: [msg('Activity'), History],
  connect: [msg('Connections'), Cable],
  settings: [msg('Settings'), Settings2],
} as const
type Page = keyof typeof nav
type Mode = 'tour' | 'read' | 'map' | 'list' | 'changes' | 'report' | 'review'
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

function App() {
  const [projectLanguage, setProjectLanguage] = useState<Language>(locale)
  const [preview] = useState(publicProject)
  const exampleBranch = preview.candidates[0]?.id ?? preview.branches[0].id
  const [me, setMe] = useState<Me>(blank)
  const [work, setWork] = useState<Workspace>()
  const [locationKey, locate] = useState(exampleBranch)
  const [page, show] = useState<Page>(params.has('setup') ? 'connect' : 'graph')
  const [afterLogin, viaMcp] = useState(params.has('setup'))
  const [firstName, nameFirst] = useState('')
  const [mode, display] = useState<Mode>(
    tourRequested()
      ? 'tour'
      : mapRequested() || selectedItem()
        ? 'map'
        : publicReview
          ? 'report'
          : 'tour',
  )
  const [modal, setModal] = useState<Modal>(null)
  const [side, setSide] = useState(false),
    [mobileInfo, info] = useState(false)
  const [focus, select] = useState(() => selectedItem() ?? 'refund')
  const [mapLens, showLens] = useState<Lens | undefined>(requestedLens)
  const [filter, search] = useState('')
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [notification, toast] = useState('')
  const [init, ready] = useState(false)
  const [editing, setEditing] = useState<Item>()
  const [branchChoice, choose] = useState<string[]>([])
  const [draftText, setText] = useState('')
  const [imported, loadGraph] = useState<Graph>()
  const [bundle, loadHistory] = useState<{ file: unknown; contents: HistoryBundle['contents'] }>()
  const [snapshot, setSnapshot] = useState<Artifact>()
  const [template, setTemplate] = useState('empty')
  const defaultName = template === 'studio' ? studioName : (snapshot?.name ?? msg('My project'))
  const [question, ask] = useState('')
  // The item and the links to it when the author began to edit.
  const based = useRef<{ item?: Item; links: Incoming[] }>(undefined)
  const [conflict, setConflict] = useState<{
    theirs: Graph
    ours: Item
    linked: Incoming[]
    branch: Branch
  }>()
  // Outlives new answers, which rebuild the view of the checks.
  const [rationale, explain] = useState({ version: '', text: '' })
  const [linked, relink] = useState<Incoming[]>()
  // The list of gaps reopens after an edit that started there.
  const [resume, comeBack] = useState(false)
  const [version, setVersion] = useState(0)
  const [login, setLogin] = useState(''),
    [password, secret] = useState('')
  const lock = useRef(false)
  // Whether a dialog is open now, for an answer that comes later.
  const dialog = useRef(false)
  dialog.current = !!modal
  // Whether the page was not loaded again because of that.
  const behind = useRef(false)
  useEffect(() => {
    if (modal || !behind.current) return
    behind.current = false
    void renew()
  }, [modal])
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
  const lens = mapLens ?? (graph.some((n) => n.module) ? 'architecture' : 'graph')
  const current = graph.find((n) => n.id === focus)
  const blocks = useMemo(() => blockers(graph, candidate, branch), [graph, candidate, branch])
  const todos = useMissing(graph, blocks)
  const openTodos = todos.filter((t) => !t.accepted)
  const reported = new Set(todos.map((t) => t.message))
  const waits = useMemo(() => waiting(graph), [graph])
  const questions = [
    ...(revision?.questions ?? [])
      .filter((q) => !q.answer && graph.some((n) => n.id === q.item))
      .map((q) => ({ ...q, planned: waits(q) })),
    ...(candidate ? issuesOf(candidate, p) : [])
      .filter((i) => !reported.has(i.message))
      .map((i, n) => ({ id: String(n), item: i.id ?? '', body: systemText(i.message) })),
  ]
  const evidence = candidate ?? revision
  const checked = useMemo(
    () => [...p.branches.flatMap((b) => b.versions), ...p.candidates].some((v) => v.rounds?.length),
    [p],
  )
  const attention = useMemo(() => {
    if (!evidence || (!p.strict && !checked)) return 0
    const { status: s } = semanticReview(
      p,
      evidence,
      candidate ? fresh(candidate) : branch?.state === 'open' && revision === last,
      work?.checkedBy,
    )
    return (
      s.conflicts + s.lost + s.warnings + s.uncertain ||
      (p.strict && s.needsReview && !candidate?.signoff ? 1 : 0)
    )
  }, [p, candidate, evidence, work?.checkedBy])
  const subject = candidate ? { candidate: candidate.id } : branch && { branch: branch.id }
  const hasSemantic = !!(work && (candidate || branch) && !version && graph.length > 0)
  const alerts = openTodos.length + questions.length + attention
  const active = p.branches.filter((b) => b.state === 'open')
  const owner = work?.role === 'owner',
    write = work && work.role !== 'viewer'
  const editable = write && branch?.state === 'open' && !version
  const visiting = !work
  const viewer = work?.role === 'viewer'
  const name = candidate ? versionLabel(p, candidate) + ' · ' + candidate.name : branch?.name
  const present = filter ? lookup(graph, filter, '') : graph
  const initialGraph = () =>
    template === 'studio' ? studio(projectLanguage) : template === 'import' ? (imported ?? []) : []
  const status = visiting
    ? msg('Preview')
    : candidate
      ? stateOf(candidate, p)
      : version
        ? msg('Version') + ' ' + version
        : branch?.state === 'archived'
          ? msg('Archive')
          : branch?.state === 'released'
            ? msg('Closed')
            : msg('Draft')
  function open(modal: Modal, text = '') {
    setText(text)
    setError('')
    setModal(modal)
    setSide(false)
  }
  function close() {
    comeBack(false)
    setModal(null)
    setError('')
  }
  function read(id: string, replace = false) {
    if (id && !graph.some((n) => n.id === id)) {
      setError(msg('Item not found in this version'))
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
    const overview =
      current?.module ||
      (!current && graph.some((n) => n.module)) ||
      (current?.kind === 'decision' &&
        current.links.some((l) => l.type === 'contains' && graph.some((n) => n.id === l.to && n.module)))
    const view = overview ? 'architecture' : current && large ? 'graph' : mapLens
    showLens(view)
    if ((large || ['tour', 'review'].includes(mode)) && !version)
      setRoute(current?.id ?? '', true, false, false, view)
  }
  function tourView() {
    display('tour')
    info(false)
    if (!version) setRoute('', false, false, true)
  }
  function switchMode(next: Mode) {
    display(next)
    info(false)
    if ((large || ['tour', 'review'].includes(mode)) && !version)
      setRoute(next === 'report' ? '' : (current?.id ?? ''), false, true)
  }
  function reviewView(replace = false) {
    close()
    show('graph')
    display('review')
    info(false)
    const url = new URL(location.href)
    url.hash = 'view=review'
    if (url.href !== location.href) history[replace ? 'replaceState' : 'pushState'](null, '', url)
  }
  useEffect(() => {
    function follow() {
      showLens(requestedLens() ?? (mapRequested() && selectedItem() ? 'graph' : undefined))
      const url = new URLSearchParams(location.search)
      if (
        (url.get('project') ?? '') !== (work?.p.id ?? '') ||
        (url.get('candidate') ?? url.get('branch') ?? locationKey) !== locationKey
      ) {
        location.reload()
        return
      }
      const key = selectedItem()
      if (tourRequested()) {
        go('graph')
        display('tour')
        return
      }
      if (reviewRequested()) {
        go('graph')
        display('review')
        return
      }
      if (!large && !key) {
        display('map')
        return
      }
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
    if ((large || mapLens) && mode === 'map' && !version) setRoute(id, true, true, false, lens)
  }
  function view(id: string, pj = p, next?: Mode) {
    const cand = pj.candidates.some((c) => c.id === id)
    show('graph')

    locate(id)
    showLens(undefined)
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
  function readReleased(id: string) {
    view(p.releases.at(-1)!.candidate, p, 'read')
    select(id)
  }
  function go(next: Page, setup?: string | null) {
    setSide(false)
    info(false)
    show(next)
    const url = new URL(location.href)
    if (next === 'work') url.searchParams.set('view', 'work')
    else url.searchParams.delete('view')
    if (next === 'connect') url.searchParams.set('setup', setup ?? url.searchParams.get('setup') ?? 'mcp')
    else url.searchParams.delete('setup')
    history.replaceState(null, '', url)
    close()
  }
  async function load(pid: string) {
    const workspace = await fetchWorkspace('projects/' + pid)
    saved()
    setWork(workspace)
    return workspace
  }
  // The server has said something newer than this page has. It never goes over text that is not
  // saved, an open dialog or a command that runs, and the next answer of the server tries again.
  // A dialog keeps the text that it was opened with. With a newer version behind it the server
  // would take that text for an edit of this newer version.
  async function renew() {
    const free = () => !lock.current && !dialog.current && !unsaved()
    if (!free()) return
    try {
      const next = await fetchWorkspace('projects/' + p.id)
      if (free()) setWork((now) => (now?.p.id === next.p.id ? next : now))
    } catch {}
  }
  async function refresh() {
    const data = await api<Me>('me')
    setMe({ ...blank(), ...data })
    return data
  }
  async function enter(pid: string, requested?: string, restore = false) {
    const { p, lifecycle } = await load(pid)
    if (lifecycle.state !== 'active') {
      history.replaceState(null, '', '/?project=' + pid)
      show('settings')
      setSide(false)
      close()
      return
    }
    const key =
      requested ??
      p.releases.at(-1)?.candidate ??
      p.branches.find((b) => b.state === 'open')?.id ??
      p.branches[0].id
    if (!p.candidates.some((c) => c.id === key) && !p.branches.some((b) => b.id === key))
      throw new Problem(msg('Version not found'))
    const route = restore ? selectedItem() : null
    const onMap = restore && mapRequested()
    const routeLens = onMap ? requestedLens() : undefined
    const onTour = restore && tourRequested()
    const onReview = restore && reviewRequested()
    setSide(false)
    const published = p.candidates.find((c) => c.id === key)
    view(
      key,
      p,
      published?.published && !requested ? (largeGraph(published.graph) ? 'read' : 'map') : undefined,
    )
    if (onTour) {
      display('tour')
      setRoute('', false, true, true)
      return
    }
    if (onReview) {
      reviewView(true)
      return
    }
    if (onMap && !route) {
      showLens(routeLens)
      select('')
      display('map')
      setRoute('', true, true, false, routeLens)
    }
    if (route) {
      const snapshot = published?.graph ?? p.branches.find((b) => b.id === key)?.versions.at(-1)?.graph
      if (snapshot?.some((n) => n.id === route)) {
        select(route)
        display(onMap || !largeGraph(snapshot) ? 'map' : 'read')
        showLens(routeLens ?? (onMap ? 'graph' : undefined))
        setRoute(route, onMap, true, false, routeLens)
      } else setError(msg('Item not found in this version'))
    }
  }
  async function boot() {
    try {
      const m = await refresh()
      if (invite) {
        open('account')
        return
      }
      if (example) return
      if (!m.user) {
        if (params.has('project')) open('account')
        return
      }
      if (params.has('setup') && !params.has('project') && m.projects.length === 0) {
        open('project', msg('My project'))
        return
      }
      const pid = params.get('project') ?? m.projects[0]?.id
      if (pid && m.projects.some((i) => i.id === pid))
        await enter(pid, params.get('candidate') ?? params.get('branch') ?? undefined, true)
      else if (pid) throw new Error(msg('No access to project'))
      else open('project', msg('My project'))
      if (pid && params.has('setup')) go('connect', params.get('setup'))
      else if (pid && ['work', 'delivery'].includes(params.get('view') ?? '')) go('work')
      else if (pid && checkRequested) open('checks')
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
    let left = false
    const free = () => !left && !lock.current && !unsaved()
    async function reload() {
      if (!free()) return
      try {
        const next = await fetchWorkspace('projects/' + p.id)
        if (free()) setWork(next)
      } catch (e: any) {
        if ([401, 403].includes(e.status) && free()) location.assign('/')
      }
    }
    if (modal) return
    window.addEventListener('focus', reload)
    return () => {
      left = true
      window.removeEventListener('focus', reload)
    }
  }, [p.id, modal])
  // The page shows the state before a run of checks until it ends. Then it loads the
  // answers, but never over text that is not saved, and tries again if that fails.
  const checking = useRun()
  const answered = checking && !underWay(checking) && !checking.loaded && checking.project === work?.p.id
  const [delay, postpone] = useState<'text' | 'network' | 'access'>()
  const takeNow = useRef(() => {})
  useEffect(() => {
    if (!answered || busy || (modal && modal !== 'checks')) return
    let left = false
    let tries = 0
    let turn = 0
    let timer: ReturnType<typeof setTimeout>
    async function take(anyway = false) {
      clearTimeout(timer)
      const own = ++turn
      const held = () => {
        if (anyway || !unsaved()) return false
        postpone('text')
        timer = setTimeout(take, 500)
        return true
      }
      if (held()) return
      try {
        const next = await fetchWorkspace('projects/' + checking!.project)
        if (left || own !== turn || held()) return
        const c = next.p.candidates.find((c) => c.id === checking!.subject)
        const b = next.p.branches.find((b) => b.id === checking!.subject)
        setWork(next)
        loaded(
          checking!,
          c
            ? { revision: c.review, stale: !!c.stale }
            : b && { revision: b.versions.length, stale: b.versions.length !== checking!.revision },
        )
        if (!modal && checking!.state === 'failed')
          toast(msg('The checks have ended early. Open them to see why.'))
      } catch (e: any) {
        if (left || own !== turn) return
        if ([401, 403].includes(e.status)) return postpone('access')
        postpone('network')
        timer = setTimeout(take, Math.min(30000, 1000 * 2 ** tries++))
      }
    }
    takeNow.current = () => void take(true)
    void take()
    return () => {
      left = true
      clearTimeout(timer)
      postpone(undefined)
    }
  }, [answered, busy, modal])
  const delayed = delay && (
    <>
      <span>
        {delay === 'text'
          ? msg('The answers of the checks are ready. This page has text that is not saved, so it waits.')
          : delay === 'access'
            ? msg('The answers of the checks are saved, but this page has no access any more.')
            : msg(
                'The answers of the checks are saved, but the page could not load them. It tries again.',
              )}
      </span>
      <button
        className="btn"
        onClick={() => (delay === 'access' ? location.assign('/') : takeNow.current())}
      >
        {delay === 'access'
          ? msg('Open the start page')
          : delay === 'text'
            ? msg('Show the answers, the text may be lost')
            : msg('Load now')}
      </button>
    </>
  )
  // Refresh counters at the UTC boundary without replacing an open draft.
  useEffect(() => {
    const reset = Object.values(work?.quotas ?? {}).find((q) => q?.reset)?.reset
    if (!reset || !work) return
    const timer = setTimeout(
      () => {
        void fetchWorkspace(base)
          .then((next) =>
            setWork((current) =>
              current === work ? { ...current, quotas: next.quotas, calls: next.calls } : current,
            ),
          )
          .catch(() => {})
      },
      Math.max(1000, reset - Date.now() + 250),
    )
    return () => clearTimeout(timer)
  }, [work])
  async function run(fn: () => Promise<unknown>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e: any) {
      if (e.status === 401 && me.user) location.assign('/')
      else setError(e.message || msg('Error'))
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  function connectFirst() {
    if (me.user && me.projects.length > 0) {
      run(async () => {
        await enter(me.projects[0].id)
        go('connect')
      })
    } else startProject(true)
  }
  function startProject(connect: boolean) {
    viaMcp(connect)
    loadGraph(undefined)
    loadHistory(undefined)
    setSnapshot(undefined)
    setTemplate('empty')
    setProjectLanguage(locale)
    open(me.user ? 'project' : 'account', msg('My project'))
  }
  function start() {
    startProject(page === 'connect')
  }
  async function create(name: string, graph: Graph) {
    const r =
      template === 'import' && bundle
        ? await api('transfer', { name, history: bundle.file })
        : await api('projects', { name, graph, language: projectLanguage })
    await refresh()
    await enter(r.id)
  }
  async function change(cmd: Action, done?: (id: string, w: Workspace) => void) {
    const intent = uid()
    const result = await api(base + '/change', { intent, cmd })
    const w = await load(p.id)
    close()
    if (done) done(result.id, w)
    else toast(msg('Saved'))
  }
  // Saves several items in one revision and leaves the current dialog open.
  async function saveItems(items: Graph, note: string) {
    try {
      await api(base + '/change', {
        intent: uid(),
        cmd: { op: 'save', branch: ref(branch!), note: note.slice(0, 160), items, remove: [] },
      })
    } finally {
      await load(p.id)
    }
  }
  function edit(n?: Item, links?: Incoming[]) {
    if (visiting) {
      start()
      return
    }
    setEditing(n)
    relink(links)
    based.current = {
      item: graph.find((x) => x.id === n?.id),
      links: n ? incoming(graph, n.id) : [],
    }
    open('edit')
  }
  async function saveItem(n: Item, links: Incoming[], b = branch!) {
    const back = resume
    try {
      await change(
        {
          op: 'save',
          branch: ref(b),
          note: ((editing ? msg('Changed') : msg('Added')) + ' · ' + n.title).slice(0, 160),
          items: [n, ...withIncoming(graph, n.id, links)],
          remove: [],
        },
        () => {
          if (back) return open('checks')
          select(n.id)
          if (mode === 'read') setRoute(n.id, false, true)
          else {
            info(true)
            if (mode === 'map' && large) setRoute(n.id, true, true, false, lens)
          }
          toast(msg('Branch saved'))
        },
      )
    } catch (e: any) {
      if (e.status !== 409) throw e
      const w = await fetchWorkspace(base)
      const other = w.p.branches.find((x) => x.id === b.id)!
      const theirs = head(other).graph
      const mine = based.current ?? { links: [] }
      setConflict({
        branch: other,
        theirs,
        ours: rebased(
          mine.item,
          n,
          theirs.find((x) => x.id === n.id),
        ),
        linked: rebasedList(mine.links, links, incoming(theirs, n.id)),
      })
      // From here on the page and the next save rest on what is there now.
      saved()
      setWork(w)
      open('conflict')
    }
  }
  function build() {
    if (!write) {
      start()
      return
    }
    choose(branch?.state === 'open' ? [branch.id] : [])
    open('candidate', branch?.name ?? msg('Product changes'))
  }
  function newBranch() {
    if (!write) return start()
    open('branch')
  }
  const loginMode = invite
    ? msg('Project invitation')
    : me.first
      ? msg('First owner')
      : msg('Sign in to BAAG')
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
              {msg('Cancel')}{' '}
            </button>
            <button className="btn primary" disabled={busy || disabled}>
              {busy ? msg('Please wait…') : action}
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
        {msg('Start with')}{' '}
        <select
          aria-label={msg('Start with')}
          value={template}
          disabled={busy}
          onChange={(e) => {
            if (modal === 'project' && draftText === defaultName)
              setText(e.target.value === 'studio' ? studioName : msg('My project'))
            setTemplate(e.target.value)
            loadGraph(undefined)
            loadHistory(undefined)
            setSnapshot(undefined)
          }}
        >
          <option value="empty">{msg('Empty project')}</option>
          <option value="studio">{msg('Example · Forma Studio')}</option>
          <option value="import">{msg('Import snapshot or history (JSON)')}</option>
        </select>
      </label>
      <label>
        {msg('Project language')}
        <select
          aria-label={msg('Project language')}
          disabled={!!bundle}
          value={projectLanguage}
          onChange={(e) => setProjectLanguage(e.target.value as Language)}
        >
          {Object.entries(languages).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
        <small>
          {msg('Sets the language for new content and MCP agents. Existing text stays as written.')}
        </small>
      </label>
      {template === 'import' && (
        <input
          type="file"
          aria-label={msg('Snapshot or project history')}
          disabled={busy}
          required
          accept=".json"
          onChange={(e) => {
            const f = e.target.files?.[0]
            loadHistory(undefined)
            loadGraph(undefined)
            setSnapshot(undefined)
            if (modal === 'project' && draftText === defaultName) setText(msg('My project'))
            if (f)
              void run(async () => {
                if (f.size > maxTransferBytes) throw new Error(msg('This file is too large.'))
                try {
                  const data = JSON.parse(await f.text())
                  if (historyFormats.includes(data?.contents?.format)) {
                    const archive = openHistory(data)
                    const raw = new TextEncoder().encode(stableJson(archive.signed))
                    const digest = await crypto.subtle.digest('SHA-256', raw)
                    const hex = Array.from(new Uint8Array(digest), (b) =>
                      b.toString(16).padStart(2, '0'),
                    ).join('')
                    if (hex !== archive.digest) throw new Error()
                    checkHistory(archive.contents)
                    loadHistory({ file: data, contents: archive.contents })
                    setProjectLanguage(archive.contents.language)
                    loadGraph([])
                  } else if (data?.format === 'baag-release-1') {
                    const release = readRelease(data)
                    setSnapshot(release)
                    if (release.language) setProjectLanguage(release.language)
                    if (modal === 'project' && draftText === defaultName) setText(release.name)
                    loadGraph(release.graph)
                  } else if (
                    Array.isArray(data) ||
                    data?.format === 'baag-graph-1' ||
                    (!data?.format && Array.isArray(data?.graph))
                  )
                    loadGraph(graphSchema.parse(data.graph ?? data))
                  else throw new Error()
                } catch {
                  throw new Error(
                    msg('Cannot read this snapshot or history. Check the file and its integrity.'),
                  )
                }
              })
          }}
        />
      )}
      {snapshot && (
        <div role="status" className="callout stack">
          <b>
            {msg('Source snapshot')} · {snapshot.name} {nameOf({ edition: 1, ...snapshot })} ·{' '}
            {words(snapshot.graph.length, msg('item'), msg('items'), msg('items|many'))}
          </b>
          <small>
            {msg(
              'This copy starts as a draft. Your first approval creates R1. The original release stays unchanged.',
            )}
          </small>
        </div>
      )}
      {bundle && (
        <div role="status" className="callout stack">
          <b>
            {msg('Project history')} · {msg('Releases')} {bundle.contents.releases.length} ·{' '}
            {msg('Open drafts')} {bundle.contents.drafts.filter((b) => b.state === 'open').length}
          </b>
          {!!bundle.contents.releases.length && (
            <span>
              {nameOf(editions(bundle.contents.releases).at(-1)!)} ·{' '}
              {bundle.contents.releases.at(-1)!.name}
            </span>
          )}
          <small>
            {msg('Imported releases cannot start work. Your next approval creates')} R
            {(editions(bundle.contents.releases).at(-1)?.release ?? 0) + 1}.
          </small>
        </div>
      )}
      {!snapshot && (
        <small>
          {bundle
            ? msg(
                'Import history into a new project. The original language is preserved. Repeating an import opens the same copy.',
              )
            : template === 'import' && !imported
              ? msg('Choose a snapshot to start a draft or a history file to keep release numbers.')
              : msg('The initial contents will be saved on a separate branch. No releases yet.')}
        </small>
      )}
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
            <b>
              {q.requestedAt && msg('Change requested') + ' · '}
              {q.author}
            </b>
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
                  {msg('Reply')}{' '}
                </button>
              )
            )}
          </section>
        ))}
      {editable && (
        <section className="stack">
          <button className="btn" onClick={() => open('models')}>
            <BrainCircuit />
            {msg('Model assistant')}{' '}
          </button>
          <div className="spread">
            <button className="subtle" onClick={() => open('question')}>
              <MessageSquareText />
              {msg('Ask a question')}{' '}
            </button>
            <button
              className="icon red"
              title={msg('Delete')}
              aria-label={msg('Delete')}
              onClick={() => open('remove')}
            >
              <Trash2 />
            </button>
          </div>
        </section>
      )}
    </>
  )
  const maintenance = work && owner && (
    <Suspense fallback={<p>{msg('Please wait…')}</p>}>
      <ProjectMaintenance key={p.id} work={work} me={me} settings={() => go('settings')} />
    </Suspense>
  )
  const appPage =
    work && work.lifecycle.state !== 'active' ? (
      <>
        <div className="toolbar">
          <button className="icon mobile" aria-label={msg('Menu')} onClick={() => setSide(true)}>
            <Menu />
          </button>
          {p.name}
        </div>
        <div className="scroll">
          <div className="document">{maintenance}</div>
        </div>
      </>
    ) : (
      <>
        <div className="toolbar">
          <div className="crumbs">
            <button className="icon mobile" aria-label={msg('Menu')} onClick={() => setSide(true)}>
              <Menu />
            </button>
            <span>{p.name}</span>
            <ChevronRight size={15} />
            <strong>{nav[page][0]}</strong>
          </div>
          <div className="flow">
            {visiting ? (
              <>
                <span className="demo">{msg('View only')}</span>
                <button className="btn primary" onClick={start}>
                  {me.first || me.user ? msg('Get started') : msg('Sign in')}
                  <ArrowRight />
                </button>
              </>
            ) : (
              <>
                <button
                  className="icon"
                  title={msg('Export snapshot')}
                  aria-label={msg('Export snapshot')}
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
                      {mode === 'report' ? msg('Go to decision') : msg('Candidate overview')}
                      <ArrowRight />
                    </button>
                  )}
                {write &&
                  ((page === 'graph' && !candidate && graph.length > 0) ||
                    page === 'branches' ||
                    page === 'releases') && (
                    <button className="btn primary" onClick={build}>
                      <GitPullRequest />
                      {msg('Build candidate|action')}{' '}
                    </button>
                  )}
              </>
            )}
          </div>
        </div>
        {!modal && <Message error={error} />}
        {page === 'graph' &&
          work &&
          p.releases.length > 0 &&
          (!candidate || candidate.published === p.releases.length) && (
            <ProgressLine key={p.id + '-' + p.releases.length} project={p.id} open={() => go('work')} />
          )}
        {page === 'graph' && (
          <>
            <div className="workhead">
              <div>
                <div className="flow">
                  {visiting && !candidate ? (
                    <span className="version">
                      <BookOpen />
                      <b>{name}</b>
                    </span>
                  ) : (
                    <button
                      className="version"
                      title={msg('Select version')}
                      onClick={() => open('versions')}
                    >
                      <GitBranch />
                      <b>{name}</b>
                      <ChevronDown />
                    </button>
                  )}
                  <span className="pill">{status}</span>
                </div>
                <small>
                  {words(graph.length, msg('item'), msg('items'), msg('items|many'))}
                  <span className="dot">·</span>
                  {words(
                    graph.reduce((n, i) => n + i.links.length, 0),
                    msg('link'),
                    msg('links'),
                    msg('links|many'),
                  )}
                </small>
              </div>
              <div className="flow">
                <div className="tabs">
                  {!!graph.length && (
                    <button
                      className={mode === 'tour' ? 'on' : ''}
                      onClick={tourView}
                      aria-label={msg('Scenarios')}
                      title={msg('Try scenarios')}
                    >
                      <CirclePlay />
                      <span>{msg('Scenarios')}</span>
                    </button>
                  )}
                  {large && (
                    <button
                      className={mode === 'read' ? 'on' : ''}
                      onClick={() => read(current?.id ?? '')}
                    >
                      <BookOpen />
                      {msg('Read')}{' '}
                    </button>
                  )}
                  {candidate && (
                    <button
                      className={mode === 'report' ? 'on' : ''}
                      onClick={() => switchMode('report')}
                      title={msg('Presentation')}
                    >
                      <BookOpen />
                      {msg('Overview')}{' '}
                    </button>
                  )}
                  <button className={mode === 'map' ? 'on' : ''} onClick={mapView}>
                    <Network />
                    {msg('Map')}{' '}
                  </button>
                  <button className={mode === 'list' ? 'on' : ''} onClick={() => switchMode('list')}>
                    <List />
                    {msg('List')}{' '}
                  </button>
                  <button
                    data-compare
                    aria-label={msg('Compare')}
                    className={mode === 'changes' ? 'on' : ''}
                    title={msg('Compare')}
                    onClick={() => switchMode('changes')}
                  >
                    <GitCompareArrows />
                  </button>
                  {work && !version && graph.length > 0 && (
                    <button
                      data-compare
                      data-review
                      aria-label={msg('Review by the executor')}
                      className={mode === 'review' ? 'on' : ''}
                      title={msg('Review by the executor')}
                      onClick={() => reviewView()}
                    >
                      <SearchCheck />
                    </button>
                  )}
                </div>
                {editable && graph.length > 0 && (
                  <button
                    className="btn"
                    title={msg('Describe a process')}
                    aria-label={msg('Describe a process')}
                    onClick={() => open('process')}
                  >
                    <Workflow />
                    <span className="wideText">{msg('Describe a process')}</span>
                  </button>
                )}
                <button
                  className="btn"
                  data-checks
                  onClick={() => open('checks')}
                  title={msg('What is missing')}
                  aria-label={msg('What is missing') + (alerts ? ' · ' + alerts : '')}
                >
                  {alerts ? <AlertTriangle className="orange" /> : <CheckCircle2 className="green" />}
                  <span className="wideText">{msg('What is missing')}</span>
                  {alerts || null}
                </button>
              </div>
            </div>

            <div className="stage">
              {mode === 'tour' ? (
                <Tour
                  key={locationKey}
                  before={before}
                  graph={graph}
                  at={
                    candidate
                      ? {
                          type: candidate.published ? 'release' : 'candidate',
                          id: candidate.id,
                          rev: candidate.published ?? candidate.review,
                        }
                      : { type: 'branch', id: branch!.id, rev: version || branch!.versions.length }
                  }
                  release={candidate?.published ? releaseName(p, candidate.published) : undefined}
                  current={
                    candidate
                      ? candidate.published
                        ? candidate.published === p.releases.length
                        : !candidate.stale && !candidate.rejection
                      : !!editable
                  }
                  role={work?.role}
                  discussions={p.discussions ?? []}
                  busy={busy}
                  open={(id) => {
                    if (large) read(id)
                    else {
                      select(id)
                      display('map')
                      info(true)
                      if (!version) setRoute(id)
                    }
                  }}
                  finish={() => (candidate ? switchMode('report') : large ? read('') : mapView())}
                  send={(action, success) =>
                    run(() =>
                      change(action, (id, w) => {
                        success()
                        if (action.op === 'request') {
                          if (action.at.type === 'candidate') view(id, w.p, 'report')
                          else {
                            view(id, w.p, large ? 'read' : 'map')
                            select(action.item)
                            if (!large) info(true)
                            setRoute(action.item, !large, true)
                          }
                        } else toast(action.op === 'discuss' ? msg('Question sent') : msg('Saved'))
                      }),
                    )
                  }
                />
              ) : mode === 'read' ? (
                <Library
                  key={locationKey}
                  {...{ graph, current, name: p.name }}
                  pick={(id) => read(id)}
                  add={editable ? () => edit() : undefined}
                  actions={
                    editable ? (
                      <button className="btn primary" onClick={() => edit(current)}>
                        <SquarePen />
                        {msg('Edit|action')}{' '}
                      </button>
                    ) : undefined
                  }
                  onTour={tourView}
                  onMap={mapView}
                  discussion={discussion}
                />
              ) : mode === 'report' && candidate ? (
                <div className="scroll">
                  <Report
                    key={candidate.id}
                    onChecks={() => open('checks')}
                    onReview={() => reviewView()}
                    onTour={tourView}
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
                        download(r, nameOf({ edition: 1, ...r }) + '.json')
                      })
                    }
                    owner={owner}
                    write={!!write}
                    busy={busy}
                    gate={(hold) =>
                      work && (
                        <ReleaseGate
                          key={p.id + '-' + p.releases.length}
                          work={work}
                          me={me}
                          settings={() => go('settings')}
                          open={() => go('work')}
                          hold={hold}
                          renew={() => void renew()}
                        />
                      )
                    }
                    mark={async (area, read) => {
                      const { id, review } = candidate
                      let saved = false
                      await run(() =>
                        change({ op: 'read', candidate: id, review, area, read }, () => {
                          saved = true
                        }),
                      )
                      return saved
                    }}
                    reject={(reason) => open('return', reason)}
                    recheck={() => run(() => change({ op: 'recheck', candidate: candidate.id }))}
                    publish={() => open(me.user?.passkey || me.localPassword ? 'confirm' : 'passkey')}
                    copy={() =>
                      run(async () => {
                        await navigator.clipboard.writeText(
                          location.origin + location.pathname + location.search,
                        )
                        toast(msg('Link copied'))
                      })
                    }
                  />
                </div>
              ) : mode === 'review' && work && subject ? (
                <div className="scroll">
                  <SpecReview
                    key={locationKey}
                    {...{ p, owner, busy, run }}
                    of={subject}
                    revision={branch?.versions.length}
                    ids={graph.map((n) => n.id)}
                    sendable={
                      graph.length > 0 && (candidate ? fresh(candidate) : branch?.state === 'open')
                    }
                    open={read}
                    edit={editable && !busy ? (id) => edit(graph.find((n) => n.id === id)) : undefined}
                    reload={async () => {
                      const next = await fetchWorkspace(base)
                      // As in renew. It is made up for as soon as the dialog is closed.
                      if (dialog.current) {
                        behind.current = true
                        return
                      }
                      setWork((now) => (now?.p.id === next.p.id ? next : now))
                    }}
                    renew={() => void renew()}
                    present={candidate ? () => switchMode('report') : undefined}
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
                      {mode === 'map' && graph.length > 0 && (
                        <MapTabs
                          value={lens}
                          change={(key) => {
                            showLens(key)
                            search('')
                            if (!version) setRoute(current?.id ?? '', true, true, false, key)
                          }}
                        />
                      )}
                      <div className="search">
                        <Search />
                        <input
                          placeholder={msg('Find item')}
                          aria-label={msg('Find item')}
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
                          <button className="icon" aria-label={msg('Clear')} onClick={() => search('')}>
                            <X />
                          </button>
                        )}
                        {filter && mode === 'map' && (
                          <div className="results">
                            {!present.length && <small>{msg('No results')}</small>}
                            <Rows key={filter} items={present}>
                              {(n) => (
                                <Row
                                  key={n.id}
                                  n={n}
                                  onClick={() => {
                                    pick(n.id)
                                    search('')
                                  }}
                                />
                              )}
                            </Rows>
                          </div>
                        )}
                      </div>
                      {editable ? (
                        <button className="btn" onClick={() => edit()}>
                          <Plus />
                          {msg('Item')}{' '}
                        </button>
                      ) : (
                        write && (
                          <button className="btn" onClick={newBranch}>
                            <GitBranch />
                            {msg('New branch')}{' '}
                          </button>
                        )
                      )}
                    </div>
                    {!graph.length ? (
                      <div className="firstScreen stack">
                        <h1>{msg('Describe how your product works')}</h1>
                        {editable ? (
                          <>
                            <p>
                              {msg(
                                'Answer a few questions about one process. You do not need AI, code or a machine.',
                              )}
                            </p>
                            <button className="btn primary" onClick={() => open('process')}>
                              <Workflow />
                              {msg('Describe a process')}{' '}
                            </button>
                            <h4>{msg('Other ways to start')}</h4>
                            <div className="flow wrap">
                              <button className="btn" onClick={() => go('connect', 'mcp')}>
                                <Cable />
                                {msg('Connect an agent')}
                              </button>
                              <button
                                className="btn"
                                onClick={() => {
                                  startProject(false)
                                  setTemplate('import')
                                }}
                              >
                                <Download />
                                {msg('Import a history')}
                              </button>
                              <a className="btn" href="/?example=studio">
                                <BookOpen />
                                {msg('See an example product')}
                              </a>
                            </div>
                          </>
                        ) : (
                          <p>{msg('Nothing is described here yet.')}</p>
                        )}
                      </div>
                    ) : mode === 'map' && lens !== 'graph' ? (
                      <MapReader
                        key={locationKey + '-' + version}
                        graph={graph}
                        lens={lens}
                        selected={current?.id}
                        pick={pick}
                      />
                    ) : mode === 'map' ? (
                      <GraphMap graph={graph} selected={current?.id} pick={pick} />
                    ) : (
                      <div className="scroll items">
                        <Rows
                          key={filter}
                          items={present}
                          reach={present.findIndex((n) => n.id === focus)}
                        >
                          {(n) => (
                            <div key={n.id} className={focus === n.id ? 'chosen' : ''}>
                              <Row
                                n={n}
                                extra={labels[n.kind] + ' · ' + n.text.slice(0, 125)}
                                onClick={() => pick(n.id)}
                              />
                            </div>
                          )}
                        </Rows>
                        {!present.length && <Empty>{msg('No results')}</Empty>}
                      </div>
                    )}
                  </div>
                  {current && (
                    <aside className={'inspector ' + (mobileInfo ? 'visible' : '')} key={current.id}>
                      <div className="spread">
                        <div className="flow">
                          <Tag kind={current.kind} module={!!current.module} />
                          {current.later && <Planned />}
                        </div>
                        <div className="flow">
                          {editable && (
                            <button
                              className="icon"
                              title={msg('Edit|action')}
                              aria-label={msg('Edit|action')}
                              onClick={() => edit(current)}
                            >
                              <SquarePen />
                            </button>
                          )}
                          <button
                            className="icon"
                            title={msg('Close item')}
                            aria-label={msg('Close item')}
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
                            {msg('Read more ·')} {current.id}
                          </button>
                          <RichText text={summaryText(current.text)} pick={(id) => read(id)} />
                        </>
                      ) : (
                        <p className="bodyText">{current.text || msg('No description')}</p>
                      )}
                      <section className="stack">
                        <Details item={current} graph={graph} />
                      </section>
                      <section className="links">
                        <h4>{msg('Links')}</h4>
                        {current.links.map((l, i) => {
                          const n = graph.find((x) => x.id === l.to)
                          return n ? (
                            <Row
                              key={i}
                              n={n}
                              extra={'→ ' + (l.label ?? relations[l.type])}
                              onClick={() => pick(n.id)}
                            />
                          ) : (
                            <small key={i}>
                              {msg('Missing item ·')} {l.to}
                            </small>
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
                            <small>{msg('No links')}</small>
                          )}
                      </section>
                      {current.source && (
                        <small>
                          {msg('Source ·')} {current.source}
                        </small>
                      )}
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
                    {msg('New branch')}{' '}
                  </button>
                )}
              </div>
              {page === 'branches' && (
                <>
                  <p>{msg('Draft edits leave the current release unchanged.')}</p>
                  {p.branches.toReversed().map((b) => (
                    <section className="panel stack" key={b.id}>
                      <div className="spread">
                        <button className="textBtn" onClick={() => view(b.id)}>
                          <GitBranch />
                          {b.name}
                          <ChevronRight />
                        </button>
                        <span className="pill">
                          {
                            { open: msg('Draft'), released: msg('Released'), archived: msg('Archive') }[
                              b.state
                            ]
                          }
                        </span>
                      </div>
                      <small>
                        {msg('Based on')} {releaseName(p, b.base)} · v{b.versions.length} ·{' '}
                        {head(b).author} · {when(head(b).time)}
                      </small>
                      {work && b.state === 'open' && !!head(b).graph.length && (
                        <ReviewNotice
                          p={p}
                          of={{ branch: b.id }}
                          open={() => {
                            view(b.id)
                            reviewView()
                          }}
                        />
                      )}
                      {head(b)
                        .questions.filter((q) => !q.answer && head(b).graph.some((n) => n.id === q.item))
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
                                {msg('Reply')}{' '}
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
                                run(() =>
                                  change({ op: 'rebase', base: p.releases.length, branch: ref(b) }),
                                )
                              }
                            >
                              {msg('Update to')} {releaseName(p, p.releases.length)}
                            </button>
                          )}
                          <button
                            className="subtle"
                            onClick={() => run(() => change({ op: 'archive', branch: ref(b) }))}
                          >
                            {b.state === 'open' ? msg('Archive|action') : msg('Reopen')}
                          </button>
                        </div>
                      )}
                    </section>
                  ))}
                </>
              )}
              {page === 'work' && work && (
                <Suspense fallback={<p>{msg('Please wait…')}</p>}>
                  <Work
                    key={p.id}
                    work={work}
                    me={me}
                    settings={() => go('settings')}
                    connect={() => go('connect', 'mcp')}
                    read={readReleased}
                    branches={() => go('branches')}
                    reload={async () => setWork(await fetchWorkspace('projects/' + p.id))}
                  />
                </Suspense>
              )}
              {page === 'releases' && (
                <>
                  <p>
                    {msg(
                      'Each release preserves a snapshot of the specification. Restoring creates a branch that requires review and approval.',
                    )}{' '}
                  </p>
                  {!p.candidates.length && (
                    <Empty>
                      <p>{msg('No candidates yet')}</p>
                      {visiting && (
                        <button className="btn" onClick={start}>
                          {msg('Get started')}{' '}
                        </button>
                      )}
                    </Empty>
                  )}
                  {p.candidates.toReversed().map((c) => (
                    <section key={c.id} className="panel stack">
                      <div className="spread">
                        <button className="textBtn" onClick={() => view(c.id)}>
                          <GitPullRequest />
                          {versionLabel(p, c)} · {c.name}
                          <ChevronRight />
                        </button>
                        <span className="pill">{stateOf(c, p)}</span>
                      </div>
                      <small>
                        {c.published && 'RC-' + c.num + ' · '}
                        {c.author} · {when(c.time)} {msg('· Review #')}
                        {c.review}
                      </small>
                      {!!c.published && <Outcome p={p} num={c.published} />}
                      {!!c.published && write && c.published < p.releases.length && (
                        <button
                          className="subtle"
                          onClick={() =>
                            run(() =>
                              change(
                                {
                                  op: 'branch',
                                  name: msg('Restore|branch') + ' ' + releaseName(p, c.published!),
                                  base: p.releases.length,
                                  from: c.published,
                                },
                                (id, w) => view(id, w.p),
                              ),
                            )
                          }
                        >
                          <RotateCcw />
                          {msg('Restore through a branch')}{' '}
                        </button>
                      )}
                    </section>
                  ))}
                </>
              )}
              {page === 'history' &&
                [
                  ...p.events,
                  ...(work?.refusals ?? []).map(({ action, subject, ...r }) => ({
                    ...r,
                    what: msg(refusals[action]) + ' · ' + systemText(subject),
                  })),
                  ...(work?.access ?? []).map((a) => ({ ...a, what: accessText(a) })),
                ]
                  .sort((a, b) => b.time - a.time)
                  .map((e, i) => (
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
                  <>
                    <Settings {...{ work, me, run, busy, refresh }} reload={() => load(p.id)} />
                    {maintenance}
                  </>
                ) : (
                  <Empty>
                    <p>{msg('Sign in to invite people and confirm releases.')}</p>
                    <button className="btn" onClick={start}>
                      {msg('Get started')}{' '}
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
        {side && (
          <button className="overlay" aria-label={msg('Close menu')} onClick={() => setSide(false)} />
        )}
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
          <h4>{msg('Project')}</h4>
          {(Object.keys(nav) as Page[]).map((k) => {
            if (k === 'work' && !work) return null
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
          <label className="languagePick">
            <Languages aria-hidden size={17} />
            <select
              aria-label={msg('Interface language')}
              value={locale}
              onChange={(e) => switchLanguage(e.target.value)}
            >
              {Object.entries(languages).map(([code, label]) => (
                <option key={code} value={code} lang={code}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div className="local">
            <span />
            {location.protocol === 'https:' ? msg('Self-hosted') : msg('Local mode')} · v{studioVersion}
          </div>
          <div className="identity">
            <button className="flow" onClick={() => (me.user ? go('settings') : start())}>
              <span className="avatar">
                <UserRound />
              </span>
              <div>
                {me.user?.name ?? msg('Guest')}
                <small>{work ? roles[work.role] : msg('Demo project')}</small>
              </div>
            </button>
            {me.user && (
              <button
                className="icon"
                aria-label={msg('Sign out')}
                title={msg('Sign out')}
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
      {delayed && modal !== 'checks' && (
        <div className="toast wrap" role="status">
          {delayed}
        </div>
      )}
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
            if (first && !invite) await create(firstName.trim() || defaultName, initialGraph())
            else if (afterLogin && !invite && !params.has('project') && m.projects.length === 0) {
              open('project', msg('My project'))
              return
            } else if (m.projects.length)
              await enter(
                r.project ?? params.get('project') ?? m.projects[0].id,
                params.get('candidate') ?? params.get('branch') ?? undefined,
                true,
              )
            else open('project', msg('My project'))
            if (!invite && afterLogin && (first || m.projects.length)) go('connect', params.get('setup'))
          },
          <>
            <p>
              {invite
                ? msg(
                    'Enter your invited username and password. Choose a password if this is your first visit.',
                  )
                : me.first
                  ? msg(
                      'Create a local account. The first user manages the project and model connections for this installation.',
                    )
                  : msg('Use your local account.')}
            </p>
            <label>
              {msg('Username')}{' '}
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
              {msg('Password')}{' '}
              <input
                type="password"
                required
                minLength={10}
                maxLength={256}
                autoComplete={me.first ? 'new-password' : 'current-password'}
                placeholder={msg('At least 10 characters')}
                value={password}
                onChange={(e) => secret(e.target.value)}
              />
            </label>
            {me.first && (
              <label>
                {msg('Project name')}{' '}
                <input
                  maxLength={160}
                  value={firstName}
                  placeholder={defaultName}
                  onChange={(e) => nameFirst(e.target.value)}
                />
              </label>
            )}
            {me.first && inputProject}
            {me.first && (
              <label className="check">
                <input type="checkbox" checked={afterLogin} onChange={(e) => viaMcp(e.target.checked)} />
                {msg('Connect an MCP agent after creation')}{' '}
              </label>
            )}
          </>,
          me.first ? msg('Create project') : invite ? msg('Accept invitation') : msg('Sign in'),
          me.first && template === 'import' && !imported,
        )}
      {modal === 'project' &&
        form(
          msg('New project'),
          async () => {
            await create(draftText, initialGraph())
            if (afterLogin) go('connect', params.get('setup'))
          },
          <>
            {field(msg('New project name'))}
            {inputProject}
          </>,
          msg('Create project'),
          template === 'import' && !imported,
        )}
      {modal === 'branch' &&
        form(
          msg('New branch'),
          () =>
            change({ op: 'branch', name: draftText, base: p.releases.length }, (id, w) => view(id, w.p)),
          <>
            <p>
              {p.releases.length
                ? msg('Base ·') + ' ' + releaseName(p, p.releases.length)
                : msg('The branch will start empty if there are no releases.')}
            </p>
            {field(msg('Branch name'), msg('For example, reschedule a class'))}
          </>,
          msg('Open branch'),
        )}
      {modal === 'process' && (
        <Process
          graph={graph}
          memory={'guide:' + p.id + ':' + branch!.id}
          language={p.language ?? 'ru'}
          {...{ busy, error }}
          close={closeModal}
          save={(items) =>
            run(() =>
              change(
                { op: 'save', branch: ref(branch!), note: msg('Process description'), items, remove: [] },
                () => {
                  sessionStorage.removeItem('guide:' + p.id + ':' + branch!.id)
                  if (mode === 'tour') display(large ? 'read' : 'map')
                  toast(msg('Description saved'))
                  open('checks')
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
          linked={linked}
          save={(n, links) => run(() => saveItem(n, links))}
          close={() => (resume ? open('checks') : closeModal())}
          busy={busy}
          error={error}
        />
      )}
      {modal === 'candidate' &&
        form(
          msg('Build candidate|action'),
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
            {field(msg('Release name'))}
            <p>{msg('Select branches to check. The owner will decide on release separately.')}</p>
            {p.releases.at(-1)?.imported && (
              <small>
                {msg(
                  'You can also select one unchanged branch to adopt the imported requirements as the first local release.',
                )}
              </small>
            )}
            {!active.length && (
              <button className="btn" type="button" onClick={newBranch}>
                {msg('Create branch')}{' '}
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
                {b.name} · v{b.versions.length} {b.base !== p.releases.length && msg('· Update base')}
              </label>
            ))}
            {!!branchChoice.length && (
              <DraftPrototype
                key={JSON.stringify([
                  p.releases.length,
                  active.filter((b) => branchChoice.includes(b.id)).map(ref),
                ])}
                project={p.id}
                base={p.releases.length}
                baseName={releaseName(p, p.releases.length)}
                branches={active.filter((b) => branchChoice.includes(b.id)).map(ref)}
              />
            )}
          </>,
          msg('Build and check'),
          !branchChoice.length,
        )}
      {modal === 'checks' && (
        <Dialog title={msg('What is missing')} close={closeModal} wide>
          <Missing
            graph={graph}
            blocks={blocks}
            questions={questions}
            busy={busy}
            error={error}
            answer={
              editable && owner
                ? (id) => {
                    ask(id)
                    open('answer')
                  }
                : undefined
            }
            build={editable && graph.length > 0 ? build : undefined}
            edit={
              editable
                ? {
                    save: (items, note) => run(() => saveItems(items, note)),
                    open: (n) => {
                      edit(n)
                      comeBack(true)
                    },
                    describe: () => open('process'),
                  }
                : undefined
            }
            pick={(k) => {
              close()
              if (large) read(k)
              else {
                display('list')
                pick(k)
              }
            }}
          />
          {work && hasSemantic && subject && (
            <ReviewNotice p={p} of={subject} open={() => reviewView()} />
          )}
          {work && hasSemantic && (
            <Inspection
              work={work}
              user={me.user!.id}
              waiting={
                delayed && (
                  <div className="notice stack" role="status">
                    {delayed}
                  </div>
                )
              }
              reason={rationale.version === locationKey ? rationale.text : ''}
              write={(text) => explain({ version: locationKey, text })}
              c={candidate}
              b={branch}
              reload={() => load(p.id)}
              key={
                locationKey +
                '|' +
                work.tasks.decision?.key +
                '|' +
                (candidate?.review ?? branch!.versions.length)
              }
              pick={(k) => {
                close()
                if (large) read(k)
                else {
                  display('list')
                  pick(k)
                }
              }}
            />
          )}
        </Dialog>
      )}
      {modal === 'versions' && (
        <Dialog title={msg('Specification versions')} close={close}>
          <div className="stack">
            {p.releases.toReversed().map((r) => (
              <button className="textBtn" onClick={() => view(r.candidate)} key={r.num}>
                {releaseName(p, r.num)} · {p.candidates.find((c) => c.id === r.candidate)?.name}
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
                {msg('New branch')}{' '}
              </button>
            )}
          </div>
        </Dialog>
      )}
      {modal === 'question' &&
        current &&
        form(
          msg('Question for the owner'),
          () => change({ op: 'question', branch: ref(branch!), item: current.id, body: draftText }),
          <>
            {field(msg('What needs clarification?'))}
            <small>
              {current.later
                ? msg('The item is planned, so the question waits and does not block a release.')
                : msg('Release is blocked until the owner answers.')}
            </small>
          </>,
          msg('Ask a question'),
        )}
      {modal === 'answer' &&
        form(
          msg('Owner’s answer'),
          () => change({ op: 'answer', branch: ref(branch!), question, answer: draftText }),
          <>
            <p>{revision?.questions.find((q) => q.id === question)?.body}</p>
            {field(msg('Decision'))}
          </>,
          msg('Save decision'),
        )}
      {modal === 'remove' &&
        current &&
        form(
          msg('Delete item?'),
          () =>
            change({
              op: 'save',
              branch: ref(branch!),
              items: [],
              remove: [current.id],
              note: (msg('Removed ·') + ' ' + current.title).slice(0, 160),
            }),
          <p>
            «{current.title}
            {msg('» will remain in history. Check incoming links before release.')}
          </p>,
          msg('Delete from branch'),
        )}
      {modal === 'return' &&
        candidate &&
        form(
          msg('Return candidate'),
          () => change({ op: 'return', candidate: candidate.id, reason: draftText }),
          <>
            <p>{msg('The branch stays open. Build a new candidate after making changes.')}</p>
            <label>
              {msg('What needs to change?')}{' '}
              <textarea
                required
                autoFocus
                maxLength={160}
                value={draftText}
                onChange={(e) => setText(e.target.value)}
                rows={4}
                placeholder={msg('For example, separate editor requirements from automation plans.')}
              />
              <small>{draftText.length} / 160</small>
            </label>
          </>,
          msg('Return'),
        )}
      {modal === 'passkey' && (
        <Dialog title={msg('Passkey required')} close={close}>
          <div className="stack">
            <p>
              {msg(
                'Link a passkey in settings for the first release. Then return to the candidate via Specification.',
              )}{' '}
            </p>
            <button className="btn primary" onClick={() => go('settings')}>
              {msg('Open settings')}{' '}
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
            toast(msg('Specification|title') + ' ' + releaseName(w.p, num) + ' ' + msg('released'))
          }}
        />
      )}
      {modal === 'models' && current && work && branch && (
        <Advisor
          {...{ current, me, work, graph, branch, close: closeModal, error, run, busy }}
          question={(other) =>
            open(
              'question',
              (msg('Are «') + current.title + msg('» and «') + other.title + '»?').slice(0, 160),
            )
          }
          draft={(text) => edit({ ...current, text })}
          reload={() => load(p.id)}
        />
      )}
      {modal === 'export' &&
        form(
          msg('Export snapshot|title'),
          async () => {
            download({ format: 'baag-graph-1', name: p.name, version: name, graph })
            close()
          },
          <p>
            {msg('The JSON will contain descriptions, links, and examples from «')}
            {name}
            {msg('». Store history and access rights separately.')}{' '}
          </p>,
          msg('Download JSON'),
        )}
      {modal === 'conflict' && conflict && (
        <Dialog title={msg('Branch changed')} close={close}>
          <div className="stack">
            <p>
              {msg(
                'Somebody else saved this branch, so yours was not saved. Their other changes stay. This is what your version would change now.',
              )}
            </p>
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
              {msg('Keep current version')}{' '}
            </button>
            {conflict.branch.state === 'open' && (
              <button className="btn primary" onClick={() => edit(conflict.ours, conflict.linked)}>
                {msg('Continue with my version')}{' '}
              </button>
            )}
          </div>
        </Dialog>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
