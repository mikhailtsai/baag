import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { readRepository } from '../src/runner/repository.ts'
export function repositoryFixture(root: string) {
  const dir = join(root, 'product')
  mkdirSync(join(dir, 'public'), { recursive: true })
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=test@baag.invalid',
        '-c',
        'commit.gpgSign=false',
        ...args,
      ],
      {
        cwd: dir,
        env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
        encoding: 'utf8',
      },
    ).trim()
  git('init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'public/index.html'), '<!doctype html><title>Old site</title>')
  writeFileSync(join(dir, 'public/app.js'), '// Original asset')
  writeFileSync(join(dir, 'private.txt'), 'unselected fixture marker')
  writeFileSync(join(dir, 'notes.txt'), 'source only fixture')
  symlinkSync('../private.txt', join(dir, 'public/link.txt'))
  git('add', '.')
  git('commit', '-qm', 'Base')
  writeFileSync(join(dir, 'public/index.html'), 'staged local change')
  git('add', 'public/index.html')
  writeFileSync(join(dir, 'public/index.html'), 'unstaged local change')
  const config = join(root, 'repo.json')
  process.env.BAAG_REPOSITORY = config
  const select = (paths = ['public/app.js', 'public/index.html', 'notes.txt'], adapter?: string) =>
    writeFileSync(config, JSON.stringify({ directory: dir, name: 'Class demo', files: paths, adapter }))
  select()
  return { dir, git, select, ...readRepository() }
}
