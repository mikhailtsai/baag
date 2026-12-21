import { useState, type FormEvent } from 'react'
import {
  CheckCircle2,
  Cpu,
  Image,
  Layers3,
  Plus,
  Route as Routing,
  SlidersHorizontal,
  Sparkles,
  TextCursorInput,
  Unplug,
  Waypoints,
  ShieldCheck,
  CodeXml,
  Orbit,
  Server,
} from 'lucide-react'
import type { Assignment, Effort, Job, Provider, Route } from '../src/providers.ts'
import { api, when } from './api.ts'
import { uid } from '../src/graph.ts'
import type { Common } from './settings.tsx'
import { Dialog, Message } from './ui.tsx'
import './models.css'

export const taskNames = {
  decision: 'Смысловые проверки',
  draft: 'Черновики текста',
  vision: 'Анализ изображений',
}
const tasks = Object.keys(taskNames) as Job[]
const guidance = {
  decision: 'Сравнить условия и найти возможные противоречия',
  draft: 'Предложить редакцию описания в карточке',
  vision: 'Разобрать загруженный скриншот или схему',
}
const levels: Record<Effort, string> = {
  auto: 'Как у модели',
  minimal: 'Минимальная',
  low: 'Низкая',
  medium: 'Средняя',
  high: 'Высокая',
  xhigh: 'Очень высокая',
  max: 'Максимальная',
}
const environments: Record<string, [string, typeof Cpu, string]> = {
  opencode: ['#20283b', CodeXml, 'Ключ OpenCode Console'],
  openai: ['#116462', Orbit, 'Ключ API OpenAI'],
  jev: ['#db652a', Layers3, 'Ключ TypeSafe.ai для Jev'],
  gemini: ['#4176e5', Sparkles, 'Токен доступа Google Cloud'],
  openrouter: ['#6258cc', Routing, 'Ключ API OpenRouter'],
  local: ['#20827a', Cpu, ''],
  llm: ['#715ccf', Waypoints, ''],
}
function Brand({ id }: { id: string }) {
  const [color, Icon] = environments[id] ?? ['#426399', Server]
  return (
    <span className="providerMark" style={{ background: color + '12', color }}>
      <Icon size={20} />
    </span>
  )
}
export function modelTitle(model: string) {
  const names: Record<string, string> = {
    'multilingual-MiniLMv2-L6-mnli-xnli@ca5daf3-int8': 'MiniLM · NLI',
    'qwen3-1.7b-local': 'Qwen3 1.7B',
    'gemini-decision-2': 'Gemini Decision 2',
    'gemini-3.5-flash': 'Gemini 3.5 Flash',
    'jev-latest': 'Jev (latest)',
    'gpt-6.3-astra': 'GPT-6.3 Astra',
    'gpt-5-mini': 'GPT-5 mini',
  }
  return Object.hasOwn(names, model) ? names[model] : model
}
const tag = (r: Assignment | null) => (r ? [r.provider, r.model].join('|') : '')
type Command = Record<string, unknown>
type Save = (command: Command) => Promise<void>
function Connection({
  provider: p,
  save,
  close,
  busy,
  uses,
}: {
  provider: Provider | null
  save: Save
  close: () => void
  busy: boolean
  uses: string[]
}) {
  const [error, setError] = useState('')
  const [remove, warn] = useState(false)
  const [url, setUrl] = useState('http://host.docker.internal:11434/v1')
  const native = p?.source === 'custom' || p?.source === 'local'
  const existing = p && p.source !== 'missing'
  const credentials = !!p && !!environments[p.id]?.[2]
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const command: Command = !p
      ? {
          op: 'local',
          details: {
            name: data.get('name'),
            url,
            model: data.get('model'),
            vision: data.has('vision'),
            reasoning: data.has('reasoning'),
          },
        }
      : remove
        ? { op: 'disconnect', provider: p.id }
        : data.get('secret')
          ? {
              op: 'connect',
              provider: p.id,
              secret: data.get('secret'),
              project: data.get('project') || undefined,
            }
          : { op: 'enable', provider: p.id }
    try {
      await save(command)
      close()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <Dialog title={p?.name ?? 'Локальный провайдер'} close={close}>
      <form autoComplete="off" onSubmit={submit}>
        {p ? (
          <>
            <div className="flow">
              <Brand id={p.id} />
              <div>
                <b>{p.host}</b>
                <small>{p.profiles.map((v) => modelTitle(v.model)).join(' · ')}</small>
              </div>
            </div>
            {remove ? (
              <div className="notice warning">
                {p.source === 'stored'
                  ? 'Сохранённый ключ будет удалён.'
                  : p.source === 'custom'
                    ? 'Локальное подключение будет удалено.'
                    : 'Подключение будет выключено. Настройки сервера сохранятся.'}{' '}
                {uses.length
                  ? 'Останутся без модели во всех проектах — ' + uses.join(', ') + '.'
                  : 'Нет активных назначений.'}
              </div>
            ) : (
              <>
                {existing && (
                  <p>
                    {p.source === 'environment'
                      ? 'Доступ задан на сервере.'
                      : p.source === 'stored'
                        ? 'Ключ сохранён. Введите новый, если хотите заменить его.'
                        : (p.url ?? 'Подключение доступно в локальной установке.')}{' '}
                    {uses.length > 0 && 'Используется для задач — ' + uses.join(', ') + '.'}
                  </p>
                )}
                {credentials && (
                  <>
                    {p.id === 'gemini' && (
                      <label>
                        Идентификатор проекта Google Cloud
                        <input
                          name="project"
                          defaultValue={p.project}
                          required
                          placeholder="my-project"
                        />
                      </label>
                    )}
                    <label>
                      {environments[p.id][2]}
                      <input
                        type="password"
                        autoComplete="new-password"
                        name="secret"
                        required={!existing || p.enabled}
                        placeholder={existing ? 'Новый ключ' : 'Вставьте секрет'}
                        maxLength={8192}
                      />
                    </label>
                    <small>
                      Секрет хранится на сервере. После сохранения выберите модель для задачи и проверьте
                      соединение. {p.id === 'gemini' && 'Токен нужно обновлять до истечения срока.'}
                    </small>
                  </>
                )}
                {existing && p.enabled && (
                  <div>
                    <button type="button" className="subtle red" onClick={() => warn(true)}>
                      <Unplug />
                      Отключить провайдера
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <p>
              Для сервера с API Chat Completions на этой машине. В Docker адрес хоста —
              host.docker.internal.
            </p>
            <label>
              Название
              <input required name="name" maxLength={48} placeholder="Например, Ollama" />
            </label>
            <label>
              Адрес API
              <input type="url" value={url} required onChange={(e) => setUrl(e.target.value)} />
            </label>
            <label>
              Идентификатор модели
              <input required name="model" placeholder="Точное имя на сервере" />
            </label>
            <label className="check">
              <input type="checkbox" name="vision" />
              Принимает изображения
            </label>
            <label className="check">
              <input type="checkbox" name="reasoning" />
              Принимает reasoning_effort (low, medium, high)
            </label>
            <small>
              Подключение без ключа. Допустимы loopback и шлюз Docker. Проверьте, что сервер доступен из
              контейнера редактора.
            </small>
          </>
        )}
        <Message error={error} />
        <footer>
          <button type="button" className="btn" onClick={close}>
            Закрыть
          </button>
          {(!native || !p?.enabled || remove) && (
            <button className="btn primary" disabled={busy}>
              {remove
                ? 'Отключить'
                : !p
                  ? 'Добавить'
                  : !existing
                    ? 'Подключить'
                    : p.enabled
                      ? 'Заменить ключ'
                      : 'Включить'}
            </button>
          )}
        </footer>
      </form>
    </Dialog>
  )
}

function JobRow({
  job,
  providers,
  active,
  choice,
  save,
  busy,
  probe,
  limited,
  blocked,
}: {
  job: Job
  providers: Provider[]
  active: Route | null
  choice: Assignment | null
  save: Save
  busy: boolean
  probe: () => Promise<void>
  limited: boolean
  blocked: boolean
}) {
  const [plan, change] = useState<Assignment | null>(active ? choice : null)
  const [confirm, ask] = useState<string>()
  const [message, notify] = useState('')
  const [error, fail] = useState('')
  const candidates = providers.flatMap((p) =>
    p.profiles.filter((m) => m.jobs.includes(job)).map((m) => ({ p, m })),
  )
  const current = candidates.find(({ p, m }) => plan?.provider === p.id && plan.model === m.model)
  const dirty = tag(plan) !== tag(choice) || plan?.effort !== choice?.effort
  const unavailable = !!plan && !current?.p.enabled
  const Icon = { decision: ShieldCheck, draft: TextCursorInput, vision: Image }[job]
  const title = taskNames[job]
  const reset = () => {
    ask(undefined)
    fail('')
    notify('')
  }
  async function act(authorized = false) {
    if (!dirty && active && !active.local && !authorized) {
      ask(active.key)
      return
    }
    reset()
    try {
      if (dirty) await save({ op: 'assign', job, choice: plan })
      else {
        await probe()
        notify('Получен корректный ответ на тестовый запрос.')
      }
    } catch (e) {
      fail((e as Error).message)
    }
  }
  return (
    <div className="assignment">
      <div className="taskFields">
        <div className="jobName">
          <Icon size={18} />
          <div>
            <b>{title}</b>
            <small>{guidance[job]}</small>
          </div>
        </div>
        <label>
          <span>Провайдер и модель</span>
          <select
            title={current?.m.model}
            aria-label={'Модель · ' + title}
            disabled={busy}
            value={tag(plan)}
            onChange={(e) => {
              reset()
              const next = candidates.find(({ p, m }) => p.id + '|' + m.model === e.target.value)
              change(next ? { provider: next.p.id, model: next.m.model, effort: 'auto' } : null)
            }}
          >
            <option value="">Не назначена</option>
            {candidates.map(({ p, m }) => (
              <option key={p.id + m.model} value={p.id + '|' + m.model} disabled={!p.enabled}>
                {p.name} · {modelTitle(m.model)}
                {!p.enabled ? ' — подключите' : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Рассуждение</span>
          <select
            aria-label={'Рассуждение · ' + title}
            value={plan?.effort ?? 'auto'}
            disabled={busy || !current?.m.levels.length}
            onChange={(e) => {
              reset()
              if (plan) change({ ...plan, effort: e.target.value as Effort })
            }}
          >
            <option value="auto">
              {!current ? '—' : !current.m.levels.length ? 'Недоступно' : levels.auto}
            </option>
            {current?.m.levels.map((l) => (
              <option value={l} key={l}>
                {levels[l]}
              </option>
            ))}
          </select>
        </label>
        {dirty ? (
          <button className="btn primary" disabled={busy || unavailable} onClick={() => act()}>
            Сохранить
          </button>
        ) : (
          <button
            className="btn"
            aria-label="Проверить соединение"
            onClick={() => act()}
            disabled={!active || busy || limited || blocked}
          >
            Проверить
          </button>
        )}
      </div>
      {unavailable ? (
        <small>Подключение стало недоступно. Выберите другую модель.</small>
      ) : dirty ? (
        <div className="jobHint">
          Изменение для всех проектов{' '}
          <button
            className="subtle"
            onClick={() => {
              reset()
              change(choice)
            }}
          >
            Отменить
          </button>
        </div>
      ) : blocked ? (
        <small>Использование запрещено настройками этого проекта.</small>
      ) : limited ? (
        <small>Внешние вызовы недоступны. Проверьте лимит ниже.</small>
      ) : (
        !active && (
          <small>
            {candidates.some((c) => c.p.enabled)
              ? 'Доступны совместимые модели. Выберите одну из списка.'
              : 'Подключите подходящего провайдера и выберите модель.'}
          </small>
        )
      )}
      {message && (
        <div className="notice success" role="status">
          <CheckCircle2 />
          {message}
        </div>
      )}
      <Message error={error} />
      {active && confirm === active.key && (
        <div className="callout stack">
          <p>
            {active.host} получит {job === 'vision' ? 'тестовый PNG' : 'учебный текст'} и инструкцию.
            Используется один внешний вызов, возможны расходы.
          </p>
          <div className="flow">
            <button className="btn" onClick={reset}>
              Отмена
            </button>
            <button className="btn primary" disabled={busy} onClick={() => act(true)}>
              Разрешить один вызов
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function Models({ work, run, busy, reload }: Common) {
  const [connection, setConnection] = useState<Provider | null>()
  const [sending, send] = useState(false)
  const [status, tell] = useState('')
  const [error, fail] = useState('')
  const config = work.platform
  const policy = work.policy!
  const [cap, setCap] = useState(String(config?.limit ?? 0))
  const [limit, setLimit] = useState(policy.limit?.toString() ?? '')
  const url = 'projects/' + work.p.id + '/'
  const waiting = busy || sending
  async function save(command: Command) {
    send(true)
    tell('')
    fail('')
    try {
      await api(url + 'providers', { ...command, revision: config!.revision })
      await reload()
      tell(
        command.op === 'connect'
          ? 'Подключение сохранено. Назначьте модель для нужных задач.'
          : command.op === 'assign'
            ? 'Назначение сохранено для всех проектов.'
            : 'Настройки установки сохранены.',
      )
    } finally {
      send(false)
    }
  }
  function project(change: Partial<typeof policy>) {
    run(async () => {
      await api(url + 'models', { ...policy, ...change })
      await reload()
    })
  }
  return (
    <div className="modelPage">
      <div className="modelScope">
        <SlidersHorizontal size={16} />
        <b>Настройки платформы</b>
        <span>Для всех проектов этой установки</span>
      </div>
      {config && (
        <section>
          <div className="spread wrap">
            <h2>Провайдеры</h2>
            <button className="btn" onClick={() => setConnection(null)}>
              <Plus />
              Добавить локального провайдера
            </button>
          </div>
          <div className="providerGrid">
            {config.providers.map((p) => (
              <button
                key={p.id}
                className="providerCell"
                disabled={waiting}
                onClick={() => setConnection(p)}
              >
                <Brand id={p.id} />
                <div>
                  <b>{p.name}</b>
                  <small className={p.enabled ? 'connected' : ''}>
                    {p.enabled ? (
                      <>
                        <i />
                        {p.source === 'local'
                          ? 'Локально'
                          : p.source === 'custom'
                            ? 'Свой сервер'
                            : p.source === 'environment'
                              ? 'Из окружения'
                              : 'Ключ добавлен'}
                      </>
                    ) : p.source === 'missing' ? (
                      'Подключить'
                    ) : (
                      'Выключен'
                    )}
                  </small>
                </div>
                {p.enabled ? <SlidersHorizontal /> : <Plus />}
              </button>
            ))}
          </div>
          <details className="miniHelp">
            <summary>Как запустить встроенные модели</summary>
            <p>
              Выполните в каталоге BAAG. При запуске с генератором вместо LLM_URL используется локальный
              Qwen.
            </p>
            <pre>
              docker compose -f compose.yaml -f compose.decisions.yaml -f compose.generation.yaml up -d
              --build --wait
            </pre>
          </details>
        </section>
      )}
      {connection !== undefined && (
        <Connection
          provider={connection}
          uses={tasks
            .filter((j) => config?.assignments[j]?.provider === connection?.id)
            .map((j) => taskNames[j])}
          save={save}
          busy={waiting}
          close={() => {
            if (!waiting) setConnection(undefined)
          }}
        />
      )}
      {status && (
        <small role="status" className="savedModel">
          {status}
        </small>
      )}
      <section>
        <h2>Модели по задачам</h2>
        <p>
          Выберите, кто обрабатывает каждый тип запроса. Правила таблиц и права доступа всегда проверяет
          сама BAAG.
        </p>
        <div className="assignmentTable">
          {config ? (
            <>
              <div className="taskFields jobHeader">
                <span>Задача</span>
                <span>Провайдер и модель</span>
                <span>Рассуждение</span>
                <span />
              </div>
              {tasks.map((job) => {
                const task = config.tasks[job]
                return (
                  <JobRow
                    key={job + JSON.stringify(config.assignments[job]) + String(!!task)}
                    job={job}
                    active={task}
                    choice={config.assignments[job]}
                    providers={config.providers}
                    save={save}
                    busy={waiting}
                    limited={!!task && !task.local && work.calls >= work.models.limit}
                    blocked={
                      !!task &&
                      policy.disabled.includes(
                        job === 'decision' ? (task.provider as 'local' | 'jev' | 'gemini') : 'llm',
                      )
                    }
                    probe={async () => {
                      send(true)
                      try {
                        await api(url + 'evaluate', {
                          intent: uid(),
                          job,
                          routeKey: task!.key,
                          probe: true,
                          consent: true,
                        })
                      } finally {
                        await reload().finally(() => send(false))
                      }
                    }}
                  />
                )
              })}
            </>
          ) : (
            <div className="stack">
              <p>Подключения меняет владелец установки.</p>
              {tasks.map((j) => (
                <div key={j} className="spread">
                  {taskNames[j]}
                  <b>
                    {work.tasks[j]?.name ?? 'Не назначена'} {work.tasks[j]?.model}
                  </b>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
      <section className="panel stack">
        <h3>Внешние вызовы</h3>
        {config && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void save({ op: 'budget', limit: Number(cap) }).catch((e) => fail(e.message))
            }}
          >
            <div className="limitForm">
              <label>
                Общий предел на проект
                <input
                  type="number"
                  value={cap}
                  required
                  onChange={(e) => setCap(e.target.value)}
                  min={0}
                  max={config.cap ?? 1000000}
                />
              </label>
              <button className="btn" disabled={waiting}>
                Сохранить предел
              </button>
            </div>
            <small>
              0 отключает внешние запросы. Локальные модели доступны без лимита.
              {config.cap !== null && ' Предел сервера MODEL_CALL_LIMIT — ' + config.cap + '.'}
            </small>
          </form>
        )}
        <Message error={error} />
        <h3>Проект «{work.p.name}»</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            project({ limit: limit === '' ? null : Number(limit) })
          }}
        >
          <div className="limitForm">
            <label>
              Лимит проекта
              <input
                type="number"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                placeholder="Как в установке"
                min={0}
                max={work.available?.limit}
              />
            </label>
            <button className="btn" disabled={waiting}>
              Сохранить лимит
            </button>
          </div>
        </form>
        <small>
          Использовано {work.calls} из {work.models.limit} за весь срок проекта. Каждая попытка
          учитывается, включая тесты и ошибки.
        </small>
        {policy.disabled.length > 0 && (
          <div className="spread wrap">
            <small>Ранее отключены в проекте · {policy.disabled.join(', ')}</small>
            <button className="btn" disabled={waiting} onClick={() => project({ disabled: [] })}>
              Снять ограничения
            </button>
          </div>
        )}
        {work.tasks.decision?.provider === 'local' ? (
          <label className="check">
            <input
              type="checkbox"
              disabled={waiting}
              checked={policy.mcpCompare}
              onChange={(e) => project({ mcpCompare: e.target.checked })}
            />
            Разрешить локальное сравнение через MCP для токенов с правом подготовки
          </label>
        ) : (
          <small>Сравнение через MCP доступно только при назначенной локальной MiniLM.</small>
        )}
      </section>
      <details className="panel">
        <summary>Журнал запросов проекта · {work.evaluations.length}</summary>
        {work.evaluations.map((e) => (
          <div className="modelHistory" key={e.id}>
            <b>
              {e.assignment ? taskNames[e.assignment.job] + ' · ' + e.assignment.provider : e.provider}
            </b>{' '}
            · {e.revision ? 'v' + e.revision : 'проверка связи'} · {when(e.time)}
            <small>
              {e.assignment && modelTitle(e.assignment.model)}{' '}
              {e.assignment && e.assignment.effort !== 'auto' && ' · ' + levels[e.assignment.effort]} ·{' '}
              {
                (
                  {
                    ok: 'Готово',
                    failed: 'Ошибка',
                    pending: 'Выполняется',
                    interrupted: 'Прервано',
                  } as Record<string, string>
                )[e.status]
              }
            </small>
            {e.result && (
              <details>
                <summary>Результат</summary>
                <p>{'label' in e.result ? e.result.label : e.result.text}</p>
              </details>
            )}
          </div>
        ))}
      </details>
    </div>
  )
}
