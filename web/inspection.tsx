import { useMemo, useState, type ReactNode } from 'react'
import { ArrowRight, ScanSearch, TriangleAlert, ShieldCheck } from 'lucide-react'
import { msg, locale } from './i18n.ts'
import { api, when, words, type Workspace } from './api.ts'
import {
  type Branch,
  type Candidate,
  type Project,
  head,
  releaseGraph,
  fresh,
  blocked,
} from '../src/workflow.ts'
import { releaseName } from '../src/development.ts'
import { uid } from '../src/graph.ts'
import {
  batch,
  dialect,
  evaluated,
  type Origin,
  type Verdict,
  type inspectionStatus,
} from '../src/inspection.ts'
import { semanticReview } from '../src/carry.ts'
import { Rows } from './ui.tsx'
import { versionLabel } from './terms.ts'
import {
  active as underWay,
  dismiss,
  start,
  stop,
  useRun,
  fingerprint,
  type Call,
  type Run,
} from './checks-run.ts'
import './inspection.css'

const purpose = {
  table: msg('Does the text of the rule agree with its table?'),
  sample: msg('Does the rule agree with the table at this value?'),
  agreement: msg('Do these requirements conflict?'),
  failure: msg('What happens on failure or refusal?'),
  repeat: msg('What happens on a second attempt?'),
  visual: msg('Would a prototype clarify this change?'),
}
const outcome: Record<Verdict, string> = {
  conflict: msg('Possible conflict'),
  consistent: msg('No contradiction found'),
  unrelated: msg('Nothing to compare'),
  missing: msg('Outcome missing'),
  covered: msg('No missing outcome found'),
  irrelevant: msg('Not applicable here'),
  prototype: msg('Try a prototype'),
  skip: msg('No mock suggested'),
  uncertain: msg('The model could not decide'),
}
type Status = ReturnType<typeof inspectionStatus>
function Summary({ s }: { s: Status }) {
  return (
    <div role="status" className="inspectionCounts">
      {s.total ? (
        <span>
          {msg('Questions checked')}{' '}
          <b>
            {s.checked} / {s.total}
          </b>
        </span>
      ) : (
        <span>{msg('These changes raise no question for a model.')}</span>
      )}
      {!!s.carried && (
        <span>
          {msg('Answered by earlier checks')} <b>{s.carried}</b>
        </span>
      )}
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
          {msg('The model could not decide')} <b>{s.uncertain}</b>
        </span>
      )}
      {!!s.oversized && (
        <span>
          {msg('Too long to send')} <b>{s.oversized}</b>
        </span>
      )}
      {!!s.lost && (
        <span className="missing">
          {msg('Contradictions in answers that no longer count')} <b>{s.lost}</b>
        </span>
      )}
      {!!s.outdated && s.remaining > 0 && (
        <span className="missing">{msg('The questions have changed. Run the checks again.')}</span>
      )}
    </div>
  )
}
export function InspectionNotice({ p, c, open }: { p: Project; c: Candidate; open: () => void }) {
  const s = useMemo(() => semanticReview(p, c, fresh(c)).status, [p, c])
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
// The texts of a question are put together when it is opened.
function Probe({
  name,
  summary,
  children,
}: {
  name: string
  summary: ReactNode
  children: () => ReactNode
}) {
  const [shown, show] = useState(false)
  return (
    <details className={name} open={shown} onToggle={(e) => show(e.currentTarget.open)}>
      <summary>{summary}</summary>
      {shown && <div className="stack">{children()}</div>}
    </details>
  )
}
function Progress({ run }: { run: Run }) {
  const going = underWay(run)
  return (
    <div className="stack checksRun" role="status">
      <b>
        {going
          ? msg('Checking the remaining questions')
          : run.state === 'done'
            ? msg('All calls of this run are done.')
            : run.state === 'stopped'
              ? msg('Stopped')
              : run.changed
                ? msg('This version has changed, so the run ended.')
                : msg('The run ended with an error')}
      </b>
      <progress max={run.calls} value={run.saved} />
      <small>
        {msg('Calls done')} {run.saved} / {run.calls} · {msg('Questions checked')} {run.checked} /{' '}
        {run.questions}
      </small>
      {run.error && !run.changed && <small className="danger">{run.error}</small>}
      {going ? (
        <>
          <small>
            {msg(
              'Every answer is saved at once. You can look at other parts of BAAG meanwhile. Keep this page open and do not edit this version, or the run ends.',
            )}
          </small>
          <div>
            <button className="btn" disabled={run.state === 'stopping'} onClick={stop}>
              {run.state === 'stopping' ? msg('Stopping after this call…') : msg('Stop')}
            </button>
          </div>
        </>
      ) : (
        run.state !== 'done' && (
          <small>
            {run.saved > 0 &&
              msg('The answers received so far are saved. Going on asks only what is left.')}{' '}
            {run.state === 'failed' && !run.unsent && msg('The failed call may be charged.')}
          </small>
        )
      )}
    </div>
  )
}
function Group({
  title,
  hint,
  rows,
  open,
  children,
}: {
  title: string
  hint?: string
  rows: unknown[]
  open?: boolean
  children: ReactNode
}) {
  const [shown, show] = useState(!!open)
  return (
    <details open={shown} onToggle={(e) => e.currentTarget === e.target && show(e.currentTarget.open)}>
      <summary>
        {title} · {rows.length}
      </summary>
      {shown && (
        <div className="inspectionRows">
          {hint && <small>{hint}</small>}
          {children}
        </div>
      )}
    </details>
  )
}
// What the owner agrees to. It stays as it was opened, even if the page loads a
// new limit meanwhile, and exactly this is sent.
type Offer = {
  all: boolean
  round: number
  calls: Call[]
  size: number
  withoutTables: number
  later: number
}
export function Inspection({
  work,
  user,
  waiting,
  reason,
  write,
  c,
  b,
  reload,
  pick,
}: {
  work: Workspace
  user: string
  // Says why the answers of a run are not here yet.
  waiting?: ReactNode
  reason: string
  write: (reason: string) => void
  c?: Candidate
  b?: Branch
  reload: () => Promise<unknown>
  pick: (id: string) => void
}) {
  const { p } = work
  const subject = c ?? head(b!)
  const current = c ? fresh(c) : b!.state === 'open'
  const active = subject.base === p.releases.length && current
  const { plan, status: s } = useMemo(
    () => semanticReview(p, subject, current, work.checkedBy),
    [p, subject, current, work.checkedBy],
  )
  const [offer, show] = useState<Offer>()
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const route = work.tasks.decision
  const rounds = subject.rounds ?? []
  const last = rounds.at(-1)
  const owner = active && work.role === 'owner'
  const external = route && !route.local && !work.policy?.disabled.includes(dialect(route.provider))
  const left = work.quotas.decision?.remaining ?? 0
  const revision = c?.review ?? b!.versions.length
  const run = useRun()
  const own = run?.subject === (c?.id ?? b!.id) ? run : undefined
  const going = underWay(run)
  // The run has ended, but the page does not show its answers yet.
  const late = !!own && !going && !own.loaded
  // Once the version was edited, an earlier run says nothing about it.
  const mine =
    own && (underWay(own) || own.revision === revision || own.changed === revision) ? own : undefined
  // One call, or all that are left as far as the limit allows.
  function prepare(all: boolean) {
    const asked = all ? s.batches.slice(0, left) : [s.next]
    const checks = asked.flat().map((i) => plan.checks[i])
    show({
      all,
      round: rounds.length,
      calls: asked.map((indices) => ({
        packet: batch(plan, indices, route?.provider),
        questions: indices.length,
      })),
      size: checks.reduce((n, c) => n + c.size, 0),
      withoutTables: checks.filter((c) => c.noTables).length,
      later: all ? s.batches.slice(asked.length).flat().length : 0,
    })
  }
  const more = s.batches.length > 1
  const path = 'projects/' + p.id + '/'
  const title = (id: string) =>
    subject.graph.find((n) => n.id === id)?.title ??
    releaseGraph(p, subject.base).find((n) => n.id === id)?.title ??
    id
  // The version whose check gave an answer.
  const place = (from: Origin) => {
    if (from.type === 'candidate') {
      const found = p.candidates.find((x) => x.id === from.id)
      return found ? versionLabel(p, found) : ''
    }
    const name = p.branches.find((x) => x.id === from.id)?.name ?? ''
    return name + ' · ' + msg('draft revision') + ' ' + from.rev
  }
  const strict = c?.strict ?? (!c && p.strict)
  function sendAll({ calls, round }: Offer) {
    show(undefined)
    const at = {
      ...{
        project: p.id,
        user,
        type: c ? ('candidate' as const) : ('branch' as const),
        id: c?.id ?? b!.id,
      },
      ...{ revision, round, routeKey: route!.key },
    }
    void start(at, calls)
  }
  async function send(what: { cmd: unknown } | { offer: Offer }, done?: () => void) {
    if (busy || going) return
    dismiss()
    setBusy(true)
    fail('')
    show(undefined)
    try {
      const intent = uid()
      if ('cmd' in what) {
        await api(path + 'change', { intent, cmd: what.cmd })
        done?.()
      } else
        await api(path + 'inspect', {
          intent,
          user,
          consent: true,
          routeKey: route!.key,
          round: what.offer.round,
          type: c ? 'candidate' : 'branch',
          id: c?.id ?? b!.id,
          revision,
          disclosure: await fingerprint(what.offer.calls[0].packet),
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
  const rank = new Map(plan.order.map((index, i) => [index, i]))
  const rows = s.results.toSorted((a, b) => rank.get(a.index)! - rank.get(b.index)!)
  const of = (...verdicts: Verdict[]) => rows.filter((r) => r.verdict && verdicts.includes(r.verdict))
  // The most certain ones first.
  const findings = (['conflict', 'missing'] as const).flatMap((v) =>
    of(v).sort((a, b) => b.score! - a.score!),
  )
  const measured = route?.provider === evaluated.provider && route.model === evaluated.model
  // Everything else takes one line and opens on request.
  const groups = [
    {
      title: msg('The model could not decide'),
      hint: msg('If the place matters, read both texts yourself.'),
      rows: of('uncertain'),
    },
    {
      title: msg('Too long to send'),
      hint: msg('BAAG never shortens a text or a table. Read these yourself.'),
      rows: rows.filter((r) => r.oversized && !r.verdict),
    },
    { title: outcome.prototype, rows: of('prototype') },
    {
      title: outcome.unrelated,
      hint: msg('The model says that the two texts speak about different things. It can be wrong.'),
      rows: of('unrelated'),
    },
    { title: msg('No remarks'), rows: of('consistent', 'covered', 'irrelevant', 'skip') },
    {
      title: msg('Not checked'),
      rows: rows.filter((r) => !r.verdict && !r.oversized),
      open: !s.checked,
    },
  ].filter((g) => g.rows.length)
  const probe = ({
    index,
    kind,
    item,
    other,
    verdict,
    reason,
    oversized,
    earlier,
    noTables,
    fewer,
  }: Status['results'][number]) => {
    const check = plan.checks[index]
    return (
      <Probe
        key={index}
        name={'probe ' + (verdict ?? '')}
        summary={
          <>
            <span>
              {purpose[kind]}
              <small>
                {title(item)}
                {other ? ' · ' + title(other) : ''}
                {earlier ? ' · ' + msg('from an earlier check') : ''}
              </small>
            </span>
            <b>
              {reason === 'insufficient_evidence'
                ? msg('More context needed')
                : verdict
                  ? outcome[verdict]
                  : oversized
                    ? msg('Too long to send')
                    : msg('Not checked')}
            </b>
          </>
        }
      >
        {() => (
          <>
            {kind === 'visual' && <small>{msg('Before')}</small>}
            <p>{check.a || '—'}</p>
            {check.b !== undefined && (
              <>
                {kind === 'visual' && <small>{msg('After')}</small>}
                {kind === 'table' && <small>{msg('Table')}</small>}
                <p>{check.b || '—'}</p>
              </>
            )}
            {(check.shown ?? check.changes)?.map(({ of, title, now, gone, fresh }) =>
              fresh ? null : (
                <div key={of} className="probeChange">
                  <small>
                    {msg('What changed in')} «{title}»
                  </small>
                  {gone && <p className="delta before">{gone}</p>}
                  {now && <p className="delta after">{now}</p>}
                </div>
              ),
            )}
            {earlier && (
              <small>
                {msg('This exact question was answered before:')} {place(earlier.from!)} ·{' '}
                {when(earlier.time)} · {earlier.author} · {earlier.model}.{' '}
                {msg('Nothing that the model saw has changed since.')}
              </small>
            )}
            {fewer && (
              <small>
                {msg(
                  'The texts are long, so the model was not asked about every change apart. Compare the changes yourself.',
                )}
              </small>
            )}
            {noTables && (
              <small>
                {msg(
                  'The tables of the rules were too long to go along. The outcome may be in them, so read them yourself.',
                )}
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
          </>
        )}
      </Probe>
    )
  }
  return (
    <section className="inspection stack">
      <div className="spread wrap">
        <h3>{msg('Semantic checks')}</h3>
        <span className="pill">{strict ? msg('Strict review') : msg('Advisory review')}</span>
      </div>
      <Summary s={s} />
      <small>
        {subject.base
          ? msg('Scope is the change from') + ' ' + releaseName(p, subject.base)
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
      {s.carried > 0 && (
        <small>
          {msg(
            'If exactly the same question was answered before, BAAG uses that answer and does not pay for it again. Such answers are marked.',
          )}
        </small>
      )}
      {!!s.outdated && (
        <p role="status" className="notice">
          {s.remaining > 0 && active
            ? msg(
                'BAAG now asks these questions more precisely, so the answers of earlier rounds no longer count. Run the checks again.',
              )
            : msg(
                'Another version of BAAG also checked this. It asked other questions, so its answers do not count here.',
              )}{' '}
          {s.lost > 0 &&
            msg('Contradictions found in them:') +
              ' ' +
              (s.lostAbout.length === s.lost && s.lost <= 5
                ? s.lostAbout
                    .map(
                      ({ item, other }) =>
                        '«' + [item, ...(other ? [other] : [])].map(title).join(' · ') + '»',
                    )
                    .join(', ')
                : s.lost) +
              '.'}{' '}
          {s.lost > 0 &&
            strict &&
            active &&
            !c?.signoff &&
            (s.unasked > 0
              ? msg(
                  'They hold the candidate. BAAG has no question about some of them any more. Compare the texts and record a manual review.',
                )
              : msg('They hold the candidate until they are asked again or you record a manual review.'))}
        </p>
      )}
      {strict && active && !c?.signoff && s.oversized > 0 && (
        <small>{msg('Strict review: what is too long to send waits for the owner.')}</small>
      )}
      {owner && external && !measured && (
        <small className="missing">
          {msg('These questions were tried out with another model, so its answers can be worse:')}{' '}
          {route.name} · {route.model}. {msg('An administrator can choose the model in Connections:')}{' '}
          TypeSafe.ai · {evaluated.model}
        </small>
      )}
      {mine && <Progress run={mine} />}
      {late && waiting}
      {owner &&
        !!s.next.length &&
        !(mine && going) &&
        !late &&
        (external ? (
          <div className="inspectionRun">
            <div>
              <b>
                {route.name} · {route.model}
              </b>
              <small>
                {more
                  ? words(
                      s.batches.flat().length,
                      msg('question left'),
                      msg('questions left (2–4)'),
                      msg('questions left'),
                    ) +
                    ' · ' +
                    words(s.batches.length, msg('call'), msg('calls (2–4)'), msg('calls'))
                  : msg('Questions in this batch') + ' ' + s.next.length}{' '}
                · {msg('Calls left in the limit')} {left}
              </small>
            </div>
            {!offer && (
              <div className="flow wrap">
                {more && (
                  <button
                    className="btn primary"
                    disabled={!left || busy || going}
                    onClick={() => prepare(true)}
                  >
                    {msg('Check all remaining')}
                  </button>
                )}
                <button
                  className={more ? 'btn' : 'btn primary'}
                  disabled={!left || busy || going}
                  onClick={() => prepare(false)}
                >
                  {busy ? msg('Checking…') : more ? msg('Only the first call') : msg('Review batch')}
                </button>
              </div>
            )}
            {!left && (
              <small>
                {msg('External call limit reached.')}{' '}
                {work.quotas.decision?.reset
                  ? msg('Next reset') + ' ' + when(work.quotas.decision.reset)
                  : ''}
              </small>
            )}
            {offer && (
              <div className="stack sendReview">
                <p>
                  {msg('This sends the inputs and questions below to')} <b>{route.host}</b>.{' '}
                  {offer.all
                    ? msg('They may contain private text. Each call is charged even if it fails.')
                    : msg(
                        'They may contain private text. One attempt is charged even if the request fails.',
                      )}
                </p>
                {offer.all && (
                  <p>
                    <b>
                      {words(
                        offer.calls.reduce((n, c) => n + c.questions, 0),
                        msg('question'),
                        msg('questions (2–4)'),
                        msg('questions'),
                      )}{' '}
                      · {words(offer.calls.length, msg('call'), msg('calls (2–4)'), msg('calls'))}
                    </b>{' '}
                    · {msg('Characters of your text')} {offer.size.toLocaleString(locale)}.{' '}
                    {msg('The calls go one after another. You can stop at any time.')}
                  </p>
                )}
                {offer.later > 0 && (
                  <p>
                    {msg('The call limit is not enough for all questions. The rest stay for later:')}{' '}
                    {offer.later}
                  </p>
                )}
                {offer.withoutTables > 0 && (
                  <p>
                    {msg(
                      'Questions that go without the tables of their rules, because they are too long',
                    )}{' '}
                    · {offer.withoutTables}
                  </p>
                )}
                {offer.calls.length > 1 ? (
                  <Group title={msg('Exact inputs and questions')} rows={offer.calls}>
                    <Rows items={offer.calls}>
                      {({ packet, questions }, i) => (
                        <Probe
                          key={i}
                          name="sentCall"
                          summary={msg('Call') + ' ' + (i + 1) + ' · ' + questions}
                        >
                          {() => <pre>{JSON.stringify(packet, null, 2)}</pre>}
                        </Probe>
                      )}
                    </Rows>
                  </Group>
                ) : (
                  <details>
                    <summary>{msg('Exact inputs and questions')}</summary>
                    <pre>{JSON.stringify(offer.calls[0].packet, null, 2)}</pre>
                  </details>
                )}
                {left > 0 && left < offer.calls.length && (
                  <p className="danger">
                    {msg('The call limit no longer covers this list. Close it and open it again.')}
                  </p>
                )}
                <div className="flow wrap">
                  <button className="btn" onClick={() => show(undefined)}>
                    {msg('Cancel')}
                  </button>
                  <button
                    className="btn primary"
                    disabled={busy || left < offer.calls.length || going}
                    onClick={() => (offer.all ? sendAll(offer) : void send({ offer }))}
                  >
                    {offer.all ? msg('Send all these calls') : msg('Send one batch')}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <small>
            {msg(
              'For batch review assign Jev, Gemini Decision or another decision model in Connections. You can review these questions manually.',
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
          {msg('Start from the top. Rules with tables and items that most depends on come first.')}{' '}
          {!strict && msg('These questions are advice. You can release without finishing them.')}
        </small>
      )}
      {!!findings.length && (
        <div className="inspectionRows">
          <b>
            {!s.conflicts
              ? msg('Look at these places: they do not say what happens on failure.')
              : findings.some((r) => r.verdict === 'missing')
                ? msg(
                    'Look at these places: the texts contradict each other, one of them is unclear, or nothing says what happens on failure.',
                  )
                : msg(
                    'Look at these places: the texts contradict each other, or one of them is unclear.',
                  )}
          </b>
          <Rows items={findings}>{probe}</Rows>
        </div>
      )}
      {s.clear && <p>{msg('The model found no contradiction and no missing outcome.')}</p>}
      {active && s.checked > 0 && (
        <small>
          {msg(
            'In our trials about half of the marked places were real problems, and about one contradiction in seven stayed unnoticed.',
          )}
        </small>
      )}
      {groups.map((g) => (
        <Group key={g.title} {...g}>
          <Rows items={g.rows}>{probe}</Rows>
        </Group>
      ))}
      {rounds.length > 0 && (
        <details>
          <summary>
            {msg('Review rounds')} · {rounds.length}
          </summary>
          {rounds.map((r, i) => (
            <small key={i}>
              {when(r.time)} · {r.author} · {r.model} · {r.answers.length} · {r.rubric}{' '}
              {r.wording === 'clarify-1' && msg('Rephrased')}
              {r.from && ' · ' + msg('from an earlier check')}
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
                'Review all conflicts and unchecked items. Record why the current requirements are acceptable. Formal errors still block release.',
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
                disabled={busy || going || late || !reason.trim()}
                onClick={() =>
                  void send({ cmd: { op: 'signoff', candidate: c.id, review: c.review, reason } }, () =>
                    write(''),
                  )
                }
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
                'Strict mode requires a full pass without conflicts, or a written manual review. Missing outcomes are warnings. Changing this setting resets manual reviews on open candidates.',
              )}
            </small>
            <div>
              <button
                className="btn"
                disabled={busy || going}
                onClick={() =>
                  void send({ cmd: { op: 'strict', previous: !!p.strict, enabled: !p.strict } })
                }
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
