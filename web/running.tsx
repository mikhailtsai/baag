import { useEffect, useState } from 'react'
import { msg, type Message } from './i18n.ts'
import { when } from './api.ts'
import type { runningVersion } from '../src/version.ts'
import type { OwnerRequest } from './confirm.tsx'

type Reading = ReturnType<typeof runningVersion>
const states: Record<Reading['state'], Message> = {
  unset: 'No version address',
  waiting: 'Waiting for the first reading',
  running: 'Reported by the project',
  unknown: 'Running version unknown',
}
const describe = (seen: NonNullable<Reading['seen']>) =>
  [seen.release && 'R' + seen.release, seen.version].filter(Boolean).join(' · ')

// The project's own statement about what runs. It is never shown as a check.
export function Running({
  running,
  owner,
  ask,
}: {
  running: Reading
  owner: boolean
  ask: (request: OwnerRequest) => void
}) {
  const { state, seen, current, revision } = running
  // What somebody types here stays, also if another owner changes the address meanwhile.
  const [typed, type] = useState<string>()
  const address = typed ?? running.url ?? ''
  const url = address.trim()
  useEffect(() => {
    if (typed?.trim() === running.url) type(undefined)
  }, [running.url])
  const set = (value: string | null) =>
    ask({
      cmd: { op: 'versionSource', revision, url: value },
      text: value
        ? value +
          '\n\n' +
          msg('BAAG reads this address about once a minute. It never writes there and sends no key.')
        : msg('The running version will be unknown. The progress of the release stays unchanged.'),
    })
  return (
    <section className="panel stack running">
      <div className="spread">
        <h2>{msg('Running version')}</h2>
        <span className={'pill ' + (current ? 'ready' : '')}>{msg(states[state])}</span>
      </div>
      {seen && (
        <p>
          <strong>{describe(seen)}</strong>{' '}
          <small>
            {state === 'running' ? msg('Read at') : msg('Last read at')} {when(seen.time)}
          </small>
        </p>
      )}
      {current === true && <p>{msg('The current release is running.')}</p>}
      {current === false && <p>{msg('Another release is running, not the current one.')}</p>}
      {running.failed && state !== 'unset' && (
        <p className="notice warning">
          {msg('The last reading failed. Check the address and the format of the answer.')}
        </p>
      )}
      {owner && (
        <details>
          <summary>{msg(state === 'unset' ? 'Set the version address' : 'Change the address')}</summary>
          <div className="stack">
            <p>
              {msg(
                'Your project publishes its releases in its own way and can report here which version runs. The answer is a small JSON object with a version, a release number or both.',
              )}
            </p>
            <pre className="repoMeta">{'{ "version": "1.4.2", "release": 7 }'}</pre>
            <label>
              {msg('Version address')}
              <input
                type="url"
                maxLength={500}
                placeholder="https://shop.example.com/version.json"
                value={address}
                onChange={(e) => type(e.target.value)}
              />
            </label>
            <div className="flow wrap">
              <button
                className="btn primary"
                disabled={!/^https?:\/\/[^\s]+$/.test(url) || url === running.url}
                onClick={() => set(url)}
              >
                {msg('Save the address')}
              </button>
              {running.url && (
                <button className="subtle" onClick={() => set(null)}>
                  {msg('Remove the address')}
                </button>
              )}
            </div>
          </div>
        </details>
      )}
    </section>
  )
}
