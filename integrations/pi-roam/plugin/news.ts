// What the plugin in Pi Roam has to know. The keeper answers it, because it has the key.
import {
  Baag,
  type Development,
  keyOf,
  left,
  madeFor,
  marked,
  type Memory,
  movedAway,
  noted,
  published,
  read,
  settings,
  standing,
  stateFile,
  stoodOf,
  write,
} from './baag.ts'
import { begins, type Lead } from './lead.ts'
import { apart } from './users.ts'

export type News = { d: Development; lead: Lead; folder: string }
let checked = ''
// How often the server of the product is asked while nothing else happens.
const often = 10 * 60000
let looked = 0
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
  const { s, baag, d } = await latest()
  if (!d.release || d.state !== 'development') return
  if (d.active?.step === 'waiting') {
    const file = stateFile('work.json')
    const stored = read<Memory>(file)
    const work = stored && marked(stored)
    if (Date.now() - looked >= often) {
      looked = Date.now()
      const own = work && madeFor(work, d) && !work.look ? work : undefined
      const at = await standing(d, s, { stood: stoodOf(own, d), pushing: own?.pushing })
      if (!at.holds) {
        const { release, edition, mark, attempt } = d
        const about = { release, edition, ...(mark ? { mark } : attempt && { attempt }) }
        await baag.report({ op: 'block', ...about, reason: movedAway(d, s, at) })
        return
      }
      // Without a memory this is all that the next look and the next command have.
      const kept: Memory | undefined =
        own ?? (stored ? undefined : { approval: await baag.approval(d), key: keyOf(d) })
      // A command can have written it meanwhile, and then that one knows better.
      if (kept && kept.stood !== at.now && JSON.stringify(read(file)) === JSON.stringify(stored))
        write(file, { ...kept, stood: at.now })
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
