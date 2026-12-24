import { maxSourceBytes } from '../limits.ts'
import { execFileSync } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { z } from 'zod'
import { ensure, equal, title } from '../graph.ts'
import { hash } from '../store.ts'
import { stableJson } from '../delivery/plan.ts'
import {
  changes,
  manifest,
  paths,
  inspectBundle,
  changedPaths,
  type Files,
  type Scope,
  type Manifest,
  type Bundle,
} from '../delivery/repository.ts'

const config = z
  .object({
    directory: z.string().refine(isAbsolute),
    name: title,
    files: paths,
    adapter: manifest.shape.adapter,
  })
  .strict()
function git(directory: string, args: string[], input?: string, index?: string) {
  const author = 'BAAG local runner'
  const email = 'runner@baag.invalid'
  return execFileSync(
    'git',
    [
      '--no-replace-objects',
      '--literal-pathspecs',
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'commit.gpgSign=false',
      ...args,
    ],
    {
      cwd: directory,
      input,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 10000,
      maxBuffer: maxSourceBytes + 200000,
      env: {
        PATH: process.env.PATH,
        LANG: 'C',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_NO_LAZY_FETCH: '1',
        GIT_TERMINAL_PROMPT: '0',
        GIT_ALLOW_PROTOCOL: '',
        GIT_AUTHOR_NAME: author,
        GIT_AUTHOR_EMAIL: email,
        GIT_COMMITTER_NAME: author,
        GIT_COMMITTER_EMAIL: email,
        ...(index ? { GIT_INDEX_FILE: index } : {}),
      },
    },
  )
}
function settings() {
  const file = process.env.BAAG_REPOSITORY
  ensure(file && isAbsolute(file), 'Choose an absolute BAAG_REPOSITORY configuration path')
  const c = config.parse(JSON.parse(readFileSync(file, 'utf8')))
  c.directory = realpathSync(c.directory)
  ensure(
    git(c.directory, ['rev-parse', '--show-toplevel']).toString().trim() === c.directory,
    'Use the repository root',
  )
  return c
}
const head = (dir: string) => git(dir, ['rev-parse', '--verify', 'HEAD^{commit}']).toString().trim()
export function readRepository(expected?: Manifest) {
  const { directory, name, files, adapter } = settings()
  const base = head(directory)
  const contents: Files = []
  let size = 0
  const entries = files.map((path) => {
    const row = git(directory, ['ls-tree', '-z', base, '--', path]).toString()
    if (!row) return { path, digest: null }
    const [info, location] = row.slice(0, -1).split('\t')
    const [mode, type, oid] = info.split(' ')
    ensure(
      location === path && mode === '100644' && type === 'blob',
      'Only regular text files are eligible',
    )
    const binary = git(directory, ['cat-file', 'blob', oid])
    size += binary.length
    ensure(size <= maxSourceBytes, 'Repository selection exceeds ' + maxSourceBytes + ' bytes')
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(binary)
    ensure(!text.includes('\0'), 'Binary files are outside this profile')
    contents.push({ path, text })
    return { path, digest: hash(text) }
  })
  const source = manifest.parse({ base, name, files: entries, ...(adapter ? { adapter } : {}) })
  ensure(!expected || equal(source, expected), 'Repository changed since pairing')
  return { directory, source, contents }
}
export function applyChanges(original: Files, scope: Scope, data: unknown): Files {
  const output = new Map(original.map((f) => [f.path, f.text]))
  for (const f of changes.parse(data).changes) {
    ensure(
      scope.source.files.some((v) => v.path === f.path),
      'File not selected',
    )
    output.set(f.path, f.text)
  }
  return scope.source.files.map(({ path }) => {
    const text = output.get(path)
    ensure(text !== undefined, 'Every new file must be supplied')
    return { path, text }
  })
}
export function repositoryPackage(scope: Scope, files: Files, web?: Files) {
  const b = inspectBundle(
    { format: 'baag-repository-1', ...scope, files, ...(web ? { web } : {}) },
    scope,
  )
  return stableJson(b)
}

// Deliberately separate from the runner. Only the local operator can create
// a branch. Never check out generated code, push it or modify the real index.
export function saveBranch(raw: string, expected: string) {
  ensure(hash(raw) === expected, 'Compare the exact package digest with the verified build')
  const b: Bundle = inspectBundle(JSON.parse(raw))
  ensure(stableJson(b) === raw, 'Expected a canonical package')
  const { directory } = readRepository(b.source)
  const branch = 'refs/heads/baag/r' + b.release + '-' + expected.slice(0, 16)
  const dir = mkdtempSync(join(tmpdir(), 'baag-branch-'))
  const index = join(dir, 'index')
  const invoke = (args: string[], input?: string) => git(directory, args, input, index).toString().trim()
  try {
    const base = b.source.base
    invoke(['read-tree', base])
    const updates = b.files
      .map(
        (f) =>
          '100644 ' +
          invoke(['hash-object', '-w', '--no-filters', '--stdin'], f.text) +
          '\t' +
          f.path +
          '\0',
      )
      .join('')
    invoke(['update-index', '-z', '--index-info'], updates)
    const tree = invoke(['write-tree'])
    const actual = invoke(['diff-tree', '--name-only', '--no-renames', '-r', '-z', base, tree])
      .split('\0')
      .filter(Boolean)
      .sort()
    ensure(equal(actual, changedPaths(b).sort()), 'Unselected change in the proposed tree')
    const message =
      'BAAG R' +
      b.release +
      '\n\nProject: ' +
      b.project +
      '\nPlan: ' +
      b.plan +
      '\nVerified package: ' +
      expected +
      '\n'
    const existing = invoke(['for-each-ref', '--format=%(refname)', branch])
    if (existing) {
      ensure(
        existing === branch &&
          invoke(['rev-parse', branch + '^{tree}']) === tree &&
          invoke(['rev-parse', branch + '^']) === base &&
          invoke(['log', '-1', '--format=%B', branch]) === message.trim(),
        'Branch already used',
      )
      return branch
    }
    const commit = invoke(['commit-tree', tree, '-p', base], message)
    ensure(head(directory) === base, 'Repository moved while preparing the branch')
    invoke(['update-ref', '--no-deref', branch, commit, ''])
    return branch
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
