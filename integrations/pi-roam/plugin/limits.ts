// When the subscription of an executor is used up. That is nobody's fault, so it counts as no
// attempt, and the executors of this account rest until the time that the program has named.
export type Limit = {
  account: string
  since: number
  until: number
  // How often in a row it was used up at a time that nobody had named.
  tries: number
}
const minute = 60000
const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

// The words of Claude Code and of Codex at the beginning of a line. Work about limits can have
// the same words, so the caller looks only where the program itself says why it has failed.
const used =
  /^(?:error: *)?(?:you[’']ve (?:hit|reached) your (?:[\w’' -]{1,40} )?limit\b(?! of\b)|(?:claude (?:ai )?)?(?:5-hour|weekly|session|usage|opus|sonnet) limit reached\b|quota exceeded\b|you hit your spend cap\b|you[’']re out of (?:extra usage|usage credits)\b|your (?:org|organization|workspace) is out of (?:usage|credits)\b|credit balance is too low\b)/i
export const usedUp = (lines: string[]) => lines.map((l) => l.trim()).find((l) => used.test(l))

// "resets 3pm (America/Montevideo)", "resets Mon 12:00am", "resets Dec 30 at 3:15pm", "try again at 3:15 PM" or
// "try again at Dec 30th, 2026 3:15 PM". Both programs write the time of this computer.
export function named(line: string, now: number): number | undefined {
  const inside = (until: number) =>
    // The longest limit of both is a month. Anything else was read wrongly.
    until > now && until < now + 32 * 24 * 60 * minute ? until : undefined
  // "try again in 2 hours 5 minutes", or the seconds since 1970 behind a line.
  const span = line.match(/\btry again in ((?:\d+ ?(?:day|hour|minute|second)s?\b[ ,]*(?:and )?)+)/i)
  if (span) {
    const sizes: Record<string, number> = { d: 24 * 60, h: 60, m: 1, s: 1 / 60 }
    const parts = [...span[1].matchAll(/(\d+) ?([dhms])/gi)]
    const all = parts.reduce((sum, [, n, unit]) => sum + Number(n) * sizes[unit.toLowerCase()], 0)
    return inside(now + (all + 1) * minute)
  }
  const stamp = line.match(/limit reached\|(\d{10})\b/i)
  if (stamp) return inside(Number(stamp[1]) * 1000 + minute)
  const found = line.match(
    /(?:\bresets(?: at| on)?|\btry again at)\s+(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*,?(?: at)?\s+)?(?:([a-z]{3})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?(?:,| at)?\s+)?(\d{1,2})(?::(\d\d))?\s*([ap])\.?m\b/i,
  )
  if (!found) return
  const [, weekday, month, day, year, hour, minutes = '0', half] = found
  const at = new Date(now)
  if (month) {
    const which = months.indexOf(month.toLowerCase())
    if (which < 0) return
    at.setFullYear(year ? Number(year) : at.getFullYear(), which, Number(day))
  }
  at.setHours((Number(hour) % 12) + (/p/i.test(half) ? 12 : 0), Number(minutes), 0, 0)
  if (weekday && !month)
    at.setDate(at.getDate() + ((days.indexOf(weekday.toLowerCase()) - at.getDay() + 7) % 7))
  // Without a date it is the next time that the clock shows this.
  if (at.getTime() < now - 5 * minute) {
    if (weekday && !month) at.setDate(at.getDate() + 7)
    else if (!month) at.setDate(at.getDate() + 1)
    else if (!year) at.setFullYear(at.getFullYear() + 1)
  }
  return inside(at.getTime() + minute)
}
// Until when the account rests. Without a time in the words the pause doubles, up to six hours.
export function rest(account: string, line: string, before: Limit | undefined, now: number): Limit {
  const until = named(line, now)
  const tries = until ? 0 : (before?.tries ?? 0) + 1
  const since = before && before.until > now - 6 * 60 * minute ? before.since : now
  return {
    account,
    since,
    until: until ?? now + Math.min(6 * 60, 15 * 2 ** (tries - 1)) * minute,
    tries,
  }
}
