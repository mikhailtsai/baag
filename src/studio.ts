import type { Graph, Kind, Relation } from './graph.ts'
import type { Language } from './languages.ts'

export const studioName = 'Forma Studio'

// A small complete product to look around in. It opens in the reader's
// language. Return a fresh graph so edits to one copy cannot affect another.
export function studio(language: Language = 'en'): Graph {
  const t = (en: string, ru: string) => (language === 'ru' ? ru : en)
  const graph: Graph = []
  function add(id: string, kind: Kind, title: string, text: string, links: [Relation, string][] = []) {
    graph.push({
      id,
      kind,
      title,
      text,
      links: links.map(([type, to]) => ({ type, to })),
      context: t('Bookings', 'Записи'),
      source: t('Studio example', 'Пример студии'),
    })
    return graph.at(-1)!
  }

  add(
    'goal',
    'goal',
    t('Studio occupancy', 'Заполненные занятия'),
    t(
      'Offer newly available places to customers before class starts.',
      'Освободившиеся места достаются другим клиентам до начала занятия.',
    ),
    [['uses', 'process']],
  )
  add(
    'client',
    'actor',
    t('Customer', 'Клиент'),
    t(
      'Confirms a booking cancellation in their account.',
      'Подтверждает отмену записи в своём кабинете.',
    ),
    [['acts', 'step']],
  )
  add(
    'desk',
    'actor',
    t('Administrator', 'Администратор'),
    t(
      'Explains the refund policy before cancelling a booking by phone.',
      'Объясняет правила возврата, прежде чем отменить запись по телефону.',
    ),
    [['acts', 'step']],
  )
  add(
    'process',
    'process',
    t('Cancel a booking', 'Отмена записи'),
    t(
      'The customer or administrator opens an active booking. Confirmation frees the place exactly once.',
      'Клиент или администратор открывает действующую запись. Подтверждение освобождает место ровно один раз.',
    ),
    [['contains', 'step']],
  )
  add(
    'step',
    'step',
    t('Confirm cancellation', 'Подтвердить отмену'),
    t(
      'Check that class has not started. Ask again if the terms have changed. A second cancellation leaves the balance unchanged.',
      'Проверить, что занятие не началось. Спросить ещё раз, если условия изменились. Повторная отмена не меняет баланс.',
    ),
    [
      ['applies', 'refund'],
      ['changes', 'balance'],
    ],
  )
  add(
    'balance',
    'object',
    t('Class pass', 'Абонемент'),
    t(
      'The balance counts class credits. Apply each refund only once.',
      'Баланс считает оплаченные занятия. Каждый возврат применяется один раз.',
    ),
  )
  const refunded = t('Return one credit', 'Вернуть одно занятие')
  const spent = t('No refund', 'Без возврата')
  const refund = add(
    'refund',
    'rule',
    t('Class credit refund', 'Возврат занятия'),
    t(
      'Customers get one credit back if they cancel at least two hours before class. A later cancellation uses the credit.',
      'Клиент получает занятие обратно, если отменяет запись не позднее чем за два часа. При более поздней отмене занятие списывается.',
    ),
  )
  refund.table = {
    unit: t('min', 'мин'),
    cancellation: { creditRow: 'early' },
    rows: [
      { id: 'late', min: null, lower: false, max: 120, upper: false, result: spent },
      { id: 'early', min: 120, lower: true, max: null, upper: false, result: refunded },
    ],
  }
  add(
    'screen',
    'screen',
    t('Booking details', 'Карточка записи'),
    t(
      'Before cancelling, customers see whether they will get a credit back. If the terms change, ask again.',
      'До отмены клиент видит, вернётся ли занятие. Если условия изменились, экран спрашивает ещё раз.',
    ),
    [
      ['shows', 'step'],
      ['visibleTo', 'client'],
      ['visibleTo', 'desk'],
    ],
  )
  for (const [id, title, input, expected] of [
    ['boundary', t('Exactly two hours before class', 'Ровно за два часа до занятия'), 120, refunded],
    ['late', t('Late cancellation', 'Поздняя отмена'), 119, spent],
  ] as const) {
    const example = add(
      id,
      'example',
      title,
      t(
        `The customer cancels ${input} minutes before class. Expected outcome — ${expected}.`,
        `Клиент отменяет запись за ${input} минут до занятия. Ожидаемый результат — ${expected.toLowerCase()}.`,
      ),
      [['tests', 'refund']],
    )
    example.sample = { rule: 'refund', input, expected }
  }
  return graph
}
