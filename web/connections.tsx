import { useState } from 'react'
import {
  ArrowRight,
  BrainCircuit,
  Cable,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Server,
  ShieldCheck,
  Unplug,
} from 'lucide-react'
import { uid } from '../src/graph.ts'
import { api, when } from './api.ts'
import { names, type Common } from './settings.tsx'
import './connections.css'

const tabs = [
  ['Агент MCP', Cable],
  ['Модели', BrainCircuit],
  ['Раннеры', Server],
] as const
const clients = ['Codex', 'Claude Code', 'OpenCode', 'Другой клиент'] as const
type Client = (typeof clients)[number]
const example = 'Студия открыта утром.'
export function connectionConfig(origin: string, client: Client) {
  const url = origin + '/mcp'
  if (client === 'Codex')
    return '[mcp_servers.baag]\nurl = "' + url + '"\nbearer_token_env_var = "BAAG_MCP_TOKEN"'
  if (client === 'Другой клиент') return 'Streamable HTTP\n' + url + '\nAuthorization: Bearer <токен>'
  const data =
    client === 'Claude Code'
      ? {
          mcpServers: {
            baag: { type: 'http', url, headers: { Authorization: 'Bearer ${BAAG_MCP_TOKEN}' } },
          },
        }
      : {
          mcp: {
            baag: {
              type: 'remote',
              url,
              oauth: false,
              headers: { Authorization: 'Bearer {env:BAAG_MCP_TOKEN}' },
            },
          },
        }
  return JSON.stringify(data, null, 2)
}

function Clip({ value, label = 'Копировать' }: { value: string; label?: string }) {
  const [state, update] = useState('')
  return (
    <button
      type="button"
      className="subtle"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          update('Скопировано')
        } catch {
          update('Выделите вручную')
        }
        setTimeout(() => update(''), 2000)
      }}
    >
      {state === 'Скопировано' ? <Check /> : <Copy />}
      {state || label}
    </button>
  )
}
function Snippet({ value, title }: { value: string; title: string }) {
  return (
    <div className="snippet">
      <div className="spread">
        <small>{title}</small>
        <Clip key={value} value={value} />
      </div>
      <pre>{value}</pre>
    </div>
  )
}
export function SetupIntro({
  first,
  logged,
  start,
}: {
  first: boolean
  logged: boolean
  start: () => void
}) {
  return (
    <section className="panel stack connectIntro">
      <Cable />
      <h2>Начните разговор с агентом</h2>
      <p>
        BAAG уже работает на этом компьютере. Подключите привычный клиент к проекту, чтобы вести
        спецификацию в чате. Для начала достаточно редактора и клиента с поддержкой MCP.
      </p>
      <ol>
        <li>Откройте проект или создайте свой с нуля.</li>
        <li>Выберите права и перенесите настройки в клиент.</li>
        <li>Попросите агента подготовить кандидата и дать ссылку.</li>
      </ol>
      <div>
        <button className="btn primary" onClick={start}>
          {first ? 'Создать проект для агента' : logged ? 'Перейти к проекту' : 'Войти в проект'}
          <ArrowRight />
        </button>
      </div>
      <small>
        Только владелец может лично утвердить релиз на сайте. Модели сервера и раннеры для работы через
        MCP не нужны.
      </small>
    </section>
  )
}

