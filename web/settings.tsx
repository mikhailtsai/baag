import { msg, languages } from './i18n.ts'
import type { Job } from '../src/providers.ts'
import { taskNames, modelTitle } from './models.tsx'
import { lazy, Suspense, useState } from 'react'
import { startRegistration } from '@simplewebauthn/browser'
import { KeyRound, Copy, ShieldCheck } from 'lucide-react'
import { uid, type Item, type Graph } from '../src/graph.ts'
import { dialect } from '../src/inspection.ts'
import { type Branch } from '../src/workflow.ts'
import { api, type Me, type Workspace } from './api.ts'
import { roles, Dialog, Message } from './ui.tsx'

const OwnerGrant = lazy(() => import('./confirm.tsx').then((m) => ({ default: m.OwnerGrant })))
export type Common = {
  work: Workspace
  me: Me
  run: (fn: () => Promise<unknown>) => void
  busy: boolean
  reload: () => Promise<Workspace>
}
const labels = {
  contradiction: msg('Possible contradiction'),
  neutral: msg('Needs manual review'),
  entailment: msg('The second follows from the first'),
}
type Result = Workspace['evaluations'][number]['result']
const jobs = Object.keys(taskNames) as Job[]
export function Advisor({
  current,
  work,
  graph,
  branch,
  close,
  error,
  run,
  busy,
  question,
  draft,
  reload,
}: Common & {
  current: Item
  graph: Graph
  branch: Branch
  close: () => void
  error: string
  question: (other: Item) => void
  draft: (s: string) => void
}) {
  const others = graph.filter((n) => n.id !== current.id && n.text.trim())
  const [target, choose] = useState(
    others.find((n) => n.links.some((l) => l.to === current.id))?.id ?? others[0]?.id,
  )
  const [job, pick] = useState<Job>(jobs.find((k) => work.tasks[k]) ?? 'decision')
  const [result, set] = useState<Result>(null)
  const [file, upload] = useState<File>()
  const [consentVersion, resetConsent] = useState(0)
  const [pinned] = useState(branch.versions.length)
  const stale = pinned !== branch.versions.length || branch.state !== 'open'
  const other = others.find((n) => n.id === target)
  const decision = job === 'decision'
  const vision = job === 'vision'
  const model = work.tasks[job]
  const allowed = model && !work.policy?.disabled.includes(decision ? dialect(model.provider) : 'llm')
  const budget = model?.local || (work.quotas[job]?.remaining ?? 0) > 0
  return (
    <Dialog title={msg('Model assistant')} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!model || !allowed || !budget || stale || busy) return
          resetConsent((v) => v + 1)
          run(async () => {
            set(null)
            const image =
              vision && file
                ? await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader()
                    reader.onload = () => resolve(String(reader.result))
                    reader.onerror = () => reject(new Error(msg('Could not read image')))
                    reader.readAsDataURL(file)
                  })
                : undefined
            const { result } = await api('projects/' + work.p.id + '/evaluate', {
              intent: uid(),
              branch: branch.id,
              revision: pinned,
              job,
              routeKey: model.key,
              source: current.id,
              target: decision ? target : undefined,
              image,
              consent: true,
            })
            set(result)
            await reload()
          })
        }}
      >
        {stale && <p className="notice warning">{msg('Reopen the updated branch.')}</p>}
        <label>
          {msg('Task')}{' '}
          <select
            disabled={busy}
            value={job}
            onChange={(e) => {
              pick(e.target.value as Job)
              set(null)
              upload(undefined)
            }}
          >
            {jobs.map((k) => (
              <option value={k} key={k} disabled={work.role !== 'owner' && k !== 'decision'}>
                {taskNames[k]}
                {work.tasks[k] ? '' : ' ' + msg('· unavailable')}
              </option>
            ))}
          </select>
        </label>
        {model && (
          <div className="callout">
            <b>
              {model.name} · {modelTitle(model.model)}
            </b>
            <small>
              {model.local ? msg('Local') : model.host} {model.effort !== 'auto' && ' · ' + model.effort}
            </small>
          </div>
        )}
        {decision && (
          <label>
            {msg('Compare with')}{' '}
            <select
              disabled={busy}
              value={target ?? ''}
              onChange={(e) => {
                choose(e.target.value)
                set(null)
              }}
            >
              {!others.length && <option value="">{msg('A second text is required')}</option>}
              {others.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title}
                </option>
              ))}
            </select>
          </label>
        )}
        {vision ? (
          <label>
            {msg('Image up to 2 MiB')}{' '}
            <input
              type="file"
              required
              disabled={busy}
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                upload(e.target.files?.[0])
                resetConsent((v) => v + 1)
                set(null)
              }}
            />
            {file && file.size > 2 * 1024 * 1024 && <small>{msg('File too large')}</small>}
          </label>
        ) : (
          <div className="callout stack">
            <b>{current.title}</b>
            <span>{current.text}</span>
            {decision && other && (
              <>
                <b>{other.title}</b>
                <span>{other.text}</span>
              </>
            )}
          </div>
        )}
        <small>
          {vision
            ? msg('Only the selected image is sent. BAAG does not store the original file.')
            : msg('Only the descriptions shown here will be sent.')}{' '}
          {msg('Project members can see the result.')}{' '}
        </small>
        {!allowed ? (
          <p className="notice warning">
            {msg('Task disabled. Manage assignments in Connections → Models.')}{' '}
          </p>
        ) : !budget ? (
          <p className="notice warning">{msg('External call limit reached.')}</p>
        ) : (
          !model.local && (
            <label className="check" key={job + target + model.key + consentVersion}>
              <input required type="checkbox" />
              {msg('I authorize sending this')} {vision ? msg('file') : msg('text')} {msg('to')}{' '}
              {model.host} {msg('for')} {model.model}
              {msg('. This one-time external call may incur charges.')}{' '}
            </label>
          )
        )}
        {result && (
          <div className="notice stack" role="status">
            {'label' in result ? (
              <>
                <b>{labels[result.label]}</b>
                {Object.entries(result.scores).map(([k, x]) => (
                  <small key={k}>
                    {
                      {
                        contradiction: msg('Contradiction'),
                        entailment: msg('Entailment'),
                        neutral: msg('Insufficient data'),
                      }[k]
                    }{' '}
                    · {(100 * x).toFixed(1)}%
                  </small>
                ))}
                <small>
                  {msg(
                    'This is a model assessment. Ask the owner if uncertain. It never blocks release automatically.',
                  )}{' '}
                </small>
                {other && (
                  <button
                    type="button"
                    disabled={stale || busy}
                    className="subtle"
                    onClick={() => question(other)}
                  >
                    {msg('Ask the owner')}{' '}
                  </button>
                )}
              </>
            ) : result.text === current.text ? (
              <small>{msg('The model returned the original text unchanged.')}</small>
            ) : (
              <>
                <b>{msg('Suggestion')}</b>
                {result.text}
                <small>
                  {msg(
                    'Check the meaning, numbers, and exceptions before saving. Tables and examples stay unchanged.',
                  )}{' '}
                </small>
                <button
                  disabled={stale || busy}
                  type="button"
                  className="btn"
                  onClick={() => draft(vision ? current.text + '\n\n' + result.text : result.text)}
                >
                  {msg('Use in editor')}{' '}
                </button>
              </>
            )}
          </div>
        )}
        <Message error={error} />
        <footer>
          <button type="button" className="btn" onClick={close}>
            {msg('Close')}{' '}
          </button>
          <button
            className="btn primary"
            disabled={
              busy ||
              stale ||
              !allowed ||
              !budget ||
              (vision ? !file || file.size > 2 * 1024 * 1024 : !current.text.trim()) ||
              (decision && !target)
            }
          >
            {busy
              ? msg('Analyzing…')
              : vision
                ? msg('Analyze image')
                : decision
                  ? msg('Compare|action')
                  : msg('Suggest text')}
          </button>
        </footer>
      </form>
    </Dialog>
  )
}
export function Settings({
  work,
  me,
  run,
  busy,
  refresh,
  reload,
}: Common & { refresh: () => Promise<Me> }) {
  const [pass, secret] = useState('')
  const [name, login] = useState(''),
    [role, grant] = useState('viewer')
  const [invite, link] = useState('')
  const [copied, copy] = useState('')
  const owner = work.role === 'owner'
  const owners = work.members.filter((m) => m.role === 'owner').length
  const [promoted, promote] = useState<Workspace['members'][number]>()
  const [leaving, leave] = useState('')
  function connect(data: unknown, done?: (v: string) => void) {
    run(async () => {
      const { token } = await api('projects/' + work.p.id + '/connect', data)
      done?.(token)
      copy('')
      await reload()
    })
  }
  const show = (text: string, clear: (v: string) => void) => (
    <div className="callout stack">
      <code>{text}</code>
      <div className="spread">
        <button
          className="subtle"
          onClick={() =>
            run(async () => {
              await navigator.clipboard.writeText(text)
              copy(text)
            })
          }
        >
          <Copy />
          {copied === text ? msg('Copied') : msg('Copy')}
        </button>
        <button
          className="subtle"
          onClick={() => {
            clear('')
            copy('')
          }}
        >
          {msg('Hide')}{' '}
        </button>
      </div>
    </div>
  )
  return (
    <>
      <section className="panel stack">
        <label>
          {msg('Project language')}
          <select
            value={work.p.language ?? 'ru'}
            disabled={busy || !owner}
            onChange={(e) => {
              const language = e.target.value
              run(async () => {
                await api('projects/' + work.p.id + '/change', {
                  intent: uid(),
                  cmd: { op: 'language', language },
                })
                await reload()
              })
            }}
          >
            {Object.entries(languages).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <small>
          {msg('Sets the language for new content and MCP agents. Existing text stays as written.')}
        </small>
      </section>
      <section className="panel stack">
        <h3>{msg('Release confirmation')}</h3>
        {me.user?.passkey ? (
          <div className="notice success">
            <ShieldCheck />
            {msg('Passkey linked')}{' '}
          </div>
        ) : (
          <>
            <small>
              {me.localPassword
                ? msg('Password allowed for local testing.')
                : msg('Register a passkey to enable release.')}{' '}
              {msg(
                'Once linked, this passkey will be required for every release. Recovery is unavailable.',
              )}{' '}
            </small>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                run(async () => {
                  const start = await api('passkey/start', { password: pass })
                  secret('')
                  const response = await startRegistration({ optionsJSON: start.options })
                  await api('passkey/finish', { response, code: start.code })
                  await refresh()
                })
              }}
            >
              <label>
                {msg('Account password')}{' '}
                <input
                  required
                  type="password"
                  autoComplete="current-password"
                  value={pass}
                  onChange={(e) => secret(e.target.value)}
                />
              </label>
              <button className="btn" disabled={busy}>
                <KeyRound />
                {msg('Link passkey')}{' '}
              </button>
            </form>
          </>
        )}
      </section>
      <section className="panel stack">
        <h3>{msg('Project members')}</h3>
        {work.members.map((m) => (
          <div key={m.user} className="spread">
            <strong>{m.name}</strong>
            {!owner || (m.role === 'owner' && owners === 1) ? (
              roles[m.role]
            ) : (
              <select
                value={m.role}
                aria-label={msg('Access') + ' ' + m.name}
                disabled={busy}
                onChange={(e) => {
                  const next = e.target.value
                  if (next === 'owner') return promote(m)
                  if (m.user === me.user?.id) return leave(next)
                  connect({ op: 'role', user: m.user, role: next })
                }}
              >
                {(m.role === 'owner' || !!m.passkey) && (
                  <option value="owner">{m.role === 'owner' ? msg('Owner') : msg('Make owner')}</option>
                )}
                <option value="editor">{msg('Editor')}</option>
                <option value="viewer">{msg('Viewer')}</option>
                <option value="remove">{msg('Remove access')}</option>
              </select>
            )}
          </div>
        ))}
        {owner && work.members.some((m) => m.role !== 'owner') && (
          <small>
            {msg(
              'An owner approves releases and controls access. A member can become an owner after registering a passkey.',
            )}
          </small>
        )}
        {leaving && (
          <div className="notice warning stack">
            <p>{msg('You will stop being an owner of this project.')}</p>
            <div className="flow wrap">
              <button className="btn" disabled={busy} onClick={() => leave('')}>
                {msg('Cancel')}
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api('projects/' + work.p.id + '/connect', {
                      op: 'role',
                      user: me.user!.id,
                      role: leaving,
                    })
                    location.assign('/')
                  })
                }
              >
                {msg('Give up ownership')}
              </button>
            </div>
          </div>
        )}
        {promoted && (
          <Suspense fallback={<p>{msg('Please wait…')}</p>}>
            <OwnerGrant
              member={promoted}
              {...{ work, me }}
              close={() => promote(undefined)}
              done={() => {
                promote(undefined)
                void reload()
              }}
            />
          </Suspense>
        )}
        {owner && (
          <>
            <small>{msg('This link works for two days on this computer. Share it privately.')} </small>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                connect({ op: 'invite', name, role }, (v) => link(me.origin + '/#invite=' + v))
              }}
            >
              <div className="flow wrap">
                <input
                  aria-label={msg('Member username')}
                  placeholder={msg('Member username')}
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => login(e.target.value)}
                />
                <select aria-label={msg('Role')} value={role} onChange={(e) => grant(e.target.value)}>
                  <option value="viewer">{msg('Viewer')}</option>
                  <option value="editor">{msg('Editor')}</option>
                </select>
                <button className="btn" disabled={busy}>
                  {msg('Invite')}{' '}
                </button>
              </div>
            </form>
            {invite && show(invite, link)}
          </>
        )}
      </section>
    </>
  )
}
