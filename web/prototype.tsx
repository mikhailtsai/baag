import { useState } from 'react'
import type { draftReport } from '../src/prototype.ts'
import type { Reference } from '../src/workflow.ts'
import { msg } from './i18n.ts'
import { api } from './api.ts'
import { systemText } from './locales/system.ts'
export function DraftPrototype({
  project,
  base,
  branches,
}: {
  project: string
  base: number
  branches: Reference[]
}) {
  const [data, update] = useState<ReturnType<typeof draftReport>>()
  const [err, error] = useState('')
  const [busy, set] = useState(false)
  const [prior, compare] = useState(false)
  const [small, resize] = useState(true)
  async function load() {
    set(true)
    error('')
    try {
      update(await api('projects/' + project + '/preview', { base, branches }))
    } catch (e) {
      error((e as Error).message)
    } finally {
      set(false)
    }
  }
  const url = prior ? data?.beforeUrl : data?.afterUrl
  return (
    <div className="draftPrototype">
      {!data && (
        <button type="button" className="btn" onClick={() => void load()} disabled={busy}>
          {msg('Try before building')}
        </button>
      )}
      {err && (
        <p className="notice warning" role="alert">
          {err}
        </p>
      )}
      {data && (
        <>
          <div className="spread">
            <b>{msg('Draft prototype')}</b>
            <small>
              {msg('Scenarios affected')} · {data.affected.length} / {data.checks}
            </small>
          </div>
          <p>
            {msg(
              'This prototype uses explicit rules and examples. It does not create a release candidate or perform real operations.',
            )}
          </p>
          {data.screens.length > 0 && (
            <details>
              <summary>
                {msg('Changes to screens')} · {data.screens.length}
              </summary>
              {data.screens.map((s) => (
                <p key={s.id}>
                  {s.before ?? '—'} → {s.after ?? '—'}
                </p>
              ))}
            </details>
          )}
          {data.issues.length > 0 && (
            <details open>
              <summary>
                {msg('Preview issues')} · {data.issues.length}
              </summary>
              {data.issues.slice(0, 5).map((s, i) => (
                <p key={i}>
                  {s.id} {systemText(s.message)}
                </p>
              ))}
            </details>
          )}
          <div className="flow wrap">
            {data.beforeUrl && (
              <button type="button" className="btn" onClick={() => compare(!prior)}>
                {prior ? msg('Working draft') : msg('Compare with R') + base}
              </button>
            )}
            {url && (
              <>
                <button type="button" className="btn" onClick={() => resize(!small)}>
                  {small ? msg('Desktop') : msg('Phone')}
                </button>
                <a className="textBtn" href={url} target="_blank" rel="noopener noreferrer">
                  {msg('Open separately')}
                </a>
              </>
            )}
          </div>
          {url ? (
            <iframe
              sandbox="allow-scripts"
              width={small ? 390 : '100%'}
              title={msg('Draft prototype')}
              src={url}
            />
          ) : (
            <p>
              {msg('No interactive cases for this selection. Use 1–128 examples with explicit outcomes.')}
            </p>
          )}
        </>
      )}
    </div>
  )
}