function Mcp({ me, work, busy, run, reload }: Common) {
  const [client, select] = useState<Client>('Codex')
  const [scope, allow] = useState(work.role === 'viewer' ? 'read' : 'write')
  const [token, setToken] = useState('')
  const [show, visible] = useState(false)
  const [revoke, confirm] = useState('')
  const own = work.keys.filter((k) => k.user === me.user?.id)
  const connected = own.filter((k) => k.lastUsed).sort((a, b) => b.lastUsed! - a.lastUsed!)[0]
  const path = 'projects/' + work.p.id + '/connect'
  const next =
    'Открой проект BAAG через MCP. Вызови versions и сообщи название проекта, права подключения и текущий релиз. Если есть initialDraft, передай его в read_spec. Если уже есть релиз, вызови read_spec с limit 20. Дай краткий обзор. Пока ничего не меняй.'
  const task =
    'Помоги мне описать продукт. Сначала уточни замысел и границы. Через versions выбери initialDraft до первого релиза или создай ветку от текущего релиза. При нескольких черновиках уточни выбор. Работай в этой ветке, сохраняя чужие правки. Проверь результат через review. Покажи открытые вопросы и последствия. Собери кандидата и дай ссылку для моего решения.'
  const file =
    client === 'Codex'
      ? '~/.codex/config.toml'
      : client === 'Claude Code'
        ? '.mcp.json'
        : client === 'OpenCode'
          ? 'opencode.json'
          : 'Настройки транспорта'
  return (
    <>
      <div className="connectionStatus">
        {connected ? <CheckCircle2 /> : <Cable />}
        <div>
          <b>
            {connected
              ? 'Клиент обращался к проекту'
              : own.length
                ? 'Ожидаем первый вызов инструмента'
                : 'Подключите своего агента'}
          </b>
          <small>
            {connected
              ? connected.label + ' · последний вызов ' + when(connected.lastUsed!)
              : 'Редактируйте в чате. Утверждайте на сайте. Модели BAAG для этого не нужны.'}
          </small>
        </div>
        <button className="btn" disabled={busy} onClick={() => run(reload)}>
          Обновить статус
        </button>
      </div>
      <section className="panel stack wiring">
        <h3>
          <span>1</span> Выберите клиент и права
        </h3>
        <div className="grid2">
          <label>
            Приложение
            <select
              disabled={!!token}
              value={client}
              onChange={(e) => {
                select(e.target.value as Client)
              }}
            >
              {clients.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label>
            Права MCP
            <select disabled={!!token} value={scope} onChange={(e) => allow(e.target.value)}>
              {work.role !== 'viewer' && <option value="write">Подготовка изменений</option>}
              <option value="read">Только чтение</option>
            </select>
          </label>
        </div>
        <p>
          {scope === 'write'
            ? 'Агент сможет читать проект, менять ветки, задавать вопросы и собирать кандидатов.'
            : 'Агент сможет читать проект, включая черновики и вопросы.'}{' '}
          Подключение действует 30 дней в одном проекте. Личные решения, расходы и настройки недоступны.
        </p>
        {token ? (
          <div className="callout stack">
            <strong>Сохраните токен сейчас</strong>
            <small>
              Повторно посмотреть его нельзя. Не вставляйте токен в чат, файл проекта или Git.
            </small>
            {show && <code className="oneTime">{token}</code>}
            <div className="flow wrap">
              <Clip value={token} label="Копировать токен" />
              <button className="btn" onClick={() => visible(!show)}>
                {show ? 'Скрыть' : 'Показать токен'}
              </button>
              <button
                className="btn"
                onClick={() => {
                  setToken('')
                  visible(false)
                }}
              >
                Токен сохранён
              </button>
            </div>
          </div>
        ) : (
          <div>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const result = await api(path, { op: 'key', label: client, scope })
                  setToken(result.token)
                  visible(false)
                  await reload()
                })
              }
            >
              <KeyRound />
              Создать токен
            </button>
          </div>
        )}
      </section>
      <section className="panel stack wiring">
        <h3>
          <span>2</span> Подключите {client === 'Другой клиент' ? 'клиент' : client}
        </h3>
        <p>
          {client !== 'Другой клиент' ? (
            <>
              Задайте <b>BAAG_MCP_TOKEN</b> в окружении процесса клиента. Добавьте этот блок к
              существующим настройкам и перезапустите клиент.
            </>
          ) : (
            'Выберите Streamable HTTP. Задайте значение заголовка в хранилище секретов клиента.'
          )}
        </p>
        <Snippet title={file} value={connectionConfig(me.origin, client)} />
        {client === 'Codex' && (
          <details>
            <summary>Добавить через Codex CLI</summary>
            <p>
              Если имя baag свободно, выполните команду вместо ручной правки файла. Токен останется в
              переменной окружения.
            </p>
            <Snippet
              title="На машине с Codex"
              value={
                'codex mcp add baag --url ' + me.origin + '/mcp --bearer-token-env-var BAAG_MCP_TOKEN'
              }
            />
          </details>
        )}
        <details>
          <summary>Как задать переменную для запуска из Bash</summary>
          <p>
            Выполните в терминале на этой машине. Вставьте токен в скрытое поле и нажмите Enter. Из этого
            же терминала запустите клиент. Сессия графического приложения может использовать другое
            окружение.
          </p>
          <Snippet
            title="Только для текущей сессии"
            value={'read -rsp "BAAG MCP token: " BAAG_MCP_TOKEN && export BAAG_MCP_TOKEN'}
          />
        </details>
        <small>
          Клиент должен видеть {me.origin} на этой машине. В удалённой среде и другом контейнере localhost
          указывает на другую систему.
        </small>
      </section>
      <section className="panel stack wiring">
        <h3>
          <span>3</span> Проверьте связь из чата
        </h3>
        <Snippet value={next} title="Первое сообщение агенту" />
        <p>
          Сверьте название проекта и права. Вернитесь сюда и обновите статус. Обращение к инструменту
          появится возле конкретного токена.
        </p>
        {work.role !== 'viewer' && (
          <details>
            <summary>Как поручить первое изменение</summary>
            <Snippet title="Для токена с правом подготовки" value={task} />
          </details>
        )}
      </section>
      <section className="panel stack">
        <h3>
          {work.role === 'owner' ? 'Подключения проекта' : 'Мои подключения'} · {work.keys.length}
        </h3>
        {!work.keys.length && <small>Действующих токенов пока нет.</small>}
        {work.keys.map((k) => (
          <div key={k.id} className="tokenRow">
            <div>
              <b>{k.label}</b> · {work.members.find((m) => m.user === k.user)?.name} ·{' '}
              {k.scope === 'read' ? 'чтение' : 'подготовка'}
              <small>
                {k.id} · до {when(k.expires)}
              </small>
              <small>{k.lastUsed ? 'Последний вызов ' + when(k.lastUsed) : 'Вызовов ещё нет'}</small>
            </div>
            {revoke === k.id ? (
              <div className="flow wrap">
                <button className="btn" onClick={() => confirm('')}>
                  Отмена
                </button>
                <button
                  className="btn red"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api(path, { op: 'revoke', key: k.id })
                      confirm('')
                      setToken('')
                      visible(false)
                      await reload()
                    })
                  }
                >
                  Отключить
                </button>
              </div>
            ) : (
              <button className="subtle" onClick={() => confirm(k.id)}>
                <Unplug />
                Отозвать
              </button>
            )}
          </div>
        ))}
      </section>
    </>
  )
}

