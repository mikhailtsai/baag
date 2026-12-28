import { useEffect, useState } from 'react'
import { msg, type Message } from './i18n.ts'
import { when } from './api.ts'
import type { DevelopmentView } from '../src/development.ts'
import type { runningVersion } from '../src/version.ts'
import type { OwnerRequest } from './confirm.tsx'
import { Snippet } from './connections.tsx'

type Reading = ReturnType<typeof runningVersion>
const states: Record<Reading['state'], Message> = {
  unset: 'No version address',
  waiting: 'Waiting for the first reading',
  running: 'Reported by the project',
  unknown: 'Running version unknown',
}
// The product counts its own versions, so its number does not have to follow the releases.
const describe = ({ name, seen }: Reading) =>
  [name, seen!.version && msg('version of the product') + ' ' + seen!.version, seen!.commit?.slice(0, 12)]
    .filter(Boolean)
    .join(' · ')

// What the manifest has to name, so that the release in development becomes implemented.
const manifestOf = ({ release, edition, mark }: DevelopmentView) =>
  JSON.stringify({ release, ...(edition > 1 && { edition }), ...(mark && { mark }) }, null, 2)

// The project's own statement about what runs. It is never shown as a check.
export function Running({
  running,
  latest,
  far,
  owner,
  ask,
}: {
  running: Reading
  latest: DevelopmentView | null
  // The latest release and how far it is, such as R3 · In development.
  far: string | null
  owner: boolean
  ask: (request: OwnerRequest) => void
}) {
  const { state, seen, name, current, unproven, revision } = running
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
        : msg('The running version will be unknown. No further release can become implemented.'),
    })
  return (
    <section className="panel stack running">
      <div className="spread">
        <h2>{msg('Running version')}</h2>
        <span className={'pill ' + (current ? 'ready' : '')}>{msg(states[state])}</span>
      </div>
      {seen && (
        <p>
          <strong>{describe(running)}</strong>{' '}
          <small>
            {seen.time
              ? (state === 'running' ? msg('Read at') : msg('Last read at')) + ' ' + when(seen.time)
              : msg('Read before the restore')}
          </small>
        </p>
      )}
      {current === true && <p>{msg('The current release is running.')}</p>}
      {unproven && (
        <p>
          {unproven === 'missing'
            ? msg(
                'The product names this release without its mark, so it is not proven that it is the current one.',
              )
            : msg('The product names a release with this number that this studio does not know') +
              ': ' +
              name +
              '.'}
        </p>
      )}
      {current === false && !unproven && far && (
        <p>
          {msg('Latest release')}: {far}
        </p>
      )}
      {running.failed && state !== 'unset' && (
        <p className="notice warning">
          {msg('The last reading failed. Check the address and the format of the answer.')}
        </p>
      )}
      {latest?.state === 'development' && (
        <Snippet
          title={
            msg('The manifest has to name this for the release in development') + ' · ' + latest.name
          }
          value={manifestOf(latest)}
        />
      )}
      {owner && (
        <details>
          <summary>{msg(state === 'unset' ? 'Set the version address' : 'Change the address')}</summary>
          <div className="stack">
            <p>
              {msg(
                'Your product says at this address which release it contains. The answer is a small JSON object with the number of the release. A second or later edition also needs its number, and a release in development its mark, if it has one. The version and the full commit are optional.',
              )}
            </p>
            <pre className="repoMeta">
              {
                '{ "release": 7, "edition": 2, "mark": "0b0e7f5c-…", "version": "1.4.2", "commit": "3f9c…" }'
              }
            </pre>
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
                disabled={
                  changed ||
                  !/^https?:\/\/[^\s]+$/.test(url) ||
                  // The same one is read again at once, which helps if it did not answer.
                  (url === running.url && state !== 'unknown')
                }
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
