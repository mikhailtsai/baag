import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { TestContext } from 'node:test'
import { command, home } from '../integrations/pi-roam/bin.ts'
import { Link, settings } from '../integrations/pi-roam/link.ts'
import { uid } from '../src/graph.ts'
import { backlog } from '../src/progress.ts'
import { studio } from '../src/studio.ts'
import { apply, publish, ref, type Agent } from '../src/workflow.ts'
import { fixture } from './fixture.ts'

export const owner: Agent = { user: 'u', name: 'Owner', role: 'owner', channel: 'web' }

// The image of the studio is built without Git, and the link never runs in it.
export const skip = spawnSync('git', ['--version']).error ? 'Needs Git' : false
// A studio, a product under Git and executors that are small programs.
export async function team(t: TestContext) {
  const f = await fixture(false)
  const dir = mkdtempSync(join(tmpdir(), 'baag-link-'))
  t.after(() => {
    delete process.env.BAAG_LINK
    delete process.env.BAAG_LINK_STATE
    f.close()
    // A run that the test did not wait for would go on and write into the folder.
    for (const file of globSync(join(dir, 'state/*/runs/*/executor.json')))
      if (!existsSync(join(dirname(file), 'result.json'))) {
        const { keeper, pid } = JSON.parse(readFileSync(file, 'utf8'))
        for (const one of [keeper, pid])
          try {
            process.kill(one, 'SIGKILL')
          } catch {
            // It has ended.
          }
      }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const folder = join(dir, 'product')
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
  mkdirSync(folder)
  git('init', '-qb', 'main')
  git('config', 'user.email', 'team@example.org')
  git('config', 'user.name', 'Team')
  writeFileSync(join(folder, 'limit.txt'), '100\n')
  git('add', '.')
  git('commit', '-qm', 'Start')
  let cookie = ''
  const web = async (path: string, body: unknown) => {
    const r = await fetch(f.origin + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: f.origin, Cookie: cookie },
      body: JSON.stringify(body),
    })
    assert.equal(r.status, 200, await r.clone().text())
    if (r.headers.has('Set-Cookie')) cookie = r.headers.getSetCookie()[0].split(';')[0]
    return r.json()
  }
  await web('login', { name: 'user', password: uid() })
  const { id } = await web('projects', { name: 'Test', graph: studio() })
  const release = () => {
    const p = f.store.read(id)
    if (p.releases.length) apply(p, { op: 'branch', name: 'Next', base: p.releases.length }, owner)
    const b = p.branches.at(-1)!
    if (p.releases.length)
      apply(
        p,
        {
          op: 'patch',
          branch: ref(b),
          item: 'refund',
          fields: { context: 'Edit ' + p.releases.length },
          note: 'Edit',
        },
        owner,
      )
    apply(p, { op: 'build', name: 'V', base: p.releases.length, branches: [ref(b)] }, owner)
    publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
    f.store.save(p)
  }
  release()
  const key = async (label: string) =>
    (await web('projects/' + id + '/connect', { op: 'key', scope: 'work', label })).token
  const program = (name: string, code: string) => {
    const file = join(dir, name + '.mjs')
    writeFileSync(
      file,
      `import { readFileSync, writeFileSync, existsSync } from 'node:fs'
const task = readFileSync(0, 'utf8')
const check = task.match(/is ([0-9a-f]{8}) and ([0-9a-f]{8}) written/)?.slice(1).join('')
${code}`,
    )
    return { command: [process.execPath, file] }
  }
  const file = join(dir, 'link.json')
  const say = (result: string) =>
    `console.log('Tried it.\\n\`\`\`json\\n' + JSON.stringify({check,items:[${result}],harm:[]}) + '\\n\`\`\`')`
  const executors = {
    claude: program(
      'claude',
      `if (!task.includes('refund') || !task.includes('120')) process.exit(3)
writeFileSync('limit.txt', '120\\n')
console.log(JSON.stringify({ type: 'result', is_error: false, result: 'Changed the limit' }))`,
    ),
    slow: program('slow', `writeFileSync('half.txt', 'half'); setTimeout(() => {}, 60000)`),
    curious: program(
      'curious',
      `writeFileSync('env.txt', Object.keys(process.env).filter((k) => k.startsWith('BAAG')).join() || 'none')`,
    ),
    broken: program('broken', `console.error('No login'); process.exit(1)`),
    tester: program(
      'tester',
      `const right = readFileSync('limit.txt', 'utf8') === '120\\n'
${say(`{item:'refund',result:right?'matches':'differs',note:right?undefined:'The limit is 100'}`)}`,
    ),
  }
  const write = (more: object = {}) =>
    writeFileSync(
      file,
      JSON.stringify({
        projects: [
          { name: 'product', baag: f.origin, folder, keys, executors, developer: 'claude', ...more },
        ],
      }),
      { mode: 0o600 },
    )
  const keys = { work: await key('Roam'), check: await key('Tester') }
  write({ tester: 'tester' })
  process.env.BAAG_LINK = file
  process.env.BAAG_LINK_STATE = join(dir, 'state')
  const sent: { id: string; text: string }[] = []
  // A new object each time, as after a restart.
  const poll = () => new Link(settings()[0], home).poll(async (text, id) => void sent.push({ id, text }))
  const until = async (done: () => unknown) => {
    for (let i = 0; i < 100; i++) {
      if (await done()) return
      await new Promise((r) => setTimeout(r, 100))
    }
    assert.fail('Nothing happened')
  }
  const link = () => new Link(settings()[0], home)
  const state = () => {
    const p = f.store.read(id)
    return backlog(p, Date.now()).obligations.find((o) => o.id === 'refund')!.state
  }
  return { f, id, git, folder, release, sent, poll, until, link, state, write, keys, executors, program }
}
export const running = (pid: number) => {
  try {
    return execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' })[0] !== 'Z'
  } catch {
    return false
  }
}
export const start = (number: string, more: object = {}) =>
  command([
    'product',
    'start',
    number,
    JSON.stringify({ title: 'Refund limit', items: ['refund'], ...more }),
  ])

