import { readFile, writeFile } from 'node:fs/promises'
import { graphSchema, validate } from '../src/graph.ts'
import { acceptance } from '../src/delivery/plan.ts'
import { probe, perform } from '../src/runner/harness.ts'
import { example, executableRules } from '../src/runner/site.ts'
import { hash } from '../src/store.ts'
import { languageSchema } from '../src/languages.ts'

const [file, output, language = 'en'] = process.argv.slice(2)
if (!file || !output?.endsWith('.html')) throw Error('npm run rehearse -- input.json output.html [en|ru]')
const data = JSON.parse(await readFile(file, 'utf8'))
const graph = graphSchema.parse(data.graph ?? data)
if (validate(graph).length) throw Error('Resolve formal issues before rehearsal')
const checks = acceptance(graph)
if (!checks.length || checks.length > 128) throw Error('Provide 1 to 128 test cases')
const html = example({
  phase: 'build',
  name:
    typeof data.name === 'string' ? data.name : (graph.find((n) => n.kind === 'goal')?.title ?? 'BAAG'),
  lang: languageSchema.parse(language),
  checks,
  rules: executableRules(graph, checks),
  briefs: [],
  removed: [],
})
const version = await probe('browser')
const result = await perform(
  'browser',
  version,
  undefined,
  { phase: 'verify', checks, html },
  AbortSignal.timeout(120000),
)
const proof = result.output as { digest: string; checks: { key: string; observed: string }[] } | undefined
if (
  !result.clean ||
  result.failure ||
  !proof ||
  proof.digest !== hash(html) ||
  proof.checks.length !== checks.length ||
  !checks.every((c, i) => proof.checks[i].key === c.key && proof.checks[i].observed === c.expected)
) {
  console.error(result.finding)
  throw Error('Browser verification failed')
}
await writeFile(output, html, { flag: 'wx', mode: 0o600 })
console.log('Rehearsal only ·', checks.length, 'cases × 2 widths ·', output)
