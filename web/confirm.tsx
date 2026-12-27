import { useState } from 'react'
import { startAuthentication } from '@simplewebauthn/browser'
import { Download } from 'lucide-react'
import { uid } from '../src/graph.ts'
import type { OwnerCommand } from '../src/manage.ts'
import { api, when, type Me, type Workspace } from './api.ts'
import { msg, type Message } from './i18n.ts'
import { Dialog } from './ui.tsx'
import './work.css'

const titles: Record<OwnerCommand['op'], Message> = {
  grantOwner: 'Make owner',
  versionSource: 'Running version',
  closeProject: 'Schedule deletion',
  archiveProject: 'Archive project',
  restoreProject: 'Restore project',
}
export type OwnerRequest = { cmd: OwnerCommand; text: string }

// What an owner confirms in person besides a release.
export function Confirmation({
  request: { cmd, text },
  project,
  me,
  close,
  done,
  settings,
}: {
  request: OwnerRequest
  project: string
  me: Me
  close: () => void
  done: () => void
  settings: () => void
}) {
  const [password, enter] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [intent] = useState(() => uid())
  const path = 'projects/' + project + '/manage'
  const needKey = !me.user?.passkey && !me.localPassword
  async function confirm() {
    setBusy(true)
    setError('')
    try {
      const proof = await api(path + '/confirm', { intent, cmd })
      const response = proof.options
        ? await startAuthentication({ optionsJSON: proof.options })
        : undefined
      await api(path, {
        intent,
        cmd,
        code: proof.code,
        response,
        password: response ? undefined : password,
      })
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
      title={msg(titles[cmd.op])}
    >
      <form
        className="orderForm"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && !needKey) void confirm()
        }}
      >
        <p>{text}</p>
        {needKey ? (
          <button type="button" className="btn" onClick={settings}>
            {msg('Register a passkey in Settings')}
          </button>
        ) : (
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
            {busy ? msg('Please wait…') : msg(titles[cmd.op])}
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
      project={work.p.id}
      request={{
        cmd: { op: 'grantOwner', user: member.user, member: member.name },
        text:
          member.name +
          '\n' +
          msg(
            'This person will approve releases and control access, just like you. Another owner can take this back later.',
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
  const [pending, ask] = useState<OwnerRequest>()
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
              'Released snapshots and draft revisions, without credentials and review decisions. The file may contain private business data.',
            )}
          </p>
          <p>
            {msg(
              'The file does not have discussions, tasks and earlier versions of released drafts. The new project says how many.',
            )}
            {work.size !== undefined && (
              <>
                {' '}
                {msg('The project now takes')} {(work.size / 2 ** 20).toFixed(1)} {msg('MB')}.{' '}
                {msg('The file is not larger than that.')}
              </>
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
                  'Archiving closes access for the team and revokes invites and MCP tokens. Download history first.',
                ),
              )
            }
          >
            {msg(titles.archiveProject)}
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
                state === 'closing'
                  ? msg(
                      'The deletion stops and the project returns to the archive. Its members get no access until you restore it from there.',
                    )
                  : msg(
                      'A restored project keeps its history. You must reconnect clients. External model calls start with a zero budget.',
                    ),
              )
            }
          >
            {msg(titles.restoreProject)}
          </button>
        </div>
      )}
      {state === 'archived' && (
        <details>
          <summary>{msg(titles.closeProject)}</summary>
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
            {msg(titles.closeProject)}
          </button>
        </details>
      )}
      {pending && (
        <Confirmation
          project={p.id}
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
