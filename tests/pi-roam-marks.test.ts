import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer as createHttp } from 'node:http'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import {
  Baag,
  type Development,
  left,
  published,
  sendings,
  waitingWords,
} from '../integrations/pi-roam/plugin/baag.ts'
import { news } from '../integrations/pi-roam/plugin/news.ts'
import { message, type Lead } from '../integrations/pi-roam/plugin/lead.ts'
import { replaced } from '../integrations/pi-roam/plugin/manifest.ts'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { apply, initialize, publish, ref } from '../src/workflow.ts'
import {
  skip,
  owner,
  plan,
  builds,
  accepts,
  container,
  all,
  whole,
  resend,
  branches,
  settingsOf,
  versionOf,
  older,
  inside,
} from './pi-roam.ts'
import { sendNow as send } from './released.ts'

// The studio was put back to a time before the approval, and the owner approved the same words.
const lose = (c: Awaited<ReturnType<typeof container>>) =>
  c.change((q) => {
    const d = q.development![1]
    q.development![1] = { ...d, tasks: [], sent: { ...d.sent!, time: d.sent!.time + 1, mark: uid() } }
    delete q.development![1].active
  })

test('a release that was sent again goes on with its work and has the new mark', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  inside(t, c)
  const { accepted } = c.memory()
  let lead: Lead = { sessions: {}, count: 0, at: 0, tries: 0 }
  const hears = async () => {
    const { lead: now, d } = (await news(lead))!
    const next = message(now, d, 'idle', 1)
    lead = { ...(next?.lead ?? now), sessions: { 1: now.sessions[1] ?? uid() } }
    return next?.text
  }
  assert.match((await hears())!, /has approved R1/)
  const { sessions } = lead
  const marks = [c.state().mark]
  // The same edition, and then the next one.
  for (const again of [() => resend(c), () => c.approve('Cancel by phone')]) {
    await c.baag('block', 'No bank')
    again()
    marks.push(c.state().mark)
    assert.match((await hears())!, /in development again/)
    assert.deepEqual(lead.sessions, sessions)
    assert.equal(lead.approval!.mark, marks.at(-1))
    assert.match(await c.baag('status'), /\[done\] /)
    assert.equal(c.memory().accepted, accepted)
    assert.equal(c.memory().approval.mark, marks.at(-1))
    assert.equal(c.memory().approval.edition, c.state().edition)
  }
  assert.equal(new Set(marks).size, 3)
  assert.equal(branches(c), '')
  await c.runs(['plan'], [plan({ number: 2, title: 'Phone', items: ['step'] })], /Next: baag do 2/)
  await c.runs(['do'], [builds('test -e one.txt && echo 2 > two.txt'), accepts()], /baag finish/)
  await c.runs(['finish'], [accepts()], /R1\.2 is published/)
  assert.equal(c.git('show', 'main:one.txt'), '1')
})

test('the same words with an unknown mark get nothing of the earlier work', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo old > first.txt'), accepts()], /Next: baag finish/)
  inside(t, c)
  const { accepted } = c.memory()
  const before = {
    ...(await news({ sessions: {}, count: 0, at: 0, tries: 0 }))!.lead,
    sessions: { 1: 's' },
  }
  const lead = message(before, await new Baag(settingsOf(c)).development(), 'idle', 1)!.lead
  lose(c)
  const now = (await news(lead))!
  assert.deepEqual(now.lead.sessions, {})
  assert.equal(now.lead.approval!.text, lead.approval!.text)
  assert.equal(now.lead.approval!.mark, c.state().mark)
  assert.match(message(now.lead, now.d, 'none', 2)!.text, /has approved R1/)
  assert.match(await c.baag('finish'), /not planned for this release yet/)
  assert.equal(branches(c), `baag/earlier-1-${accepted.slice(0, 12)} ${accepted}`)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('test ! -e first.txt && echo new > new.txt'), accepts()], /baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.throws(() => c.git('show', 'main:first.txt'))

  // The same time alone does not make it the same sending either.
  c.change((q) => (q.development![1].sent!.mark = uid()))
  assert.equal(left(c.memory(), await new Baag(settingsOf(c)).development(), {}), false)
})

