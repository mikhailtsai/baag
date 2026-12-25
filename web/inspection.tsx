import { useMemo, useState } from 'react'
import { ArrowRight, ScanSearch, TriangleAlert, ShieldCheck } from 'lucide-react'
import { msg } from './i18n.ts'
import { api, when, type Workspace } from './api.ts'
import {
  type Branch,
  type Candidate,
  type Project,
  head,
  releaseGraph,
  fresh,
  blocked,
} from '../src/workflow.ts'
import { uid } from '../src/graph.ts'
import { inspectionPlan, inspectionStatus, batch, type Verdict } from '../src/inspection.ts'
import './inspection.css'

const purpose = {
  sample: msg('Does the rule agree with the table at this value?'),
  agreement: msg('Do these requirements conflict?'),
  failure: msg('What happens on failure or refusal?'),
  repeat: msg('What happens on a second attempt?'),
  visual: msg('Would a prototype clarify this change?'),
}
const outcome: Record<Verdict, string> = {
  conflict: msg('Possible conflict'),
  consistent: msg('Consistent for this case'),
  missing: msg('Outcome missing'),
  covered: msg('Outcome described'),
  irrelevant: msg('Not applicable here'),
  prototype: msg('Try a prototype'),
  skip: msg('No mock suggested'),
  uncertain: msg('Needs manual review'),
}
type Status = ReturnType<typeof inspectionStatus>
function Summary({ s }: { s: Status }) {
  return (
    <div role="status" className="inspectionCounts">
      <span>
        {msg('Questions checked')}{' '}
        <b>
          {s.checked} / {s.total}
        </b>
      </span>
      {!!s.conflicts && (
        <span className="conflict">
          {msg('Possible conflicts')} <b>{s.conflicts}</b>
        </span>
      )}
      {!!s.warnings && (
        <span className="missing">
          {msg('Missing outcomes')} <b>{s.warnings}</b>
        </span>
      )}
      {!!s.uncertain && (
        <span>
          {msg('Needs manual review')} <b>{s.uncertain}</b>
        </span>
      )}
      {s.prototype !== 'uncertain' && (
        <span className="visual">{s.prototype === 'prototype' ? outcome.prototype : outcome.skip}</span>
      )}
    </div>
  )
}
export function InspectionNotice({ p, c, open }: { p: Project; c: Candidate; open: () => void }) {
  const s = useMemo(() => inspectionStatus(inspectionPlan(releaseGraph(p, c.base), c.graph), c), [p, c])
  const hold = blocked(p, c)
  return (
    <button className={'reviewScan' + (hold || s.conflicts ? ' attention' : '')} onClick={open}>
      {hold || s.conflicts ? <TriangleAlert /> : <ScanSearch />}
      <div>
        <b>
          {hold
            ? msg('Semantic review needed')
            : c.signoff
              ? msg('Reviewed by the owner')
              : msg('Semantic checks')}
        </b>
        <Summary s={s} />
      </div>
      <ArrowRight />
    </button>
  )
}
async function fingerprint(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}
export function Inspection({
  work,
  c,
  b,
  reload,
  pick,
}: {
  work: Workspace
  c?: Candidate
  b?: Branch
  reload: () => Promise<unknown>
  pick: (id: string) => void
}) {
  const { p } = work
  const subject = c ?? head(b!)
  const plan = useMemo(() => inspectionPlan(releaseGraph(p, subject.base), subject.graph), [p, subject])
  const s = inspectionStatus(plan, subject, work.tasks.decision)
  const [confirm, show] = useState(false)
  const [reason, write] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [amount, more] = useState(6)
  const route = work.tasks.decision
  const rounds = subject.rounds ?? []
  const last = rounds.at(-1)
  const active = subject.base === p.releases.length && (c ? fresh(c) : b!.state === 'open')
  const owner = active && work.role === 'owner'
  const external =
    route &&
    (route.provider === 'jev' || route.provider === 'gemini') &&
    !work.policy?.disabled.includes(route.provider)
  const left = work.quotas.decision?.remaining ?? 0
  const packet = batch(plan, s.next, route?.provider, s.followUp)
  const path = 'projects/' + p.id + '/'
  const revision = c?.review ?? b!.versions.length
  const title = (id: string) =>
    subject.graph.find((n) => n.id === id)?.title ??
    releaseGraph(p, subject.base).find((n) => n.id === id)?.title ??
    id
  const strict = c?.strict ?? (!c && p.strict)
  async function send(cmd?: unknown) {
    if (busy) return
    setBusy(true)
    fail('')
    show(false)
    try {
      const intent = uid()
      if (cmd) await api(path + 'change', { intent, cmd })
      else
        await api(path + 'inspect', {
          intent,
          consent: true,
          routeKey: route!.key,
          round: rounds.length,
          type: c ? 'candidate' : 'branch',
          id: c?.id ?? b!.id,
          revision,
          disclosure: await fingerprint(packet),
        })
    } catch (e) {
      fail((e as Error).message)
    } finally {
      try {
        await reload()
      } catch (e) {
        fail((e as Error).message)
      }
      setBusy(false)
    }
  }
  const priority = (v?: Verdict) =>
    v === 'conflict'
      ? 0
      : v === 'missing'
        ? 1
        : v === 'uncertain'
          ? 2
          : v === 'prototype'
            ? 3
            : !v
              ? 4
              : 5
  const rank = new Map(plan.order.map((index, i) => [index, i]))
  const rows = s.results.toSorted(
    (a, b) => priority(a.verdict) - priority(b.verdict) || rank.get(a.index)! - rank.get(b.index)!,
  )
  return (
    <section className="inspection stack">
      <div className="spread wrap">
        <h3>{msg('Semantic checks')}</h3>
        <span className="pill">{strict ? msg('Strict review') : msg('Advisory review')}</span>
      </div>
      <Summary s={s} />
      <small>
        {subject.base
          ? msg('Scope is the change from R') + subject.base
          : msg('Scope is the first specification')}
        . {msg('Check the wording and exceptions too. No automatic review can establish completeness.')}
      </small>
      {last && (
        <small>
          {msg('Last round')} · {last.model} · {last.author} · {when(last.time)}
        </small>
      )}
      {!!plan.screens.length && (
        <div className="inspectionScreens">
          <b>{msg('Screens to inspect')}</b>
          {plan.screens.slice(0, 4).map((id) => (
            <button
              key={id}
              disabled={!subject.graph.some((n) => n.id === id)}
              className="textBtn"
              onClick={() => pick(id)}
            >
              {title(id)}
            </button>
          ))}
          {plan.screens.length > 4 && <small>+{plan.screens.length - 4}</small>}
        </div>
      )}
      {!!s.oversized && (
        <small>
          {msg('Too long for automatic review')} · {s.oversized}
        </small>
      )}
      {!!s.needsContext && (
        <small>
          {msg('More context needed')} · {s.needsContext}.{' '}
          {msg('Check that the inputs refer to the same situation and specify the outcome.')}
        </small>
      )}
      {owner && external && s.followUp && (
        <small>
          {msg(
            'Only low-confidence questions will be rephrased. The evidence stays the same. One new call requires your confirmation.',
          )}
        </small>
      )}
      {owner && external && !s.next.length && s.uncertain > s.needsContext && (
        <small>
          {msg('A second wording still left open questions. Review the sources or refine the draft.')}
        </small>
      )}
      {owner &&
        !!s.next.length &&
        (external ? (
          <div className="inspectionRun">
            <div>
              <b>
                {route.name} · {route.model}
              </b>
              <small>
                {msg('Questions in this batch')} {s.next.length} · {msg('Remaining')} {left}
              </small>
            </div>
            {!confirm && (
              <button className="btn primary" disabled={!left || busy} onClick={() => show(true)}>
                {busy
                  ? msg('Checking…')
                  : s.remaining > s.oversized
                    ? msg('Review batch')
                    : msg('Review rephrased questions')}
              </button>
            )}
            {!left && (
              <small>
                {msg('External call limit reached.')}{' '}
                {work.quotas.decision?.reset
                  ? msg('Next reset') + ' ' + when(work.quotas.decision.reset)
                  : ''}
              </small>
            )}
            {confirm && (
              <div className="stack sendReview">
                <p>
                  {msg('This sends the inputs and questions below to')} <b>{route.host}</b>.{' '}
                  {msg(
                    'They may contain private text. One attempt is charged even if the request fails.',
                  )}
                </p>
                <details>
                  <summary>{msg('Exact inputs and questions')}</summary>
                  <pre>{JSON.stringify(packet, null, 2)}</pre>
                </details>
                <div className="flow wrap">
                  <button className="btn" onClick={() => show(false)}>
                    {msg('Cancel')}
                  </button>
                  <button className="btn primary" disabled={busy || !left} onClick={() => void send()}>
                    {msg('Send one batch')}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <small>
            {msg(
              'For batch review assign Jev or Gemini Decision in Connections. You can review these questions manually.',
            )}
          </small>
        ))}
      {error && (
        <p role="alert" className="notice danger">
          {error}
        </p>
      )}
      {active && work.role !== 'owner' && (
        <small>{msg('Only the owner can send this batch or record a decision.')}</small>
      )}
      {s.remaining > 6 && (
        <small>
          {msg('Start from the top. Exact values and steps that most depends on come first.')}{' '}
          {!strict && msg('These questions are advice. You can release without finishing them.')}
        </small>
      )}
      {!!rows.length && (
        <div className="inspectionRows">
          {rows.slice(0, amount).map(({ index, kind, item, other, verdict, score, reason }) => {
            const check = plan.checks[index]
            return (
              <details key={index} className={'probe ' + (verdict ?? '')}>
                <summary>
                  <span>
                    {purpose[kind]}
                    <small>
                      {title(item)}
                      {other ? ' · ' + title(other) : ''}
                    </small>
                  </span>
                  <b>
                    {reason === 'insufficient_evidence'
                      ? msg('More context needed')
                      : reason === 'low_score'
                        ? msg('Low confidence')
                        : verdict
                          ? outcome[verdict]
                          : msg('Not checked')}
                  </b>
                </summary>
                <div className="stack">
                  {kind === 'visual' && <small>{msg('Before')}</small>}
                  <p>{check.a || '—'}</p>
                  {check.b !== undefined && (
                    <>
                      {kind === 'visual' && <small>{msg('After')}</small>}
                      <p>{check.b || '—'}</p>
                    </>
                  )}
                  {score !== undefined && reason !== 'insufficient_evidence' && (
                    <small>
                      {msg('Model score')} · {Math.round(score * 100)}%
                    </small>
                  )}
                  <div className="flow wrap">
                    {[item, other].map((id) =>
                      id && subject.graph.some((n) => n.id === id) ? (
                        <button key={id} className="textBtn" onClick={() => pick(id)}>
                          {msg('Open source item')} · {id}
                        </button>
                      ) : null,
                    )}
                  </div>
                </div>
              </details>
            )
          })}
          {amount < rows.length && (
            <button className="subtle" onClick={() => more(amount + 12)}>
              {msg('Show more questions')} · {rows.length - amount}
            </button>
          )}
        </div>
      )}
      {rounds.length > 0 && (
        <details>
          <summary>
            {msg('Review rounds')} · {rounds.length}
          </summary>
          {rounds.map((r, i) => (
            <small key={i}>
              {when(r.time)} · {r.author} · {r.model} · {r.answers.length} · {r.rubric}{' '}
              {r.wording === 'clarify-1' && msg('Rephrased')}
            </small>
          ))}
        </details>
      )}
      {c?.signoff && (
        <p className="notice success">
          <ShieldCheck />
          {msg('Reviewed by the owner')} · {c.signoff.author} · {c.signoff.reason}
        </p>
      )}
      {owner && c && blocked(p, c) && (
        <details className="manualReview">
          <summary>{msg('Record a manual review')}</summary>
          <div className="stack">
            <p>
              {msg(
                'Review all conflicts, uncertain answers and unchecked items. Record why the current requirements are acceptable. Formal errors still block release.',
              )}
            </p>
            <label>
              {msg('Review rationale')}
              <textarea
                maxLength={1200}
                rows={3}
                value={reason}
                onChange={(e) => write(e.target.value)}
              />
            </label>
            <div>
              <button
                className="btn"
                disabled={busy || !reason.trim()}
                onClick={() => void send({ op: 'signoff', candidate: c.id, review: c.review, reason })}
              >
                {msg('Save review without releasing')}
              </button>
            </div>
          </div>
        </details>
      )}
      {owner && (
        <details>
          <summary>{msg('Project review policy')}</summary>
          <div className="stack">
            <small>
              {msg(
                'Strict mode requires a full pass without conflicts or unresolved evidence, or a written manual review. Missing outcomes and prototype suggestions are warnings. Changing this setting resets manual reviews on open candidates.',
              )}
            </small>
            <div>
              <button
                className="btn"
                disabled={busy}
                onClick={() => void send({ op: 'strict', previous: !!p.strict, enabled: !p.strict })}
              >
                {p.strict ? msg('Use advisory review') : msg('Require semantic review')}
              </button>
            </div>
          </div>
        </details>
      )}
    </section>
  )
}
