import { useState } from 'react'
import { startRegistration } from '@simplewebauthn/browser'
import { KeyRound, Copy, ShieldCheck } from 'lucide-react'
import { uid, type Item, type Graph } from '../src/graph.ts'
import { type Branch } from '../src/workflow.ts'
import { api, type Me, type Workspace, when } from './api.ts'
import { roles, Dialog, Message } from './ui.tsx'

type Common = {
  work: Workspace
  me: Me
  run: (fn: () => Promise<unknown>) => void
  busy: boolean
  reload: () => Promise<Workspace>
}
const names = {
  local: 'MiniLM · локально',
  gemini: 'Gemini Decision',
  jev: 'TypeSafe Jev',
  llm: 'LLM · предложить редакцию',
}
const labels = {
  contradiction: 'Возможно противоречие',
  neutral: 'Нужно проверить вручную',
  entailment: 'Второе следует из первого',
}
type Provider = keyof typeof names
type Result = Workspace['evaluations'][number]['result']
const options = Object.keys(names) as Provider[]
export function Advisor({
  current,
  me,
  work,
  graph,
  branch,
  close,
  error,
  run,
  busy,
  question,
  draft,
  reload,
}: Common & {
  current: Item
  graph: Graph
  branch: Branch
  close: () => void
  error: string
  question: (other: Item) => void
  draft: (s: string) => void
}) {
  const others = graph.filter((n) => n.id !== current.id && n.text.trim())
  const [target, choose] = useState(
    others.find((n) => n.links.some((l) => l.to === current.id))?.id ?? others[0]?.id,
  )
  const [provider, useProvider] = useState<Provider>(
    options.find((k) => me.models[k] && (k === 'local' || work.role === 'owner')) ?? 'local',
  )
  const [result, set] = useState<Result>(null)
  const [pinned] = useState(branch.versions.length)
  const stale = pinned !== branch.versions.length || branch.state !== 'open'
  const other = others.find((n) => n.id === target)
  const llm = provider === 'llm'
  const remote = provider !== 'local' && !(llm && me.models.localDraft)
  const budget = !remote || me.models.limit > work.calls
  return (
    <Dialog title="Проверка смысла" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          run(async () => {
            set(null)
            const { result } = await api('projects/' + work.p.id + '/evaluate', {
              intent: uid(),
              branch: branch.id,
              revision: branch.versions.length,
              provider,
              source: current.id,
              target: llm ? undefined : target,
              consent: true,
            })
            set(result)
            await reload()
          })
        }}
      >
        {stale && <p className="notice warning">Ветка изменилась. Откройте сравнение заново.</p>}
        <label>
          Модель
          <select
            disabled={busy}
            value={provider}
            onChange={(e) => {
              useProvider(e.target.value as Provider)
              set(null)
            }}
          >
            {options.map((k) => (
              <option key={k} disabled={k !== 'local' && work.role !== 'owner'} value={k}>
                {k === 'llm' && me.models.localDraft ? 'LLM · локальный черновик' : names[k]}
                {me.models[k] ? '' : ' · отключена'}
              </option>
            ))}
          </select>
        </label>
        {!llm && (
          <label>
            Сравнить с
            <select
              disabled={busy}
              value={target ?? ''}
              onChange={(e) => {
                choose(e.target.value)
                set(null)
              }}
            >
              {!others.length && <option value="">Нужен второй текст</option>}
              {others.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="callout stack">
          <b>{current.title}</b>
          <span>{current.text}</span>
          {!llm && other && (
            <>
              <b>{other.title}</b>
              <span>{other.text}</span>
            </>
          )}
        </div>
        <small>
          Для анализа будут переданы только тексты описаний. Таблицы условий проверяются отдельно.
          Результат увидят участники проекта.
        </small>
        {!me.models[provider] ? (
          <p className="notice warning">
            Модель не подключена. Проверьте формулировки вручную или включите её в настройках запуска.
          </p>
        ) : !budget ? (
          <p className="notice warning">Лимит обращений в проекте исчерпан.</p>
        ) : (
          remote && (
            <label className="check" key={provider + target}>
              <input required type="checkbox" />
              Разрешаю передать текст на{' '}
              {llm
                ? me.models.llmHost
                : provider === 'gemini'
                  ? 'aiplatform.googleapis.com'
                  : 'api.typesafe.ai'}{' '}
              для {me.models[provider]} и использовать один вызов. Возможны расходы.
            </label>
          )
        )}
        {result && (
          <div className="notice stack" role="status">
            {'label' in result ? (
              <>
                <b>{labels[result.label]}</b>
                {Object.entries(result.scores).map(([k, x]) => (
                  <small key={k}>
                    {
                      {
                        contradiction: 'Противоречие',
                        entailment: 'Следование',
                        neutral: 'Недостаточно данных',
                      }[k]
                    }{' '}
                    · {(100 * x).toFixed(1)}%
                  </small>
                ))}
                <small>
                  Это оценка модели. Если есть сомнения, задайте вопрос владельцу. Автоматической
                  блокировки нет.
                </small>
                {other && (
                  <button
                    type="button"
                    disabled={stale || busy}
                    className="subtle"
                    onClick={() => question(other)}
                  >
                    Уточнить у владельца
                  </button>
                )}
              </>
            ) : result.text === current.text ? (
              <small>Модель вернула исходный текст без изменений.</small>
            ) : (
              <>
                <b>Предложение</b>
                {result.text}
                <small>
                  Перед сохранением сверьте исходный смысл, числа и исключения. Предложение не меняет
                  таблицу и примеры.
                </small>
                <button
                  disabled={stale || busy}
                  type="button"
                  className="btn"
                  onClick={() => draft(result.text)}
                >
                  Перенести в редактор
                </button>
              </>
            )}
          </div>
        )}
        <Message error={error} />
        <footer>
          <button type="button" className="btn" onClick={close}>
            Закрыть
          </button>
          <button
            className="btn primary"
            disabled={
              busy ||
              stale ||
              !me.models[provider] ||
              !budget ||
              !current.text.trim() ||
              (!llm && !target)
            }
          >
            {busy ? 'Анализ…' : llm ? 'Предложить текст' : 'Сравнить'}
          </button>
        </footer>
      </form>
    </Dialog>
  )
}
export function Settings({
  work,
  me,
  run,
  busy,
  refresh,
  reload,
}: Common & { refresh: () => Promise<Me> }) {
  const [pass, secret] = useState('')
  const [name, login] = useState(''),
    [role, grant] = useState('viewer')
  const [scope, allow] = useState('read')
  const [token, reveal] = useState(''),
    [invite, link] = useState('')
  const [copied, copy] = useState('')
  const owner = work.role === 'owner'
  function connect(data: unknown, done?: (v: string) => void) {
    run(async () => {
      const { token } = await api('projects/' + work.p.id + '/connect', data)
      done?.(token)
      copy('')
      await reload()
    })
  }
  const show = (text: string, clear: (v: string) => void) => (
    <div className="callout stack">
      <code>{text}</code>
      <div className="spread">
        <button
          className="subtle"
          onClick={() =>
            run(async () => {
              await navigator.clipboard.writeText(text)
              copy(text)
            })
          }
        >
          <Copy />
          {copied === text ? 'Скопировано' : 'Копировать'}
        </button>
        <button
          className="subtle"
          onClick={() => {
            clear('')
            copy('')
          }}
        >
          Скрыть
        </button>
      </div>
    </div>
  )
  return (
    <>
      <section className="panel stack">
        <h3>Подтверждение релиза</h3>
        {me.user?.passkey ? (
          <div className="notice success">
            <ShieldCheck />
            Ключ доступа привязан
          </div>
        ) : (
          <>
            <small>
              {me.localPassword
                ? 'Для локального теста разрешён пароль.'
                : 'Выпуск доступен после регистрации ключа доступа.'}{' '}
              После привязки для выпуска всегда понадобится этот ключ. Восстановление пока недоступно.
            </small>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                run(async () => {
                  const start = await api('passkey/start', { password: pass })
                  secret('')
                  const response = await startRegistration({ optionsJSON: start.options })
                  await api('passkey/finish', { response, code: start.code })
                  await refresh()
                })
              }}
            >
              <label>
                Пароль учётной записи
                <input
                  required
                  type="password"
                  autoComplete="current-password"
                  value={pass}
                  onChange={(e) => secret(e.target.value)}
                />
              </label>
              <button className="btn" disabled={busy}>
                <KeyRound />
                Привязать ключ доступа
              </button>
            </form>
          </>
        )}
      </section>
      <section className="panel stack">
        <h3>Участники проекта</h3>
        {work.members.map((m) => (
          <div key={m.user} className="spread">
            <strong>{m.name}</strong>
            {!owner || m.role === 'owner' ? (
              roles[m.role]
            ) : (
              <select
                value={m.role}
                aria-label={'Доступ ' + m.name}
                disabled={busy}
                onChange={(e) => connect({ op: 'role', user: m.user, role: e.target.value })}
              >
                <option value="editor">Редактор</option>
                <option value="viewer">Читатель</option>
                <option value="remove">Закрыть доступ</option>
              </select>
            )}
          </div>
        ))}
        {owner && (
          <>
            <small>
              Ссылка действует два дня и открывается на том же компьютере. Передайте её лично.
            </small>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                connect({ op: 'invite', name, role }, (v) => link(me.origin + '/#invite=' + v))
              }}
            >
              <div className="flow wrap">
                <input
                  aria-label="Логин участника"
                  placeholder="Логин участника"
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => login(e.target.value)}
                />
                <select aria-label="Роль" value={role} onChange={(e) => grant(e.target.value)}>
                  <option value="viewer">Читатель</option>
                  <option value="editor">Редактор</option>
                </select>
                <button className="btn" disabled={busy}>
                  Пригласить
                </button>
              </div>
            </form>
            {invite && show(invite, link)}
          </>
        )}
      </section>
      <section className="panel stack">
        <h3>Подключение MCP</h3>
        <code>{me.origin}/mcp</code>
        <small>
          Streamable HTTP · Authorization: Bearer. Токен выдаётся на 30 дней и показывается один раз.
          Выпуск через MCP закрыт.
        </small>
        <div className="flow wrap">
          <select aria-label="Права MCP" value={scope} onChange={(e) => allow(e.target.value)}>
            <option value="read">Только чтение</option>
            {work.role !== 'viewer' && <option value="write">Подготовка изменений</option>}
          </select>
          <button className="btn" disabled={busy} onClick={() => connect({ op: 'key', scope }, reveal)}>
            Создать токен
          </button>
        </div>
        {token && show(token, reveal)}
        {work.keys.map((k) => (
          <div className="spread" key={k.id}>
            <small>
              {k.scope} · {k.id} · до {when(k.expires)}
            </small>
            <button
              className="subtle"
              disabled={busy}
              onClick={() => {
                reveal('')
                connect({ op: 'revoke', key: k.id })
              }}
            >
              Отозвать
            </button>
          </div>
        ))}
      </section>
      <section className="panel stack">
        <h3>Модели</h3>
        {options.map((k) => (
          <div className="spread" key={k}>
            {names[k]}
            <small>{me.models[k] ?? 'Отключена'}</small>
          </div>
        ))}
        <small>
          Внешние вызовы · {work.calls} из {me.models.limit}. Параметры подключения задаются при запуске
          сервера.
        </small>
        {work.evaluations.map((e) => (
          <details key={e.id}>
            <summary>
              {e.provider === 'draft-local' ? 'Локальный черновик' : names[e.provider as Provider]} · v
              {e.revision} <small>{when(e.time)}</small>
            </summary>
            <div className="delta">
              {e.source} {e.target && ' → ' + e.target} ·{' '}
              {e.result ? ('label' in e.result ? labels[e.result.label] : e.result.text) : e.status}
            </div>
          </details>
        ))}
      </section>
    </>
  )
}
