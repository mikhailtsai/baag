// Which programs belong to an executor, and what goes on after it has ended.
import { execFile } from 'node:child_process'
import { readdirSync, readlinkSync, realpathSync } from 'node:fs'
import { connect } from 'node:net'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'

const command = promisify(execFile)
const options = { encoding: 'utf8', maxBuffer: 64 * 2 ** 20, timeout: 20000 } as const

export type Process = {
  pid: number
  parent: number
  group: number
  born: string
  name: string
  // It waits in a terminal for what somebody types, and runs nothing by itself.
  shell: boolean
}
// `sh -c …` and `sh file` are programs, and so is what a shell becomes with `exec`.
const waits = (name: string) => /^-?(\S*\/)?(ba|da|z|k|c|tc|fi)?sh( --?[a-z]+)*$/.test(name)
// A program that goes on, or a port that somebody still answers on.
// A shell in a terminal counts only as long as it is in the folder `in`.
export type Left = { pid: number; born: string; name: string; in?: string } | { port: number }

// Without this list nobody can say what has ended, so trouble with it is never hidden.
export async function processes() {
  // Without -ww it cuts long lines off, and with them the folder.
  const { stdout } = await command(
    'ps',
    ['-ww', '-axo', 'pid=,ppid=,pgid=,stat=,tty=,lstart=,command='],
    {
      ...options,
      env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
    },
  )
  const all = new Map<number, Process>()
  for (const line of stdout.split('\n')) {
    const found = line.match(
      /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+\s+\S+\s+\d+\s+\S+\s+\d+)\s+(.*)$/,
    )
    // One that has ended stays in the list until its parent looks at it.
    if (!found || /^[ZX]/.test(found[4])) continue
    const [pid, parent, group] = found.slice(1, 4).map(Number)
    const born = found[6].replace(/\s+/g, ' ')
    const shell = !/^[?-]+$/.test(found[5]) && waits(found[7].trim())
    all.set(pid, { pid, parent, group, born, name: found[7], shell })
  }
  if (!all.has(process.pid)) throw Error('ps does not list the programs of this computer')
  return all
}
export function endGroup(group: number, signal: NodeJS.Signals) {
  try {
    process.kill(-group, signal)
  } catch {
    // It has ended in the meantime.
  }
}

// The groups of programs that an executor has started. Its tools run in groups of their
// own, and a program that they leave in the background stays in such a group. Something
// that has made itself independent, such as tmux, does not count: other programs of the
// person can run in it.
export class Family {
  readonly root: number
  readonly groups: Set<number>
  constructor(root: number, groups: Iterable<number> = []) {
    this.root = root
    this.groups = new Set([root, ...groups])
  }
  // While the executor works, whatever hangs on it belongs to it.
  look(all: Map<number, Process>) {
    if (!all.has(this.root)) return
    const linked = new Set([this.root])
    for (let size = 0; size < linked.size;) {
      size = linked.size
      for (const p of all.values()) if (linked.has(p.parent)) linked.add(p.pid)
    }
    for (const pid of linked) this.groups.add(all.get(pid)!.group)
    for (const group of this.groups)
      if (all.has(group) && !linked.has(group) && group !== this.root) this.groups.delete(group)
  }
  of(all: Map<number, Process>) {
    return [...all.values()].filter((p) => this.groups.has(p.group) && p.pid !== process.pid)
  }
  async end() {
    for (const [signal, times] of [
      ['SIGTERM', 25],
      ['SIGKILL', 15],
    ] as const) {
      if (!this.of(await processes()).length) return
      for (const group of this.groups) endGroup(group, signal)
      for (let i = 0; i < times; i++) {
        await new Promise((r) => setTimeout(r, 200))
        if (!this.of(await processes()).length) return
      }
    }
  }
}

