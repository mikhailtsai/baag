import { systemText } from './locales/system.ts'
import { changeKind, releaseLabel } from './terms.ts'
import { msg, locale } from './i18n.ts'
import { Brief, Processes } from './brief.tsx'
import { reviewBase, returnComparison, summary } from '../src/review.ts'
import { useMemo, useState, type ReactNode } from 'react'
import { largeGraph } from './library.tsx'
import { RichText } from './text.tsx'
import { startAuthentication } from '@simplewebauthn/browser'
import {
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  LockKeyhole,
  ChevronRight,
  BookOpen,
  Copy,
  GitBranch,
  FileCheck2,
  CircleHelp,
  ArrowRight,
  Undo2,
  History,
} from 'lucide-react'
import { type Graph, diff, impact, uid, equal } from '../src/graph.ts'
import { relations } from './terms.ts'
import { InspectionNotice } from './inspection.tsx'
import { ReviewNotice } from './spec-review.tsx'
import {
  type Candidate,
  type Project,
  type Release,
  releaseGraph,
  blocked,
  laterWork,
  issuesOf,
  questionsIn,
  answersOf,
  carried,
  waiting,
  targetOf,
} from '../src/workflow.ts'
import { releaseName } from '../src/development.ts'
import { reviewsOf } from '../src/spec-review.ts'
import { api, when, words, type Me } from './api.ts'
import { Dialog, Message, Rows, Tag } from './ui.tsx'
import { acceptance } from '../src/acceptance.ts'
import { todos, type Todo } from '../src/fixes.ts'
import { gaps } from '../src/gaps.ts'
import { Details, Planned } from './table.tsx'
import { Reading, useReading } from './reading.tsx'