// A team that has a test command and looks at what a tester gets.
export async function cycle(t: TestContext, more: object = {}) {
  const all = await team(t)
  const { executors, folder, git, link, poll, program, sent, until, write } = all
  const notes = join(folder, '..')
  const file = (name: string) => join(notes, name)
  Object.assign(executors, {
    // Says what the file `answer` has, or that everything is fine.
    judge: program(
      'judge',
      `writeFileSync(${JSON.stringify(file('task'))}, task)
writeFileSync(${JSON.stringify(file('looks'))}, (existsSync(${JSON.stringify(file('looks'))}) ? readFileSync(${JSON.stringify(file('looks'))}, 'utf8') : '') + 'x')
const own = existsSync(${JSON.stringify(file('answer'))}) ? JSON.parse(readFileSync(${JSON.stringify(file('answer'))}, 'utf8')) : {}
if (own.wait) await new Promise((r) => setTimeout(r, own.wait))
const right = readFileSync('limit.txt', 'utf8') === '120\\n'
console.log('\`\`\`json\\n' + JSON.stringify({ check, items: [{ item: 'refund', result: right ? 'matches' : 'differs', note: 'The limit is not 120' }], harm: [], risky: false, ...own }) + '\\n\`\`\`')`,
    ),
    // Writes what the file `work` says.
    author: program(
      'author',
      `const work = JSON.parse(readFileSync(${JSON.stringify(file('work'))}, 'utf8'))
for (const [name, text] of Object.entries(work)) writeFileSync(name, text)
console.log('My own words about it')`,
    ),
  })
  const test = {
    command: [
      process.execPath,
      '-e',
      `if (!/^\\d+\\n$/.test(require('fs').readFileSync('limit.txt', 'utf8'))) { console.log('No number'); process.exit(1) }`,
    ],
  }
  const set = (more: object = {}) =>
    write({ developer: 'author', tester: 'judge', test, attempts: 3, ...more })
  set(more)
  const answer = (value: object) => writeFileSync(file('answer'), JSON.stringify(value))
  const work = (value: object) => writeFileSync(file('work'), JSON.stringify(value))
  work({ 'limit.txt': '120\n' })
  const looks = () => (existsSync(file('looks')) ? readFileSync(file('looks'), 'utf8').length : 0)
  // The next message about this task.
  const news = async (from = sent.length) => {
    await until(async () => {
      await poll()
      return sent.length > from
    })
    return sent
      .slice(from)
      .map((s) => s.text)
      .join('\n')
  }
  const commit = (name: string, text: string) => {
    writeFileSync(join(folder, name), text)
    git('add', '.')
    git('commit', '-qm', 'Another change')
  }
  await poll()
  const task = () => readFileSync(file('task'), 'utf8')
  const prompt = () => readFileSync(link().path('task-1', 'prompt.md'), 'utf8')
  const looking = () =>
    until(async () => {
      await poll()
      return link()
        .runs()
        .some((r) => r.role === 'tester' && r.state === 'working')
    })
  return { ...all, set, answer, work, looks, news, commit, task, prompt, looking }
}
