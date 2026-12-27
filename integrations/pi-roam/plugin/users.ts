// Who runs what in the container. The command itself is the keeper: it has the key of Baag,
// the right to publish and the results. The programs and the tests of the product run as
// users of their own that can read none of it and write only into the copy they work in.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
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
  execFileSync('find', [
    ...[copy, '-name', '.git'],
    ...real.flatMap(([file]) => ['!', '-path', pattern(file)]),
    ...['-prune', '-o', '-exec', 'chown', '-h', '0:0', '{}', '+'],
  ])
}
// Whether a path leads there through real folders only.
function inside(copy: string, path: string): boolean {
  if (path === copy) return true
  return !!lstatSync(path, { throwIfNoEntry: false })?.isDirectory() && inside(copy, dirname(path))
}

// Settings of Git that nobody has to hide, unless they hold an address with a secret in it.
const plainKey =
  /^(core|extensions|branch|user|author|committer|diff|merge|pull|push|fetch|rebase|status|color|gc|pack|index|init|filter|worktree|log|commit|tag|receive|submodule|remote)\./i
const closedKey = /\.(proxy|proxyauthmethod|sshcommand|askpass)$/i
const secretAddress = /:\/\/[^/\s@]*:[^/\s@]*@|https?:\/\/[^/\s]*@|https?:\/\/\S*\?/i
const pattern = (path: string) => path.replace(/[\\*?[\]]/g, '\\$&')

type Entry = { key: string; value: string }
const config = (...args: string[]) => execFileSync('git', ['config', ...args], { encoding: 'utf8' })
function entries(file: string): Entry[] {
  if (!existsSync(file)) return []
  return config('--file', file, '--null', '--list')
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const at = entry.indexOf('\n')
      // One without a value means yes.
      return at < 0
        ? { key: entry, value: 'true' }
        : { key: entry.slice(0, at), value: entry.slice(at + 1) }
    })
}

// The programs can read the history of the clone, and so its settings and those of its
// submodules too. What could hold a secret moves to files that only the keeper reads. Its
// own settings of Git include each one exactly for the repository it comes from, so for the
// keeper nothing changes. The home stays open for the way to the clone, and all else in it
// closes itself.
export function hide(clone: string) {
  if (!apart || !existsSync(join(clone, '.git'))) return
  const home = homedir()
  const store = join(home, '.baag-git')
  mkdirSync(store, { recursive: true, mode: 0o700 })
  const history = realpathSync(join(clone, '.git'))
  const files = execFileSync(
    'find',
    [history, '(', '-name', 'config', '-o', '-name', 'config.worktree', ')', '-type', 'f'],
    { encoding: 'utf8' },
  )
    .split('\n')
    // A branch can have this name too.
    .filter((file) => file && existsSync(join(dirname(file), 'HEAD')) && !/\/(refs|logs)\//.test(file))
  const names = files.map((file) => createHash('sha256').update(file).digest('hex').slice(0, 32))
  // A copy that is made anew does not get the settings of the former one.
  for (const name of readdirSync(store)) if (!names.includes(name)) rmSync(join(store, name))
  const global = join(home, '.gitconfig')
  const included = new Set(entries(global).map(({ key, value }) => key + '\n' + value))
  for (const [i, file] of files.entries()) {
    const own = join(store, names[i])
    const folder = dirname(file)
    const now = entries(file)
    const keys = new Set(
      now
        .filter(
          ({ key, value }) =>
            !plainKey.test(key) || closedKey.test(key) || secretAddress.test(key + '\n' + value),
        )
        .map(({ key }) => key),
    )
    const before = entries(own)
    // What the person has set in the clone since counts.
    const stays = before.filter(({ key }) => !now.some((e) => e.key === key))
    if (keys.size || stays.length < before.length) {
      const fresh = own + '.new'
      rmSync(fresh, { force: true })
      writeFileSync(fresh, '', { mode: 0o600 })
      for (const { key, value } of [...stays, ...now.filter((e) => keys.has(e.key))]) {
        const path = /^include(if\..*)?\.path$/i.test(key) && !value.startsWith('~')
        const at = path ? resolve(folder, value) : value
        if (path && at.startsWith(history + '/') && existsSync(at)) chmodSync(at, 0o600)
        config('--file', fresh, '--add', key, at)
      }
      renameSync(fresh, own)
      for (const key of keys) config('--file', file, '--unset-all', key)
    }
    // An old address can also stand in a comment.
    const text = readFileSync(file, 'utf8')
    const lines = text.split('\n').filter((l) => !/^\s*[#;]/.test(l) || !secretAddress.test(l))
    if (lines.join('\n') !== text) writeFileSync(file, lines.join('\n'))
    if (!existsSync(own)) continue
    const places = [pattern(folder)]
    // The copies of the clone share its settings.
    if (file === join(history, 'config')) places.push(pattern(folder) + '/worktrees/*')
    for (const place of places) {
      const key = `includeif.gitdir:${place}.path`
      if (!included.has(key + '\n' + own)) config('--file', global, '--add', key, own)
    }
  }
  const needed = [clone, buildHome(), process.env.BAAG_WORK ?? '', ...(process.env.PATH ?? '').split(':')]
  for (const name of readdirSync(home)) {
    const path = join(home, name)
    const at = lstatSync(path)
    if (at.isSymbolicLink() || needed.some((n) => (n + '/').startsWith(path + '/'))) continue
    if (at.isFile() || at.isDirectory()) chmodSync(path, at.mode & 0o700)
  }
}
