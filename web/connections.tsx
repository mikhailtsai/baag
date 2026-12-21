import { msg } from './i18n.ts'
import { useState } from 'react'
import {
  ArrowRight,
  BrainCircuit,
  Cable,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Server,
  ShieldCheck,
  Unplug,
} from 'lucide-react'
import { api, when } from './api.ts'
import { Models } from './models.tsx'
import { type Common } from './settings.tsx'
import './connections.css'

const tabs = [
  [msg('MCP agent'), Cable],
  [msg('Models'), BrainCircuit],
  [msg('Runners'), Server],
] as const
const clients = ['Codex', 'Claude Code', 'OpenCode', msg('Other client')] as const
type Client = (typeof clients)[number]
export function connectionConfig(origin: string, client: Client) {
  const url = origin + '/mcp'
  if (client === 'Codex')
    return '[mcp_servers.baag]\nurl = "' + url + '"\nbearer_token_env_var = "BAAG_MCP_TOKEN"'
  if (client === msg('Other client'))
    return 'Streamable HTTP\n' + url + '\n' + msg('Authorization: Bearer <token>')
  const data =
    client === 'Claude Code'
      ? {
          mcpServers: {
            baag: { type: 'http', url, headers: { Authorization: 'Bearer ${BAAG_MCP_TOKEN}' } },
          },
        }
      : {
          mcp: {
            baag: {
              type: 'remote',
              url,
              oauth: false,
              headers: { Authorization: 'Bearer {env:BAAG_MCP_TOKEN}' },
            },
          },
        }
  return JSON.stringify(data, null, 2)
}

function Clip({ value, label = msg('Copy') }: { value: string; label?: string }) {
  const [state, update] = useState('')
  return (
    <button
      type="button"
      className="subtle"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          update(msg('Copied'))
        } catch {
          update(msg('Select manually'))
        }
        setTimeout(() => update(''), 2000)
      }}
    >
      {state === msg('Copied') ? <Check /> : <Copy />}
      {state || label}
    </button>
  )
}
function Snippet({ value, title }: { value: string; title: string }) {
  return (
    <div className="snippet">
      <div className="spread">
        <small>{title}</small>
        <Clip key={value} value={value} />
      </div>
      <pre>{value}</pre>
    </div>
  )
}
export function SetupIntro({
  first,
  logged,
  start,
}: {
  first: boolean
  logged: boolean
  start: () => void
}) {
  return (
    <section className="panel stack connectIntro">
      <Cable />
      <h2>{msg('Start with your agent')}</h2>
      <p>
        {msg(
          'BAAG is running on this computer. Connect your preferred client to edit the specification in chat. All you need is the editor and an MCP client.',
        )}{' '}
      </p>
      <ol>
        <li>{msg('Open a project or start from scratch.')}</li>
        <li>{msg('Choose permissions and configure the client.')}</li>
        <li>{msg('Ask your agent to prepare a candidate and send a link.')}</li>
      </ol>
      <div>
        <button className="btn primary" onClick={start}>
          {first
            ? msg('Create a project for an agent')
            : logged
              ? msg('Go to project')
              : msg('Sign in to the project')}
          <ArrowRight />
        </button>
      </div>
      <small>
        {msg(
          'Only the owner can approve a release on the website. MCP works without server models or runners.',
        )}{' '}
      </small>
    </section>
  )
}

