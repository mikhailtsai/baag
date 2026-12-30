import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, Pencil, SearchCheck, TriangleAlert } from 'lucide-react'
import { uid } from '../src/graph.ts'
import {
  findingLevels,
  reviewBrief,
  reviewsOf,
  type FindingLevel,
  type ReviewBrief,
  type ReviewDetails,
  type ReviewState,
  type ReviewSubject,
} from '../src/spec-review.ts'
import type { workConnections } from '../src/store.ts'
import type { Project } from '../src/workflow.ts'
import { api, when } from './api.ts'
import { msg, type Message as Text } from './i18n.ts'
import { systemText } from './locales/system.ts'
import { RichText } from './text.tsx'
import { Message, Rows, Tag } from './ui.tsx'
import './spec-review.css'

type Status = {
  reviews: ReviewBrief[]
  report?: ReviewDetails & { review: string }
  open: ReviewBrief | null
  connections: ReturnType<typeof workConnections>
}
type Found = ReviewDetails['findings'][number]
type Named = Found['items'][number]
const levels: Record<FindingLevel, Text> = {
  serious: 'Serious',
  medium: 'Medium|finding',
  small: 'Small|finding',
}
const groups: Record<FindingLevel, Text> = {
  serious: 'It cannot be built as it is described',
  medium: 'Whoever builds it has to guess',
  small: 'It can be built, but is hard to understand',
}
// The kinds that the executor of BAAG uses. Any other one is shown as it is.
const kinds: Record<string, Text> = {
  contradiction: 'Contradiction|finding',
  exception: 'A promise without its exception',
  earlier_data: 'What was there before',
  inside: 'A promise about the inside',
  unclear: 'Unclear|finding',
  structure: 'Place in the specification',
  forgotten: 'Forgotten|finding',
  code: 'Differs from the product',
}
const states: Record<ReviewState, Text> = {
  waiting: 'Waits for the executor',
  underway: 'The executor is reading',
  reported: 'Report is ready',
  failed: 'There is no report',
  withdrawn: 'Withdrawn',
}
const counted = (counts: Record<FindingLevel, number>) =>
  findingLevels
    .filter((l) => counts[l])
    .map((l) => msg(levels[l]) + ' ' + counts[l])
    .join(' · ') || msg('Nothing found')
const isOpen = (r: ReviewBrief) => ['waiting', 'underway'].includes(r.state)
const queryOf = (of: ReviewSubject) => new URLSearchParams(of).toString()

