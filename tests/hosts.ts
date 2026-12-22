// One private network. Three independent filesystems, one disposable verifier
// per browser attempt. No worker gets the studio volume, TLS key or Docker socket.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { identity, pairing, signer, work } from '../src/runner/client.ts'
import { probe } from '../src/runner/harness.ts'
import { uid } from '../src/graph.ts'
import type { Status } from '../src/delivery/control.ts'
import type { Command, Control, Reply } from '../src/delivery/protocol.ts'
const root = mkdtempSync(join(tmpdir(), 'baag-host-'))
const tag = 'baag-split-' + uid()
const machines = ['studio', 'worker', 'tester'].map((s) => tag + '-' + s)
const [server, worker, tester] = machines
const image = process.env.BAAG_TEST_IMAGE ?? 'baag-host-check:local'
const origin = 'https://studio.test:7410'
const docker = (args: string[], input?: string) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    input,
    timeout: 30000,
    maxBuffer: 4 * 1024 * 1024,
  }).trim()
const exec = (machine: string, code: string, input?: string) =>
  docker(['exec', '-i', machine, 'node', '--input-type=module', '-e', code], input)
let id = ''
function op(command?: Control): any {
  const args = command ? { id, op: 'control', command } : { id, op: id ? 'status' : 'seed' }
  return JSON.parse(
    docker(['exec', '-i', server, 'node', '.data/host-operator.ts'], JSON.stringify(args)),
  )
}
const state = (): Status => op()
async function until(predicate: () => boolean) {
  for (let i = 0; i < 85; i++) {
    if (predicate()) return
    await wait(500)
  }
  throw Error('Remote operation timed out')
}
const cert = join(root, 'cert.pem'),
  key = join(root, 'key.pem')