test('work without a mark goes on by its text and then has the mark', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  inside(t, c)
  const file = join(c.home, '.baag/work.json')
  const { accepted, approval, ...rest } = c.memory()
  const { mark, ...unmarked } = approval
  const lead: Lead = {
    approval: unmarked,
    sessions: { 1: 's' },
    key: rest.key,
    count: 1,
    at: 1,
    tries: 0,
  }
  // The mark lay beside the approval for some time. It is taken over once.
  writeFileSync(file, JSON.stringify({ ...rest, accepted, approval: unmarked, mark }))
  assert.match(await c.baag('status'), /Next: baag finish/)
  assert.deepEqual(c.memory(), { ...rest, accepted, approval })

  const forget = () => writeFileSync(file, JSON.stringify({ ...c.memory(), approval: unmarked }))
  forget()
  assert.match(await c.baag('status'), /Next: baag finish/)
  assert.deepEqual(c.memory(), { ...rest, accepted, approval })
  assert.deepEqual((await news(lead))!.lead, { ...lead, approval })
  // Also if the release was sent again meanwhile.
  await c.baag('block', 'No bank')
  resend(c)
  forget()
  assert.match(await c.baag('status'), /Next: baag plan/)
  assert.equal(c.memory().accepted, accepted)
  assert.equal(c.memory().approval.mark, c.state().mark)
  assert.deepEqual((await news(lead))!.lead.sessions, lead.sessions)

  // With another text the same key does not help.
  forget()
  c.change((q) => (q.candidates.at(-1)!.graph.find((n) => n.id === 'step')!.title = 'Another way'))
  assert.deepEqual((await news({ ...lead, key: c.memory().key }))!.lead.sessions, {})
  await c.baag('status')
  assert.notEqual(c.memory().accepted, accepted)
  assert.equal(c.memory().approval.mark, c.state().mark)
  assert.equal(branches(c), `baag/earlier-1-${accepted.slice(0, 12)} ${accepted}`)
})

test('work with a mark is set aside if Baag names none', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  const { accepted } = c.memory()
  c.change((q) => delete q.development![1].sent!.mark)
  assert.match(await c.baag('finish'), /not planned for this release yet/)
  assert.equal(c.memory().approval.mark, undefined)
  assert.equal(branches(c), `baag/earlier-1-${accepted.slice(0, 12)} ${accepted}`)
})

test('work of one project never goes to the product of another', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo shop > shop.txt'), accepts()], /Next: baag finish/)
  const first = c.git('rev-parse', 'main')

  // The same number and the same words, but another project with a product of its own.
  const p = initialize('Bank', studio(), owner, 'en')
  apply(p, { op: 'build', name: 'V', base: 0, branches: [ref(p.branches[0])] }, owner)
  publish(p, p.candidates.at(-1)!, owner, uid(), Date.now())
  c.store.save(p)
  c.store.run("INSERT INTO members VALUES(?,'u','owner')", p.id)
  const [remote, folder] = [join(c.home, 'bank.git'), join(c.home, 'bank')]
  const git = (...args: string[]) => execFileSync('git', args, { cwd: c.home, encoding: 'utf8' }).trim()
  git('clone', '--quiet', '--bare', c.remote, remote)
  git('clone', '--quiet', remote, folder)
  for (const [name, value] of [
    ['user.name', 'Roam'],
    ['user.email', 'roam@example.com'],
  ])
    git('-C', folder, 'config', name, value)
  c.settings({ folder, key: c.key('work', p.id) })
  assert.match(await c.baag('finish'), /not planned for this release yet/)
  await c.runs(['plan'], [whole], /R1 of Bank[^]*Next: baag do 1/)
  await c.runs(['do'], [builds('test ! -e shop.txt && echo bank > bank.txt'), accepts()], /baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(git('-C', remote, 'show', 'main:bank.txt'), 'bank')
  assert.throws(() => git('-C', remote, 'show', 'main:shop.txt'))
  assert.equal(c.git('rev-parse', 'main'), first)
})

