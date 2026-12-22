import { compatible, selections } from '../src/delivery/matching.ts'
import type { Engine } from '../src/delivery/plan.ts'
import { useEffect, useState } from 'react'
import { ClipboardList, Copy, Plus, Server, UserRoundCog } from 'lucide-react'
import type { AgentProfile, AgentRef, Control } from '../src/delivery/protocol.ts'
import type { Status } from '../src/delivery/control.ts'
import { when } from './api.ts'
import { msg, type Message } from './i18n.ts'
import './team.css'

type Request = { cmd: Control; text: string; after?: () => void }
type Props = { data: Status; ask: (v: Request) => void }
type Machine = Status['runners'][number]
type Version = Status['agents'][number]
const slug = '[a-z][a-z0-9_\\-]{0,62}'
const list = (s: string) => [...new Set(s.split(/[,\s]+/).filter(Boolean))]
const toggle = <T,>(values: T[], v: T) =>
  values.includes(v) ? values.filter((x) => x !== v) : [...values, v]
const same = (a: AgentRef, b: AgentRef) => a.key === b.key && a.revision === b.revision
export const describeRef = (a: AgentRef) => a.key + ' · v' + a.revision
const clients = {
  pi: 'Pi',
  claude: 'Claude Code',
  local: msg('Local rules and examples'),
  browser: msg('Browser check'),
  devops: 'DevOps',
}
const actions: Record<AgentProfile['operations'][number], Message> = {
  design: 'Prepare area brief',
  build: 'Build application',
  repository: 'Read selected repository files',
  verify: 'Browser tests',
  deploy: 'Deployment',
}
const modes = {
  off: 'Save specification only',
  manual: 'Review, then wait for my acceptance',
  automatic: 'Move checked tasks to Ready',
} as const
export function Backlog({ data, ask, owner, imported }: Props & { owner: boolean; imported: boolean }) {
  const { automation: a, backlog: b, candidate, plan } = data
  const policy = a.preparation ?? 'off'
  const [choice, set] = useState<keyof typeof modes>(policy)
  const canPrepare =
    owner &&
    !imported &&
    !data.run &&
    !!candidate &&
    (!a.cycle || ['stopped', 'live', 'verified'].includes(a.cycle.stage))
  const checked = b?.review?.state === 'checked'
  return (
    <section className="stack callout teamPanel">
      <div className="spread">
        <h2 className="flow">
          <ClipboardList />
          {msg('Release backlog')}
        </h2>
        {b && (
          <b>
            R{b.release} · v{b.revision}
          </b>
        )}
      </div>
      {b && (
        <div className="spread teamRow">
          <div>
            <b>
              {plan?.tasks.length ?? 0} · {b.ready ? msg('Ready to start') : msg('New tasks')}
            </b>
            <small>
              {checked
                ? msg('Review complete')
                : b.review
                  ? msg('Review stopped')
                  : msg('Independent check pending')}{' '}
              {b.reviewedAt && ' · ' + when(b.reviewedAt)} {b.ready && ' · ' + b.ready.by}
            </small>
          </div>
          {!b.ready && checked && owner && b.plan && data.planReview.state === 'checked' && (
            <button
              className="btn primary"
              onClick={() =>
                ask({
                  cmd: { op: 'acceptBacklog', revision: b.revision, plan: b.plan! },
                  text:
                    'R' +
                    b.release +
                    ' · v' +
                    b.revision +
                    ' · ' +
                    plan?.tasks.length +
                    ' · ' +
                    msg('Ready to start') +
                    '\n' +
                    b.plan,
                })
              }
            >
              {msg('Accept reviewed tasks')}
            </button>
          )}
        </div>
      )}
      {owner && !a.enabled && (
        <>
          <div className="flow wrap teamChoice">
            <label>
              {msg('After each release')}
              <select value={choice} onChange={(e) => set(e.target.value as typeof choice)}>
                {(Object.keys(modes) as (keyof typeof modes)[]).map((k) => (
                  <option key={k} value={k}>
                    {msg(modes[k])}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="btn"
              disabled={choice === policy}
              onClick={() =>
                ask({
                  cmd: { op: 'backlogPolicy', mode: choice, revision: a.revision },
                  text:
                    msg(modes[choice]) +
                    '\n' +
                    msg('No machines are required. This setting grants no permission to run tasks.'),
                })
              }
            >
              {msg('Set backlog policy')}
            </button>
          </div>
          <small>
            {msg('No machines are required. This setting grants no permission to run tasks.')}
          </small>
        </>
      )}
      {canPrepare && (
        <div>
          <button
            className="btn"
            onClick={() =>
              ask({
                cmd: { op: 'prepareBacklog', revision: b?.revision ?? 0, candidate },
                text:
                  msg(
                    'The owner will review the backlog after a separate check. No runners will start.',
                  ) +
                  '\n' +
                  candidate,
              })
            }
          >
            {b ? msg('Prepare a new revision') : msg('Prepare backlog')}
          </button>
        </div>
      )}
      {b && b.history.length > 1 && (
        <details>
          <summary>{msg('Backlog history')}</summary>
          {b.history.map((h) => (
            <p key={h.release + '-' + h.revision}>
              R{h.release} · v{h.revision} · {when(h.created)} ·{' '}
              {h.ready ? msg('Ready to start') : msg('New tasks')}
            </p>
          ))}
        </details>
      )}
    </section>
  )
}

function hex(bytes: Uint8Array) {
  return [...bytes].map((n) => n.toString(16).padStart(2, '0')).join('')
}
export function Invitation({ data, ask, project }: Props & { project: string }) {
  const [name, setName] = useState('local-dev-runner')
  const [tags, setTags] = useState('dev')
  const [shown, reveal] = useState<{ key: string; value: string; expires: number }>()
  const [client, setClient] = useState('pi')
  const url = location.origin + '/?project=' + project
  useEffect(() => {
    if (!shown) return
    const timer = setTimeout(() => reveal(undefined), Math.max(0, shown.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [shown])
  async function invite() {
    const secret = hex(crypto.getRandomValues(new Uint8Array(32)))
    const digest = hex(
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))),
    )
    const key = name
    ask({
      cmd: { op: 'inviteRunner', slug: key, tags: list(tags), digest },
      text: [
        key,
        tags,
        msg(
          'Invitation valid for ten minutes. Verify the fingerprint and enter the pairing code before admission.',
        ),
      ].join('\n'),
      after: () => reveal({ key, value: key + '.' + secret, expires: Date.now() + 600000 }),
    })
  }
  return (
    <section className="callout stack teamPanel">
      <h2 className="flow">
        <Server />
        {msg('Invite runner')}
      </h2>
      {shown ? (
        <div className="stack teamSecret">
          <b>
            {msg('One-time invitation')} · {shown.key}
          </b>
          <small>
            {msg(
              'Paste it at the hidden prompt on the runner machine. It cannot be shown again after closing.',
            )}
          </small>
          <code>{shown.value}</code>
          <div className="flow wrap">
            <button className="btn" onClick={() => void navigator.clipboard.writeText(shown.value)}>
              <Copy />
              {msg('Copy invitation')}
            </button>
            <button className="subtle" onClick={() => reveal(undefined)}>
              {msg('Hide invitation')}
            </button>
          </div>
          <p>
            {msg(
              'From the repository on Linux, start an offline example runner in a separate Docker container.',
            )}
          </p>
          <code>
            ./runner/install.sh '{url}' {shown.key}
          </code>
          <details>
            <summary>{msg('Other clients')}</summary>
            <label>
              {msg('Choose a client on its trusted host. Use the same project URL.')}
              <select value={client} onChange={(e) => setClient(e.target.value)}>
                {Object.entries(clients).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <code>
              {'read -rs BAAG_RUNNER_TOKEN\nBAAG_RUNNER_TOKEN="$BAAG_RUNNER_TOKEN" npm run runner -- ' +
                client +
                " '" +
                url +
                "' " +
                shown.key +
                '\nunset BAAG_RUNNER_TOKEN'}
            </code>
          </details>
        </div>
      ) : (
        <form
          className="flow wrap teamChoice"
          onSubmit={(e) => {
            e.preventDefault()
            void invite()
          }}
        >
          <label>
            {msg('Runner key')}
            <input value={name} required pattern={slug} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            {msg('Tags (comma separated)')}
            <input value={tags} maxLength={180} onChange={(e) => setTags(e.target.value)} />
          </label>
          <button
            className="btn primary"
            disabled={
              data.invitations.some((i) => i.slug === name) ||
              data.runners.some((r) => r.name === name && r.phase !== 'revoked')
            }
          >
            <Plus />
            {msg('Invite runner')}
          </button>
        </form>
      )}
      <small>
        {msg(
          'Invitation valid for ten minutes. Verify the fingerprint and enter the pairing code before admission.',
        )}
      </small>
      {data.invitations.map((i) => (
        <div className="spread teamRow" key={i.digest}>
          <span>
            {i.slug} · {i.tags.join(', ')} · {when(i.expires)}
          </span>
          <button
            className="subtle"
            onClick={() =>
              ask({
                cmd: { op: 'cancelInvitation', slug: i.slug, digest: i.digest },
                text: i.slug,
                after: () => reveal(undefined),
              })
            }
          >
            {msg('Cancel invitation')}
          </button>
        </div>
      ))}
    </section>
  )
}

function blank(client: AgentProfile['client'] = 'pi'): AgentProfile {
  const operations: AgentProfile['operations'] =
    client === 'browser' ? ['verify'] : client === 'devops' ? ['deploy'] : ['design', 'build']
  return {
    key: '',
    label: '',
    client,
    priority: 10,
    parallel: 1,
    areas: [],
    instructions: '',
    tags: [],
    machines: [],
    operations,
    skills: [],
  }
}
function matches(a: AgentProfile, r: Machine) {
  return r.phase === 'ready' && compatible(a, r)
}
function detail(a: AgentProfile, data: Status) {
  return [
    a.label + ' · ' + clients[a.client],
    a.model,
    a.tags.join(', '),
    a.account && msg('Host account') + ' · ' + a.account,
    ...(a.installed ?? []).map((x) => x.key + ' @ ' + x.version + ' · ' + x.digest),
    a.parallel && msg('Concurrent tasks') + ' · ' + a.parallel,
    a.operations.map((op) => msg(actions[op])).join(', '),
    a.areas.join(', '),
    ...a.machines.map(
      (id) => (data.runners.find((r) => r.id === id)?.name ?? '') + ' · ' + id.slice(0, 12),
    ),
    a.instructions,
    ...a.skills.map((s) => s.key + ' @ ' + s.version + '\n' + s.body),
  ]
    .filter(Boolean)
    .join('\n')
}
function Edit({ data, ask, version, close }: Props & { version?: Version; close: () => void }) {
  const [a, update] = useState<AgentProfile>(() => {
    if (!version) return blank()
    const { revision, revoked, ...profile } = version
    return profile
  })
  const [tags, setTags] = useState(a.tags.join(', '))
  const [areas, setAreas] = useState(a.areas.join(', '))
  const coding = a.client === 'pi' || a.client === 'claude'
  const clientsForRole = data.runners.filter((r) => r.harness === a.client && r.phase === 'ready')
  const accounts = [...new Set([a.account, ...clientsForRole.map((r) => r.account)].filter(Boolean))]
  const identity = (skill: NonNullable<AgentProfile['installed']>[number]) =>
    [skill.key, skill.version, skill.digest].join('@')
  const choices = [
    ...new Map(
      [...(a.installed ?? []), ...clientsForRole.flatMap((r) => r.installed ?? [])].map((s) => [
        identity(s),
        s,
      ]),
    ).values(),
  ]
  const candidates = data.runners.filter((r) => matches(a, r))
  const patch = (s: Partial<AgentProfile>) => update({ ...a, ...s })
  const editSkill = (i: number, values: Partial<AgentProfile['skills'][number]>) =>
    patch({ skills: a.skills.map((s, k) => (i === k ? { ...s, ...values } : s)) })
  const revision = version?.revision ?? 0
  const ops: AgentProfile['operations'] =
    a.client === 'browser'
      ? ['verify']
      : a.client === 'devops'
        ? ['deploy']
        : ['design', 'build', 'repository']
  const valid =
    (!a.areas.length || (a.operations.includes('design') && !a.operations.includes('build'))) &&
    a.operations.some((op) => op !== 'repository') &&
    a.machines.every((id) => candidates.some((r) => r.id === id)) &&
    (version || !data.agents.some((x) => x.key === a.key))
  const text =
    describeRef({ key: a.key, revision: revision + 1 }) +
    '\n' +
    detail(a, data) +
    '\n' +
    msg('No running work will adopt this version automatically.')
  return (
    <form
      className="stack editAgent"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid) ask({ cmd: { op: 'saveAgent', revision, profile: a }, text, after: close })
      }}
    >
      <div className="teamGrid">
        <label>
          {msg('Agent key')}
          <input
            required
            disabled={!!version}
            pattern={slug}
            placeholder="developer"
            value={a.key}
            onChange={(e) => patch({ key: e.target.value })}
          />
        </label>
        <label>
          {msg('Display name')}
          <input
            required
            value={a.label}
            maxLength={90}
            placeholder="Developer"
            onChange={(e) => patch({ label: e.target.value })}
          />
        </label>
        <label>
          {msg('Runner client')}
          <select
            value={a.client}
            onChange={(e) => {
              const next = blank(e.target.value as AgentProfile['client'])
              update({ ...next, key: a.key, label: a.label, priority: a.priority, tags: a.tags })
              setAreas('')
            }}
          >
            {Object.entries(clients).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          {msg('Priority (1 first)')}
          <input
            required
            type="number"
            min="1"
            max="100"
            value={a.priority || ''}
            onChange={(e) => patch({ priority: Number(e.target.value) })}
          />
        </label>
        <label>
          {msg('Concurrent tasks')}
          <input
            min={1}
            max={32}
            required
            type="number"
            value={a.parallel ?? ''}
            onChange={(e) => patch({ parallel: Number(e.target.value) })}
          />
        </label>
        <label>
          {msg('Host account')}
          <select
            value={a.account ?? ''}
            onChange={(e) => patch({ account: e.target.value || undefined, machines: [] })}
          >
            <option value="">{msg('Default host access')}</option>
            {accounts.map((account) => (
              <option key={account}>{account}</option>
            ))}
          </select>
        </label>
        <label>
          {msg('Required tags')}
          <input
            value={tags}
            maxLength={180}
            onChange={(e) => {
              setTags(e.target.value)
              patch({ tags: list(e.target.value) })
            }}
          />
        </label>
        {coding && (
          <label>
            {msg('Machine model (optional)')}
            <input
              maxLength={90}
              value={a.model ?? ''}
              onChange={(e) => patch({ model: e.target.value || undefined })}
            />
          </label>
        )}
      </div>
      <b>{msg('Allowed operations')}</b>
      <div className="flow wrap">
        {ops.map((op) => (
          <label key={op} className="flow">
            <input
              type="checkbox"
              checked={a.operations.includes(op)}
              onChange={() => patch({ operations: toggle(a.operations, op) })}
            />
            {msg(actions[op])}
          </label>
        ))}
      </div>
      {a.operations.includes('design') && (
        <label>
          {msg('Limit area briefs to item IDs')}
          <input
            value={areas}
            placeholder="S1, S2"
            onChange={(e) => {
              setAreas(e.target.value)
              patch({ areas: list(e.target.value) })
            }}
          />
        </label>
      )}
      {!!a.areas.length && a.operations.includes('build') && (
        <small>
          {msg('For a specific area, allow preparation only and assign the build to another agent.')}
        </small>
      )}
      {coding && choices.length > 0 && (
        <div className="stack">
          <b>{msg('Skills offered by the host')}</b>
          <small>{msg('Confirm the version and digest with the operator before granting access.')}</small>
          {choices.map((s) => {
            const pinned = a.installed ?? []
            const selected = pinned.some((x) => identity(x) === identity(s))
            return (
              <label key={identity(s)} className="flow">
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={() => {
                    const rest = pinned.filter((x) => x.key !== s.key)
                    const installed = selected ? rest : [...rest, s]
                    patch({ installed: installed.length ? installed : undefined })
                  }}
                />
                <span>
                  {s.key} @ {s.version}
                  <small>{s.digest}</small>
                </span>
              </label>
            )
          })}
        </div>
      )}
      <b>{msg('Eligible machines')}</b>
      <small>{msg('Select the exact identities this version may use. Tags narrow that list.')}</small>
      {!candidates.length && (
        <p className="notice">{msg('Admit a compatible machine to assign this profile.')}</p>
      )}
      {[...new Set([...candidates.map((r) => r.id), ...a.machines])].map((id) => {
        const r = candidates.find((x) => x.id === id)
        return (
          <label key={id} className="flow">
            <input
              type="checkbox"
              checked={a.machines.includes(id)}
              onChange={() => patch({ machines: toggle(a.machines, id) })}
            />
            {r?.name ?? '×'} · {r?.tags?.join(', ')} {r?.model} · {id.slice(0, 12)}
          </label>
        )
      })}
      {coding && (
        <>
          <small>
            {msg(
              'Keep secrets on the trusted host. Instructions and skills may reach the coding provider.',
            )}
          </small>
          <label>
            {msg('Agent instructions')}
            <textarea
              rows={4}
              maxLength={4000}
              value={a.instructions}
              onChange={(e) => patch({ instructions: e.target.value })}
            />
          </label>
          {a.skills.map((s, i) => (
            <div className="stack teamRow" key={i}>
              <div className="teamGrid">
                <label>
                  {msg('Skill key')}
                  <input
                    required
                    pattern={slug}
                    value={s.key}
                    onChange={(e) => editSkill(i, { key: e.target.value })}
                  />
                </label>
                <label>
                  {msg('Skill version')}
                  <input
                    required
                    maxLength={90}
                    value={s.version}
                    onChange={(e) => editSkill(i, { version: e.target.value })}
                  />
                </label>
              </div>
              <label>
                {msg('Skill instructions')}
                <textarea
                  required
                  maxLength={4000}
                  rows={3}
                  value={s.body}
                  onChange={(e) => editSkill(i, { body: e.target.value })}
                />
              </label>
              <button
                type="button"
                className="subtle"
                onClick={() => patch({ skills: a.skills.filter((_, k) => k !== i) })}
              >
                {msg('Remove skill')}
              </button>
            </div>
          ))}
          {a.skills.length < 8 && (
            <div>
              <button
                type="button"
                className="subtle"
                onClick={() => patch({ skills: [...a.skills, { key: '', version: '1', body: '' }] })}
              >
                <Plus />
                {msg('Add skill')}
              </button>
            </div>
          )}
        </>
      )}
      <div className="flow wrap">
        <button className="btn primary" disabled={!valid}>
          {msg('Save agent version')} · v{revision + 1}
        </button>
        <button type="button" className="subtle" onClick={close}>
          {msg('Cancel')}
        </button>
      </div>
    </form>
  )
}

export function Agents({ data, ask }: Props) {
  const [editing, set] = useState<Version | null | undefined>()
  return (
    <section className="stack callout teamPanel">
      <div className="spread">
        <h2 className="flow">
          <UserRoundCog />
          {msg('Versioned execution agents')}
        </h2>
        {editing === undefined && (
          <button className="btn" onClick={() => set(null)}>
            <Plus />
            {msg('Create agent')}
          </button>
        )}
      </div>
      <small>
        {msg('Choose the version, then review its permissions and recipients before launch.')}
      </small>
      {editing !== undefined && (
        <Edit version={editing ?? undefined} close={() => set(undefined)} data={data} ask={ask} />
      )}
      {data.agents.map((v, i) => {
        const agent = { key: v.key, revision: v.revision }
        const latest = data.agents[i - 1]?.key !== v.key
        return (
          <details key={describeRef(v)} className="teamRow">
            <summary>
              {v.label} · {describeRef(v)} · {clients[v.client]}{' '}
              {v.revoked !== null && ' · ' + msg('Revoked')}
            </summary>
            <p className="teamText">{detail(v, data)}</p>
            <div className="flow wrap">
              {latest && editing === undefined && (
                <button className="btn" onClick={() => set(v)}>
                  {msg('Edit as new version')}
                </button>
              )}
              {v.revoked === null && (
                <button
                  className="subtle"
                  onClick={() =>
                    ask({
                      cmd: { op: 'revokeAgent', agent },
                      text:
                        describeRef(v) +
                        '\n' +
                        msg(
                          'Revocation interrupts active work with this version. Existing results remain in history.',
                        ),
                    })
                  }
                >
                  {msg('Revoke agent version')}
                </button>
              )}
            </div>
          </details>
        )
      })}
    </section>
  )
}
export function covered(data: Status, machines: Machine[], refs: AgentRef[]) {
  if (!refs.length) return !machines.some((r) => r.tags)
  const profiles = data.agents.filter((a) => a.revoked === null && refs.some((x) => same(x, a)))
  if (profiles.length !== refs.length) return false
  const allowed = (r: Machine) => profiles.filter((a) => matches(a, r) && a.machines.includes(r.id))
  const builders = machines.filter((r) => !['devops', 'browser'].includes(r.harness))
  return (
    machines.every((r) => allowed(r).length > 0) &&
    machines.some((r) => r.harness === 'browser') &&
    builders.some((r) => allowed(r).some((a) => a.operations.includes('design'))) &&
    builders.some((r) => allowed(r).some((a) => a.operations.includes('build') && !a.areas.length))
  )
}
export function previewAssignments(data: Status, machines: Machine[], refs: AgentRef[]) {
  const engine = machines.find((r) => r.harness !== 'browser' && r.harness !== 'devops')?.harness as
    Engine | undefined
  if (!refs.length || !engine || !data.plan) return []
  const agents = data.agents
    .filter((a) => a.revoked === null && refs.some((x) => same(a, x)))
    .map((profile) => ({ profile, ref: { key: profile.key, revision: profile.revision } }))
  return selections(
    data.plan.tasks,
    engine,
    agents,
    machines,
    data.jobs?.map((j) => (j.digest ? j.agent : undefined)),
  )
}
export function AgentSelection({
  preview = false,
  data,
  machines,
  refs,
  set,
}: {
  data: Status
  preview?: boolean
  machines: Machine[]
  refs: AgentRef[]
  set: (v: AgentRef[]) => void
}) {
  if (!data.agents.length && !machines.some((r) => r.tags)) return null
  const picks = preview ? previewAssignments(data, machines, refs) : []
  return (
    <div className="stack teamRow">
      <b>{msg('Agent versions')}</b>
      <small>{msg('Choose agent versions for the selected machines. Every role needs coverage.')}</small>
      {data.agents
        .filter((a) => a.revoked === null || refs.some((r) => same(a, r)))
        .map((a) => {
          const selected = refs.some((x) => same(x, a))
          const eligible = machines.filter((r) => a.machines.includes(r.id) && matches(a, r))
          return (
            <div key={describeRef(a)}>
              <label className="flow">
                <input
                  type="checkbox"
                  checked={selected}
                  disabled={!selected && (!eligible.length || a.revoked !== null)}
                  onChange={() => {
                    const other = refs.filter((x) => x.key !== a.key)
                    set(selected ? other : [...other, { key: a.key, revision: a.revision }])
                  }}
                />
                {describeRef(a)} · {clients[a.client]} · {eligible.map((r) => r.name).join(', ') || '—'}
              </label>
              {selected && (
                <details>
                  <summary>{msg('Allowed operations')}</summary>
                  <p className="teamText">{detail(a, data)}</p>
                </details>
              )}
            </div>
          )
        })}
      {picks.length > 0 && (
        <details>
          <summary>{msg('Assignment preview')}</summary>
          {picks.map((p, i) => (
            <p key={i}>
              {data.plan!.tasks[i].area ?? msg(actions[data.plan!.tasks[i].phase])} ·{' '}
              {p ? describeRef(p) : msg('No profile selected')}
            </p>
          ))}
        </details>
      )}
      {(!covered(data, machines, refs) || picks.some((p) => !p)) && (
        <p className="notice warning">{msg('Selected roles lack an approved agent or machine.')}</p>
      )}
    </div>
  )
}
