import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import { type AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { answerOf, keyWorks, reviews, secret } from '../integrations/pi-roam/plugin/review.ts'
import { implement, marksOf } from '../src/development.ts'
import { requestReview } from '../src/spec-review.ts'
import { apply, ref } from '../src/workflow.ts'
import { container, inside, owner, skip } from './pi-roam.ts'

type Asked = {
  instructions: string
  input: string
  model: string
  store: boolean
  stream: boolean
  text: { format: { strict: boolean; schema: { required: string[] } } }
}
const finding = (more = {}) => ({
  level: 'serious',
  kind: 'contradiction',
  title: 'Two rules',
  items: ['refund'],
  quotes: [],
  what: 'Both hold for three hours.',
  leads_to: 'A block.',
  proposal: 'Choose one.',
  ...more,
})
const good = (...findings: object[]) => ({ summary: 'Read it.', findings })
const event = (type: string, response: object) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, response })}\n\n`
const completed = (answer: object) => ({
  status: 'completed',
  output: [
    { type: 'reasoning' },
    { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer) }] },
  ],
})
// Plays SubQ. Each request takes the next answer.
async function subq(t: TestContext) {
  const asked: Asked[] = []
  const plan: ((res: ServerResponse) => void)[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (part) => (body += part))
    req.on('end', () => {
      assert.equal(req.url, '/v1/responses')
      assert.equal(req.headers.authorization, 'Bearer subq-key')
      asked.push(JSON.parse(body))
      const next = plan.shift()
      assert.ok(next, 'Nobody has planned this request')
      next(res)
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/`
  const says = (answer: object) =>
    plan.push((res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(event('response.created', { status: 'in_progress' }))
      res.end(event('response.completed', completed(answer)))
    })
  const refuses = (status: number, error: object, headers = {}) =>
    plan.push((res) => {
      res.writeHead(status, headers)
      res.end(JSON.stringify({ error }))
    })
  return { asked, plan, address, says, refuses }
}
async function setting(t: TestContext) {
  const c = await container(t)
  inside(t, c)
  const model = await subq(t)
  const set = (more = {}) =>
    c.settings({ subq: 'subq-key', reviewer: { address: model.address }, ...more })
  set()
  const send = (note?: string) =>
    c.change((p) => {
      let b = p.branches.at(-1)!
      if (b.state !== 'open') {
        apply(p, { op: 'branch', name: 'Next', base: p.releases.length }, owner)
        b = p.branches.at(-1)!
      }
      const patch = { op: 'patch' as const, item: 'refund', note: 'Edit', branch: ref(b) }
      apply(p, { ...patch, fields: { text: `Refund **in full** ${b.versions.length}` } } as never, owner)
      const at = { branch: b.id, revision: b.versions.length }
      requestReview(p, owner, { op: 'send', ...at, note }, Date.now())
    })
  const last = () => c.project().specReviews!.at(-1)!
  const refs = () =>
    execFileSync('git', ['for-each-ref'], { cwd: c.folder, encoding: 'utf8' }) +
    execFileSync('git', ['status', '--porcelain'], { cwd: c.folder, encoding: 'utf8' })
  const memory = join(c.home, '.baag/review.json')
  const part = (name: string, i = model.asked.length - 1) =>
    model.asked[i].input.split(`# ${name}\n\n`)[1].split(/\n\n# [A-Z]+\n\n/)[0]
  return { ...c, ...model, set, send, last, refs, memory, part }
}

test(
  'a version is read with the code of the implemented release, next to the work on the next one',
  { skip },
  async (t) => {
    const c = await setting(t)
    // Nothing waits, so nobody is asked.
    await reviews()
    assert.equal(c.asked.length, 0)

    // Release 1 is only approved. There is no code to read yet.
    c.send('Look at the refund.')
    c.says(good())
    await reviews()
    assert.equal(c.last().report!.findings.length, 0)
    const [first] = c.asked
    assert.equal(first.model, 'subq-savant-1.5')
    assert.deepEqual([first.store, first.stream, first.text.format.strict], [false, true, true])
    assert.match(first.instructions, /^You read the specification of a product/)
    assert.match(c.part('ABOUT'), /Implemented release: none\nNote of the owner: "Look at the refund\."/)
    assert.equal(c.part('CODE'), 'None')
    assert.match(c.part('CHANGED'), /"refund","change":"changed"/)
    assert.equal(
      c.part('SPECIFICATION').split('\n').length,
      c.project().branches.at(-1)!.versions.at(-1)!.graph.length,
    )

    // The product names release 1. After that the branch gets a release that is not implemented.
    const mark = marksOf(c.project(), 1).at(-1)
    c.commit(c.folder, 'one.txt', 'The first release\n')
    c.commit(c.folder, '.env', 'KEY=1')
    c.commit(c.folder, 'logo.png', 'x')
    c.commit(c.folder, 'odd.dat', 'a\0b')
    c.commit(c.folder, 'large.json', JSON.stringify('x'.repeat(300 * 1024)))
    execFileSync('mkdir', ['-p', join(c.folder, 'public')])
    c.commit(c.folder, 'public/version.json', JSON.stringify({ release: 1, mark }))
    c.commit(c.folder, 'later.txt', 'Not in release 1\n')
    c.commit(c.folder, 'public/version.json', JSON.stringify({ release: 2, mark: 'other' }))
    c.change((p) => assert.ok(implement(p, { release: 1, mark }, Date.now())))
    c.send()
    c.says(
      good(
        finding({ level: 'small', title: 'Small' }),
        finding({
          items: ['refund', 'refund', 'nowhere'],
          quotes: [
            { from: 'refund', text: 'Refund in full' },
            { from: 'refund', text: 'Refund … full' },
            { from: 'one.txt', text: 'The first  release' },
            { from: 'refund', text: 'Never' },
            { from: 'gone.txt', text: 'Never' },
          ],
        }),
        finding({ level: 'odd', title: '', leads_to: '', what: 'x'.repeat(9000) }),
      ),
    )
    const before = c.refs()
    await reviews()
    assert.equal(c.refs(), before)
    const code = c.part('CODE')
    assert.match(code, /=== FILE app\.txt ===\none\n/)
    assert.match(code, /=== FILE one\.txt ===\nThe first release/)
    assert.doesNotMatch(code, /later\.txt|KEY=1|xxxx/)
    const { report, model, counts } = c.last()
    assert.equal(model, 'subq-savant-1.5')
    assert.deepEqual(counts, { serious: 1, medium: 1, small: 1 })
    assert.deepEqual(
      report!.findings.map((f) => f.level),
      ['serious', 'medium', 'small'],
    )
    assert.deepEqual(report!.findings[0].items, ['refund', 'nowhere'])
    assert.deepEqual(
      report!.findings[0].quotes.map((q) => !!q.missing),
      [false, false, false, true, true],
    )
    assert.equal(report!.findings[1].what.length, 6000)
    assert.ok(report!.findings[1].title.length > 0)
    assert.deepEqual(
      report!.unread.map((x) => x.replace(/:.*/, '')),
      ['.env', 'large.json', 'Pictures, lock files and other files that are no text of their own'],
    )
    assert.match(report!.unread[2], /: 2$/)
    // Nothing of it stays but the record of the run.
    assert.ok(!existsSync(c.memory))
  },
)

test(
  'what goes wrong with a review is said once and costs no more than three tries',
  { skip },
  async (t) => {
    const c = await setting(t)
    let now = Date.now()
    const look = () => reviews(() => now)
    c.set({ subq: undefined })
    c.send()
    await look()
    assert.match(c.last().failed!, /no key of SubQ[^]*baag setup/)
    assert.equal(c.asked.length, 0)
    c.set()

    // An address without a slash at the end is the same one, and the key is in no report.
    c.set({ reviewer: { address: c.address.slice(0, -1) } })
    c.send()
    c.refuses(401, { message: 'Wrong key: subq-key', code: 'invalid_api_key' })
    await look()
    assert.match(c.last().failed!, /does not know the key[^]*Wrong key: \*\*\*$/)

    // It has no time. That is no try, and nobody is asked before the time that it has named.
    c.send()
    c.refuses(429, { code: 'rate_limit_exceeded' }, { 'Retry-After': '120' })
    await assert.rejects(look(), /rate_limit/)
    await look()
    assert.equal(c.asked.length, 2)
    now += 121000
    c.plan.push((res) => {
      res.writeHead(200)
      res.write(event('response.created', {}))
      res.destroy()
    })
    await assert.rejects(look())
    now += 60 * 60000
    c.refuses(500, { message: 'Broken' })
    await assert.rejects(look(), /500/)
    now += 60 * 60000
    c.plan.push((res) => res.end(event('response.completed', completed({ other: 1 }))))
    await assert.rejects(look(), /no report/)
    assert.equal(c.last().failed, undefined)
    now += 60 * 60000
    await look()
    assert.match(c.last().failed!, /broke off 3 times\. The answer of the model is no report/)
    assert.equal(c.asked.length, 5)

    c.send()
    c.plan.push((res) =>
      res.end(
        event('response.incomplete', {
          status: 'incomplete',
          incomplete_details: { reason: 'max_output_tokens' },
        }),
      ),
    )
    await look()
    assert.match(c.last().failed!, /did not finish[^]*max_output_tokens/)

    // BAAG is away when the end comes. The model is not asked again for that.
    c.send()
    const asked = c.asked.length
    let away: { mock: { restore: () => void } }
    c.plan.push((res) => {
      away = t.mock.method(globalThis, 'fetch', () => Promise.reject(Error('Away')))
      res.end(
        event('response.incomplete', { incomplete_details: { reason: 'content' }, status: 'incomplete' }),
      )
    })
    await assert.rejects(look())
    await assert.rejects(look())
    assert.equal(c.last().failed, undefined)
    away!.mock.restore()
    await look()
    assert.match(c.last().failed!, /did not finish[^]*content/)
    assert.equal(c.asked.length, asked + 1)
  },
)

test('a report survives an interruption, and one that nobody wants is not sent', { skip }, async (t) => {
  const c = await setting(t)
  c.send()
  const review = c.last().id
  // The container ended after the answer came and before BAAG had it.
  const report = { model: 'm', summary: 'Kept', findings: [], unread: [] }
  mkdirSync(dirname(c.memory), { recursive: true })
  writeFileSync(c.memory, JSON.stringify({ review, tries: 1, report }))
  await reviews()
  assert.equal(c.last().report!.summary, 'Kept')
  assert.equal(c.asked.length, 0)

  // The owner withdraws it while the model reads.
  c.send()
  c.plan.push((res) => {
    c.change((p) => requestReview(p, owner, { op: 'withdraw', review: c.last().id }, Date.now()))
    res.end(event('response.completed', completed(good(finding()))))
  })
  await reviews()
  assert.ok(c.last().withdrawn && !c.last().report)
  await reviews()
  assert.ok(!existsSync(c.memory))

  // What BAAG does not take is a failed review with the reason.
  process.env.BAAG_BLOCKED_OUTPUT = 'very-secret'
  t.after(() => delete process.env.BAAG_BLOCKED_OUTPUT)
  c.send()
  c.says(good(finding({ what: 'very-secret' })))
  await reviews()
  assert.match(c.last().failed!, /contains a secret/)
})

test('a report that is refused on its way ends the review with a reason', { skip }, async (t) => {
  const c = await setting(t)
  const real = globalThis.fetch
  // Something in front of BAAG dislikes some words and lets the rest through.
  const wall = (words: RegExp) =>
    t.mock.method(globalThis, 'fetch', (url: string, init?: RequestInit) =>
      words.test(String(init?.body))
        ? Promise.resolve(new Response('Forbidden', { status: 403 }))
        : real(url, init),
    )
  let front = wall(/"op":"report"/)
  c.send()
  c.says(good(finding()))
  for (let i = 0; i < 5; i++) await assert.rejects(reviews(), /403/)
  assert.ok(!c.last().ended)
  await reviews()
  assert.match(c.last().failed!, /403: Forbidden/)
  assert.equal(c.asked.length, 1)
  front.mock.restore()

  // Also the reason can have words that BAAG does not take.
  process.env.BAAG_BLOCKED_OUTPUT = 'very-secret'
  t.after(() => delete process.env.BAAG_BLOCKED_OUTPUT)
  c.send()
  c.refuses(400, { message: 'No very-secret here' })
  await reviews()
  assert.match(c.last().failed!, /did not take the reason/)
  assert.ok(!existsSync(c.memory))

  // An answer without its main part is no answer, so nothing is thrown away.
  c.send()
  mkdirSync(dirname(c.memory), { recursive: true })
  const kept = { review: c.last().id, tries: 1, report: { model: 'm', summary: 'Kept', findings: [] } }
  writeFileSync(c.memory, JSON.stringify(kept))
  const empty = { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '{}' }] } }
  front = t.mock.method(globalThis, 'fetch', () => Promise.resolve(Response.json(empty)))
  await assert.rejects(reviews(), /not complete/)
  front.mock.restore()
  await reviews()
  assert.equal(c.last().report!.summary, 'Kept')
})

