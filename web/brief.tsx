import { useState } from 'react'
import { ArrowRight, ChevronRight, GitCommitHorizontal } from 'lucide-react'
import { type Candidate, type Project, find } from '../src/workflow.ts'
import { type Item } from '../src/graph.ts'
import { journeys, reviewBase, summary } from '../src/review.ts'
import { RichText } from './text.tsx'
import { words } from './api.ts'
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

export function Brief({ p, c, open }: { p: Project; c: Candidate; open: (k: string) => void }) {
  const [actor, select] = useState('')
  const base = reviewBase(p, c)
  const report = summary(base.graph, c.graph)
  const { counts, changes, affected, immediate, inScope, coverage } = report
  const records = c.refs.map((r) => ({ r, b: find(p.branches, r.id) }))
  const edits = records.flatMap(({ r, b }) => b.versions.slice(1, r.rev)).sort((a, b) => b.time - a.time)
  const routes = journeys(c.graph).filter(
    ({ process, steps, actors, examples }) =>
      !c.base || [process, ...steps, ...actors, ...examples].some(inScope),
  )
  const speakers = c.graph.filter((n) => routes.some((r) => r.actors.includes(n)))
  const highlights = changes.slice(0, 5)
  const show = (n: Item) => (
    <button key={n.id} className="textBtn" onClick={() => open(n.id)}>
      {n.title}
      <ChevronRight />
    </button>
  )
  const warnings = c.advice?.filter((a) => a.label !== 'entailment') ?? []
  return (
    <>
      <section className="brief">
        <h4>
          {c.base
            ? 'От R' + c.base + ' к R' + (c.base + 1)
            : 'Первый релиз · ' + c.graph.length + ' элементов'}
        </h4>
        <h2>
          {base.imported
            ? changes.length
              ? 'Что изменилось после импорта'
              : 'Исходное описание без правок'
            : 'Что изменится'}
        </h2>
        {base.imported && changes.length === 0 ? (
          <>
            <p>
              Весь снимок первой ветки входит в решение. Откройте процесс ниже, чтобы увидеть действия
              участников и связанные примеры.
            </p>
            <div className="counts">
              {(['domain', 'process', 'screen', 'example'] as const).map((kind, i) => (
                <div key={kind}>
                  <b>{c.graph.filter((n) => n.kind === kind).length}</b>
                  {['Области', 'Процессы', 'Экраны', 'Примеры'][i]}
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            {base.imported && (
              <p>
                В решение входит весь снимок. Отдельно показаны правки к первой версии ветки из{' '}
                {base.graph.length} элементов.
              </p>
            )}
            <div className="counts">
              <div>
                <b>{counts.added}</b> Добавлено
              </div>
              <div>
                <b>{counts.modified}</b> Изменено
              </div>
              <div>
                <b>{counts.removed}</b> Удалено
              </div>
              <div>
                <b>{immediate.size}</b> Прямые зависимости
              </div>
            </div>
          </>
        )}
        {highlights.map(({ from, to, kind, id }) => (
          <div key={id} className="briefRow">
            <small>{kind}</small>
            {to ? show(to) : <span>{from!.title}</span>}
          </div>
        ))}
        {changes.length > 5 && <small>Ещё {changes.length - 5} в сравнении ниже</small>}
        {affected.size > 0 && (
          <details>
            <summary>
              Что перепроверить · напрямую {immediate.size}, косвенно {affected.size - immediate.size}
            </summary>
            <p>
              Это связанные места, которые могут потребовать внимания. Полные пути в обеих версиях
              доступны в сравнении.
            </p>
            {c.graph.filter((n) => immediate.has(n.id)).map(show)}
          </details>
        )}
        {edits.length > 0 && (
          <details>
            <summary>История подготовки · {edits.length}</summary>
            {edits.map((v, i) => (
              <p className="briefRow" key={i}>
                <GitCommitHorizontal size={16} />
                {v.author} · {v.note}
              </p>
            ))}
          </details>
        )}
      </section>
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
      <section className="panel stack">
        <h3>Что проверено</h3>
        <p>
          В примерах задано {words(coverage.cells, 'ожидание', 'ожидания', 'ожиданий')} к таблицам и{' '}
          {words(coverage.numbers, 'числовое условие', 'числовых условия', 'числовых условий')}. Платформа
          проверила структуру и сопоставила эти значения с правилами.
        </p>
        <p>
          Примеров без автоматической проверки результата —{' '}
          <b>
            {coverage.examples - coverage.formal} из {coverage.examples}
          </b>
          . Проверьте формулировки, исключения и полноту вручную. Здесь нет результатов испытаний самой
          реализации.
        </p>
        {!!warnings.length && (
          <div className="notice warning">
            Сравнения с неопределённым результатом или возможным противоречием · {warnings.length}. См.
            подсказки ниже.
          </div>
        )}
        {c.issues.length > 0 && (
          <div className="notice warning">
            Требуют исправления · {c.issues.length}. Решение заблокировано.
          </div>
        )}
      </section>
    </>
  )
}