function Mcp({ me, work, busy, run, reload }: Common) {
  const [client, select] = useState<Client>('Codex')
  const [scope, allow] = useState(work.role === 'viewer' ? 'read' : 'write')
  const [token, setToken] = useState('')
  const [show, visible] = useState(false)
  const [revoke, confirm] = useState('')
  const own = work.keys.filter((k) => k.user === me.user?.id)
  const connected = own.filter((k) => k.lastUsed).sort((a, b) => b.lastUsed! - a.lastUsed!)[0]
  const path = 'projects/' + work.p.id + '/connect'
  const next = msg(
    'Open my BAAG project via MCP. Call versions and tell me the project name, connection permissions, and current release. Pass initialDraft to read_spec if present. If a release exists, call read_spec with limit 20. Summarize the project. Make no changes yet.',
  )
  const task = msg(
    'Help me describe the product. Clarify the idea and scope first. Use versions to choose initialDraft before the first release or create a branch from the current release. Ask me to choose if there are several drafts. Preserve other edits. Check your work with review. Explain open questions and consequences. Build a candidate and send me the decision link.',
  )
  const file =
    client === 'Codex'
      ? '~/.codex/config.toml'
      : client === 'Claude Code'
        ? '.mcp.json'
        : client === 'OpenCode'
          ? 'opencode.json'
          : msg('Transport settings')
  return (
    <>
      <div className="connectionStatus">
        {connected ? <CheckCircle2 /> : <Cable />}
        <div>
          <b>
            {connected
              ? msg('Client connected')
              : own.length
                ? msg('Waiting for the first tool call')
                : msg('Connect your agent')}
          </b>
          <small>
            {connected
              ? connected.label + ' ' + msg('· last call') + ' ' + when(connected.lastUsed!)
              : msg('Edit in chat and approve on the website. No BAAG models required.')}
          </small>
        </div>
        <button className="btn" disabled={busy} onClick={() => run(reload)}>
          {msg('Refresh status')}{' '}
        </button>
      </div>
      <section className="panel stack wiring">
        <h3>
          <span>1</span> {msg('Choose client and access')}{' '}
        </h3>
        <div className="grid2">
          <label>
            {msg('Application')}{' '}
            <select
              disabled={!!token}
              value={client}
              onChange={(e) => {
                select(e.target.value as Client)
              }}
            >
              {clients.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label>
            {msg('MCP permissions')}{' '}
            <select disabled={!!token} value={scope} onChange={(e) => allow(e.target.value)}>
              {work.role !== 'viewer' && <option value="write">{msg('Prepare changes')}</option>}
              <option value="read">{msg('Read only')}</option>
            </select>
          </label>
        </div>
        <p>
          {scope === 'write'
            ? msg(
                'The agent can read the project, edit branches, ask questions, and assemble candidates.',
              )
            : msg('The agent can read the project, including drafts and questions.')}{' '}
          {msg(
            'Access lasts 30 days for one project. It excludes personal decisions, spending, and settings.',
          )}{' '}
        </p>
        {token ? (
          <div className="callout stack">
            <strong>{msg('Save the token now')}</strong>
            <small>
              {msg('You cannot view it again. Keep it out of chat, project files, and Git.')}{' '}
            </small>
            {show && <code className="oneTime">{token}</code>}
            <div className="flow wrap">
              <Clip value={token} label={msg('Copy token')} />
              <button className="btn" onClick={() => visible(!show)}>
                {show ? msg('Hide') : msg('Show token')}
              </button>
              <button
                className="btn"
                onClick={() => {
                  setToken('')
                  visible(false)
                }}
              >
                {msg('I saved the token')}{' '}
              </button>
            </div>
          </div>
        ) : (
          <div>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const result = await api(path, { op: 'key', label: client, scope })
                  setToken(result.token)
                  visible(false)
                  await reload()
                })
              }
            >
              <KeyRound />
              {msg('Create token')}{' '}
            </button>
          </div>
        )}
      </section>
      <section className="panel stack wiring">
        <h3>
          <span>2</span> {msg('Connect')} {client === msg('Other client') ? msg('client') : client}
        </h3>
        <p>
          {client !== msg('Other client') ? (
            <>
              {msg('Set')} <b>BAAG_MCP_TOKEN</b>{' '}
              {msg(
                'in the client process environment. Add this block to your configuration and restart the client.',
              )}{' '}
            </>
          ) : (
            msg('Select Streamable HTTP. Save the header value in the client’s secret store.')
          )}
        </p>
        <Snippet title={file} value={connectionConfig(me.origin, client)} />
        {client === 'Codex' && (
          <details>
            <summary>{msg('Add with Codex CLI')}</summary>
            <p>
              {msg(
                'If baag is available as a name, run this command to configure the client. The token stays in the environment variable.',
              )}{' '}
            </p>
            <Snippet
              title={msg('On the Codex machine')}
              value={
                'codex mcp add baag --url ' + me.origin + '/mcp --bearer-token-env-var BAAG_MCP_TOKEN'
              }
            />
          </details>
        )}
        <details>
          <summary>{msg('How to set the variable in Bash')}</summary>
          <p>
            {msg(
              'Run this on the current machine. Paste the token at the hidden prompt and press Enter. Start the client from this terminal. A desktop app may use a different environment.',
            )}{' '}
          </p>
          <Snippet
            title={msg('Current session only')}
            value={'read -rsp "BAAG MCP token: " BAAG_MCP_TOKEN && export BAAG_MCP_TOKEN'}
          />
        </details>
        <small>
          {msg('The client needs access to')} {me.origin}{' '}
          {msg(
            'on this machine. In a remote environment or a different container, localhost points elsewhere.',
          )}{' '}
        </small>
      </section>
      <section className="panel stack wiring">
        <h3>
          <span>3</span> {msg('Test the connection from chat')}{' '}
        </h3>
        <Snippet value={next} title={msg('First message for the agent')} />
        <p>
          {msg(
            'Verify project name and access. Return here and refresh the status. The tool call appears next to the token.',
          )}{' '}
        </p>
        {work.role !== 'viewer' && (
          <details>
            <summary>{msg('Request your first change')}</summary>
            <Snippet title={msg('For tokens with write access')} value={task} />
          </details>
        )}
      </section>
      <section className="panel stack">
        <h3>
          {work.role === 'owner' ? msg('Project connections') : msg('My connections')} ·{' '}
          {work.keys.length}
        </h3>
        {!work.keys.length && <small>{msg('No active tokens yet.')}</small>}
        {work.keys.map((k) => (
          <div key={k.id} className="tokenRow">
            <div>
              <b>{k.label}</b> · {work.members.find((m) => m.user === k.user)?.name} ·{' '}
              {k.scope === 'read' ? msg('read') : msg('write')}
              <small>
                {k.id} {msg('· expires')} {when(k.expires)}
              </small>
              <small>
                {k.lastUsed ? msg('Last call') + ' ' + when(k.lastUsed) : msg('No calls yet')}
              </small>
            </div>
            {revoke === k.id ? (
              <div className="flow wrap">
                <button className="btn" onClick={() => confirm('')}>
                  {msg('Cancel')}{' '}
                </button>
                <button
                  className="btn red"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api(path, { op: 'revoke', key: k.id })
                      confirm('')
                      setToken('')
                      visible(false)
                      await reload()
                    })
                  }
                >
                  {msg('Disconnect')}{' '}
                </button>
              </div>
            ) : (
              <button className="subtle" onClick={() => confirm(k.id)}>
                <Unplug />
                {msg('Revoke')}{' '}
              </button>
            )}
          </div>
        ))}
      </section>
    </>
  )
}