test('code that does not fit is named, and the version always goes as a whole', { skip }, async (t) => {
  const c = await setting(t)
  const mark = marksOf(c.project(), 1).at(-1)
  for (const n of [1, 2, 3])
    writeFileSync(join(c.folder, `part${n}.js`), `// ${n}\n` + 'x'.repeat(n * 2.9 * 2 ** 20))
  c.commit(c.folder, 'version.json', JSON.stringify({ release: 1, mark }))
  c.set({ manifest: 'version.json' })
  c.change((p) => implement(p, { release: 1, mark }, Date.now()))
  c.send()
  c.refuses(400, { message: 'The input has too many tokens' })
  c.says(good())
  await reviews()
  assert.equal(c.part('SPECIFICATION', 0), c.part('SPECIFICATION', 1))
  assert.match(c.part('ABOUT', 0), /- part3\.js: did not fit/)
  assert.doesNotMatch(c.part('ABOUT', 0), /part[12]\.js/)
  assert.deepEqual(c.last().report!.unread, ['part2.js: did not fit', 'part3.js: did not fit'])
  // Even without any code it does not fit.
  c.send()
  for (let i = 0; i < 12; i++) c.refuses(400, { message: 'The input has too many tokens' })
  await reviews()
  assert.match(c.last().failed!, /version alone is too long/)
})

