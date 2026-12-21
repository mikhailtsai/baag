import { type Graph, type Kind, type Relation } from './graph.ts'

export function studio(): Graph {
  const g: Graph = []
  function add(id: string, kind: Kind, title: string, text: string, links: [Relation, string][] = []) {
    const item = {
      id,
      kind,
      title,
      text,
      links: links.map(([type, to]) => ({ type, to })),
      context: 'Бронирование',
      source: 'Пример студии',
    }
    g.push(item)
    return item
  }
  add(
    'goal',
    'goal',
    'Заполненность студии',
    'Освободившееся место можно снова предложить клиентам до начала занятия.',
    [['uses', 'process']],
  )
  add('client', 'actor', 'Клиент', 'Подтверждает отмену своей записи в личном кабинете.', [
    ['acts', 'step'],
  ])
  add('desk', 'actor', 'Администратор', 'Принимает звонок и повторяет клиенту условия до отмены.', [
    ['acts', 'step'],
  ])
  add(
    'process',
    'process',
    'Отмена записи',
    'Клиент или администратор открывает активную запись. После подтверждения место освобождается один раз.',
    [['contains', 'step']],
  )
  add(
    'step',
    'step',
    'Подтвердить отмену',
    'Проверить, что занятие ещё не началось. При изменении условий снова спросить согласие. Повторная отмена не меняет остаток.',
    [
      ['applies', 'refund'],
      ['changes', 'balance'],
    ],
  )
  add(
    'balance',
    'object',
    'Абонемент',
    'Остаток измеряется в посещениях. Завершённый возврат учитывается один раз.',
  )
  add(
    'refund',
    'rule',
    'Возврат посещения',
    'Если до начала занятия осталось не меньше двух часов, клиенту возвращается одно посещение. При более поздней отмене посещение списывается.',
  )
  g.at(-1)!.table = {
    unit: 'мин',
    rows: [
      { id: 'late', min: null, lower: false, max: 120, upper: false, result: 'Без возврата' },
      { id: 'early', min: 120, lower: true, max: null, upper: false, result: 'Вернуть посещение' },
    ],
  }
  add(
    'screen',
    'screen',
    'Карточка записи',
    'Перед отменой клиент видит, вернётся ли посещение. При изменении условий требуется повторное согласие.',
    [['shows', 'step']],
  )
  for (const [id, title, input, expected] of [
    ['boundary', 'Ровно за два часа', 120, 'Вернуть посещение'],
    ['late', 'Поздняя отмена', 119, 'Без возврата'],
  ] as const) {
    add(
      id,
      'example',
      title,
      'До начала занятия ' +
        input +
        ' мин. Клиент подтвердил отмену. Ожидается результат «' +
        expected +
        '».',
      [['tests', 'refund']],
    )
    g.at(-1)!.sample = { rule: 'refund', input, expected }
  }
  return g
}
