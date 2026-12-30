import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, CircleDashed, Clock3, TriangleAlert } from 'lucide-react'
import {
  approvalOf,
  difference,
  editionOf,
  editions,
  nameOf,
  next,
  releaseState,
  type Active,
  type Block,
  type DevelopmentView,
  type Found,
  type Next,
  type Sent,
  type Shown,
  type State,
  type Task,
} from '../src/development.ts'
import type { EarlierResult } from '../src/earlier.ts'
import type { workConnections } from '../src/store.ts'
import type { runningVersion } from '../src/version.ts'
import { uid } from '../src/graph.ts'
import { releaseGraph, type Project } from '../src/workflow.ts'
import { SchemeOfWork, Runs } from './scheme.tsx'
import { api, ApiError, when, type Me, type Workspace } from './api.ts'
import { Confirmation, type OwnerRequest } from './confirm.tsx'
import { msg, type Message } from './i18n.ts'
import { Changes } from './review.tsx'
import { Running } from './running.tsx'
import { Dialog, Empty, Rows, Tag } from './ui.tsx'
import './work.css'

// What the studio made of a decision. Nothing if no clear answer came.
type Answer = 'done' | 'refused' | undefined
type Status = {
  now: number
  latest: DevelopmentView | null
  // Only for the page of the work.
  shown?: Shown
  next: Next
  sending: keyof typeof unread | 'ahead' | null
  running: ReturnType<typeof runningVersion>
  connections: ReturnType<typeof workConnections>
  earlier: number[]
}
const states: Record<State, Message> = {
  idle: 'Not sent to development',
  development: 'In development',
  blocked: 'Blocked',
  implemented: 'Implemented',
}
const taskStates: Record<Task['state'], Message> = {
  planned: 'Planned',
  working: 'In work',
  checking: 'Being checked',
  done: 'Done',
  dropped: 'Dropped',
}
function useDevelopment(project: string, whole = false) {
  const [state, show] = useState<Status | null>()
  const [error, fail] = useState('')
  // The server sends a scheme only if it is not the one that is here.
  const scheme = useRef<Shown['scheme']>(undefined)
  const refresh = useCallback(async () => {
    try {
      const query = whole ? '?shown=' + (scheme.current?.time ?? '') : ''
      const now = await api<Status>('projects/' + project + '/development' + query)
      if (now.shown) {
        if (now.shown.schemeTime) now.shown.scheme ??= scheme.current
        scheme.current = now.shown.scheme
      }
      show(now)
      fail('')
    } catch (e) {
      fail((e as Error).message)
    }
  }, [project, whole])
  useEffect(() => {
    const visible = () => {
      if (!document.hidden) void refresh()
    }
    visible()
    const timer = setInterval(visible, 8000)
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [refresh])
  return { state, error, refresh }
}
const finished = (tasks: Task[]) => {
  const counted = tasks.filter((t) => t.state !== 'dropped')
  return counted.filter((t) => t.state === 'done').length + ' / ' + counted.length
}
// Who works now, in one line and in the words of the executor.
const worker = ({ role, program, task }: Active) =>
  [role, program, task && msg('task') + ' ' + task].filter(Boolean).join(' · ')

// One line above the specification.
export function ProgressLine({ project, open }: { project: string; open: () => void }) {
  const { state } = useDevelopment(project)
  const latest = state?.latest
  if (!latest || latest.imported) return null
  const { state: at, active, tasks } = latest
  const Icon = at === 'implemented' ? CheckCircle2 : at === 'development' ? Clock3 : TriangleAlert
  return (
    <button
      className={
        'deliveryProgress ' + ({ implemented: 'passed', blocked: 'blocked' }[at as string] ?? '')
      }
      onClick={open}
    >
      <Icon />
      <b>{latest.name}</b>
      <span>
        {msg(states[at])}
        {at === 'development' && active && ' · ' + active.step}
        {at === 'development' && !!tasks.length && ' · ' + msg('Tasks') + ' ' + finished(tasks)}
      </span>
      <ArrowRight />
    </button>
  )
}

const far = ({ name, state }: DevelopmentView) => name + ' · ' + msg(states[state])
// The address where the product names its release, with the personal confirmation.
function Version({
  project,
  me,
  owner,
  running,
  latest,
  settings,
  done,
}: {
  project: string
  me: Me
  owner: boolean
  latest: DevelopmentView | null
  running: Status['running']
  settings: () => void
  done: () => void
}) {
  const [pending, ask] = useState<OwnerRequest>()
  return (
    <>
      <Running far={latest && far(latest)} {...{ running, latest, owner, ask }} />
      {pending && (
        <Confirmation
          project={project}
          request={pending}
          me={me}
          close={() => ask(undefined)}
          done={() => {
            ask(undefined)
            done()
          }}
          settings={settings}
        />
      )}
    </>
  )
}
const unread = {
  unset: 'Set the version address first',
  unread: 'There is no fresh answer from the version address yet',
  named:
    'The product already names this release, so it is already published. Correct the description and approve a next edition, or publish the product with an earlier number.',
} as const satisfies Record<string, Message>
// Why the next release cannot be approved yet, and what to do about it.
export function ReleaseGate({
  work,
  me,
  settings,
  open,
  hold,
  renew,
}: {
  work: Workspace
  me: Me
  settings: () => void
  open: () => void
  // The page keeps its button in step with this.
  hold: (waits: boolean) => void
  // Loads the project again, from which the page takes every name of the release.
  renew: () => void
}) {
  const { state, refresh } = useDevelopment(work.p.id)
  const wait = state?.next.wait
  // The project of the page can be older than this answer. Then nothing can be approved until
  // both name the same release. Each answer asks for it once.
  const same = !!state && nameOf(state.next) === nameOf(next(work.p))
  useEffect(() => hold(!same || !!wait), [same, wait, hold])
  useEffect(() => {
    if (state && !same) renew()
  }, [state])
  if (!wait) return null
  const { running } = state
  return (
    <section className="stack">
      <div className="notice warning">
        <TriangleAlert />
        <div className="stack">
          <strong>
            {wait.reason === 'ahead'
              ? msg('The product names a release that this project does not know') + ' · ' + wait.release
              : wait.reason === 'development'
                ? msg('This release has to be implemented first') + ' · ' + wait.release
                : msg(unread[wait.reason])}
          </strong>
          <p>
            {msg(
              wait.reason === 'ahead'
                ? 'The same number would be given twice. Correct the manifest of the product or the version address.'
                : wait.reason !== 'development'
                  ? 'BAAG first has to see which release the product runs. Otherwise the same number could be given to another text.'
                  : running.state === 'unset'
                    ? 'Releases go one after another. BAAG learns that a release is implemented only from the version address of the product, and it is not set yet. Until then this draft can be edited, but not approved.'
                    : 'Releases go one after another. This draft can be approved as soon as the product reports that it runs this release. Until then it can be edited.',
            )}
          </p>
          <p>
            {msg('The product reports now')}: {running.name ?? msg('No release')}
          </p>
          <button className="textBtn" onClick={open}>
            {msg('Open the development')} <ArrowRight />
          </button>
        </div>
      </div>
      <Version
        project={work.p.id}
        latest={state.latest}
        owner={work.role === 'owner'}
        done={() => void refresh()}
        {...{ me, running, settings }}
      />
    </section>
  )
}

// Whether the page has the text of exactly this approval.
const holds = (p: Project, { release, edition }: DevelopmentView) =>
  editions(p.releases).findLast((e) => e.release === release)?.edition === edition
// All that has to be built, with the text of every item.
function ToBuild({ p, latest }: { p: Project; latest: DevelopmentView }) {
  const [open, show] = useState(false)
  const { added, changed, removed, since, sinceName } = latest.difference
  const here = holds(p, latest)
  function list() {
    const { changes, reworked } = difference(p, latest.release, since ?? 0)
    const kinds = { added: 'Added', changed: 'Changed', removed: 'Removed' } as const
    const focused = changes.map(({ change, item, before }) => ({
      id: item.id,
      kind: kinds[change],
      from: change === 'removed' ? item : before,
      to: change === 'removed' ? undefined : item,
    }))
    return (
      <div className="stack">
        {!!reworked.length && (
          <div>
            <b>{msg('Changed in the next editions')}</b>
            <ul>
              {reworked.map((r) => (
                <li key={r.id}>
                  {r.title} · {nameOf({ release: latest.release, edition: r.edition })}
                </li>
              ))}
            </ul>
          </div>
        )}
        <Changes
          before={since ? releaseGraph(p, approvalOf(p, since)) : []}
          after={releaseGraph(p, approvalOf(p, latest.release))}
          focused={focused}
        />
      </div>
    )
  }
  return (
    <details className="panel" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>
        <span>
          {msg('To build')}: {msg('added')} {added} · {msg('changed')} {changed} · {msg('removed')}{' '}
          {removed} · {sinceName ? msg('since') + ' ' + sinceName : msg('nothing was implemented before')}
        </span>
      </summary>
      {open && (here ? list() : <p>{msg('Please wait…')}</p>)}
    </details>
  )
}
// When a release was implemented, for the list of all releases.
export function Outcome({ p, num }: { p: Project; num: number }) {
  const { release, edition } = editionOf(p, num)
  const { implemented } = p.development?.[release] ?? {}
  if (implemented?.edition === edition)
    return (
      <small>
        {msg('Implemented')} · {when(implemented.time)}
        {implemented.version && ' · ' + implemented.version}
      </small>
    )
  const replaced = approvalOf(p, release) !== num
  if (!replaced && p.releases[num - 1].imported) return null
  return <small>{msg(replaced ? 'Replaced by a next edition' : states[releaseState(p, release)])}</small>
}

function Older({ count }: { count?: number }) {
  if (!count) return null
  return (
    <small>
      {msg('Only the latest are kept. Older ones that are not here any more')}: {count}
    </small>
  )
}
// One time that the release was given to the executor. What it does not have gets no line.
function Handover({ title, sent }: { title: string; sent: Sent }) {
  return (
    <div className="workTask">
      <b>{title}</b>
      <small>
        {when(sent.time)} · {sent.author}
      </small>
      {sent.mark && (
        <small>
          {msg('Mark')} · <code>{sent.mark}</code>
        </small>
      )}
      {sent.note && (
        <p className="workText">
          <b>{msg('Note of the owner')}</b> · {sent.note}
        </p>
      )}
    </div>
  )
}
function Sendings({ latest: { release, earlier, older } }: { latest: DevelopmentView }) {
  if (!earlier.length && !older?.earlier) return null
  return (
    <details className="panel">
      <summary>{msg('Earlier sendings of this release')}</summary>
      <div className="stack">
        {earlier.toReversed().map((s) => (
          <Handover key={s.time} title={nameOf({ release, edition: s.edition })} sent={s} />
        ))}
        <Older count={older?.earlier} />
      </div>
    </details>
  )
}
// The executor decides what sends the work back.
const serious = (f: Found) => f.stops !== false
function Finding({ found, release }: { found: Found; release: number }) {
  return (
    <div className="workTask">
      <p className="workText">{found.text}</p>
      <small>
        {found.level && found.level + ' · '}
        {!serious(found) && !!found.task && msg('task') + ' ' + found.task + ' · '}
        {nameOf({ release, edition: found.edition })} · {when(found.time)}
      </small>
    </div>
  )
}
// What a block does not have, such as a reason of the owner, gets no line.
function Reason({ block, title }: { block: Block; title: (id: string) => string }) {
  const { said, stopped } = block
  return (
    <div className="workTask">
      {stopped && <b>{msg('The owner stopped this release')}</b>}
      {block.reason && <p className="workText">{block.reason}</p>}
      {block.items?.map((i) => (
        <small key={i}>{title(i)}</small>
      ))}
      <small>
        {block.author} · {stopped && msg('since') + ' '}
        {when(block.time)}
      </small>
      {said && <small>{msg('What the executor said last before')}:</small>}
      {said?.map((x, i) => (
        <Fragment key={i}>
          <small>
            {[
              x.title,
              x.who,
              x.program,
              // There is never only a time.
              !(x.title || x.who || x.program || x.note) && msg('Run'),
              x.task && msg('task') + ' ' + x.task,
              when(x.time),
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
          {x.note && <p className="workText">{x.note}</p>}
        </Fragment>
      ))}
      {stopped && <p>{msg('A publishing that has already begun goes on. BAAG cannot call it back.')}</p>}
    </div>
  )
}
const sameSending = (a: DevelopmentView, b: DevelopmentView) =>
  a.release === b.release && a.edition === b.edition && a.mark === b.mark && a.attempt === b.attempt
// The page is read again all the time. An open question stays with its reason and means the sending
// for which it was opened, whatever has become of the release.
function Stopping({
  latest,
  failure,
  begin,
  stop,
}: {
  latest: DevelopmentView
  failure: string
  begin: () => void
  stop: (sending: DevelopmentView, intent: string, reason: string) => Promise<Answer>
}) {
  const [asked, ask] = useState(false)
  const [sending, mean] = useState(latest)
  const [reason, write] = useState('')
  // As in Sending: the same decision keeps its number, also if the dialog was closed meanwhile.
  const [intent, renew] = useState(() => uid())
  const [busy, hold] = useState(false)
  const develops = latest.state === 'development'
  function open() {
    begin()
    if (!sameSending(sending, latest)) renew(uid())
    mean(latest)
    ask(true)
  }
  async function confirm() {
    hold(true)
    const answer = await stop(sending, intent, reason.trim())
    hold(false)
    // Without an answer the question stays, so that the same decision can be sent once more.
    if (answer) ask(false)
    if (answer === 'done') write('')
  }
  return (
    <>
      {develops && (
        <div>
          <button className="btn" onClick={open}>
            {msg('Stop this release')}
          </button>
        </div>
      )}
      {asked && (
        <Dialog title={msg('Stop this release') + ' · ' + sending.name} close={() => !busy && ask(false)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              void confirm()
            }}
          >
            {failure && (
              <p role="alert" className="notice warning">
                {failure}
              </p>
            )}
            {!(develops && sameSending(sending, latest)) && (
              <p role="alert" className="notice warning">
                {msg(
                  'This release was implemented, blocked or sent again since you opened this question. Close it and read the present state. Your reason stays in the field.',
                )}
              </p>
            )}
            <p>
              {msg(
                'The executor gives up the work under way. The release is blocked at once, and then you approve a next edition of it or send it again.',
              )}
            </p>
            <label>
              {msg('Reason, if you want to give one')}
              <textarea
                maxLength={4000}
                rows={3}
                value={reason}
                onChange={(e) => (write(e.target.value), renew(uid()))}
              />
            </label>
            <div className="flow wrap">
              <button type="button" className="btn" disabled={busy} onClick={() => ask(false)}>
                {msg('Cancel')}
              </button>
              <button className="btn primary" disabled={busy}>
                {msg('Stop now')}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  )
}
function Sending({
  blocked,
  wait,
  send,
}: {
  blocked: boolean
  wait?: NonNullable<Status['sending']>
  send: (intent: string, note: string) => Promise<void>
}) {
  const [note, write] = useState('')
  // The same decision keeps its number, also if its answer was lost and it is sent once more.
  const [intent, renew] = useState(() => uid())
  const [busy, hold] = useState(false)
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        hold(true)
        void send(intent, note.trim()).finally(() => hold(false))
      }}
    >
      <label>
        {msg('Note for the executor, if needed')}
        <textarea
          maxLength={4000}
          rows={3}
          value={note}
          onChange={(e) => (write(e.target.value), renew(uid()))}
        />
      </label>
      {wait && wait !== 'ahead' && <p className="notice warning">{msg(unread[wait])}</p>}
      <div>
        <button className="btn primary" disabled={busy || !!wait}>
          {msg(blocked ? 'Send again as it is' : 'Send to development')}
        </button>
      </div>
    </form>
  )
}

export default function Work({
  work,
  me,
  settings,
  connect,
  read,
  branches,
  reload,
}: {
  work: Workspace
  me: Me
  settings: () => void
  connect: () => void
  read: (id: string) => void
  branches: () => void
  reload: () => Promise<void>
}) {
  const pid = work.p.id
  const owner = work.role === 'owner'
  const { state, error, refresh } = useDevelopment(pid, true)
  const [failure, fail] = useState('')
  // The progress is read all the time. If the owner has approved meanwhile, the texts of
  // the page are still of the earlier release or edition.
  const behind = !!state?.latest && !holds(work.p, state.latest)
  useEffect(() => {
    if (behind) void reload().catch(() => {})
  }, [state, behind])
  if (!state)
    return error ? (
      <p role="alert" className="notice warning">
        {error}
      </p>
    ) : (
      <p>{msg('Please wait…')}</p>
    )
  const { latest, running, shown } = state
  const { wait } = state.next
  // The server decides whether work was reported since the release was sent. The same answer ends
  // the approval of a next edition.
  const reported = wait?.reason === 'development'
  // Neither a next edition nor sending helps then, so the page advises neither.
  const ahead = wait?.reason === 'ahead' && (
    <p className="notice warning">
      {msg('The product names a release that this project does not know')} · {wait.release}.{' '}
      {msg(
        'Correct the manifest of the product or the version address first. Until then no release can be approved or sent.',
      )}
    </p>
  )
  const items = new Map(releaseGraph(work.p).map((n) => [n.id, n]))
  const title = (id: string) => items.get(id)?.title ?? id
  // Items of a done task that its version does not prove: they came later, or the owner has corrected
  // them since.
  const open = (t: Task) =>
    t.state === 'done'
      ? t.items.filter((id) => t.unproven?.includes(id) || latest?.uncovered.includes(id))
      : []
  // It names the handover that the owner has read about. If there is a later one, its block may have
  // another reason.
  async function decide(
    way: string,
    { release, edition, mark, attempt }: DevelopmentView,
    decision: { intent: string; note?: string; reason?: string },
  ) {
    let answer: Answer = 'done'
    fail('')
    try {
      await api('projects/' + pid + '/development' + way, {
        ...decision,
        release,
        edition,
        mark,
        attempt,
      })
    } catch (e) {
      answer = e instanceof ApiError && e.status === 409 ? 'refused' : undefined
      fail((e as Error).message)
    }
    // Also after a refusal, which says that the page is old.
    await refresh()
    return answer
  }
  return (
    <div className="stack work">
      {(error || failure) && (
        <p role="alert" className="notice warning">
          {failure || error}
        </p>
      )}
      {!latest ? (
        <Empty>
          <p>
            {msg('Approve the first release. It goes into development, and this page shows the work.')}
          </p>
        </Empty>
      ) : (
        <>
          <section className="panel stack">
            <div className="spread">
              <h2>{latest.name}</h2>
              <span className={'pill ' + (latest.state === 'implemented' ? 'ready' : '')}>
                {msg(states[latest.state])}
              </span>
            </div>
            {latest.implemented && (
              <p>
                {msg('The product reported this release.')} {when(latest.implemented.time)}
                {latest.implemented.version && ' · ' + latest.implemented.version}
                {latest.implemented.commit && ' · ' + latest.implemented.commit.slice(0, 12)}
              </p>
            )}
            {latest.state === 'development' &&
              (latest.active ? (
                <div className="workNow">
                  <Clock3 />
                  <div>
                    <strong>{latest.active.step}</strong>
                    <small>
                      {[worker(latest.active), msg('since') + ' ' + when(latest.active.since)]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                    {latest.active.note && <p className="workText">{latest.active.note}</p>}
                  </div>
                </div>
              ) : (
                !reported && <p>{msg('Waits for the executor to take it.')}</p>
              ))}
            {latest.silentSince && (
              <p className="workAlert">
                {msg('No news since')} {when(latest.silentSince)}
              </p>
            )}
            {latest.state === 'development' && running.state === 'unset' && (
              <p className="notice warning">
                {msg(
                  'No version address is set. BAAG cannot learn that this release is implemented, and the next one cannot be approved. Set the address below.',
                )}
              </p>
            )}
            {latest.state === 'blocked' && latest.blocked && (
              <>
                {!latest.blocked.stopped && <h3>{msg('Why it cannot be built')}</h3>}
                <Reason block={latest.blocked} title={title} />
                {latest.blocked.stopped && running.current && (
                  <p className="notice warning">{msg('The product runs this release all the same.')}</p>
                )}
                {ahead || (
                  <p>
                    {msg(
                      'Correct the description and approve it as the next edition of this release, or send it again as it is.',
                    )}
                  </p>
                )}
                {work.role !== 'viewer' && (
                  <button className="textBtn" onClick={branches}>
                    {msg('Open the drafts')} <ArrowRight />
                  </button>
                )}
              </>
            )}
            {latest.state === 'idle' &&
              (ahead || (
                <p>
                  {msg(
                    latest.imported
                      ? 'This release came from another installation. Approve it here first.'
                      : 'Nobody is building this release, and nothing starts by itself. Send it, or approve a next edition of it.',
                  )}
                </p>
              ))}
            {owner && (latest.state === 'blocked' || (latest.state === 'idle' && !latest.imported)) && (
              <Sending
                key={[latest.state, latest.edition, latest.sent?.time].join()}
                blocked={latest.state === 'blocked'}
                wait={state.sending ?? undefined}
                send={async (intent, note) => {
                  await decide('', latest, { intent, note: note || undefined })
                }}
              />
            )}
            {owner && (
              <Stopping
                latest={latest}
                failure={failure}
                begin={() => fail('')}
                stop={(sending, intent, reason) =>
                  decide('/stop', sending, { intent, reason: reason || undefined })
                }
              />
            )}
            {latest.sent && <Handover title={msg('Sent to development')} sent={latest.sent} />}
            {!state.connections.length && latest.state !== 'implemented' && (
              <div className="callout spread">
                <span>{msg('No executor is connected. Create a connection for work.')}</span>
                {work.role !== 'viewer' && (
                  <button className="btn" onClick={connect}>
                    {msg('Connect')} <ArrowRight />
                  </button>
                )}
              </div>
            )}
          </section>
          <Version
            project={pid}
            done={() => void refresh()}
            {...{ me, owner, running, latest, settings }}
          />
          <ToBuild p={work.p} latest={latest} />
          {shown?.scheme && <SchemeOfWork scheme={shown.scheme} shown={shown} now={state.now} />}
          {!!shown?.runs.length && (
            <details className="panel" open={!shown.scheme}>
              <summary>
                {msg('Runs')} · {shown.runs.length}
              </summary>
              <div className="stack">
                <Runs runs={shown.runs} scheme={shown.scheme} now={state.now} />
                <Older count={shown.older} />
              </div>
            </details>
          )}
          {!!latest.tasks.length && (
            <section className="panel stack">
              <h2>
                {msg('Tasks')} · {finished(latest.tasks)}
              </h2>
              <Rows items={latest.tasks}>
                {(t) => (
                  <details className="workItem" key={t.number}>
                    <summary>
                      {t.state === 'done' ? <CheckCircle2 /> : <CircleDashed />}
                      <span>
                        {t.number} · {t.title}
                      </span>
                      <small>
                        {msg(taskStates[t.state])}
                        {open(t).length > 0 &&
                          ' · ' + msg('not confirmed by a version yet') + ': ' + open(t).length}
                      </small>
                    </summary>
                    <div className="stack">
                      <p className="workText">{t.text}</p>
                      {t.note && <p className="workText">{t.note}</p>}
                      {latest.findings.some((f) => f.task === t.number && serious(f)) && (
                        <b>{msg('What the checks have found')}</b>
                      )}
                      {latest.findings
                        .filter((f) => f.task === t.number && serious(f))
                        .map((f, i) => (
                          <Finding key={i} found={f} release={latest.release} />
                        ))}
                      {t.careful && <small>{msg('High-risk task')}</small>}
                      {t.items.map((id) => (
                        <Fragment key={id}>
                          {items.has(id) ? (
                            <button type="button" className="textBtn" onClick={() => read(id)}>
                              <Tag kind={items.get(id)!.kind} iconOnly /> {title(id)}
                            </button>
                          ) : (
                            <small>
                              {id} · {msg('To be removed from the product')}
                            </small>
                          )}
                          {open(t).includes(id) && (
                            <small className="workAlert">
                              {title(id)} · {msg('not confirmed by a version yet')}
                            </small>
                          )}
                        </Fragment>
                      ))}
                      <small>
                        {t.author} · {when(t.time)}
                        {t.edition && ' · ' + nameOf({ release: latest.release, edition: t.edition })}
                        {t.version && ' · ' + t.version}
                      </small>
                    </div>
                  </details>
                )}
              </Rows>
            </section>
          )}
          {!!latest.uncovered.length && (
            <details className="panel">
              <summary>
                {msg('Covered by no task')} · {latest.uncovered.length}
              </summary>
              <Rows items={latest.uncovered}>
                {(id) => (
                  <div className="workTask" key={id}>
                    {title(id)}
                  </div>
                )}
              </Rows>
            </details>
          )}
          {(latest.findings.some((f) => !f.task && serious(f)) || !!latest.older?.findings) && (
            <details className="panel">
              <summary>{msg('What the checks of the whole release have found')}</summary>
              <div className="stack">
                {latest.findings
                  .filter((f) => !f.task && serious(f))
                  .map((f, i) => (
                    <Finding key={i} found={f} release={latest.release} />
                  ))}
                <Older count={latest.older?.findings} />
              </div>
            </details>
          )}
          {!latest.findings.every(serious) && (
            <details className="panel">
              <summary>
                {msg('Report of the release')} · {latest.findings.filter((f) => !serious(f)).length}
              </summary>
              <div className="stack">
                <p>{msg('The checks have found this too, and it stopped nothing.')}</p>
                {latest.findings
                  .filter((f) => !serious(f))
                  .map((f, i) => (
                    <Finding key={i} found={f} release={latest.release} />
                  ))}
              </div>
            </details>
          )}
          <Sendings latest={latest} />
          {latest.blocks.length > (latest.blocked ? 1 : 0) && (
            <details className="panel">
              <summary>{msg('Earlier blocks')}</summary>
              <div className="stack">
                {latest.blocks
                  .slice(0, latest.blocked ? -1 : undefined)
                  .toReversed()
                  .map((b) => (
                    <Reason key={b.time} block={b} title={title} />
                  ))}
                <Older count={latest.older?.blocks} />
              </div>
            </details>
          )}
        </>
      )}
      {!!state.earlier.length && (
        <section className="panel stack">
          <h2>{msg('Results of earlier versions of BAAG')}</h2>
          <p>
            {msg(
              'BAAG could once build and check a release itself. These results stay readable and do not make a release implemented.',
            )}
          </p>
          {state.earlier.map((num) => (
            <Earlier key={num} project={pid} release={num} owner={owner} />
          ))}
        </section>
      )}
    </div>
  )
}

function Earlier({ project, release, owner }: { project: string; release: number; owner: boolean }) {
  const [found, show] = useState<EarlierResult>()
  const [error, fail] = useState('')
  const path = 'projects/' + project + '/earlier/' + release
  async function load() {
    if (found) return
    fail('')
    try {
      show(await api(path))
    } catch (e) {
      fail((e as Error).message)
    }
  }
  return (
    <details className="workItem" onToggle={(e) => e.currentTarget.open && void load()}>
      <summary>
        <CircleDashed />
        <span>R{release}</span>
      </summary>
      <div className="stack">
        {error && <p role="alert">{error}</p>}
        {found && (
          <>
            <small>
              {[found.time && when(found.time), found.made, found.checker, found.digest?.slice(0, 16)]
                .filter(Boolean)
                .join(' · ')}
            </small>
            {found.result && (
              <p>
                {found.result.reference.kind} · <code>{found.result.reference.id}</code>
                {found.result.summary && <> · {found.result.summary}</>}
              </p>
            )}
            {found.result?.reference.url && (
              <a
                className="textBtn"
                href={found.result.reference.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {found.result.reference.url}
              </a>
            )}
            <Rows items={found.examples}>
              {(c) => (
                <div className="workTask" key={c.key}>
                  <strong>{c.title}</strong>
                  <p>
                    {c.label} → {c.expected}
                  </p>
                  <small>
                    {c.evidence ?? msg('The checker confirmed this example without a comment.')}
                  </small>
                </div>
              )}
            </Rows>
            <div className="flow wrap">
              {found.images &&
                [1280, 390].map((width) => (
                  <a
                    key={width}
                    className="textBtn"
                    target="_blank"
                    rel="noopener noreferrer"
                    href={'/api/' + path + '/image/' + width}
                  >
                    {msg('Screenshot')} · {width} px
                  </a>
                ))}
              {owner && (
                <a className="textBtn" href={'/api/' + path + '/file'} download>
                  {msg('Download the result')}
                </a>
              )}
            </div>
          </>
        )}
      </div>
    </details>
  )
}
