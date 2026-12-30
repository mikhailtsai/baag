import { msg } from './i18n.ts'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  CheckCircle2,
  Cpu,
  Image,
  Layers3,
  Plus,
  Route as Routing,
  SlidersHorizontal,
  Sparkles,
  TextCursorInput,
  Unplug,
  Waypoints,
  ShieldCheck,
  CodeXml,
  Orbit,
  Server,
} from 'lucide-react'
import type { Offer } from '../src/catalog.ts'
import type { Assignment, Effort, Job, Provider, Route } from '../src/providers.ts'
import { api, when } from './api.ts'
import { uid } from '../src/graph.ts'
import { dialect } from '../src/inspection.ts'
import type { Common } from './settings.tsx'
import { Dialog, Message } from './ui.tsx'
import './models.css'

export const taskNames = {
  decision: msg('Semantic checks'),
  draft: msg('Text drafts'),
  vision: msg('Image analysis'),
}
const tasks = Object.keys(taskNames) as Job[]
const guidance = {
  decision: msg('Compare conditions and flag possible contradictions'),
  draft: msg('Suggest a revision to an item description'),
  vision: msg('Analyze an uploaded screenshot or diagram'),
}
const levels: Record<Effort, string> = {
  auto: msg('Model default'),
  none: msg('None'),
  minimal: msg('Minimal'),
  low: msg('Low'),
  medium: msg('Medium'),
  high: msg('High'),
  xhigh: msg('Very high'),
  max: msg('Maximum'),
}
const environments: Record<string, [string, typeof Cpu, string]> = {
  opencode: ['#20283b', CodeXml, msg('OpenCode Console key')],
  openai: ['#116462', Orbit, msg('OpenAI API key')],
  jev: ['#db652a', Layers3, msg('TypeSafe.ai key for Jev')],
  gemini: ['#4176e5', Sparkles, msg('Google AI Studio key')],
  openrouter: ['#6258cc', Routing, msg('OpenRouter API key')],
  local: ['#20827a', Cpu, ''],
  llm: ['#715ccf', Waypoints, ''],
}
const googleHosts = {
  studio: 'generativelanguage.googleapis.com',
  cloud: 'aiplatform.googleapis.com',
}
function Brand({ id }: { id: string }) {
  const [color, Icon] = environments[id] ?? ['#426399', Server]
  return (
    <span className="providerMark" style={{ background: color + '12', color }}>
      <Icon size={20} />
    </span>
  )
}
export function modelTitle(model: string) {
  const names: Record<string, string> = {
    'multilingual-MiniLMv2-L6-mnli-xnli@ca5daf3-int8': 'MiniLM · NLI',
    'qwen3-1.7b-local': 'Qwen3 1.7B',
  }
  return Object.hasOwn(names, model) ? names[model] : model
}
const tag = (r: Assignment | null) => (r ? [r.provider, r.model, r.format].join('|') : '')
const efforts = Object.keys(levels).filter((l) => l !== 'auto') as Effort[]
type Listing = { models?: Offer[]; error?: string }
const pick = (o: Pick<Offer, 'id' | 'format'>) => (o.format ?? '') + '|' + o.id
type Command = Record<string, unknown>
type Save = (command: Command) => Promise<void>
function Connection({
  provider: p,
  service,
  save,
  close,
  busy,
  uses,
}: {
  provider: Provider | null
  // Without a provider: add a decision model by its address instead of a local server.
  service: boolean
  save: Save
  close: () => void
  busy: boolean
  uses: string[]
}) {
  const [error, setError] = useState('')
  const [remove, warn] = useState(false)
  const [url, setUrl] = useState('http://host.docker.internal:11434/v1')
  // Google Cloud needs a project and a token that expires, AI Studio only a key.
  const [cloud, setCloud] = useState(!!p?.project)
  const byAddress = p?.source === 'custom' && !p.local
  const native = !byAddress && (p?.source === 'custom' || p?.source === 'local')
  const existing = p && p.source !== 'missing'
  const secretName = byAddress || service ? msg('API key') : p && environments[p.id]?.[2]
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const command: Command = !p
      ? service
        ? {
            op: 'service',
            details: { name: data.get('name'), url: data.get('url') },
            secret: data.get('secret'),
          }
        : {
            op: 'local',
            details: {
              name: data.get('name'),
              url,
              model: data.get('model'),
              vision: data.has('vision'),
              reasoning: data.has('reasoning'),
            },
          }
      : remove
        ? { op: 'disconnect', provider: p.id }
        : data.get('secret')
          ? {
              op: 'connect',
              provider: p.id,
              secret: data.get('secret'),
              project: data.get('project') || undefined,
            }
          : { op: 'enable', provider: p.id }
    try {
      await save(command)
      close()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <Dialog
      title={p?.name ?? (service ? msg('Decision model by address') : msg('Local provider'))}
      close={close}
    >
      <form data-draft autoComplete="off" onSubmit={submit}>
        {p ? (
          <>
            <div className="flow">
              <Brand id={p.id} />
              <div>
                <b>{p.id === 'gemini' ? googleHosts[cloud ? 'cloud' : 'studio'] : p.host}</b>
                <small>
                  {p.open
                    ? msg('Any model your key can use')
                    : p.profiles.map((v) => modelTitle(v.model)).join(' · ')}
                </small>
              </div>
            </div>
            {remove ? (
              <div className="notice warning">
                {p.source === 'stored' || byAddress
                  ? msg('The saved key will be deleted.')
                  : p.source === 'custom'
                    ? msg('The local connection will be deleted.')
                    : msg('The connection will be disabled. Server settings will be preserved.')}{' '}
                {uses.length
                  ? msg('These tasks will lose their model across all projects —') +
                    ' ' +
                    uses.join(', ') +
                    '.'
                  : msg('No active assignments.')}
              </div>
            ) : (
              <>
                {existing && (
                  <p>
                    {p.source === 'environment'
                      ? msg('Access configured on the server.')
                      : p.source === 'stored' || byAddress
                        ? msg('Key saved. Enter a new one to replace it.')
                        : (p.url ?? msg('Available on the local installation.'))}{' '}
                    {uses.length > 0 && msg('Used for —') + ' ' + uses.join(', ') + '.'}
                  </p>
                )}
                {secretName && (
                  <>
                    {p.id === 'gemini' && (
                      <label>
                        {msg('Access')}{' '}
                        <select
                          value={cloud ? 'cloud' : 'studio'}
                          onChange={(e) => setCloud(e.target.value === 'cloud')}
                        >
                          <option value="studio">{msg('Google AI Studio key')}</option>
                          <option value="cloud">{msg('Google Cloud access token')}</option>
                        </select>
                      </label>
                    )}
                    {p.id === 'gemini' && cloud && (
                      <label>
                        {msg('Google Cloud project ID')}{' '}
                        <input
                          name="project"
                          defaultValue={p.project}
                          required
                          placeholder="my-project"
                        />
                      </label>
                    )}
                    <label>
                      {p.id === 'gemini' && cloud ? msg('Google Cloud access token') : secretName}
                      <input
                        type="password"
                        autoComplete="new-password"
                        name="secret"
                        required={!existing || p.enabled || (p.id === 'gemini' && cloud !== !!p.project)}
                        placeholder={existing ? msg('New key') : msg('Paste secret')}
                        maxLength={8192}
                      />
                    </label>
                    <small>
                      {msg(
                        'The server stores the secret. Select a model for the task and test the connection after saving.',
                      )}{' '}
                      {p.id === 'gemini' &&
                        (cloud
                          ? msg('Refresh the token before it expires.')
                          : msg(
                              'With an unpaid key Google uses what is sent to improve its products, and people may read it.',
                            ))}
                    </small>
                  </>
                )}
                {existing && p.enabled && (
                  <div>
                    <button type="button" className="subtle red" onClick={() => warn(true)}>
                      <Unplug />
                      {msg('Disconnect provider')}{' '}
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        ) : service ? (
          <>
            <p>
              {msg(
                'For a service with the same decision API as Jev (POST /systemone), such as Nace. It can only be used for semantic checks.',
              )}
            </p>
            <label>
              {msg('Title')}{' '}
              <input required name="name" maxLength={48} placeholder={msg('For example, Nace')} />
            </label>
            <label>
              {msg('API URL')}{' '}
              <input
                type="url"
                name="url"
                required
                maxLength={200}
                placeholder="https://console.nace.ai/v1"
              />
            </label>
            <label>
              {secretName}
              <input
                type="password"
                autoComplete="new-password"
                name="secret"
                required
                placeholder={msg('Paste secret')}
                maxLength={8192}
              />
            </label>
            <small>
              {msg(
                'The server stores the secret. Select a model for the task and test the connection after saving.',
              )}
            </small>
          </>
        ) : (
          <>
            <p>
              {msg(
                'For a Chat Completions API server on this machine. In Docker use host.docker.internal.',
              )}{' '}
            </p>
            <label>
              {msg('Title')}{' '}
              <input required name="name" maxLength={48} placeholder={msg('For example, Ollama')} />
            </label>
            <label>
              {msg('API URL')}{' '}
              <input type="url" value={url} required onChange={(e) => setUrl(e.target.value)} />
            </label>
            <label>
              {msg('Model ID')} <input required name="model" placeholder={msg('Exact name on server')} />
            </label>
            <label className="check">
              <input type="checkbox" name="vision" />
              {msg('Accepts images')}{' '}
            </label>
            <label className="check">
              <input type="checkbox" name="reasoning" />
              {msg('Supports reasoning_effort (low, medium, high)')}{' '}
            </label>
            <small>
              {msg(
                'No key required. Loopback and Docker gateway addresses are allowed. Check that the editor container can reach the server.',
              )}{' '}
            </small>
          </>
        )}
        <Message error={error} />
        <footer>
          <button type="button" className="btn" onClick={close}>
            {msg('Close')}{' '}
          </button>
          {(!native || !p?.enabled || remove) && (
            <button className="btn primary" disabled={busy}>
              {remove
                ? msg('Disconnect')
                : !p
                  ? msg('Add')
                  : !existing
                    ? msg('Connect|action')
                    : p.enabled
                      ? msg('Replace key')
                      : msg('Enable')}
            </button>
          )}
        </footer>
      </form>
    </Dialog>
  )
}

function JobRow({
  job,
  providers,
  active,
  choice,
  save,
  busy,
  probe,
  limited,
  blocked,
  listing,
  load,
}: {
  job: Job
  providers: Provider[]
  active: Route | null
  choice: Assignment | null
  save: Save
  busy: boolean
  probe: () => Promise<void>
  limited: boolean
  blocked: boolean
  listing: Record<string, Listing>
  load: (provider: string, again?: boolean) => void
}) {
  const [plan, change] = useState<Assignment | null>(active ? choice : null)
  const [confirm, ask] = useState<string>()
  const [message, notify] = useState('')
  const [error, fail] = useState('')
  const candidates = providers.filter((p) => (p.open ?? p.profiles.flatMap((m) => m.jobs)).includes(job))
  const current = candidates.find((p) => plan?.provider === p.id)
  const source = current?.open && current.enabled ? current.id : undefined
  const listed = source ? listing[source] : undefined
  const offers = listed?.models?.filter(
    (o) =>
      (job === 'decision' ? o.decides : o.writes) !== false && (job !== 'vision' || o.images !== false),
  )
  const chosen = plan?.model ? pick({ id: plan.model, format: plan.format }) : ''
  const gone = !!offers && !!chosen && !offers.some((o) => pick(o) === chosen)
  useEffect(() => {
    if (source) load(source)
  }, [source])
  const depth = !current || job === 'decision' ? [] : current.open ? efforts : current.profiles[0].levels
  const dirty = tag(plan) !== tag(choice) || plan?.effort !== choice?.effort
  const unavailable = !!plan && !current?.enabled
  const Icon = { decision: ShieldCheck, draft: TextCursorInput, vision: Image }[job]
  const title = taskNames[job]
  const reset = () => {
    ask(undefined)
    fail('')
    notify('')
  }
  async function act(authorized = false) {
    if (!dirty && active && !active.local && !authorized) {
      ask(active.key)
      return
    }
    reset()
    try {
      if (dirty) {
        await save({ op: 'assign', job, choice: plan })
      } else {
        await probe()
        notify(msg('The provider returned a valid test response.'))
      }
    } catch (e) {
      fail((e as Error).message)
    }
  }
  return (
    <div className="assignment">
      <div className="taskFields">
        <div className="jobName">
          <Icon size={18} />
          <div>
            <b>{title}</b>
            <small>{guidance[job]}</small>
          </div>
        </div>
        <label>
          <span>{msg('Provider and model')}</span>
          <select
            title={plan?.model}
            aria-label={msg('Provider ·') + ' ' + title}
            disabled={busy}
            value={plan?.provider ?? ''}
            onChange={(e) => {
              reset()
              const next = candidates.find((p) => p.id === e.target.value)
              const model = next?.open ? '' : (next?.profiles[0].model ?? '')
              change(next ? { provider: next.id, model, effort: 'auto' } : null)
            }}
          >
            <option value="">{msg('Unassigned')}</option>
            {candidates.map((p) => (
              <option key={p.id} value={p.id} disabled={!p.enabled}>
                {p.name}
                {p.open ? '' : ' · ' + modelTitle(p.profiles[0].model)}
                {!p.enabled ? ' ' + msg('— connect') : ''}
              </option>
            ))}
          </select>
          {plan && source && (
            <select
              className="modelChoice"
              aria-label={msg('Model ·') + ' ' + title}
              title={plan.model}
              disabled={busy || !offers}
              value={chosen}
              onChange={(e) => {
                reset()
                const next = offers?.find((o) => pick(o) === e.target.value)
                if (next)
                  change({
                    provider: plan.provider,
                    model: next.id,
                    effort: plan.effort,
                    ...(next.format && { format: next.format }),
                  })
              }}
            >
              {!chosen && (
                <option value="" disabled>
                  {listed?.error || offers ? msg('Choose a model') : msg('Loading models')}
                </option>
              )}
              {chosen && (gone || !offers) && (
                <option value={chosen}>
                  {plan.model}
                  {gone ? ' · ' + msg('not in the provider’s list') : ''}
                </option>
              )}
              {offers?.map((o) => (
                <option key={pick(o)} value={pick(o)}>
                  {o.id}
                  {o.format === 'go' ? ' · Go' : ''}
                  {o.ends ? ' · ' + msg('until|date') + ' ' + o.ends.slice(0, 10) : ''}
                </option>
              ))}
            </select>
          )}
        </label>
        <label>
          <span>{msg('Reasoning')}</span>
          <select
            aria-label={msg('Reasoning ·') + ' ' + title}
            value={plan?.effort ?? 'auto'}
            disabled={busy || !depth.length}
            onChange={(e) => {
              reset()
              if (plan) change({ ...plan, effort: e.target.value as Effort })
            }}
          >
            <option value="auto">
              {!current ? '—' : !depth.length ? msg('Unavailable') : levels.auto}
            </option>
            {depth.map((l) => (
              <option value={l} key={l}>
                {levels[l]}
              </option>
            ))}
          </select>
        </label>
        {dirty ? (
          <button
            className="btn primary"
            disabled={busy || unavailable || plan?.model === ''}
            onClick={() => act()}
          >
            {msg('Save')}{' '}
          </button>
        ) : (
          <button
            className="btn"
            aria-label={msg('Test connection')}
            onClick={() => act()}
            disabled={!active || busy || limited || blocked}
          >
            {msg('Test')}{' '}
          </button>
        )}
      </div>
      {source && listed?.error ? (
        <div className="jobHint" role="alert">
          {listed.error}{' '}
          <button className="subtle" onClick={() => load(source, true)}>
            {msg('Load again')}
          </button>
        </div>
      ) : gone ? (
        <small role="status">{msg('The provider no longer lists this model. Choose another one.')}</small>
      ) : (
        offers?.length === 0 && <small>{msg('The provider lists no models for this task.')}</small>
      )}
      {unavailable ? (
        <small>{msg('Connection unavailable. Select another model.')}</small>
      ) : dirty ? (
        <div className="jobHint">
          {msg('Change for all projects')}{' '}
          <button
            className="subtle"
            onClick={() => {
              reset()
              change(choice)
            }}
          >
            {msg('Discard')}{' '}
          </button>
        </div>
      ) : blocked ? (
        <small>{msg('Disabled by project settings.')}</small>
      ) : limited ? (
        <small>{msg('External calls unavailable. Check the limit below.')}</small>
      ) : (
        !active && (
          <small>
            {candidates.some((p) => p.enabled)
              ? msg('Compatible models are available. Select one from the list.')
              : msg('Connect a compatible provider and select a model.')}
          </small>
        )
      )}
      {message && (
        <div className="notice success" role="status">
          <CheckCircle2 />
          {message}
        </div>
      )}
      <Message error={error} />
      {active && confirm === active.key && (
        <div className="callout stack">
          <p>
            {active.host} {msg('will receive')}{' '}
            {job === 'vision' ? msg('a test PNG') : msg('sample text')}{' '}
            {msg('and instructions. This uses one external call and may incur charges.')}{' '}
          </p>
          <div className="flow">
            <button className="btn" onClick={reset}>
              {msg('Cancel')}{' '}
            </button>
            <button className="btn primary" disabled={busy} onClick={() => act(true)}>
              {msg('Allow one call')}{' '}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function Models({ work, run, busy, reload }: Common) {
  const [connection, setConnection] = useState<Provider | 'service' | null>()
  const [sending, send] = useState(false)
  const [status, tell] = useState('')
  const [error, fail] = useState('')
  const config = work.platform
  const policy = work.policy!
  const [cap, setCap] = useState(String(config?.daily ? 0 : (config?.limit ?? 0)))
  const [daily, setDaily] = useState(!!config?.daily)
  const [limits, setLimits] = useState<Record<string, string>>({})
  // Any model can be assigned, so the limits list what is in use or already has a limit.
  const external = [
    ...tasks.map((job) => config?.assignments[job]),
    ...(config?.daily ?? []).filter((d) => d.limit > 0),
  ]
    .flatMap((v) => {
      const p = v && config?.providers.find((p) => p.id === v.provider && p.enabled && !p.local)
      return v && p ? [{ provider: p.id, name: p.name, model: v.model }] : []
    })
    .filter((v, i, all) => all.findIndex((x) => x.provider === v.provider && x.model === v.model) === i)
  const [listing, setListing] = useState<Record<string, Listing>>({})
  const asked = useRef(new Set<string>())
  function load(provider: string, again = false) {
    if (asked.current.has(provider) && !again) return
    asked.current.add(provider)
    const put = (v: Listing) => setListing((all) => ({ ...all, [provider]: v }))
    put({})
    api<{ models: Offer[] }>(url + 'providers/' + provider + '/models').then(put, (e) =>
      put({ error: (e as Error).message }),
    )
  }
  const amount = (provider: string, model: string) =>
    limits[provider + '|' + model] ??
    String(config?.daily?.find((d) => d.provider === provider && d.model === model)?.limit ?? 0)
  const counters = tasks.flatMap((job) => {
    const task = work.tasks[job],
      quota = work.quotas[job]
    return task &&
      quota &&
      !tasks.some(
        (k) =>
          tasks.indexOf(k) < tasks.indexOf(job) &&
          work.tasks[k]?.provider === task.provider &&
          work.tasks[k]?.model === task.model,
      )
      ? [{ task, quota }]
      : []
  })
  const [limit, setLimit] = useState(policy.limit?.toString() ?? '')
  const url = 'projects/' + work.p.id + '/'
  const waiting = busy || sending
  async function save(command: Command) {
    send(true)
    tell('')
    fail('')
    try {
      await api(url + 'providers', { ...command, revision: config!.revision })
      // Another key can have other models.
      if (command.op === 'connect' && asked.current.has(String(command.provider)))
        load(String(command.provider), true)
      await reload()
      tell(
        command.op === 'connect'
          ? msg('Connection saved. Assign the model to the relevant tasks.')
          : command.op === 'assign'
            ? msg('Assignment saved for all projects.')
            : msg('Installation settings saved.'),
      )
    } finally {
      send(false)
    }
  }
  function project(change: Partial<typeof policy>) {
    run(async () => {
      await api(url + 'models', { ...policy, ...change })
      await reload()
    })
  }
  return (
    <div className="modelPage">
      <div className="modelScope">
        <SlidersHorizontal size={16} />
        <b>{msg('Platform settings')}</b>
        <span>{msg('Applies to all projects on this installation')}</span>
      </div>
      {config && (
        <section>
          <div className="spread wrap">
            <h2>{msg('Providers')}</h2>
            <div className="flow wrap">
              <button className="btn" onClick={() => setConnection('service')}>
                <Plus />
                {msg('Add decision model')}
              </button>
              <button className="btn" onClick={() => setConnection(null)}>
                <Plus />
                {msg('Add local provider')}{' '}
              </button>
            </div>
          </div>
          <div className="providerGrid">
            {config.providers.map((p) => (
              <button
                key={p.id}
                className="providerCell"
                disabled={waiting}
                onClick={() => setConnection(p)}
              >
                <Brand id={p.id} />
                <div>
                  <b>{p.name}</b>
                  <small className={p.enabled ? 'connected' : ''}>
                    {p.enabled ? (
                      <>
                        <i />
                        {p.source === 'local'
                          ? msg('Local')
                          : p.source === 'custom' && p.local
                            ? msg('Custom server')
                            : p.source === 'environment'
                              ? msg('From environment')
                              : msg('Key added')}
                      </>
                    ) : p.source === 'missing' ? (
                      msg('Connect|action')
                    ) : (
                      msg('Disabled')
                    )}
                  </small>
                </div>
                {p.enabled ? <SlidersHorizontal /> : <Plus />}
              </button>
            ))}
          </div>
          <details className="miniHelp">
            <summary>{msg('How to start bundled models')}</summary>
            <p>
              {msg(
                'Run in the BAAG directory. Starting the generator selects local Qwen in place of LLM_URL.',
              )}{' '}
            </p>
            <pre>
              docker compose -f compose.yaml -f compose.decisions.yaml -f compose.generation.yaml up -d
              --build --wait
            </pre>
          </details>
        </section>
      )}
      {connection !== undefined && (
        <Connection
          provider={connection === 'service' ? null : connection}
          service={connection === 'service'}
          uses={tasks
            .filter(
              (j) =>
                connection &&
                connection !== 'service' &&
                config?.assignments[j]?.provider === connection.id,
            )
            .map((j) => taskNames[j])}
          save={save}
          busy={waiting}
          close={() => {
            if (!waiting) setConnection(undefined)
          }}
        />
      )}
      {status && (
        <small role="status" className="savedModel">
          {status}
        </small>
      )}
      <section>
        <h2>{msg('Models by task')}</h2>
        <p>
          {msg(
            'Choose a model for each request type. BAAG always checks table rules and access permissions itself.',
          )}{' '}
        </p>
        <div className="assignmentTable">
          {config ? (
            <>
              <div className="taskFields jobHeader">
                <span>{msg('Task')}</span>
                <span>{msg('Provider and model')}</span>
                <span>{msg('Reasoning')}</span>
                <span />
              </div>
              {tasks.map((job) => {
                const task = config.tasks[job]
                return (
                  <JobRow
                    key={job + JSON.stringify(config.assignments[job]) + String(!!task)}
                    job={job}
                    active={task}
                    choice={config.assignments[job]}
                    providers={config.providers}
                    save={save}
                    busy={waiting}
                    limited={!!task && !task.local && (work.quotas[job]?.remaining ?? 0) <= 0}
                    listing={listing}
                    load={load}
                    blocked={
                      !!task &&
                      policy.disabled.includes(job === 'decision' ? dialect(task.provider) : 'llm')
                    }
                    probe={async () => {
                      send(true)
                      try {
                        await api(url + 'evaluate', {
                          intent: uid(),
                          job,
                          routeKey: task!.key,
                          probe: true,
                          consent: true,
                        })
                      } finally {
                        await reload().finally(() => send(false))
                      }
                    }}
                  />
                )
              })}
            </>
          ) : (
            <div className="stack">
              <p>{msg('The installation owner manages connections.')}</p>
              {tasks.map((j) => (
                <div key={j} className="spread">
                  {taskNames[j]}
                  <b>
                    {work.tasks[j]?.name ?? msg('Unassigned')} {work.tasks[j]?.model}
                  </b>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
      <section className="panel stack">
        <h3>{msg('External calls')}</h3>
        {config && (
          <label className="check">
            <input type="checkbox" checked={daily} onChange={(e) => setDaily(e.target.checked)} />
            {msg('Daily limits per model and project')}
          </label>
        )}
        {config && daily && (
          <form
            data-draft
            className="stack quotas"
            onSubmit={(e) => {
              e.preventDefault()
              void save({
                op: 'daily',
                limits: external.map(({ provider, model }) => ({
                  provider,
                  model,
                  limit: Number(amount(provider, model)),
                })),
              }).catch((e) => fail(e.message))
            }}
          >
            <small>
              {msg(
                'Reset at 00:00 UTC. One batch counts as one attempt, including tests and failures. Unlisted models get zero.',
              )}
            </small>
            {external.map(({ provider, name, model }) => (
              <label className="quotaRow" key={provider + '|' + model}>
                <span>
                  {modelTitle(model)}
                  <small>{name}</small>
                </span>
                <input
                  type="number"
                  min={0}
                  max={1000000}
                  required
                  value={amount(provider, model)}
                  onChange={(e) => setLimits({ ...limits, [provider + '|' + model]: e.target.value })}
                />
              </label>
            ))}
            <div>
              <button className="btn" disabled={waiting}>
                {msg('Save daily limits')}
              </button>
            </div>
          </form>
        )}
        {config && !daily && (
          <form
            data-draft
            onSubmit={(e) => {
              e.preventDefault()
              void save({ op: 'budget', limit: Number(cap) }).catch((e) => fail(e.message))
            }}
          >
            <div className="limitForm">
              <label>
                {msg('Default cap per project')}{' '}
                <input
                  type="number"
                  value={cap}
                  required
                  onChange={(e) => setCap(e.target.value)}
                  min={0}
                  max={config.cap ?? 1000000}
                />
              </label>
              <button className="btn" disabled={waiting}>
                {msg('Save cap')}{' '}
              </button>
            </div>
            <small>
              {msg('0 disables external requests. Local models work without a limit.')}{' '}
              {config.cap !== null && ' ' + msg('Server cap MODEL_CALL_LIMIT —') + ' ' + config.cap + '.'}
            </small>
          </form>
        )}
        <Message error={error} />
        <h3>
          {msg('Project «')}
          {work.p.name}»
        </h3>
        <form
          data-draft
          onSubmit={(e) => {
            e.preventDefault()
            project({ limit: limit === '' ? null : Number(limit) })
          }}
        >
          <div className="limitForm">
            <label>
              {work.dailyLimits ? msg('Optional lifetime cap for this project') : msg('Project limit')}{' '}
              <input
                type="number"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                placeholder={msg('Use installation default')}
                min={0}
                max={work.available?.limit}
              />
            </label>
            <button className="btn" disabled={waiting}>
              {msg('Save limit')}{' '}
            </button>
          </div>
        </form>
        {counters.some((c) => c.quota.reset) ? (
          <div className="stack">
            {counters.map(({ task, quota }) => (
              <div className="dailyUsage" key={task.model + task.provider}>
                <div className="spread wrap">
                  <b>{modelTitle(task.model)}</b>
                  <span>
                    {msg('Remaining')} {quota.remaining} / {quota.limit}
                  </span>
                </div>
                <progress max={quota.limit || 1} value={quota.used} />
                <small>
                  {msg('Used')} {quota.used} · {msg('Next reset')} {when(quota.reset!)}{' '}
                  {msg('in your time zone')}
                </small>
              </div>
            ))}
            {counters[0].quota.lifetime !== null && (
              <small>
                {msg('Lifetime cap')} · {work.calls} / {counters[0].quota.lifetime}
              </small>
            )}
          </div>
        ) : work.dailyLimits ? (
          <small>{msg('Assign an external model to see its daily counter.')}</small>
        ) : (
          <small>
            {msg('Used')} {work.calls} {msg('of')} {work.models.limit}{' '}
            {msg('over the project lifetime. Every attempt counts, including tests and errors.')}{' '}
          </small>
        )}
        {policy.disabled.length > 0 && (
          <div className="spread wrap">
            <small>
              {msg('Previously disabled in the project ·')} {policy.disabled.join(', ')}
            </small>
            <button className="btn" disabled={waiting} onClick={() => project({ disabled: [] })}>
              {msg('Remove restrictions')}{' '}
            </button>
          </div>
        )}
        {work.tasks.decision?.provider === 'local' ? (
          <label className="check">
            <input
              type="checkbox"
              disabled={waiting}
              checked={policy.mcpCompare}
              onChange={(e) => project({ mcpCompare: e.target.checked })}
            />
            {msg('Allow local comparison over MCP for tokens with write access')}{' '}
          </label>
        ) : (
          <small>{msg('MCP comparison requires local MiniLM to be assigned.')}</small>
        )}
      </section>
      <details className="panel">
        <summary>
          {msg('Project request log ·')} {work.evaluations.length}
        </summary>
        {work.evaluations.map((e) => (
          <div className="modelHistory" key={e.id}>
            <b>
              {e.assignment ? taskNames[e.assignment.job] + ' · ' + e.assignment.provider : e.provider}
            </b>{' '}
            · {e.revision ? 'v' + e.revision : msg('connection test')} · {when(e.time)}
            <small>
              {e.assignment && modelTitle(e.assignment.model)}{' '}
              {e.assignment && e.assignment.effort !== 'auto' && ' · ' + levels[e.assignment.effort]} ·{' '}
              {
                (
                  {
                    ok: msg('Done'),
                    failed: msg('Error'),
                    pending: msg('Running'),
                    interrupted: msg('Interrupted'),
                  } as Record<string, string>
                )[e.status]
              }
            </small>
            {e.result && (
              <details>
                <summary>{msg('Result')}</summary>
                <p>{'label' in e.result ? e.result.label : e.result.text}</p>
              </details>
            )}
          </div>
        ))}
      </details>
    </div>
  )
}
