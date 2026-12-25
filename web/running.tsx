import { useEffect, useState } from 'react'
import { msg, type Message } from './i18n.ts'
import { when } from './api.ts'
import type { Production } from '../src/contents.ts'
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
  [seen.release && 'R' + seen.release, seen.version, seen.commit?.slice(0, 12)]
    .filter(Boolean)
    .join(' · ')
const missing: Record<Extract<Production, { state: 'unknown' }>['missing'], Message> = {
  reading: 'It is unknown which work is running, because the running version is unknown.',
  commit:
    'It is unknown which work is running, because the version address does not name the full commit.',
  contents: 'It is unknown which work is running, because no executor said what this commit contains.',
}

// The project's own statement about what runs. It is never shown as a check.
export function Running({
  running,
  production,
  owner,
  ask,
}: {
  running: Reading
  production: Production
  owner: boolean
  ask: (request: OwnerRequest) => void
}) {
  const { state, seen, current, revision } = running
  // What somebody types here stays, also if the address changes meanwhile.
  // Then they see the new one and decide before anything is saved over it.
  const [typed, type] = useState<{ text: string; revision: number }>()
  const address = typed?.text ?? running.url ?? ''
  const url = address.trim()
  const changed = !!typed && typed.revision !== revision
  useEffect(() => {
    if (typed?.text.trim() === running.url) type(undefined)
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
      {state !== 'unset' && production.state === 'unknown' && <p>{msg(missing[production.missing])}</p>}
      {production.state === 'known' && (
        <>
          <p>
            {msg('Parts of the release whose finished work is in this version')} ·{' '}
            {production.live.length}
            <br />
            {msg('Finished, but not known to be in it')} · {production.ready.length}
          </p>
          <small>
            {msg('What this commit contains was reported by')} {production.author} ·{' '}
            {when(production.time)}.{' '}
            {msg('BAAG does not see that work was undone later. The executor has to leave it out.')}
          </small>
        </>
      )}
      {owner && (
        <details>
          <summary>{msg(state === 'unset' ? 'Set the version address' : 'Change the address')}</summary>
          <div className="stack">
            <p>
              {msg(
                'Your project publishes its releases in its own way and can report here which version runs. The answer is a small JSON object with a version, a release number, the full commit or all of them.',
              )}
            </p>
            <pre className="repoMeta">{'{ "version": "1.4.2", "release": 7, "commit": "3f9c…" }'}</pre>
            <label>
              {msg('Version address')}
              <input
                type="url"
                maxLength={500}
                placeholder="https://shop.example.com/version.json"
                value={address}
                onChange={(e) => type({ text: e.target.value, revision: typed?.revision ?? revision })}
              />
            </label>
            {changed && (
              <div className="notice warning stack" role="alert">
                <p>
                  {running.url
                    ? msg('The saved address has changed meanwhile:')
                    : msg('The saved address has been removed meanwhile.')}{' '}
                  {running.url && <code>{running.url}</code>}
                </p>
                <div className="flow wrap">
                  <button className="subtle" onClick={() => type(undefined)}>
                    {msg('Discard what I typed')}
                  </button>
                  <button className="subtle" onClick={() => type({ ...typed, revision })}>
                    {msg('Keep what I typed')}
                  </button>
                </div>
              </div>
            )}
            <div className="flow wrap">
              <button
                className="btn primary"
                disabled={changed || !/^https?:\/\/[^\s]+$/.test(url) || url === running.url}
                onClick={() => set(url)}
              >
                {msg('Save the address')}
              </button>
              {running.url && (
                <button className="subtle" disabled={changed} onClick={() => set(null)}>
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
