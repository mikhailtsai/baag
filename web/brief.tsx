import { changeKind } from './terms.ts'
import { msg } from './i18n.ts'
import { companion } from './companion.ts'
import type { Presentation } from '../src/presentation.ts'
import { useEffect, useState } from 'react'
import { ArrowRight, ChevronRight, BookOpen, MessageSquareText, Lightbulb } from 'lucide-react'
import { releaseName } from '../src/development.ts'
import { type Candidate, type Project } from '../src/workflow.ts'
import { type Item } from '../src/graph.ts'
import { labels } from './terms.ts'
import { journeys, type summary } from '../src/review.ts'
import { RichText } from './text.tsx'
import './brief.css'

export function Expectations({ item }: { item: Item }) {
  if (!item.assertions && !item.choices) return null
  return (
    <div className="callout stack">
      {item.choices && (
        <>
          <strong>{msg('Scenario actions')}</strong>
          {item.choices.map((c, i) => (
            <div key={i}>
              <b>{c.label}</b> → {c.outcome} <small>· {c.source}</small>
              {c.path && (
                <small>
                  {msg('Scenario path')} · {c.path.join(' → ')}
                </small>
              )}
            </div>
          ))}
        </>
      )}
      {item.assertions && <strong>{msg('Expected table values')}</strong>}
      {item.assertions?.map((v, i) => (
        <div key={i}>
          {v.rule} · {v.row} · <b>{v.column}</b> → {v.expected}
        </div>
      ))}
    </div>
  )
}

type Open = (id: string) => void
type Comparison = ReturnType<typeof summary>

export function Processes({ c, report, open }: { c: Candidate; report: Comparison; open: Open }) {
  const [actor, select] = useState('')
  const { inScope } = report
  const routes = journeys(c.graph).filter(
    ({ process, steps, actors, examples }) =>
      !c.base || [process, ...steps, ...actors, ...examples].some(inScope),
  )
  const speakers = c.graph.filter((n) => routes.some((r) => r.actors.includes(n)))
  const show = (n: Item) => (
    <button key={n.id} className="textBtn" onClick={() => open(n.id)}>
      {n.title}
      <ChevronRight />
    </button>
  )
  return (
    <section className="panel stack">
      <div className="spread wrap">
        <h3>
          {c.base ? msg('Affected processes') : msg('How the product works')} · {routes.length}
        </h3>
        {!!speakers.length && (
          <select
            className="actorSelect"
            aria-label={msg('Processes by actor')}
            value={actor}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">{msg('All actors')}</option>
            {speakers.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title}
              </option>
            ))}
          </select>
        )}
      </div>
      <small>
        {routes.length
          ? msg('Open a process to explore its steps, actors, and examples.')
          : msg('This snapshot has no linked processes. Review changes and removed links.')}
      </small>
      <div className="briefRoutes">
        {routes
          .filter((r) => !actor || r.actors.some((n) => n.id === actor))
          .map(({ process, steps, actors, examples }) => (
            <details key={process.id}>
              <summary>
                {process.title}
                <small>{actors.map((n) => n.title).join(' · ')}</small>
              </summary>
              <div className="stack">
                <RichText text={process.text} pick={open} />
                {steps.map((step) => (
                  <div key={step.id}>
                    {show(step)}
                    <small>
                      {actors
                        .filter((n) => n.links.some((l) => l.type === 'acts' && l.to === step.id))
                        .map((n) => n.title)
                        .join(', ')}
                    </small>
                    <RichText text={step.text} pick={open} />
                  </div>
                ))}
                {examples.length > 0 && (
                  <div>
                    <h4>{msg('Related examples')}</h4>
                    {examples.map(show)}
                  </div>
                )}
                <button className="subtle" onClick={() => open(process.id)}>
                  {msg('Full process')} <ArrowRight />
                </button>
              </div>
            </details>
          ))}
      </div>
    </section>
  )
}

