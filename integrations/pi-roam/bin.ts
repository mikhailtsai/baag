#!/usr/bin/env node
// What the team lead runs. The same file waits for a single executor.
import { readFileSync, realpathSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brokenOff, Link, runId, settings } from './link.ts'

export const home = dirname(fileURLToPath(import.meta.url))
const usage = `bin.ts <project> <command>

  call <tool> [json]     a tool of Baag: backlog, read_spec, report, product, events, requirements
  start <number> [json]  starts an executor: {"title", "items", "notes"?, "risk"?, "executor"?, "fresh"?}
                         What is left out stays as in the plan or in the attempt before
  plan [number] [json]   lets the techlead split the open items, or cut one task anew: {"notes"?}
  status                 what the executors do and which results wait for a check or a merge
  result <number>        the whole answer of a finished task, and what its checks said
  stop <number>          stops the executor of a task, or the check of its result; stop plan
  check <number> [json]  has the last result of a task checked again: {"notes"?, "risk"?}
  merge <number>         puts a result that was accepted into the product
  clean <number>         removes the copy of a task if your repository has everything in it
  aside <number>         moves the copy of a task away, with everything that is only there
  history [number]       attempts, checks, returns and time of the tasks
  note <number> false|missed <text>
                         a check has returned good work, or harm was found after the merge

The JSON can also come on standard input: use - for it.`
const told: Record<string, string> = {
  waiting: 'is being checked or waits for it',
  accepted: 'accepted, run merge',
  returned: 'not accepted, start it again',
  open: 'not decided',
}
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
    const exact = args[0] === 'report' ? await link.exact(given) : given
    return JSON.stringify(await link.call(args[0], exact), null, 1)
  }
  if (op === 'start') {
    const run = await link.start('developer', args[0], json(args[1]))
    return `Started ${run.executor} for ${run.task}, attempt ${run.attempt}, in a copy that began from ${run.from ?? 'an earlier attempt'}. You get a message when it ends.${run.place ? ` Something was only in its earlier copy, which is now ${run.place}. Nobody removes that but you or the person.` : ''}`
  }
  if (op === 'plan') {
    const number = args[0]?.startsWith('{') || args[0] === '-' ? undefined : args[0]
    const run = await link.plan(number, json(args[number ? 1 : 0]).notes)
    return `${run.executor} plans ${run.items.length} items. You get a message when it ends.`
  }
  if (op === 'status') {
    const { broken } = link.state()
    const runs = link
      .runs()
      .map((r) => `${r.id} · ${r.state} · ${r.executor} · attempt ${r.attempt} · ${r.title}`)
    return [
      ...(broken ? [brokenOff(broken)] : []),
      ...link.resting().map((r) => 'Used up: ' + r),
      ...link.unfinished().map((b) => `Result of ${b.task} · ${told[b.state]} · ${b.title}`),
      ...(runs.length
        ? [...runs, 'result <number> shows the answer of a task and what its check said.']
        : ['No executor was started yet.']),
    ].join('\n')
  }
  if (op === 'result') return link.result(args[0] ?? '')
  if (op === 'stop') return link.stop(args[0])
  if (op === 'check') {
    const { notes, risk } = json(args[1])
    await link.recheck(args[0] ?? '', notes, risk)
    return 'The check begins within a few seconds, or as soon as nothing is in its way.'
  }
  if (op === 'merge') return link.merge(args[0] ?? '')
  if (op === 'history') return link.history(args[0])
  if (op === 'note') {
    link.judged(args[0] ?? '', args[1], args.slice(2).join(' '))
    return 'Noted'
  }
  if (op === 'clean') {
    await link.tidy(id)
    return 'Removed'
  }
  if (op === 'aside')
    return `Its copy is now ${await link.aside(id)}. The next start makes a new one. Nobody removes this one but you.`
  return usage
}
// The path in the command can be a link to this file, or go through one.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [op, ...args] = process.argv.slice(2)
  if (op === 'exec') await new Link(settings(args[0])[0], home).exec(args[1])
  else
    await command([op, ...args]).then(console.log, (e: Error) => {
      console.error(e.message)
      process.exitCode = 1
    })
}
