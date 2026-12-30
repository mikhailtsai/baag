// Reads a version of the specification that the owner has sent for a review, and says what is
// wrong in it. The keeper does this next to the work on a release: it changes nothing in the clone,
// and the work gets nothing from it. The model gets one text and gives one answer.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import { Baag, branchOf, read, Refused, type Settings, settings, stateFile, write } from './baag.ts'
import { RunRecord } from './programs.ts'

const execute = promisify(execFile)
const minute = 60000
const levels = ['serious', 'medium', 'small'] as const
type Item = { id: string; kind: string; title: string; text: string }
export type Version = {
  project: { id: string; name: string; language: string }
  request: { review: string; name: string; note?: string }
  implemented: {
    release: number
    edition: number
    name: string
    marks: string[]
    commit?: string
  } | null
  base: string | null
  changed: { id: string; change: string; title: string }[]
  unbuilt: { id: string; change: string }[]
  gaps: object[]
  graph: Item[]
}
type Finding = {
  level: string
  kind: string
  title: string
  items: string[]
  quotes: { from: string; text: string }[]
  what: string
  leads_to: string
  proposal: string
}
type Answer = { summary: string; findings: Finding[] }
const strings = { type: 'string' }
const object = (properties: object) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
})
export const schema = object({
  summary: strings,
  findings: {
    type: 'array',
    items: object({
      level: { type: 'string', enum: levels },
      kind: {
        type: 'string',
        enum: [
          'contradiction',
          'exception',
          'earlier_data',
          'inside',
          'unclear',
          'structure',
          'forgotten',
          'code',
        ],
      },
      title: strings,
      items: { type: 'array', items: strings },
      quotes: { type: 'array', items: object({ from: strings, text: strings }) },
      what: strings,
      leads_to: strings,
      proposal: strings,
    }),
  },
})

// What the owner reads as the reason, in the language of the project.
class Failed extends Error {}
// The model has no time now. This is no attempt.
class Later extends Error {
  readonly until: number
  constructor(message: string, until: number) {
    super(message)
    this.until = until
  }
}
type Say = (en: string, ru: string) => string
const sayer =
  (language: string): Say =>
  (en, ru) =>
    language === 'ru' ? ru : en

// The code, read from the history of the clone. No file of it is written anywhere.
export type Code = { files: { path: string; text: string }[]; unread: string[] }
const pictures =
  /\.(png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|pdf|woff2?|ttf|otf|eot|mp[34]|m4a|wav|ogg|webm|mov|zip|gz|tgz|bz2|xz|7z|jar|wasm|so|dylib|dll|exe|bin|sqlite|db|glb|psd|sketch)$/i
const generated =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|go\.sum|Podfile\.lock)$|\.min\.(js|css)$|\.map$/
// A key does not belong into Git at all, and it goes to no model from here. Only the name decides,
// so this holds back what is known for keys and cannot find one inside of other files. The report
// names what stays out, and nobody is told of a key that went out: in doubt a file stays out.
const always = [
  // Everything in these folders.
  /(^|\/)\.(aws|ssh|gnupg|kube|gcp|azure|envs?)\//i,
  /^id_(rsa|dsa|ecdsa|ed25519)/i,
]
const known = [
  // Every name that begins like this, such as `.env.production.local`, `.env.js` or `.env-prod`.
  /^(\.(env|envrc|flaskenv)|\.?(dev|prod)\.vars)([.~_-].*)?$/i,
  /^[\w-]*[._]?(npmrc|yarnrc\.yml|netrc|pypirc|htpasswd|pgpass|my\.cnf|mylogin\.cnf|s3cfg|dockercfg|dockerconfigjson|git-credentials|vault_pass|vault-token|boto|databrickscfg|terraformrc|ftpconfig)([.~_-].*)?$/i,
  /^(docker-?config|kaggle|s?ftp(-config)?)\.json|^(pip|rclone|wg\d+|admin)\.conf|^k3s\.ya?ml|\.publishsettings$/i,
  /(^|\/)(\.docker\/config\.json|\.?kube\/config|gh\/hosts\.yml|\.m2\/settings\.xml)([.~_-][^/]*)?$/i,
]
const formats =
  /\.(pem|key|p8|p12|pfx|jks|jceks|keystore|kdbx|ppk|gpg|keytab|ovpn|tfvars|tfstate)([.~_-].*)?$/i
