// The trial of trial.ts in the Pi Roam that already runs for you. It needs no sign-in to a
// model, because the team lead gets the default one of your Pi Roam, and no systemd.
//
//   node integrations/pi-roam/trial-here.ts
//   node integrations/pi-roam/trial-here.ts clean
//
// It adds the plugin and one project with a session to your Pi Roam, and the settings of the
// link to ~/.config/baag. In the end it archives the project, which ends the team lead and its
// subagents, and removes the rest. Only a person can delete the project. If it is killed, `clean`
// does the same. The team lead has the connections and rules that every session of your Pi Roam
// has. Pi Roam itself is not restarted, so this does not show whether an executor outlives that.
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
const repo = join(import.meta.dirname, '../..')
const settings = join(homedir(), '.config/baag/link.json')
const states = join(homedir(), '.local/state/baag')
const state = join(states, name)
// Is there from the first step to the last one of the cleaning.
const mark = join(homedir(), '.local/state/baag-roam-trial.json')
const minutes = Number(process.env.TRIAL_MINUTES ?? 25)
// Undefined if Pi Roam does not say it.
const installed = () => {
  const { ok, said } = run('pi-roam', 'plugin', 'list')
  // Every Pi Roam has plugins of its own, so a list without them is none.
  if (!ok || !/\bpi\.\w+ +on\b/.test(said)) return
  return said.match(/\bbaag\.link +(on|off)\b/)?.[1] ?? (/\bbaag\.link\b/.test(said) ? 'on' : '')
}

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
  const there = installed()
  if (there === undefined) return 'Your Pi Roam does not say which plugins it has.'
  if (there) return 'The link is in your Pi Roam already, and this trial does not touch it.'
}
async function clean() {
  if (!existsSync(mark)) return 'There is nothing to clean up.'
  // An earlier version of this trial did not make a copy of the link for the plugin.
  const { dir, memory, report, plugin = import.meta.dirname } = JSON.parse(readFileSync(mark, 'utf8'))
  const link = new Link({ name } as Settings, plugin)
  const left: string[] = []
  const soon = async (done: () => boolean) => {
    for (let i = 0; i < 80 && !done(); i++) await new Promise((r) => setTimeout(r, 500))
    return done()
  }
  // The team lead first, so that nothing new begins. Only the plugin can archive its project, so it
  // has to be on for that. Pi Roam also remembers a plugin that was off when it was removed.
  if (existsSync(state)) writeFileSync(link.leaving, '')
  const there = installed()
  if (there === 'off') run('pi-roam', 'plugin', 'on', 'baag.link')
  if (there && existsSync(join(state, 'state.json')) && !(await soon(() => existsSync(link.left))))
    left.push(
      `the team lead may still work. Open the project "Baag · ${name}" and press Stop there, also for its subagents`,
    )
  // Somebody has removed the plugin or the state, or the project was not made yet.
  const alone = !existsSync(link.left) || readFileSync(link.left, 'utf8') !== 'archived'
  const working = () => link.runs().filter((r) => r.state === 'working')
  for (const r of working()) writeFileSync(link.path(r.id, 'stop'), '')
  await soon(() => !working().length)
  left.push(...working().map((r) => `${r.id} still works`))
  if (!left.length) {
    if (there) run('pi-roam', 'plugin', 'remove', plugin)
    const now = installed()
    if (now === undefined) left.push('Pi Roam does not run or does not say whether the plugin is gone')
    else if (now) left.push('the plugin is still in Pi Roam')
  }
  // Without the record of what is left nobody could end it.
  if (left.length) return `NOT CLEAN: ${left.join(', ')}. Run this again with the word clean.`
  for (const part of ['runs', 'past', 'history.jsonl'])
    if (existsSync(join(state, part))) cpSync(join(state, part), join(report, part), { recursive: true })
  const { ok, said } = run('git', '-C', join(dir, 'product'), 'log', '--graph', '--stat', '-p', 'main')
  if (ok) writeFileSync(join(report, 'history.txt'), said)
  // Somebody else could have written settings of their own in the first moments.
  if (existsSync(settings) && readFileSync(settings, 'utf8').includes(dir)) rmSync(settings)
  for (const path of [state, dir, memory]) rmSync(path, { recursive: true, force: true })
  for (const path of [dirname(settings), states])
    if (existsSync(path) && !readdirSync(path).length) rmdirSync(path)
  rmSync(mark)
  const told = `What everybody was told and answered is in ${report}`
  return alone
    ? `The files and the plugin are removed, but nobody could stop a team lead. If the project "Baag · ${name}" is in Pi Roam, open it and press Stop there, also for its subagents. ${told}`
    : `Everything is removed but the archived project "Baag · ${name}" in Pi Roam. Delete it with the button in its row of the archive: a click on its name restores it. ${told}`
}

if (process.argv[2] === 'clean') {
  const said = await clean()
  console.log(said)
  process.exit(/^(Everything|There is nothing)/.test(said) ? 0 : 1)
}
const no = wrong()
if (no) {
  console.error(no)
  process.exit(1)
}
const [dir, memory] = ['', 'own-'].map((n) => mkdtempSync(join(tmpdir(), 'baag-roam-' + n)))
const report = mkdtempSync(join(homedir(), 'baag-roam-trial-'))
mkdirSync(dirname(mark), { recursive: true })
try {
  writeFileSync(mark, JSON.stringify({ dir, memory, report, plugin: join(dir, 'link') }), {
    mode: 0o600,
    flag: 'wx',
  })
} catch (e) {
  for (const path of [dir, memory, report]) rmdirSync(path)
  console.error('Another trial has just begun: ' + (e as Error).message)
  process.exit(1)
}
for (const path of [settings, state]) mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
const inside = spawn(process.execPath, ['--no-warnings', join(import.meta.dirname, 'trial-inside.ts')], {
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
    console.log('\nStopping everything. This takes up to two minutes.')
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
process.exit(code === 0 && said.startsWith('Everything') ? 0 : 1)
