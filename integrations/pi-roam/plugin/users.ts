// Who runs what in the container. The command itself is the keeper: it has the key of Baag,
// the right to publish and the results. The programs and the tests of the product run as
// users of their own that can read none of it and write only into the copy they work in.
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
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

// Where the clone keeps its history. It can be another place than the clone.
function historyOf(clone: string) {
  // Git does not answer for a history of somebody else, and that is what has to be found.
  const args = ['-c', 'safe.directory=*', 'rev-parse', '--path-format=absolute', '--git-common-dir']
  const { stdout } = spawnSync('git', args, { cwd: clone, encoding: 'utf8' })
  return stdout?.trim() || join(clone, '.git')
}
// Makes all in a folder belong to the keeper alone. Files can disappear meanwhile, such as
// when Git tidies up, so only what is left at the end counts.
function own(folder: string) {
  const uid = String(process.getuid!())
  // A file that has just disappeared has no owner, so `find` would name it as somebody else's.
  // It has no links either, and with that it is left out.
  const all = ['-H', folder, '-ignore_readdir_race', '-links', '+0']
  const open = ['!', '-type', 'l', '-perm', '/022']
  for (let i = 0; ; i++) {
    spawnSync('find', [...all, '!', '-uid', uid, '-exec', 'chown', '-h', `${uid}:${uid}`, '{}', '+'])
    spawnSync('find', [...all, ...open, '-exec', 'chmod', 'go-w', '{}', '+'])
    const { status, stdout } = spawnSync(
      'find',
      [...all, '(', '!', '-uid', uid, '-o', ...open, ')', '-print', '-quit'],
      { encoding: 'utf8' },
    )
    if (status === 0 && !stdout) return
    if (i === 19)
      throw Error(`Others can write to ${stdout.trim() || folder}, and that cannot be changed`)
    // A list can miss files as long as others are deleted next to them.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * (i + 1))
  }
}
// All in the home of the keeper closes itself. Only the way to the clone and to what the
// others need stays open. Nobody else may write there or in the clone, because Git runs what
// lies in it. A shell or an earlier container can have made the files with any rights.
export function close(clone: string) {
  if (!apart) return
  const home = homedir()
  chmodSync(home, statSync(home).mode & 0o755)
  // What the programs read is there, and in it the copy that belongs to them.
  const work = process.env.BAAG_WORK
  if (work && existsSync(work))
    for (const path of [work, ...readdirSync(work).map((name) => join(work, name))]) {
      const at = lstatSync(path)
      if (!at.isSymbolicLink()) chmodSync(path, at.mode & 0o755)
    }
  if (existsSync(clone)) {
    // Git refuses to work with a clone of somebody else, so that comes first.
    own(realpathSync(clone))
    const places = [realpathSync(clone), historyOf(clone)].filter((path) => existsSync(path))
    places.forEach(own)
    for (const place of [clone, ...places])
      for (let path = dirname(place); path.startsWith(home + '/'); path = dirname(path))
        chmodSync(path, statSync(path).mode & 0o755)
  }
  const needed = [clone, buildHome(), process.env.BAAG_WORK ?? '', ...(process.env.PATH ?? '').split(':')]
  for (const name of readdirSync(home)) {
    const path = join(home, name)
    const at = lstatSync(path)
    if (at.isSymbolicLink() || needed.some((n) => (n + '/').startsWith(path + '/'))) continue
    if (at.isFile() || at.isDirectory()) chmodSync(path, at.mode & 0o700)
  }
}

export const secretAddress = /:\/\/[^/\s@]*:[^/\s@]*@|https?:\/\/[^/\s]*@/i
const written = /extraheader\s*=/i
const secretKey = /(token|secret|password|passwd|apikey|extraheader)$/i
const secretValue = /sshpass|(password|token|secret)=|authorization:|^[^/\s@]+:[^/\s@]+@[^/\s]+:\d+$/i

// The programs can read the history of the clone, and so the settings of Git in it and in
// its submodules. The keeper does not change them. It names each one that seems to hold a
// secret, and never the value.
export function exposed(clone: string) {
  if (!apart || !existsSync(join(clone, '.git'))) return []
  const history = historyOf(clone)
  const own = [clone, history].map((path) => (existsSync(path) ? realpathSync(path) : path))
  const found = new Set<string>()
  const seen = new Set<string>()
  const look = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    const before = found.size
    const { stdout } = spawnSync('git', ['config', '--file', file, '--null', '--list'], {
      encoding: 'utf8',
    })
    for (const entry of (stdout ?? '').split('\0').filter(Boolean)) {
      const [key, ...rest] = entry.split('\n')
      const value = rest.join('\n')
      // The key itself can hold an address.
      const name = secretAddress.test(key) ? key.slice(0, key.indexOf('.')) : key
      if (/^include(if\..*)?\.path$/i.test(key)) {
        const path = resolve(dirname(file), value.replace(/^~(?=\/)/, homedir()))
        const real = existsSync(path) ? realpathSync(path) : path
        if (![...own, clone].some((place) => real.startsWith(place + '/')))
          found.add(`${file}: ${name}, a file outside of the clone`)
        else if (existsSync(path)) look(real)
      } else if (
        secretKey.test(key) ||
        secretValue.test(value) ||
        secretAddress.test(entry) ||
        (/proxy$/i.test(key) && value.includes('@'))
      )
        found.add(`${file}: ${name}`)
    }
    // An old one can also stand in a comment, or in a file that Git cannot read.
    const text = found.size === before ? readFileSync(file, 'utf8') : ''
    if (secretAddress.test(text)) found.add(`${file}: an address with a name in it`)
    else if (written.test(text)) found.add(`${file}: http.extraHeader`)
  }
  const { stdout } = spawnSync(
    'find',
    ['-H', history, '-name', 'config*', '(', '-type', 'f', '-o', '-type', 'l', ')'],
    { encoding: 'utf8' },
  )
  for (const file of (stdout ?? '').split('\n'))
    if (file && existsSync(join(dirname(file), 'HEAD')) && existsSync(file) && statSync(file).isFile())
      look(file)
  return [...found]
}
export const keepSecrets =
  'Give Git the access outside of the clone: write the address without a name and a token, run `git config --global credential.helper store`, and Git keeps what you type once. For several tokens on one server also run `git config --global credential.useHttpPath true`. Other secret settings belong into `git config --global`.'