function useReviews(project: string, of: ReviewSubject, review?: string, on = true) {
  const [state, show] = useState<Status>()
  const [error, fail] = useState('')
  const query = queryOf(of) + (review ? '&review=' + review : '')
  const refresh = useCallback(async () => {
    try {
      show(await api<Status>('projects/' + project + '/reviews?' + query))
      fail('')
    } catch (e) {
      fail((e as Error).message)
    }
  }, [project, query])
  useEffect(() => {
    if (!on) return
    const visible = () => {
      if (!document.hidden) void refresh()
    }
    visible()
    const timer = setInterval(visible, 8000)
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [refresh, on])
  return { state, error, refresh }
}

// Whether a version was reviewed, in one line that opens the page. It holds nothing.
export function ReviewNotice({ p, of, open }: { p: Project; of: ReviewSubject; open: () => void }) {
  const loaded = useMemo(() => reviewsOf(p, of).map((r) => reviewBrief(p, r, of)), [p, queryOf(of)])
  // The report can come while the owner reads this page and is about to decide.
  const waits = !!loaded[0] && isOpen(loaded[0])
  const { state } = useReviews(p.id, of, undefined, waits)
  const all = (waits && state?.reviews) || loaded
  const last = all[0]
  const report = all.find((r) => r.counts)
  return (
    <button className="reviewScan specReviewNotice" onClick={open}>
      <SearchCheck />
      <div>
        <b>{msg('Review by the executor')}</b>
        <small>
          {!last
            ? msg('This version was not reviewed. You can go on without it.')
            : [
                last.state !== 'reported' && msg(states[last.state]),
                report && counted(report.counts!),
                report?.outOfDate && msg('The text has changed since'),
              ]
                .filter(Boolean)
                .join(' · ')}
        </small>
      </div>
      <ArrowRight />
    </button>
  )
}

function ItemOf({
  item,
  open,
  edit,
}: {
  item: Named
  open?: (id: string) => void
  edit?: (id: string) => void
}) {
  const marks = [
    'change' in item &&
      item.change &&
      msg(
        (
          {
            added: 'New in this version',
            changed: 'Changed in this version',
            removed: 'Removed in this version',
          } as const
        )[item.change],
      ),
    'since' in item &&
      item.since &&
      msg(item.since === 'removed' ? 'Removed since the review' : 'Changed since the review'),
  ].filter(Boolean)
  return (
    <div className="reviewedItem">
      {'unknown' in item ? (
        <span>
          {item.id} <small>{msg('There is no such item in this version')}</small>
        </span>
      ) : (
        <>
          <Tag kind={item.kind} iconOnly />
          {open ? (
            <button type="button" className="inlineLink" onClick={() => open(item.id)}>
              {item.title}
            </button>
          ) : (
            <span>{item.title}</span>
          )}
          {!!marks.length && <small>{marks.join(' · ')}</small>}
          {edit && (
            <button
              type="button"
              className="icon"
              title={msg('Edit|action')}
              aria-label={msg('Edit|action') + ' · ' + item.title}
              onClick={() => edit(item.id)}
            >
              <Pencil />
            </button>
          )}
        </>
      )}
    </div>
  )
}
function Finding({
  f,
  present,
  open,
  edit,
}: {
  f: Found
  present: Set<string>
  open: (id: string) => void
  edit?: (id: string) => void
}) {
  const kind = f.kind && (Object.hasOwn(kinds, f.kind) ? msg(kinds[f.kind]) : f.kind)
  return (
    <article className={'panel stack finding ' + f.level}>
      <small>
        {f.number}
        {kind && ' · ' + kind}
      </small>
      <h3>{f.title}</h3>
      <div className="reviewedItems">
        {f.items.map((item) => (
          <ItemOf
            key={item.id}
            item={item}
            open={present.has(item.id) ? open : undefined}
            edit={present.has(item.id) ? edit : undefined}
          />
        ))}
      </div>
      <RichText text={f.what} pick={open} />
      {f.leadsTo && (
        <div>
          <b>{msg('What comes of it')}</b>
          <RichText text={f.leadsTo} pick={open} />
        </div>
      )}
      {f.proposal && (
        <div>
          <b>{msg('How it could be corrected')}</b>
          <RichText text={f.proposal} pick={open} />
        </div>
      )}
      {f.quotes.length > 0 && (
        <details>
          <summary>
            {msg('Exact words')} · {f.quotes.length}
          </summary>
          {f.quotes.map((q, i) => (
            <blockquote key={i}>
              {q.text}
              <small>
                {q.from}
                {q.missing && ' · ' + msg('These words were not found there')}
              </small>
            </blockquote>
          ))}
        </details>
      )}
    </article>
  )
}

export function SpecReview({
  p,
  of,
  revision,
  ids,
  owner,
  sendable,
  busy,
  open,
  edit,
  run,
  reload,
  renew,
  present,
}: {
  p: Project
  of: ReviewSubject
  // Of the branch, as the page shows it.
  revision?: number
  ids: string[]
  owner: boolean
  sendable: boolean
  busy: boolean
  open: (id: string) => void
  edit?: (id: string) => void
  run: (act: () => Promise<unknown>) => Promise<void>
  // After a command of this page.
  reload: () => Promise<void>
  // The server has something new. It can come while somebody edits an item.
  renew: () => void
  // On to the decision, only from a candidate.
  present?: () => void
}) {
  const [chosen, choose] = useState<string>()
  const [note, write] = useState('')
  const { state, error, refresh } = useReviews(p.id, of, chosen)
  const here = useMemo(() => new Set(ids), [ids])
  // The other pages show what the project had when it was loaded.
  const news = state?.reviews.map((r) => r.review + r.state).join()
  const known = useMemo(
    () =>
      reviewsOf(p, of)
        .map((r) => r.id + reviewBrief(p, r, of).state)
        .join(),
    [p, queryOf(of)],
  )
  // Each answer tries again, because an open dialog puts it off.
  useEffect(() => {
    if (news !== undefined && news !== known) renew()
  }, [state])
  const ask = (request: object) =>
    run(async () => {
      try {
        await api('projects/' + p.id + '/reviews', { intent: uid(), request })
        write('')
        choose(undefined)
      } finally {
        // Also if the branch was edited meanwhile: the page then has the newer version.
        await reload()
        await refresh()
      }
    })
  if (!state)
    return (
      <div className="document">{error ? <Message error={error} /> : <p>{msg('Please wait…')}</p>}</div>
    )
  const { reviews, report, connections } = state
  const last = reviews[0]
  const shown = report && reviews.find((r) => r.review === report.review)
  const active = last && isOpen(last) ? last : undefined
  const elsewhere = !active && state.open
  const send = 'branch' in of ? { branch: of.branch, revision } : of
  return (
    <div className="document specReview">
      <div className="spread wrap">
        <h1>{msg('Review by the executor')}</h1>
        {present && (
          <button className="btn" onClick={present}>
            {msg('Go on to the decision')} <ArrowRight />
          </button>
        )}
      </div>
      <Message error={error} />
      {!reviews.length && (
        <p>
          {msg(
            'The executor reads the whole version as one text, together with the code of the last implemented release, and says what is wrong or unclear in it. The draft does not have to be finished. A review holds nothing, and you can go on without one.',
          )}
        </p>
      )}
      {last && last.state !== 'reported' && (
        <section className={'notice stack' + (last.state === 'failed' ? ' warning' : '')} role="status">
          <b>
            {msg(states[last.state])} · {last.name}
          </b>
          <span>
            {last.state === 'waiting'
              ? msg('Since') + ' ' + when(last.sent)
              : last.state === 'underway'
                ? msg('Since') + ' ' + when(last.taken!)
                : when(last.ended!)}
            {' · '}
            {last.by}
          </span>
          {last.note && <span>{last.note}</span>}
          {last.reason && <RichText text={systemText(last.reason)} />}
          {last.state === 'waiting' && !connections.length && (
            <span>{msg('No executor is connected. Create a connection for work.')}</span>
          )}
          {active && owner && (
            <div>
              <button
                className="btn"
                disabled={busy}
                onClick={() => ask({ op: 'withdraw', review: active.review })}
              >
                {msg('Withdraw the request')}
              </button>
            </div>
          )}
        </section>
      )}
      {owner && sendable && !active && (
        <form
          className="panel stack"
          onSubmit={(e) => {
            e.preventDefault()
            void ask({ op: 'send', ...send, ...(note.trim() && { note: note.trim() }) })
          }}
        >
          <label>
            {msg('What should the executor look at? You can leave this empty.')}
            <textarea rows={2} maxLength={2000} value={note} onChange={(e) => write(e.target.value)} />
          </label>
          <small>
            {msg(
              'The whole text of this version goes to the executor and to the model that it uses. Whoever runs the executor pays for the model.',
            )}
          </small>
          {elsewhere && (
            <small>
              {msg('This takes the place of the open request about')} {elsewhere.name}.
            </small>
          )}
          <div>
            <button className="btn primary" disabled={busy}>
              <SearchCheck />
              {reviews.length ? msg('Send this version again') : msg('Send this version for review')}
            </button>
          </div>
        </form>
      )}
      {report && shown && (
        <section className="stack">
          {shown.outOfDate && (
            <p className="notice warning">
              <TriangleAlert />
              <span>
                {msg(
                  'This report is out of date. The text has changed since, and each finding says which of its items have changed.',
                )}
              </span>
            </p>
          )}
          <h2>
            {msg('Report about')} {shown.name}
          </h2>
          <small>
            {when(shown.ended!)} · {shown.model} · {counted(shown.counts!)}
          </small>
          {shown.note && (
            <small>
              {msg('Your note was')} «{shown.note}»
            </small>
          )}
          <RichText text={report.summary} pick={open} />
          {!report.findings.length && (
            <p className="notice">
              {msg(
                'This reading has found nothing. That does not prove that the specification is right.',
              )}
            </p>
          )}
          {!!report.findings.length && (
            <small>
              {msg(
                'These are all findings as the model wrote them. One can be wrong. You decide what to correct, and nobody has to answer them.',
              )}
            </small>
          )}
          {!!report.more && (
            <p className="notice warning">
              {msg('Findings that did not fit into the report')} · {report.more}
            </p>
          )}
          {findingLevels.map((level) => {
            const some = report.findings.filter((f) => f.level === level)
            return (
              some.length > 0 && (
                <section key={level} className="stack">
                  <h2>
                    {msg(levels[level])} · {some.length}
                  </h2>
                  <small>{msg(groups[level])}</small>
                  <Rows items={some}>
                    {(f) => <Finding key={f.number} {...{ f, open, edit }} present={here} />}
                  </Rows>
                </section>
              )
            )
          })}
          {report.unread.length > 0 && (
            <details>
              <summary>
                {msg('Not read from the code')} · {report.unread.length}
              </summary>
              <ul>
                {report.unread.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
      {reviews.length > 1 && (
        <details>
          <summary>
            {msg('All reviews')} · {reviews.length}
          </summary>
          <Rows items={reviews}>
            {(r) => (
              <div key={r.review} className="spread wrap">
                <span>
                  {r.name} · {when(r.sent)}{' '}
                  <small>{r.counts ? counted(r.counts) : msg(states[r.state])}</small>
                </span>
                {r.counts && r.review !== report?.review && (
                  <button className="subtle" onClick={() => choose(r.review)}>
                    {msg('Open|report')}
                  </button>
                )}
              </div>
            )}
          </Rows>
        </details>
      )}
    </div>
  )
}
