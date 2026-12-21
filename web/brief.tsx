import { companion } from './companion.ts'
import type { Presentation } from '../src/presentation.ts'
import { useEffect, useState } from 'react'
import { ArrowRight, ChevronRight, BookOpen, MessageSquareText, Lightbulb } from 'lucide-react'
import { type Candidate } from '../src/workflow.ts'
import { type Item, labels } from '../src/graph.ts'
import { journeys, type summary } from '../src/review.ts'
import { RichText } from './text.tsx'
import './brief.css'

export function Expectations({ item }: { item: Item }) {
  if (!item.assertions) return null
  return (
    <div className="callout stack">
      <strong>Ожидания к таблице</strong>
      {item.assertions.map((v, i) => (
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
          {c.base ? 'Затронутые процессы' : 'Как устроен продукт'} · {routes.length}
        </h3>
        {!!speakers.length && (
          <select
            className="actorSelect"
            aria-label="Процессы участника"
            value={actor}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">Все участники</option>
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
          ? 'Откройте процесс для просмотра шагов, участников и проверочных примеров.'
          : 'В новом снимке нет связанных процессов. Проверьте изменения и удалённые связи.'}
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
                    <h4>Связанные примеры</h4>
                    {examples.map(show)}
                  </div>
                )}
                <button className="subtle" onClick={() => open(process.id)}>
                  Весь процесс <ArrowRight />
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
  c,
  report,
  open,
  imported,
}: {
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
        <h2>Что описано в первой версии</h2>
        <p>Выдержки из спецификации. Остальные требования доступны в полном составе ниже.</p>
        {overview.map((n) => (
          <section key={n.id} className="topic">
            <small>{labels[n.kind]}</small>
            <h3>{n.title}</h3>
            <div className="excerpt">
              <RichText text={n.text} pick={open} />
            </div>
            <button className="subtle" onClick={() => open(n.id)}>
              Открыть полностью <ChevronRight />
            </button>
          </section>
        ))}
      </div>
    )
  return (
    <div className="topics">
      <h2>{c.base ? 'Что поменяется по сравнению с R' + c.base : 'Что изменилось в черновике'}</h2>
      {entries.map(({ from, to, kind, id }) => (
        <section key={id} className="topic">
          <small>
            {kind} · {labels[(to ?? from)!.kind]}
          </small>
          <h3>{(to ?? from)!.title}</h3>
          {from && to && from.text === to.text ? (
            <p>Описание осталось прежним. Сверьте другие поля, материалы и связи в сравнении ниже.</p>
          ) : (
            <>
              {from && (
                <div className="excerpt">
                  <small>Было</small>
                  <RichText text={from.text} />
                </div>
              )}
              {to && (
                <div className="excerpt">
                  <small>В этой версии</small>
                  <RichText text={to.text} pick={open} />
                </div>
              )}
            </>
          )}
          {to && (
            <button className="subtle" onClick={() => open(id)}>
              Открыть требование <ChevronRight />
            </button>
          )}
        </section>
      ))}
      {entries.length < report.changes.length && (
        <p>
          Показаны первые {entries.length} из {report.changes.length}. Все изменения доступны в сравнении
          ниже.
        </p>
      )}
    </div>
  )
}

export function Brief({
  c,
  report,
  open,
  reject,
  imported,
}: {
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
  if (!guide) return <PlainBrief {...{ c, report, open, imported }} />
  const items = new Map(c.graph.map((n) => [n.id, n]))
  const stage = { planned: 'В планах', available: 'Уже доступно', requirement: 'Требование' }
  return (
    <div className="topics">
      <div className="guideLead">
        <h2>{c.base ? 'Что изменится' : 'Как будет работать продукт'}</h2>
        <p>{guide.overview}</p>
        {c.presentation && (
          <small className="guideBy">
            Пояснение и сведения о готовности предоставил автор · {c.author}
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
            <summary>Пример и требования</summary>
            <p>{topic.example}</p>
            <div className="sources">
              {topic.items.map((key) => {
                const n = items.get(key)!
                return (
                  <button key={key} onClick={() => open(key)}>
                    <BookOpen />
                    {n.title}
                    {(c.base || imported) && report.direct.has(key) && <small>Правка</small>}
                  </button>
                )
              })}
            </div>
            {reject && (
              <button
                className="subtle"
                onClick={() => reject(('Уточнить «' + topic.title + '». ').slice(0, 130))}
              >
                <MessageSquareText />
                Вернуть для уточнения
              </button>
            )}
          </details>
        </section>
      ))}
      {!c.published && (
        <div className="decisionQuestion">
          <Lightbulb />
          <div>
            <h3>Вопрос перед решением</h3>
            <p>{guide.consideration}</p>
          </div>
        </div>
      )}
      <small className="guideBy">
        {!c.presentation && 'Пояснение команды BAAG к этому снимку. '}При расхождении с требованиями
        верните кандидата для уточнения.
      </small>
    </div>
  )
}
