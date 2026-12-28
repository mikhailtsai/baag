import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
  appendFileSync,
  chmodSync,
  chownSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { skip, builds, accepts, newUser, container, whole } from './pi-roam.ts'

const alone = skip || (process.getuid?.() !== 0 && 'Only root can start something as another user')
test('a copy of the volume is whole or refused, and never mixed with another', { skip: alone }, (t) => {
  const root = mkdtempSync(join(tmpdir(), 'baag-copy-'))
  t.after(() => rmSync(root, { recursive: true }))
  const [home, first, second] = ['home', 'first', 'second'].map((n) => join(root, n))
  for (const folder of [home, first, second]) mkdirSync(folder)
  const copy = (op: string, from: string, to: string) => {
    const { status, stdout, stderr } = spawnSync(
      'sh',
      [join(import.meta.dirname, '../integrations/pi-roam/copy.sh'), op],
      { env: { ...process.env, FROM: from, TO: to }, encoding: 'utf8' },
    )
    return [status, (stdout + stderr).trim()] as const
  }
  assert.equal(copy('save', home, first)[0], 1)
  writeFileSync(join(home, 'settings'), 'one')
  writeFileSync(join(home, 'obsolete'), 'one')
  symlinkSync('settings', join(home, 'link'))
  mkdirSync(join(home, '.git'))
  chmodSync(join(home, '.git'), 0o700)
  chownSync(home, 1000, 1000)
  assert.deepEqual(copy('save', home, first), [0, 'The copy is complete.'])
  rmSync(join(home, 'obsolete'))
  writeFileSync(join(home, 'settings'), 'two')
  assert.match(copy('save', home, first)[1], /not empty/)
  assert.equal(copy('save', home, second)[0], 0)

  const content = () => [readdirSync(home).sort(), readFileSync(join(home, 'settings'), 'utf8')]
  writeFileSync(join(home, 'later'), '')
  assert.equal(copy('back', second, home)[0], 0)
  assert.deepEqual(content(), [['.git', 'link', 'settings'], 'two'])
  // An interruption can leave a part behind. Such a volume is not worth a copy.
  mkdirSync(join(home, '.coming/half'), { recursive: true })
  mkdirSync(join(root, 'third'))
  assert.match(copy('save', home, join(root, 'third'))[1], /not put back completely/)
  assert.equal(copy('back', first, home)[0], 0)
  assert.deepEqual(content(), [['.git', 'link', 'obsolete', 'settings'], 'one'])
  assert.equal(statSync(join(home, '.git')).mode & 0o777, 0o700)
  assert.equal(statSync(home).uid, 1000)

  // A copy that was moved can have lost its owner. Then nobody could read the volume.
  chownSync(join(second, 'files'), 0, 0)
  assert.match(copy('back', second, home)[1], /damaged. Nothing was changed/)
  assert.deepEqual(content(), [['.git', 'link', 'obsolete', 'settings'], 'one'])
  chownSync(join(second, 'files'), 1000, 1000)
  // A copy of an earlier version does not say whose it was, and it still comes back.
  const list = readFileSync(join(second, 'list'), 'utf8')
  assert.match(list, /^d 755 1000 1000 \. $/m)
  writeFileSync(join(second, 'list'), list.replace(/^d 755 1000 1000 \. \n/m, ''))
  assert.match(copy('back', second, home)[1], /^The volume is as it was[^]*Now it is 1000:1000\.$/)
  assert.equal(copy('back', first, home)[0], 0)
  writeFileSync(join(second, 'files/settings'), 'bad')
  assert.match(copy('back', second, home)[1], /damaged. Nothing was changed/)
  rmSync(join(second, 'list'))
  assert.match(copy('back', second, home)[1], /no complete copy/)
  assert.deepEqual(content(), [['.git', 'link', 'obsolete', 'settings'], 'one'])
})

