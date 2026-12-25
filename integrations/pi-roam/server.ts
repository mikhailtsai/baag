// Pi Roam's side of the link: one project with one team lead for each project
// in the settings. Everything else is in link.ts.
import { BACKGROUND_CONTEXT, contribute, defineFacet, sessionOf } from '@earendil-works/pi-roam/v1'
import { pluginFile } from '@earendil-works/chord/plugins'
import { Project } from '@earendil-works/pi-roam/v1/coding'
import { makeWorkspace, ServerRuntime, Things } from '@earendil-works/pi-roam/v1/server'
import { SessionControl, SessionWorkspace } from '@earendil-works/pi-roam/v1/sessions'
import { dirname } from 'node:path'
import { Link, settings } from './link.ts'
import { linkPlugin } from './plugin.ts'

const every = 10000
const by = { kind: 'plugin', plugin: linkPlugin.name } as const

const home = dirname(pluginFile('bin.ts'))

export default defineFacet((host) =>
  contribute(host, linkPlugin.id('poll'), (self) => {
    const runtime = self.registry(ServerRuntime)
    let busy = false
    const said = new Map<string, string>()
    // The same trouble, such as no network after sleep, is written once.
    const note = (name: string, text: string) => {
      if (said.get(name) !== text && text) console.error('[baag.link] ' + name + ': ' + text)
      said.set(name, text)
    }
    async function poll() {
      if (busy) return
      busy = true
      try {
        for (const s of settings()) {
          const link = new Link(s, home)
          try {
            await link.poll((text, requestId, state) =>
              runtime.value.host.root(async (root) => {
                const things = await root.get(Things, {})
                // Each id is saved before the next step. After a crash in between
                // an empty project or session may be left, but no second start.
                if (!state.project) {
                  const { workspace } = await makeWorkspace(
                    things,
                    Project,
                    {
                      workspace: await things.pi({}, root),
                      name: 'Baag · ' + s.name,
                      input: { folder: s.folder as never },
                      by,
                    },
                    root,
                  )
                  link.save(Object.assign(state, { project: workspace }))
                }
                if (!state.session) {
                  const { workspace } = await makeWorkspace(
                    things,
                    SessionWorkspace,
                    {
                      workspace: state.project as never,
                      name: 'Team lead',
                      input: (s.lead?.model ? { model: s.lead.model } : {}) as never,
                      by,
                    },
                    root,
                  )
                  link.save(Object.assign(state, { session: workspace }))
                }
                const session = await root.get(SessionControl, {
                  session: sessionOf(state.session as never),
                })
                const author = { kind: 'plugin', plugin: linkPlugin.name, name: 'Baag' } as const
                await session.send({ text, author, requestId }, root)
              }, BACKGROUND_CONTEXT),
            )
            note(s.name, '')
          } catch (e) {
            note(s.name, (e as Error).message)
          }
        }
      } catch (e) {
        note('settings', (e as Error).message)
      } finally {
        busy = false
      }
    }
    self.open(
      async () => {
        void poll()
        return setInterval(poll, every)
      },
      (timer) => clearInterval(timer),
    )
  }),
)