// Linux says it when a folder was removed under a program, with the name that it had then.
const inside = (path: string, folder: string) => {
  const [at, home] = [path.replace(/ \(deleted\)$/, ''), folder].map((p) => p.normalize())
  return at === home || at.startsWith(home + '/') || at.startsWith(home + '.old-')
}
// lsof writes the bytes of other letters as \xc3\xb6 if it does not know the language.
const plain = (text: string) =>
  text.replace(/(\\x[0-9a-f]{2})+/g, (all) =>
    Buffer.from(all.replaceAll('\\x', ''), 'hex').toString('utf8'),
  )
const answers = (port: number) =>
  Promise.all(
    ['127.0.0.1', '::1'].map(
      (host) =>
        new Promise<boolean>((done) => {
          const socket = connect({ port, host })
          const end = (yes: boolean) => {
            socket.destroy()
            done(yes)
          }
          socket.setTimeout(2000, () => end(true))
          socket.on('connect', () => end(true))
          socket.on('error', () => end(false))
        }),
    ),
  ).then((all) => all.includes(true))
// Who has something open in a folder or was started from it.
async function open(folder: string) {
  const found = new Set<number>()
  if (process.platform === 'linux') {
    const link = (path: string) => {
      try {
        return readlinkSync(path)
      } catch {
        // It has ended, or belongs to somebody else.
        return ''
      }
    }
    for (const pid of readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
      let files: string[] = []
      try {
        files = readdirSync(`/proc/${pid}/fd`).map((n) => `fd/${n}`)
      } catch {
        // The same.
      }
      if (['cwd', 'exe', ...files].some((n) => inside(link(`/proc/${pid}/${n}`), folder)))
        found.add(Number(pid))
    }
    return found
  }
  // It ends with 1 if a single file could not be read.
  const { stdout } = await command(
    'lsof',
    ['-nP', '-u', String(process.getuid?.()), '-Fpn'],
    options,
  ).catch((e: { stdout?: string; killed?: boolean }) => {
    // One that was stopped has not said everything.
    if (e.stdout && !e.killed) return { stdout: e.stdout }
    throw Error('lsof does not say which programs still use the folder')
  })
  let pid = 0
  for (const line of stdout.split('\n'))
    if (line[0] === 'p') pid = Number(line.slice(1))
    else if (line[0] === 'n' && inside(plain(line.slice(1)), folder)) found.add(pid)
  if (!pid) throw Error('lsof does not list the programs of this computer')
  return found
}
export async function leftovers(folder: string, port?: number): Promise<Left[]> {
  // The system knows a folder by its real path, which can be another one than ours.
  let real = folder
  try {
    real = join(realpathSync(dirname(folder)), basename(folder))
  } catch {
    // Nothing is there any more.
  }
  const using = await open(real)
  const all = await processes()
  const left: Left[] = [...all.values()]
    .filter(
      (p) =>
        p.pid !== process.pid &&
        (using.has(p.pid) || [folder, real].some((f) => p.name.includes(f + '/'))),
    )
    .map(({ pid, born, name, shell }) => ({
      pid,
      born,
      name: name.slice(0, 120),
      ...(shell && using.has(pid) ? { in: real } : {}),
    }))
  return port && (await answers(port)) ? [...left, { port }] : left
}
export async function still(left: Left[]) {
  if (!left.length) return []
  const all = await processes()
  const folders = new Map<string, Set<number>>()
  for (const l of left) if ('in' in l && l.in) folders.set(l.in, await open(l.in))
  const now = await Promise.all(
    left.map((l) => {
      if ('port' in l) return answers(l.port)
      const p = all.get(l.pid)
      return p?.born === l.born && (!l.in || !p.shell || folders.get(l.in)!.has(l.pid))
    }),
  )
  return left.filter((_, i) => now[i])
}
export const named = (left: Left[]) =>
  left
    .slice(0, 5)
    .map((l) => ('port' in l ? 'a program on port ' + l.port : `process ${l.pid} (${l.name})`))
    .join(', ') + (left.length > 5 ? ` and ${left.length - 5} more` : '')
