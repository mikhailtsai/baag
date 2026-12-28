// What the plugin in Pi Roam has to know. The keeper answers it, because it has the key.
import {
  Baag,
  type Development,
  left,
  madeFor,
  marked,
  type Memory,
  published,
  read,
  settings,
  stateFile,
  withdrawn,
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
  // Only the product can say now that the release is done.
  if (d.active?.step === 'waiting') {
    const work = read<Memory>(stateFile('work.json'))
    if (left(work && marked(work), d, s) || (await published(d, s))) {
      if (Date.now() - looked < often) return
      looked = Date.now()
      if (await withdrawn(d, s)) {
        const { release, edition, mark, attempt } = d
        const about = { release, edition, ...(mark ? { mark } : attempt && { attempt }) }
        await baag.report({ op: 'block', ...about, reason: reasonOf(d, s) })
      }
      return
    }
  }
  // The team lead writes no code. In the container it does not see the clone either.
  const folder = apart ? '/home/node/product' : s.folder
  if (madeFor(lead, d)) return { d, lead, folder }
  const approval = lead.approval ?? (await baag.earlier(lead.key, d))
  const follows = await baag.follows(approval, d)
  return { d, lead: begins({ ...lead, approval }, await baag.approval(d), follows), folder }
}
const reasonOf = (d: Development, s: { branch: string }) =>
  d.project.language === 'ru'
    ? `${d.name} опубликован, но ветка ${s.branch} продукта больше не называет этот релиз. Кто-то отменил публикацию или изменил файл версии. Решите, нужен ли этот релиз в продукте, и отправьте его ещё раз.`
    : `${d.name} was published, but the branch ${s.branch} of the product does not name this release any more. Somebody has undone it or changed the version file. Decide whether the product should have it, and send it again.`
// Asked once more before a message, now also of the server of the product.
export async function gone() {
  const { s, d } = await latest()
  return published(d, s, true)
}
