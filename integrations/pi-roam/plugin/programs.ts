// Runs Claude Code and Codex, each time in a new conversation, and reads their answer.
import { spawn, type SpawnOptions } from 'node:child_process'
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
export async function shell(command: string[], cwd: string, minutes: number, input = '', user?: User) {
  if (!user || !apart) return run(command, cwd, minutes, input)
  // One that was left behind by a command that was killed must not meet the new one.
  calm(user)
  const home = user === 'check' ? homeFor(user) : undefined
  give(cwd, user)
  try {
    return await run(command, cwd, minutes, input, as(user, home))
  } finally {
    calm(user)
    if (home) rmSync(home, { recursive: true, force: true })
  }
}
function run(command: string[], cwd: string, minutes: number, input: string, who: SpawnOptions = {}) {
  return new Promise<{ code: number | null; out: string; err: string; late: boolean }>((done, fail) => {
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

export type Answer<T> = { answer: T } | { limit: string } | { failed: string }
export async function ask<T>(
  p: Program,
  prompt: string,
  schema: object,
  cwd: string,
  minutes: number,
): Promise<Answer<T>> {
  const dir = mkdtempSync(join(tmpdir(), 'baag-'))
  const file = (name: string) => join(dir, name)
  try {
    writeFileSync(file('schema.json'), JSON.stringify(schema))
    // The container is the boundary, so neither program asks for permission or limits itself.
    const command =
      p.program === 'claude'
        ? [
            ...['claude', '-p', '--output-format', 'json', '--json-schema', JSON.stringify(schema)],
            ...['--model', p.model, '--effort', p.effort, '--strict-mcp-config'],
            ...['--dangerously-skip-permissions', '--no-session-persistence'],
          ]
        : [
            ...['codex', 'exec', '--ephemeral', '--ignore-user-config'],
            ...['--dangerously-bypass-approvals-and-sandbox', '--model', p.model, '--effort', p.effort],
            ...['--output-schema', file('schema.json'), '-o', file('answer.json'), '-'],
          ]
    give(dir, 'build')
    const { code, out, err, late } = await shell(command, cwd, minutes, prompt, 'build')
    if (late) return { failed: `${p.model} did not finish within ${minutes} minutes` }
    let words = (err + '\n' + out).slice(-4000)
    if (p.program === 'claude') {
      const last = parsed<{ result?: string; is_error?: boolean; structured_output?: T }>(out)
      if (last?.structured_output && !last.is_error) return { answer: last.structured_output }
      words = last?.result ?? words
    } else if (code === 0) {
      // The program has written it, and it must not name a file of the keeper.
      const plain = lstatSync(file('answer.json')).isFile()
      const answer = plain ? parsed<T>(readFileSync(file('answer.json'), 'utf8')) : undefined
      if (answer) return { answer }
    }
    const limit = usedUp(words.split('\n'))
    return limit ? { limit } : { failed: `${p.model} ended with ${code}: ${words.trim().slice(-1500)}` }
  } catch (e) {
    return { failed: p.model + ': ' + (e as Error).message }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
function parsed<T>(text: string): T | undefined {
  try {
    return JSON.parse(text)
  } catch {
    return
  }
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
