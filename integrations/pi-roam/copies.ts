// Every task and every check has a full copy of the repository. An executor can write
// into all of it, also its settings and hooks. So after an executor has begun, no Git
// command runs in a copy: its files are read with the repository of the product, and its
// commits are fetched from it, which Git allows for a repository that nobody trusts.
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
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
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

export type Copy = { folder: string; commit: string; tree: string }
// `merged` is in seconds, because a start waits for it.
const limit = { minutes: 10, merged: 20 }
const safe = Object.entries({
  'core.hooksPath': '/dev/null',
  'core.fsmonitor': 'false',
  'core.sparseCheckout': 'false',
  'commit.gpgsign': 'false',
  'gc.auto': '0',
  'maintenance.auto': 'false',
  'submodule.recurse': 'false',
  'protocol.file.allow': 'always',
}).flatMap(([name, value]) => ['-c', name + '=' + value])
const lines = (text: string) => text.split('\n').filter(Boolean)
const parts = (text: string) => text.split('\0').filter(Boolean)
const some = (all: string[]) =>
  all.slice(0, 3).join(', ') + (all.length > 3 ? ` and ${all.length - 3} more` : '')
// Some tools, such as the module cache of Go, leave folders that nobody may write to.
function wipe(path: string) {
  try {
    rmSync(path, { recursive: true, force: true })
  } catch {
    const unlock = (folder: string) => {
      chmodSync(folder, 0o700)
      for (const e of readdirSync(folder, { withFileTypes: true }))
        if (e.isDirectory()) unlock(join(folder, e.name))
    }
    if (lstatSync(path).isDirectory()) unlock(path)
    rmSync(path, { recursive: true, force: true })
  }
}