test('the settings can name another clone of the same product', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo old > old.txt'), accepts()], /Next: baag finish/)
  const folder = join(c.home, 'again')
  execFileSync('git', ['clone', '--quiet', c.remote, folder])
  c.settings({ folder })
  await c.runs(['finish'], [], /not planned for this release yet/)
  assert.equal(c.state().tasks[0].state, 'planned')
  const common = ['rev-parse', '--path-format=absolute', '--git-common-dir']
  const at = execFileSync('git', common, { cwd: join(c.work, 'tree'), encoding: 'utf8' })
  assert.equal(at.trim(), join(folder, '.git'))
})

test('a release that changes during the last check is not published', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const before = c.git('rev-parse', 'main')
  const run = 'touch "$HOME/checks"; for i in {1..400}; do [ -e "$HOME/go" ] && break; sleep 0.05; done'
  c.plays([accepts({ run })])
  const finishes = c.baag('finish')
  for (let i = 0; !existsSync(join(c.outside, 'checks')); i++) {
    assert.ok(i < 800)
    await new Promise((done) => setTimeout(done, 25))
  }
  c.change((q) => q.development![1].sent!.time++)
  writeFileSync(join(c.outside, 'go'), '')
  assert.match(await finishes, /R1 was changed in Baag during the check/)
  assert.equal(c.git('rev-parse', 'main'), before)
})

test('a manifest that Baag would not read costs nothing', { skip }, async (t) => {
  const c = await container(t)
  mkdirSync(join(c.folder, 'public'))
  c.commit(c.folder, 'public/version.json', '{"version":""}')
  await c.runs(['plan'], [], /`version` has to be a text of 1 to 90 characters/)
  c.commit(c.folder, 'public/version.json', JSON.stringify({ about: 'x'.repeat(17000) }))
  await c.runs(['plan'], [], /reads up to 16 KiB/)
  // The commit of an earlier build says nothing about this one.
  const commit = c.git('rev-parse', 'main')
  c.commit(c.folder, 'public/version.json', JSON.stringify({ version: '1.4.2', commit }))
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.deepEqual(JSON.parse(c.git('show', 'main:public/version.json')), {
    version: '1.4.2',
    release: 1,
    mark: c.state().mark,
  })
})
test('a release that is sent again without new work makes no new commit', { skip }, async (t) => {
  const c = await container(t)
  const file = join(c.home, 'published.txt')
  c.settings({ spec: 'spec', publish: `echo once >> ${file}; test -e ${c.home}/ready` })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /Publishing failed/)
  const first = c.state().mark
  assert.equal(JSON.parse(versionOf(c)).mark, first)
  // Somebody has only written the file in another way.
  execFileSync('git', ['pull', '--quiet', 'origin', 'main'], { cwd: c.folder })
  const text = `{"mark":"${first}",\r\n\t"release" : 1, "size": 1.0}`
  c.commit(c.folder, 'public/version.json', text)
  const main = c.git('rev-parse', 'main')

  await c.baag('block', 'No right to publish')
  resend(c)
  assert.notEqual(c.state().mark, first)
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  // The publishing still fails, and is repeated until it has finished.
  await c.runs(['finish'], [accepts()], /Publishing failed/)
  assert.equal(c.git('rev-parse', 'main'), main)
  writeFileSync(join(c.home, 'ready'), '')
  await c.runs(['finish'], [], /R1 is published/)
  assert.equal(readFileSync(file, 'utf8'), 'once\n'.repeat(3))
  assert.equal(c.git('rev-parse', 'main'), main)
  assert.equal(versionOf(c), text)
  // Without the memory the branch still says that this release is published.
  const { size } = statSync(file)
  rmSync(join(c.home, '.baag'), { recursive: true })
  assert.match(await c.baag('status'), /Next: nothing/)
  assert.equal(statSync(file).size, size)

  // With new work it gets the mark that it has now.
  await c.baag('block', 'More')
  resend(c)
  await c.runs(['plan'], [plan({ number: 2, title: 'More', items: ['step'] })], /Next: baag do 2/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(versionOf(c), `{\n  "mark": "${c.state().mark}",\n  "release": 1,\n  "size": 1.0\n}\n`)
  assert.notEqual(c.state().mark, first)
})

