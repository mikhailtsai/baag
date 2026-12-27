// What the plugin in Pi Roam has to know. The keeper answers it, because it has the key.
import {
  Baag,
  type Development,
  keyOf,
  left,
  type Memory,
  published,
  read,
  settings,
  stateFile,
} from './baag.ts'
import { begins, type Lead } from './lead.ts'
import { apart } from './users.ts'

export type News = { d: Development; lead: Lead; folder: string }
let checked = ''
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
  // Only the product can say now that the release is done.
  if (d.active?.step === 'waiting')
    if (left(read<Memory>(stateFile('work.json')), d, s) || (await published(d, s))) return
  // The team lead writes no code. In the container it does not see the clone either.
  const folder = apart ? '/home/node/product' : s.folder
  if (lead.key === keyOf(d) && lead.approval?.project === d.project.id) return { d, lead, folder }
  const approval = lead.approval ?? (await baag.earlier(lead.key, d))
  const follows = await baag.follows(approval, d)
  return { d, lead: begins({ ...lead, approval }, await baag.approval(d), follows), folder }
}
// Asked once more before a message, now also of the server of the product.
export async function gone() {
  const { s, d } = await latest()
  return published(d, s, true)
}
