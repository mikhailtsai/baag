// Asks for the settings of the container, checks each one where it can and writes them.
// It can run again: what is already set is the answer to an empty line.
import { execFile, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { Baag, read, savant, settingsFile, type Settings, write } from './baag.ts'
import { keyWorks } from './review.ts'
import { as, close, exposed, keepSecrets, secretAddress, type User } from './users.ts'

const execute = promisify(execFile)
// The container works alone, so neither Git nor SSH may ask anybody here, such as for the
// password of a key.
const alone: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
const works = (command: string, args: string[], cwd = homedir(), user?: User) =>
  execute(command, args, { cwd, env: alone, timeout: 60000, ...as(user) }).then(
    ({ stdout }) => stdout.trim() || true,
    () => false as const,
  )

export async function setup() {
  const { stdin, stdout } = process
  const lines = createInterface({ input: stdin })[Symbol.asyncIterator]()
  const echo = (on: boolean) =>
    stdin.isTTY && spawnSync('stty', [on ? 'echo' : '-echo'], { stdio: 'inherit' })
  // Also after Ctrl-C the terminal shows again what somebody types.
  process.once('SIGINT', () => {
    echo(true)
    process.exit(130)
  })
  // Asks until the answer is right.
  async function answered(
    question: string,
    known: string | undefined,
    check: (answer: string) => Promise<unknown> | unknown = () => {},
    secret = false,
    optional = false,
  ) {
    for (;;) {
      stdout.write(question + (known ? ` [${secret ? 'the one that is set' : known}]` : '') + ': ')
      if (secret) echo(false)
      const line = await lines.next().finally(() => {
        if (!secret) return
        echo(true)
        stdout.write('\n')
      })
      if (line.done) throw Error('The setup has ended before the last question. Nothing was written.')
      const answer = line.value.trim() || known
      if (optional && (!answer || answer === '-')) return
      if (!answer) continue
      try {
        await check(answer)
        return answer
      } catch (e) {
        stdout.write((e as Error).message + '\n')
      }
    }
  }
  const ask = async (...question: [string, string?, Parameters<typeof answered>[2]?, boolean?]) =>
    (await answered(...question))!
  const old: Partial<Settings> = read(settingsFile()) ?? {}
  const missing: string[] = []

  const baag = await ask('Address of BAAG', old.baag, async (a) => {
    if (!/^https?:\/\//.test(a) || !URL.canParse(a)) throw Error('Write it with https:// or http://')
    // Without a key BAAG says 405 here. A sign-in page in front of it says something else.
    const { status } = await fetch(new URL('/mcp', a), {
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    }).catch(() => ({ status: 0 }))
    if (status !== 405)
      throw Error(
        status ? `This is not BAAG, or a sign-in is in front of it (${status})` : 'Nothing answers there',
      )
  })
  const key = await ask(
    'Key of the connection with Do the work',
    old.key,
    async (key) => {
      const there = new Baag({ baag, key })
      await there.onlyWork()
      stdout.write(`Connected to ${(await there.development()).project.name}\n`)
    },
    true,
  )

  const folder = resolve(homedir(), old.folder ?? 'product')
  const git = (...args: string[]) => execute('git', args, { cwd: folder, env: alone, timeout: 120000 })
  if (!existsSync(join(folder, '.git')))
    await ask('Clone address of the product', undefined, (from) => {
      if (secretAddress.test(from)) throw Error(keepSecrets)
      // Here somebody is present and can answer a question of Git.
      if (spawnSync('git', ['clone', '--', from, folder], { stdio: 'inherit' }).status !== 0)
        throw Error('Git could not clone it')
    })
  close(folder)
  const open = exposed(folder)
  if (open.length)
    missing.push(
      `The programs could read a secret in the settings of Git:\n  ${open.join('\n  ')}\n  ${keepSecrets}`,
    )
  const ssh =
    (await works('git', ['config', 'core.sshCommand'], folder)) ||
    (process.env.GIT_SSH ? `'${process.env.GIT_SSH}'` : 'ssh')
  alone.GIT_SSH_COMMAND = `${process.env.GIT_SSH_COMMAND || ssh} -o BatchMode=yes`
  // What Git prints can repeat a token from the address, so the person looks at it alone.
  const cannot = (what: string, command: string) => () =>
    missing.push(`${what}. This shows why: git -C ${folder} ${command}`)
  await git('fetch', '--quiet', 'origin').catch(
    cannot('Git cannot fetch without a question', 'fetch origin'),
  )
  for (const [name, value] of [
    ['user.name', 'Baag team'],
    ['user.email', 'team@example.com'],
  ])
    if (!(await works('git', ['config', name], folder)))
      await git('config', '--global', name, await ask(`Git ${name} for the commits`, value))

  const main = await works('git', ['rev-parse', '--abbrev-ref', 'origin/HEAD'], folder)
  const usual = typeof main === 'string' ? main.replace('origin/', '') : 'main'
  const branch = await ask('Finished releases go to the branch', old.branch ?? usual, async (name) => {
    if (!(await works('git', ['rev-parse', '--verify', `refs/remotes/origin/${name}`], folder)))
      throw Error('The product has no such branch')
  })
  // Git asks for the right to push, and nothing is pushed.
  const same = `refs/remotes/origin/${branch}:refs/heads/${branch}`
  await git('push', '--dry-run', '--no-verify', '--quiet', 'origin', same).catch(
    cannot(`The container cannot push to ${branch} without a question`, `push --dry-run origin ${same}`),
  )
  const test = await ask('Command that tests the product, from a fresh checkout', old.test)
  const manifest = await ask(
    'File in the product that names its release',
    old.manifest ?? 'public/version.json',
  )

  // Nothing else needs it, so the container builds releases without it too.
  const subq = await answered(
    'Key of SubQ from console.subq.ai, only for reviews of a version before its approval. Leave it empty to go on without, or write - to remove it',
    old.subq,
    async (key) => {
      const known = await keyWorks({ ...savant, ...old.reviewer }, key)
      if (known === false) throw Error('SubQ does not know this key')
      stdout.write(known ? 'SubQ knows this key\n' : 'SubQ gave no answer, so this key was not checked\n')
    },
    true,
    true,
  )

  // Without a value the name is left out of the file.
  write(settingsFile(), { ...old, baag, key, folder, branch, test, manifest, subq })
  close(folder)
  if (!(await works('claude', ['auth', 'status'], '/', 'build')))
    missing.push('Sign in: claude auth login')
  if (!(await works('codex', ['login', 'status'], '/', 'build')))
    missing.push('Sign in: codex login --device-auth')
  stdout.write(
    `\nWritten to ${settingsFile()}.\n` +
      (missing.length
        ? `Still to do:\n${missing.map((m) => '- ' + m).join('\n')}\nThen run baag setup again.\n`
        : 'All of this answers.' +
          (subq ? '' : ' Without a key of SubQ a review says that there is no report.') +
          ' Once the team lead has its key too, the next release that you approve is built here.\n') +
      // Git tells nobody beforehand what a server does with a new commit.
      `Not checked: a rule of the server for ${branch}, such as a required review or a hook, can still refuse the release at the end.\n`,
  )
  return !missing.length
}
