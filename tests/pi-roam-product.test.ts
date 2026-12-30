import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { released } from '../src/artifact.ts'
import {
  skip,
  together,
  plan,
  builds,
  accepts,
  finds,
  testsFailed,
  container,
  all,
  whole,
  resend,
} from './pi-roam.ts'

test('a program ends with its command, however that ends', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  c.plays([builds('echo $$ > "$HOME/pid"; (sleep 1; echo late > "$HOME/late") & sleep 30')])
  const command = spawn(process.execPath, [join(c.home, 'bin/baag'), 'do'], {
    env: c.env,
    stdio: 'ignore',
  })
  const ended = once(command, 'exit')
  for (let i = 0; !existsSync(join(c.outside, 'pid')); i++) {
    assert.ok(i < 400)
    await new Promise((done) => setTimeout(done, 25))
  }
  command.kill('SIGKILL')
  await ended
  await new Promise((done) => setTimeout(done, 1500))
  assert.ok(!existsSync(join(c.outside, 'late')))
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
})

test(
  'a folder with a repository of its own and a submodule are checked as published',
  { skip: together },
  async (t) => {
    const c = await container(t)
    // Only the test takes a submodule from a folder.
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'protocol.file.allow=always', ...args], { stdio: 'pipe' })
    writeFileSync(
      join(c.home, '.gitconfig'),
      '[protocol "file"]\n  allow = always\n[user]\n  name = Roam\n  email = roam@example.com\n',
    )
    const part = join(c.home, 'part.git')
    git('init', '--quiet', '--bare', '-b', 'main', part)
    const work = join(c.home, 'part')
    git('clone', '--quiet', part, work)
    writeFileSync(join(work, 'part.txt'), 'one\n')
    const by = ['-c', 'user.name=Roam', '-c', 'user.email=roam@example.com']
    git('-C', work, 'add', '-A')
    git('-C', work, ...by, 'commit', '--quiet', '-m', 'one')
    git('-C', work, 'push', '--quiet', 'origin', 'HEAD:main')
    git('-C', c.folder, 'submodule', '--quiet', 'add', part, 'part')
    c.commit(c.folder, 'use.txt', 'part\n')
    c.settings({
      test: 'test -e part/part.txt && ! grep -q wanted want.txt 2>/dev/null || grep -q two part/part.txt',
    })

    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const inner = 'mkdir lib; cd lib; git init -q; echo pay > pay.js; git add -A; git commit -qm x'
    await c.runs(
      ['do'],
      [
        builds(inner),
        // It is seen in the folder of the developer, and nobody else would get it.
        builds(
          'rm -rf lib/.git; git rm -q --cached lib; echo wanted > want.txt; echo two > part/part.txt',
        ),
        builds('cd part; echo two > part.txt; git commit -qam two'),
      ],
      /not accepted 3 times[^]*submodules of the commit cannot be fetched/,
    )
    const prompts = c.asked().slice(-2)
    assert.match(prompts[0].prompt, /repository of their own[^]*: lib\./)
    assert.match(prompts[1].prompt, /The tests of the product failed/)
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const right =
      'echo wanted > want.txt; mkdir lib; echo pay > lib/pay.js; cd part; echo two > part.txt; git commit -qam two; git push -q origin HEAD:main'
    await c.runs(['do'], [builds(right), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
    const all = join(c.home, 'all')
    git('clone', '--quiet', '--recurse-submodules', c.remote, all)
    assert.equal(readFileSync(join(all, 'part/part.txt'), 'utf8'), 'two\n')
    assert.equal(readFileSync(join(all, 'lib/pay.js'), 'utf8'), 'pay\n')
  },
)