export class Repository {
  readonly folder: string
  constructor(folder: string) {
    this.folder = folder
  }
  // A name can begin or end with a space, so nothing is taken off here.
  exactly(
    args: string[],
    { at = this.folder, index = '', input = '', set = safe } = {},
  ): Promise<string> {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(BAAG_|GIT_)/i.test(k)))
    return new Promise((done, failed) => {
      const child = execFile(
        'git',
        ['-C', at, ...set, ...args],
        {
          encoding: 'utf8',
          maxBuffer: 256 * 2 ** 20,
          timeout: limit.minutes * 60000,
          killSignal: 'SIGKILL',
          env: {
            ...env,
            LC_ALL: 'C',
            GIT_TERMINAL_PROMPT: '0',
            GIT_NO_LAZY_FETCH: '1',
            GIT_OPTIONAL_LOCKS: '0',
            ...(index ? { GIT_INDEX_FILE: index } : {}),
          },
        },
        (e, out, err) => {
          if (!e) return done(out)
          const why = e.killed ? `It took longer than ${limit.minutes} minutes.` : err.trim().slice(-600)
          failed(Error(`git ${args.find((a) => !a.startsWith('-'))} failed. ${why || e.message}`))
        },
      )
      child.stdin?.on('error', () => {})
      child.stdin?.end(input)
    })
  }
  async git(...args: string[]) {
    return (await this.exactly(args)).trim()
  }
  private async says(...args: string[]) {
    return this.git(...args).catch(() => '')
  }
  // A branch moves on. Reports and checks name the commit itself.
  async commit(version: string) {
    const found = await this.says('rev-parse', '--verify', '--end-of-options', version + '^{commit}')
    if (!found) throw Error('there is no commit ' + version + ' in ' + this.folder)
    return found
  }
  tip(branch: string) {
    return this.says('rev-parse', '--verify', '--quiet', 'refs/heads/' + branch)
  }
  async holds(earlier: string, later: string) {
    return !!(await this.says('merge-base', earlier, later).then((base) => base === earlier))
  }

  // Whether the product has once taken over this work with squash or rebase, which leaves
  // it out of the history: then putting it on top of a commit changed nothing there.
  // It names that commit, and throws if this cannot be found out.
  async merged(work: string, now: string) {
    const base = await this.says('merge-base', work, now)
    if (!base) return false
    const paths = parts(
      await this.exactly(['diff-tree', '-r', '-z', '--no-renames', '--name-only', base, work]),
    )
    if (!paths.length) return false
    // A commit that does not come from the base lacks more than this work. A removal, for
    // example, would look done where the thing to remove was never there.
    const since = lines(await this.git('rev-list', '--ancestry-path', now, '^' + base))
    if (!since.length) return false
    const some = paths.filter((path) => !path.includes('\n')).slice(0, 20)
    // The tree of each commit and what it has of these files.
    const states = async (commits: string[]) => {
      const names = commits.flatMap((c) => [c + '^{tree}', ...some.map((path) => c + ':' + path)])
      const found = lines(
        await this.exactly(['cat-file', '--batch-check=%(objectname)'], {
          input: names.join('\n') + '\n',
        }),
      ).map((l) => (/^[0-9a-f]+$/.test(l) ? l : ''))
      return commits.map((commit, n) => {
        const [tree, ...files] = found.slice(n * (some.length + 1), (n + 1) * (some.length + 1))
        return { commit, tree, files }
      })
    }
    const [before, after] = await states([base, work])
    const seen = new Set<string>()
    const possible = (await states(since)).filter(({ tree, files }) => {
      // A file as it was before the work does not have the work.
      if (files.some((id, n) => id && id === before.files[n] && id !== after.files[n])) return false
      // Other files matter only if one of these may have been renamed.
      const whole = some.length === paths.length && files.every((id, n) => id || !after.files[n])
      const state = whole ? files.join() : tree
      return !seen.has(state) && seen.add(state)
    })
    // The trial merges go into a repository of their own. It has no attributes, which could
    // name a program that decides a merge, and it takes the new objects away with it.
    const trial = mkdtempSync(join(tmpdir(), 'baag-merge-'))
    const until = Date.now() + limit.merged * 1000
    try {
      const format = await this.git('rev-parse', '--show-object-format')
      await this.git('init', '-q', '--bare', '--template=', '--object-format=' + format, '--', trial)
      await this.exactly(['config', 'core.attributesFile', '/dev/null'], { at: trial })
      mkdirSync(join(trial, 'objects/info'), { recursive: true })
      const objects = resolve(this.folder, await this.git('rev-parse', '--git-path', 'objects'))
      writeFileSync(join(trial, 'objects/info/alternates'), JSON.stringify(realpathSync(objects)) + '\n')
      for (let n = 0; n < possible.length; n += 100) {
        if (Date.now() > until)
          throw Error(`the history since then is too long for ${limit.merged} seconds`)
        const some = possible.slice(n, n + 100)
        const out = await this.exactly(
          ['merge-tree', '--write-tree', '--no-messages', '--name-only', '--stdin'],
          { at: trial, input: some.map(({ commit }) => `${base} -- ${commit} ${work}\n`).join('') },
        )
        // For each one: 1 if they do not contradict each other, the tree, the files that do.
        const all = out.split('\0\0').filter(Boolean)
        if (all.length !== some.length) throw Error('Git did not answer about every commit')
        const found = some.find((one, n) => all[n] === '1\0' + one.tree)
        if (found) return found.commit
      }
      return false
    } finally {
      wipe(trial)
    }
  }

  // The work together with the product as it is now, in a commit that no branch has yet.
  // If they contradict each other it names the files.
  async join(work: string, now: string, name: string, message: string) {
    let commit = work
    if (!(await this.holds(now, work))) {
      const out = await this.exactly(
        ['merge-tree', '--write-tree', '--no-messages', '--name-only', '--stdin'],
        { input: `${now} ${work}\n` },
      )
      const [clean, tree, ...files] = out.split('\0')
      if (clean !== '1') return { files: files.filter(Boolean) }
      commit = await this.git('commit-tree', tree, '-p', now, '-p', work, '-m', message)
    }
    // Git removes a commit after a while if nothing names it.
    await this.git('update-ref', 'refs/baag/' + name, commit)
    return { commit }
  }
  async drop(name: string) {
    await this.says('update-ref', '-d', 'refs/baag/' + name)
  }
  // The branch that is open in the folder of the person, or nothing.
  async branch() {
    return (await this.says('symbolic-ref', '-q', 'HEAD')).replace(/^refs\/heads\//, '')
  }
  // Moves the open branch to a commit that has all of it. That is the person's own folder,
  // so their settings and hooks apply. But Git may take none of their files: not one that
  // they have changed, nor one that it ignores, which it would overwrite without a word.
  // It names the branch and where it is, because the person can open another one meanwhile.
  async forward(commit: string, branch: string, from: string) {
    if ((await this.branch()) !== branch || (await this.commit('HEAD')) !== from)
      throw Error(
        `Nothing was merged, because ${this.folder} is not at ${from} in the branch ${branch} any more. Run merge again.`,
      )
    try {
      await this.exactly(
        ['merge', '--ff-only', '--no-overwrite-ignore', '--no-autostash', '--no-squash', '-q', commit],
        { set: [] },
      )
    } catch (e) {
      // Git changes the files first and moves the branch after that.
      const names = async (...args: string[]) =>
        parts(await this.exactly([...args, '-z', '--name-only', commit]).catch(() => ''))
      const change = await names('diff-tree', '-r', from)
      // Other files that the person has added stay as they are and say nothing.
      const missing = new Set(await names('diff-index', '--cached'))
      const half = (await this.commit('HEAD')) === from && !change.some((path) => missing.has(path))
      if (!half) throw e
      throw Error(
        `${(e as Error).message}\nGit has put the new files into ${this.folder} and could not move the branch. Nothing of yours is lost. When the reason above is removed, merge again, and that completes it.`,
      )
    }
    // A hook of the person may have added something.
    if (await this.holds(commit, 'refs/heads/' + branch)) return
    const open = await this.branch()
    throw Error(
      `The branch ${branch} did not get ${commit}. ` +
        (open !== branch && (await this.holds(commit, 'HEAD'))
          ? `Somebody has opened ${open || 'another version'} in ${this.folder} in this moment, and that has it now. Its earlier commits are still in it. The person decides whether it goes back.`
          : 'Git did not say why.'),
    )
  }

  // Why a copy would not have the files of this version as the product has them.
  async unfit(commit: string) {
    const all = parts(await this.exactly(['ls-tree', '-r', '-z', commit])).map((l) => {
      const [about, path] = [l.slice(0, l.indexOf('\t')), l.slice(l.indexOf('\t') + 1)]
      const [mode, , id] = about.split(' ')
      return { mode, id, path }
    })
    const modules = all.filter((f) => f.mode === '160000').map((f) => f.path)
    const filters = (text: string) => /^[^#\n]*\sfilter=/m.test(text)
    const filtered: string[] = []
    for (const { id, path } of all.filter((f) => basename(f.path) === '.gitattributes'))
      if (filters(await this.exactly(['cat-file', 'blob', id]))) filtered.push(path)
    const own = resolve(this.folder, await this.git('rev-parse', '--git-path', 'info/attributes'))
    if (existsSync(own) && filters(readFileSync(own, 'utf8'))) filtered.push('.git/info/attributes')
    return {
      modules: modules.length ? `submodules (${some(modules)})` : undefined,
      filters: filtered.length ? `Git filters such as LFS or git-crypt (${some(filtered)})` : undefined,
    }
  }

  // A copy gets its name only when it is complete and has exactly this commit.
  async copy(folder: string, commit: string, branch?: string): Promise<Copy> {
    const trees = dirname(folder)
    mkdirSync(trees, { recursive: true, mode: 0o700 })
    for (const name of readdirSync(trees))
      if (['.new-', '.old-', '.index-'].some((end) => name.startsWith(basename(folder) + end)))
        wipe(join(trees, name))
    const making = folder + '.new-' + randomBytes(4).toString('hex')
    const at = { at: making }
    try {
      await this.exactly(
        ['clone', '-q', '--no-hardlinks', '--no-checkout', '--template=', '--', this.folder, making],
        { at: trees },
      )
      // A clone of a shallow repository has only what a branch or a tag names.
      const has = this.exactly(['cat-file', '-e', commit], at).then(
        () => true,
        () => false,
      )
      if (!(await has))
        await this.exactly(['fetch', '-q', '--no-tags', '--', realpathSync(this.folder), commit], at)
      for (const name of ['user.name', 'user.email', 'core.autocrlf', 'core.eol']) {
        const value = await this.says('config', '--get', name)
        if (value) await this.exactly(['config', name, value], at)
      }
      await this.exactly(
        ['checkout', '-q', ...(branch ? ['-B', branch] : ['--detach']), commit, '--'],
        at,
      )
      const head = (await this.exactly(['rev-parse', 'HEAD'], at)).trim()
      const missing = parts(await this.exactly(['ls-files', '-z', '--deleted'], at))
      if (head !== commit || missing.length)
        throw Error(`The copy of ${commit} is not complete: ${some(missing) || 'it has ' + head}`)
      const tree = await this.tracked(making, commit)
      renameSync(making, folder)
      return { folder, commit, tree }
    } catch (e) {
      wipe(making)
      throw e
    }
  }
  remove(folder: string) {
    // What is left after a power cut does not look like a copy.
    const old = folder + '.old-' + randomBytes(4).toString('hex')
    if (!lstatSync(folder, { throwIfNoEntry: false })) return
    renameSync(folder, old)
    wipe(old)
  }
  // An executor can remove or replace its copy.
  own(folder: string) {
    const real = (path: string) => !!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()
    return real(folder) && real(join(folder, '.git'))
  }

  // Reads the files of a copy with an index of its own, from a commit of the product.
  private async reading<T>(
    folder: string,
    commit: string,
    use: (git: (args: string[], input?: string) => Promise<string>) => Promise<T>,
  ) {
    const index = folder + '.index-' + randomBytes(4).toString('hex')
    const own = await this.git('rev-parse', '--absolute-git-dir')
    const git = (args: string[], input?: string) =>
      this.exactly(['--git-dir=' + own, '--work-tree=' + realpathSync(folder), ...args], {
        at: folder,
        index,
        input,
      })
    try {
      await git(['read-tree', commit])
      return await use(git)
    } finally {
      for (const file of [index, index + '.lock']) rmSync(file, { force: true })
    }
  }
  // The files of the version as they are now. Two results differ if one was changed.
  async tracked(folder: string, commit: string) {
    return this.reading(folder, commit, async (git) => {
      const inner = await this.inner(folder)
      await git(['add', '-u', '--', '.', ...inner.map((path) => ':(exclude,literal)' + path)])
      return (await git(['write-tree'])).trim()
    })
  }
  async changed({ folder, commit, tree }: Copy) {
    if (!this.own(folder)) return 'its copy is not there any more'
    // Git does not look into such a folder, so nobody can say what was changed there.
    const inner = await this.inner(folder)
    if (inner.length) return 'there is another repository in ' + some(inner)
    const { HEAD } = await this.refs(folder)
    if (HEAD !== commit) return HEAD ? 'its copy has ' + HEAD + ' now' : 'its copy has no commit any more'
    const now = await this.tracked(folder, commit)
    if (now === tree) return
    const files = parts(await this.exactly(['diff-tree', '-r', '-z', '--name-only', tree, now]))
    return 'files of the version were changed: ' + some(files)
  }
  // Every name in a copy and what it means. HEAD can be in no branch.
  private async refs(folder: string): Promise<Record<string, string>> {
    const all = await this.git('ls-remote', '--', join(folder, '.git'))
    return Object.fromEntries(lines(all).map((l) => l.split('\t').reverse()))
  }
  // Repositories inside of a copy, by their folders. They have a history of their own.
  private async inner(folder: string) {
    const found: string[] = []
    const look = (path: string) => {
      for (const e of readdirSync(join(folder, path), { withFileTypes: true }))
        if (e.name.toLowerCase() === '.git') {
          if (path) found.push(path)
        } else if (e.isDirectory()) look(join(path, e.name))
    }
    look('')
    return found
  }

  // Takes the work out of a copy into a branch of the product: the commits of the
  // executor and, on top of them, the files that it left.
  async keep(folder: string, branch: string, message: string, before?: string) {
    if (!this.own(folder)) throw Error(folder + ' is no copy any more. Look at it yourself.')
    const { HEAD } = await this.refs(folder)
    if (!HEAD) throw Error(folder + ' has no commit any more. Look at it yourself.')
    const parking = 'refs/baag/' + branch
    await this.git(
      'fetch',
      '-q',
      '--no-tags',
      '--no-write-fetch-head',
      '--no-recurse-submodules',
      '--',
      join(folder, '.git'),
      '+HEAD:' + parking,
    )
    try {
      // What was kept after an earlier attempt is not in the history of the copy.
      const parent = before && (await this.holds(HEAD, before)) ? before : HEAD
      let inside: string[] = []
      const tree = await this.reading(folder, parent, async (git) => {
        const listed = parts(await git(['ls-files', '-z', '--stage']))
        const modules = new Set(
          listed.flatMap((l) => (l.startsWith('160000 ') ? [l.slice(l.indexOf('\t') + 1)] : [])),
        )
        const inner = await this.inner(folder)
        const other = inner.filter((path) => !modules.has(path))
        inside = inner.filter((path) => modules.has(path))
        const ignored = other.length
          ? parts(
              await git(['check-ignore', '-z', '--no-index', '--stdin'], other.join('\0')).catch(
                () => '',
              ),
            )
          : []
        const lost = other.filter((path) => !ignored.includes(path))
        // Git keeps at most the number of such a repository, not its files.
        if (lost.length)
          throw Error(`${folder} has another repository in ${some(lost)}. Move it away first.`)
        await git(['add', '-A', '--', '.', ...inner.map((path) => ':(exclude,literal)' + path)])
        return (await git(['write-tree'])).trim()
      })
      const same = (await this.git('rev-parse', parent + '^{tree}')) === tree
      const commit = same ? parent : await this.git('commit-tree', tree, '-p', parent, '-m', message)
      return { commit, branch: await this.name(branch, commit), inside }
    } finally {
      await this.says('update-ref', '-d', parking)
    }
  }
  // A branch only moves forward. If somebody went on in it, or has it open, the commit
  // gets a name next to it, and the same holds for that name.
  private async name(branch: string, commit: string) {
    const open = lines(await this.git('worktree', 'list', '--porcelain'))
    for (let n = 0; ; n++) {
      const next = branch + (n ? '-' + commit.slice(0, 12) : '') + (n > 1 ? '-' + n : '')
      const tip = await this.tip(next)
      if (tip === commit) return next
      if (open.includes('branch refs/heads/' + next)) continue
      if (tip && !(await this.holds(tip, commit))) continue
      // Git refuses if somebody has changed it in this moment.
      await this.git('update-ref', 'refs/heads/' + next, commit, tip)
      return next
    }
  }

  // What would be lost with a copy.
  async only(folder: string, base?: string, before?: string) {
    if (!this.own(folder)) return 'no history any more'
    const inner = await this.inner(folder)
    if (inner.length) return 'another repository in ' + some(inner)
    const { HEAD, ...refs } = await this.refs(folder)
    if (!HEAD) return 'no commit'
    // A folder that `git worktree` has made somewhere else has its commits only here.
    const linked = join(folder, '.git/worktrees')
    const more = existsSync(linked) ? readdirSync(linked) : []
    if (more.length) return 'the history of another working folder, ' + some(more)
    // Also what was replaced, or made apart from a branch.
    const seen = new Set([
      HEAD,
      ...Object.entries(refs).flatMap(([name, id]) => (name.startsWith('refs/remotes/') ? [] : [id])),
    ])
    const logs = (path: string) => {
      if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory())
        for (const name of readdirSync(path)) logs(join(path, name))
      else if (existsSync(path))
        for (const line of lines(readFileSync(path, 'utf8')))
          for (const id of line.split(' ').slice(0, 2)) if (/^[0-9a-f]{40,64}$/.test(id)) seen.add(id)
    }
    for (const name of ['HEAD', 'refs/heads', 'refs/stash']) logs(join(folder, '.git/logs', name))
    // The files of the copy are only there, so its branch must not have been removed.
    if (before) seen.add(before)
    const all = [...seen].filter((id) => !/^0+$/.test(id))
    const known = lines(
      await this.exactly(['cat-file', '--batch-check=%(objectname) %(objecttype)'], {
        input: all.join('\n') + '\n',
      }),
    )
    const lost = known.flatMap((l) => (l.endsWith(' missing') ? [l.split(' ')[0]] : []))
    const here = known.flatMap((l) => (l.endsWith(' missing') ? [] : [l.split(' ')[0]]))
    if (!lost.length && here.length)
      lost.push(
        ...lines(
          await this.exactly(
            [
              ...['rev-list', '--not', '--branches', '--tags', '--remotes'],
              ...(base ? [base] : []),
              ...['--not', '--stdin'],
            ],
            { input: here.join('\n') + '\n' },
          ),
        ),
      )
    if (lost.length) return 'commits that are in no branch: ' + some(lost)
    const against = before && (await this.holds(HEAD, before)) ? before : HEAD
    // Everything that is not as in the commit, also what Git ignores.
    const left = await this.reading(folder, against, async (git) =>
      parts(await git(['ls-files', '-z', '--modified', '--deleted', '--others'])),
    )
    if (left.length) return 'files that are in no commit: ' + some([...new Set(left)])
  }
}
