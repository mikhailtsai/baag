import { useState } from 'react'
import { uid, type Graph, type Item } from '../src/graph.ts'
import { Dialog, Message } from './ui.tsx'

export function Process({
  close,
  error,
  busy,
  save,
}: {
  close: () => void
  error: string
  busy: boolean
  save: (items: Graph) => void
}) {
  const [page, next] = useState(0)
  const steps = ['Цель', 'Участник и действие', 'Два примера']
  const [name, title] = useState(''),
    [goal, setGoal] = useState(''),
    [who, actor] = useState(''),
    [what, action] = useState(''),
    [outcome, success] = useState(''),
    [exception, alternative] = useState('')
  function create() {
    const base = { context: name, source: 'Описание процесса' }
    const step: Item = {
      ...base,
      id: uid(),
      kind: 'step',
      title: 'Действие участника',
      text: what,
      links: [],
    }
    const process: Item = {
      ...base,
      id: uid(),
      kind: 'process',
      title: name,
      text: goal,
      links: [{ type: 'contains', to: step.id }],
    }
    save([
      {
        ...base,
        id: uid(),
        kind: 'goal',
        title: 'Ожидаемый результат',
        text: goal,
        links: [{ type: 'uses', to: process.id }],
      },
      process,
      {
        ...base,
        id: uid(),
        kind: 'actor',
        title: who.trim() || 'Участник',
        text: who,
        links: [{ type: 'acts', to: step.id }],
      },
      step,
      {
        ...base,
        id: uid(),
        kind: 'example',
        title: 'Обычный случай',
        text: outcome,
        links: [{ type: 'tests', to: step.id }],
      },
      {
        ...base,
        id: uid(),
        kind: 'example',
        title: 'Исключение',
        text: exception,
        links: [{ type: 'tests', to: step.id }],
      },
    ])
  }
  return (
    <Dialog title="Описать процесс" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (page < 2) next(page + 1)
          else create()
        }}
      >
        <span className="subtle">
          {page + 1} из 3 · {steps[page]}
        </span>
        {page === 0 ? (
          <>
            <label>
              Название процесса
              <input
                autoFocus
                required
                maxLength={80}
                value={name}
                onChange={(e) => title(e.target.value)}
                placeholder="Например, выдача заказа"
              />
            </label>
            <label>
              Кому и какой результат нужен?
              <textarea
                rows={3}
                required
                maxLength={8000}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="Клиент хочет забрать готовую вещь без ожидания"
              />
            </label>
          </>
        ) : page === 1 ? (
          <>
            <label>
              Кто выполняет действие?
              <input
                autoFocus
                maxLength={160}
                value={who}
                onChange={(e) => actor(e.target.value)}
                placeholder="Мастер"
              />
            </label>
            <label>
              Что он делает?
              <textarea
                rows={3}
                maxLength={8000}
                value={what}
                onChange={(e) => action(e.target.value)}
                placeholder="Сверяет номер, выдаёт вещь и отмечает заказ выданным"
              />
            </label>
          </>
        ) : (
          <>
            <label>
              Что происходит в обычном случае?
              <textarea
                autoFocus
                rows={3}
                maxLength={8000}
                value={outcome}
                onChange={(e) => success(e.target.value)}
                placeholder="Заказ готов. Вещь передана, статус изменён на «Выдан»."
              />
            </label>
            <label>
              Что может пойти иначе?
              <textarea
                rows={3}
                maxLength={8000}
                value={exception}
                onChange={(e) => alternative(e.target.value)}
                placeholder="Другой мастер уже выдал вещь. Повторная выдача заблокирована."
              />
            </label>
          </>
        )}
        <small>
          Сохраним шесть связанных элементов в ветке. Всё, что вы пропустите после первого шага, останется
          пустым и появится в проверке.
        </small>
        <Message error={error} />
        <footer>
          {page > 0 && (
            <button type="button" className="btn" onClick={() => next(page - 1)}>
              Назад
            </button>
          )}
          <button className="btn primary" disabled={busy || !goal.trim() || !name.trim()}>
            {page < 2 ? 'Далее' : 'Создать описание'}
          </button>
        </footer>
      </form>
    </Dialog>
  )
}
