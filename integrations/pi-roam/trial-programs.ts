// The programs that both trials need, trial.ts and trial-here.ts.
import { spawnSync } from 'node:child_process'

export const claude = [
  ...['claude', '--strict-mcp-config', '-p', '--output-format', 'json'],
  ...['--permission-mode', 'acceptEdits', '--model', 'claude-opus-5-6', '--effort', 'medium'],
  ...['--allowedTools', 'Bash(node --test:*)', '--no-session-persistence'],
]
export const codex = [
  ...['codex', 'exec', '--ignore-user-config', '--disable', 'apps', '--disable', 'plugins'],
  // Only the newest Codex has --effort.
  ...['--model', 'gpt-6.3-astra', '-c', 'model_reasoning_effort=medium'],
  ...['--sandbox', 'workspace-write', '--ephemeral', '-'],
]

export const run = (program: string, ...args: string[]) => {
  const { status, stdout, stderr, error } = spawnSync(program, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30000,
  })
  return { ok: status === 0, missing: !!error, said: `${stdout ?? ''}${stderr ?? ''}`.trim() }
}
// What is missing, in words for a person.
export function programs(): string | undefined {
  if (run('git', '--version').missing) return 'git is not installed.'
  if (!run('ps', '-ww', '-axo', 'pid=,lstart=').ok) return 'The program ps is not installed (procps).'
  const roam = run('pi-roam', '--version')
  if (!roam.ok) return 'Pi Roam does not start: ' + (roam.said || 'pi-roam is not installed')
  const help = run('claude', '--help')
  if (help.missing) return 'Claude Code is not installed.'
  // Claude Code takes options that it does not know if --help is there too.
  const unknown = claude.find((w) => /^--/.test(w) && !help.said.includes(w))
  if (unknown) return `Claude Code does not know ${unknown}. Update it.`
  // An older one would take these words as a task.
  if (/^\s+auth\b/m.test(help.said) && !run('claude', 'auth', 'status').ok)
    return 'Claude Code is not signed in. Run claude and sign in.'
  const version = run('codex', '--version')
  if (version.missing) return 'Codex is not installed.'
  const [, major, minor] = version.said.match(/(\d+)\.(\d+)\.\d+/) ?? []
  if (major === '0' && Number(minor) < 178)
    return `Codex ${major}.${minor} does not know the model gpt-6.3-astra. Update it to 0.178 or later.`
  // This starts nothing, but it refuses what it does not know.
  const options = run(codex[0], ...codex.slice(1, -1), '--help')
  if (!options.ok) return 'Codex does not take the options of this trial: ' + options.said
  if (!run('codex', 'login', 'status').ok) return 'Codex is not signed in. Run codex login.'
}
