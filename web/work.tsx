import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ArrowRight, CheckCircle2, CircleDashed, Clock3, TriangleAlert } from 'lucide-react'
import type { Production } from '../src/contents.ts'
import type { EarlierResult } from '../src/earlier.ts'
import type { Backlog, Obligation, Progress, TaskView } from '../src/progress.ts'
import type { workConnections } from '../src/store.ts'
import type { runningVersion } from '../src/version.ts'
import { api, when, type Me, type Workspace } from './api.ts'
import { Confirmation, type OwnerRequest } from './confirm.tsx'
import { msg, type Message } from './i18n.ts'
import { Running } from './running.tsx'
import { Empty, Rows, Tag } from './ui.tsx'
import './work.css'

type State = Omit<Backlog, 'finished'> & {
  now: number
  running: ReturnType<typeof runningVersion>
  production: Production
  connections: ReturnType<typeof workConnections>
  earlier: number[]
  suspended: ReturnType<typeof workConnections>
}
// What works differently comes first, then what nobody has planned.
const order: Progress[] = ['differs', 'free', 'remove', 'own', 'open', 'done', 'confirmed']
const names: Record<Progress, Message> = {
  differs: 'Works differently',
  free: 'Not planned by anyone',
  remove: 'To be removed from the product',
  open: 'In work',
  done: 'Reported done',
  own: 'Checked only by its author',
  confirmed: 'Confirmed',
}
const hints: Record<Progress, Message> = {
  differs: 'A check found that the product does something else.',
  free: 'No task covers this part of the release yet.',
  remove: 'It left the specification and is still in the product.',
  open: 'At least one task is not done.',
  done: 'The author says it is done. Nobody has checked this version yet.',
  own: 'The connection that checked it also reported a task about it. Another one has to confirm it.',
  confirmed: 'Another connection found that the product works as described.',
}
const taskStates: Record<TaskView['state'], Message> = {
  planned: 'Planned',
  working: 'In work',
  waiting: 'Waiting',
  done: 'Reported done',
  dropped: 'Dropped',
}
const results = {
  matches: 'Works as described',
  differs: 'Works differently',
  gone: 'No longer in the product',
} as const
const looks = {
  look: 'The description changed',
  needless: 'No longer needed',
  remove: 'To be removed from the product',
} as const

