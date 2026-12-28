// What the plugin in Pi Roam has to know. The keeper answers it, because it has the key.
import {
  Baag,
  type Development,
  keyOf,
  left,
  madeFor,
  type Memory,
  movedAway,
  noted,
  published,
  read,
  remembered,
  settings,
  standing,
  stateFile,
  stoodOf,
  waits,
  write,
} from './baag.ts'
import { begins, type Lead } from './lead.ts'
import { dropRecords } from './programs.ts'
import { apart } from './users.ts'

export type News = { d: Development; lead: Lead; folder: string }
let checked = ''
// How often the server of the product is asked while nothing else happens.
const often = 10 * 60000
let looked = 0
let dropped = 0
async function latest() {
  const s = settings()
  const baag = new Baag(s)
  if (checked !== s.key) {
    await baag.onlyWork()
    checked = s.key
  }
  return { s, baag, d: await baag.development() }
}
// The release in development and what the team lead remembers of it, or nothing to do.
export async function news(lead: Lead): Promise<News | undefined> {
  // Also while there is no release for a long time.
  if (Date.now() - dropped >= 60 * 60000) {
    dropped = Date.now()
    dropRecords()
  }
  const { s, baag, d } = await latest()
  if (!d.release || d.state !== 'development') return
  // Baag shows the runs, but which one was last is known here. It only serves the reminders, and
  // `baag status` tells the team lead if this file cannot be read.
  try {
    d.at = read<Memory>(stateFile('work.json'))?.at
  } catch {}
  if (waits(d)) {
    const file = stateFile('work.json')
    const work = await remembered<Memory>(baag, d)
    if (Date.now() - looked >= often) {
      looked = Date.now()
      // What the memory knows of exactly this sending. Until a command goes on with it, that lies
      // next to the work of the earlier one, which stays as it is for the first look.
      const own = work && madeFor(work, d) && !work.look
      const seen = own ? work : madeFor(work?.waited, d) ? work?.waited : undefined
      const stood = stoodOf(seen, d)
      const at = await standing(d, s, { stood, pushing: seen?.pushing })
      // Saved before anything else, also before a block: the note in Baag is gone after it.
      const kept: Memory = {
        ...(seen ?? { approval: await baag.approval(d), key: keyOf(d) }),
        stood: at.holds ? at.now : stood,
      }
      // A command can have written it meanwhile, and then that one knows better.
      if (seen?.stood !== kept.stood && JSON.stringify(read(file)) === JSON.stringify(work))
        write(file, own || !work ? kept : { ...work, waited: kept })
      if (!at.holds) {
        const { release, edition, mark, attempt } = d
        const about = { release, edition, ...(mark ? { mark } : attempt && { attempt }) }
        await baag.report({ op: 'block', ...about, reason: movedAway(d, s, at) })
        return
      }
    } else if (noted(d)) return
    // Only the product can say now that the release is done.
    if (left(work, d, s) || (await published(d, s))) return
  }
  // The team lead writes no code. In the container it does not see the clone either.
  const folder = apart ? '/home/node/product' : s.folder
  if (madeFor(lead, d)) return { d, lead, folder }
  const approval = lead.approval ?? (await baag.earlier(lead.key, d))
  const follows = await baag.follows(approval, d)
  return { d, lead: begins({ ...lead, approval }, await baag.approval(d), follows), folder }
}
// Asked once more before a message, now also of the server of the product.
export async function gone() {
  const { s, d } = await latest()
  return published(d, s, true)
}
