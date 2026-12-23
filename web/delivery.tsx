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
import { buildable } from '../src/limits.ts'
import { msg, type Message } from './i18n.ts'
import { api, when, workspace, type Workspace, type Me } from './api.ts'
import type { Manifest } from '../src/delivery/repository.ts'
import { targetLabel, Automation, automationLabel, cycleActive } from './automation.tsx'
import { Bookings } from './bookings.tsx'
import { RichText } from './text.tsx'
import { Dialog } from './ui.tsx'
import { uid } from '../src/graph.ts'
import type { Status } from '../src/delivery/control.ts'
import type { Engine, Harness } from '../src/delivery/plan.ts'
import type { Control } from '../src/delivery/protocol.ts'
import './delivery.css'
import {
  Agents,
  AgentSelection,
  Backlog,
  Invitation,
  describeRef,
  covered,
  previewAssignments,
} from './team.tsx'
import type { AgentRef } from '../src/delivery/protocol.ts'

const labels: Record<Harness, string> = {
  devops: 'DevOps · GitLab',
  pi: 'Pi',
  claude: 'Claude Code',
  local: msg('Local rules and examples'),
  browser: msg('Browser check'),
}
const terms: Record<string, Message> = {
  agentBusy: 'Agent concurrency limit reached',
  backlogPolicy: 'Set backlog policy',
  prepareBacklog: 'Prepare backlog',
  acceptBacklog: 'Accept reviewed tasks',
  saveAgent: 'Save agent version',
  revokeAgent: 'Revoke agent version',
  inviteRunner: 'Invite runner',
  cancelInvitation: 'Cancel invitation',
  replaceRunner: 'Replace runner',
  automate: 'Enable automatic delivery',
  stopAutomation: 'Turn off automation',
  retryDelivery: 'Retry this step',
  plannerUnavailable: 'Planner unavailable. Specifications and history are still available.',
  reviewUnavailable: 'Plan review unavailable. Preview is available. No new tasks can start.',
  rejected: 'Plan rejected. The release, tasks or checks do not match.',
  source: 'Release or scope changed',
  scope: 'Area or build coverage changed',
  dependencies: 'Invalid task dependencies',
  removals: 'Missing or unexpected removals',
  criteria: 'Test coverage changed',
  fingerprint: 'Plan fingerprint changed',
  install: 'Install locally',
  publishSite: 'Publish website',
  revertSite: 'Restore previous website',
  unpublishSite: 'Take website offline',
  rollback: 'Roll back installation',
  observe: 'Recheck installation',
  withdraw: 'Remove from local use',
  checking: 'Awaiting browser evidence',
  recovering: 'Checking recovery',
  confirmed: 'Confirmed locally',
  restored: 'Recovery confirmed',
  unknown: 'Installation unconfirmed',
  stale: 'Observation expired',
  empty: 'No installed package',
  drift: 'Package or criteria changed',
  revoked: 'Runner access revoked',
  closeProject: 'Schedule deletion',
  archiveProject: 'Archive project',
  restoreProject: 'Restore project',
  grantOwner: 'Make owner',
  unauthorized: 'Outside the authorized pool',
  sensitive: 'Sensitive output withheld',
  clarification: 'Requires clarification',
  emptyBudget: 'Runner allowance exhausted',
  periodEnded: 'Service period ended',
  parallelLimit: 'All execution slots are busy',
  quotaWarning: '80% of runner starts used',
  accountRecovery: 'Account recovered',
  recovered: 'Recovered copy',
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
const title = (code: string) =>
  Object.hasOwn(terms, code) ? msg(terms[code]) : (automationLabel(code) ?? code)
type Request = { cmd: Control; text: string; after?: () => void }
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
      request.after?.()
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
export function OwnerGrant({
  work,
  me,
  member,
  close,
  done,
}: {
  work: Workspace
  me: Me
  member: Workspace['members'][number]
  close: () => void
  done: () => void
}) {
  return (
    <Confirmation
      path={'projects/' + work.p.id + '/delivery'}
      request={{
        cmd: { op: 'grantOwner', user: member.user, member: member.name },
        text:
          member.name +
          '\n' +
          msg(
            'This person will approve releases, start delivery and control access, just like you. Another owner can take this back later.',
          ),
      }}
      {...{ me, close, done }}
      settings={close}
    />
  )
}
export function ProjectMaintenance({
  work,
  me,
  settings,
}: {
  work: Workspace
  me: Me
  settings: () => void
}) {
  const [pending, ask] = useState<Request>()
  const [name, enter] = useState('')
  const {
    p,
    lifecycle: { state, revision, deadline },
  } = work
  const base = 'projects/' + p.id
  function request(op: 'archiveProject' | 'closeProject' | 'restoreProject', text: string) {
    ask({ cmd: { op, revision, name: p.name }, text: p.name + '\n' + text })
  }
  return (
    <section className="panel stack projectMaintenance">
      <h2>
        {state === 'active'
          ? msg('Local project data')
          : state === 'archived'
            ? msg('Archived project')
            : msg('Pending deletion')}{' '}
        · {p.name}
      </h2>
      {state !== 'closing' ? (
        <>
          <p>
            {msg(
              'Released snapshots and draft revisions, without credentials, review decisions or runner permissions. The file may contain private business data.',
            )}
          </p>
          <div>
            <a className="btn" href={'/api/' + base + '/history'} download>
              <Download size={16} />
              {msg('Download history')}
            </a>
          </div>
        </>
      ) : (
        <p>
          {msg('Restore before')} · {when(deadline)}
        </p>
      )}
      {state === 'active' ? (
        <div>
          <button
            type="button"
            className="btn"
            onClick={() =>
              request(
                'archiveProject',
                msg(
                  'Archiving closes access for the team, removes the local installation, cancels paused work and revokes invites, MCP tokens and runners. Download history first.',
                ),
              )
            }
          >
            {title('archiveProject')}
          </button>
        </div>
      ) : (
        <div>
          <button
            className="btn primary"
            type="button"
            onClick={() =>
              request(
                'restoreProject',
                msg(
                  'A restored project keeps its history. You must reconnect clients and runners. External model calls start with a zero budget.',
                ),
              )
            }
          >
            {title('restoreProject')}
          </button>
        </div>
      )}
      {state === 'archived' && (
        <details>
          <summary>{title('closeProject')}</summary>
          <p>
            {msg(
              'This removes the project in 30 days. You can restore it until then. External backups are separate.',
            )}
          </p>
          <label>
            {msg('Type the project name to schedule deletion')}
            <input value={name} onChange={(e) => enter(e.target.value)} />
          </label>
          <button
            type="button"
            disabled={name !== p.name}
            className="btn"
            onClick={() =>
              request(
                'closeProject',
                msg(
                  'This removes the project in 30 days. You can restore it until then. External backups are separate.',
                ),
              )
            }
          >
            {title('closeProject')}
          </button>
        </details>
      )}
      {pending && (
        <Confirmation
          path={base + '/delivery'}
          request={pending}
          me={me}
          close={() => ask(undefined)}
          done={() => location.assign('/?project=' + p.id)}
          settings={settings}
        />
      )}
    </section>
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
function Files({ source, changed }: { source: Manifest; changed?: string[] }) {
  return (
    <details className="repoMeta">
      <summary>
        Git · {source.name} · {source.base.slice(0, 12)} · {msg('Selected files')} {source.files.length}
      </summary>
      <p>
        {msg('Base commit')} <code>{source.base}</code>
      </p>
      {source.adapter && (
        <p>
          {msg('Offline build image')} <code>{source.adapter}</code>
        </p>
      )}
      {source.files.map((f) => (
        <div className="spread" key={f.path}>
          <code>{f.path}</code>
          <small>
            {changed?.includes(f.path)
              ? msg('Changed file')
              : (f.digest?.slice(0, 12) ?? msg('New file'))}
          </small>
        </div>
      ))}
    </details>
  )
}
function Fleet({ data, project, ask }: { data: Status; project: string; ask: Ask }) {
  const [kind, choose] = useState<Harness>('pi')
  const [service, setService] = useState(false)
  const localService = kind === 'devops' && service
  const [names, type] = useState('')
  const [repository, attach] = useState(false)
  const resources = names.trim() ? names.split(',').map((n) => n.trim()) : []
  const valid =
    resources.length <= 8 &&
    new Set(resources).size === resources.length &&
    resources.every((n) => /^[A-Za-z0-9_-]{1,80}$/.test(n))
  return (
    <section className="panel stack fleet">
      <h2>{msg('Runners')}</h2>
      {data.runners.map((r) => (
        <div key={r.id} className="worker">
          <Server />
          <div>
            <strong>
              {r.name} ·{' '}
              {r.target && 'service' in r.target ? msg('Application server') : labels[r.harness]}
            </strong>
            <small>
              {r.version} {r.model} · {r.id.slice(0, 12)}
            </small>
            {r.guidance && (
              <small>
                {msg('Runner instructions')} · {r.guidance}
              </small>
            )}
            {r.target && <small>{targetLabel(r.target)}</small>}
            {r.repository && <Files source={r.repository} />}
            {r.account && (
              <small>
                {msg('Host account')} · {r.account}
              </small>
            )}
            {r.installed && (
              <details>
                <summary>{msg('Skills offered by the host')}</summary>
                {r.installed.map((s) => (
                  <small key={s.key}>
                    {s.key} @ {s.version} · {s.digest}
                  </small>
                ))}
              </details>
            )}
            {r.tags && <small>{r.tags.join(' · ')}</small>}
            {r.probed > 0 && (
              <small>
                {msg('Last capability report')} · {when(r.probed)}
              </small>
            )}
            {!r.capacity && (
              <small>
                {msg('Machine limits')} · {msg('Unknown|capacity')}
              </small>
            )}
            {r.capacity && (
              <small>
                {msg('Machine limits')} ·{' '}
                {[
                  r.capacity.cpu && r.capacity.cpu + ' CPU',
                  r.capacity.memoryMiB && r.capacity.memoryMiB + ' MiB',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            )}
            {r.resources && (
              <small>
                {msg('Shared resources')} · {r.resources.join(', ')}
              </small>
            )}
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
                    text:
                      r.name +
                      ' · ' +
                      (r.target && 'service' in r.target
                        ? msg('Application server')
                        : labels[r.harness]) +
                      ' · ' +
                      r.version +
                      ' ' +
                      (r.model ?? '') +
                      '\n' +
                      (r.resources?.join(', ') ?? '') +
                      (r.target ? '\n' + targetLabel(r.target) : '') +
                      (r.repository
                        ? '\nGit · ' +
                          r.repository.name +
                          '\n' +
                          r.repository.base +
                          (r.repository.adapter ? '\n' + r.repository.adapter : '') +
                          '\n' +
                          r.repository.files.map((f) => f.path).join(', ')
                        : ''),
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
            value={localService ? 'service' : kind}
            onChange={(e) => {
              setService(e.target.value === 'service')
              choose(e.target.value === 'service' ? 'devops' : (e.target.value as Harness))
            }}
          >
            {(Object.keys(labels) as Harness[]).map((k) => (
              <option key={k} value={k}>
                {labels[k]}
              </option>
            ))}
            <option value="service">DevOps · {msg('Application server')}</option>
          </select>
          {localService ? (
            <>
              <p>
                {msg(
                  'Run the product separately from the studio. Keep the private control socket on the DevOps machine. The browser address below is for a local installation.',
                )}
              </p>
              {location.hostname === 'localhost' ? (
                <Command
                  value={
                    'export BAAG_PRODUCT_PROJECT=' +
                    project +
                    '\nexport BAAG_PRODUCT_USER="$(id -u):$(id -g)"\nexport BAAG_PRODUCT_DIR="$HOME/.local/state/baag-product-' +
                    project.slice(0, 8) +
                    '"\nmkdir -p -m 700 "$BAAG_PRODUCT_DIR"\ndocker compose -p baag-product-' +
                    project.slice(0, 8) +
                    ' -f compose.product.yaml up -d --build --wait'
                  }
                />
              ) : (
                <p>
                  {msg(
                    'Set a dedicated HTTPS origin and a trusted certificate for the application server.',
                  )}
                </p>
              )}
              <small>
                {msg(
                  'Install the latest browser verifier with npm run runner:browser and pair it before enabling delivery.',
                )}
              </small>
            </>
          ) : kind === 'devops' ? (
            <>
              <p>
                {msg(
                  'Put the GitLab target and private token file path in a local configuration. Use a dedicated deployment project. The token stays on this machine.',
                )}
              </p>
              <pre className="repoMeta">
                {JSON.stringify(
                  {
                    target: {
                      host: 'https://gitlab.example.org',
                      project: 123,
                      branch: 'main',
                      origin: 'https://lessons.example.net',
                    },
                    tokenFile: '/srv/baag/gitlab.token',
                  },
                  null,
                  2,
                )}
              </pre>
              <Command
                value={
                  'export BAAG_DEPLOY_CONFIG="$HOME/baag-deploy.json"\nnpm run runner -- devops --check'
                }
              />
            </>
          ) : kind === 'browser' ? (
            <>
              <p>{msg('Build the offline verifier once. It needs Docker.')}</p>
              <Command value="npm run runner:browser" />
            </>
          ) : kind !== 'local' ? (
            <small>
              {msg(
                'Install the official CLI and sign in directly on that machine. The studio never asks for its key.',
              )}{' '}
              {msg(
                'Set BAAG_RUNNER_INSTRUCTIONS on this machine for optional coding instructions. The owner and coding provider can read them. Never include secrets.',
              )}
            </small>
          ) : (
            <small>{msg('The example renders the specification’s scenarios without a model.')}</small>
          )}
          {kind !== 'browser' && kind !== 'devops' && (
            <>
              <label className="flow">
                <input type="checkbox" checked={repository} onChange={(e) => attach(e.target.checked)} />
                {msg('Attach a Git repository')}
              </label>
              {repository && (
                <>
                  <p>
                    {msg(
                      'On the runner, list the files to share in a private configuration file. Check the commit and file names before pairing.',
                    )}
                  </p>
                  <pre className="repoMeta">
                    {JSON.stringify(
                      {
                        name: 'Product',
                        directory: '/srv/product',
                        files: ['public/index.html', 'public/app.js'],
                      },
                      null,
                      2,
                    )}
                  </pre>
                  <Command
                    value={
                      'export BAAG_REPOSITORY="$HOME/baag-repository.json"\nnpm run repository -- check'
                    }
                  />
                </>
              )}
            </>
          )}
          <label>
            {msg('Shared resources')}
            <input placeholder="gpu-1, design" value={names} onChange={(e) => type(e.target.value)} />
          </label>
          <small>
            {msg(
              'Optional exclusive resources for this project. Enter up to eight names separated by commas. Never enter credentials.',
            )}
          </small>
          {valid ? (
            <Command
              value={
                (localService
                  ? 'BAAG_PRODUCT_SOCKET="$BAAG_PRODUCT_DIR/control.sock" '
                  : kind === 'devops'
                    ? 'BAAG_DEPLOY_CONFIG="$HOME/baag-deploy.json" '
                    : repository && kind !== 'browser'
                      ? 'BAAG_REPOSITORY="$HOME/baag-repository.json" '
                      : '') +
                (resources.length ? 'BAAG_RUNNER_RESOURCES=' + resources.join(',') + ' ' : '') +
                'npm run runner -- ' +
                kind +
                " '" +
                location.origin +
                '/?project=' +
                project +
                "'"
              }
            />
          ) : (
            <p role="alert">{msg('Use letters A–Z, numbers, a hyphen or an underscore.')}</p>
          )}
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
function Website({ data, work, ask }: { data: Status; work: Workspace; ask: Ask }) {
  const published = data.website
  if (!published) return null
  const { origin, current, previous, revision, state, withdraw } = published
  const installed = data.site.current
  const names = (files: NonNullable<Status['publicationFiles']>) =>
    files.map((f) => f.path + ' · ' + f.bytes + ' B').join('\n')
  const canPublish =
    !cycleActive(data) &&
    data.publicationFiles &&
    installed &&
    installed.release === work.p.releases.length &&
    current?.run !== installed.run &&
    ['confirmed', 'restored'].includes(data.site.state) &&
    !['moved', 'corrupt'].includes(state)
  const label =
    state === 'empty'
      ? msg('Offline')
      : state === 'serving'
        ? msg('Files verified over HTTP')
        : state === 'waiting'
          ? msg('Waiting for an HTTP check')
          : msg('Website verification failed')
  const notice = msg(
    'Anyone who can reach this address can open the website without signing in. Review the files before publishing. The studio and private records stay separate.',
  )
  return (
    <section className="panel stack website">
      <div className="spread">
        <h2>{msg('Product website')}</h2>
        <span className="pill">{label}</span>
      </div>
      <div className="spread">
        {current && state === 'serving' ? (
          <a className="textBtn" target="_blank" rel="noopener noreferrer" href={origin}>
            {origin}
          </a>
        ) : (
          <code>{origin}</code>
        )}
        {current && (
          <strong>
            R{current.release} · {current.package.slice(0, 16)}
          </strong>
        )}
      </div>
      {published.observed && (
        <small>
          {msg('Observation')} · {when(published.observed)}
        </small>
      )}
      <p>{notice}</p>
      {canPublish && (
        <details>
          <summary>
            {msg('Files to publish')} · {data.publicationFiles?.length}
          </summary>
          <pre>{names(data.publicationFiles!)}</pre>
        </details>
      )}
      {work.role === 'owner' && (
        <div className="flow wrap">
          {canPublish && (
            <button
              className="btn primary"
              onClick={() =>
                ask({
                  cmd: {
                    op: 'publishSite',
                    origin,
                    revision,
                    stage: data.site.revision,
                    digest: installed.digest,
                  },
                  text:
                    origin +
                    ' · R' +
                    installed.release +
                    '\n' +
                    installed.digest +
                    '\n' +
                    names(data.publicationFiles!) +
                    '\n' +
                    notice,
                })
              }
            >
              {title('publishSite')} · R{installed.release}
            </button>
          )}
          {previous && state !== 'moved' && (
            <button
              className="btn"
              onClick={() =>
                ask({
                  cmd: { op: 'revertSite', origin, revision, digest: previous.digest },
                  text:
                    origin +
                    ' · R' +
                    previous.release +
                    '\n' +
                    previous.package +
                    '\n' +
                    names(previous.files) +
                    '\n' +
                    notice,
                })
              }
            >
              {title('revertSite')} · R{previous.release}
            </button>
          )}
          {withdraw && (
            <button
              className="btn"
              onClick={() =>
                ask({
                  cmd: { op: 'unpublishSite', origin, revision, digest: withdraw },
                  text:
                    origin +
                    '\n' +
                    msg(
                      'Remove both website versions from this address. Your private installation stays available.',
                    ),
                })
              }
            >
              {title('unpublishSite')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
function Installation({ data, work, ask }: { data: Status; work: Workspace; ask: Ask }) {
  const { site } = data
  const latestRelease = work.p.releases.length
  const { state, current, proposal, previous, revision } = site
  const [machine, choose] = useState('')
  const owner = work.role === 'owner'
  const ready = state === 'confirmed' || state === 'restored'
  const free = data.runners.filter(
    (r) => r.phase === 'ready' && r.online && !r.busy && r.harness === 'browser',
  )
  const browser = free.find((r) => r.id === machine) ?? free[0]
  if (!current && !proposal && !site.history.length) return null
  const url = 'projects/' + work.p.id + '/live'
  const action = (op: 'install' | 'observe' | 'rollback', pkg: NonNullable<typeof current>) => (
    <button
      type="button"
      className={'btn ' + (op === 'install' ? 'primary' : '')}
      disabled={!browser}
      onClick={() =>
        ask({
          cmd: {
            op,
            revision,
            digest: pkg.digest,
            plan: pkg.plan,
            observer: browser.id,
            until: data.now + 300000,
            recover: true,
          },
          text: [
            work.p.name + ' · R' + pkg.release,
            browser.name + ' · ' + browser.id.slice(0, 12),
            pkg.digest,
            msg(
              'Authorize this local operation for five minutes. A failed replacement restores the previous package. Up to two browser checks.',
            ),
            pkg.interactive
              ? msg(
                  'Only project members can open this app. A browser checks the installed copy before it becomes available.',
                )
              : msg(
                  'This step makes the package available to the owner for download. Publishing a website requires a separate decision.',
                ),
          ].join('\n'),
        })
      }
    >
      {title(op)} · R{pkg.release}
    </button>
  )
  return (
    <section className="panel stack installation">
      <div className="spread">
        <h2>{msg('Local installation')}</h2>
        <span className="pill">{title(state)}</span>
      </div>
      <div className="spread">
        <span>
          {msg('Latest specification')} · R{latestRelease}
        </span>
        {current && (
          <strong>
            {msg('Release in use')} · R{current.release}
          </strong>
        )}
      </div>
      {site.seen && (
        <small>
          {msg('Observation')} · {when(site.seen)} · {current?.digest.slice(0, 16)}
        </small>
      )}
      {site.reason && <small className="notice warning">{title(site.reason)}</small>}
      {current && current.release !== latestRelease && (
        <p>{msg('The live package differs from the approved specification.')}</p>
      )}
      {ready && current && (current.interactive || owner) && (
        <div>
          <a className="btn primary" href={'/api/' + url} target="_blank" rel="noopener noreferrer">
            {current.interactive ? msg('Open application') : msg('Installed package')} <ArrowRight />
          </a>
        </div>
      )}
      {ready &&
        current?.interactive &&
        work.role !== 'viewer' &&
        work.p.candidates
          .find((c) => c.id === work.p.releases[current.release - 1]?.candidate)
          ?.graph.some((n) => n.table?.cancellation && !n.later) && (
          <Bookings key={revision} url={url + '/records'} />
        )}
      {owner && !site.until && !cycleActive(data) && (
        <>
          {proposal && current?.run !== proposal.run && (
            <p>
              {proposal.interactive
                ? msg(
                    'Only project members can open this app. A browser checks the installed copy before it becomes available.',
                  )
                : msg(
                    'This step makes the package available to the owner for download. Publishing a website requires a separate decision.',
                  )}
            </p>
          )}
          {(current || proposal) &&
            (browser ? (
              <label>
                {msg('Browser for the installation')}
                <select value={browser.id} onChange={(e) => choose(e.target.value)}>
                  {free.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} · {r.id.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <small>{msg('Connect a free browser runner to check the installed copy.')}</small>
            ))}
          <div className="flow wrap">
            {proposal &&
              current?.run !== proposal.run &&
              (!current || ready) &&
              action('install', proposal)}
            {current && action('observe', current)}
            {previous && ready && action('rollback', previous)}
            {current && (
              <button
                type="button"
                className="subtle"
                onClick={() =>
                  ask({
                    cmd: { op: 'withdraw', revision, digest: current.digest },
                    text:
                      work.p.name +
                      ' · R' +
                      current.release +
                      '\n' +
                      msg(
                        'This closes the private installation. A published website stays online until you take it offline.',
                      ),
                  })
                }
              >
                {title('withdraw')}
              </button>
            )}
          </div>
        </>
      )}
      {!!site.history.length && (
        <details>
          <summary>{msg('Installation history')}</summary>
          {site.history.map((e, i) => (
            <div key={i} className="spread">
              <span>
                {e.release && 'R' + e.release + ' · '}
                {title(e.state)}
              </span>
              <small>
                {when(e.time)} · {e.operation.slice(0, 8)}
              </small>
            </div>
          ))}
        </details>
      )}
    </section>
  )
}
function DesignQuestion({
  project,
  plan,
  digest,
  width,
  onSnapshot,
}: {
  onSnapshot?: (next: Workspace) => void
  project: string
  plan: NonNullable<Status['plan']>
  digest: string
  width: number
}) {
  const [body, edit] = useState('')
  const [busy, set] = useState(false)
  const [error, fail] = useState('')
  const [link, show] = useState('')
  const [intent, retry] = useState(() => uid())
  async function send() {
    if (busy || !body.trim()) return
    set(true)
    fail('')
    try {
      const action = {
        op: 'request',
        at: { type: 'release', rev: plan.release, id: plan.candidate },
        item: plan.checks[0].item,
        selection: 'R' + plan.release + ' · ' + width + ' px · ' + digest,
        body: body.trim(),
      }
      const r = await api('projects/' + project + '/change', { cmd: action, intent })
      show('/?project=' + project + '&branch=' + r.id + '#item=' + plan.checks[0].item)
      if (onSnapshot) onSnapshot(await workspace('projects/' + project))
    } catch (e) {
      fail((e as Error).message)
    } finally {
      set(false)
    }
  }
  return (
    <details className="designFeedback">
      <summary>{msg('Request a design change')}</summary>
      {link ? (
        <a href={link} className="btn">
          {msg('Open feedback branch')}
        </a>
      ) : (
        <div className="stack">
          <label>
            {msg('What should change in this scenario?')}
            <textarea
              disabled={busy}
              rows={3}
              maxLength={160}
              value={body}
              onChange={(e) => {
                edit(e.target.value)
                retry(uid())
              }}
            />
          </label>
          <small>
            {width} px ·{' '}
            {msg(
              'This creates a branch with the requirement, screen width and verified package reference. The release stays unchanged.',
            )}
          </small>
          {error && <p role="alert">{error}</p>}
          <button
            type="button"
            disabled={busy || !body.trim()}
            className="btn"
            onClick={() => void send()}
          >
            {msg('Create feedback branch')}
          </button>
        </div>
      )}
    </details>
  )
}
function Order({
  data,
  work,
  ask,
  onSnapshot,
}: {
  data: Status
  work: Workspace
  ask: Ask
  onSnapshot?: (next: Workspace) => void
}) {
  const plan = data.plan!
  const { jobs, run } = data
  const [refs, setRefs] = useState<AgentRef[]>(run?.agents ?? [])
  const [choice, select] = useState<Engine>('pi')
  const [excluded, exclude] = useState<string[]>([])
  const [retry, allow] = useState(false)
  const engine = run?.engine ?? choice
  const owner = work.role === 'owner'
  const [selectedSource, selectSource] = useState('')
  const sources = new Map(
    data.runners.flatMap((r) =>
      r.harness === engine && r.source && r.repository && r.phase === 'ready'
        ? [[r.source, r.repository] as const]
        : [],
    ),
  )
  const source = run ? run.source : selectedSource || undefined
  const repository = run?.repository ?? (source ? sources.get(source) : undefined)
  const selectable = data.runners.filter(
    (r) =>
      r.phase === 'ready' &&
      (!cycleActive(data) || run?.assigned.includes(r.id)) &&
      ((r.harness === engine && r.source === source) || r.harness === 'browser'),
  )
  const needed = data.capacity
    .filter((c) => c.harness === engine || c.harness === 'browser')
    .map((c) => {
      if (!owner || run || c.harness === 'browser' || !sources.size) return c
      const list = selectable.filter((r) => r.harness === engine)
      const free = list.filter((r) => r.online && !r.busy).length
      return {
        ...c,
        count: list.length,
        free,
        status: free
          ? 'ready'
          : list.some((r) => r.online)
            ? 'busy'
            : list.length
              ? 'offline'
              : 'missing',
      }
    })
  const assigned = selectable.filter((r) => !excluded.includes(r.id))
  const starts = jobs?.reduce((n, j) => n + j.attempts, 0) ?? 0
  const maximum = retry ? plan.tasks.length * 3 : (run?.maxStarts ?? plan.tasks.length)
  const request =
    'R' +
    plan.release +
    ' · ' +
    labels[engine] +
    (repository
      ? '\nGit · ' +
        repository.name +
        '\n' +
        repository.base +
        (repository.adapter ? '\n' + repository.adapter : '') +
        '\n' +
        repository.files.map((f) => f.path).join(', ') +
        '\n' +
        msg(
          'The studio and browser runner receive the package. A coding provider also receives the selected source files when using Pi or Claude Code.',
        ) +
        '\n'
      : '') +
    ' · ' +
    msg('Maximum task starts') +
    ' ' +
    maximum +
    '\n' +
    (refs.length ? refs.map(describeRef).join(', ') + '\n' : '') +
    assigned.map((r) => r.name + ' (' + r.id.slice(0, 12) + ')').join(', ') +
    '\n' +
    (engine === 'local'
      ? repository?.adapter
        ? msg('The selected offline builder compiles committed sources without a model.')
        : msg('The example uses the declared cases and sends no model requests.')
      : msg(
          'These machines may send specification contents to the selected CLI provider. Your account’s rates and quotas apply separately from Studio model limits.',
        ))
  const imported = plan.release <= (work.p.importedThrough ?? 0)
  const missingSource = !!source && !assigned.some((r) => r.harness === engine && r.source === source)
  const capped = imported || !buildable(plan.checks.length)
  const configure =
    owner &&
    (!cycleActive(data) || run?.state === 'paused') &&
    data.planReview.state === 'checked' &&
    (!run || run.state === 'paused')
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
        {!run && !cycleActive(data) && (
          <p>
            {msg(
              'The specification is released. Review the plan and choose who can build and test the site. Installation and publication each require a separate decision.',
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
      {data.usage && (
        <section className="panel stack allowance">
          <div className="spread">
            <h2>
              {msg('Runner allowance')} · {data.usage.name}
            </h2>
            <small>
              {when(data.usage.from)} – {when(data.usage.until)}
            </small>
          </div>
          <progress max={Math.max(1, data.usage.included)} value={data.usage.used} />
          <div className="spread">
            <b>
              {msg('Starts used')} · {data.usage.used} / {data.usage.included}
            </b>
            <small>
              {msg('Reserved starts')} · {data.usage.held}
            </small>
            <small>
              {msg('Remaining starts')} · {data.usage.remaining}
            </small>
            <small>
              {msg('Concurrent slots')} · {data.usage.inUse} / {data.usage.parallel}
            </small>
          </div>
          {data.usage.cause ? (
            <p className="notice warning">{title(data.usage.cause)}</p>
          ) : (
            data.usage.used >= data.usage.included * 0.8 && <small>{title('quotaWarning')}</small>
          )}
          <small>{msg('This period counts task starts. Model providers bill separately.')}</small>
        </section>
      )}
      <Installation data={data} work={work} ask={ask} />
      {jobs?.map(
        (j) =>
          j.question && (
            <section key={j.id} className="panel stack">
              <h2>
                {title('clarification')} · {j.question.item}
              </h2>
              <p>{j.question.body}</p>
              <a
                className="textBtn"
                href={
                  '/?project=' + work.p.id + '&branch=' + j.question.branch + '#item=' + j.question.item
                }
              >
                {msg('Open the question')}
              </a>
            </section>
          ),
      )}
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
          <div className="designFrames">
            {data.compare && (
              <figure>
                <figcaption>
                  R{data.compare.release} · {data.compare.outcome}
                </figcaption>
                <img
                  alt={msg('Previous tested build')}
                  width={width}
                  src={
                    '/api/projects/' + work.p.id + '/delivery/' + data.compare.release + '/frame/' + width
                  }
                />
              </figure>
            )}
            <figure>
              {data.compare && (
                <figcaption>
                  R{plan.release} · {plan.checks[0].expected}
                </figcaption>
              )}
              <img
                alt={msg('First scenario after the action')}
                width={width}
                src={'/api/projects/' + work.p.id + '/delivery/' + plan.release + '/frame/' + width}
              />
            </figure>
          </div>
          {owner && (
            <DesignQuestion
              key={run?.id}
              onSnapshot={onSnapshot}
              project={work.p.id}
              plan={plan}
              digest={jobs!.find((j) => j.id === 'build')!.digest!}
              width={width}
            />
          )}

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
        {data.planReview.state === 'checked' && (
          <small>
            {msg('Checked against release')} · {msg('Covered requirements')} {data.planReview.covered} ·{' '}
            {msg('Removals')} {data.planReview.removals} · {msg('Test cases')} {data.planReview.checks}
          </small>
        )}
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
                  {j?.placement && j.placement !== 'ready'
                    ? title(j.placement)
                    : j?.acceptance
                      ? j.acceptance === 'accepted'
                        ? msg('Accepted after verification')
                        : msg('Submitted for verification')
                      : j
                        ? title(j.status)
                        : data.backlog
                          ? data.backlog.ready
                            ? msg('Ready to start')
                            : msg('New tasks')
                          : title(cap.status)}
                </small>
              </summary>
              {!!t.context?.length && (
                <p>
                  {msg('Read-only context')} · {t.context.join(', ')}
                </p>
              )}
              {t.requires.length > 0 && (
                <p>
                  {msg('Depends on')} ·{' '}
                  {t.requires.map((id) => plan.tasks.findIndex((v) => v.id === id) + 1).join(', ')}
                </p>
              )}
              {j && (
                <p>
                  {j.agent && msg('Task agent') + ' · ' + describeRef(j.agent) + ' · '}
                  {msg('Starts used')} · {j.attempts} {j.runner} {j.failure && ' · ' + title(j.failure)}{' '}
                  {j.status === 'backoff' && j.retryAt && when(j.retryAt)}
                </p>
              )}
              {j?.digest && <code>{j.digest}</code>}
              {!!j?.history?.length && (
                <details>
                  <summary>
                    {msg('Attempt history')} · {j.history.length}
                  </summary>
                  {j.history.map((h) => (
                    <div key={h.generation} className="teamRow">
                      <b>
                        #{h.number} · {h.agent && describeRef(h.agent)} {h.runner}
                      </b>
                      <small>
                        {when(h.started)} → {when(h.ended)} {h.failure && title(h.failure)}
                      </small>
                      {h.report && <p>{h.report.summary}</p>}
                      {h.report?.source && <code>{h.report.source}</code>}
                      {h.report?.mergeRequest && (
                        <p>
                          {msg('Reported merge request')} · <code>{h.report.mergeRequest}</code>
                        </p>
                      )}
                      {h.digest && h.digest !== j.digest && <code>{h.digest}</code>}
                    </div>
                  ))}
                </details>
              )}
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
        {imported && (
          <p className="notice warning">
            {msg('Imported history requires a new owner-approved release to start work.')}
          </p>
        )}
        {capped && !imported && (
          <p className="notice warning">
            {msg(
              'This profile requires 1–500 test cases. Add a choice and its expected result to an example, or review the scope.',
            )}
          </p>
        )}
      </section>
      <section className="panel stack">
        <h2>{msg('Local build')}</h2>
        {!run && !cycleActive(data) && (
          <label>
            {msg('Build with')}
            <select
              value={engine}
              onChange={(e) => {
                select(e.target.value as Engine)
                selectSource('')
              }}
            >
              <option value="pi">Pi</option>
              <option value="claude">Claude Code</option>
              <option value="local">{labels.local}</option>
            </select>
          </label>
        )}
        {!run && !cycleActive(data) && owner && (sources.size > 0 || source) && (
          <label>
            {msg('Build source')}
            <select value={selectedSource} onChange={(e) => selectSource(e.target.value)}>
              <option value="">{msg('Without a repository')}</option>
              {[...sources].map(([key, m]) => (
                <option key={key} value={key}>
                  {m.name} · {m.base.slice(0, 12)}
                </option>
              ))}
              {source && !sources.has(source) && (
                <option value={source} disabled>
                  {msg('Repository unavailable')}
                </option>
              )}
            </select>
          </label>
        )}
        {repository && (
          <>
            <Files source={repository} changed={run?.changedFiles} />
            <small>
              {msg(
                'The studio and browser runner receive the package. A coding provider also receives the selected source files when using Pi or Claude Code.',
              )}
            </small>
            {run?.state === 'verified' && !run.changedFiles && (
              <p className="notice warning">
                {msg('Package verification failed. Do not use this build.')}
              </p>
            )}
            {run?.state === 'verified' && run.changedFiles && (
              <div className="stack">
                <b>
                  {msg('Verified repository package')} · {msg('Changed files')} {run.changedFiles?.length}
                </b>
                <a
                  download
                  className="btn"
                  href={'/api/projects/' + work.p.id + '/delivery/' + plan.release + '/output'}
                >
                  {msg('Download package')}
                </a>
                <small>
                  {msg(
                    'To create a review branch, use the same runner configuration and run this from BAAG with the downloaded file.',
                  )}
                </small>
                <Command
                  value={
                    'npm run repository -- branch BAAG-R' +
                    plan.release +
                    '.baag.json ' +
                    jobs?.find((j) => j.id === 'build')?.digest
                  }
                />
              </div>
            )}
          </>
        )}
        {missingSource && configure && (
          <p className="notice warning">{msg('Select a runner paired with this repository revision.')}</p>
        )}
        <p>
          {repository?.adapter && engine === 'local'
            ? msg('The selected offline builder compiles committed sources without a model.')
            : repository && engine !== 'local'
              ? msg(
                  'The coding assistant can edit only the selected files. Browser checks cover the declared outcomes.',
                )
              : engine === 'local'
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
                  disabled={cycleActive(data)}
                  checked={!excluded.includes(r.id)}
                  onChange={(e) =>
                    exclude(e.target.checked ? excluded.filter((id) => id !== r.id) : [...excluded, r.id])
                  }
                />
                {r.name} · {labels[r.harness]} · {r.id.slice(0, 12)}
              </label>
            ))}
            {!cycleActive(data) && (
              <AgentSelection preview data={data} machines={assigned} refs={refs} set={setRefs} />
            )}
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
              <small>
                {msg(
                  'A runner may open a new branch with a business question. You retain control of the answer.',
                )}
              </small>
            )}
            {engine !== 'local' && (
              <p className="notice warning">
                {msg(
                  'Runner providers receive project data and may charge your account. Studio limits do not apply.',
                )}
              </p>
            )}
            <button
              className="btn primary"
              disabled={
                capped ||
                missingSource ||
                !assigned.length ||
                (!run && !!data.backlog && !data.backlog.ready) ||
                !covered(data, assigned, refs) ||
                previewAssignments(data, assigned, refs).some((p) => !p) ||
                !!(run?.agents && !refs.length)
              }
              onClick={() =>
                ask({
                  text: request,
                  cmd: run
                    ? {
                        op: 'resume',
                        ...(refs.length && !cycleActive(data) ? { agents: refs } : {}),
                        maxStarts: maximum,
                        run: run.id,
                        revision: run.revision,
                        assigned: assigned.map((r) => r.id),
                      }
                    : {
                        op: 'launch',
                        ...(refs.length ? { agents: refs } : {}),
                        ...(source ? { source } : {}),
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
      if (onSnapshot && next.candidate !== latest) {
        const refreshed = await workspace(base)
        if (current !== request.current) return
        ask(undefined)
        onSnapshot(refreshed)
        if (refreshed.p.releases.at(-1)?.candidate !== next.candidate) return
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
      {data && (onlyRunners || data.candidate === latest) && (
        <>
          {!onlyRunners && (
            <Backlog
              key={'backlog-' + data.automation.revision}
              owner={owner}
              imported={work.p.releases.length <= (work.p.importedThrough ?? 0)}
              data={data}
              ask={ask}
            />
          )}
          {owner && onlyRunners && <Invitation data={data} project={work.p.id} ask={ask} />}
          {owner && onlyRunners && <Fleet data={data} project={work.p.id} ask={ask} />}
          {owner && onlyRunners && <Agents data={data} ask={ask} />}
          <Automation
            key={'automation-' + data.automation.revision}
            data={data}
            owner={owner}
            ask={ask}
            label={title}
          />
          {!onlyRunners &&
            data.planReview.state !== 'noRelease' &&
            data.planReview.state !== 'checked' && (
              <p role="status" className="notice warning">
                {title(data.planReview.state)}{' '}
                {data.planReview.state === 'rejected' && title(data.planReview.issue)}
              </p>
            )}
          {onlyRunners ? null : !data.plan && data.candidate ? (
            <Installation data={data} work={work} ask={ask} />
          ) : !data.plan ? (
            <section className="callout stack">
              <h2>{msg('No release yet')}</h2>
              <p>
                {msg('Release a specification to preview its work plan. You can connect runners now.')}
              </p>
            </section>
          ) : (
            <Order onSnapshot={onSnapshot} key={data.plan.id} work={work} data={data} ask={ask} />
          )}
          {!onlyRunners && <Website data={data} work={work} ask={ask} />}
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
          {owner && !onlyRunners && <Invitation data={data} project={work.p.id} ask={ask} />}
          {owner && !onlyRunners && <Agents data={data} ask={ask} />}
          {owner && !onlyRunners && <Fleet data={data} project={work.p.id} ask={ask} />}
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