export function Connections(props: Common & { settings: () => void }) {
  const [tab, pick] = useState(() =>
    props.work.role === 'owner' && new URLSearchParams(location.search).get('setup') === 'models' ? 1 : 0,
  )
  const owner = props.work.role === 'owner'
  return (
    <>
      <div className="connectTabs">
        {tabs.map(
          ([title, Icon], i) =>
            (!i || owner) && (
              <button
                key={i}
                aria-pressed={tab === i}
                onClick={() => {
                  pick(i)
                  const u = new URL(location.href)
                  u.searchParams.set('setup', i === 1 ? 'models' : 'mcp')
                  history.replaceState(null, '', u)
                }}
              >
                <Icon />
                {title}
              </button>
            ),
        )}
      </div>
      {(!tab || !owner) && <Mcp {...props} />}
      {owner && tab === 1 && <Models {...props} key={props.work.policy?.revision} />}
      {owner && tab === 2 && (
        <section className="panel stack">
          <div className="spread wrap">
            <h3>{msg('Task runners')}</h3>
            <span className="pill">{msg('In development')}</span>
          </div>
          <p>
            {msg(
              'This installation only releases specifications. Connecting machines, transferring keys, and running tasks are unavailable.',
            )}{' '}
          </p>
          <p>
            {msg(
              'The owner will link a machine to the project, verify its capabilities, and restrict environments. The orchestrator will show unmet requirements before assigning work.',
            )}{' '}
          </p>
          <div className="flow wrap">
            <a href="/?example=baag#item=W15" target="_blank" rel="noreferrer">
              {msg('Connect machine')} <ExternalLink size={14} />
            </a>
            <a href="/?example=baag#item=F3" target="_blank" rel="noreferrer">
              {msg('Verify capabilities')} <ExternalLink size={14} />
            </a>
          </div>
        </section>
      )}
      {owner && (
        <div className="connectionStatus">
          <ShieldCheck />
          <div>
            <b>{msg('Personal confirmation')}</b>
            <small>
              {props.me.user?.passkey
                ? msg('Passkey linked.')
                : props.me.localPassword
                  ? msg('Password test mode.')
                  : msg('Link a passkey to release. Drafts are available now.')}
            </small>
          </div>
          <button className="btn" onClick={props.settings}>
            {msg('Configure')} <ArrowRight />
          </button>
        </div>
      )}
    </>
  )
}
