// How a techlead has split a part of the release into tasks.
export type Planned = {
  title: string
  items: string[]
  notes?: string
  // Numbers of tasks whose work has to be in the product before.
  after: string[]
  release: number
  // When the run that made it was started.
  plan: number
}
type Cut = Pick<Planned, 'title' | 'items' | 'notes'> & { risk?: true; after: number[] }
export type Plan = { tasks: Cut[]; later: string[]; questions: { item: string; question: string }[] }

const word = (v: unknown, size: number) => (typeof v === 'string' ? v.trim().slice(0, size) : '')
const some = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
// The plan, or why it cannot be used, in words for the one who made it.
export function planOf(answer: Record<string, unknown> | undefined, items: string[]): Plan | string {
  if (!answer) return 'It has no JSON block with the right `check` at its end.'
  const wrong: string[] = []
  const seen = new Set<string>()
  const take = (all: unknown, where: string) =>
    some(all).flatMap((id) => {
      if (typeof id !== 'string' || !items.includes(id))
        wrong.push(`${where} has ${id}, which is no item here.`)
      else if (seen.has(id)) wrong.push(`${id} is there twice.`)
      else return [(seen.add(id), id)]
      return []
    })
  if (!Array.isArray(answer.tasks)) wrong.push('`tasks` is no list.')
  const tasks = some(answer.tasks).map((t, i): Cut => {
    const { title, items, notes, risk, after } = (t ?? {}) as Record<string, unknown>
    const name = `Task ${i + 1}`
    if (!word(title, 160)) wrong.push(name + ' has no title.')
    if (!some(items).length) wrong.push(name + ' has no items.')
    const before = some(after).map(Number)
    if (before.some((n) => !Number.isInteger(n) || n < 1 || n > i))
      wrong.push(name + ' has something in `after` that is no earlier task of the list.')
    return {
      title: word(title, 160),
      items: take(items, name),
      ...(word(notes, 6000) ? { notes: word(notes, 6000) } : {}),
      // Only a clear word says that nothing risky is in it.
      ...(risk === false ? {} : { risk: true }),
      after: before.map((n) => n - 1),
    }
  })
  const later = take(answer.later, '`later`')
  const questions = some(answer.questions).flatMap((q) => {
    const { item, question } = (q ?? {}) as Record<string, unknown>
    if (typeof item === 'string' && items.includes(item) && word(question, 1200))
      return [{ item, question: word(question, 1200) }]
    wrong.push('A question has no text or names no item of this plan.')
    return []
  })
  const missing = items.filter((i) => !seen.has(i))
  if (missing.length) wrong.push(`Nothing is said about ${missing.join(', ')}.`)
  if (!tasks.length && !questions.length) wrong.push('There is neither a task nor a question.')
  return wrong.length ? wrong.slice(0, 20).join(' ') : { tasks, later, questions }
}
// For the team lead.
export function words(
  mine: [string, Planned & { risk?: true }][],
  { later, questions }: Plan,
  instead?: string,
) {
  const list = mine.map(
    ([number, { title, items, risk, after }]) =>
      `- ${number} "${title}" (${items.join(', ')})` +
      (risk ? ', risky' : '') +
      (after.length ? `, after ${after.join(', ')} ${after.length > 1 ? 'are' : 'is'} merged` : ''),
  )
  return [
    instead
      ? `Task ${instead} is dropped, and the techlead has cut it anew.`
      : 'The techlead has made a plan.',
    ...(list.length
      ? [
          `Baag shows it already:\n${list.join('\n')}\nStart the tasks in this order. The number is enough, such as start ${mine[0][0]}, because title, items and notes are known.`,
        ]
      : ['It has no task yet.']),
    ...(questions.length
      ? [
          `It has questions. Ask those that the specification does not answer:\n${questions.map((q) => `- ${q.item}: ${q.question}`).join('\n')}`,
        ]
      : []),
    ...(later.length
      ? [`Left for the next plan: ${later.join(', ')}. Run plan again when these tasks are merged.`]
      : []),
  ].join('\n\n')
}