// What the owner should know before approving. The numbers come from exact
// checks, and the full list is one click away.
function Readiness({ graph }: { graph: Graph }) {
  const all = useMemo(() => todos(gaps(graph), graph), [graph])
  const open = all.filter((t) => !t.accepted)
  const settled = all.filter((t) => t.accepted)
  const planned = graph.filter((n) => n.later)
  const checks = useMemo(() => acceptance(graph).length, [graph])
  const titles = useMemo(() => new Map(graph.map((n) => [n.id, n.title])), [graph])
  const name = (id?: string) => titles.get(id ?? '')
  const list = (title: string, items: Todo[]) =>
    items.length > 0 && (
      <details>
        <summary>
          {title} · {items.length}
        </summary>
        <ul>
          <Rows items={items}>
            {(t, i) => (
              <li key={i}>
                {name(t.id)} · {t.accepted ?? systemText(t.message)}
              </li>
            )}
          </Rows>
        </ul>
      </details>
    )
  return (
    <div className="stack readiness">
      <small>
        {checks
          ? msg('Exact examples to check the product against') + ' · ' + checks
          : msg(
              'No exact examples yet. Without them nobody can check the product against this release exactly.',
            )}
      </small>
      {list(msg('Open remarks'), open)}
      {list(msg('Explained by the author'), settled)}
      {planned.length > 0 && (
        <details>
          <summary>
            {msg('Planned, not built now')} · {planned.length}
          </summary>
          <ul>
            {planned.map((n) => (
              <li key={n.id}>{n.title}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
export function Changes({
  before,
  after,
  focused,
}: {
  before: Graph
  after: Graph
  focused?: ReturnType<typeof diff>
}) {
  const [q, search] = useState('')
  const [limit, more] = useState(20)
  const changes = focused ?? diff(before, after)
  const paths = focused ? undefined : impact(before, after)
  const filtered = q
    ? changes.filter((c) =>
        [c.id, c.from?.title, c.to?.title].join(' ').toLowerCase().includes(q.toLowerCase()),
      )
    : changes
  return (
    <div className="stack">
      <h3>
        {msg('Changes ·')} {changes.length}
      </h3>
      {!changes.length && <p>{msg('No differences from the original snapshot.')}</p>}
      {changes.length > 20 && (
        <input
          aria-label={msg('Find change')}
          placeholder={msg('Change ID or title')}
          value={q}
          onChange={(e) => {
            search(e.target.value)
            more(20)
          }}
        />
      )}
      {q && !filtered.length && <p>{msg('No matching changes')}</p>}
      {filtered.slice(0, limit).map((c) => (
        <details key={c.id}>
          <summary>
            <Tag kind={(c.to ?? c.from)!.kind} iconOnly />
            {!focused && c.id.length < 16 && <small>{c.id}</small>}
            {(c.to ?? c.from)!.title}
            <small>{changeKind(c.kind)}</small>
          </summary>
          {[
            { item: c.from, graph: before },
            { item: c.to, graph: after },
          ].map(({ item: n, graph }, i) =>
            n ? (
              <div key={i} className={'delta ' + (i ? 'after' : 'before')}>
                <b>
                  {i ? msg('After') : msg('Before')} · {n.title}
                </b>
                <div>{n.text}</div>
                {n.notes?.map((note, j) => (
                  <details key={j}>
                    <summary>{note.title}</summary>
                    <div>{note.text}</div>
                    <small>{note.source}</small>
                  </details>
                ))}
                <Details item={n} graph={graph} />
                {n.later && <Planned />}
                {n.context && (
                  <div>
                    {msg('Context ·')} {n.context}
                  </div>
                )}
                {n.module && (
                  <div>
                    {msg(n.module.layer === 'product' ? 'Product modules' : 'Platform modules')} ·{' '}
                    {n.module.summary}
                  </div>
                )}
                {n.links.map((l, j) => (
                  <div key={j}>
                    {relations[l.type]}
                    {l.label && ' · ' + l.label} → {graph.find((v) => v.id === l.to)?.title ?? l.to}
                  </div>
                ))}
                {n.source && <small>{n.source}</small>}
              </div>
            ) : null,
          )}
        </details>
      ))}
      {limit < filtered.length && (
        <button className="btn" onClick={() => more(limit + 20)}>
          {msg('Show more · remaining')} {filtered.length - limit}
        </button>
      )}
      {paths &&
        (['before', 'after'] as const).map(
          (key, i) =>
            paths[key].length > 0 && (
              <details className="callout stack paths" key={key} open={paths[key].length < 12}>
                <summary>
                  {i ? msg('Dependencies in the new version') : msg('Dependencies in the base')} ·{' '}
                  {paths[key].length}
                </summary>
                <Rows items={paths[key]}>
                  {(p) => (
                    <small key={p.join('/')}>
                      {p.map((k) => (i ? after : before).find((n) => n.id === k)?.title).join(' → ')}
                    </small>
                  )}
                </Rows>
              </details>
            ),
        )}
    </div>
  )
}

function ReturnComparison({ p, c }: { p: Project; c: Candidate }) {
  const comparison = useMemo(() => returnComparison(p, c), [p, c])
  if (!comparison) return null
  const { previous, changes } = comparison
  const request = previous.returnRequest
  const title = request && previous.graph.find((n) => n.id === request.item)?.title
  return (
    <section className="returnComparison stack">
      <h2>
        {msg('Changes since the return of RC-')}
        {previous.num}
      </h2>
      <div className="callout">
        <small>
          {msg('Owner feedback')}
          {title && ' · ' + title}
          {request?.selection && ' · ' + request.selection}
        </small>
        <p>{request?.body ?? previous.rejection}</p>
      </div>
      {changes.length ? (
        <Changes key={c.id} before={previous.graph} after={c.graph} focused={changes} />
      ) : (
        <p className="notice warning">
          {msg('The requirements are unchanged. Check the owner’s feedback before deciding.')}
        </p>
      )}
    </section>
  )
}

// The draft can go on while the owner reads. The candidate stays as it is.
function LaterWork({ c, later }: { c: Candidate; later: ReturnType<typeof laterWork> }) {
  if (!later.length) return null
  const ids = new Set(later.flatMap((b) => b.changed))
  const changed = c.graph.filter((n) => ids.has(n.id))
  return (
    <div className="notice">
      <History />
      <div>
        <strong>{msg('Work on the draft goes on.')}</strong>{' '}
        {msg('Later edits are not in this candidate. They stay in the draft and go into the next one.')}
        {changed.length > 0 && (
          <details>
            <summary>
              {msg('Changed in the draft since')} · {changed.length}
            </summary>
            <Rows items={changed}>{(n) => <div key={n.id}>{n.title}</div>}</Rows>
          </details>
        )}
      </div>
    </div>
  )
}

export function ReleaseDialog({
  c,
  p,
  me,
  close,
  finish,
}: {
  c: Candidate
  p: Project
  me: Me
  close: () => void
  finish: (num: number) => Promise<void>
}) {
  const [proof, setProof] = useState<any>(null),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [uncertain, pending] = useState(false)
  const areas = useReading(p, c)
  const unread = areas.filter((a) => !a.read).length
  // The confirmation answers with the work that went on since this page was opened.
  const known = useMemo(() => laterWork(p, c), [p, c])
  const later: typeof known = proof?.laterWork ?? known
  const base = 'projects/' + p.id + '/'
  const key = 'intent:' + p.id + ':' + c.id + ':' + c.review
  const [intent] = useState(() => sessionStorage.getItem(key) ?? uid())
  const identity = { candidate: c.id, review: c.review, intent }
  // Another decision can have changed the number since this page was opened.
  const target: string = proof?.target ?? targetOf(p, c)
  async function request(action: 'init' | 'sign' | 'lookup') {
    setBusy(true)
    setError('')
    try {
      if (action === 'init') {
        const next = await api(base + 'confirm', identity)
        setProof(next)
        sessionStorage.setItem(key, intent)
        return
      }
      let result: Release
      if (action === 'lookup') {
        result = await api<Release>(base + 'receipt', identity)
      } else {
        const response = proof.options
          ? await startAuthentication({ optionsJSON: proof.options })
          : undefined
        pending(true)
        result = await api<Release>(base + 'publish', {
          ...identity,
          code: proof.code,
          password: response ? undefined : password,
          response,
        })
      }
      sessionStorage.removeItem(key)
      await finish(result.num)
    } catch (err: any) {
      if (err.status && err.status < 500) {
        pending(false)
        setProof(null)
        setPassword('')
      }
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title={msg('Confirm release') + ' ' + target} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void request(uncertain ? 'lookup' : proof ? 'sign' : 'init')
        }}
      >
        <h3>{releaseLabel(p, c, target)}</h3>
        <strong>
          {p.name} · {c.name}
        </strong>
        {'R' + c.num !== target && (
          <p>
            {msg('Candidate numbers count all proposals, including older attempts. You are releasing')}{' '}
            <b>{target}</b>.
          </p>
        )}
        {p.releases.at(-1)?.imported && equal(releaseGraph(p), c.graph) && (
          <p className="notice">
            {msg(
              'The requirements are unchanged. Approval adopts this imported version as your first local release.',
            )}
          </p>
        )}
        {!uncertain && <Readiness graph={c.graph} />}
        {!uncertain && <LaterWork c={c} later={later} />}
        {areas.length > 1 && unread > 0 && (
          <p className="notice warning">
            <AlertTriangle />
            <span>
              {msg('Areas without a reading mark')} · {unread} / {areas.length}.{' '}
              {msg('You can still approve. The approval covers them too.')}
            </span>
          </p>
        )}
        <div className="callout stack">
          {c.base ? releaseName(p, c.base) + ' → ' + target : msg('First release R1')} {msg('· Review #')}
          {c.review}
          <span>
            {msg('You are approving the full specification ·')}{' '}
            {words(c.graph.length, msg('item'), msg('items'), msg('items|many'))}
          </span>
          {c.refs.map((r) => (
            <small key={r.id}>
              {msg('Branch «')}
              {p.branches.find((b) => b.id === r.id)?.name}
              {msg('» · version')} {r.rev}
            </small>
          ))}
          <small>
            {msg(
              'BAAG saves a new version, closes the included branches without later edits and gives the release to development at once. Until the first report about its work a next edition of it can be approved. The next release waits until the product reports this one.',
            )}
          </small>
          {proof?.replaces && (
            <div className="notice warning">
              <p>
                {msg('Nobody has reported about this edition yet, and the approval replaces it')} ·{' '}
                <b>{proof.replaces}</b>.{' '}
                {msg(
                  'BAAG cannot see whether somebody builds it without reports. Whoever does has to read the release again.',
                )}
              </p>
            </div>
          )}
          {!!proof?.connections?.length && (
            <div className="notice warning">
              <p>{msg('These connections get the release and may start the work at once.')}</p>
              {proof.connections.map((c: { id: string; label: string; person: string }) => (
                <small key={c.id}>
                  {c.label} · {c.person}
                </small>
              ))}
            </div>
          )}
        </div>
        {uncertain ? (
          <p>
            {msg('Check the outcome of the same request. Checking will never issue another release.')}
          </p>
        ) : proof ? (
          <>
            <small>
              {msg('Confirm by')} {new Date(proof.expires).toLocaleTimeString(locale)}.
            </small>
            {proof.options ? (
              <p>{msg('Confirm with your passkey.')}</p>
            ) : (
              <label>
                {msg('Owner password · local test')}{' '}
                <input
                  autoFocus
                  required
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            )}
          </>
        ) : (
          <label className="check">
            <input type="checkbox" required />{' '}
            {msg(
              'I understand the scope and consequences of this release and accept these requirements',
            )}{' '}
          </label>
        )}
        <Message error={error} />
        <footer>
          <button type="button" className="btn" disabled={busy} onClick={close}>
            {msg('Cancel')}{' '}
          </button>
          <button className="btn primary" disabled={busy}>
            <LockKeyhole />
            {uncertain
              ? msg('Check status')
              : proof
                ? msg('Approve release') + ' ' + target
                : msg('Request confirmation')}
          </button>
        </footer>
        {!me.user?.passkey && (
          <small>
            {msg(
              'This instance allows password confirmation. You can link a WebAuthn passkey in settings.',
            )}{' '}
          </small>
        )}
      </form>
    </Dialog>
  )
}
export function Report({
  onChecks,
  onReview,
  onTour,
  preview,
  c,
  p,
  open,
  owner,
  write,
  reject,
  recheck,
  publish,
  exportRelease,
  copy,
  mark,
  busy,
  gate,
}: {
  // Why this cannot be approved yet, and what to do about it.
  gate?: (hold: (waits: boolean) => void) => ReactNode
  mark: (area: string, read: boolean) => Promise<boolean>
  busy: boolean
  c: Candidate
  p: Project
  open: (k: string) => void
  owner: boolean
  write: boolean
  reject: (reason?: string) => void
  recheck: () => void
  publish: () => void
  preview: boolean
  onChecks: () => void
  onReview: () => void
  onTour: () => void
  exportRelease: () => void
  copy: () => void
}) {
  const needsReview = blocked(p, c)
  // What this page has can be older than what the server knows. So nothing can be approved until
  // the gate has its answer.
  const [held, hold] = useState(true)
  const from = releaseGraph(p, c.base)
  const base = reviewBase(p, c)
  const report = useMemo(() => summary(base.graph, c.graph), [base.graph, c.graph])
  const records = c.refs.map((r) => ({ r, b: p.branches.find((x) => x.id === r.id)! }))
  const edits = records.flatMap(({ r, b }) => b.versions.slice(1, r.rev)).sort((a, b) => b.time - a.time)
  const present = useMemo(() => new Set(c.graph.map((n) => n.id)), [c.graph])
  // A question about an item that was removed earlier only comes along unseen.
  const questions = useMemo(() => {
    const items = new Set(from.map((n) => n.id))
    const old = new Set(carried(p, c.base).flatMap((q) => (items.has(q.item) ? [] : [q.id])))
    return questionsIn(p, c).filter((q) => present.has(q.item) || !old.has(q.id))
  }, [p, c])
  const given = useMemo(() => answersOf(p, c.refs, c), [p, c])
  const waits = useMemo(() => waiting(c.graph), [c.graph])
  const warnings = c.advice?.filter((v) => v.label !== 'entailment') ?? []
  const { coverage, changes, immediate, affected } = report
  const unchecked = coverage.examples - coverage.formal
  const issues = issuesOf(c, preview ? undefined : p)
  const active = !preview && !c.published && !c.stale && !c.rejection
  const target = targetOf(p, c)
  const later = useMemo(() => (c.published ? [] : laterWork(p, c)), [p, c])
  // A released branch went on if one of its later versions has the new base.
  const [staying, closing] = [true, false].map((stays) =>
    records.filter(
      ({ r, b }) =>
        stays ===
        (!preview &&
          (c.published
            ? b.versions.some((v) => v.base >= c.published!)
            : later.some((x) => x.branch === r.id))),
    ),
  )
  const size = words(c.graph.length, msg('item'), msg('items'), msg('items|many'))
  const changed = words(changes.length, msg('edit'), msg('edits'), msg('edits|many'))
  const release = c.published ? p.releases[c.published - 1] : undefined
  return (
    <div className="document decision">
      <header className="reviewHeading">
        <div className="spread">
          {preview ? (
            <span className="pill">{msg('Candidate preview')}</span>
          ) : (
            <small>{when(c.time)}</small>
          )}
          <button className="subtle" onClick={copy}>
            <Copy />
            {msg('Copy link')}{' '}
          </button>
        </div>
        <h1>
          {release
            ? msg('Specification|title') + ' ' + target
            : !c.base
              ? msg('First specification for «') + p.name + '»'
              : msg('Specification update for «') + p.name + '»'}
        </h1>
        {!preview && <strong>{releaseLabel(p, c)}</strong>}
        <p className="candidateName">{c.name}</p>
        {!!c.graph.length && (
          <button className="btn primary tryTour" onClick={onTour}>
            {msg('Try scenarios')}
            <ArrowRight />
          </button>
        )}
      </header>
      <section className="decisionScope">
        <FileCheck2 />
        <div>
          <strong>
            {release
              ? msg('Full version released')
              : preview
                ? msg('Sample first release')
                : c.stale || c.rejection
                  ? msg('Scope of this candidate')
                  : msg('What you are approving')}
          </strong>
          <p>
            {!c.base ? (
              <>
                {msg('Complete first version of the requirements ·')} <b>{size}</b>.{' '}
              </>
            ) : (
              <>
                {msg('All requirements')} {target} {msg('based on')} {releaseName(p, c.base)} ·{' '}
                <b>{size}</b>.{' '}
              </>
            )}
            {base.imported && changes.length > 0 && (
              <>
                {report.counts.modified === changes.length ? (
                  <>
                    {msg('Edited since import')} <b>{changes.length}</b>.{' '}
                  </>
                ) : (
                  <>
                    {msg('Edits since import ·')} <b>{changes.length}</b>.{' '}
                  </>
                )}
              </>
            )}
            {!!c.base && (
              <>
                {msg('Changes since|count')} {releaseName(p, c.base)} · {changes.length}.{' '}
              </>
            )}
            {!release && p.releases[c.base - 1]?.imported && !changes.length && (
              <b>
                {msg(
                  'The requirements are unchanged. Approval adopts this imported version as your first local release.',
                )}{' '}
              </b>
            )}
            {!release &&
              msg('The release goes into development at once. The confirmation shows who gets it.')}{' '}
          </p>
        </div>
      </section>
      {c.revises && <ReturnComparison p={p} c={c} />}
      {preview && (
        <div className="callout stack">
          <p>{msg('This is a public repository example. Nothing has been saved to your workspace.')}</p>
          <a className="subtle" href="/?setup=mcp">
            {msg('Connect an agent to your project')} <ChevronRight />
          </a>
        </div>
      )}
      {c.rejection && (
        <p className="notice warning">
          {msg('Returned with feedback ·')} {c.rejection}
        </p>
      )}
      {active && <LaterWork {...{ c, later }} />}
      {c.stale && (
        <p className="notice warning">
          {msg('This candidate is out of date. Build a new one from the latest branch versions.')}
        </p>
      )}
      {!preview && (active || c.rounds?.length || c.signoff) ? (
        <InspectionNotice p={p} c={c} open={onChecks} />
      ) : null}
      {!preview && (active || reviewsOf(p, { candidate: c.id }).length > 0) && (
        <ReviewNotice p={p} of={{ candidate: c.id }} open={onReview} />
      )}
      {issues.length > 0 && (
        <section className="panel stack">
          <h3>
            {msg('Blocks a release')} · {issues.length}
          </h3>
          {issues.map((e, i) => {
            const n = c.graph.find((x) => x.id === e.id)
            return (
              <button key={i} type="button" className="issue" onClick={() => n && open(n.id)}>
                <span>
                  {n && <b>{n.title}</b>}
                  {systemText(e.message)}
                </span>
                {n && <ChevronRight />}
              </button>
            )
          })}
        </section>
      )}
      {!preview && <Reading {...{ p, c, open, busy }} mark={active && owner ? mark : undefined} />}
      <div className="decisionGrid">
        <div className="guideColumn">
          <Brief
            {...{ p, c, report, open }}
            imported={base.imported}
            reject={active && owner ? reject : undefined}
          />
        </div>
        <aside className="factsColumn">
          <section className="factBox">
            <h3>
              {release
                ? msg('Release outcome')
                : active
                  ? msg('After approval')
                  : msg('Release conditions')}
            </h3>
            <div>
              <FileCheck2 />
              <p>
                {release ? msg('Saved|release') : msg('Will save')} {msg('requirements version')}{' '}
                <b>{target}</b>.
              </p>
            </div>
            <div>
              <GitBranch />
              <p>
                {closing.length > 0 && (
                  <>
                    {closing.length === 1 ? (
                      <>
                        {msg('Branch «')}
                        {closing[0].b.name}» {release ? msg('closed') : msg('will close')}.
                      </>
                    ) : (
                      <>
                        {msg('Branches|list')} {closing.map(({ b }) => '«' + b.name + '»').join(', ')}{' '}
                        {release ? msg('closed|plural') : msg('will close|plural')}.
                      </>
                    )}{' '}
                    {!staying.length && msg('Further edits will go into a new branch.')}{' '}
                  </>
                )}
                {staying.length > 0 && (
                  <>
                    {release
                      ? msg('The draft stayed open with the work done after this candidate was built:')
                      : msg(
                          'The draft stays open with the work done after this candidate was built:',
                        )}{' '}
                    {staying.map(({ b }) => '«' + b.name + '»').join(', ')}.
                  </>
                )}
              </p>
            </div>
            <div>
              <ShieldCheck />
              <p>{msg('No paid models are called. There are no charges.')}</p>
            </div>
            <div>
              <History />
              <p>{msg('History is preserved. Restore earlier content through a new version.')}</p>
            </div>
          </section>
          <section className="factBox checksBox">
            <h3>{msg('What BAAG checked')}</h3>
            <div>
              {issues.length ? <AlertTriangle className="orange" /> : <CheckCircle2 className="green" />}
              <p>
                {issues.length
                  ? msg('Unresolved issues block release.')
                  : msg('Structure and formal checks found no errors.')}
              </p>
            </div>
            <div>
              <CircleHelp />
              <p>
                {coverage.examples > 0 ? (
                  <>
                    {msg('Examples recalculated by a rule table —')}{' '}
                    <b>
                      {coverage.formal} {msg('of')} {coverage.examples}
                    </b>
                    .{' '}
                    {unchecked > 0 && (
                      <>{msg('Read the remaining ones yourself. A build checks them in a browser.')} </>
                    )}
                  </>
                ) : (
                  msg('No example is recalculated by a rule table.') + ' '
                )}
                {msg('These checks cannot confirm completeness or product behavior.')}{' '}
              </p>
            </div>
            <Readiness graph={c.graph} />
            {warnings.length > 0 && (
              <p className="orange">
                {msg('Uncertain comparisons ·')} {warnings.length}
                {msg('. See the suggestions below.')}{' '}
              </p>
            )}
            {active && write && (
              <button className="subtle" onClick={recheck}>
                {msg('Check again')}{' '}
              </button>
            )}
          </section>
          {largeGraph(c.graph) && (
            <button className="btn contentsButton" onClick={() => open('')}>
              <BookOpen />
              {msg('Open contents')} <ArrowRight />
            </button>
          )}
        </aside>
      </div>
      {questions.length > 0 && (
        <section className="panel stack">
          <h3>{msg('Questions during preparation')}</h3>
          {questions.map((q) => (
            <div key={q.id}>
              <strong>{q.body}</strong>
              <small>
                {(c.graph.find((n) => n.id === q.item) ?? from.find((n) => n.id === q.item))?.title}
              </small>
              {(given.get(q.id) ?? []).map(({ q: a }) => (
                <p key={a.answer}>
                  {a.answer}
                  {given.get(q.id)!.length > 1 && ' · ' + a.answeredBy}
                </p>
              ))}
              {!q.answer && (
                <p>
                  {!waits(q)
                    ? msg('Awaiting reply')
                    : present.has(q.item)
                      ? msg('About a planned item. It does not hold the release and stays open.')
                      : msg('The item was removed. The question comes back if the item does.')}
                </p>
              )}
            </div>
          ))}
        </section>
      )}
      <div className="evidence">
        <h2>{msg('Review details')}</h2>
        {base.imported && !!changes.length && (
          <details>
            <summary>
              {msg('Changes after import')} <small>{changed}</small>
            </summary>
            <Changes before={base.graph} after={c.graph} />
          </details>
        )}
        <details>
          <summary>
            {c.base
              ? msg('All changes since') + ' ' + releaseName(p, c.base)
              : msg('Full contents of the first version')}
            <small>{c.base ? changed : size}</small>
          </summary>
          <Changes before={from} after={c.graph} />
        </details>
        <details>
          <summary>
            {msg('How actors work together')} <small>{msg('Processes and examples')}</small>
          </summary>
          <Processes {...{ c, report, open }} />
        </details>
        {affected.size > 0 && (
          <details>
            <summary>
              {msg('Links worth reviewing')}{' '}
              <small>
                {immediate.size} {msg('direct ·')} {affected.size - immediate.size} {msg('indirect')}{' '}
              </small>
            </summary>
            <p>{msg('A link indicates possible impact. See the full paths in the comparison.')}</p>
            {c.graph
              .filter((n) => immediate.has(n.id))
              .map((n) => (
                <button key={n.id} className="textBtn" onClick={() => open(n.id)}>
                  {n.title}
                  <ChevronRight />
                </button>
              ))}
          </details>
        )}
        <details>
          <summary>
            {msg('Preparation and review history')}{' '}
            <small>
              {msg('Review #')}
              {c.review}
            </small>
          </summary>
          <div className="stack">
            <p>
              {msg('Candidate author ·')} {c.author} · {when(c.time)}
            </p>
            {records.map(({ r, b }) => (
              <p key={r.id}>
                «{b.name}
                {msg('» · version')} {r.rev}
              </p>
            ))}
            {edits.map((e, i) => (
              <p key={i}>
                {e.author} · {e.note}
              </p>
            ))}
            <p>
              {msg('Table expectations ·')} {coverage.cells}
              {msg('. Numeric examples ·')} {coverage.numbers}.
            </p>
            {!c.advice?.length && <p>{msg('No saved model comparisons.')}</p>}
          </div>
        </details>
      </div>
      {!!c.advice?.length && (
        <section className="panel stack">
          <h3>{msg('Suggestions during preparation')}</h3>
          <small>
            {msg(
              'Up to 20 recent comparisons of the selected versions at build time. Review each pair in context. They do not affect release eligibility.',
            )}{' '}
          </small>
          {c.advice.map((v, i) => (
            <details key={i}>
              <summary>
                {
                  {
                    contradiction: msg('Possible contradiction'),
                    entailment: msg('Possible entailment'),
                    neutral: msg('Review manually'),
                  }[v.label]
                }
              </summary>
              <div className="delta stack">
                {[v.source, v.target].map((k) => {
                  const n = c.graph.find((x) => x.id === k)!
                  return (
                    <div key={k}>
                      <strong>{n.title}</strong>
                      <RichText text={n.text} pick={open} />
                    </div>
                  )
                })}
                <small>
                  {v.author} · {when(v.time)} · {v.model} · {v.rubric} ·{' '}
                  {p.branches.find((b) => b.id === v.branch)?.name} v{v.revision}
                </small>
              </div>
            </details>
          ))}
        </section>
      )}
      {release && (
        <div className="notice success">
          <ShieldCheck />
          {release.imported ? msg('Imported specification') : msg('Released|candidate')} {target} ·{' '}
          {release.owner} · {when(release.time)}
        </div>
      )}
      {owner && release && (
        <section className="callout stack">
          <div className="spread wrap">
            <strong>
              {msg('Snapshot')} {target} {msg('for Git')}
            </strong>
            <button className="btn" onClick={exportRelease}>
              {msg('Export')} {target} {msg('for Git')}{' '}
            </button>
          </div>
          <small>
            {msg(
              'This file contains all text and links for this version. Review it before publishing. Connection secrets and other versions are excluded.',
            )}{' '}
          </small>
        </section>
      )}
      {active && gate?.(hold)}
      {active && owner && (
        <section id="owner-decision" tabIndex={-1} className="ownerAction">
          <h2>{msg('Your decision')}</h2>
          <p>
            {issues.length ? (
              msg('Resolve outstanding issues first.')
            ) : needsReview ? (
              msg('Semantic review needed')
            ) : (
              <>
                {msg('You are accepting the entire description of «')}
                {p.name}
                {msg('» as')} {target}
                {msg(
                  '. If anything is unclear, return the candidate with a comment. The branch stays open.',
                )}{' '}
              </>
            )}
          </p>
          <div className="flow wrap">
            <button className="btn" onClick={() => reject()}>
              <Undo2 />
              {msg('Return with feedback')}{' '}
            </button>
            <button
              className="btn primary"
              onClick={publish}
              disabled={!!issues.length || needsReview || held}
            >
              <ShieldCheck />
              {msg('Approve release')}{' '}
            </button>
          </div>
          <small>{msg('Release requires separate personal confirmation.')}</small>
        </section>
      )}
    </div>
  )
}