// These words speak of a key. A source, a migration or a page with such a name is what a review is
// about, so it is read.
const words =
  /secret|credential|passw(or)?d|passphrase|service[_-]?account|adminsdk|kubeconfig|keystore|vault|(^|[._-])(creds?|keys?|keyfile|token|rsa|ed25519)([._~-]|$)|(deploy|api|access|private|root|ssh|auth|refresh|bot|github|npm|gcp|sa|aws|google|firebase|service|encryption|master|signing|openai|stripe)[_-]?(keys?|tokens?|creds)([._~-]|$)|^env\.|\.env(\.|$)|^auth\.json/i
const keyFolders = /(^|\/)\.?([\w.]+-)?(secrets?|credentials?|creds|keys|passwords?|vault)\//i
const source =
  /\.([cm]?[jt]sx?|pyi?|pyx|rb|go|java|kts?|rs|php|cs|swift|scala|dart|lua|ex|erl|clj|hs|fs|pl|groovy|zig|nim|sol|vy|c|h|cc|cpp|cxx|hpp|mm?|vue|svelte|astro|mdx?|rst|adoc|html?|s?css|sass|less|proto|thrift|xsd|graphqls?|gql|prisma|feature|snap|svg|xib|storyboard|strings|po|tf|bicep)$|_test\.exs$/i
// Except where such a name usually means the values: a header for a board, or a list of passwords.
const list =
  /(^|[_-])(secrets?|credentials?|creds)\.(h|hpp|dart|lua)$|^(passwords?|credentials?|creds|secrets?)\.(mdx?|html?|rst|adoc)$/i
// A script can set the values itself. One that does something with them, or a migration, is read.
const script = /\.(sql|sh|bash|zsh|ps1)$/i
const does =
  /^(V?\d|(add|alter|backup|change|check|clean|clear|copy|create|decrypt|delete|disable|drop|enable|encrypt|ensure|export|fetch|find|fix|gen|generate|get|import|init|inject|install|list|load|make|migrate|move|print|pull|push|read|remove|rename|renew|reset|restore|revoke|rotate|run|scan|seal|set|setup|show|store|sync|test|unseal|update|upload|validate|verify|write)[_.-])/i
const view =
  /\.(hbs|erb|ejs|pug|twig|liquid|haml|slim|mustache|njk|jinja2?|j2|tmpl|tpl|cshtml|razor|jsp|ftl)$/i
// A template of settings, or one with no other name than the word.
const values =
  /\.(ya?ml|json|toml|ini|env|properties|conf|cfg|xml)\.\w+$|^\.?(secrets?|credentials?|creds|passwords?|passwd|vault|kubeconfig|service[_-]?account|([a-z]+[_-]?)?keys?)\.\w+$/i
const plain =
  /^((package|composer|tsconfig)\.json|go\.mod|build\.gradle|\.gitignore|\.gitkeep|Dockerfile|Makefile|README|LICENSE)$/i
