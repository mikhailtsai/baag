#!/usr/bin/env node
// What the team lead runs. The same file waits for a single executor.
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Link, runId, settings } from './link.ts'

export const home = dirname(fileURLToPath(import.meta.url))
const usage = `bin.ts <project> <command>

  call <tool> [json]     a tool of Baag: backlog, read_spec, report, product, events, requirements
  start <number> [json]  starts an executor: {"title", "items", "notes"?, "executor"?}
  status                 what the executors do
  result <number>        the whole answer of a finished task
  stop <number>          stops the executor of a task
  clean <number>         removes the checkout of a task if its branch has everything

The JSON can also come on standard input: use - for it.`
export async function command([name, op, ...args]: string[]): Promise<string> {
  const [found] = name ? settings(name) : []
  if (!found)
    return (
      usage +
      '\n\nProjects: ' +
      settings()
        .map((s) => s.name)
        .join(', ')
    )
  const link = new Link(found, home)
  const json = (v?: string) => (v ? JSON.parse(v === '-' ? readFileSync(0, 'utf8') : v) : {})
  const id = runId('developer', args[0] ?? '')
  if (op === 'call') {
    const given = json(args[1])
    const exact = args[0] === 'report' ? link.exact(given) : given
    return JSON.stringify(await link.call(args[0], exact), null, 1)
  }
  if (op === 'start') {
    const run = await link.start('developer', args[0], json(args[1]))
    return `Started ${run.executor} for ${run.task}, attempt ${run.attempt}. You get a message when it ends.`
  }
  if (op === 'status')
    return (
      link
        .runs()
        .map((r) => `${r.id} · ${r.state} · ${r.executor} · attempt ${r.attempt} · ${r.title}`)
        .join('\n') || 'No executor was started yet.'
    )
  if (op === 'result') return link.run(id).result?.text ?? link.run(id).state
  if (op === 'stop') return link.stop(args[0])
  if (op === 'clean') {
    if (link.run(id).state === 'working') throw Error('It is being worked on')
    link.clean(id)
    return 'Removed'
  }
  return usage
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [op, ...args] = process.argv.slice(2)
  if (op === 'exec') await new Link(settings(args[0])[0], home).exec(args[1])
  else
    await command([op, ...args]).then(console.log, (e: Error) => {
      console.error(e.message)
      process.exitCode = 1
    })
}
