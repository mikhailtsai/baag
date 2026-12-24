import { inventory } from './skills.ts'
import { serviceTarget, readHealth } from './service.ts'
import { deployTarget, checkDeployConfig } from './gitlab.ts'
import { readRepository } from './repository.ts'
import { equal } from '../graph.ts'
import { studioHeader, studioOrigin, websiteOrigin } from '../origin.ts'
import { generateKeyPairSync, randomInt, sign } from 'node:crypto'
import { mkdir, readFile, writeFile, lstat, rm, link } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { id, uid } from '../graph.ts'
import { hash } from '../store.ts'
import { protocol } from '../delivery/plan.ts'
import { bytes, profile, type Command, type Reply } from '../delivery/protocol.ts'
import type { Profile } from '../delivery/dispatch.ts'
import { prepareAttempt, probe } from './harness.ts'
import { pathToFileURL } from 'node:url'

export function identity() {
  const pair = generateKeyPairSync('ed25519')
  const key = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  return {
    key,
    privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    code: String(randomInt(100000000)).padStart(8, '0'),
  }
}
export function signer(
  origin: string,
  project: string,
  credentials: ReturnType<typeof identity>,
  session = uid(),
) {
  const runner = hash(credentials.key)
  return (message: Command, time = Date.now()) => {
    const fields = { version: protocol, project, runner, session, nonce: uid(), time, message } as const
    return {
      ...fields,
      signature: sign(null, bytes(origin, fields), credentials.privateKey).toString('base64'),
    }
  }
}
export function pairing(
  credentials: ReturnType<typeof identity>,
  worker: Profile,
  invitation?: string,
): Command {
  return {
    op: 'join',
    ...(invitation ? { invitation } : {}),
    profile: worker,
    key: credentials.key,
    codeHash: hash(credentials.code),
  }
}
// A proxy in front of the studio answers for it during a restart or asks for its
// own sign-in. Only an answer that the studio marks as its own can stop a runner.
class HttpFailure extends Error {
  status: number
  studio: boolean
  constructor(status: number, studio: boolean) {
    super(
      studio
        ? 'Studio returned HTTP ' + status
        : 'The studio address returned HTTP ' +
            status +
            ' from a proxy. Check its routing and sign-in rules.',
    )
    this.status = status
    this.studio = studio
  }
}
const refused = (e: unknown): e is HttpFailure => e instanceof HttpFailure && e.studio && e.status < 500
export function connect(origin: string, project: string, credentials: ReturnType<typeof identity>) {
  const packet = signer(origin, project, credentials)
  return async (message: Command) => {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(origin + '/api/runner', {
          method: 'POST',
          redirect: 'error',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify(packet(message)),
          signal: AbortSignal.timeout(6000),
        })
        if (!res.ok) {
          await res.body?.cancel()
          throw new HttpFailure(res.status, res.headers.get(studioHeader) !== null)
        }
        return (await res.json()) as Reply
      } catch (e) {
        if (attempt === 3 || (e instanceof HttpFailure && e.status < 500)) throw e
        await wait(attempt * 500)
      }
    }
  }
}
class PairingRequired extends Error {}
const pairedOnly = process.env.BAAG_RUNNER_PAIRED_ONLY === '1'

