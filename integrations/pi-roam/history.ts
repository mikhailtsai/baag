// What happened to each task, so that a person can see after a while whether the
// checks are worth their price. Nothing depends on this file.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import type { Run } from './link.ts'

export type Entry = {
  // The same event after a break is the same entry.
  key: string
  at: number
  task: string
  what: 'work' | 'check' | 'plan' | 'returned' | 'moved' | 'open' | 'merged' | 'false' | 'missed'
  minutes?: number
  note?: string
  // What did it, so that runs can be compared. The rules are the text of the role.
  by?: { executor: string; command?: string; rules?: string; model?: string; given?: Run['given'] }
}
export function add(file: string, entry: Omit<Entry, 'at'>) {
  appendFileSync(file, JSON.stringify({ at: Date.now(), ...entry }) + '\n', { mode: 0o600 })
}
function entries(file: string): Entry[] {
  if (!existsSync(file)) return []
  const all = new Map<string, Entry>()
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    try {
      const entry: Entry = JSON.parse(line)
      if (!all.has(entry.key)) all.set(entry.key, entry)
    } catch {
      // The end of the file, or a line that a power cut has broken.
    }
  }
  return [...all.values()]
}
const given = ({ all, related, left }: NonNullable<Run['given']>) =>
  `given ${all} characters, ${related} of them related texts` + (left ? `, ${left} left out` : '')
export function history(file: string, task?: string) {
  const all = entries(file).filter((e) => !task || e.task === task)
  if (!all.length) return 'Nothing is recorded yet.'
  if (task)
    return all
      .map((e) =>
        [
          new Date(e.at).toISOString(),
          e.what,
          ...(e.minutes === undefined ? [] : [e.minutes.toFixed(1) + ' min']),
          ...(e.note ? [e.note] : []),
          ...(e.by
            ? [
                `by ${e.by.executor}`,
                `model ${e.by.model ?? 'unknown'}`,
                `rules ${e.by.rules ?? 'unknown'}`,
                ...(e.by.given ? [given(e.by.given)] : []),
              ]
            : []),
        ].join(' · '),
      )
      .join('\n')
  const count = (some: Entry[]) => {
    const of = (what: Entry['what']) => some.filter((e) => e.what === what && e.note !== 'limit').length
    const minutes = some.reduce((sum, e) => sum + (e.minutes ?? 0), 0)
    return (
      `attempts ${of('work')} · checks ${of('check')} · returned ${of('returned')}, of them wrongly ${of('false')}` +
      ` · repeated because the product moved ${of('moved')} · not decided ${of('open')}` +
      ` · harm found after the merge ${of('missed')} · ${minutes.toFixed(1)} min · merged ${of('merged')}`
    )
  }
  const tasks = new Map<string, Entry[]>()
  for (const e of all) tasks.set(e.task, [...(tasks.get(e.task) ?? []), e])
  return [
    ...[...tasks].map(([task, some]) => `${task} · ${count(some)}`),
    `All ${tasks.size} · ${count(all)}`,
  ].join('\n')
}
