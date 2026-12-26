// Pi Roam's side of the link: one project with one team lead for each project
// in the settings. Everything else is in link.ts.
import {
  BACKGROUND_CONTEXT,
  contribute,
  defineFacet,
  sessionOf,
  Workspace,
} from '@earendil-works/pi-roam/v1'
import { pluginFile } from '@earendil-works/chord/plugins'
import { Project } from '@earendil-works/pi-roam/v1/coding'
import { makeWorkspace, ServerRuntime, Things } from '@earendil-works/pi-roam/v1/server'
import {
  SessionControl,
  type SessionSummary,
  SessionWorkspace,
} from '@earendil-works/pi-roam/v1/sessions'
import { existsSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { known, Link, settings, settingsFile, type Lead, type Send, type Settings } from './link.ts'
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
    const send =
      (link: Link): Send =>
      (text, requestId, state) =>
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
                name: 'Baag · ' + link.s.name,
                input: { folder: link.s.folder as never },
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
                input: (link.s.lead?.model ? { model: link.s.lead.model } : {}) as never,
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
        }, BACKGROUND_CONTEXT)
    const lead: Lead = (state) =>
      runtime.value.host.root(async (root) => {
        const things = await root.get(Things, {})
        const [row] = await things.factsOf({ rows: [sessionOf(state.session as never)] }, root)
        const about = row?.summary as SessionSummary | null | undefined
        if (about?.run === 'failed') return { broke: about.reason ?? 'unknown' }
        return about?.run === 'busy' ? 'busy' : 'fine'
      }, BACKGROUND_CONTEXT)
    // For whoever is about to remove the link. Stop ends only the main conversation of a
    // session. In an archived project nothing works any more, also no subagent, and no message
    // can begin a new turn. Only the project that the link has made is archived.
    const leave = (link: Link) =>
      runtime.value.host.root(async (root) => {
        const project = link.state().project as never
        if (project) {
          const things = await root.get(Things, {})
          const archived = async () => {
            const [about] = await things.archivedOf({ workspaces: [project] }, root)
            // Somebody may have deleted it.
            return !about || about.archived
          }
          if (!(await archived())) {
            const parent = await root.get(Workspace, { workspace: await things.pi({}, root) })
            await parent.archiveWorkspace({ workspace: project, archived: true }, root)
            if (!(await archived())) throw Error('its project is not archived')
          }
        }
        // Without a project in the state nobody knows whether a team lead works somewhere.
        writeFileSync(link.left, project ? 'archived' : 'no project')
      }, BACKGROUND_CONTEXT)
    async function poll() {
      if (busy) return
      busy = true
      try {
        const leaving = known(home).filter((link) => existsSync(link.leaving))
        for (const link of leaving)
          if (!existsSync(link.left))
            await leave(link).catch((e: Error) => note(link.s.name, 'It could not stop: ' + e.message))
        const stays = (link: Link) => !leaving.some((l) => l.s.name === link.s.name)
        let all: Settings[]
        try {
          all = settings()
          if (!existsSync(settingsFile()) && known(home).length)
            throw Error(settingsFile() + ' is not there')
        } catch (e) {
          for (const link of known(home).filter(stays)) await link.stopped(e as Error, send(link))
          throw e
        }
        for (const s of all) {
          const link = new Link(s, home)
          if (!stays(link)) continue
          try {
            if (s.wrong) {
              await link.stopped(Error(s.wrong), send(link))
              throw Error(s.wrong)
            }
            await link.poll(send(link), lead)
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