const pass = uid()
const browser = identity()
try {
  if (!process.env.BAAG_TEST_IMAGE)
    execFileSync('docker', ['build', '--quiet', '-t', image, '.'], { stdio: 'inherit' })
  execFileSync(
    process.env.BAAG_TEST_OPENSSL ?? 'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=studio.test',
      '-addext',
      'subjectAltName=DNS:studio.test,DNS:lessons.test',
      '-out',
      cert,
      '-keyout',
      key,
    ],
    { stdio: 'ignore' },
  )
  docker(['network', 'create', '--internal', tag])
  for (const name of machines) {
    const vars =
      name === server
        ? [
            '--network-alias',
            'studio.test',
            '--network-alias',
            'lessons.test',
            '-e',
            'BAAG_SITE_ORIGIN=https://lessons.test:7411',
            '-e',
            'BAAG_SITE_CERT=/tmp/cert.pem',
            '-e',
            'BAAG_SITE_KEY=/tmp/key.pem',
            '-e',
            'BAAG_BIND=0.0.0.0',
            '-e',
            'BAAG_TLS_CERT=/tmp/cert.pem',
            '-e',
            'BAAG_TLS_KEY=/tmp/key.pem',
          ]
        : ['-e', 'BAAG_RUNNER_DIR=/tmp/identity']
    docker([
      'run',
      '-d',
      '--name',
      name,
      '--network',
      tag,
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '-e',
      'BAAG_ORIGIN=' + origin,
      ...vars,
      image,
      'sleep',
      '600',
    ])
    const put = (path: string, value: string) =>
      docker(
        [
          'exec',
          '-i',
          name,
          'node',
          '-e',
          'const fs=require("node:fs");fs.writeFileSync(process.argv[1],fs.readFileSync(0),{mode:0o600,flag:"wx"})',
          path,
        ],
        value,
      )
    put('/tmp/cert.pem', readFileSync(cert, 'utf8'))
    if (name === server) {
      put('/tmp/key.pem', readFileSync(key, 'utf8'))
      put('/app/.data/host-operator.ts', readFileSync('tests/host-operator.ts', 'utf8'))
    }
  }
  docker(
    [
      'exec',
      '-i',
      server,
      'node',
      'scripts/maintenance.ts',
      'init-owner',
      '.data/baag.sqlite',
      'operator',
    ],
    pass,
  )
  id = op()
  const start = () =>
    docker(['exec', '-d', '-e', 'BAAG_SITE_PROJECT=' + id, server, 'node', 'src/server.ts'])
  start()
  const ping = () =>
    exec(
      server,
      "import https from 'node:https';import fs from 'node:fs';https.get(process.env.BAAG_ORIGIN+'/api/health',{ca:fs.readFileSync('/tmp/cert.pem')},r=>console.log(r.statusCode)).on('error',()=>console.log('waiting'))",
    ) === '200'
  await until(ping)
  docker(['exec', server, 'node', 'src/health.ts'])
  assert.equal(
    exec(
      tester,
      "await fetch(process.env.BAAG_ORIGIN+'/api/health').then(()=>console.log('unexpected')).catch(()=>console.log('untrusted'))",
    ),
    'untrusted',
  )
  const remote = (code: string, input: string) =>
    docker(
      [
        'exec',
        '-i',
        '-e',
        'NODE_EXTRA_CA_CERTS=/tmp/cert.pem',
        '-e',
        'BAAG_SITE_ORIGIN=https://lessons.test:7411',
        tester,
        'node',
        '--input-type=module',
        '-e',
        code,
      ],
      input,
    )
  const login = (originHeader: string) =>
    remote(
      `import fs from 'node:fs'
 const {origin,password}=JSON.parse(fs.readFileSync(0,'utf8'))
 const r=await fetch(process.env.BAAG_ORIGIN+'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({name:'operator',password})})
 const c=r.headers.get('set-cookie')??''
 console.log(r.status,c.startsWith('__Host-')&&['HttpOnly','Secure','SameSite=Strict'].every(v=>c.includes(v)))`,
      JSON.stringify({ origin: originHeader, password: pass }),
    )
  assert.equal(login('https://wrong.test'), '403 false')
  assert.equal(login(origin), '200 true')
  const profile = {
    machine: uid(),
    name: 'Isolated verifier',
    harness: 'browser' as const,
    version: await probe('browser'),
  }
  const sign = signer(origin, id, browser)
  const send = async (cmd: Command): Promise<Reply> =>
    JSON.parse(
      remote(
        `import fs from 'node:fs'
 const res=await fetch(process.env.BAAG_ORIGIN+'/api/runner',{method:'POST',headers:{origin:process.env.BAAG_ORIGIN,'Content-Type':'application/json'},body:fs.readFileSync(0)})
 if(!res.ok)throw Error('HTTP '+res.status)
 console.log(await res.text())`,
        JSON.stringify(sign(cmd)),
      ),
    )
  await send(pairing(browser, profile))
  docker([
    'exec',
    '-d',
    '-e',
    'NODE_EXTRA_CA_CERTS=/tmp/cert.pem',
    worker,
    'sh',
    '-c',
    'umask 077; exec node src/runner/client.ts local "$BAAG_ORIGIN/?project=$1" builder > /tmp/pairing 2>&1',
    'run',
    id,
  ])
  const code = () =>
    exec(
      worker,
      "import fs from 'node:fs';console.log(fs.existsSync('/tmp/pairing')?fs.readFileSync('/tmp/pairing','utf8').match(/Pairing code (\\d{8})/)?.[1]??'':'')",
    )
  await until(() => !!code())
  const pool = state().runners
  assert.equal(pool.length, 2)
  for (const r of pool)
    op({ op: 'admit', runner: r.id, code: r.harness === 'browser' ? browser.code : code() })
  const poll = () => send({ op: 'poll', profile })
  await poll()
  await until(() => state().runners.every((r) => r.online))
  const address = 'https://lessons.test:7411'
  op({
    op: 'automate',
    revision: 0,
    consent: true,
    settings: {
      builders: [pool.find((r) => r.harness === 'local')!.id],
      browsers: [pool.find((r) => r.harness === 'browser')!.id],
      destination: { kind: 'studio', origin: address },
      instructions: '',
    },
  })
  assert.equal(state().run, undefined)
  assert.equal(
    JSON.parse(
      docker(
        ['exec', '-i', server, 'node', '.data/host-operator.ts'],
        JSON.stringify({ id, op: 'release' }),
      ),
    ).release,
    1,
  )
  // No owner commands from here through verified publication.
  await until(() => !!state().jobs)
  await until(() => state().jobs!.find((j) => j.id === 'build')?.status === 'done')
  // Restart the studio before the browser obtains the first assignment.
  docker(['restart', '-t', '1', server])
  start()
  await until(ping)
  const verify = async () => {
    const task = await poll()
    assert.equal(task.status, 'offer')
    await work(send, profile, task.lease!, AbortSignal.timeout(45000))
  }
  await verify()
  const first = state()
  assert.equal(first.run?.state, 'verified')
  assert.equal(first.history.length, 1)
  const pkg = first.site.proposal!
  const site = (path = '/') =>
    remote(
      `const r=await fetch(process.env.BAAG_SITE_ORIGIN+${JSON.stringify(path)})
    console.log(r.status,r.headers.get('set-cookie')===null,r.headers.get('x-baag-site')??'-')`,
      '',
    )
  assert.equal(site(), '404 true -')
  await until(() => state().site.state === 'checking')
  await verify()
  assert.equal(state().site.state, 'confirmed')
  assert.equal(state().site.current?.digest, pkg.digest)
  await until(() => state().automation.cycle?.stage === 'live')
  const published = state().website!
  assert.equal(site(), '200 true ' + published.current!.digest)
  for (const url of ['/api/health', '/mcp', '/.data/baag.sqlite']) assert.equal(site(url), '404 true -')
  const status = () =>
    remote(
      `import fs from 'node:fs'
    const {id,password}=JSON.parse(fs.readFileSync(0,'utf8'))
    const origin=process.env.BAAG_ORIGIN
    const login=await fetch(origin+'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({name:'operator',password})})
    const res=await fetch(origin+'/api/projects/'+id+'/delivery',{headers:{cookie:login.headers.get('set-cookie').split(';')[0]}})
    console.log((await res.json()).website.state)`,
      JSON.stringify({ id, password: pass }),
    )
  await until(() => status() === 'serving')
  op({ op: 'unpublishSite', origin: address, revision: published.revision, digest: published.withdraw! })
  assert.equal(site(), '404 true -')
  assert.equal(state().site.state, 'confirmed')
  console.log(
    'OK: automatic delivery after R1 with the UI closed, verified at its own HTTPS origin, then withdrawn by owner',
  )
  console.log(
    'OK: private TLS studio, separate CLI builder, independent client, restart, two isolated checks, one confirmed release',
  )
} finally {
  for (const name of machines)
    try {
      docker(['rm', '-f', name])
    } catch {}
  try {
    docker(['network', 'rm', tag])
  } catch {}
  rmSync(root, { recursive: true, force: true })
}
