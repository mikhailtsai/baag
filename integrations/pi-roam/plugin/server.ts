// Looks every ten seconds whether Baag has a release in development and gives it to a team
// lead: one project in Pi Roam, and one session for each release.
import { BACKGROUND_CONTEXT, contribute, defineFacet, sessionOf } from '@earendil-works/pi-roam/v1'
import { pluginFile } from '@earendil-works/chord/plugins'
import { Project } from '@earendil-works/pi-roam/v1/coding'
import { makeWorkspace, ServerRuntime, Things } from '@earendil-works/pi-roam/v1/server'
import {
  SessionControl,
  type SessionSummary,
  SessionWorkspace,
} from '@earendil-works/pi-roam/v1/sessions'
import { nearestDefaults } from '@earendil-works/pi-roam/v1/server/sessions'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Baag, keyOf, left, type Memory, published, read, settings, stateFile, write } from './baag.ts'
import { begins, type Lead, message, type Run } from './lead.ts'
import { leadPlugin } from './plugin.ts'

const every = 10000
const by = { kind: 'plugin', plugin: leadPlugin.name } as const
const author = { ...by, name: 'Baag' } as const
const file = stateFile('lead.json')

export default defineFacet((host) =>
  contribute(host, leadPlugin.id('poll'), (self) => {
    const runtime = self.registry(ServerRuntime)
    let busy = false
    let said = ''
    let checked = ''
    // The same trouble, such as no network, is written once.
    const note = (text: string) => {
      if (text !== said) console.error('[baag] ' + (text || 'Works again'))
      said = text
    }
    async function poll() {
      const s = settings()
      const baag = new Baag(s)
      if (checked !== s.key) {
        await baag.onlyWork()
        checked = s.key
      }
      const d = await baag.development()
      if (!d.release || d.state !== 'development') return
      const release = d.release
      // Only the product can say now that the release is done.
      const waits = d.active?.step === 'waiting'
      if (waits && (left(read<Memory>(stateFile('work.json')), d, s) || (await published(d, s)))) return
      let lead = read<Lead>(file) ?? { sessions: {}, count: 0, at: 0, tries: 0 }
      if (lead.key !== keyOf(d) || lead.approval?.project !== d.project.id) {
        lead.approval ??= await baag.earlier(lead.key, d)
        const follows = await baag.follows(lead.approval, d)
        lead = begins(lead, await baag.approval(d), follows)
        // The next message can be hours away, and until then this is not asked again.
        write(file, lead)
      }
      await runtime.value.host.root(async (root) => {
        const things = await root.get(Things, {})
        const summary = async (session: string) => {
          const [row] = await things.factsOf({ rows: [sessionOf(session as never)] }, root)
          return row && ((row.summary ?? {}) as Partial<SessionSummary>)
        }
        const known = lead.sessions[release] && (await summary(lead.sessions[release]))
        // Somebody has deleted it, so a new one begins from the tasks in Baag.
        if (!known && lead.sessions[release]) {
          delete lead.sessions[release]
          delete lead.key
        }
        const run: Run = !known
          ? 'none'
          : known.run === 'busy' || known.run === 'failed'
            ? known.run
            : 'idle'
        const next = message(lead, d, run, Date.now())
        if (!next || (waits && (await published(d, s, true)))) return
        const pi = await things.pi({}, root)
        // A session that begins without a model never gets one by itself. Right after the
        // start Pi Roam may not have read its defaults yet.
        const { model } = await nearestDefaults(pi, root)
        if (!model) throw Error('Pi Roam has no default model for the team lead yet')
        // Each id is saved before the next step. After a crash in between an empty project
        // or session can be left over, but no second team lead.
        if (!lead.project) {
          const input = { folder: s.folder as never }
          const about = { workspace: pi, name: 'Baag', input, by }
          lead.project = (await makeWorkspace(things, Project, about, root)).workspace
          write(file, lead)
        }
        const fresh = !lead.sessions[release]
        if (fresh) {
          const about = {
            workspace: lead.project as never,
            name: 'R' + release,
            input: { model } as never,
            by,
          }
          lead.sessions[release] = (await makeWorkspace(things, SessionWorkspace, about, root)).workspace
          write(file, lead)
        }
        const rules = readFileSync(join(pluginFile('roles'), 'lead.md'), 'utf8')
        const session = await root.get(SessionControl, {
          session: sessionOf(lead.sessions[release] as never),
        })
        // The same number after a crash is the same message.
        const requestId = `${next.lead.key}:${next.lead.count}`
        const text = next.lead.count === 1 ? rules + '\n---\n\n' + next.text : next.text
        await session.send({ text, author, requestId }, root)
        write(file, { ...next.lead, project: lead.project, sessions: lead.sessions })
      }, BACKGROUND_CONTEXT)
    }
    self.open(
      async () => {
        const look = () => {
          if (busy) return
          busy = true
          void poll()
            .then(
              () => note(''),
              (e: Error) => note(e.message),
            )
            .finally(() => (busy = false))
        }
        look()
        return setInterval(look, every)
      },
      (timer) => clearInterval(timer),
    )
  }),
)