const commands = {
  local: 'docker compose -f compose.yaml -f compose.decisions.yaml up -d --build --wait',
  both: 'docker compose -f compose.yaml -f compose.decisions.yaml -f compose.generation.yaml up -d --build --wait',
}
type Model = keyof typeof names
const description: Record<Model, string> = {
  local: 'Сравнивает два описания на этой машине. Не изменяет граф.',
  gemini: 'Сравнивает два описания на стороне Google Cloud.',
  jev: 'Классифицирует пару утверждений через TypeSafe.',
  llm: 'Предлагает редакцию одного описания. Перенос в ветку требует проверки.',
}
const config: Record<Model, string> = {
  local: 'Запустите вариант с локальным сравнением из инструкции ниже.',
  gemini:
    'Задайте GOOGLE_CLOUD_PROJECT и GOOGLE_ACCESS_TOKEN на сервере. Обновляйте токен до истечения срока.',
  jev: 'Задайте JEV_API_KEY и при необходимости JEV_MODEL на сервере.',
  llm: 'Запустите локальный вариант или задайте LLM_URL, LLM_MODEL и при необходимости LLM_API_KEY на сервере. Для внешней модели используйте HTTPS и полный путь Chat Completions.',
}
function Models({ work, busy, reload, run }: Common) {
  const [remote, consent] = useState<Model>()
  const [tested, finish] = useState<{ key: Model; result: string; ok: boolean }>()
  const [limits, limit] = useState(work.policy?.limit?.toString() ?? '')
  const policy = work.policy,
    available = work.available
  if (!policy || !available || work.role !== 'owner')
    return <p>Подключениями моделей управляет владелец.</p>
  const url = 'projects/' + work.p.id + '/'
  const save = (change: Partial<typeof policy>) =>
    run(async () => {
      await api(url + 'models', { ...policy, ...change })
      consent(undefined)
      finish(undefined)
      await reload()
    })
  function probe(key: Model) {
    run(async () => {
      consent(undefined)
      finish(undefined)
      try {
        await api(url + 'evaluate', { probe: true, intent: uid(), provider: key, consent: true })
        finish({ key, result: 'Получен корректный ответ на тестовый запрос.', ok: true })
      } catch (e) {
        finish({ key, result: e instanceof Error ? e.message : 'Нет ответа', ok: false })
      } finally {
        await reload()
      }
    })
  }
  return (
    <>
      <p>
        Клиент MCP использует свою модель. Эти дополнительные подключения нужны самой BAAG для сравнения
        условий и подготовки текста.
      </p>
      <div className="panel stack">
        <h3>Внешние вызовы</h3>
        <p>
          Использовано {work.calls} из {work.models.limit} в проекте. Предел установки — {available.limit}
          . Считаются и неудачные попытки. Каждый внешний запрос требует согласия владельца.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            save({ limit: limits === '' ? null : Number(limits) })
          }}
        >
          <div className="flow wrap">
            <label>
              Лимит на весь срок проекта
              <input
                type="number"
                min="0"
                step="1"
                max={available.limit}
                value={limits}
                onChange={(e) => limit(e.target.value)}
                placeholder="Как в установке"
              />
            </label>
            <button className="btn" disabled={busy}>
              Сохранить лимит
            </button>
          </div>
        </form>
        <small>
          Верхний предел задаёт MODEL_CALL_LIMIT на сервере. Значение 0 закрывает внешние запросы.
          Локальные модели не расходуют лимит.
        </small>
      </div>
      {(Object.keys(names) as Model[]).map((key) => {
        const enabled = !!work.models[key]
        const external = key !== 'local' && !(key === 'llm' && available.localDraft)
        const target =
          key === 'jev'
            ? 'api.typesafe.ai'
            : key === 'gemini'
              ? 'aiplatform.googleapis.com'
              : available.llmHost
        const title =
          key === 'llm'
            ? 'Генерация текста · LLM'
            : key === 'local'
              ? 'MiniLM · локальное сравнение'
              : names[key]
        return (
          <section className="panel stack" key={key}>
            <div className="spread wrap">
              <h3>{title}</h3>
              <span className="pill">
                {!available[key]
                  ? 'Не настроена'
                  : enabled
                    ? 'Включена в проекте'
                    : 'Отключена в проекте'}
              </span>
            </div>
            <p>{description[key]}</p>
            {available[key] && (
              <small>
                {available[key]} · {external ? target : 'На этом компьютере'}
              </small>
            )}
            {available[key] && (
              <div className="flow wrap">
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    save({
                      disabled: enabled
                        ? [...policy.disabled, key]
                        : policy.disabled.filter((v) => v !== key),
                      ...(key === 'local' && enabled ? { mcpCompare: false } : {}),
                    })
                  }
                >
                  {enabled ? 'Отключить' : 'Включить'}
                </button>
                {enabled && (
                  <button
                    className="btn"
                    disabled={busy || (external && work.calls >= work.models.limit)}
                    onClick={() => (external ? consent(key) : probe(key))}
                  >
                    Проверить соединение
                  </button>
                )}
              </div>
            )}
            {enabled && key === 'local' && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={policy.mcpCompare}
                  disabled={busy}
                  onChange={(e) => save({ mcpCompare: e.target.checked })}
                />
                Разрешить локальное сравнение через MCP для токенов с правом подготовки
              </label>
            )}
            {enabled && external && work.calls >= work.models.limit && (
              <small>Нет доступных внешних вызовов.</small>
            )}
            {remote === key && (
              <div className="callout stack">
                <p>
                  На {target} уйдёт только «{example}»
                  {key !== 'llm' ? ' и «По утрам студия работает.»' : ''} с инструкцией модели. Один
                  внешний вызов может стоить денег.
                </p>
                <div className="flow wrap">
                  <button className="btn" onClick={() => consent(undefined)}>
                    Отмена
                  </button>
                  <button className="btn primary" disabled={busy} onClick={() => probe(key)}>
                    Разрешить один вызов
                  </button>
                </div>
              </div>
            )}
            {tested?.key === key && (
              <div role="status" className={'notice ' + (tested.ok ? 'success' : 'warning')}>
                {tested.result}
              </div>
            )}
            <small>{config[key]}</small>
          </section>
        )
      })}
      <section className="panel stack">
        <h3>Запуск на машине установки</h3>
        <p>
          Выполните подходящую команду в каталоге репозитория. Локальные модели загружаются при первой
          сборке. Вариант с генератором использует CPU и скачивает около 1,83 ГБ весов. Локальный
          генератор заменит внешний LLM в этой конфигурации.
        </p>
        <Snippet title="Только локальное сравнение" value={commands.local} />
        <Snippet title="Сравнение и генерация" value={commands.both} />
        <small>
          Для внешних подключений задайте переменные на хосте и пересоздайте сервис редактора. Храните
          секреты вне репозитория. После перезапуска обновите страницу.
        </small>
      </section>
      <section className="panel stack">
        <h3>Журнал моделей</h3>
        {!work.evaluations.length && <small>Запросов ещё нет.</small>}
        {work.evaluations.map((e) => (
          <details key={e.id}>
            <summary>
              {e.provider === 'draft-local' ? 'Локальный черновик' : names[e.provider as Model]} ·{' '}
              {e.revision ? 'v' + e.revision : 'проверка связи'} · {when(e.time)}
            </summary>
            <div className="delta">
              {e.source} {e.target && ' → ' + e.target}{' '}
              {e.result ? ('label' in e.result ? e.result.label : e.result.text) : e.status}
            </div>
          </details>
        ))}
      </section>
    </>
  )
}