async function stored<T>(path: string, make: () => T): Promise<T> {
  if (!pairedOnly) {
    const temporary = path + '.' + uid()
    await writeFile(temporary, JSON.stringify(make()), { flag: 'wx', mode: 0o600 })
    try {
      await link(temporary, path)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    } finally {
      await rm(temporary, { force: true })
    }
  }
  try {
    const stat = await lstat(path)
    if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw Error('Use a private file for runner state')
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch (e) {
    if (pairedOnly) throw new PairingRequired()
    throw e
  }
}
export async function work(
  send: ReturnType<typeof connect>,
  worker: Profile,
  lease: string,
  signal: AbortSignal,
) {
  // Reserve an empty, private workspace before starting the metered attempt.
  signal.throwIfAborted()
  const attempt = await prepareAttempt()
  try {
    return await runOffer(send, worker, lease, signal, attempt.run)
  } finally {
    await attempt.discard()
  }
}
async function runOffer(
  send: ReturnType<typeof connect>,
  worker: Profile,
  lease: string,
  signal: AbortSignal,
  perform: Awaited<ReturnType<typeof prepareAttempt>>['run'],
) {
  signal.throwIfAborted()
  const start = await send({ op: 'start', lease })
  if (!start.input || start.status !== 'active' || start.lease !== lease)
    throw Error('Invalid assignment')
  if (start.input.phase === 'build' && !equal(start.input.repository?.source, worker.repository))
    throw Error('Repository selection changed')
  if (
    start.input.phase === 'deploy' &&
    (!equal(worker.target, start.input.target) || worker.harness !== 'devops')
  )
    throw Error('Deployment target changed')
  if (worker.guidance && (start.input.phase === 'design' || start.input.phase === 'build')) {
    start.input.instructions = [start.input.instructions, worker.guidance].filter(Boolean).join('\n')
  }
  console.log('Started', start.input.phase)
  const stop = new AbortController()
  let deadline: ReturnType<typeof setTimeout>
  function extend(expires: number) {
    clearTimeout(deadline)
    deadline = setTimeout(() => stop.abort(), Math.max(0, expires - Date.now() - 3000))
  }
  extend(start.expires!)
  let renewing: Promise<void> | undefined
  const timer = setInterval(() => {
    if (renewing) return
    renewing = send({ op: 'renew', lease })
      .then((r) => extend(r.expires!))
      // A restarting studio keeps the lease. The deadline still ends the work.
      .catch((e) => {
        if (refused(e)) stop.abort()
      })
      .finally(() => {
        renewing = undefined
      })
  }, 15000)
  try {
    const result = await perform(
      worker.harness,
      worker.version,
      worker.model,
      start.input,
      AbortSignal.any([stop.signal, signal]),
      start.installed,
    )
    clearInterval(timer)
    await renewing
    try {
      const input = start.input
      const report =
        result.clean && !result.failure && result.output !== undefined && input.phase !== 'deploy'
          ? input.phase === 'build'
            ? {
                summary: 'Build submitted for independent verification.',
                source: input.repository?.source.base,
              }
            : input.phase === 'design'
              ? { summary: 'Area brief submitted for ' + input.items.length + ' items.' }
              : { summary: 'Browser verified ' + input.checks.length + ' cases.' }
          : undefined
      const finish = { op: 'finish', lease, ...result, ...(report ? { report } : {}) } as const
      const over = AbortSignal.any([stop.signal, signal])
      let receipt: Reply | undefined
      // The studio returns the same receipt for a repeated result.
      while (!receipt)
        try {
          receipt = await send(finish)
        } catch (e) {
          if (refused(e) || over.aborted) throw e
          await wait(2000)
        }
      console.log(result.failure ?? 'Finished', receipt.receipt)
    } catch (e) {
      if (!result.clean || !refused(e) || e.status !== 409) throw e
      await send({ op: 'clean', lease })
      console.log('Stopped and cleaned')
    }
  } finally {
    clearInterval(timer)
    clearTimeout(deadline!)
  }
}

// These are advisory container limits, never evidence of trust or free capacity.
export async function limits(root = '/sys/fs/cgroup') {
  const read = async (name: string) => (await readFile(join(root, name), 'utf8').catch(() => '')).trim()
  const [quota, period] = (await read('cpu.max')).split(/\s+/).map(Number)
  const cpu = quota / period
  const memoryMiB = Math.floor(Number(await read('memory.max')) / 1048576)
  const value = {
    ...(Number.isFinite(cpu) && cpu > 0 ? { cpu } : {}),
    ...(Number.isSafeInteger(memoryMiB) && memoryMiB > 0 ? { memoryMiB } : {}),
  }
  return Object.keys(value).length ? value : undefined
}
export function invitationParts(value: string) {
  const parts = /^([a-z][a-z0-9_-]{0,62})\.([0-9a-f]{64})$/.exec(value.trim())
  if (!parts) throw Error('Invalid invitation format')
  return { name: parts[1], secret: parts[2] }
}
export async function main(args: string[], signal: AbortSignal) {
  const harness = profile.shape.harness.parse(args[0])
  if (args[1] === '--check') {
    if (harness === 'devops' && !process.env.BAAG_PRODUCT_SOCKET) checkDeployConfig()
    console.log(harness, await probe(harness))
    return
  }
  const url = new URL(args[1])
  const project = id.parse(url.searchParams.get('project'))
  if (url.username || url.password || url.pathname !== '/') throw Error('Use the studio project URL')
  studioOrigin(url.origin)
  const dir = process.env.BAAG_RUNNER_DIR || join(homedir(), '.local', 'state', 'baag')
  if (!pairedOnly) await mkdir(dir, { mode: 0o700, recursive: true })
  const stat = await lstat(dir).catch(() => undefined)
  if (!stat?.isDirectory() || stat.mode & 0o077) {
    if (pairedOnly) throw new PairingRequired()
    throw Error('Use a private runner directory')
  }
  const machine = await stored(join(dir, 'machine.json'), uid)
  const file = process.env.BAAG_RUNNER_TOKEN_FILE
  const token = pairedOnly
    ? undefined
    : file
      ? await readFile(file, 'utf8')
      : process.env.BAAG_RUNNER_TOKEN
  delete process.env.BAAG_RUNNER_TOKEN
  delete process.env.BAAG_RUNNER_TOKEN_FILE
  const invitation = token ? invitationParts(token) : undefined
  if (args[2] && invitation && invitation.name !== args[2])
    throw Error('Invitation is for another runner')
  const name = args[2] ?? invitation?.name ?? harness
  const model = harness === 'pi' || harness === 'claude' ? process.env.BAAG_RUNNER_MODEL : undefined
  const repository =
    process.env.BAAG_REPOSITORY && harness !== 'browser' && harness !== 'devops'
      ? readRepository().source
      : undefined
  const installed = harness === 'pi' || harness === 'claude' ? inventory() : undefined
  const account = process.env.BAAG_RUNNER_ACCOUNT
  const worker = profile.parse({
    ...(installed ? { installed } : {}),
    ...(account ? { account } : {}),
    harness,
    name,
    machine,
    ...(repository ? { repository } : {}),
    version: await probe(harness),
    ...(!repository && harness !== 'devops' ? { app: true } : {}),
    ...(harness === 'devops'
      ? { target: process.env.BAAG_PRODUCT_SOCKET ? await serviceTarget() : deployTarget() }
      : {}),
    ...(model ? { model } : {}),
    ...((harness === 'pi' || harness === 'claude') && process.env.BAAG_RUNNER_INSTRUCTIONS
      ? { guidance: process.env.BAAG_RUNNER_INSTRUCTIONS }
      : {}),
    ...(process.env.BAAG_RUNNER_RESOURCES
      ? {
          resources: process.env.BAAG_RUNNER_RESOURCES.split(',')
            .map((x) => x.trim())
            .sort(),
        }
      : {}),
  })
  if (worker.target && 'service' in worker.target) {
    if (worker.target.projectId !== project) throw Error('Wrong project')
    websiteOrigin(worker.target.origin, url)
  }
  const path = join(dir, hash(JSON.stringify([url.origin, project, worker])) + '.json')
  // Preserve existing credentials when limits change or an installation upgrades.
  const capacity = await limits()
  if (capacity) worker.capacity = capacity
  const credentials = await stored(path, identity)
  const send = connect(url.origin, project, credentials)
  async function register() {
    try {
      return await send(pairing(credentials, worker, invitation?.secret))
    } catch (e) {
      if (refused(e) && e.status === 410) {
        // Only retire an expired, never admitted request. Revocation is final.
        await rm(path, { force: true })
        throw e
      }
      throw e
    }
  }
  // An unattended client cannot register, rotate an identity or emit a pairing code.
  const request = pairedOnly ? undefined : await register()
  console.log('BAAG', url.origin, 'project', project, 'runner', name)
  console.log('Fingerprint', hash(credentials.key))
  if (worker.target && 'service' in worker.target)
    console.log('Product service', worker.target.origin, worker.target.service)
  else if (worker.target)
    console.log(
      'GitLab',
      worker.target.host,
      worker.target.project,
      worker.target.branch,
      worker.target.origin,
    )
  if (repository)
    console.log('Repository', repository.name, repository.base, repository.files.length, 'files')
  if (request?.status === 'pending') console.log('Pairing code', credentials.code)
  let checked = Date.now()
  let last = ''
  let waiting = ''
  let checkAt = 0
  while (!signal.aborted) {
    try {
      if (Date.now() - checked >= 6 * 60 * 60 * 1000) {
        if ((await probe(harness)) !== worker.version) throw new HttpFailure(412, true)
        checked = Date.now()
      }
      const observation =
        worker.target && 'service' in worker.target && Date.now() >= checkAt
          ? await readHealth(worker.target)
          : undefined
      if (observation !== undefined) checkAt = Date.now() + 15000
      const reply = await send({
        op: 'poll',
        profile: worker,
        ...(observation !== undefined ? { observation } : {}),
      })
      if (pairedOnly && reply.status === 'pending') throw new PairingRequired()
      if (last !== reply.status || waiting) console.log(reply.status)
      last = reply.status
      waiting = ''
      if (reply.status === 'offer' && reply.lease && !signal.aborted)
        await work(send, worker, reply.lease, signal)
      else await wait(reply.status === 'pending' ? 2500 : 4500, undefined, { signal })
    } catch (e) {
      if (signal.aborted) break
      if (e instanceof PairingRequired) throw e
      if (refused(e)) {
        if (!pairedOnly && e.status === 410) await rm(path, { force: true })
        if (e.status !== 409 || last !== 'offer') throw e
      }
      const reason =
        'Waiting to reconcile with the studio' + (e instanceof HttpFailure ? '. ' + e.message : '')
      if (waiting !== reason) console.error(reason)
      waiting = reason
      await wait(5000)
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const stop = new AbortController()
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => stop.abort())
  try {
    await main(process.argv.slice(2), stop.signal)
  } catch (e) {
    const blocked =
      pairedOnly &&
      (e instanceof PairingRequired || (refused(e) && [401, 403, 404, 410, 412].includes(e.status)))
    console.error(
      blocked
        ? 'No matching authorized runner. Check the project, account and profile. Pair interactively if required.'
        : e instanceof HttpFailure
          ? !e.studio
            ? e.message
            : e.status === 410
              ? 'Pairing expired. Run the same command again.'
              : e.status === 403
                ? 'Access denied. Check the invitation, project or revoked runner identity.'
                : e.status === 409
                  ? 'Active session or changed profile. Check the existing process before restarting.'
                  : e.message
          : 'Check runner dependencies, profile and URL. Usage: npm run runner -- pi|claude|local|browser|devops <project URL> [name]',
    )
    process.exitCode = blocked ? 77 : 1
  }
}