test('the release of the product can be found nowhere, and the report says so', { skip }, async (t) => {
  const c = await setting(t)
  const mark = marksOf(c.project(), 1).at(-1)
  c.change((p) => implement(p, { release: 1, mark }, Date.now()))
  c.send()
  c.says(good())
  await reviews()
  assert.match(c.part('CODE'), /app\.txt/)
  assert.match(c.last().report!.unread[0], /commit of R1 was not found/)
})

test('an earlier BAAG has no reviews, and that is no trouble', { skip }, async (t) => {
  const c = await setting(t)
  let asked = 0
  const server = createServer((_, res) => {
    asked++
    res.setHeader('Content-Type', 'application/json')
    const content = [{ type: 'text', text: 'MCP error -32602: Tool review_request not found' }]
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { isError: true, content } }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  c.set({ baag: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })
  const now = Date.now() + 3 * 60 * 60000
  await reviews(() => now)
  await reviews(() => now + 60000)
  assert.equal(asked, 1)
  await reviews(() => now + 11 * 60000)
  assert.equal(asked, 2)
  assert.equal(
    await keyWorks({ model: 'm', effort: 'low', address: 'http://127.0.0.1:1/' }, 'x'),
    undefined,
  )
})

test('a file that by its name holds keys goes to no model', () => {
  const keys =
    '.env .env.local .env.production .env.production.local .env.prod.old .env.js .env-prod .flaskenv ' +
    '.dev.vars prod.env config/production.env app.env.local .envrc .npmrc .pypirc .htpasswd .pgpass ' +
    '.s3cfg .aws/credentials .docker/config.json kube/config kubeconfig.yaml credentials.json ' +
    'config/credentials.yml.enc config/secrets.yml config/secrets/prod.json secrets/db_password.txt ' +
    'secrets.prod.yaml appSecrets.json k8s/app-secret.yaml service-account-prod.json ' +
    'serviceAccountKey.json shop-firebase-adminsdk-1.json client_secret_1.json passwords.txt id_rsa ' +
    'id_rsa_deploy id_ed25519_prod deploy_key tls/server.key cert.pem keystore.properties ' +
    'terraform.tfstate terraform.tfstate.backup terraform.tfstate.1700000000.backup prod.tfvars ' +
    'prod.auto.tfvars.json credentials/prod.json .envs/.production/.postgres .env/production ' +
    'env.production .env.dist.local server.key.bak server.pem.old .npmrc.bak _netrc gcp-key.json ' +
    'private_key.txt rootkey.csv prod_accessKeys.csv auth.json token.json .config/gh/hosts.yml ' +
    'group_vars/all/vault.yml passphrase.txt key.properties client.ovpn krb5.keytab .aws/setup.py ' +
    '.secrets .secret .credentials .password .passwd .passwd-s3fs .vault_password .vault-password ' +
    '.kubeconfig .api_key .deploy_key .secret_key_base .htpasswd-prod config/prod.secret.exs ' +
    'Secrets.xcconfig ios/Secrets.plist admin.kubeconfig release.keystore.b64 deploy_key.rsa ' +
    'service-account.json.b64 secrets.tfbackend secrets.jsonc web.secrets.config secrets.yml~ ' +
    'secrets.yml.save credentials.json.orig secrets.yml.j2 secrets.yaml.tpl secrets/env.sh ' +
    'secrets/db.sql secrets/prod.asc secrets/token.b64 secrets/tls.crt .secrets/a.prv secrets.sh ' +
    'passwords.sql .keys config/app.secret api_key.sh deploy_key~ config/secrets.exs kubeconfig.tpl ' +
    'locales/en/service-account.json .passwd.sh creds.json aws-creds.json creds.yml .creds db.creds ' +
    'token.txt .token access_token api_token auth_token.txt github_token npm_token google-key.json ' +
    'gcloud-service-key.json aws_key.txt aws-keys.csv openai_key.txt encryption_key master_key ' +
    'ssh_key sshkey keyfile.json github_rsa deploy_id_ed25519 ssh_host_ed25519_key secrets.prod.sh ' +
    '.secrets.local.sh prod-secrets.sh aws-credentials.sh prod.env.sh env.prod.sh ' +
    'users_passwords.sql credentials_dump.sql arduino_secrets.h secrets.h wifi_credentials.h ' +
    'terraform.tfvars.prod server.key.new server.key_old server.pem.2024-01-01 passwords.md ' +
    'secrets.md keys/prod.json .keys/github creds/prod.json passwords/prod.yml vault/prod.yml ' +
    'k8s-secrets/prod.yml .gcp/sa.json .azure/accessTokens.json .docker/config.json.bak ' +
    'auth.json.bak prod.npmrc pip.conf .boto .databrickscfg .terraformrc .m2/settings.xml ' +
    'kaggle.json rclone.conf .vscode/sftp.json wg0.conf dev.vars .mylogin.cnf ' +
    '.aws/credentials.sample .ssh/id_rsa.template gcpkey.json saKey.json awsKey.json masterKey.txt ' +
    'awscreds.json secrets/set-env.sh .secrets/load-env.sh secrets/01-init.sql deploy_key.sh'
  for (const path of keys.split(' ')) assert.ok(secret(path), path)
  const code =
    '.env.example .env.sample prod.env.template secrets.example.yml src/env.ts src/app.env.ts ' +
    'src/secret.ts src/secrets/index.ts src/credentials.py docs/secrets.md web/password.tsx ' +
    '.docker/Dockerfile keys.ts tokens.json package.json k8s/deployment.yaml environment.yml ' +
    'migrations/20260101_add_password_reset.sql infra/secrets.tf modules/secrets/main.tf ' +
    'lib/password_reset.ex password_field.dart src/password.c src/keystore.h credential.cpp ' +
    'forgot-password.hbs reset_password.html.erb rotate-secrets.sh turkeys.json monkeys.yml ' +
    'keyboard.json Makefile src/tokens.json locales/en/auth.json lang/de/passwords.json ' +
    'packages/credentials/package.json packages/credentials/Dockerfile icons/password.svg ' +
    'login_password.feature i18n/keys.json env.d.ts ' +
    'test/password_test.exs contracts/Vault.sol credentials/go.mod src/sort.key.ts design-tokens.json ' +
    '.github/workflows/rotate-secrets.yml locales/en/reset-password.json messages/en/auth.json ' +
    'config/locales/devise.passwords.en.yml views/password_reset.haml src/keys/order.ts ' +
    'db/migrations/user_credentials.sql scripts/generate-keys.sh tokenizer.json monkey.yml ' +
    'src/creds/index.go nginx.conf sftp.ts src/boto_utils.py write-npmrc.ts ' +
    'app/views/devise/passwords/edit.html.erb'
  for (const path of code.split(' ')) assert.ok(!secret(path), path)
})

test('SubQ is asked whether it knows the key', async (t) => {
  const { address, says, refuses } = await subq(t)
  const reviewer = { model: 'm', effort: 'low' as const, address }
  says({})
  assert.equal(await keyWorks(reviewer, 'subq-key'), true)
  refuses(401, { code: 'invalid_api_key' })
  assert.equal(await keyWorks(reviewer, 'subq-key'), false)
  refuses(429, { code: 'rate_limit_exceeded' })
  assert.equal(await keyWorks(reviewer, 'subq-key'), undefined)
})

test('the answer is what the last event says', () => {
  const text = 'data: nothing\n\n' + event('response.completed', { status: 'completed' })
  assert.equal(answerOf(text)?.status, 'completed')
  assert.equal(answerOf(event('response.created', {})), undefined)
})
