import { Brief, Expectations, Processes } from './brief.tsx'
import { reviewBase, summary } from '../src/review.ts'
import { useMemo, useState } from 'react'
import { largeGraph } from './library.tsx'
import { RichText } from './text.tsx'
import { startAuthentication } from '@simplewebauthn/browser'
import {
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  LockKeyhole,
  ChevronRight,
  BookOpen,
  Copy,
  GitBranch,
  FileCheck2,
  CircleHelp,
  ArrowRight,
  Undo2,
  History,
} from 'lucide-react'
import { type Graph, type Issue, relations, diff, impact, uid } from '../src/graph.ts'
import { type Candidate, type Project, type Release, releaseGraph } from '../src/workflow.ts'
import { api, when, words, type Me } from './api.ts'
import { Dialog, Message, Tag } from './ui.tsx'

export function Checks({ issues, g, pick }: { issues: Issue[]; g: Graph; pick: (id: string) => void }) {
  return (
    <div className="stack">
      <div className={'notice ' + (issues.length ? 'warning' : 'success')}>
        {issues.length ? <AlertTriangle /> : <CheckCircle2 />}
        {issues.length ? 'Нужно исправить: ' + issues.length : 'Структура и формальные примеры проверены'}
      </div>
      {issues.map((e, i) => {
        const n = g.find((n) => n.id === e.id)
        return (
          <button key={i} type="button" onClick={() => n && pick(n.id)} className="issue">
            <span>
              {n && <b>{n.title}</b>}
              {e.message}
            </span>
            {n && <ChevronRight />}
          </button>
        )
      })}
      <small>
        Проверка не доказывает полноту описания. Условия в свободном тексте и исключения нужно прочитать
        отдельно.
      </small>
    </div>
  )
}
export function Changes({ before, after }: { before: Graph; after: Graph }) {
  const [q, search] = useState('')
  const [limit, more] = useState(20)
  const changes = diff(before, after),
    paths = impact(before, after)
  const filtered = q
    ? changes.filter((c) =>
        [c.id, c.from?.title, c.to?.title].join(' ').toLowerCase().includes(q.toLowerCase()),
      )
    : changes
  return (
    <div className="stack">
      <h3>Изменения · {changes.length}</h3>
      {!changes.length && <p>Нет отличий от исходного снимка.</p>}
      {changes.length > 20 && (
        <input
          aria-label="Найти изменение"
          placeholder="Код или название изменения"
          value={q}
          onChange={(e) => {
            search(e.target.value)
            more(20)
          }}
        />
      )}
      {q && !filtered.length && <p>Нет подходящих изменений</p>}
      {filtered.slice(0, limit).map((c) => (
        <details key={c.id}>
          <summary>
            <Tag kind={(c.to ?? c.from)!.kind} iconOnly />
            {c.id.length < 16 && <small>{c.id}</small>}
            {(c.to ?? c.from)!.title}
            <small>{c.kind}</small>
          </summary>
          {[
            { item: c.from, graph: before },
            { item: c.to, graph: after },
          ].map(({ item: n, graph }, i) =>
            n ? (
              <div key={i} className={'delta ' + (i ? 'after' : 'before')}>
                <b>
                  {i ? 'Станет' : 'Было'} · {n.title}
                </b>
                <div>{n.text}</div>
                {n.notes?.map((note, j) => (
                  <details key={j}>
                    <summary>{note.title}</summary>
                    <div>{note.text}</div>
                    <small>{note.source}</small>
                  </details>
                ))}
                <Expectations item={n} />
                {n.context && <div>Контекст · {n.context}</div>}
                {n.links.map((l, j) => (
                  <div key={j}>
                    {relations[l.type]} → {graph.find((v) => v.id === l.to)?.title ?? l.to}
                  </div>
                ))}
                {n.table && (
                  <div>
                    {n.table.rows.map((r) => (
                      <div key={r.id}>
                        {r.min == null ? '−∞' : r.min + (r.lower ? ' ≤' : ' <')} x{' '}
                        {r.max == null ? '+∞' : (r.upper ? '≤ ' : '< ') + r.max} {n.table?.unit} →{' '}
                        {r.result}
                      </div>
                    ))}
                  </div>
                )}
                {n.sample && (
                  <div>
                    {n.sample.input} → {n.sample.expected}
                  </div>
                )}
                {n.source && <small>{n.source}</small>}
              </div>
            ) : null,
          )}
        </details>
      ))}
      {limit < filtered.length && (
        <button className="btn" onClick={() => more(limit + 20)}>
          Показать ещё · осталось {filtered.length - limit}
        </button>
      )}
      {(['before', 'after'] as const).map(
        (key, i) =>
          paths[key].length > 0 && (
            <details className="callout stack paths" key={key} open={paths[key].length < 12}>
              <summary>
                {i ? 'Зависимости в новой версии' : 'Зависимости в основе'} · {paths[key].length}
              </summary>
              {paths[key].map((p) => (
                <small key={p.join('/')}>
                  {p.map((k) => (i ? after : before).find((n) => n.id === k)?.title).join(' → ')}
                </small>
              ))}
            </details>
          ),
      )}
    </div>
  )
}

