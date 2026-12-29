// Runs Claude Code and Codex, each time in a new conversation, and reads their answer.
import { spawn, type SpawnOptions } from 'node:child_process'
import {
  createWriteStream,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import { type Name, type Program, read, stateFile, write } from './baag.ts'
import { apart, as, calm, give, homeFor, type User } from './users.ts'
import { type Limit, rest, usedUp } from './limits.ts'

const most = 64 * 2 ** 20
const running = new Set<number>()
const end = (group: number) => {
  try {
    process.kill(-group, 'SIGKILL')
  } catch {
    // It has ended.
  }
}
// Nothing that a program has started goes on without it.
export function endAll() {
  for (const group of running) end(group)
}
// Pi Roam ends a command with SIGKILL, and only the command itself. So each program has a
// watcher in its own group. It reads from a pipe that nobody writes to: the pipe ends
// together with the command, however that ends, and the whole group goes with it.
const watched = '(read -r _ <&3; kill -9 -$$) >/dev/null 2>&1 & exec "$@" 3<&-'
export async function shell(
  command: string[],
  cwd: string,
  minutes: number,
  input = '',
  user?: User,
  record?: RunRecord,
  stop?: AbortSignal,
  // Called once everything is prepared, as the last thing before the program starts.
  starts?: () => void,
) {
  if (!user || !apart) return run(command, cwd, minutes, input, {}, record, stop, starts)
  // One that was left behind by a command that was killed must not meet the new one.
  calm(user)
  const home = user === 'check' ? homeFor(user) : undefined
  give(cwd, user)
  try {
    return await run(command, cwd, minutes, input, as(user, home), record, stop, starts)
  } finally {
    calm(user)
    if (home) rmSync(home, { recursive: true, force: true })
  }
}
function run(
  command: string[],
  cwd: string,
  minutes: number,
  input: string,
  who: SpawnOptions = {},
  record?: RunRecord,
  stop?: AbortSignal,
  starts?: () => void,
) {
  return new Promise<{ code: number | null; out: string; err: string; late: boolean }>((done, fail) => {
    starts?.()
    const child = spawn('sh', ['-c', watched, 'sh', ...command], {
      ...who,
      cwd,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
    })
    const group = child.pid
    if (group) running.add(group)
    const parts = { out: '', err: '' }
    const add = (to: 'out' | 'err') => (text: string) => {
      parts[to] = (parts[to] + text).slice(-most)
      record?.write(text, to === 'out' ? child.stdout : child.stderr)
    }
    child.stdout.setEncoding('utf8').on('data', add('out'))
    child.stderr.setEncoding('utf8').on('data', add('err'))
    // It may end without having read everything.
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    let late = false
    const timer = setTimeout(() => {
      late = true
      if (group) end(group)
    }, minutes * 60000)
    // Not after its end, when the system can have given the number to somebody else.
    stop?.addEventListener('abort', () => {
      if (group && running.has(group)) end(group)
    })
    child.on('error', fail)
    let code: number | null = null
    const finish = () => {
      clearTimeout(timer)
      done({ code, ...parts, late })
    }
    child.on('close', finish)
    child.on('exit', (ended) => {
      code = ended
      if (group) {
        end(group)
        running.delete(group)
      }
      // A program that has made itself independent can hold the output open.
      setTimeout(finish, 2000).unref()
    })
  })
}

export type Answer<T> = ({ answer: T } | { limit: string } | { failed: string }) & {
  tokens?: number
}
type Usage = Partial<
  Record<'input_tokens' | 'output_tokens' | 'cache_creation_input_tokens' | 'cached_input_tokens', number>
>
type Line<T> = {
  type?: string
  message?: string
  error?: { message?: string }
  usage?: Usage
  result?: string
  is_error?: boolean
  structured_output?: T
}
// What was read or written for the first time. Both programs read the same again with every
// step, which costs little and would hide everything else.
const spent = (usage: Usage | undefined) => {
  const { input_tokens = 0, output_tokens = 0, cached_input_tokens = 0 } = usage ?? {}
  const all =
    input_tokens - cached_input_tokens + (usage?.cache_creation_input_tokens ?? 0) + output_tokens
  return Number.isFinite(all) && all > 0 ? { tokens: Math.round(all) } : {}
}
export async function ask<T>(
  p: Program,
  prompt: string,
  schema: object,
  cwd: string,
  minutes: number,
  starts: () => void,
  record?: RunRecord,
  stop?: AbortSignal,
): Promise<Answer<T>> {
  const dir = mkdtempSync(join(tmpdir(), 'baag-'))
  const file = (name: string) => join(dir, name)
  try {
    writeFileSync(file('schema.json'), JSON.stringify(schema))
    // The container is the boundary, so neither program asks for permission or limits itself.
    const command =
      p.program === 'claude'
        ? [
            ...['claude', '-p', '--output-format', 'stream-json', '--verbose'],
            ...['--json-schema', JSON.stringify(schema)],
            ...['--model', p.model, '--effort', p.effort, '--strict-mcp-config'],
            ...['--dangerously-skip-permissions', '--no-session-persistence'],
          ]
        : [
            ...['codex', 'exec', '--json', '--ephemeral', '--ignore-user-config'],
            ...['--dangerously-bypass-approvals-and-sandbox', '--model', p.model, '--effort', p.effort],
            ...['--output-schema', file('schema.json'), '-o', file('answer.json'), '-'],
          ]
    give(dir, 'build')
    const { code, out, err, late } = await shell(
      command,
      cwd,
      minutes,
      prompt,
      'build',
      record,
      stop,
      starts,
    )
    if (late) return { failed: `${p.model} did not finish within ${minutes} minutes` }
    // Both write one event in each line, and the last ones say how it ended.
    const events = out.split('\n').flatMap((line) => parsed<Line<T>>(line) ?? [])
    let words = err.split('\n')
    let known: Pick<Answer<T>, 'tokens'> = {}
    if (p.program === 'claude') {
      const results = events.filter((e) => e.type === 'result')
      // Work in the background can begin another turn, whose result has no answer any more.
      const last = results.findLast((e) => e.structured_output && !e.is_error) ?? results.at(-1)
      known = spent(last?.usage)
      if (last?.structured_output && !last.is_error) return { ...known, answer: last.structured_output }
      words = last?.result !== undefined ? last.result.split('\n') : [...words, ...out.split('\n')]
    } else {
      known = spent(events.findLast((e) => e.type === 'turn.completed')?.usage)
      if (code === 0) {
        // The program has written it, and it must not name a file of the keeper.
        const plain = lstatSync(file('answer.json'), { throwIfNoEntry: false })?.isFile()
        const answer = plain ? parsed<T>(readFileSync(file('answer.json'), 'utf8')) : undefined
        if (answer) return { ...known, answer }
      }
      // Only what the program itself says about its end, and not the words of its work.
      const said = events.flatMap((e) =>
        e.type === 'turn.failed' ? (e.error?.message ?? []) : e.type === 'error' ? (e.message ?? []) : [],
      )
      words = [...words, ...said.flatMap((text) => text.split('\n'))]
    }
    const limit = usedUp(words)
    const end = words.join('\n').trim().slice(-1500)
    return { ...known, ...(limit ? { limit } : { failed: `${p.model} ended with ${code}: ${end}` }) }
  } catch (e) {
    return { failed: p.model + ': ' + (e as Error).message }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
function parsed<T>(text: string): T | undefined {
  try {
    const value = JSON.parse(text)
    return typeof value === 'object' && value ? value : undefined
  } catch {
    return
  }
}

// The whole record of a run, under the name that Baag shows no more than the result of.
const month = 30 * 24 * 60 * 60000
const records = () => stateFile('runs')
// It is written while the run goes on, so nothing is left out, whatever becomes of the run.
export class RunRecord {
  readonly #zip = createGzip()
  readonly #written: Promise<void>
  #lost = false
  constructor(run: string, begin: string) {
    const name = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '') + '-' + run + '.log.gz'
    // The work of the program is worth more than its record.
    const write = async () => {
      mkdirSync(records(), { recursive: true, mode: 0o700 })
      // A run can start more than one program, and then their records follow one another.
      const file = createWriteStream(join(records(), name), { flags: 'a', mode: 0o600 })
      await pipeline(this.#zip, file)
    }
    this.#written = write().catch((e: Error) => {
      this.#lost = true
      // Whoever waits for it goes on.
      this.#zip.emit('drain')
      console.error('The record of a run was not kept: ' + e.message)
    })
    this.write(begin)
  }
  // A program that prints faster than this can be written waits.
  write(text: string, from?: Readable) {
    // Something that was left behind can still print after the end.
    if (this.#lost || this.#zip.writableEnded || this.#zip.destroyed) return
    if (this.#zip.write(text) || !from) return
    from.pause()
    this.#zip.once('drain', () => from.resume())
  }
  end(text = '') {
    if (!this.#lost && !this.#zip.destroyed) this.#zip.end(text)
    return this.#written
  }
}
export function dropRecords(now = Date.now()) {
  // The keeper and a command can do this at once, and neither may fail because of it.
  const tries = (run: () => void) => {
    try {
      run()
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
        console.error('Old records were not deleted: ' + (e as Error).message)
    }
  }
  tries(() => {
    for (const name of readdirSync(records()))
      tries(() => {
        const path = join(records(), name)
        if (statSync(path).mtimeMs < now - month) rmSync(path, { force: true })
      })
  })
}

// How long each program rests, because its account is used up.
const file = stateFile('limits.json')
const limits = () => read<Partial<Record<Name, Limit>>>(file) ?? {}
export const restsUntil = (name: Name, now: number) => {
  const until = limits()[name]?.until ?? 0
  return until > now ? until : 0
}
export function rests(name: Name, line: string, now: number) {
  const all = limits()
  write(file, { ...all, [name]: rest(name, line, all[name], now) })
}
