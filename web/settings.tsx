import type { Job } from '../src/providers.ts'
import { taskNames, modelTitle } from './models.tsx'
import { useState } from 'react'
import { startRegistration } from '@simplewebauthn/browser'
import { KeyRound, Copy, ShieldCheck } from 'lucide-react'
import { uid, type Item, type Graph } from '../src/graph.ts'
import { type Branch } from '../src/workflow.ts'
import { api, type Me, type Workspace } from './api.ts'
import { roles, Dialog, Message } from './ui.tsx'

export type Common = {
  work: Workspace
  me: Me
  run: (fn: () => Promise<unknown>) => void
  busy: boolean
  reload: () => Promise<Workspace>
}
const labels = {
  contradiction: 'Возможно противоречие',
  neutral: 'Нужно проверить вручную',
  entailment: 'Второе следует из первого',
}
type Result = Workspace['evaluations'][number]['result']
const jobs = Object.keys(taskNames) as Job[]
export function Advisor({
  current,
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
  const [job, pick] = useState<Job>(jobs.find((k) => work.tasks[k]) ?? 'decision')
  const [result, set] = useState<Result>(null)
  const [file, upload] = useState<File>()
  const [consentVersion, resetConsent] = useState(0)
  const [pinned] = useState(branch.versions.length)
  const stale = pinned !== branch.versions.length || branch.state !== 'open'
  const other = others.find((n) => n.id === target)
  const decision = job === 'decision'
  const vision = job === 'vision'
  const model = work.tasks[job]
  const allowed =
    model &&
    !work.policy?.disabled.includes(decision ? (model.provider as 'jev' | 'gemini' | 'local') : 'llm')
  const budget = model?.local || work.models.limit > work.calls
  return (
    <Dialog title="Помощник модели" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!model || !allowed || !budget || stale || busy) return
          resetConsent((v) => v + 1)
          run(async () => {
            set(null)
            const image =
              vision && file
                ? await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader()
                    reader.onload = () => resolve(String(reader.result))
                    reader.onerror = () => reject(new Error('Не удалось прочитать изображение'))
                    reader.readAsDataURL(file)
                  })
                : undefined
            const { result } = await api('projects/' + work.p.id + '/evaluate', {
              intent: uid(),
              branch: branch.id,
              revision: pinned,
              job,
              routeKey: model.key,
              source: current.id,
              target: decision ? target : undefined,
              image,
              consent: true,
            })
            set(result)
            await reload()
          })
        }}
      >
        {stale && <p className="notice warning">Откройте обновлённую ветку заново.</p>}
        <label>
          Задача
          <select
            disabled={busy}
            value={job}
            onChange={(e) => {
              pick(e.target.value as Job)
              set(null)
              upload(undefined)
            }}
          >
            {jobs.map((k) => (
              <option value={k} key={k} disabled={work.role !== 'owner' && k !== 'decision'}>
                {taskNames[k]}
                {work.tasks[k] ? '' : ' · недоступно'}
              </option>
            ))}
          </select>
        </label>
        {model && (
          <div className="callout">
            <b>
              {model.name} · {modelTitle(model.model)}
            </b>
            <small>
              {model.local ? 'Локально' : model.host} {model.effort !== 'auto' && ' · ' + model.effort}
            </small>
          </div>
        )}
        {decision && (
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
        {vision ? (
          <label>
            Изображение до 2 МиБ
            <input
              type="file"
              required
              disabled={busy}
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                upload(e.target.files?.[0])
                resetConsent((v) => v + 1)
                set(null)
              }}
            />
            {file && file.size > 2 * 1024 * 1024 && <small>Файл слишком большой</small>}
          </label>
        ) : (
          <div className="callout stack">
            <b>{current.title}</b>
            <span>{current.text}</span>
            {decision && other && (
              <>
                <b>{other.title}</b>
                <span>{other.text}</span>
              </>
            )}
          </div>
        )}
        <small>
          {vision
            ? 'Отправляется только выбранное изображение. Исходный файл не сохраняется в BAAG.'
            : 'Передаются только показанные описания.'}{' '}
          Результат увидят участники проекта.
        </small>
        {!allowed ? (
          <p className="notice warning">
            Задача отключена. Назначения находятся в разделе «Подключения» → «Модели».
          </p>
        ) : !budget ? (
          <p className="notice warning">Лимит внешних вызовов исчерпан.</p>
        ) : (
          !model.local && (
            <label className="check" key={job + target + model.key + consentVersion}>
              <input required type="checkbox" />
              Разрешаю один раз передать {vision ? 'файл' : 'текст'} на {model.host} для {model.model}.
              Один внешний вызов может стоить денег.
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
                  onClick={() => draft(vision ? current.text + '\n\n' + result.text : result.text)}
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
              !allowed ||
              !budget ||
              (vision ? !file || file.size > 2 * 1024 * 1024 : !current.text.trim()) ||
              (decision && !target)
            }
          >
            {busy
              ? 'Анализ…'
              : vision
                ? 'Разобрать изображение'
                : decision
                  ? 'Сравнить'
                  : 'Предложить текст'}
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
  const [invite, link] = useState('')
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
    </>
  )
}