test('a publishing that has finished is not repeated for the same commit', { skip }, async (t) => {
  const c = await container(t)
  const file = join(c.home, 'published.txt')
  const times = () => readFileSync(file, 'utf8').split('once').length - 1
  c.settings({ publish: 'echo once >> ' + file })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  const main = c.git('rev-parse', 'main')
  const again = async () => {
    await c.baag('block', 'The product does not name it')
    resend(c)
  }
  // The first time with what an earlier container has remembered, and then twice more.
  const memory = { ...c.memory(), published: true }
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify(memory))
  assert.match(await c.baag('status'), /Next: nothing/)
  for (let i = 0; i < 2; i++) {
    await again()
    await c.runs(['plan'], [plan()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
    assert.equal(c.state().active!.step, waitingWords.en)
    assert.match(await c.baag('status'), /Next: nothing/)
  }
  // New work was planned, and the owner decided against it before it was built.
  await again()
  await c.runs(['plan'], [plan({ number: 2, title: 'More', items: ['step'] })], /Next: baag do 2/)
  await again()
  await c.runs(['plan'], [plan()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.git('rev-parse', 'main'), main)
  assert.equal(times(), 1)
  // New work is another commit, so it is published.
  await again()
  await c.runs(['plan'], [plan({ number: 3, title: 'More', items: ['step'] })], /Next: baag do 3/)
  await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.notEqual(c.git('rev-parse', 'main'), main)
  assert.equal(times(), 2)
})

test('the path of the version file can be written in other ways', { skip }, async (t) => {
  const c = await container(t)
  c.settings({ manifest: 'public//version.json' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  const main = c.git('rev-parse', 'main')
  for (const manifest of [
    'public//version.json',
    'public/./version.json',
    './public/version.json',
    'public/../public/version.json',
    'public/version.json/',
  ]) {
    c.settings({ manifest })
    await c.baag('block', 'Again')
    resend(c)
    await c.runs(['plan'], [plan()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
    assert.equal(c.git('rev-parse', 'main'), main, manifest)
  }
  // Without the memory it still finds the release there.
  rmSync(join(c.home, '.baag'), { recursive: true })
  assert.match(await c.baag('status'), /Next: nothing/)
  c.settings({ manifest: 'public/../../version.json' })
  assert.match(await c.baag('plan'), /has to be inside of the product/)
})

test('a version file that names this sending stays as it is, also with new work', { skip }, async (t) => {
  const c = await container(t)
  c.settings({ publish: 'test -e two.txt' })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /Publishing failed/)
  await c.runs(['plan'], [plan({ number: 2, title: 'Fix', items: ['step'] })], /Next: baag do 2/)
  const text = `{ "release": 1,\n\t\t"mark": "${c.state().mark}" }`
  const work = `echo 2 > two.txt; printf '%s' '${text}' > public/version.json`
  await c.runs(['do'], [builds(work), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(versionOf(c), text)
})

test('a release without a mark removes an old one, and other values stay', { skip }, async (t) => {
  const c = await container(t)
  c.change((q) => delete q.development![1].sent!.mark)
  mkdirSync(join(c.folder, 'public'))
  const commit = c.git('rev-parse', 'main')
  const before = `{"build":12345678901234567890123,"ratio":1.0,"release":9,"mark":"old","edition":4,"commit":"${commit}","more":{"a":[1e2,"\\u0416",null]}}`
  c.commit(c.folder, 'public/version.json', before)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(
    versionOf(c),
    `{
  "build": 12345678901234567890123,
  "ratio": 1.0,
  "release": 1,
  "more": {
    "a": [
      1e2,
      "\\u0416",
      null
    ]
  }
}
`,
  )
  rmSync(join(c.home, '.baag'), { recursive: true })
  assert.match(await c.baag('status'), /Next: nothing/)
})

test(
  'a version file that is too large only when it is checked out costs nothing',
  { skip },
  async (t) => {
    const c = await container(t)
    mkdirSync(join(c.folder, 'public'))
    // Two bytes for each line are the indentation, and one more is the line end.
    const lines = Object.fromEntries(Array.from({ length: 1180 }, (_, i) => ['k' + i, 1]))
    const text = replaced(JSON.stringify(lines), { release: 1, mark: c.state().mark })
    assert.ok(text.length < 16384 && text.length + 1180 > 16384)
    c.commit(c.folder, '.gitattributes', '*.json text eol=crlf\n')
    c.commit(c.folder, 'public/version.json', JSON.stringify(lines))
    await c.runs(['plan'], [], /reads up to 16 KiB/)
    assert.ok(!existsSync(join(c.outside, 'asked.jsonl')))
    // The same file fits without these line ends.
    c.commit(c.folder, '.gitattributes', '')
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    // A task can bring them back, and then nothing is published.
    const work = "echo '*.json text eol=crlf' > .gitattributes"
    await c.runs(['do'], [builds(work), accepts()], /Next: baag finish/)
    const main = c.git('rev-parse', 'main')
    await c.runs(['finish'], [], /reads up to 16 KiB/)
    assert.equal(c.git('rev-parse', 'main'), main)
  },
)

test('a link is no version file, also if its target reads like one', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const link = () => `rm -rf public; mkdir public; ln -s '{"release":1,"mark":"${c.state().mark}"}' `
  await c.runs(['do'], [builds(link() + 'public/version.json'), accepts()], /Next: baag finish/)
  const before = c.git('rev-parse', 'main')
  await c.runs(['finish'], [], /public\/version\.json has to be an ordinary file there, and no link/)
  assert.equal(c.git('rev-parse', 'main'), before)
  await c.runs(['plan'], [plan({ number: 2, title: 'File', items: ['step'] })], /Next: baag do 2/)
  await c.runs(['do'], [builds('rm -r public; echo 2 > two.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.deepEqual(JSON.parse(versionOf(c)), { release: 1, mark: c.state().mark })

  // Somebody puts such a link into the branch, and nothing was built since.
  execFileSync('git', ['pull', '--quiet', 'origin', 'main'], { cwd: c.folder })
  execFileSync('bash', ['-c', link() + 'public/version.json'], { cwd: c.folder })
  c.commit(c.folder, 'app.txt', 'link\n')
  assert.match(c.git('ls-tree', 'main', 'public/version.json'), /^120000 /)
  const main = c.git('rev-parse', 'main')
  const s = { folder: c.folder, branch: 'main', manifest: 'public/version.json' }
  assert.equal(await published(c.state() as unknown as Development, s, true), false)
  await c.baag('block', 'Again')
  resend(c)
  // The branch does not name the release any more, so all is open again, and nothing is paid for.
  await c.runs(['plan'], [], /has to be an ordinary file there, and no link/)
  assert.ok(c.state().tasks.every((x) => x.state === 'planned'))
  await c.runs(['finish'], [], /not planned for this release yet/)
  assert.equal(c.git('rev-parse', 'main'), main)
  // As soon as somebody has taken the link away, it goes on.
  execFileSync('rm', ['public/version.json'], { cwd: c.folder })
  c.commit(c.folder, 'app.txt', 'no link\n')
  await c.runs(['plan'], [plan({ number: 3, title: 'Again', items: all })], /Next: baag do 3/)
  await c.runs(['do'], [builds('echo 3 > three.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.deepEqual(JSON.parse(versionOf(c)), { release: 1, mark: c.state().mark })
})

for (const way of ['clean', 'smudge'])
  test(`a filter of Git (${way}) that changes the mark is found before the push`, { skip }, async (t) => {
    const c = await container(t)
    const filter = (run: string) =>
      execFileSync('git', ['config', 'filter.meta.' + way, run], { cwd: c.folder })
    const attributes = '*.json filter=meta\n'
    filter(`sed -E 's/("mark": *)"[^"]*"/\\1"other"/'`)
    c.commit(c.folder, '.gitattributes', attributes)
    await c.runs(['plan'], [], /a filter of Git changes/)
    assert.ok(!existsSync(join(c.outside, 'asked.jsonl')))
    // Without the filter the work begins, and a task brings it back.
    c.commit(c.folder, '.gitattributes', '')
    await c.runs(['plan'], [whole], /Next: baag do 1/)
    const work = `echo '${attributes.trim()}' > .gitattributes`
    await c.runs(['do'], [builds(work), accepts()], /Next: baag finish/)
    const main = c.git('rev-parse', 'main')
    await c.runs(['finish'], [], /a filter of Git changes/)
    assert.equal(c.git('rev-parse', 'main'), main)
    // One that leaves the three fields alone does no harm.
    filter(`sed -E 's/"name"/"title"/'`)
    await c.runs(['plan'], [plan({ number: 2, title: 'More', items: ['step'] })], /Next: baag do 2/)
    await c.runs(['do'], [builds('echo 2 > two.txt'), accepts()], /Next: baag finish/)
    await c.runs(['finish'], [accepts()], /R1 is published/)
    assert.equal(JSON.parse(versionOf(c)).mark, c.state().mark)

    // The published release is sent again without new work, and now the filter does harm.
    const last = c.git('rev-parse', 'main')
    filter(`sed -E 's/"release": *1/"release": 7/'`)
    await c.baag('block', 'Again')
    resend(c)
    await c.runs(['plan'], [plan()], /Next: baag finish/)
    if (way === 'smudge') await c.runs(['finish'], [], /a filter of Git changes/)
    // What the branch already has is not stored once more.
    else await c.runs(['finish'], [accepts()], /R1 is published/)
    assert.equal(c.git('rev-parse', 'main'), last)
  })

test('a commit that an earlier container has checked gets the mark first', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Next: baag finish/)
  // It has stopped before the push.
  const git = (...args: string[]) => execFileSync('git', args, { cwd: c.folder, encoding: 'utf8' }).trim()
  const memory = c.memory()
  const base = git('rev-parse', 'origin/main')
  git('checkout', '--quiet', '--detach', memory.accepted)
  mkdirSync(join(c.folder, 'public'))
  writeFileSync(join(c.folder, 'public/version.json'), '{"release":1}')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'Name R1')
  const checked = { commit: git('rev-parse', 'HEAD'), base }
  writeFileSync(join(c.home, '.baag/work.json'), JSON.stringify({ ...memory, checked }))
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.deepEqual(JSON.parse(versionOf(c)), { release: 1, mark: c.state().mark })
})

test('the branch names a release only with a mark that its edition had', { skip }, async (t) => {
  const c = await container(t)
  mkdirSync(join(c.folder, 'public'))
  const s = { folder: c.folder, branch: 'main', manifest: 'public/version.json' }
  const d = {
    release: 1,
    edition: 2,
    mark: 'c',
    sent: { time: 4, mark: 'c' },
    earlier: [
      { edition: 1, time: 1 },
      { edition: 1, time: 2, mark: 'a' },
      { edition: 2, time: 3, mark: 'b' },
    ],
    active: { step: 'waiting' },
  } as Development
  const unmarked = { ...d, mark: undefined, sent: { time: 4 }, earlier: d.earlier!.slice(0, 2) }
  const partly = { ...unmarked, mark: 'c' }
  partly.earlier = [...partly.earlier, { edition: 2, time: 3 }]
  for (const [file, of, names, is] of [
    [{ release: 1, edition: 2, mark: 'c' }, d, { edition: 2, mark: 'c' }, true],
    [{ release: 1, edition: 2, mark: 'b' }, d, { edition: 2, mark: 'b' }, true],
    [{ release: 1, edition: 2, mark: 'x' }, d, undefined, false],
    [{ release: 1, edition: 2, mark: 'a' }, d, undefined, false],
    [{ release: 1, edition: 2, mark: null }, d, undefined, false],
    [{ release: 1, edition: 2 }, d, undefined, false],
    [{ release: 2, edition: 2, mark: 'c' }, d, undefined, false],
    [{ release: 1, mark: 'a' }, d, { edition: 1, mark: 'a' }, false],
    [{ release: 1 }, d, { edition: 1, mark: undefined }, false],
    [{ release: 1, edition: 2 }, unmarked, { edition: 2, mark: undefined }, true],
    [{ release: 1, edition: 2, mark: 'x' }, unmarked, undefined, false],
    [{ release: 1, edition: 2 }, partly, { edition: 2, mark: undefined }, false],
  ] as const) {
    // The names of the test make every commit another one.
    c.commit(c.folder, 'public/version.json', JSON.stringify({ ...file, test: [file, of, is] }))
    const what = JSON.stringify([file, of.mark])
    assert.deepEqual(await sendings(of, s).named('origin/main'), names, what)
    assert.equal(await published(of, s, true), is, what)
  }
})
test('an update of the container keeps the work that was under way', { skip }, async (t) => {
  const c = await container(t)
  const two = plan(
    { number: 1, title: 'One', items: ['step', 'balance'] },
    { number: 2, title: 'Two', items: ['refund', 'screen'] },
  )
  await c.runs(['plan'], [two], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo 1 > one.txt'), accepts()], /Task 1 is accepted/)
  older(c)
  await c.runs(['do'], [builds('test -e one.txt && echo 2 > two.txt'), accepts()], /Next: baag finish/)
  // It has taken over the mark of the same sending.
  assert.ok(c.memory().approval.mark)
  assert.equal(c.memory().approval.mark, c.state().mark)
  older(c)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  older(c)
  assert.match(await c.baag('status'), /Next: nothing/)
  assert.equal(c.memory().approval.release, 1)
  // The owner sends it again after a block, and the text has not changed.
  older(c)
  c.change((q) => {
    const d = q.development![1]
    d.earlier = [d.sent!]
    d.sent = { ...d.sent!, time: d.sent!.time + 1 }
    delete d.active
  })
  assert.match(await c.baag('status'), /Next: baag plan/)
  assert.ok(c.memory().accepted === c.git('rev-parse', 'main') && c.memory().approval)

  // The same number with a text that this memory never saw.
  older(c)
  c.change((q) => (q.candidates.at(-1)!.graph.find((n) => n.id === 'step')!.title = 'Another way'))
  await c.baag('status')
  assert.deepEqual(c.memory().authors, [])
})

test('the container names the mark that its command began with', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  const first = c.memory().approval.mark
  assert.ok(first && first === c.state().mark)
  // Another connection blocks the release, and the owner sends it again while the developer
  // still works.
  const run =
    'touch "$HOME/builds"; for i in {1..400}; do [ -e "$HOME/go" ] && break; sleep 0.05; done; echo 1 > a.txt'
  c.plays([builds(run), accepts()])
  const works = c.baag('do')
  for (let i = 0; !existsSync(join(c.outside, 'builds')); i++) {
    assert.ok(i < 800)
    await new Promise((done) => setTimeout(done, 25))
  }
  c.change((q) => {
    const d = q.development![1]
    d.blocked = { edition: 1, reason: 'Wait', author: 'Other', time: 1 }
    send(q, owner, { release: 1, edition: 1 })
  })
  const second = c.state().mark
  assert.notEqual(second, first)
  writeFileSync(join(c.outside, 'go'), '')
  assert.match(await works, /names another mark than R1/)
  assert.equal(c.memory().approval.mark, first)
  assert.equal(c.state().state, 'development')
  assert.equal(c.state().active, undefined)
  // The next command begins with the new one.
  await c.baag('status')
  assert.equal(c.memory().approval.mark, second)
})

test('the container goes on with a release that has no mark', { skip }, async (t) => {
  const c = await container(t)
  c.change((q) => delete q.development![1].sent!.mark)
  const { attempt } = c.state()
  // Everything that the container reports goes through here.
  const reports: { mark?: string; attempt?: number }[] = []
  const between = createHttp(async (q, r) => {
    let body = ''
    for await (const part of q) body += part
    const said = body && JSON.parse(body).params?.arguments?.report
    if (said) reports.push(said)
    const { authorization = '', accept = '' } = q.headers
    const answer = await fetch(c.origin + q.url, {
      method: q.method,
      headers: { authorization, accept, 'content-type': 'application/json' },
      ...(body && { body }),
    })
    r.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text())
  })
  await new Promise<void>((done) => between.listen(0, '127.0.0.1', done))
  t.after(() => void between.close().closeAllConnections())
  c.settings({ baag: 'http://127.0.0.1:' + (between.address() as { port: number }).port })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  assert.equal(c.memory().approval.mark, undefined)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.ok(attempt && reports.length > 5)
  assert.ok(reports.every((x) => x.attempt === attempt && !('mark' in x)))
})

test('a release that was sent very often is planned, built and published', { skip }, async (t) => {
  const c = await container(t)
  // Every sending stays, so there can be more of them than a call takes arguments.
  const count = 130000
  c.change((q) => {
    const d = q.development![1]
    const { sent } = d
    const first = sent!.time - count
    d.earlier = Array.from({ length: count }, (_, i) => ({
      ...sent!,
      time: first + i,
      mark: 'mark-' + i,
    }))
  })
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  await c.runs(['finish'], [accepts()], /R1 is published/)
  assert.equal(c.state().earlier.length, count)
})

test('an update between two editions keeps the work too', { skip }, async (t) => {
  const c = await container(t)
  await c.runs(['plan'], [whole], /Next: baag do 1/)
  await c.runs(['do'], [builds('echo two > app.txt'), accepts()], /Next: baag finish/)
  const { accepted } = c.memory()
  await c.baag('block', 'No bank')
  c.approve('Cancel by phone')
  // The new edition was opened, and its text is not here yet.
  assert.match(await c.baag('status'), /Next: baag plan/)
  const [first, second] = [1, 2].map((n) => join(c.work, `release-1.${n}.json`))
  assert.ok(existsSync(first) && !existsSync(second))
  for (const broken of [undefined, '', '{"graph": [', '{}']) {
    if (broken !== undefined) writeFileSync(second, broken)
    older(c)
    assert.match(await c.baag('status'), /Next: baag plan/)
    assert.equal(c.memory().accepted, accepted)
    assert.equal(c.memory().approval.edition, 2)
  }
  // Without any text nobody can say what this work belongs to.
  writeFileSync(first, '')
  older(c)
  assert.match(await c.baag('status'), /Next: baag plan/)
  assert.notEqual(c.memory().accepted, accepted)
})