// The words of a page about a sign-in, and a workflow, which only names its keys.
const texts =
  /(^|\/)(locales?|i18n|l10n|lang|messages|translations)\/(.*\/)?(auth|token|keys?|[\w.-]*password[\w.-]*)\.(json|ya?ml)$|(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i
export const secret = (path: string) => {
  const name = path.slice(path.lastIndexOf('/') + 1)
  if (always.some((s) => s.test(name) || s.test(path))) return true
  // Such a file shows only which keys there are.
  if (
    /[._-](example|sample|template|dist)(\.(ya?ml|json|toml|ini|txt|env|properties|php|js))?$/i.test(name)
  )
    return false
  if (/^\.env/i.test(name)) return true
  if (!source.test(name) && [...known, formats].some((s) => s.test(name) || s.test(path))) return true
  const folder = keyFolders.test(path)
  if (!folder && !words.test(name)) return false
  if (plain.test(name) || texts.test(path)) return false
  if (list.test(name)) return !/(^|\/)docs?\//i.test(path)
  if (source.test(name)) return false
  if (script.test(name)) return !/(^|\/)migrations?\//i.test(path) && (folder || !does.test(name))
  return !view.test(name) || values.test(name) || (folder && !/(^|\/)(views|templates)\//i.test(path))
}
const data = new Set(
  '.json .jsonl .ndjson .csv .tsv .xml .svg .txt .snap .sql .yaml .yml .lock .html'.split(' '),
)
const largest = 200 * 1024
export async function codeOf(
  s: Pick<Settings, 'folder' | 'spec'>,
  commit: string,
  room: number,
  say: Say,
): Promise<Code> {
  const git = async (args: string[], input?: string) => {
    const running = execute('git', args, {
      cwd: s.folder,
      encoding: 'buffer',
      maxBuffer: 256 * 2 ** 20,
      timeout: 5 * minute,
    })
    running.child.stdin?.on('error', () => {})
    running.child.stdin?.end(input ?? '')
    return (await running).stdout
  }
  const listed = (await git(['ls-tree', '-r', '-l', '-z', '--full-tree', commit]))
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [about, path] = [line.slice(0, line.indexOf('\t')), line.slice(line.indexOf('\t') + 1)]
      const [mode, , id, size] = about.split(/ +/)
      return { mode, id, size: Number(size) || 0, path }
    })
  const unread: string[] = []
  let other = 0
  const copies = s.spec && s.spec.replace(/^\.?\/+|\/+$/g, '') + '/'
  const texts = listed.filter(({ mode, path, size }) => {
    if (mode === '160000')
      unread.push(path + ': ' + say('a repository of its own', 'отдельный репозиторий'))
    else if (secret(path)) unread.push(path + ': ' + say('can hold a key', 'может содержать ключ'))
    else if (copies && path.startsWith(copies)) return false
    else if (!mode.startsWith('100') || pictures.test(path) || generated.test(path)) other++
    else if (data.has(extname(path).toLowerCase()) && size > largest)
      unread.push(path + ': ' + say('long data', 'длинные данные'))
    else return true
    return false
  })
  if (copies && listed.some(({ path }) => path.startsWith(copies)))
    unread.push(copies + ': ' + say('copies of approved releases', 'копии утверждённых релизов'))
  // Code first and short files first, so that as many as possible fit.
  const order = texts.toSorted(
    (a, b) =>
      Number(data.has(extname(a.path).toLowerCase())) - Number(data.has(extname(b.path).toLowerCase())) ||
      a.size - b.size,
  )
  let left = room
  const chosen = new Set<(typeof order)[number]>()
  for (const file of order)
    if (file.size + 100 <= left) {
      left -= file.size + 100
      chosen.add(file)
    } else unread.push(file.path + ': ' + say('did not fit', 'не поместился'))
  const all = texts.filter((t) => chosen.has(t))
  const files: Code['files'] = []
  if (all.length) {
    const out = await git(['cat-file', '--batch'], all.map(({ id }) => id + '\n').join(''))
    let at = 0
    for (const { path } of all) {
      const end = out.indexOf(10, at)
      const size = Number(out.subarray(at, end).toString().split(' ')[2])
      if (!Number.isInteger(size)) throw Error('Git did not give ' + path)
      const body = out.subarray(end + 1, end + 1 + size)
      at = end + 1 + size + 1
      if (body.includes(0)) other++
      else files.push({ path, text: body.toString('utf8') })
    }
  }
  if (other)
    unread.push(
      say(
        'Pictures, lock files and other files that are no text of their own',
        'Картинки, файлы блокировок и другие нетекстовые файлы',
      ) +
        ': ' +
        other,
    )
  return { files, unread }
}
// The newest commit of the branch that names the implemented release. Without one it is the branch
// as it is, and the report says so. No name in the clone changes, because the work on a release can
// ask Git at the same moment.
export async function commitOf(
  s: Pick<Settings, 'folder' | 'branch' | 'manifest'>,
  is: NonNullable<Version['implemented']>,
): Promise<{ commit: string; exact: boolean }> {
  const git = async (...args: string[]) =>
    (await execute('git', args, { cwd: s.folder, timeout: 2 * minute, maxBuffer: 64 * 2 ** 20 })).stdout
  const known = (commit: string) =>
    git('rev-parse', '--verify', '--quiet', commit + '^{commit}').then(
      (out) => out.trim(),
      () => undefined,
    )
  const names = async (commit: string) => {
    try {
      const { release, edition = 1, mark } = JSON.parse(await git('show', `${commit}:${s.manifest}`))
      return (
        release === is.release &&
        edition === is.edition &&
        (mark === undefined ? !is.marks.length : is.marks.includes(mark))
      )
    } catch {
      return false
    }
  }
  const quiet = [
    '--quiet',
    '--no-tags',
    '--no-write-fetch-head',
    '--no-auto-gc',
    '--no-recurse-submodules',
    '--refmap=',
  ]
  const theirs = 'refs/heads/' + s.branch
  const head =
    (await git('ls-remote', '--exit-code', 'origin', theirs)
      .then(async (out) => {
        await git('fetch', ...quiet, 'origin', theirs)
        return known(out.split('\t')[0])
      })
      // Without an answer the clone still has what the container has published.
      .catch(() => undefined)) ?? (await known(branchOf(s)))
  if (!head) throw Error('The clone has no branch ' + s.branch)
  // What the product itself says that it was built from.
  const own = is.commit && (await known(is.commit))
  if (own) return { commit: own, exact: true }
  if (await names(head)) return { commit: head, exact: true }
  const changes = (await git('log', '--format=%H', '-n', '500', head, '--', s.manifest)).split('\n')
  for (const commit of changes.filter(Boolean)) if (await names(commit)) return { commit, exact: true }
  return { commit: head, exact: false }
}