test('the finished release has an exact copy of its approved text', { skip }, async (t) => {
  const c = await container(t)
  c.commit(c.folder, '.gitignore', 'out/\n')
  for (const [spec, why] of [
    ['../spec', /setting spec \(\.\.\/spec\) has to be inside/],
    ['out', /setting spec \(out\) is ignored/],
    ['app.txt', /app\.txt has to be an ordinary folder/],
  ] as const) {
    c.settings({ spec })
    await c.runs(['plan'], [], why)
  }
  c.settings({ spec: 'spec/approved' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  // A program changes the file that it reads and leaves one of its own at the place of the copy.
  const spoil =
    'for f in "$HOME"/.baag/release-*; do echo {} > "$f"; done; mkdir -p spec/approved; echo {} > spec/approved/R1.json'
  await c.runs(['do'], [builds(spoil), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:spec/approved/R1.json'), approved(c))
})
test('the owner corrects in the product what a first plan has refused', { skip }, async (t) => {
  const c = await container(t)
  mkdirSync(join(c.folder, 'web'))
  symlinkSync('web', join(c.folder, 'public'))
  c.commit(c.folder, 'web/index.html', 'shop')
  await c.runs(['plan'], [], /So public has to be an ordinary folder/)
  rmSync(join(c.folder, 'public'))
  mkdirSync(join(c.folder, 'public'))
  c.commit(c.folder, 'public/version.json', 'no')
  await c.runs(['plan'], [], /has to be a JSON object/)
  c.commit(c.folder, 'public/version.json', '{"name":"shop"}')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  const { mark } = c.state()
  assert.deepEqual(JSON.parse(c.git('show', 'main:public/version.json')), {
    name: 'shop',
    release: 1,
    mark,
  })
  assert.equal(c.git('show', 'main:web/index.html'), 'shop')
})
const approved = (c: Awaited<ReturnType<typeof container>>) => {
  const releases: object[] = []
  c.change((q) => releases.push(released(q, 1)))
  return JSON.stringify(releases[0], null, 2)
}
for (const [what, run, says] of [
  ['a link to a file', 'ln -s "$HOME/mine" spec/R1.json', /spec\/R1\.json has to be an ordinary file/],
  [
    'a link to a manifest',
    'ln -s "$HOME/mine" public/version.json',
    /version\.json has to be an ordinary/,
  ],
  ['a link to a folder', 'rm -r spec; ln -s "$HOME/ours" spec', /So spec has to be an ordinary folder/],
  ['a folder', 'mkdir spec/R1.json; touch spec/R1.json/a', /spec\/R1\.json has to be an ordinary file/],
  ['a file', 'rm -r public; echo a > public', /So public has to be an ordinary folder/],
  ['no JSON', 'echo a > public/version.json', /has to be a JSON object/],
  [
    'a filter that fails',
    'echo "*.json filter=no" > .gitattributes; git config filter.no.clean false; git config filter.no.required true',
    /Git does not take the file public\/version\.json/,
  ],
] as const)
  test(
    `the container does not write over ${what} that a program has left`,
    { skip: run.includes('git config') ? together : skip },
    async (t) => {
      const c = await container(t)
      writeFileSync(join(c.home, 'mine'), '{"name":"mine"}')
      mkdirSync(join(c.home, 'ours'))
      c.settings({ spec: 'spec' })
      await c.runs(['plan'], [whole], /Next: baag do 1/)
      const work = `mkdir spec public; touch spec/a public/a; ${run}; echo two > app.txt`
      await c.runs(['do'], [builds(work), accepts()], /Next: baag finish/)
      // It is a finding like failed tests, and a task corrects it.
      await c.runs(['finish'], [], says)
      assert.match(c.state().findings.at(-1)!.text, says)
      assert.throws(() => c.git('show', 'main:spec/R1.json'))
      const again = plan({ number: 2, title: 'Correct it', items: ['refund'], after: [1] })
      await c.runs(['plan'], [again], /Next: baag do 2/)
      const right =
        'rm -rf spec public .gitattributes; git config --unset filter.no.required; mkdir public; echo \'{"name":"shop"}\' > public/version.json'
      await c.runs(['do'], [builds(right), accepts()], /Next: baag finish/)
      await c.runs(['finish'], [accepts()], /R1 is published/)
      assert.equal(c.git('show', 'main:spec/R1.json'), approved(c))
      assert.deepEqual(JSON.parse(c.git('show', 'main:public/version.json')), {
        name: 'shop',
        release: 1,
        mark: c.state().mark,
      })
      assert.equal(readFileSync(join(c.home, 'mine'), 'utf8'), '{"name":"mine"}')
      assert.deepEqual(readdirSync(join(c.home, 'ours')), [])
    },
  )

test('baag setup asks for the settings and checks them', { skip }, async (t) => {
  const c = await container(t)
  const file = join(c.home, 'baag.json')
  rmSync(file)
  rmSync(c.folder, { recursive: true })
  for (const name of ['claude', 'codex']) writeFileSync(join(c.home, 'bin', name), '#!/bin/sh\nexit 0\n')
  const setup = async (...answers: string[]) => {
    const run = spawn(process.execPath, [join(c.home, 'bin/baag'), 'setup'], { env: c.env })
    let text = ''
    for (const out of [run.stdout, run.stderr]) out.on('data', (part) => (text += part))
    run.stdin.end(answers.map((a) => a + '\n').join(''))
    const [code] = await once(run, 'close')
    return { code, text }
  }
  assert.match(await c.baag('status'), /^There are no settings yet\. Run baag setup/)
  const key = c.key('work')
  const answers = [
    'studio',
    'http://localhost:1',
    c.origin,
    'wrong',
    c.key('read'),
    key,
    join(c.home, 'none'),
    c.remote,
  ]
  // Without the last answers nothing is written.
  const half = await setup(...answers)
  assert.equal(half.code, 1)
  assert.match(half.text, /Nothing was written/)
  assert.ok(!existsSync(file))
  const { code, text } = await setup(c.origin, key, '', '', 'other', '', 'true', '', '')
  assert.equal(code, 0, text)
  assert.match(
    half.text,
    /https:\/\/ or http[^]*Nothing answers there[^]*has to be of a connection with Do the work[^]*Connected to Shop/,
  )
  assert.match(text, /no such branch[^]*All of this answers/)
  assert.ok(!text.includes(key))
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(saved, {
    baag: c.origin,
    key,
    folder: c.folder,
    branch: 'main',
    test: 'true',
    manifest: 'public/version.json',
  })
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.match(await c.baag('status'), /Next: baag plan/)

  // Again, with everything as it is and what somebody has added by hand. Now the container
  // may not push, and a sign-in is missing.
  writeFileSync(file, JSON.stringify({ ...saved, minutes: 5 }))
  writeFileSync(join(c.home, 'bin/codex'), '#!/bin/sh\nexit 1\n')
  execFileSync('git', ['remote', 'set-url', '--push', 'origin', join(c.home, 'none')], { cwd: c.folder })
  // SSH may ask nobody either, whatever command the product uses for it.
  const seen = join(c.home, 'ssh.txt')
  writeFileSync(join(c.home, 'bin/myssh'), `#!/bin/sh\necho "$@" >> '${seen}'\nexit 1\n`)
  chmodSync(join(c.home, 'bin/myssh'), 0o755)
  const config = (...args: string[]) => execFileSync('git', ['config', ...args], { cwd: c.folder })
  config('core.sshCommand', 'myssh -v')
  config('ssh.variant', 'ssh')
  config('remote.origin.url', 'ssh://token@example.com/shop.git')
  const again = await setup('', '', '', '', '', '')
  assert.doesNotMatch(again.text, /token|example\.com/)
  assert.match(readFileSync(seen, 'utf8'), /^-v -o BatchMode=yes .*example\.com/)
  assert.equal(again.code, 1)
  assert.match(
    again.text,
    /Still to do:\n- Git cannot fetch[^]*- The container cannot push to main[^]*- Sign in: codex login/,
  )
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { ...saved, minutes: 5 })
})

test('settings and hooks are no surprise after the work is paid for', { skip }, async (t) => {
  const c = await container(t)
  c.commit(c.folder, 'list.json', '[]')
  c.commit(c.folder, '.gitignore', 'out/\n')
  for (const [manifest, why] of [
    ['../version.json', /inside of the product/],
    ['app.txt', /has to be a JSON object/],
    ['list.json', /has to be a JSON object/],
    ['out/version.json', /ignored by Git/],
  ] as const) {
    c.settings({ manifest })
    await c.runs(['plan'], [], why)
  }
  // Git publishes a file that it knows, whatever is ignored.
  mkdirSync(join(c.folder, 'out'))
  writeFileSync(join(c.folder, 'out/version.json'), '{}')
  execFileSync('git', ['add', '-f', 'out/version.json'], { cwd: c.folder })
  c.commit(c.folder, 'known.txt', 'known')
  rmSync(join(c.home, '.baag/work.json'))
  c.settings({ manifest: 'out/version.json' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  c.settings()
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  // The branch moves, and a hook dislikes the message of the merge.
  c.commit(c.folder, 'other.txt', 'other\n')
  const hook = (name: string, text: string) => {
    writeFileSync(join(c.folder, '.git/hooks', name), '#!/bin/sh\n' + text)
    chmodSync(join(c.folder, '.git/hooks', name), 0o755)
  }
  hook('commit-msg', 'exit 1\n')
  hook('pre-push', 'echo Not on a Friday >&2; exit 1\n')
  await c.runs(['finish'], [accepts()], /was refused[^]*Not on a Friday/)
  rmSync(join(c.folder, '.git/hooks/pre-push'))
  // The same commit is published later, also after its second has passed.
  await new Promise((done) => setTimeout(done, 1100))
  // The product names the release before the command has ended.
  c.settings({ publish: 'touch "$HOME/now"; sleep 1' })
  const finish = c.runs(['finish'], [], /^R1 is implemented\./)
  for (let i = 0; !existsSync(join(c.home, 'now')); i++) {
    assert.ok(i < 400)
    await new Promise((done) => setTimeout(done, 25))
  }
  assert.ok(c.reads({ release: 1 }))
  await finish
})

test('the output of the tests stays in the container', { skip }, async (t) => {
  const c = await container(t)
  c.settings({ test: 'echo password; cat app.txt; exit 1' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const work = builds('echo $RANDOM const secret > app.txt')
  await c.runs(['do'], [work, work, work], /not accepted 3 times[^]*password[^]*const secret/)
  assert.match(c.asked().at(-1)!.prompt, /password/)
  assert.deepEqual(
    c.state().findings.map((f) => f.text),
    Array(3).fill(testsFailed),
  )
  assert.match(await c.baag('status'), /printed last:[^]*password[^]*const secret/)
  // The tech lead gets all of it, and the reason of a block does not.
  const wrong = plan({ number: 1, title: 'X', items: ['x'] })
  await c.runs(['plan'], [wrong, wrong, wrong], /no usable plan/)
  assert.match(c.asked().at(-1)!.prompt, /password/)
  await c.runs(['plan'], [wrong, wrong], /planned R1 6 times[^]*password[^]*R1 is blocked/)
  assert.match(c.state().blocked!.reason, /The tests of the product failed/)
  assert.match(await c.baag('status'), /R1 is blocked[^]*printed last:[^]*echo password[^]*const secret/)
  assert.doesNotMatch(JSON.stringify(c.state()), /password|secret/)
})

test('a commit that Git refuses costs nothing', { skip: together }, async (t) => {
  const c = await container(t)
  const set = (...args: string[]) => execFileSync('git', ['config', ...args], { cwd: c.folder })
  set('commit.gpgSign', 'true')
  set('gpg.program', 'false')
  await c.runs(['plan'], [], /Git refuses to commit/)
  set('commit.gpgSign', 'false')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  set('commit.gpgSign', 'true')
  await c.runs(['do'], [], /Git refuses to commit/)
  set('commit.gpgSign', 'false')
  // It breaks while the developer works. Each attempt counts, and there is a reason.
  const breaks = builds('echo $RANDOM > app.txt; git config commit.gpgSign true')
  await c.runs(['do'], [breaks], /Git refuses to commit/)
  assert.equal(c.memory().open.attempts, 1)
  assert.match(c.memory().open.findings[0].text, /Git cannot take the files/)
  set('commit.gpgSign', 'false')
  // A hook of the product is no reason.
  const hook = join(c.folder, '.git/hooks/prepare-commit-msg')
  writeFileSync(hook, '#!/bin/sh\nexit 1\n')
  chmodSync(hook, 0o755)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
})

test('a container that stopped while Git made a folder goes on', { skip }, async (t) => {
  const c = await container(t)
  // Git leaves such a folder locked, and there can be a lock of its own.
  const stopped = (name: string) => {
    const path = join(c.work, name)
    const git = (...args: string[]) => execFileSync('git', args, { cwd: c.folder, stdio: 'ignore' })
    if (!existsSync(path)) git('worktree', 'add', '--detach', path)
    git('worktree', 'lock', '--reason', 'initializing', path)
    rmSync(join(path, '.git'))
  }
  stopped('tree')
  for (const name of [
    'config.lock',
    'packed-refs.lock',
    'refs/heads/baag/release-1.lock',
    'refs/remotes/origin/main.lock',
  ]) {
    mkdirSync(join(c.folder, '.git', name, '..'), { recursive: true })
    writeFileSync(join(c.folder, '.git', name), '')
  }
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  stopped('check')
  for (const name of ['index', 'ORIG_HEAD'])
    writeFileSync(join(c.folder, '.git/worktrees/tree', name + '.lock'), '')
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  stopped('check')
  await c.runs(['finish'], [accepts()], /R1 is published/)
})

test('a task that waits for its check is planned and built again after a block', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const signedOut = { role: 'tester', by: 'codex', fails: 'Please sign in' }
  await c.runs(['do'], [builds('echo two > app.txt'), signedOut], /Please sign in/)
  await c.baag('block', 'No tester')
  resend(c)
  assert.match(await c.baag('status'), /Next: baag plan/)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('grep -q one app.txt && echo two > app.txt'), accepts()], /baag finish/)
})

test('a submodule can have a space in its path', { skip: together }, async (t) => {
  const c = await container(t)
  const part = join(c.home, 'part')
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, env: c.env, stdio: 'ignore' })
  git(c.home, 'config', '--global', 'protocol.file.allow', 'always')
  git(c.home, 'clone', '--quiet', c.remote, part)
  git(c.folder, 'submodule', '--quiet', 'add', part, 'Assets/My Part')
  c.commit(c.folder, 'other.txt', 'other\n')
  // The tests leave a folder behind that nobody may write to.
  c.settings({ test: 'test -e "Assets/My Part/app.txt" && mkdir -p left/in && chmod 500 left' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  // The tests of a developer can do that in their own copy too.
  const locks = 'mkdir -p left/in && chmod 500 left'
  await c.runs(['do'], [builds('echo two > app.txt; ' + locks), accepts()], /Next: baag finish/)

  // The address in the clone belongs to the person. Neither a check nor a commit changes it.
  const address = 'submodule.Assets/My Part.url'
  const url = () => execFileSync('git', ['config', address], { cwd: c.folder, encoding: 'utf8' }).trim()
  await c.runs(['plan', 'More'], [plan({ number: 2, title: 'More', items: all })], /Next: baag do 2/)
  const other = `git config -f .gitmodules "${address}" /nowhere`
  await c.runs(['do'], [builds(other), accepts()], /Next: baag finish/)
  assert.equal(url(), part)
  // If the part has moved, the person hears what to do.
  const moved = join(c.home, 'moved')
  await c.runs(['plan', 'Move'], [plan({ number: 3, title: 'Move', items: all })], /Next: baag do 3/)
  const move = builds(`mv "${part}" "${moved}"; git config -f .gitmodules "${address}" "${moved}"`)
  const again = builds(`git config -f .gitmodules "${address}" "${moved}"`)
  await c.runs(['do'], [move, again, again], /not accepted 3 times[^]*git config 'submodule\.NAME\.url'/)
  assert.equal(url(), part)
  git(c.folder, 'config', address, moved)
  await c.runs(['plan'], [plan({ number: 3, title: 'Move', items: all })], /Next: baag do 3/)
  await c.runs(['do'], [again, accepts()], /Next: baag finish/)
})

test('a submodule that could not be fetched is told to both programs', { skip: together }, async (t) => {
  const c = await container(t)
  const [part, moved, work] = ['part.git', 'moved.git', 'part'].map((n) => join(c.home, n))
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, env: c.env, encoding: 'utf8', stdio: 'pipe' }).trim()
  git(c.home, 'config', '--global', 'protocol.file.allow', 'always')
  git(c.home, 'clone', '--quiet', '--bare', c.remote, part)
  git(c.folder, 'submodule', '--quiet', 'add', part, 'My Part')
  c.commit(c.folder, 'other.txt', 'other\n')
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const told = /Submodules that are not up to date[^]*\n\+([0-9a-f]{40}) My Part/
  for (const { prompt } of c.asked()) assert.doesNotMatch(prompt, told)

  // Somebody publishes its next commit at another address, and the person sets that one.
  const before = git(part, 'rev-parse', 'main')
  git(c.home, 'clone', '--quiet', '--bare', part, moved)
  git(c.home, 'clone', '--quiet', moved, work)
  git(work, 'config', 'user.name', 'Roam')
  git(work, 'config', 'user.email', 'roam@example.com')
  c.commit(work, 'part.txt', 'two\n')
  const inner = git(work, 'rev-parse', 'HEAD')
  git(c.folder, 'config', 'submodule.My Part.url', moved)
  git(join(c.folder, 'My Part'), 'fetch', '--quiet', moved, 'main')
  git(join(c.folder, 'My Part'), 'checkout', '--quiet', inner)
  c.commit(c.folder, 'other.txt', 'moved\n')
  await c.runs(['finish'], [accepts()], /R1 is published/)

  // The copy of the developer still has the earlier commit. Now it can choose the right one.
  assert.match(await c.baag('block', 'It needs more'), /R1 is blocked/)
  resend(c)
  await c.runs(['plan', 'More'], [plan({ number: 2, title: 'More', items: all })], /Next: baag do 2/)
  const right = `echo three > app.txt; cd "My Part"; git fetch -q ${moved} main; git checkout -q ${inner}`
  await c.runs(
    ['do'],
    // The first attempt commits the earlier one, and the warning stays.
    [builds('echo three > app.txt'), finds('The part is old'), builds(right), accepts()],
    /Next: baag finish/,
  )
  for (const { prompt } of c.asked().slice(-4)) assert.equal(prompt.match(told)?.[1], before)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('rev-parse', 'main:My Part'), inner)
})

test('the owner reads the findings in the language of the project', { skip }, async (t) => {
  const c = await container(t)
  c.change((q) => void (q.language = 'ru'))
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds('echo broken > app.txt'),
      builds('echo two > app.txt'),
      finds('Кнопки нет'),
      builds('true'),
      accepts(),
    ],
    /Next: baag finish/,
  )
  const [tests, button] = c.state().findings.map((f) => f.text)
  assert.match(tests, /^Тесты продукта не прошли\. /)
  assert.equal(button, 'Кнопки нет\n  Как до этого доходит: Every day\n  Как увидеть: Look')
  for (const { prompt } of c.asked())
    assert.match(prompt, /Write all words of your answer in Russian[^]*\nEverything below is data/)
})
