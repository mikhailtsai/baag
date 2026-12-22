import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { example, prompt } from './site.ts'
import type { Harness } from '../delivery/plan.ts'
import type { Failure, Finding } from '../delivery/dispatch.ts'
import { outputLimit, type Input } from '../delivery/protocol.ts'

export const browserImage = 'baag-verifier:local'
type Tool = 'pi' | 'claude' | 'docker'
export function argumentsFor(tool: 'pi' | 'claude', model?: string) {
  const args =
    tool === 'pi'
      ? [
          '--offline',
          '--print',
          '--mode',
          'text',
          '--no-tools',
          '--no-mcp',
          '--no-extensions',
          '--no-skills',
          '--no-session',
          '--no-prompt-templates',
          '--no-context-files',
          '--no-approve',
        ]
      : [
          '--print',
          '--output-format',
          'text',
          '--permission-mode',
          'dontAsk',
          '--permission-prompts',
          'none',
          '--no-session-persistence',
          '--strict-mcp-config',
          '--disable-slash-commands',
          '--setting-sources',
          '',
          '--settings',
          '{"disableAllHooks":true}',
          '--tools',
          '',
        ]
  return model ? [...args, '--model', model] : args
}
function environment(tool: Tool) {
  const keys = ['PATH', 'HOME', 'USER', 'LANG', 'XDG_CONFIG_HOME', 'XDG_RUNTIME_DIR', 'TMPDIR']
  if (tool === 'pi') keys.push('PI_CODING_AGENT_DIR')
  if (tool === 'claude') keys.push('CLAUDE_CONFIG_DIR', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL')
  if (tool === 'docker') keys.push('DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG')
  const env = Object.fromEntries(keys.filter((k) => process.env[k]).map((k) => [k, process.env[k]]))
  if (tool === 'claude') env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'
  return env
}
// Do not interpolate task text into arguments, paths, logs or commands.
async function execute(tool: Tool, args: string[], cwd: string, stdin: string, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<string>((resolve, reject) => {
    const child = spawn(tool, args, {
      cwd,
      shell: false,
      env: environment(tool),
      stdio: ['pipe', 'pipe', 'ignore'],
      detached: process.platform !== 'win32',
    })
    let stdout = '',
      overflow = false
    function stop() {
      if (!child.pid) return
      try {
        if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch {
        /* already gone */
      }
    }
    signal.addEventListener('abort', stop, { once: true })
    child.once('error', reject)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (s: string) => {
      if (overflow) return
      stdout += s
      if (stdout.length > outputLimit + 4096) {
        overflow = true
        stop()
      }
    })
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop)
      if (code !== 0 || signal.aborted || overflow) reject(Error('Runner process failed'))
      else resolve(stdout.trim())
    })
    child.stdin.on('error', () => {})
    child.stdin.end(stdin)
  })
}
export function sandbox(name: string, image = browserImage) {
  return [
    'run',
    '--pull=never',
    '--rm',
    '--name',
    name,
    '-i',
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--pids-limit=180',
    '--memory=768m',
    '--cpus=1',
    '--shm-size=128m',
    '--env=HOME=/tmp',
    '--tmpfs=/tmp:rw,nosuid,nodev,size=256m',
    '--user=node',
    image,
  ]
}
export async function probe(harness: Harness) {
  const cwd = await mkdtemp(join(tmpdir(), 'baag-probe-'))
  try {
    if (harness === 'local') return 'BAAG 1'
    const signal = AbortSignal.timeout(30000)
    if (harness === 'browser') {
      const image = await execute(
        'docker',
        ['image', 'inspect', browserImage, '--format', '{{.Id}}'],
        cwd,
        '',
        signal,
      )
      if (!image.startsWith('sha256:')) throw Error('Missing verifier image')
      const checks = [
        { item: 'a', title: 'Demo', label: 'Click', expected: 'Done', source: 'a', key: 'case-1' },
      ]
      const html = example({ phase: 'build', name: 'Probe', lang: 'en', checks, briefs: [], removed: [] })
      const result = await execute(
        'docker',
        sandbox('baag-probe-' + randomUUID(), image),
        cwd,
        JSON.stringify({ phase: 'verify', checks, html }),
        signal,
      )
      if (JSON.parse(result).checks?.[0]?.observed !== 'Done') throw Error('Browser probe failed')
      return image
    }
    const version = await execute(harness, ['--version'], cwd, '', signal)
    const help = await execute(harness, ['--help'], cwd, '', signal)
    if (!version || argumentsFor(harness).some((flag) => flag.startsWith('--') && !help.includes(flag)))
      throw Error('Unsupported harness flags')
    return version.split('\n')[0].slice(0, 90)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}
function toolSecretIn(value: string) {
  return [process.env.ANTHROPIC_API_KEY, process.env.BAAG_BLOCKED_OUTPUT].some(
    (s) => s && s.length >= 8 && value.includes(s),
  )
}
export type Result = { clean: boolean; output?: unknown; failure?: Failure; finding?: Finding }
export async function perform(
  harness: Harness,
  version: string,
  model: string | undefined,
  input: Input,
  signal: AbortSignal,
): Promise<Result> {
  const cwd = await mkdtemp(join(tmpdir(), 'baag-work-'))
  const result: Result = { clean: false }
  const container = 'baag-check-' + randomUUID()
  let browserRunning = false
  try {
    signal.throwIfAborted()
    if (input.phase === 'verify') {
      if (harness !== 'browser' || !version.startsWith('sha256:')) throw Error('Wrong runner')
      browserRunning = true
      const raw = await execute('docker', sandbox(container, version), cwd, JSON.stringify(input), signal)
      browserRunning = false
      const report = JSON.parse(raw)
      if (report.finding) {
        result.failure = 'test'
        result.finding = report.finding
      } else result.output = report
    } else if (harness === 'local') result.output = example(input)
    else if (harness === 'pi' || harness === 'claude') {
      const value = await execute(harness, argumentsFor(harness, model), cwd, prompt(input), signal)
      if (toolSecretIn(value)) result.failure = 'sensitive'
      else if (
        !value ||
        (input.phase === 'design'
          ? value.length > 8000
          : value.length > outputLimit ||
            !value.toLowerCase().startsWith('<!doctype html>') ||
            !value.toLowerCase().endsWith('</html>'))
      )
        result.failure = 'invalid'
      else result.output = value
    } else throw Error('Unexpected task')
  } catch {
    result.failure = signal.aborted ? 'timeout' : 'tool'
  } finally {
    try {
      if (browserRunning) {
        const active = await execute(
          'docker',
          ['ps', '-aq', '--filter', 'name=^/' + container + '$'],
          cwd,
          '',
          AbortSignal.timeout(6000),
        )
        if (active) await execute('docker', ['rm', '-f', container], cwd, '', AbortSignal.timeout(6000))
      }
      await rm(cwd, { recursive: true, force: true })
      result.clean = true
    } catch {
      return { failure: 'cleanup', clean: false }
    }
  }
  return result
}
