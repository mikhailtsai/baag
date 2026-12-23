import type { Kind, Relation } from './graph.ts'

// Russian names of kinds and links, for readers who choose Russian and for
// plans signed before 0.3, which stored these names.
export const labels: Record<Kind, string> = {
  domain: 'Область',
  context: 'Контекст',
  goal: 'Цель',
  term: 'Термин',
  actor: 'Участник',
  object: 'Данные',
  process: 'Процесс',
  step: 'Шаг',
  rule: 'Правило',
  constraint: 'Ограничение',
  screen: 'Экран',
  exchange: 'Обмен',
  decision: 'Решение',
  example: 'Пример',
}
export const relations: Record<Relation, string> = {
  contains: 'Содержит',
  uses: 'Использует',
  reads: 'Читает',
  visibleTo: 'Доступно для',
  opens: 'Открывает',
  sender: 'Отправитель',
  recipient: 'Получатель',
  observes: 'Наблюдает',
  involves: 'Связано с шагом',
  applies: 'Применяет',
  acts: 'Выполняет',
  changes: 'Изменяет',
  next: 'Ведёт к',
  tests: 'Проверяет',
  explains: 'Обосновывает',
  shows: 'Показывает',
  ref: 'Связано с',
}
