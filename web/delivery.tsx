import { useCallback, useEffect, useRef, useState } from 'react'
import { startAuthentication } from '@simplewebauthn/browser'
import {
  Activity,
  ArrowRight,
  Box,
  CheckCircle2,
  Copy,
  Download,
  Monitor,
  RefreshCw,
  Play,
  Server,
  Terminal,
} from 'lucide-react'
import { msg, type Message } from './i18n.ts'
import { api, when, workspace, type Workspace, type Me } from './api.ts'
import { RichText } from './text.tsx'
import { Dialog } from './ui.tsx'
import { uid } from '../src/graph.ts'
import type { Status } from '../src/delivery/control.ts'
import type { Engine, Harness } from '../src/delivery/plan.ts'
import type { Control } from '../src/delivery/protocol.ts'
import './delivery.css'

const labels: Record<Harness, string> = {
  pi: 'Pi',
  claude: 'Claude Code',
  local: msg('Offline example'),
  browser: msg('Browser check'),
}
const terms: Record<string, Message> = {
  initial: 'Starting state',
  action: 'Interaction',
  outcome: 'Unexpected result',
  layout: 'Page overflow',
  join: 'Pairing requested',
  denied: 'Pairing rejected',
  offer: 'Task offered',
  start: 'Task started',
  expired: 'Assignment expired',
  running: 'In progress',
  paused: 'Paused',
  verified: 'Browser checks passed',
  cancelled: 'Cancelled',
  superseded: 'Newer release',
  offline: 'Offline',
  busy: 'Busy',
  ready: 'Available',
  missing: 'No runner',
  queued: 'Queued',
  working: 'Working',
  offered: 'Awaiting start',
  waiting: 'Waiting for input',
  done: 'Done',
  backoff: 'Retry scheduled',
  stopped: 'Requires attention',
  limit: 'Start limit reached',
  launch: 'Start work',
  resume: 'Resume work',
  pause: 'Pause',
  cancel: 'Cancel run',
  admit: 'Connect runner',
  drain: 'Stop new tasks',
  enable: 'Enable runner',
  clear: 'Confirm cleanup',
  revoke: 'Revoke access',
  tool: 'Tool failed',
  timeout: 'Time limit',
  invalid: 'Invalid output',
  lost: 'Lease expired',
  test: 'Browser check failed',
  cleanup: 'Cleanup required',
  interrupted: 'Interrupted',
  draining: 'Draining',
}
const title = (code: string) => (Object.hasOwn(terms, code) ? msg(terms[code]) : code)
type Request = { cmd: Control; text: string }
function Confirmation({
  request,
  me,
  path,
  close,
  done,
  settings,
}: {
  request: Request
  me: Me
  path: string
  close: () => void
  done: () => void
  settings: () => void
}) {
  const [code, pair] = useState(''),
    [password, enter] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [intent, retry] = useState(() => uid())
  const { cmd } = request
  const check = !['cancel', 'pause', 'revoke', 'drain'].includes(cmd.op)
  const needKey = check && !me.user?.passkey && !me.localPassword
  async function confirm() {
    setBusy(true)
    setError('')
    try {
      const action = { intent, cmd: cmd.op === 'admit' ? { ...cmd, code } : cmd }
      const proof = check ? await api(path + '/confirm', action) : undefined
      const response = proof?.options
        ? await startAuthentication({ optionsJSON: proof.options })
        : undefined
      const result = await api(path, {
        ...action,
        code: proof?.code,
        response,
        password: check && !response ? password : undefined,
      })
      if (result.denied) {
        retry(uid())
        setError(msg('The pairing code did not match. Check the terminal and try again.'))
        return
      }
      done()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      close={() => {
        if (!busy) close()
      }}
      title={title(cmd.op)}
    >
      <form
        className="orderForm"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && !needKey) void confirm()
        }}
      >
        <p>{request.text}</p>
        {cmd.op === 'admit' && (
          <>
            <code>{cmd.runner}</code>
            <p>
              {msg(
                'Match the full fingerprint in the terminal before entering the code. This machine can receive selected project data after you start work.',
              )}
            </p>
            <label>
              {msg('Pairing code')}
              <input
                required
                value={code}
                inputMode="numeric"
                maxLength={8}
                pattern="[0-9]{8}"
                autoComplete="off"
                onChange={(e) => pair(e.target.value)}
              />
            </label>
          </>
        )}
        {cmd.op === 'clear' && (
          <p className="notice warning">
            {msg(
              'First stop the process and remove the temporary environment on that machine. Confirm only after you have inspected it.',
            )}
          </p>
        )}
        {cmd.op === 'launch' && (
          <p>
            {msg(
              'This authorizes one local build through browser verification. It does not authorize production deployment.',
            )}
          </p>
        )}
        {needKey ? (
          <button type="button" className="btn" onClick={settings}>
            {msg('Register a passkey in Settings')}
          </button>
        ) : (
          check &&
          !me.user?.passkey && (
            <label>
              {msg('Account password')}
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                required
                onChange={(e) => enter(e.target.value)}
              />
            </label>
          )
        )}
        {error && (
          <p role="alert" className="notice warning">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn" disabled={busy} onClick={close}>
            {msg('Cancel')}
          </button>
          <button className="btn primary" disabled={busy || needKey}>
            {busy ? msg('Please wait…') : title(cmd.op)}
          </button>
        </footer>
      </form>
    </Dialog>
  )
}
function Command({ value }: { value: string }) {
  const [copied, set] = useState(false)
  return (
    <div className="commandLine">
      <code>{value}</code>
      <button
        className="icon"
        aria-label={msg('Copy command')}
        onClick={() =>
          void navigator.clipboard
            .writeText(value)
            .then(() => set(true))
            .catch(() => set(false))
        }
      >
        {copied ? <CheckCircle2 /> : <Copy />}
      </button>
    </div>
  )
}
type Ask = (r: Request) => void
function Fleet({ data, project, ask }: { data: Status; project: string; ask: Ask }) {
  const [kind, choose] = useState<Harness>('pi')
  return (
    <section className="panel stack fleet">
      <h2>{msg('Runners')}</h2>
      {data.runners.map((r) => (
        <div key={r.id} className="worker">
          <Server />
          <div>
            <strong>
              {r.name} · {labels[r.harness]}
            </strong>
            <small>
              {r.version} {r.model} · {r.id.slice(0, 12)}
            </small>
            {r.phase === 'pending' ? (
              <small>
                {msg('Waiting for your confirmation until')} {when(r.expires)}
              </small>
            ) : (
              <small>
                {r.quarantine
                  ? title('cleanup')
                  : r.phase === 'draining'
                    ? title('draining')
                    : r.busy
                      ? title('busy')
                      : r.online
                        ? title('ready')
                        : title('offline')}
              </small>
            )}
          </div>
          <div className="flow wrap">
            {r.phase === 'pending' ? (
              <button
                className="btn primary"
                onClick={() =>
                  ask({
                    cmd: { op: 'admit', runner: r.id, code: '' },
                    text: r.name + ' · ' + labels[r.harness] + ' · ' + r.version + ' ' + (r.model ?? ''),
                  })
                }
              >
                {title('admit')}
              </button>
            ) : r.quarantine ? (
              <button
                className="btn"
                onClick={() =>
                  ask({ cmd: { op: 'clear', runner: r.id, lease: r.quarantine }, text: r.name })
                }
              >
                {title('clear')}
              </button>
            ) : (
              <button
                className="subtle"
                onClick={() =>
                  ask({
                    cmd: { op: r.phase === 'ready' ? 'drain' : 'enable', runner: r.id },
                    text: r.name,
                  })
                }
              >
                {title(r.phase === 'ready' ? 'drain' : 'enable')}
              </button>
            )}
            {r.phase !== 'revoked' && (
              <button
                className="subtle"
                onClick={() =>
                  ask({ cmd: { op: 'revoke', runner: r.id }, text: r.name + ' · ' + r.id.slice(0, 12) })
                }
              >
                {title('revoke')}
              </button>
            )}
          </div>
        </div>
      ))}
      <details open={!data.runners.length}>
        <summary>
          <Terminal />
          {msg('Connect a machine')}
        </summary>
        <div className="stack">
          <p>
            {msg(
              'Run from the repository on the machine that will do the work. Use a separate terminal for each runner. Leave it running.',
            )}
          </p>
          <select
            aria-label={msg('Runner type')}
            value={kind}
            onChange={(e) => choose(e.target.value as Harness)}
          >
            {(Object.keys(labels) as Harness[]).map((k) => (
              <option key={k} value={k}>
                {labels[k]}
              </option>
            ))}
          </select>
          {kind === 'browser' ? (
            <>
              <p>{msg('Build the offline verifier once. It needs Docker.')}</p>
              <Command value="npm run runner:browser" />
            </>
          ) : kind !== 'local' ? (
            <small>
              {msg(
                'Install the official CLI and sign in directly on that machine. The studio never asks for its key.',
              )}
            </small>
          ) : (
            <small>{msg('The example renders the specification’s scenarios without a model.')}</small>
          )}
          <Command
            value={'npm run runner -- ' + kind + " '" + location.origin + '/?project=' + project + "'"}
          />
          <small>
            {msg(
              'Compare the fingerprint, then enter the eight digits shown in the terminal. The code expires after ten minutes.',
            )}
          </small>
        </div>
      </details>
    </section>
  )
}
function Uncovered({ p, plan }: { p: Workspace['p']; plan: NonNullable<Status['plan']> }) {
  const [q, search] = useState(''),
    [count, show] = useState(10),
    [selected, pick] = useState('')
  const examples = new Set(plan.uncovered)
  const list =
    p.candidates
      .find((c) => c.id === plan.candidate)
      ?.graph.filter(
        (n) =>
          examples.has(n.id) &&
          [n.title, n.id, n.text].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
      ) ?? []
  return (
    <details className="manualEvidence">
      <summary>
        {msg('Examples outside the browser check')} · {plan.uncovered.length}
      </summary>
      <p>
        {msg(
          'Read these examples separately. Add explicit choices, numeric samples or table assertions to a draft for automatic checks.',
        )}
      </p>
      <input
        aria-label={msg('Find an example')}
        placeholder={msg('Find an example')}
        value={q}
        onChange={(e) => {
          search(e.target.value)
          show(10)
        }}
      />
      {list.slice(0, count).map((n) => (
        <article key={n.id}>
          <button
            className="textBtn"
            aria-expanded={selected === n.id}
            onClick={() => pick(n.id === selected ? '' : n.id)}
          >
            <b>{n.id}</b> · {n.title}
          </button>
          {selected === n.id && <RichText text={n.text} />}
        </article>
      ))}
      {!list.length && <small>{msg('No matching examples')}</small>}
      {count < list.length && (
        <button className="btn" onClick={() => show(count + 10)}>
          {msg('Show more · remaining')} {list.length - count}
        </button>
      )}
    </details>
  )
}
function Order({ data, work, ask }: { data: Status; work: Workspace; ask: Ask }) {
  const plan = data.plan!
  const { jobs, run } = data
  const [choice, select] = useState<Engine>('pi')
  const [excluded, exclude] = useState<string[]>([])
  const [retry, allow] = useState(false)
  const engine = run?.engine ?? choice
  const owner = work.role === 'owner'
  const needed = data.capacity.filter((c) => c.harness === engine || c.harness === 'browser')
  const selectable = data.runners.filter(
    (r) => r.phase === 'ready' && (r.harness === engine || r.harness === 'browser'),
  )
  const assigned = selectable.filter((r) => !excluded.includes(r.id))
  const starts = jobs?.reduce((n, j) => n + j.attempts, 0) ?? 0
  const maximum = retry ? plan.tasks.length * 3 : (run?.maxStarts ?? plan.tasks.length)
  const request =
    'R' +
    plan.release +
    ' · ' +
    labels[engine] +
    ' · ' +
    msg('Maximum task starts') +
    ' ' +
    maximum +
    '\n' +
    assigned.map((r) => r.name + ' (' + r.id.slice(0, 12) + ')').join(', ') +
    '\n' +
    (engine === 'local'
      ? msg('The example uses the declared cases and sends no model requests.')
      : msg(
          'These machines may send specification contents to the selected CLI provider. Your account’s rates and quotas apply separately from Studio model limits.',
        ))
  const capped = !plan.checks.length || plan.checks.length > 128
  const configure = owner && (!run || run.state === 'paused')
  const active = run && (run.state === 'running' || run.state === 'paused')
  const scope = plan.tasks.length - 2
  const [width, size] = useState(1280)
  const titles = new Map(
    work.p.candidates.find((c) => c.id === plan.candidate)?.graph.map((n) => [n.id, n.title]),
  )
  return (
    <>
      <section className="buildIntro stack">
        <div className="spread">
          <b>
            R{plan.release} · {work.p.name}
          </b>
          <span className="pill">{run ? title(run.state) : msg('Preview only')}</span>
        </div>
        <h2>{run ? labels[engine] : msg('What would it take to build this release?')}</h2>
        {!run && (
          <p>
            {msg(
              'The release saved your specification. No work has started. This plan covers one offline web page and a browser check. Production is outside this run.',
            )}
          </p>
        )}
        <div className="buildCounts">
          <div>
            <b>{plan.changes.length}</b>
            <small>
              {plan.release === 1
                ? msg('First release items')
                : msg('Changes since release') + ' R' + (plan.release - 1)}
            </small>
          </div>
          <div>
            <b>{scope}</b>
            <small>{msg('Product areas')}</small>
          </div>
          <div>
            <b>{plan.checks.length}</b>
            <small>{msg('Test cases')}</small>
          </div>
        </div>
        <div className="flow wrap">
          <Activity />
          <span>
            {plan.verified
              ? msg('Changes since the last tested build') +
                ' R' +
                plan.verified +
                ' · ' +
                plan.difference!.length
              : msg('No previous verified build for comparison')}
          </span>
        </div>
        {run && (
          <>
            <progress max={jobs!.length} value={jobs!.filter((j) => j.status === 'done').length} />
            <small>
              {msg('Tasks completed')} {jobs!.filter((j) => j.status === 'done').length} / {jobs!.length}{' '}
              · {msg('Starts used')} {starts} / {maximum}
            </small>
          </>
        )}
        {!!plan.changes.length && plan.release > 1 && (
          <details>
            <summary>{msg('Show changed requirements')}</summary>
            {plan.changes.map((n) => (
              <p key={n.id}>
                {n.kind === 'removed' ? '−' : n.kind === 'added' ? '+' : '↻'} {n.title}
              </p>
            ))}
          </details>
        )}
      </section>
      {plan.uncovered.length > 0 && <Uncovered p={work.p} plan={plan} />}
      {run?.state === 'verified' && jobs?.at(-1)?.images && (
        <section className="panel stack proof">
          <div className="spread">
            <h2>{msg('Tested build')}</h2>
            <div className="flow">
              {[1280, 390].map((n) => (
                <button
                  key={n}
                  className={'btn ' + (width === n ? 'primary' : '')}
                  aria-pressed={width === n}
                  onClick={() => size(n)}
                >
                  {n === 390 ? msg('Phone') : msg('Desktop')}
                </button>
              ))}
            </div>
          </div>
          <small>
            {plan.checks[0].title} · {plan.checks[0].label} → {plan.checks[0].expected}
          </small>
          <img
            alt={msg('First scenario after the action')}
            width={width}
            src={'/api/projects/' + work.p.id + '/delivery/' + plan.release + '/frame/' + width}
          />
          <small>
            {msg('Screenshot from the browser runner. Only the listed scenarios were tested.')}
          </small>
        </section>
      )}
      <section className="panel stack">
        <div className="spread">
          <h2>{msg('Work plan')}</h2>
          <small>
            {msg('Cross-area links')} · {plan.cross.length}
          </small>
        </div>
        {plan.tasks.map((t, i) => {
          const j = jobs?.[i]
          const h = t.phase === 'verify' ? 'browser' : engine
          const cap = needed.find((c) => c.harness === h)!
          return (
            <details key={t.id} className="task">
              <summary>
                <span className="step">{i + 1}</span>
                <span>
                  <b>
                    {t.area ??
                      (t.phase === 'build'
                        ? msg('Assemble the application')
                        : msg('Test scenarios at two screen widths'))}
                  </b>
                  <small>
                    {t.area ? msg('Prepare requirements') + ' · ' + t.items.length + ' · ' : ''}
                    {labels[h]}
                  </small>
                </span>
                <small className={'job ' + (j?.status ?? cap.status)}>
                  {j?.status === 'queued' && !cap.free
                    ? title(cap.status)
                    : j
                      ? title(j.status)
                      : title(cap.status)}
                </small>
              </summary>
              {t.requires.length > 0 && (
                <p>
                  {msg('Depends on')} ·{' '}
                  {t.requires.map((id) => plan.tasks.findIndex((v) => v.id === id) + 1).join(', ')}
                </p>
              )}
              {j && (
                <p>
                  {msg('Starts used')} · {j.attempts} {j.runner} {j.failure && ' · ' + title(j.failure)}{' '}
                  {j.status === 'backoff' && j.retryAt && when(j.retryAt)}
                </p>
              )}
              {j?.digest && <code>{j.digest}</code>}
              {t.phase === 'verify' ? (
                plan.checks.map((c) => (
                  <p key={c.key}>
                    <b>{c.title}</b> · {c.label} → {c.expected}
                  </p>
                ))
              ) : (
                <small>{t.items.map((id) => titles.get(id) ?? id).join(' · ')}</small>
              )}
            </details>
          )
        })}

        {jobs?.map((j) =>
          j.finding && j.id === 'verify' ? (
            <p className="notice warning" key={j.id}>
              {title('test')} · {j.finding.width} px ·{' '}
              {plan.checks.find((c) => c.key === j.finding?.key)?.label} · {title(j.finding.reason)}
            </p>
          ) : null,
        )}
        {capped && (
          <p className="notice warning">
            {msg(
              'This profile requires 1–128 test cases. Add a choice and its expected result to an example, or review the scope.',
            )}
          </p>
        )}
      </section>
      <section className="panel stack">
        <h2>{msg('Local build')}</h2>
        {!run && (
          <label>
            {msg('Build with')}
            <select value={engine} onChange={(e) => select(e.target.value as Engine)}>
              <option value="pi">Pi</option>
              <option value="claude">Claude Code</option>
              <option value="local">{labels.local}</option>
            </select>
          </label>
        )}
        <p>
          {engine === 'local'
            ? msg(
                'This builds an interactive example from declared cases. It cannot confirm the rest of the product.',
              )
            : msg(
                'The coding assistant creates one HTML application. Browser checks cover only the declared outcomes.',
              )}
        </p>
        <div className="requires">
          {needed.map((c) => (
            <div key={c.harness}>
              <div className="flow">
                {c.harness === 'browser' ? <Monitor /> : <Box />}
                <b>{labels[c.harness]}</b>
              </div>
              <span>
                {title(c.status)} · {c.free} / {c.count}
              </span>
            </div>
          ))}
        </div>
        {configure && (
          <>
            {selectable.map((r) => (
              <label key={r.id} className="flow">
                <input
                  type="checkbox"
                  checked={!excluded.includes(r.id)}
                  onChange={(e) =>
                    exclude(e.target.checked ? excluded.filter((id) => id !== r.id) : [...excluded, r.id])
                  }
                />
                {r.name} · {labels[r.harness]} · {r.id.slice(0, 12)}
              </label>
            ))}
            {(!run || run.maxStarts === plan.tasks.length) && (
              <label className="flow">
                <input type="checkbox" checked={retry} onChange={(e) => allow(e.target.checked)} />
                {msg('Allow up to three starts per task')}
              </label>
            )}
            <small>
              {msg('Maximum task starts')} · {maximum}
            </small>
            {engine !== 'local' && (
              <p className="notice warning">
                {msg(
                  'Runner providers receive project data and may charge your account. Studio limits do not apply.',
                )}
              </p>
            )}
            <button
              className="btn primary"
              disabled={capped || !assigned.length}
              onClick={() =>
                ask({
                  text: request,
                  cmd: run
                    ? {
                        op: 'resume',
                        maxStarts: maximum,
                        run: run.id,
                        revision: run.revision,
                        assigned: assigned.map((r) => r.id),
                      }
                    : {
                        op: 'launch',
                        plan: plan.id,
                        engine,
                        assigned: assigned.map((r) => r.id),
                        maxStarts: maximum,
                        consent: true,
                      },
                })
              }
            >
              <Play />
              {title(run ? 'resume' : 'launch')}
              <ArrowRight />
            </button>
            {!assigned.length && <small>{msg('Connect and select at least one runner below.')}</small>}
          </>
        )}
        {active &&
          owner &&
          run.state === 'running' &&
          (jobs?.some((j) => j.status === 'limit' || j.status === 'stopped') ||
            needed.some((c) => !c.count)) && (
            <p className="notice warning">
              {msg(
                'Pause to change the assigned machines or allow retries. Existing attempts still count.',
              )}
            </p>
          )}
        {active && owner && (
          <div className="flow wrap">
            {run.state === 'running' && (
              <button
                className="btn"
                onClick={() =>
                  ask({
                    cmd: { op: 'pause', run: run.id, revision: run.revision },
                    text: msg('Active work will stop. Started attempts still count.'),
                  })
                }
              >
                {title('pause')}
              </button>
            )}
            <button
              className="subtle"
              onClick={() =>
                ask({
                  cmd: { op: 'cancel', run: run.id, revision: run.revision },
                  text: msg('Cancel this run permanently for this release?'),
                })
              }
            >
              {title('cancel')}
            </button>
          </div>
        )}
      </section>
    </>
  )
}

