import type { Language } from './languages.ts'
import { type Graph, type Kind, type Relation } from './graph.ts'

export function studio(language: Language = 'ru'): Graph {
  const local = (en: string, ru: string) => (language !== 'ru' ? en : ru)
  const g: Graph = []
  function add(id: string, kind: Kind, title: string, text: string, links: [Relation, string][] = []) {
    const item = {
      id,
      kind,
      title,
      text,
      links: links.map(([type, to]) => ({ type, to })),
      context: local('Bookings', 'Бронирование'),
      source: local('Studio example', 'Пример студии'),
    }
    g.push(item)
    return item
  }
  add(
    'goal',
    'goal',
    local('Studio occupancy', 'Заполненность студии'),
    local(
      'Offer newly available places to customers before class starts.',
      'Освободившееся место можно снова предложить клиентам до начала занятия.',
    ),
    [['uses', 'process']],
  )
  add(
    'client',
    'actor',
    local('Customer', 'Клиент'),
    local(
      'Confirms a booking cancellation in their account.',
      'Подтверждает отмену своей записи в личном кабинете.',
    ),
    [['acts', 'step']],
  )
  add(
    'desk',
    'actor',
    local('Administrator', 'Администратор'),
    local(
      'Takes a call and explains the policy before cancelling.',
      'Принимает звонок и повторяет клиенту условия до отмены.',
    ),
    [['acts', 'step']],
  )
  add(
    'process',
    'process',
    local('Cancel a booking', 'Отмена записи'),
    local(
      'The customer or administrator opens an active booking. Confirmation frees the place exactly once.',
      'Клиент или администратор открывает активную запись. После подтверждения место освобождается один раз.',
    ),
    [['contains', 'step']],
  )
  add(
    'step',
    'step',
    local('Confirm cancellation', 'Подтвердить отмену'),
    local(
      'Check that class has not started. Ask again if the terms have changed. A second cancellation leaves the balance unchanged.',
      'Проверить, что занятие ещё не началось. При изменении условий снова спросить согласие. Повторная отмена не меняет остаток.',
    ),
    [
      ['applies', 'refund'],
      ['changes', 'balance'],
    ],
  )
  add(
    'balance',
    'object',
    local('Class pass', 'Абонемент'),
    local(
      'The balance counts class credits. Apply each refund only once.',
      'Остаток измеряется в посещениях. Завершённый возврат учитывается один раз.',
    ),
  )
  add(
    'refund',
    'rule',
    local('Class credit refund', 'Возврат посещения'),
    local(
      'Customers get one credit back if they cancel at least two hours before class. A later cancellation uses the credit.',
      'Если до начала занятия осталось не меньше двух часов, клиенту возвращается одно посещение. При более поздней отмене посещение списывается.',
    ),
  )
  g.at(-1)!.table = {
    unit: local('min', 'мин'),
    rows: [
      {
        id: 'late',
        min: null,
        lower: false,
        max: 120,
        upper: false,
        result: local('No refund', 'Без возврата'),
      },
      {
        id: 'early',
        min: 120,
        lower: true,
        max: null,
        upper: false,
        result: local('Return one credit', 'Вернуть посещение'),
      },
    ],
  }
  add(
    'screen',
    'screen',
    local('Booking details', 'Карточка записи'),
    local(
      'Before cancelling, customers see whether they will get a credit back. If the terms change, ask again.',
      'Перед отменой клиент видит, вернётся ли посещение. При изменении условий требуется повторное согласие.',
    ),
    [['shows', 'step']],
  )
  for (const [id, title, input, expected] of [
    [
      'boundary',
      local('Exactly two hours before class', 'Ровно за два часа'),
      120,
      local('Return one credit', 'Вернуть посещение'),
    ],
    ['late', local('Late cancellation', 'Поздняя отмена'), 119, local('No refund', 'Без возврата')],
  ] as const) {
    add(
      id,
      'example',
      title,
      local('Class starts in ', 'До начала занятия ') +
        input +
        local(
          ' min. The customer confirmed cancellation. Expected outcome «',
          ' мин. Клиент подтвердил отмену. Ожидается результат «',
        ) +
        expected +
        '».',
      [['tests', 'refund']],
    )
    g.at(-1)!.sample = { rule: 'refund', input, expected }
  }
  return g
}