function useProgress(project: string) {
  const [state, show] = useState<State | null>()
  const [error, fail] = useState('')
  const refresh = useCallback(async () => {
    try {
      show(await api<State>('projects/' + project + '/progress'))
      fail('')
    } catch (e) {
      fail((e as Error).message)
    }
  }, [project])
  useEffect(() => {
    const visible = () => {
      if (!document.hidden) void refresh()
    }
    visible()
    const timer = setInterval(visible, 15000)
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [refresh])
  return { state, error, refresh }
}

// One line above the specification. It appears once somebody reports about it.
export function ProgressLine({ project, open }: { project: string; open: () => void }) {
  const { state } = useProgress(project)
  if (!state || (!state.tasks.length && !state.totals.confirmed && !state.totals.differs)) return null
  const waiting = state.questions.filter((q) => !q.answer).length
  const trouble = waiting || state.totals.differs
  const Icon = state.confirmed ? CheckCircle2 : trouble ? TriangleAlert : Clock3
  return (
    <button
      className={'deliveryProgress ' + (trouble ? 'blocked' : state.confirmed ? 'passed' : '')}
      onClick={open}
    >
      <Icon />
      <b>R{state.release}</b>
      <span>
        {msg('Confirmed')} {state.totals.confirmed} / {state.obligations.length}
        {!!state.totals.differs && ' · ' + msg('Works differently') + ' ' + state.totals.differs}
        {!!waiting && ' · ' + msg('Questions') + ' ' + waiting}
      </span>
      <ArrowRight />
    </button>
  )
}

function TaskLine({ task, children }: { task: TaskView; children?: ReactNode }) {
  return (
    <div className="workTask">
      <div className="spread">
        <strong>
          {task.number} · {task.title}
        </strong>
        <span className="pill">{msg(taskStates[task.state])}</span>
      </div>
      <small>
        {task.author} · R{task.release} · {when(task.time)}
        {task.version && ' · ' + task.version}
      </small>
      {task.reason && <p>{task.reason}</p>}
      {task.silent && <p className="workAlert">{msg('No news for more than a day.')}</p>}
      {task.link && (
        <a href={task.link} target="_blank" rel="noopener noreferrer">
          {task.link}
        </a>
      )}
      {children}
    </div>
  )
}
// A key can be stolen and expire before anybody notices.
function Compromised({ close }: { close: () => void }) {
  const [sure, confirm] = useState(false)
  if (!sure)
    return (
      <button type="button" className="subtle" onClick={() => confirm(true)}>
        {msg('It was compromised')}
      </button>
    )
  return (
    <div className="flow wrap">
      <small>{msg('All its keys are closed, and what it confirmed so far no longer counts.')}</small>
      <button type="button" className="btn" onClick={() => confirm(false)}>
        {msg('Cancel')}
      </button>
      <button type="button" className="btn red" onClick={close}>
        {msg('Close the connection')}
      </button>
    </div>
  )
}
function Part({
  item,
  runs,
  tasks,
  read,
  revoke,
}: {
  item: Obligation
  // Whether its finished work is in the running version. Empty if nobody can say.
  runs?: boolean
  tasks: TaskView[]
  read: (id: string) => void
  revoke?: (connection: string) => void
}) {
  return (
    <details className="workItem">
      <summary>
        <Tag kind={item.kind} iconOnly />
        <span>{item.title}</span>
        {runs && <span className="pill ready">{msg('In the running version')}</span>}
        {runs === false && <span className="pill">{msg('Unknown if in the running version')}</span>}
        <small>{item.tasks.map((t) => t.number).join(', ')}</small>
      </summary>
      <div className="stack">
        {tasks.map((t) => (
          <TaskLine key={t.number} task={t} />
        ))}
        {item.statements.toReversed().map((s, i) => (
          <div className="workTask" key={i}>
            <strong>{msg(results[s.result])}</strong>
            {s.note && <p>{s.note}</p>}
            <small>
              {s.author} · {s.version} · {when(s.time)}
            </small>
            {s.outdated && (
              <p>
                {msg('The work was reported done for another version since. This one was not checked.')}
              </p>
            )}
            {!s.distrusted && s.suspended && s.result !== 'differs' && (
              <p>
                {msg(
                  'BAAG was restored from a copy since. This counts again only after you allow the connection and it repeats the check.',
                )}
              </p>
            )}
            {s.distrusted ? (
              <p className="workAlert">
                {msg('This connection was compromised. The statement does not count.')}
              </p>
            ) : (
              s.by && revoke && <Compromised close={() => revoke(s.by!)} />
            )}
          </div>
        ))}
        {item.state !== 'remove' && (
          <button type="button" className="textBtn" onClick={() => read(item.id)}>
            {msg('Read the description')} <ArrowRight />
          </button>
        )}
      </div>
    </details>
  )
}

export default function Work({
  work,
  me,
  settings,
  connect,
  read,
  answer,
}: {
  work: Workspace
  me: Me
  settings: () => void
  connect: () => void
  read: (id: string) => void
  // Opens the branch with the question. Only an owner can answer.
  answer: (branch: string, question: string) => void
}) {
  const pid = work.p.id
  const owner = work.role === 'owner'
  const { state, error, refresh } = useProgress(pid)
  const [pending, ask] = useState<OwnerRequest>()
  const [failure, fail] = useState('')
  if (!state)
    return error ? (
      <p role="alert" className="notice warning">
        {error}
      </p>
    ) : (
      <p>{msg('Please wait…')}</p>
    )
  const { totals, obligations, tasks, release, production } = state
  const runs = new Map(
    production.state === 'known'
      ? [
          ...production.live.map((id) => [id, true] as const),
          ...production.ready.map((id) => [id, false] as const),
        ]
      : [],
  )
  const open = state.questions.filter((q) => !q.answer)
  const attention = tasks.filter(
    (t) =>
      t.state === 'waiting' ||
      t.silent ||
      (t.state !== 'dropped' && t.items.some((i) => i.now !== 'same')),
  )
  const name = (id: string) => work.p.releases.length && obligations.find((o) => o.id === id)?.title
  const working = new Set(state.connections.map((c) => c.id))
  const left = [
    ...new Map(
      tasks
        .filter((t) => !working.has(t.by) && !['done', 'dropped'].includes(t.state))
        .map((t) => [t.by, t.author]),
    ),
  ]
  async function change(body: { drop: string } | { compromised: string } | { allow: string }) {
    fail('')
    try {
      await api('projects/' + pid + '/tasks', body)
      await refresh()
    } catch (e) {
      fail((e as Error).message)
    }
  }
  return (
    <div className="stack work">
      {(error || failure) && (
        <p role="alert" className="notice warning">
          {failure || error}
        </p>
      )}
      {!release ? (
        <Empty>
          <p>{msg('Approve the first release. Then this page shows what is done and what is left.')}</p>
        </Empty>
      ) : (
        <>
          <section className="panel stack">
            <div className="spread">
              <h2>
                R{release} ·{' '}
                {state.confirmed
                  ? msg('Everything is confirmed')
                  : msg('Confirmed') + ' ' + totals.confirmed + ' / ' + obligations.length}
              </h2>
              {!!state.planned && (
                <small>
                  {msg('Planned for later')} · {state.planned}
                </small>
              )}
            </div>
            <div className="workBar" aria-hidden>
              {order
                .toReversed()
                .map(
                  (s) => totals[s] > 0 && <span key={s} className={s} style={{ flexGrow: totals[s] }} />,
                )}
            </div>
            <p>
              {msg(
                'BAAG does not do the work or check it. It shows what connections and people reported about this release.',
              )}
            </p>
            {!state.connections.length && (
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
          {owner && !!state.suspended.length && (
            <section className="panel stack">
              <h2>{msg('Restored from a copy')}</h2>
              <p>
                {msg(
                  'The copy may not know which connection was compromised or who worked on what since it was made. Until you allow a connection again, it confirms nothing. Allow only one that you trust and that did no work after the copy.',
                )}
              </p>
              {state.suspended.map((c) => (
                <div className="spread" key={c.id}>
                  <span>
                    {c.label} · {c.person}
                  </span>
                  <button className="btn" onClick={() => void change({ allow: c.id })}>
                    {msg('Let it confirm')}
                  </button>
                </div>
              ))}
            </section>
          )}
          {!!open.length && (
            <section className="panel stack">
              <h2>
                {msg('Work waits for an answer')} · {open.length}
              </h2>
              <Rows items={open}>
                {(q) => (
                  <div className="workTask" key={q.id}>
                    <p>{q.body}</p>
                    <small>
                      {name(q.item)} · {q.author}
                    </small>
                    {owner && q.branch && (
                      <button className="btn" onClick={() => answer(q.branch!, q.id)}>
                        {msg('Reply')}
                      </button>
                    )}
                  </div>
                )}
              </Rows>
            </section>
          )}
          {!!attention.length && (
            <section className="panel stack">
              <h2>
                {msg('Tasks that need a look')} · {attention.length}
              </h2>
              <Rows items={attention}>
                {(t) => (
                  <TaskLine key={t.by + t.number} task={t}>
                    {t.items.map(
                      (i) =>
                        i.now !== 'same' && (
                          <small key={i.id}>
                            {name(i.id) ?? i.id} · {msg(looks[i.now])}
                          </small>
                        ),
                    )}
                  </TaskLine>
                )}
              </Rows>
            </section>
          )}
          {order.map((s) => {
            const items = obligations.filter((o) => o.state === s)
            return (
              !!items.length && (
                <details key={s} className="panel workGroup" open={s === 'differs'}>
                  <summary>
                    <i className={s} />
                    <h2>
                      {msg(names[s])} · {items.length}
                    </h2>
                  </summary>
                  <p>{msg(hints[s])}</p>
                  <Rows items={items}>
                    {(o) => (
                      <Part
                        key={o.id}
                        item={o}
                        runs={runs.get(o.id)}
                        tasks={tasks.filter((t) => o.tasks.some((x) => x.number === t.number))}
                        read={read}
                        revoke={owner ? (compromised) => void change({ compromised }) : undefined}
                      />
                    )}
                  </Rows>
                </details>
              )
            )
          })}
          {owner &&
            left.map(([by, author]) => (
              <section className="panel spread" key={by}>
                <span>
                  {author} ·{' '}
                  {msg('This connection no longer works. Its open tasks still count as in work.')}
                </span>
                <button className="btn" onClick={() => void change({ drop: by })}>
                  {msg('Drop its tasks')}
                </button>
              </section>
            ))}
          <Running running={state.running} production={production} owner={owner} ask={ask} />
        </>
      )}
      {!!state.earlier.length && (
        <section className="panel stack">
          <h2>{msg('Results of earlier versions of BAAG')}</h2>
          <p>
            {msg(
              'BAAG could once build and check a release itself. These results stay readable and do not count as a confirmation.',
            )}
          </p>
          {state.earlier.map((num) => (
            <Earlier key={num} project={pid} release={num} owner={owner} />
          ))}
        </section>
      )}
      {pending && (
        <Confirmation
          project={pid}
          request={pending}
          me={me}
          close={() => ask(undefined)}
          done={() => {
            ask(undefined)
            void refresh()
          }}
          settings={settings}
        />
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