export default function Delivery({
  work,
  me,
  settings,
  onlyRunners = false,
  onSnapshot,
}: {
  onlyRunners?: boolean
  onSnapshot?: (next: Workspace) => void
  work: Workspace
  me: Me
  settings: () => void
}) {
  const [data, update] = useState<Status>(),
    [pending, ask] = useState<Request>(),
    [error, problem] = useState('')
  const base = 'projects/' + work.p.id
  const latest = work.p.releases.at(-1)?.candidate
  const path = base + '/delivery'
  const request = useRef(0)
  const load = useCallback(async () => {
    const current = ++request.current
    try {
      const next = await api<Status>(path)
      if (current !== request.current) return
      // An owner may have published in another session. Only fetch the full
      // snapshot on a version change, never on ordinary runner heartbeats.
      if (onSnapshot && next.plan && next.plan.candidate !== latest) {
        const refreshed = await workspace(base)
        if (current !== request.current) return
        ask(undefined)
        onSnapshot(refreshed)
        if (refreshed.p.releases.at(-1)?.candidate !== next.plan.candidate) return
      }
      update(next)
      problem('')
    } catch (e) {
      if (current === request.current) problem((e as Error).message)
    }
  }, [path, base, latest, onSnapshot])
  useEffect(() => {
    void load()
    const timer = setInterval(() => {
      if (!document.hidden) void load()
    }, 6000)
    return () => {
      clearInterval(timer)
      request.current++
    }
  }, [load])
  const owner = work.role === 'owner'
  return (
    <div className="delivery stack">
      <div className="spread">
        <small>{data ? msg('Last checked') + ' · ' + when(data.now) : msg('Please wait…')}</small>
        <button className="subtle" onClick={() => void load()}>
          <RefreshCw />
          {msg('Refresh')}
        </button>
      </div>
      {error && (
        <p role="alert" className="notice warning">
          {error}
        </p>
      )}
      {data && (onlyRunners || data.plan?.candidate === latest) && (
        <>
          {onlyRunners ? null : !data.plan ? (
            <section className="callout stack">
              <h2>{msg('No release yet')}</h2>
              <p>
                {msg('Release a specification to preview its work plan. You can connect runners now.')}
              </p>
            </section>
          ) : (
            <Order key={data.plan.id} work={work} data={data} ask={ask} />
          )}
          {!onlyRunners && data.history.length > 0 && (
            <section className="panel stack">
              <h2>{msg('Build history')}</h2>
              {data.history.map((entry) => (
                <div key={entry.id} className="spread">
                  <div>
                    <b>
                      R{entry.release} · {labels[entry.engine]}
                    </b>
                    <small>
                      {title(entry.state)} · {when(entry.time)}
                    </small>
                  </div>
                  {entry.state === 'verified' && owner && (
                    <a className="btn" download href={'/api/' + path + '/' + entry.release + '/output'}>
                      <Download />
                      {msg('Download source')}
                    </a>
                  )}
                </div>
              ))}
              {owner && data.history.some((h) => h.state === 'verified') && (
                <small>
                  {msg(
                    'The source downloads as plain text. Inspect it before running it in isolation. Passing the scenarios does not establish safety.',
                  )}
                </small>
              )}
            </section>
          )}
          {owner && <Fleet data={data} project={work.p.id} ask={ask} />}
          {!!data.events.length && (
            <details className="deliveryEvents">
              <summary>{msg('Recent runner activity')}</summary>
              {data.events.map((e, i) => {
                const worker = data.runners.find((r) => r.id === e.subject)
                const release = data.history.find((h) => h.id === e.subject)
                const task = data.plan?.tasks.find((t) => t.id === e.subject)
                return (
                  <div key={i} className="spread">
                    <div>
                      <b>{title(e.action)}</b>
                      <small>
                        {e.actor === 'system' ? 'BAAG' : e.actor} ·{' '}
                        {worker?.name ??
                          (release
                            ? 'R' + release.release
                            : (task?.area ??
                              (e.subject === 'build'
                                ? msg('Assemble the application')
                                : e.subject === 'verify'
                                  ? labels.browser
                                  : e.subject.slice(0, 12))))}
                      </small>
                    </div>
                    <small>{when(e.time)}</small>
                  </div>
                )
              })}
            </details>
          )}
        </>
      )}
      {pending && (
        <Confirmation
          request={pending}
          path={path}
          me={me}
          close={() => ask(undefined)}
          done={() => {
            ask(undefined)
            void load()
          }}
          settings={settings}
        />
      )}
    </div>
  )
}