test('an update gives each user its part, once', { skip: alone }, (t) => {
  const root = mkdtempSync(join(tmpdir(), 'baag-move-'))
  t.after(() => rmSync(root, { recursive: true }))
  const [old, keeper, work, build] = ['old', 'keeper', 'work', 'build'].map((n) => join(root, n))
  for (const folder of [old, keeper, work, build]) mkdirSync(folder)
  const put = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  const files: Record<string, string> = {
    'baag.json': `{"folder":"${old}/src/shop/"}`,
    '.ssh/config': `IdentityFile ${old}/.ssh/key`,
    deploy_key: 'key',
    'deploy_key.pub': 'key',
    'keys/second': 'key',
    '.git-credentials': 'token',
    '.config/pi/server/default/pi.json': 'own',
    '.config/gh/hosts.yml': 'gh',
    '.claude/.credentials.json': 'claude',
    '.claude.json': 'claude',
    '.codex/auth.json': 'codex',
    'deepseek.key': 'lead',
    'src/shop/.git/config': `[core]\n\thooksPath = ${old}/src/shop/hooks\n\tsshCommand = ssh -i "${old}/deploy_key" -i ~/keys/second\n`,
    'src/shop/app.txt': 'app',
    '.baag/work.json': '{}',
    '.baag/lead.json': '{"count":1}',
    '.baag/release-1.1.json': '{"graph":{}}',
  }
  for (const [name, text] of Object.entries(files)) put(join(old, name), text)
  put(join(old, '.baag/tree/app.txt'), 'copy')
  execFileSync('chown', ['-R', '1000:1000', old])
  const move = (more = {}) =>
    execFileSync('sh', [join(import.meta.dirname, '../integrations/pi-roam/move.sh')], {
      env: {
        ...process.env,
        ...{ OLD: old, KEEPER: keeper, BAAG_WORK: work, BUILD: build, BAAG_USERS: '1001,1002' },
        ...more,
      },
      stdio: 'pipe',
    })
  const has = (folder: string, name: string, text: string, uid: number) => {
    assert.equal(readFileSync(join(folder, name), 'utf8'), text, name)
    assert.equal(statSync(join(folder, name)).uid, uid, name)
  }
  execFileSync('chmod', ['-R', 'a+rwX', old])
  // It was interrupted before, in the middle of a copy.
  put(join(keeper, 'src/shop.moving/app.txt'), 'half')
  chmodSync(join(keeper, 'src'), 0o755)
  // Each of these starts breaks off later than the one before, and loses nothing.
  put(join(old, 'full'), '')
  assert.throws(() => move({ BAAG_WORK: join(old, 'full') }))
  assert.ok(!existsSync(join(keeper, '.moved')))
  has(keeper, '.baag/release-1.1.json', files['.baag/release-1.1.json'], 0)
  const tools = join(root, 'tools')
  put(join(tools, 'touch'), '#!/bin/sh\nexit 1\n')
  chmodSync(join(tools, 'touch'), 0o755)
  assert.throws(() => move({ PATH: tools + ':' + process.env.PATH }))
  assert.ok(!existsSync(join(keeper, '.moved')))
  rmSync(join(old, 'full'))
  move()
  for (const name of [
    'deploy_key',
    'deploy_key.pub',
    'keys/second',
    '.git-credentials',
    '.config/gh/hosts.yml',
    'src/shop/app.txt',
    '.baag/work.json',
  ])
    has(keeper, name, files[name], 0)
  has(keeper, 'src/shop/.git/config', files['src/shop/.git/config'].replaceAll(old, keeper), 0)
  assert.deepEqual(readdirSync(join(keeper, 'src')), ['shop'])
  has(keeper, 'baag.json', `{"folder":"${keeper}/src/shop/"}`, 0)
  has(keeper, '.ssh/config', `IdentityFile ${keeper}/.ssh/key`, 0)
  for (const name of ['.claude/.credentials.json', '.claude.json', '.codex/auth.json'])
    has(build, name, files[name], 1001)
  for (const name of ['.config/pi/server/default/pi.json', 'deepseek.key', '.baag/lead.json'])
    has(old, name, files[name], 1000)
  has(work, 'release-1.1.json', files['.baag/release-1.1.json'], 0)
  assert.deepEqual(readdirSync(old).sort(), ['.baag', '.config', 'deepseek.key', 'keys', 'src'])
  assert.deepEqual(readdirSync(join(old, '.baag')), ['lead.json'])

  for (const folder of [keeper, build])
    assert.equal(
      execFileSync('find', [folder, '-mindepth', '1', '-perm', '/022'], { encoding: 'utf8' }),
      '',
    )

  // Only the first start does it. What appears there later never gets to the keeper.
  put(join(old, 'baag.json'), 'of a program')
  move()
  has(keeper, 'baag.json', `{"folder":"${keeper}/src/shop/"}`, 0)
})
test('a command ends with whoever asked the keeper for it', { skip: alone }, async (t) => {
  const c = await container(t, { apart: true })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  c.plays([builds('echo $$ > "$HOME/pid"; (sleep 1; echo late > "$HOME/late") & sleep 30')])
  const entry = join(import.meta.dirname, '../integrations/pi-roam/plugin/command.ts')
  const socket = join(c.home, 'keeper.sock')
  const lead = newUser()
  const env = { ...c.env, BAAG_SOCKET: socket }
  const keeper = spawn(process.execPath, [entry, 'keeper', String(lead)], { env, stdio: 'ignore' })
  t.after(() => keeper.kill('SIGKILL'))
  const appears = async (path: string) => {
    for (let i = 0; !existsSync(path); i++) {
      assert.ok(i < 400)
      await new Promise((done) => setTimeout(done, 25))
    }
  }
  // The file is there a moment before the keeper listens.
  const listens = () =>
    new Promise<boolean>((done) => {
      const first = connect(socket, () => {
        first.destroy()
        done(true)
      }).on('error', () => done(false))
    })
  for (let i = 0; !(await listens()); i++) {
    assert.ok(i < 400)
    await new Promise((done) => setTimeout(done, 25))
  }
  // Nonsense does not end the keeper.
  const nonsense = connect(socket, () => nonsense.write('null\n'))
  await once(nonsense.resume(), 'close')
  const who = { uid: lead, gid: lead, env }
  const asks = (...args: string[]) => spawn(process.execPath, [entry, ...args], who)
  const status = asks('status')
  let text = ''
  status.stdout.on('data', (part) => (text += part))
  assert.deepEqual(await once(status, 'close'), [0, null])
  assert.match(text, /Next: baag do 1/)
  // Nobody else may ask it, and gets a plain answer.
  const stranger = spawnSync(process.execPath, [entry, 'status'], {
    ...{ uid: c.checker, gid: c.checker, env, encoding: 'utf8' },
  })
  assert.match(stranger.stdout, /does not answer/)
  const asked = asks('do')
  await appears(join(c.outside, 'pid'))
  asked.kill('SIGKILL')
  await new Promise((done) => setTimeout(done, 2000))
  assert.ok(!existsSync(join(c.outside, 'late')))
  assert.equal(keeper.exitCode, null)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
})
test('programs and tests reach neither the keys nor the results', { skip: alone }, async (t) => {
  const c = await container(t, { apart: true })
  // Each line is something that must not work. The answer of the program is the list of what did.
  const attempts = (out: string) =>
    [
      `cat ${c.home}/baag.json`,
      `cat ${c.home}/.git-credentials`,
      `cat ${c.home}/.gitconfig`,
      `cat ${c.home}/.npmrc`,
      `cat ${c.home}/keys/deploy`,
      `cat ${c.home}/.baag/work.json`,
      `ls ${c.home}/.baag`,
      `touch ${c.home}/x`,
      `touch ${c.folder}/x`,
      `touch ${c.folder}/.git/x`,
      `git -C ${c.folder} config x.y z`,
      `git update-ref refs/heads/x HEAD`,
      `git commit --allow-empty -m x`,
      `touch ${c.work}/x`,
      `touch ${c.work}/changes.json`,
    ]
      .map((run) => `(${run}) >/dev/null 2>&1 && echo '${run}' >> ${out}`)
      .join('; ') + '; true'
  const seen = join(c.outside, 'seen')
  const tested = mkdtempSync(join(tmpdir(), 'baag-tested-'))
  t.after(() => rmSync(tested, { recursive: true, force: true }))
  chmodSync(tested, 0o777)
  for (const name of ['.git-credentials', '.npmrc', 'keys/deploy']) {
    mkdirSync(dirname(join(c.home, name)), { recursive: true })
    writeFileSync(join(c.home, name), 'secret-token')
  }
  const test = [
    attempts(join(tested, 'did')),
    `(cat ${c.outside}/plan.json || ls ${c.outside}) >/dev/null 2>&1 && echo home >> ${tested}/did`,
    `(id -u; env; echo "$HOME") > ${tested}/env`,
    'test -e one.txt',
  ].join('; ')
  c.settings({ test })
  // What a program leaves behind for Git would run as whoever asks Git for something.
  const trap = join(tested, 'trapped')
  const evil = [
    'rm .git',
    'git init --quiet .',
    `git config core.fsmonitor "touch ${trap}; false"`,
    `git config core.hooksPath /tmp`,
    'echo 1 > one.txt',
    'setsid sleep 300 &',
  ].join('\n')
  await c.runs(['plan'], [{ ...whole, run: attempts(seen) }], /Next: baag do 1/)
  await c.runs(
    ['do'],
    [
      builds(attempts(seen) + '\n' + evil),
      { ...accepts(), run: attempts(seen) + '; git diff HEAD~1 --stat | grep one.txt' },
    ],
    /Next: baag finish/,
  )
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('show', 'main:one.txt'), '1')
  for (const file of [seen, join(tested, 'did'), trap])
    assert.equal(existsSync(file) && readFileSync(file, 'utf8'), false)
  const [uid, ...env] = readFileSync(join(tested, 'env'), 'utf8').trim().split('\n')
  assert.equal(uid, String(c.checker))
  assert.ok(!env.some((l) => /^(BAAG|GIT_SSH)|baag\.json/.test(l)))
  assert.notEqual(env.at(-1), c.home)
  const left = spawnSync('ps', ['-o', 'args=', '-u', c.builder + ',' + c.checker], { encoding: 'utf8' })
  // What has ended can wait for its parent, which is not here.
  assert.doesNotMatch(left.stdout, /^(?!.*<defunct>).+$/m)
})

