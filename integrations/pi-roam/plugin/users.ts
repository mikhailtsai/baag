// Who runs what in the container. The command itself is the keeper: it has the key of Baag,
// the right to publish and the results. The programs and the tests of the product run as
// users of their own that can read none of it and write only into the copy they work in.
import { execFileSync, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export type User = 'build' | 'check'
// The image sets it: the numbers of the two users. Without it, as in the tests of BAAG,
// everything runs as whoever has called the command.
const ids = process.env.BAAG_USERS ? process.env.BAAG_USERS.split(',').map(Number) : undefined
export const apart = !!ids
const idOf = (user: User) => ids![user === 'build' ? 0 : 1]
const buildHome = () => process.env.BAAG_BUILD_HOME ?? '/home/build'

// For the options of a new process. The tests get an empty home and nothing that somebody
// has set for the container. The programs get their sign-ins.
export function as(user: User | undefined, home?: string) {
  if (!apart || !user) return {}
  const id = idOf(user)
  const known = Object.entries(process.env).filter(([name]) =>
    user === 'build'
      ? !/^(BAAG|GIT|SSH)_/.test(name)
      : ['PATH', 'LANG', 'TZ', 'TERM', 'CHROMIUM_PATH'].includes(name),
  )
  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(known),
    HOME: home ?? buildHome(),
    // The history belongs to the keeper. Reading it is allowed.
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'safe.directory',
    GIT_CONFIG_VALUE_0: '*',
    GIT_OPTIONAL_LOCKS: '0',
  }
  return { uid: id, gid: id, env }
}
// Nothing of this user goes on, also not what has made itself independent.
export function calm(user: User) {
  if (apart) spawnSync('sh', ['-c', 'kill -9 -1'], { ...as(user, '/'), stdio: 'ignore' })
}
export function homeFor(user: User) {
  const home = mkdtempSync(join(tmpdir(), 'baag-home-'))
  give(home, user)
  return home
}
// Hands a folder over. `find` and `chown -h` never follow a link.
export function give(path: string, user: User | undefined) {
  if (!apart || !user) return
  const id = idOf(user)
  execFileSync('chown', ['-hR', `${id}:${id}`, path])
  if (lstatSync(path).isDirectory()) chmodSync(path, 0o700)
}

// Where Git keeps what belongs to a copy, by the word of the clone and not of the copy.
export function gitFolder(clone: string, copy: string) {
  const all = join(clone, '.git', 'worktrees')
  try {
    for (const name of readdirSync(all))
      if (readFileSync(join(all, name, 'gitdir'), 'utf8').trim() === join(copy, '.git'))
        return join(all, name)
  } catch {
    // There is no copy yet.
  }
}
// Takes a copy back from the user that worked in it. A program could have put another
// repository in the place of ours, and Git runs what the settings of a repository say. So
// each place where Git looks for the clone or a submodule gets its right content again.
// Any other repository stays with that user, and Git refuses to work with it.
export function take(clone: string, copy: string) {
  if (!apart) return
  const at = gitFolder(clone, copy)
  if (!at) return
  const own = new Map([[join(copy, '.git'), at]])
  const modules = spawnSync('find', [join(at, 'modules'), '-name', 'HEAD', '-type', 'f'], {
    encoding: 'utf8',
  }).stdout
  for (const file of (modules ?? '').split('\n').filter(Boolean)) {
    const folder = dirname(file)
    const { status, stdout } = spawnSync(
      'git',
      ['config', '--file', join(folder, 'config'), 'core.worktree'],
      { encoding: 'utf8' },
    )
    if (status === 0) own.set(join(resolve(folder, stdout.trim()), '.git'), folder)
  }
  const real = [...own].filter(([file]) => file.startsWith(copy + '/') && inside(copy, dirname(file)))
  for (const [file, folder] of real) {
    const text = `gitdir: ${folder}\n`
    const now = lstatSync(file, { throwIfNoEntry: false })
    if (now?.isFile() && now.nlink === 1 && readFileSync(file, 'utf8') === text) continue
    rmSync(file, { recursive: true, force: true })
    writeFileSync(file, text, { flag: 'wx' })
  }
  const plain = (path: string) => path.replace(/[\\*?[\]]/g, '\\$&')
  execFileSync('find', [
    ...[copy, '-name', '.git'],
    ...real.flatMap(([file]) => ['!', '-path', plain(file)]),
    ...['-prune', '-o', '-exec', 'chown', '-h', '0:0', '{}', '+'],
  ])
}
// Whether a path leads there through real folders only.
function inside(copy: string, path: string): boolean {
  if (path === copy) return true
  return !!lstatSync(path, { throwIfNoEntry: false })?.isDirectory() && inside(copy, dirname(path))
}

// The programs can read the history of the clone, and so its settings and those of its
// submodules too. A token in them moves to where only the keeper reads it, and Git finds it
// there. The home itself stays open for the way to the clone, so each part closes itself.
export function hide(clone: string, secret: string[] = []) {
  if (!apart) return
  for (const path of secret)
    if (existsSync(path)) chmodSync(path, lstatSync(path).isDirectory() ? 0o700 : 0o600)
  const git = (...args: string[]) =>
    spawnSync('git', ['config', ...args], { cwd: clone, encoding: 'utf8' }).stdout ?? ''
  const history = join(clone, '.git')
  const modules = spawnSync(
    'find',
    [history, '-path', '*/modules/*', '-name', 'config', '-type', 'f', '!', '-path', '*/refs/*'],
    { encoding: 'utf8' },
  ).stdout
  const files = [join(history, 'config'), ...(modules ?? '').split('\n').filter(Boolean)]
  for (const file of files) clean(git, file)
  for (const name of readdirSync(homedir())) {
    const path = join(homedir(), name)
    if ((clone + '/').startsWith(path + '/')) continue
    const at = lstatSync(path)
    if (at.isFile()) chmodSync(path, at.mode & 0o700)
    else if (at.isDirectory() && name.startsWith('.')) chmodSync(path, 0o700)
  }
}
function clean(git: (...args: string[]) => string, file: string) {
  const all = git('--file', file, '--null', '--list').split('\0').filter(Boolean)
  for (const entry of all) {
    const at = entry.indexOf('\n')
    const [key, value] = at < 0 ? [entry, ''] : [entry.slice(0, at), entry.slice(at + 1)]
    if (/^(http|credential)\./.test(key) || /^url\..*@.*\.(push)?insteadof$/i.test(key)) {
      git('--global', '--add', key, value)
      git('--file', file, '--unset-all', key)
    } else if (/^(remote|submodule)\..*url$/.test(key) && /^https?:/.test(value)) {
      const url = new URL(value)
      if (!url.username && !url.password) continue
      const known = `${url.protocol}//${url.username}${url.password ? ':' + url.password : ''}@${url.host}\n`
      appendFileSync(join(homedir(), '.git-credentials'), known, { mode: 0o600 })
      if (!git('--global', '--get-all', 'credential.helper').split('\n').includes('store'))
        git('--global', '--add', 'credential.helper', 'store')
      url.username = url.password = ''
      git('--file', file, '--replace-all', key, url.href)
    }
  }
}