export function ReleaseDialog({
  c,
  p,
  me,
  close,
  finish,
}: {
  c: Candidate
  p: Project
  me: Me
  close: () => void
  finish: (num: number) => Promise<void>
}) {
  const [proof, setProof] = useState<any>(null),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [uncertain, pending] = useState(false)
  const base = 'projects/' + p.id + '/'
  const key = 'intent:' + p.id + ':' + c.id + ':' + c.review
  const [intent] = useState(() => sessionStorage.getItem(key) ?? uid())
  const identity = { candidate: c.id, review: c.review, intent }
  async function request(action: 'init' | 'sign' | 'lookup') {
    setBusy(true)
    setError('')
    try {
      if (action === 'init') {
        const next = await api(base + 'confirm', identity)
        setProof(next)
        sessionStorage.setItem(key, intent)
        return
      }
      let result: Release
      if (action === 'lookup') {
        result = await api<Release>(base + 'receipt', identity)
      } else {
        const response = proof.options
          ? await startAuthentication({ optionsJSON: proof.options })
          : undefined
        pending(true)
        result = await api<Release>(base + 'publish', {
          ...identity,
          code: proof.code,
          password: response ? undefined : password,
          response,
        })
      }
      sessionStorage.removeItem(key)
      await finish(result.num)
    } catch (err: any) {
      if (err.status && err.status < 500) {
        pending(false)
        setProof(null)
        setPassword('')
      }
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title="Подтверждение выпуска" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void request(uncertain ? 'lookup' : proof ? 'sign' : 'init')
        }}
      >
        <h3>
          {p.name} · RC-{c.num}
        </h3>
        <strong>{c.name}</strong>
        <div className="callout stack">
          {c.base ? 'R' + c.base + ' → R' + (c.base + 1) : 'Первая версия R1'} · Проверка №{c.review}
          <span>
            Вы утверждаете всю спецификацию · {words(c.graph.length, 'элемент', 'элемента', 'элементов')}
          </span>
          {c.refs.map((r) => (
            <small key={r.id}>
              Ветка «{p.branches.find((b) => b.id === r.id)?.name}» · версия {r.rev}
            </small>
          ))}
          <small>
            Сохранится новая версия. Включённые ветки закроются. Заданий, внешней поставки и расходов нет.
          </small>
        </div>
        {uncertain ? (
          <p>Результат нужно сверить по тому же намерению. Нового выпуска при сверке не будет.</p>
        ) : proof ? (
          <>
            <small>Подтвердите до {new Date(proof.expires).toLocaleTimeString('ru-RU')}.</small>
            {proof.options ? (
              <p>Подтвердите решение своим ключом доступа.</p>
            ) : (
              <label>
                Пароль владельца · локальная проверка
                <input
                  autoFocus
                  required
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            )}
          </>
        ) : (
          <label className="check">
            <input type="checkbox" required /> Я понимаю состав и последствия выпуска и принимаю эти
            требования
          </label>
        )}
        <Message error={error} />
        <footer>
          <button type="button" className="btn" disabled={busy} onClick={close}>
            Отмена
          </button>
          <button className="btn primary" disabled={busy}>
            <LockKeyhole />
            {uncertain
              ? 'Проверить статус'
              : proof
                ? 'Выпустить R' + (c.base + 1)
                : 'Запросить подтверждение'}
          </button>
        </footer>
        {!me.user?.passkey && (
          <small>
            На этом стенде действует подтверждение паролем. В настройках можно привязать ключ WebAuthn.
          </small>
        )}
      </form>
    </Dialog>
  )
}
export function Report({
  preview,
  c,
  p,
  open,
  owner,
  write,
  reject,
  recheck,
  publish,
  exportRelease,
  copy,
}: {
  c: Candidate
  p: Project
  open: (k: string) => void
  owner: boolean
  write: boolean
  reject: (reason?: string) => void
  recheck: () => void
  publish: () => void
  preview: boolean
  exportRelease: () => void
  copy: () => void
}) {
  const from = releaseGraph(p, c.base)
  const base = reviewBase(p, c)
  const report = useMemo(() => summary(base.graph, c.graph), [base.graph, c.graph])
  const records = c.refs.map((r) => ({ r, b: p.branches.find((x) => x.id === r.id)! }))
  const edits = records.flatMap(({ r, b }) => b.versions.slice(1, r.rev)).sort((a, b) => b.time - a.time)
  const questions = records.flatMap(({ r, b }) => b.versions[r.rev - 1].questions)
  const warnings = c.advice?.filter((v) => v.label !== 'entailment') ?? []
  const { coverage, changes, immediate, affected } = report
  const unchecked = coverage.examples - coverage.formal
  const target = 'R' + (c.published ?? c.base + 1)
  const active = !preview && !c.published && !c.stale && !c.rejection
  const size = words(c.graph.length, 'элемент', 'элемента', 'элементов')
  const changed = words(changes.length, 'правка', 'правки', 'правок')
  const release = c.published ? p.releases[c.published - 1] : undefined
  return (
    <div className="document decision">
      <header className="reviewHeading">
        <div className="spread">
          {preview ? <span className="pill">Предпросмотр кандидата</span> : <small>{when(c.time)}</small>}
          <button className="subtle" onClick={copy}>
            <Copy />
            Скопировать ссылку
          </button>
        </div>
        <h1>
          {release
            ? 'Спецификация ' + target
            : !c.base
              ? 'Первая спецификация проекта «' + p.name + '»'
              : 'Обновление спецификации «' + p.name + '»'}
        </h1>
        <p className="candidateName">{c.name}</p>
      </header>
      <section className="decisionScope">
        <FileCheck2 />
        <div>
          <strong>
            {release
              ? 'Выпущена вся версия'
              : preview
                ? 'Пример первого выпуска'
                : c.stale || c.rejection
                  ? 'Состав этого кандидата'
                  : 'Что вы утверждаете'}
          </strong>
          <p>
            {!c.base ? (
              <>
                Вся первая версия требований · <b>{size}</b>.{' '}
              </>
            ) : (
              <>
                Все требования {target} на основе R{c.base} · <b>{size}</b>.{' '}
              </>
            )}
            {base.imported && changes.length > 0 && (
              <>
                {report.counts.modified === changes.length ? (
                  <>
                    Из них после загрузки изменили <b>{changes.length}</b>.{' '}
                  </>
                ) : (
                  <>
                    Правок после загрузки · <b>{changes.length}</b>.{' '}
                  </>
                )}
              </>
            )}
            {!!c.base && (
              <>
                Изменений по сравнению с R{c.base} · {changes.length}.{' '}
              </>
            )}
            Решение касается и будущих функций, если они описаны в версии. Оно не запускает разработку и
            публикацию кода.
          </p>
        </div>
      </section>
      {preview && (
        <div className="callout stack">
          <p>Это пример из открытого репозитория. В рабочую базу ничего не записано.</p>
          <a className="subtle" href="/?setup=mcp&template=baag">
            Подключить агента к своей копии BAAG <ChevronRight />
          </a>
        </div>
      )}
      {c.rejection && <p className="notice warning">Возвращено с замечанием · {c.rejection}</p>}
      {c.stale && (
        <p className="notice warning">Кандидат устарел. Соберите актуальные версии веток заново.</p>
      )}
      {c.issues.length > 0 && <Checks issues={c.issues} g={c.graph} pick={open} />}
      <div className="decisionGrid">
        <div className="guideColumn">
          <Brief
            {...{ c, report, open }}
            imported={base.imported}
            reject={active && owner ? reject : undefined}
          />
        </div>
        <aside className="factsColumn">
          <section className="factBox">
            <h3>{release ? 'Результат выпуска' : active ? 'После утверждения' : 'Условия выпуска'}</h3>
            <div>
              <FileCheck2 />
              <p>
                {release ? 'Сохранена' : 'Сохранится'} версия требований <b>{target}</b>.
              </p>
            </div>
            <div>
              <GitBranch />
              <p>
                {records.length === 1 ? (
                  <>
                    Ветка «{records[0].b.name}» {release ? 'закрыта' : 'закроется'}.
                  </>
                ) : (
                  <>Включённые ветки {release ? 'закрыты' : 'закроются'}.</>
                )}{' '}
                Дальнейшие правки пойдут в новую ветку.
              </p>
            </div>
            <div>
              <ShieldCheck />
              <p>Платные модели не вызываются. Деньги не списываются.</p>
            </div>
            <div>
              <History />
              <p>История сохраняется. Вернуть прежнее содержание можно через новую версию.</p>
            </div>
          </section>
          <section className="factBox checksBox">
            <h3>Что проверила система</h3>
            <div>
              {c.issues.length ? (
                <AlertTriangle className="orange" />
              ) : (
                <CheckCircle2 className="green" />
              )}
              <p>
                {c.issues.length
                  ? 'Остались замечания. Выпуск заблокирован.'
                  : 'При проверке структуры и формальных условий ошибок не найдено.'}
              </p>
            </div>
            <div>
              <CircleHelp />
              <p>
                {coverage.examples > 0 ? (
                  <>
                    Примеров с проверяемым результатом —{' '}
                    <b>
                      {coverage.formal} из {coverage.examples}
                    </b>
                    . {unchecked > 0 && <>Остальные требуют ручной оценки. </>}
                  </>
                ) : (
                  'Нет примеров с проверяемым результатом. '
                )}
                Полноту требований и работу продукта эта проверка не подтверждает.
              </p>
            </div>
            {warnings.length > 0 && (
              <p className="orange">
                Сомнительные результаты сравнения · {warnings.length}. Проверьте подсказки ниже.
              </p>
            )}
            {active && write && (
              <button className="subtle" onClick={recheck}>
                Проверить снова
              </button>
            )}
          </section>
          {largeGraph(c.graph) && (
            <button className="btn contentsButton" onClick={() => open('')}>
              <BookOpen />
              Открыть содержание
              <ArrowRight />
            </button>
          )}
        </aside>
      </div>
      {questions.length > 0 && (
        <section className="panel stack">
          <h3>Вопросы при подготовке</h3>
          {questions.map((q) => (
            <div key={q.id}>
              <strong>{q.body}</strong>
              <p>{q.answer ?? 'Ответа пока нет'}</p>
            </div>
          ))}
        </section>
      )}
      <div className="evidence">
        <h2>Проверить подробности</h2>
        {base.imported && !!changes.length && (
          <details>
            <summary>
              Что исправили после загрузки <small>{changed}</small>
            </summary>
            <Changes before={base.graph} after={c.graph} />
          </details>
        )}
        <details>
          <summary>
            {c.base ? 'Все изменения с R' + c.base : 'Весь состав первой версии'}
            <small>{c.base ? changed : size}</small>
          </summary>
          <Changes before={from} after={c.graph} />
        </details>
        <details>
          <summary>
            Как действуют участники <small>Процессы и примеры</small>
          </summary>
          <Processes {...{ c, report, open }} />
        </details>
        {affected.size > 0 && (
          <details>
            <summary>
              Какие связи стоит перепроверить{' '}
              <small>
                {immediate.size} прямых · {affected.size - immediate.size} косвенных
              </small>
            </summary>
            <p>Связь указывает на возможное влияние. Полные пути доступны в сравнении.</p>
            {c.graph
              .filter((n) => immediate.has(n.id))
              .map((n) => (
                <button key={n.id} className="textBtn" onClick={() => open(n.id)}>
                  {n.title}
                  <ChevronRight />
                </button>
              ))}
          </details>
        )}
        <details>
          <summary>
            История подготовки и проверки <small>Проверка №{c.review}</small>
          </summary>
          <div className="stack">
            <p>
              Автор кандидата · {c.author} · {when(c.time)}
            </p>
            {records.map(({ r, b }) => (
              <p key={r.id}>
                «{b.name}» · версия {r.rev}
              </p>
            ))}
            {edits.map((e, i) => (
              <p key={i}>
                {e.author} · {e.note}
              </p>
            ))}
            <p>
              Ожиданий к таблицам · {coverage.cells}. Числовых примеров · {coverage.numbers}.
            </p>
            {!c.advice?.length && <p>Сохранённых сравнений формулировок от моделей нет.</p>}
          </div>
        </details>
      </div>
      {!!c.advice?.length && (
        <section className="panel stack">
          <h3>Подсказки при подготовке</h3>
          <small>
            До 20 последних сравнений выбранных версий на момент сборки. Каждую пару нужно оценить с
            учётом контекста. Они не определяют допуск.
          </small>
          {c.advice.map((v, i) => (
            <details key={i}>
              <summary>
                {
                  {
                    contradiction: 'Возможно противоречие',
                    entailment: 'Возможно следование',
                    neutral: 'Проверить вручную',
                  }[v.label]
                }
              </summary>
              <div className="delta stack">
                {[v.source, v.target].map((k) => {
                  const n = c.graph.find((x) => x.id === k)!
                  return (
                    <div key={k}>
                      <strong>{n.title}</strong>
                      <RichText text={n.text} pick={open} />
                    </div>
                  )
                })}
                <small>
                  {v.author} · {when(v.time)} · {v.model} · {v.rubric} ·{' '}
                  {p.branches.find((b) => b.id === v.branch)?.name} v{v.revision}
                </small>
              </div>
            </details>
          ))}
        </section>
      )}
      {release && (
        <div className="notice success">
          <ShieldCheck />
          Выпущен {target} · {release.owner} · {when(release.time)}
        </div>
      )}
      {owner && release && (
        <section className="callout stack">
          <div className="spread wrap">
            <strong>Снимок {target} для Git</strong>
            <button className="btn" onClick={exportRelease}>
              Выгрузить {target} для Git
            </button>
          </div>
          <small>
            Файл включает все тексты и связи этой версии. Проверьте содержание перед публикацией. Секреты
            подключений и другие версии не выгружаются.
          </small>
        </section>
      )}
      {active && owner && (
        <section id="owner-decision" tabIndex={-1} className="ownerAction">
          <h2>Ваше решение</h2>
          <p>
            {c.issues.length ? (
              'Сначала нужно исправить замечания.'
            ) : (
              <>
                Вы принимаете всё описание «{p.name}» как {target}. Если какое-то условие непонятно,
                верните кандидата с комментарием. Ветка останется открытой.
              </>
            )}
          </p>
          <div className="flow wrap">
            <button className="btn" onClick={() => reject()}>
              <Undo2 />
              Вернуть с замечанием
            </button>
            <button className="btn primary" onClick={publish} disabled={!!c.issues.length}>
              <ShieldCheck />
              Утвердить релиз
            </button>
          </div>
          <small>Для выпуска потребуется отдельное личное подтверждение.</small>
        </section>
      )}
    </div>
  )
}