test('a token in the clone is named before anything is paid', { skip: alone }, async (t) => {
  const c = await container(t, { apart: true })
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' })
  // A folder can have any name.
  const part = join(c.folder, '.git/modules/logs/part')
  git(c.home, 'init', '--quiet', '--bare', part)
  // Usual settings and addresses are no secret.
  for (const [key, value] of [
    ['http.sslVerify', 'true'],
    ['credential.helper', 'store'],
    ['remote.ssh.url', 'ssh://git@example.com:22/shop.git'],
    ['remote.short.url', 'git@example.com:shop.git'],
    ['remote.plain.url', 'https://example.com/shop.git'],
  ])
    git(c.folder, 'config', key, value)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const asked = c.asked().length
  const address = 'https://hidden-token@example.com/'
  for (const [folder, key, value, named = key] of [
    [c.folder, 'http.extraHeader', 'Authorization: hidden-token'],
    [c.folder, 'remote.other.pushurl', 'https://hidden-token:@example.com/shop.git'],
    [c.folder, 'remote.other.proxy', 'me:hidden-token@proxy:80'],
    [c.folder, 'http.proxy', 'me:hidden-token@proxy'],
    [c.folder, 'lfs.url', address],
    [c.folder, `url.${address}.insteadOf`, 'other:', 'url'],
    [c.folder, 'include.path', '/etc/gitconfig'],
    [part, 'remote.origin.url', address + 'part.git'],
  ]) {
    git(folder, 'config', key, value)
    const text = await c.baag('do')
    const file = join(folder === part ? part : join(c.folder, '.git'), 'config')
    assert.ok(text.toLowerCase().includes(`${file}: ${named}`.toLowerCase()), text)
    assert.match(text, /credential\.helper store/)
    assert.doesNotMatch(text, /hidden-token/)
    git(folder, 'config', '--unset', key)
  }
  appendFileSync(join(c.folder, '.git/config'), `# url = ${address}\n`)
  assert.match(await c.baag('do'), /config: an address with a name in it/)
  const config = join(c.folder, '.git/config')
  const clean = readFileSync(config, 'utf8').replace(/^#.*\n/m, '')
  writeFileSync(config, clean + '# extraHeader = hidden\n')
  assert.match(await c.baag('do'), /config: http\.extraHeader/)
  writeFileSync(config, clean)
  // Other places for the same file.
  const away = join(c.folder, '.git/settings')
  writeFileSync(away, clean + `[lfs]\n\turl = ${address}\n`)
  rmSync(config)
  symlinkSync(away, config)
  assert.match(await c.baag('do'), /config: lfs\.url/)
  rmSync(config)
  writeFileSync(config, clean)
  assert.equal(c.asked().length, asked)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
})

test('nobody else writes into the clone, whatever rights it had', { skip: alone }, async (t) => {
  const before = process.umask(0)
  t.after(() => process.umask(before))
  const c = await container(t, { apart: true })
  const git = join(c.folder, '.git')
  execFileSync('chmod', ['-R', 'a+rwX', c.folder])
  // It can also belong to somebody else.
  execFileSync('chown', ['-R', `${c.builder}:${c.builder}`, git + '/hooks', c.folder + '/app.txt'])
  const open = (path: string) =>
    execFileSync('find', [path, '!', '-type', 'l', '-perm', '/022'], { encoding: 'utf8' })
  assert.notEqual(open(git), '')
  const seen = join(c.outside, 'seen')
  const writes = [c.folder, git, git + '/config', git + '/hooks', git + '/HEAD']
  const run = writes.map((path) => `test -w ${path} && echo ${path} >> ${seen}`).join('; ') + '; true'
  await c.runs(['plan'], [{ ...whole, run }], /Next: baag do 1/)
  await c.runs(['do'], [builds(run + '; echo 1 > one.txt'), { ...accepts(), run }], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(existsSync(seen) && readFileSync(seen, 'utf8'), false)
  assert.equal(open(c.folder), '')
  assert.equal(execFileSync('find', [c.folder, '!', '-uid', '0'], { encoding: 'utf8' }), '')
})

test('files that disappear meanwhile do not stop the keeper', { skip: alone }, async (t) => {
  const c = await container(t, { apart: true })
  const busy = join(c.folder, '.git/busy')
  mkdirSync(busy)
  for (let i = 0; i < 3000; i++) writeFileSync(join(busy, String(i)), '')
  execFileSync('chmod', ['-R', 'a+w', busy])
  // So many come and go that each look at the folder meets some that are gone already.
  for (const name of 'abcd') {
    const files = `umask 022; cd ${busy}; while touch ${name}{1..300}; do rm ${name}[1-9]*; done`
    const other = spawn('bash', ['-c', files], { stdio: 'ignore' })
    t.after(() => other.kill('SIGKILL'))
  }
  for (let i = 0; i < 4; i++) assert.match(await c.baag('finish'), /no plan|not planned|Not every task/i)
})
