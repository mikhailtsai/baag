// Tries the link in a real Pi Roam with real models: a mistake that was in the product before,
// a question about the specification, harm that a careless developer does, and a restart of
// Pi Roam while an executor works.
//
//   node integrations/pi-roam/trial.ts
//
// This file only starts the trial and waits. Everything else, with a Pi Roam of its own and all
// executors, runs in one service of systemd, see trial-inside.ts. However it ends, also if
// something hangs or this program is killed, systemd ends every process of it and removes the
// Pi Roam with its sign-in. Nothing has to be cleaned up by programs that can fail themselves.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const unit = 'baag-trial'
const minutes = Number(process.env.TRIAL_MINUTES ?? 25)
const signIn = 15
const repo = join(import.meta.dirname, '../..')
const claude = [
  ...['claude', '--strict-mcp-config', '-p', '--output-format', 'json'],
  ...['--permission-mode', 'acceptEdits', '--model', 'claude-opus-5-6', '--effort', 'medium'],
  ...['--allowedTools', 'Bash(node --test:*)', '--no-session-persistence'],
]
const codex = [
  ...['codex', 'exec', '--ignore-user-config', '--disable', 'apps', '--disable', 'plugins'],
  // Only the newest Codex has --effort.
  ...['--model', 'gpt-6.3-astra', '-c', 'model_reasoning_effort=medium'],
  ...['--sandbox', 'workspace-write', '--ephemeral', '-'],
]

function wrong(): string | undefined {
  const run = (program: string, ...args: string[]) => {
    const { status, stdout, stderr, error } = spawnSync(program, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30000,
    })
    return { ok: status === 0, missing: !!error, said: `${stdout ?? ''}${stderr ?? ''}`.trim() }
  }
  if (process.env.CLAUDECODE)
    return 'This runs inside of Claude Code, which does not let an executor write. Use an ordinary terminal.'
  if (!run('systemctl', '--user', 'show-environment').ok || run('systemd-run', '--version').missing)
    return 'The trial needs Linux with systemd for your user, because that ends everything safely.'
  if (!process.env.TRIAL_MODEL && !process.stdin.isTTY)
    return 'The trial needs a terminal, because you have to sign in to a model.'
  if (!existsSync(join(repo, 'node_modules'))) return `Run npm ci in ${repo} first.`
  if (run('git', '--version').missing) return 'git is not installed.'
  if (!run('ps', '-ww', '-axo', 'pid=,lstart=').ok) return 'The program ps is not installed (procps).'
  // Every Pi Roam on this computer reads these, also one with a home of its own.
  const shared = ['/etc/pi/mcp.json', '/etc/pi/mcp.d'].find((path) => existsSync(path))
  if (shared)
    return `The team lead of the trial would get your connections from ${shared}. Take it away for the trial, then run this again.`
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
  const { said } = run('systemctl', '--user', 'is-active', unit)
  if (/^(active|activating|deactivating|reloading)/.test(said))
    return `Another trial is running. Wait for it, or end it with: systemctl --user stop ${unit}`
}
const no = wrong()
if (no) {
  console.error(no)
  process.exit(1)
}

const dir = mkdtempSync(join(tmpdir(), 'baag-roam-'))
const report = mkdtempSync(join(homedir(), 'baag-roam-trial-'))
const inside = [process.execPath, '--no-warnings', join(import.meta.dirname, 'trial-inside.ts')]
// systemd reads this line itself, and $ means something there.
const after = [...inside, 'after', dir, report]
  .map((w) => JSON.stringify(w).replaceAll('$', '$$$$'))
  .join(' ')
const properties = [
  'KillMode=control-group',
  'TimeoutStopSec=15',
  `RuntimeMaxSec=${(minutes + signIn + 2) * 60}`,
  // In memory and only for this user. Pi Roam and its sign-in are there.
  'RuntimeDirectory=' + unit,
  'RuntimeDirectoryMode=0700',
  'ExecStopPost=' + after,
]
const service = spawn(
  'systemd-run',
  [
    ...['--user', '--quiet', '--collect', '--pipe', '--wait', '--service-type=exec', '--unit=' + unit],
    '--working-directory=' + dir,
    '--setenv=PATH=' + process.env.PATH,
    ...properties.map((p) => '--property=' + p),
    ...inside,
  ],
  // A group of its own, so that Ctrl+C reaches only this program.
  { stdio: ['pipe', 'inherit', 'inherit'], detached: true },
)
// The trial ends as soon as nobody holds this pipe any more. The settings go through it and
// not through the command, because everybody could read them there.
service.stdin.on('error', () => {})
service.stdin.write(
  JSON.stringify({ env: process.env, dir, report, repo, minutes, signIn, claude, codex }) + '\n',
)
if (process.stdin.isTTY) process.stdin.on('data', () => service.stdin.write('\n'))
let stopped = false
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(signal, () => {
    if (stopped) return
    stopped = true
    console.log('\nStopping everything. This takes up to half a minute.')
    service.stdin.end()
    spawn('systemctl', ['--user', 'stop', unit], { stdio: 'ignore', detached: true })
  })
for (const out of [process.stdout, process.stderr]) out.on('error', () => {})
const code = await new Promise<number | null>((done) => {
  service.on('error', () => done(null))
  service.on('exit', done)
})
const log = join(report, 'log.txt')
const began = existsSync(log)
if (!began || !/ (PASSED|FAILED.*)\n/.test(readFileSync(log, 'utf8')))
  console.log(
    'FAILED: ' +
      (stopped
        ? 'Stopped by hand'
        : began
          ? 'The trial was ended from outside or took too long'
          : 'systemd did not start the trial'),
  )
if (began) console.log('What everybody was told and answered is in ' + report)
else for (const path of [report, dir]) rmSync(path, { recursive: true, force: true })
process.exit(code === 0 && !stopped ? 0 : 1)