// Everything that the model gets, except for the task itself.
export function textOf(v: Version, code: Code, about: string[]) {
  const { project, request, implemented, base } = v
  const lines = (list: object[]) => list.map((x) => JSON.stringify(x)).join('\n') || 'None'
  return [
    '# ABOUT',
    [
      'Project: ' + project.name,
      'Language of the answer: ' + (project.language === 'ru' ? 'Russian' : 'English'),
      'Version: ' + request.name,
      'It is based on: ' + (base ?? 'nothing, this is the first version'),
      'Implemented release: ' + (implemented?.name ?? 'none'),
      'Note of the owner: ' + (request.note ? JSON.stringify(request.note) : 'none'),
      ...about,
      ...(code.unread.length ? ['Not in CODE:', ...code.unread.map((x) => '- ' + x)] : []),
    ].join('\n'),
    '# CHANGED',
    'New, changed or removed in this version, compared with what it is based on:\n' + lines(v.changed),
    'Approved earlier and not in the code yet. It is no finding that the code lacks them:\n' +
      lines(v.unbuilt),
    '# GAPS',
    lines(v.gaps),
    '# SPECIFICATION',
    lines(v.graph),
    '# CODE',
    code.files.map(({ path, text }) => `=== FILE ${path} ===\n${text}`).join('\n') || 'None',
  ].join('\n\n')
}