export function Connections(props: Common & { settings: () => void }) {
  const [tab, pick] = useState(0)
  const owner = props.work.role === 'owner'
  return (
    <>
      <div className="connectTabs">
        {tabs.map(
          ([title, Icon], i) =>
            (!i || owner) && (
              <button key={i} aria-pressed={tab === i} onClick={() => pick(i)}>
                <Icon />
                {title}
              </button>
            ),
        )}
      </div>
      {(!tab || !owner) && <Mcp {...props} />}
      {owner && tab === 1 && <Models {...props} key={props.work.policy?.revision} />}
      {owner && tab === 2 && (
        <section className="panel stack">
          <div className="spread wrap">
            <h3>Исполнители задач</h3>
            <span className="pill">В разработке</span>
          </div>
          <p>
            На этой установке выпускаются только версии спецификации. Подключение машин, передача ключей и
            запуск задач пока недоступны.
          </p>
          <p>
            По проекту владелец свяжет машину с проектом, подтвердит её возможности и ограничит среды.
            Оркестратор покажет незакрытые требования до назначения работы.
          </p>
          <div className="flow wrap">
            <a href="/?example=baag#item=W15" target="_blank" rel="noreferrer">
              Подключение машины <ExternalLink size={14} />
            </a>
            <a href="/?example=baag#item=F3" target="_blank" rel="noreferrer">
              Проверка возможностей <ExternalLink size={14} />
            </a>
          </div>
        </section>
      )}
      {owner && (
        <div className="connectionStatus">
          <ShieldCheck />
          <div>
            <b>Личное подтверждение</b>
            <small>
              {props.me.user?.passkey
                ? 'Ключ привязан.'
                : props.me.localPassword
                  ? 'Тестовый режим с паролем.'
                  : 'Для выпуска привяжите ключ. Черновики доступны сразу.'}
            </small>
          </div>
          <button className="btn" onClick={props.settings}>
            Настроить <ArrowRight />
          </button>
        </div>
      )}
    </>
  )
}
