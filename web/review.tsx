import { Brief, Expectations } from './brief.tsx'
import { reviewBase } from '../src/review.ts'
import { useState } from 'react'
import { largeGraph } from './library.tsx'
import { RichText } from './text.tsx'
import { startAuthentication } from '@simplewebauthn/browser'
import { AlertTriangle, CheckCircle2, ShieldCheck, LockKeyhole, ChevronRight } from 'lucide-react'
import { type Graph, type Issue, relations, diff, impact, uid } from '../src/graph.ts'
import { type Candidate, type Project, type Release, releaseGraph, stateOf } from '../src/workflow.ts'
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
          R{c.base} → R{c.base + 1} · Проверка №{c.review}
          <span>{words(c.graph.length, 'элемент', 'элемента', 'элементов')} · Только спецификация</span>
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
            <input type="checkbox" required /> Я проверил состав, изменения и условия вручную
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
  reject: () => void
  recheck: () => void
  publish: () => void
  preview: boolean
  exportRelease: () => void
  copy: () => void
}) {
  const from = releaseGraph(p, c.base)
  const base = reviewBase(p, c)
  return (
    <div className="document">
      <div className="spread wrap">
        <span className="pill">
          {preview ? 'Предпросмотр кандидата' : 'RC-' + c.num + ' · ' + stateOf(c)}
        </span>
        <button className="btn" onClick={copy}>
          Скопировать ссылку
        </button>
      </div>
      <h1>{c.name}</h1>
      {owner && c.published && (
        <section className="callout stack">
          <div className="spread wrap">
            <strong>Снимок R{c.published} для Git</strong>
            <button className="btn" onClick={exportRelease}>
              Выгрузить R{c.published} для Git
            </button>
          </div>
          <small>
            Файл включает все тексты и связи этой версии. Проверьте содержание перед публикацией. Секреты
            подключений и другие версии не выгружаются.
          </small>
        </section>
      )}
      {preview ? (
        <section className="callout stack">
          <p>
            Это обзор открытой спецификации из репозитория. Проверки выполнены в браузере. В рабочую базу
            ничего не записано. Для личного решения нужен кандидат в вашем проекте.
          </p>
          <div>
            <a className="subtle" href="/?setup=mcp&template=baag">
              Подключить агента к своей копии BAAG <ChevronRight />
            </a>
          </div>
        </section>
      ) : (
        <>
          <p>
            {c.author} · {when(c.time)} · {c.base ? 'Основа R' + c.base : 'Первый выпуск'}
          </p>
          <div className="callout stack">
            <strong>Только спецификация</strong>
            <small>
              Новая версия без заданий и расходов. После личного решения владельца состав нельзя будет
              изменить.
            </small>
            {c.refs.map((r) => {
              const b = p.branches.find((x) => x.id === r.id)!
              return (
                <div key={r.id}>
                  {b.name} · v{r.rev}
                  {b.versions[r.rev - 1].questions.map((q) => (
                    <small key={q.id}>
                      {q.body} — {q.answer ?? 'Открытый вопрос'}
                    </small>
                  ))}
                </div>
              )
            })}
          </div>
        </>
      )}
      {c.rejection && <p className="notice warning">Возвращено · {c.rejection}</p>}
      {c.stale && (
        <p className="notice warning">Состав устарел. Соберите актуальные версии веток заново.</p>
      )}
      <Brief key={c.id} {...{ p, c, open }} />
      {largeGraph(c.graph) ? (
        <section className="panel stack">
          <h3>Состав версии</h3>
          <small>
            Элементов · {c.graph.length} · Процессов ·{' '}
            {c.graph.filter((n) => n.kind === 'process').length} · Примеров ·{' '}
            {c.graph.filter((n) => n.kind === 'example').length}
          </small>
          <p>В режиме чтения можно изучить всю версию. Для возврата к решению выберите «Обзор».</p>
          {c.graph
            .filter((n) => n.kind === 'domain')
            .map((n) => (
              <button key={n.id} className="textBtn" onClick={() => open(n.id)}>
                <Tag kind={n.kind} iconOnly />
                {n.title}
                <ChevronRight />
              </button>
            ))}
          <button className="btn" onClick={() => open('')}>
            Открыть содержание
          </button>
        </section>
      ) : (
        c.graph
          .filter((n) => ['goal', 'process', 'rule', 'example'].includes(n.kind))
          .map((n) => (
            <section key={n.id} className="paragraph">
              <Tag kind={n.kind} />
              <h3>{n.title}</h3>
              <RichText text={n.text} pick={open} />
            </section>
          ))
      )}
      {base.imported && (
        <details open>
          <summary>Правки после импорта</summary>
          <Changes before={base.graph} after={c.graph} />
        </details>
      )}
      <details open={!base.imported}>
        <summary>Полное сравнение с {c.base ? 'R' + c.base : 'пустой спецификацией'}</summary>
        <Changes before={from} after={c.graph} />
      </details>
      {c.advice?.length ? (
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
      ) : (
        <small>
          В этом кандидате нет сохранённых сравнений формулировок. Прочитайте условия и исключения
          вручную.
        </small>
      )}

      <h3>Проверка №{c.review}</h3>
      <Checks issues={c.issues} g={c.graph} pick={open} />
      <div className="callout stack">
        <b>
          {p.name} · RC-{c.num} · {c.base ? 'от R' + c.base : 'первый выпуск'}
        </b>
        <small>
          Весь снимок · {c.graph.length} элементов. Личное решение владельца касается только спецификации.
          Запуск задач, публикация кода и списания не предусмотрены.
        </small>
      </div>
      {c.published ? (
        <div className="notice success">
          <ShieldCheck /> Выпущен R{c.published} · {p.releases[c.published - 1].owner} ·{' '}
          {when(p.releases[c.published - 1].time)}
        </div>
      ) : (
        !c.stale &&
        !c.rejection && (
          <div className="flow wrap">
            {write && (
              <button className="btn" onClick={recheck}>
                Проверить снова
              </button>
            )}
            {owner && (
              <>
                <button className="btn" onClick={reject}>
                  Вернуть с замечанием
                </button>
                <button className="btn primary" onClick={publish} disabled={c.issues.length > 0}>
                  Утвердить релиз
                </button>
              </>
            )}
          </div>
        )
      )}
    </div>
  )
}
