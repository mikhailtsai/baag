import { useState } from 'react'
import { uid } from '../src/graph.ts'
import type { records, recordAction } from '../src/delivery/records.ts'
import { api, when } from './api.ts'
import { msg } from './i18n.ts'

type Quote = Extract<ReturnType<typeof recordAction>, { quote: string }>
export function Bookings({ url }: { url: string }) {
  const [data, show] = useState<ReturnType<typeof records>>()
  const [rule, choose] = useState('')
  const [time, enter] = useState('')
  const [quote, review] = useState<{ booking: string; terms: Quote }>()
  const [pending, wait] = useState(false)
  const [error, problem] = useState('')
  const [intent, retry] = useState(() => uid())
  async function update(cmd?: Parameters<typeof recordAction>[3]) {
    if (pending) return
    wait(true)
    problem('')
    try {
      if (cmd) {
        const r = await api(url, { cmd, intent: cmd.op === 'book' ? intent : uid() })
        if (cmd.op === 'book') {
          retry(uid())
          enter('')
        }
        review(cmd.op === 'quote' && r.quote ? { booking: cmd.booking, terms: r } : undefined)
      }
      show(await api(url))
    } catch (e) {
      problem((e as Error).message)
      review(undefined)
    } finally {
      wait(false)
    }
  }
  return (
    <details
      className="bookingPanel"
      onToggle={(e) => {
        if (e.currentTarget.open && !data) void update()
      }}
    >
      <summary>{msg('My bookings')}</summary>
      <p>{msg('This local ledger uses the installed rule and server time. No messages or payments.')}</p>
      {error && (
        <p className="notice warning" role="alert">
          {error}
        </p>
      )}
      {data && (
        <>
          <div className="spread">
            <b>
              {msg('Credits returned')} · {data.balance}
            </b>
            <button className="subtle" onClick={() => void update()} disabled={pending}>
              {msg('Refresh')}
            </button>
          </div>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              void update({
                op: 'book',
                rule: rule || data.tables[0].rule,
                starts: new Date(time).getTime(),
                revision: data.revision,
              })
            }}
          >
            {data.tables.length > 1 && (
              <select
                value={rule || data.tables[0].rule}
                aria-label={msg('Decision table')}
                onChange={(e) => {
                  choose(e.target.value)
                  retry(uid())
                }}
              >
                {data.tables.map((t) => (
                  <option key={t.rule} value={t.rule}>
                    {t.title}
                  </option>
                ))}
              </select>
            )}
            <label>
              {msg('Event time')}
              <input
                type="datetime-local"
                required
                value={time}
                onChange={(e) => {
                  enter(e.target.value)
                  retry(uid())
                }}
              />
            </label>
            <button className="btn" disabled={pending || !time || !data.tables.length}>
              {msg('Create booking')}
            </button>
          </form>
          {data.items.length >= 100 && <small>{msg('Last 100 bookings')}</small>}
          {data.items.map((b) => (
            <div className="booking" key={b.id}>
              <b>
                {when(b.starts)} · {data.tables.find((t) => t.rule === b.rule)?.title ?? b.rule}
              </b>
              {b.result ? (
                <p>
                  {msg('Cancelled booking')} · {b.result.text} · +{b.result.credit} · R{b.result.release}
                </p>
              ) : quote?.booking === b.id ? (
                <div className="stack">
                  <p>
                    {quote.terms.terms.text} · +{quote.terms.terms.credit} · R{quote.terms.terms.release}
                  </p>
                  <div className="flow wrap">
                    <button
                      type="button"
                      className="btn primary"
                      disabled={pending}
                      onClick={() =>
                        void update({ op: 'confirm', booking: b.id, quote: quote.terms.quote })
                      }
                    >
                      {msg('Confirm cancellation')}
                    </button>
                    <button className="btn" disabled={pending} onClick={() => review(undefined)}>
                      {msg('Cancel decision')}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  className="textBtn"
                  disabled={pending}
                  onClick={() => void update({ op: 'quote', booking: b.id })}
                >
                  {msg('Check cancellation')}
                </button>
              )}
            </div>
          ))}
        </>
      )}
    </details>
  )
}