// If the author did not attach a narrative, use actual entries and version
// comparisons. A link, a title or a count alone cannot tell us product intent.
function PlainBrief({
  p,
  c,
  report,
  open,
  imported,
}: {
  p: Project
  c: Candidate
  report: Comparison
  open: Open
  imported: boolean
}) {
  const goals = c.graph.filter((n) => n.kind === 'goal')
  const processes = c.graph.filter((n) => n.kind === 'process')
  const examples = c.graph.filter((n) => n.kind === 'example')
  const first = [...goals.slice(0, 1), ...processes.slice(0, 1), ...examples.slice(0, 1)]
  const overview = first.length ? first : c.graph.slice(0, 3)
  const entries = c.base || imported ? report.changes.slice(0, 4) : []
  if (!entries.length)
    return (
      <div className="topics">
        <h2>{msg('What the first version covers')}</h2>
        <p>{msg('Excerpts from the specification. See the complete requirements below.')}</p>
        {overview.map((n) => (
          <section key={n.id} className="topic">
            <small>{labels[n.kind]}</small>
            <h3>{n.title}</h3>
            <div className="excerpt">
              <RichText text={n.text} pick={open} />
            </div>
            <button className="subtle" onClick={() => open(n.id)}>
              {msg('Read in full')} <ChevronRight />
            </button>
          </section>
        ))}
      </div>
    )
  return (
    <div className="topics">
      <h2>
        {c.base ? msg('Changes since|title') + ' ' + releaseName(p, c.base) : msg('Changes to the draft')}
      </h2>
      {entries.map(({ from, to, kind, id }) => (
        <section key={id} className="topic">
          <small>
            {changeKind(kind)} · {labels[(to ?? from)!.kind]}
          </small>
          <h3>{(to ?? from)!.title}</h3>
          {from && to && from.text === to.text ? (
            <p>
              {msg('The description is unchanged. Compare other fields, materials, and links below.')}
            </p>
          ) : (
            <>
              {from && (
                <div className="excerpt">
                  <small>{msg('Before')}</small>
                  <RichText text={from.text} />
                </div>
              )}
              {to && (
                <div className="excerpt">
                  <small>{msg('In this version')}</small>
                  <RichText text={to.text} pick={open} />
                </div>
              )}
            </>
          )}
          {to && (
            <button className="subtle" onClick={() => open(id)}>
              {msg('Open requirement')} <ChevronRight />
            </button>
          )}
        </section>
      ))}
      {entries.length < report.changes.length && (
        <p>
          {msg('Showing the first')} {entries.length} {msg('of')} {report.changes.length}
          {msg('. See all changes in the comparison below.')}{' '}
        </p>
      )}
    </div>
  )
}

export function Brief({
  p,
  c,
  report,
  open,
  reject,
  imported,
}: {
  p: Project
  c: Candidate
  imported: boolean
  report: Comparison
  open: Open
  reject?: (msg: string) => void
}) {
  const [matched, set] = useState<Presentation>()
  useEffect(() => {
    let current = true
    if (!c.presentation && !c.base)
      void companion(c.graph)
        .then((value) => {
          if (current) set(value)
        })
        .catch(() => {
          if (current) set(undefined)
        })
    return () => {
      current = false
    }
  }, [c])
  const guide = c.presentation ?? matched
  if (!guide) return <PlainBrief {...{ p, c, report, open, imported }} />
  const items = new Map(c.graph.map((n) => [n.id, n]))
  const stage = {
    planned: msg('Planned'),
    available: msg('Available now'),
    requirement: msg('Requirement'),
  }
  return (
    <div className="topics">
      <div className="guideLead">
        <h2>{c.base ? msg('What will change') : msg('How the product will work')}</h2>
        <p>{guide.overview}</p>
        {c.presentation && (
          <small className="guideBy">
            {msg('Explanation and availability supplied by the author ·')} {c.author}
          </small>
        )}
      </div>
      {guide.topics.map((topic, i) => (
        <section key={i} className="topic">
          <div className="topicTitle">
            <span className={'phase ' + topic.stage}>{stage[topic.stage]}</span>
            <h3>{topic.title}</h3>
          </div>
          <p>{topic.outcome}</p>
          <details className="moreStory">
            <summary>{msg('Example and requirements')}</summary>
            <p>{topic.example}</p>
            <div className="sources">
              {topic.items.map((key) => {
                const n = items.get(key)!
                return (
                  <button key={key} onClick={() => open(key)}>
                    <BookOpen />
                    {n.title}
                    {(c.base || imported) && report.direct.has(key) && <small>{msg('Edit')}</small>}
                  </button>
                )
              })}
            </div>
            {reject && (
              <button
                className="subtle"
                onClick={() => reject((msg('Clarify «') + topic.title + '». ').slice(0, 130))}
              >
                <MessageSquareText />
                {msg('Return for clarification')}{' '}
              </button>
            )}
          </details>
        </section>
      ))}
      {!c.published && (
        <div className="decisionQuestion">
          <Lightbulb />
          <div>
            <h3>{msg('Before you decide')}</h3>
            <p>{guide.consideration}</p>
          </div>
        </div>
      )}
      <small className="guideBy">
        {!c.presentation && msg('The BAAG team prepared this guide for this snapshot.') + ' '}
        {msg(
          'If the guide conflicts with the requirements, return the candidate for clarification.',
        )}{' '}
      </small>
    </div>
  )
}
