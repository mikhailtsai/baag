// The trial of trial.ts in the Pi Roam that already runs for you. It needs no sign-in to a
// model, because the team lead gets the default one of your Pi Roam, and no systemd.
//
//   node integrations/pi-roam/trial-here.ts
//   node integrations/pi-roam/trial-here.ts clean
//
// It adds the plugin and one project with a session to your Pi Roam, and the settings of the
// link to ~/.config/baag. In the end it removes all of that but the project, which only a person
// can delete. If it is killed, `clean` does the same. The team lead has the connections and
// rules that every session of your Pi Roam has. Pi Roam itself is not restarted, so this does
// not show whether an executor outlives that.
import { spawn } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Link, type Settings } from './link.ts'
import { claude, codex, programs, run } from './trial-programs.ts'

const name = 'roam-trial'
const plugin = import.meta.dirname
const repo = join(plugin, '../..')
const settings = join(homedir(), '.config/baag/link.json')
const states = join(homedir(), '.local/state/baag')
const state = join(states, name)
// Is there from the first step to the last one of the cleaning.
const mark = join(homedir(), '.local/state/baag-roam-trial.json')
const minutes = Number(process.env.TRIAL_MINUTES ?? 25)
const installed = () => /\bbaag\.link\b/.test(run('pi-roam', 'plugin', 'list').said)

function wrong(): string | undefined {
  if (process.env.BAAG_LINK || process.env.BAAG_LINK_STATE)
    return 'BAAG_LINK is set here, but your Pi Roam may not know it. Unset it.'
  if (existsSync(mark))
    return 'A trial is running or was not cleaned up. Run this with the word clean first.'
  for (const path of [settings, state])
    if (existsSync(path)) return `${path} is there already, and this trial does not touch it.`
  if (!existsSync(join(repo, 'node_modules'))) return `Run npm ci in ${repo} first.`
  const missing = programs()
  if (missing) return missing
  if (!/^running/m.test(run('pi-roam', 'status').said)) return 'Your Pi Roam does not run. Start it.'
  if (installed()) return 'The link is in your Pi Roam already, and this trial does not touch it.'
}
async function clean() {
  if (!existsSync(mark)) return 'There is nothing to clean up.'
  const { dir, memory, report } = JSON.parse(readFileSync(mark, 'utf8'))
  // First, so that nothing new begins.
  run('pi-roam', 'plugin', 'off', 'baag.link')
  const link = new Link({ name } as Settings, plugin)
  const working = () => link.runs().filter((r) => r.state === 'working')
  for (const r of working()) writeFileSync(link.path(r.id, 'stop'), '')
  for (let i = 0; i < 40 && working().length; i++) await new Promise((r) => setTimeout(r, 500))
  const left = working().map((r) => `${r.id} still works`)
  run('pi-roam', 'plugin', 'remove', plugin)
  if (!/^running/m.test(run('pi-roam', 'status').said))
    left.push('Pi Roam does not run, so nobody knows whether the plugin is gone')
  else if (installed()) left.push('the plugin is still in Pi Roam')
  // Without the record of what is left nobody could end it.
  if (left.length) return `NOT CLEAN: ${left.join(', ')}. Run this again with the word clean.`
  for (const part of ['runs', 'history.jsonl'])
    if (existsSync(join(state, part))) cpSync(join(state, part), join(report, part), { recursive: true })
  const { ok, said } = run('git', '-C', join(dir, 'product'), 'log', '--graph', '--stat', '-p', 'main')
  if (ok) writeFileSync(join(report, 'history.txt'), said)
  // Somebody else could have written settings of their own in the first moments.
  if (existsSync(settings) && readFileSync(settings, 'utf8').includes(dir)) rmSync(settings)
  for (const path of [state, dir, memory]) rmSync(path, { recursive: true, force: true })
  for (const path of [dirname(settings), states])
    if (existsSync(path) && !readdirSync(path).length) rmdirSync(path)
  rmSync(mark)
  return `Everything is removed but the project "Baag · ${name}" in Pi Roam. What everybody was told and answered is in ${report}`
}

if (process.argv[2] === 'clean') {
  const said = await clean()
  console.log(said)
  process.exit(said.startsWith('NOT') ? 1 : 0)
}
const no = wrong()
if (no) {
  console.error(no)
  process.exit(1)
}
const [dir, memory] = ['', 'own-'].map((n) => mkdtempSync(join(tmpdir(), 'baag-roam-' + n)))
const report = mkdtempSync(join(homedir(), 'baag-roam-trial-'))
mkdirSync(dirname(mark), { recursive: true })
writeFileSync(mark, JSON.stringify({ dir, memory, report }), { mode: 0o600 })
for (const path of [settings, state]) mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
const inside = spawn(process.execPath, ['--no-warnings', join(plugin, 'trial-inside.ts')], {
  stdio: ['pipe', 'inherit', 'inherit'],
  detached: true,
  env: { ...process.env, RUNTIME_DIRECTORY: memory },
})
inside.stdin.on('error', () => {})
const here = { settings, states }
inside.stdin.write(
  JSON.stringify({ env: {}, dir, report, repo, minutes, signIn: 0, claude, codex, here }) + '\n',
)
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
  process.on(signal, () => {
    console.log('\nStopping everything. This takes up to half a minute.')
    inside.kill('SIGKILL')
  })
for (const out of [process.stdout, process.stderr]) out.on('error', () => {})
const code = await new Promise<number | null>((done) => {
  inside.on('error', () => done(null))
  inside.on('exit', done)
})
if (code === null) console.log('FAILED: The trial was stopped')
const said = await clean()
console.log(said)
process.exit(code === 0 && !said.startsWith('NOT') ? 0 : 1)