const flat = (text: string) =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`\\]/g, '')
    .replace(/[“”«»„]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
const wordsOf = (value: unknown): string[] =>
  typeof value === 'string'
    ? [value]
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(wordsOf)
      : value === undefined || value === null
        ? []
        : [String(value)]
const maxBytes = 500 * 1024
// The answer in the form that Baag takes. No finding is left out because something in it is wrong.
// Words that are not where they should be are marked.
export function reportOf(answer: Answer, v: Version, code: Code, model: string, unread: string[]) {
  const cut = (text: unknown, max: number, otherwise = '') => {
    const t = String(text ?? '').trim() || otherwise
    return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t
  }
  const items = new Map(v.graph.map((n) => [n.id, n]))
  const files = new Map(code.files.map((f) => [f.path, f.text]))
  const known = new Map<string, string>()
  const has = (from: string, text: string) => {
    const source = items.get(from) ?? files.get(from)
    if (source === undefined) return false
    if (!known.has(from)) known.set(from, flat(wordsOf(source).join('\n')))
    // Three dots leave something out.
    return text
      .split(/…|\.\.\./)
      .map(flat)
      .every((part) => known.get(from)!.includes(part))
  }
  const rank = (f: { level: string }) => levels.indexOf(f.level as (typeof levels)[number])
  const findings = answer.findings
    .map((f) => {
      const title = cut(f.title, 300, cut(f.what, 300, '—'))
      const leadsTo = cut(f.leads_to, 6000)
      const proposal = cut(f.proposal, 6000)
      return {
        level: rank(f) < 0 ? 'medium' : f.level,
        ...(f.kind && { kind: cut(f.kind, 90) }),
        title,
        items: [...new Set((f.items ?? []).map((i) => cut(i, 160)).filter(Boolean))].slice(0, 60),
        quotes: (f.quotes ?? [])
          .filter((q) => q?.text?.trim())
          .slice(0, 30)
          .map((q) => ({
            from: cut(q.from, 800, '?'),
            text: cut(q.text, 4000),
            ...(!has(String(q.from ?? '').trim(), q.text) && { missing: true }),
          })),
        what: cut(f.what, 6000, title),
        ...(leadsTo && { leadsTo }),
        ...(proposal && { proposal }),
      }
    })
    // Baag shows them in this order, and what does not fit is at the end.
    .sort((a, b) => rank(a) - rank(b))
  const names = unread.map((x) => cut(x, 800)).filter(Boolean)
  const rest = names.length - 200
  const report = {
    model,
    summary: cut(answer.summary, 6000, '—'),
    findings: findings.slice(0, 200),
    unread: rest > 0 ? [...names.slice(0, 199), `+ ${rest + 1}`] : names,
  }
  while (report.findings.length && Buffer.byteLength(JSON.stringify(report)) > maxBytes)
    report.findings.pop()
  const more = findings.length - report.findings.length
  return { ...report, ...(more && { more }) }
}

// With and without a slash at the end of the address.
const urlOf = (address: string) => new URL('responses', address.replace(/\/*$/, '/'))
type Reply = { status: number; headers: Record<string, unknown>; text: string }
// Not `fetch`: it gives up if nothing comes for five minutes, and the model can think for longer.
function post(url: URL, key: string, body: string, signal: AbortSignal, record: RunRecord) {
  // A server can repeat the key in its error, and that becomes the reason that everybody reads.
  const hidden = (text: string) => text.replaceAll(key, '***')
  return new Promise<Reply>((done, fail) => {
    const ask = url.protocol === 'http:' ? http : https
    const req = ask(
      url,
      {
        method: 'POST',
        signal,
        headers: {
          Authorization: 'Bearer ' + key,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (part: string) => {
          text += part
          record.write(hidden(part), res)
          if (text.length > 64 * 2 ** 20) req.destroy(Error('The answer has no end'))
        })
        res.on('error', fail)
        res.on('end', () =>
          done({ status: res.statusCode ?? 0, headers: res.headers, text: hidden(text) }),
        )
      },
    )
    req.on('error', fail)
    req.end(body)
  })
}
// Whether SubQ takes the key. The shortest request there is, because the list of models needs none.
export async function keyWorks({ address, model }: Settings['reviewer'], key: string) {
  try {
    const { status } = await fetch(urlOf(address), {
      method: 'POST',
      signal: AbortSignal.timeout(60000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input: 'Say yes.',
        reasoning: { effort: 'low' },
        max_output_tokens: 16,
        store: false,
      }),
    })
    return status === 401 ? false : status === 200 || undefined
  } catch {
    return
  }
}
type Response = {
  status?: string
  error?: { message?: string; code?: string } | null
  incomplete_details?: { reason?: string } | null
  output?: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[]
}
// The last event has the whole answer.
export function answerOf(text: string): Response | undefined {
  let last: Response | undefined
  for (const block of text.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/).filter((l) => l.startsWith('data:'))
    try {
      const event = JSON.parse(lines.map((l) => l.slice(5)).join('\n'))
      if (/^response\.(completed|incomplete|failed)$/.test(event.type)) last = event.response
    } catch {
      // An event that is no JSON says nothing.
    }
  }
  return last
}
class TooLong extends Error {}
async function askModel(
  s: Settings,
  instructions: string,
  input: string,
  say: Say,
  signal: AbortSignal,
  record: RunRecord,
): Promise<Answer> {
  const { model, effort, address } = s.reviewer
  const body = JSON.stringify({
    model,
    instructions,
    input,
    reasoning: { effort },
    text: { format: { type: 'json_schema', name: 'review', strict: true, schema } },
    // Nothing of it stays at the provider for a next question.
    store: false,
    stream: true,
  })
  const r = await post(urlOf(address), s.subq!, body, signal, record)
  if (r.status !== 200) {
    let error: { message?: string; code?: string } = {}
    try {
      error = JSON.parse(r.text).error ?? {}
    } catch {}
    const words = `${r.status} ${error.code ?? ''} ${(error.message ?? r.text).slice(0, 500)}`.trim()
    if (r.status === 429 && error.code !== 'insufficient_credits') {
      const after = Number(r.headers['retry-after'])
      const wait = after > 0 ? Math.min(after * 1000, 60 * minute) : 5 * minute
      throw new Later(words, Date.now() + wait)
    }
    if (r.status === 413 || (r.status === 400 && /token|context|too (long|large)|length/i.test(words)))
      throw new TooLong(words)
    if (r.status < 500)
      throw new Failed(
        (r.status === 401
          ? say(
              'SubQ does not know the key of the container. Set it with baag setup.',
              'SubQ не принимает ключ контейнера. Задайте его через baag setup.',
            )
          : say('SubQ has refused the request.', 'SubQ отклонил запрос.')) +
          ' ' +
          words,
      )
    throw Error('SubQ answered ' + words)
  }
  const response = answerOf(r.text)
  if (!response) throw Error('The answer of SubQ broke off')
  if (response.status === 'incomplete')
    throw new Failed(
      say('The model did not finish its report: ', 'Модель не закончила отчёт: ') +
        (response.incomplete_details?.reason ?? '?'),
    )
  if (response.status !== 'completed')
    throw Error('SubQ has failed: ' + (response.error?.message ?? response.status))
  const parts = response.output?.findLast((o) => o.type === 'message')?.content ?? []
  const refusal = parts.find((p) => p.type === 'refusal')?.refusal
  if (refusal) throw new Failed(say('The model has refused: ', 'Модель отказалась: ') + refusal)
  const text = parts.map((p) => (p.type === 'output_text' ? (p.text ?? '') : '')).join('')
  try {
    const answer = JSON.parse(text) as Answer
    if (typeof answer.summary === 'string' && Array.isArray(answer.findings)) return answer
  } catch {}
  throw Error('The answer of the model is no report')
}

// One request takes up to 25 MiB and 4 million tokens with the answer. Code has at least three
// bytes for a token, and as text in JSON it becomes longer.
const largestText = 20 * 2 ** 20
const largestCode = 9 * 2 ** 20
async function review(s: Settings, v: Version, signal: AbortSignal) {
  const say = sayer(v.project.language)
  const about: string[] = []
  const notes: string[] = []
  let at: string | undefined
  if (v.implemented) {
    const { commit, exact } = await commitOf(s, v.implemented)
    at = commit
    if (!exact) {
      about.push(
        `The commit of ${v.implemented.name} was not found, so CODE is the branch as it is now. It can have more than that release.`,
      )
      notes.push(
        say(
          `The commit of ${v.implemented.name} was not found, so the present code of ${s.branch} was read`,
          `Коммит ${v.implemented.name} не найден, поэтому прочитан нынешний код ветки ${s.branch}`,
        ),
      )
    }
  } else about.push('No release is implemented yet, so there is no code to read.')
  const instructions = readFileSync(join(import.meta.dirname, 'roles/reviewer.md'), 'utf8')
  const bare = Buffer.byteLength(textOf(v, { files: [], unread: [] }, about))
  const tooLong = say(
    'The version alone is too long for one request to the model.',
    'Версия сама по себе слишком длинная для одного запроса к модели.',
  )
  if (bare > largestText) throw new Failed(tooLong)
  const record = new RunRecord(
    'review-' + v.request.review.slice(0, 8),
    `Review of ${v.request.name} with ${s.reviewer.model}, code ${at ?? 'none'}\n`,
  )
  try {
    for (let room = Math.min(largestCode, largestText - bare); ; room = Math.floor(room / 2)) {
      const code: Code = at ? await codeOf(s, at, room, say) : { files: [], unread: [] }
      try {
        const text = textOf(v, code, about)
        const answer = await askModel(s, instructions, text, say, signal, record)
        return reportOf(answer, v, code, s.reviewer.model, [...notes, ...code.unread])
      } catch (e) {
        if (!(e instanceof TooLong)) throw e
        // The version always goes as a whole, so only the code gets shorter.
        if (!code.files.length) throw new Failed(tooLong + ' ' + e.message)
        if (room < 128 * 1024) room = 0
      }
    }
  } finally {
    await record.end()
  }
}

type Memory = {
  review: string
  tries: number
  // How often the model had no time.
  waits?: number
  until?: number
  // What it came to. It is sent until Baag has it, and the model is not asked again.
  report?: object
  failed?: string
  said?: string
  // How often something refused to pass it on.
  refused?: number
}
const file = () => stateFile('review.json')
const tries = 3
const longest = 60 * minute
let pause = 0
let busy = false
// One look at Baag, and the review if one waits. The keeper calls it again and again, also while
// a release is built.
export async function reviews(now = Date.now): Promise<void> {
  if (busy || now() < pause) return
  busy = true
  try {
    await next(now)
  } finally {
    busy = false
  }
}
async function next(now: () => number) {
  const s = settings()
  const baag = new Baag(s)
  let say = sayer('en')
  const waiting = async () => {
    const { request, project } = await baag.request()
    // Without this a broken answer would throw a finished report away.
    if (request === undefined || (request && !request.review))
      throw Error('The answer of Baag is not complete')
    say = sayer(project.language)
    return request?.review
  }
  let id: string | undefined
  try {
    id = await waiting()
  } catch (e) {
    if (!(e instanceof Refused)) throw e
    // An earlier BAAG has no reviews. It can be updated at any time.
    console.error('[review] BAAG does not say whether a version waits: ' + e.message)
    pause = now() + 10 * minute
    return
  }
  if (!id) {
    rmSync(file(), { force: true })
    return
  }
  let m = read<Memory>(file())
  if (m?.review !== id) m = { review: id, tries: 0 }
  const keep = (more: Partial<Memory>) => write(file(), (m = { ...m!, ...more }))
  // The same number after a crash, so that nothing is written twice.
  const send = (report: object) => {
    const intent = createHash('sha256')
      .update(JSON.stringify([id, report]))
      .digest('hex')
    return baag.reviewed({ ...report, review: id }, intent.slice(0, 40))
  }
  const forget = () => rmSync(file(), { force: true })
  const deliver = async (report: object, instead: (why: string) => Promise<void>) => {
    try {
      await send(report)
    } catch (e) {
      if (!(e instanceof Refused)) throw e
      // Something in front of Baag can refuse these words and let short questions through. It can
      // also be over soon.
      const refused = (m!.refused ?? 0) + 1
      if (e.closed && refused <= 5) {
        keep({ refused })
        throw e
      }
      // Baag does not take these words, or the owner has withdrawn the request meanwhile.
      if ((await waiting()) === id) return instead(e.message)
    }
    forget()
  }
  const fail = (reason: string) =>
    deliver({ op: 'fail', reason: reason.slice(0, 4000), model: s.reviewer.model }, async () => {
      console.error('[review] ' + reason)
      // If this is refused too, nobody can be told. Then it is tried now and then.
      pause = now() + 10 * minute
      await send({
        op: 'fail',
        reason: say(
          'The review has failed, and BAAG did not take the reason. docker compose logs pi-roam shows it.',
          'Ревью не удалось, а причину BAAG не принял. Её показывает docker compose logs pi-roam.',
        ),
      })
      pause = 0
      forget()
    })
  // In the words of Baag, which the page of the review shows in the language of the reader.
  const finish = (report: object) => deliver({ op: 'report', ...report }, fail)
  if (m.report) return finish(m.report)
  if (m.failed) return fail(m.failed)
  if (m.until && now() < m.until) return
  const v = await baag.version<Version>(id)
  if (!Array.isArray(v.graph) || !v.graph.length || v.request?.review !== id)
    throw Error('Baag did not give the whole version')
  if (!s.subq)
    return fail(
      say(
        'The container has no key of SubQ. Run docker compose exec pi-roam baag setup, give it the key from console.subq.ai, and send the version again.',
        'В контейнере нет ключа SubQ. Запустите docker compose exec pi-roam baag setup, укажите ключ из console.subq.ai и отправьте версию ещё раз.',
      ),
    )
  if (m.tries >= tries)
    return fail(
      say(`The review broke off ${tries} times. `, `Ревью оборвалось ${tries} раза. `) + (m.said ?? ''),
    )
  await baag.reviewed({ op: 'take', review: id })
  // Before it begins, so that one that ends the whole container each time does not go on for ever.
  keep({ tries: m.tries + 1, until: undefined })
  const stop = new AbortController()
  const late = setTimeout(() => stop.abort(), longest)
  // Nobody pays for a report that the owner does not want any more.
  const watch = setInterval(
    () =>
      void waiting().then(
        (present) => present !== id && stop.abort(),
        () => {},
      ),
    minute,
  )
  let report: object
  try {
    report = await review(s, v, stop.signal)
  } catch (e) {
    // Written down before Baag is asked, which can be away just now.
    const said = (e as Error).message
    const waits = (m.waits ?? 0) + 1
    if (e instanceof Failed) keep({ failed: said })
    else if (!(e instanceof Later)) keep({ until: now() + m.tries * minute, said })
    else if (waits <= 24) keep({ tries: m.tries - 1, waits, until: e.until, said })
    else
      keep({ failed: say('SubQ has no time for this: ', 'У SubQ нет времени на этот запрос: ') + said })
    if ((await waiting()) !== id) return
    if (m.failed) return fail(m.failed)
    throw e
  } finally {
    clearTimeout(late)
    clearInterval(watch)
  }
  keep({ report })
  return finish(report)
}
