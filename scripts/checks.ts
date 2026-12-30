// The control set of the semantic checks: texts whose right answer is known, with what the
// model answered. Run it before BAAG asks in other words or uses another model.
//
//   node scripts/checks.ts                            shows what the recorded answers find
//   JEV_API_KEY=… node scripts/checks.ts MODEL        asks this model everything again
//   JEV_API_KEY=… node scripts/checks.ts MODEL save   and records its answers
//   GEMINI_API_KEY=… node scripts/checks.ts MODEL FILE   asks Gemini with a key of AI Studio
//                                                     and writes its answers to a new file
import { openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import {
  batch,
  evaluated,
  inspectionRubric,
  inspectionStatus,
  judge,
  probe,
  textOf,
  type Change,
  type Plan,
  type Verdict,
} from '../src/inspection.ts'
import { decode } from '../src/decision.ts'
import { gemini, post, systemOne } from '../src/models.ts'
import { Problem } from '../src/graph.ts'
import { sha256 } from '../src/sha256.ts'

const file = new URL('../tests/fixtures/checks.json.gz', import.meta.url)
export type Case = {
  id: string
  kind: 'agreement' | 'table' | 'failure'
  expected: Verdict
  a: string
  b: string
  changes?: Change[]
}
type Control = {
  model: string
  // A mark of the questions that were answered, so that no word changes unnoticed.
  asked: string
  cases: Case[]
  // How likely a problem is, in hundredths, by the key of the question.
  chances: Record<string, number>
}
export const control = (): Control => JSON.parse(gunzipSync(readFileSync(file)).toString())
export function planOf(cases: Case[]): Plan {
  const checks = cases.map(({ id, kind, a, b, changes }) =>
    probe({ kind, item: id }, textOf(a), textOf(b), changes),
  )
  const order = checks.map((_, i) => i)
  return { rubric: inspectionRubric, checks, order, screens: [], changed: checks.length }
}
export function packetsOf(plan: Plan, provider = evaluated.provider) {
  return inspectionStatus(plan, {}).batches.map((indices) => batch(plan, indices, provider))
}
// Asks a model everything, as the studio does it. A call that fails for a passing
// reason is tried twice more.
export async function askAll(cases: Case[], provider: 'jev' | 'gemini', model: string, key: string) {
  const chances: Control['chances'] = {}
  const packets = packetsOf(planOf(cases), provider)
  for (const [i, packet] of packets.entries()) {
    const { questions } = packet
    const text = JSON.stringify(packet.state)
    for (let attempt = 1; ; attempt++)
      try {
        const raw = await (provider === 'gemini'
          ? post(gemini().decisions, { model, input: text, questions }, key)
          : post(systemOne + '/systemone', { model, state: text, questions }, key))
        for (const [name, n] of Object.entries(decode(raw, packet).chances))
          chances[name] = Math.round(n * 100)
        break
      } catch (e) {
        const passing = !(e instanceof Problem) || /\((429|5\d\d)\)|Inconsistent/.test(e.message)
        if (attempt === 3 || !passing) throw e
        console.error('Call', i + 1, 'failed, trying again:', e instanceof Error ? e.message : e)
        await new Promise((done) => setTimeout(done, attempt * 5000))
      }
    console.error('Call', i + 1, 'of', packets.length, 'answered')
  }
  return chances
}
export const markOf = (plan: Plan) => sha256(JSON.stringify(packetsOf(plan)))
// How many problems of each kind were found, and which texts without one were marked.
export function outcome({ cases, chances }: Pick<Control, 'cases' | 'chances'>) {
  const plan = planOf(cases)
  const all = Object.fromEntries(Object.entries(chances).map(([key, n]) => [key, n / 100]))
  const answers = judge(plan, plan.order, all)
  return (['agreement', 'table', 'failure'] as const).map((kind) => {
    const of = answers.filter(({ index }) => cases[index].kind === kind)
    const right = (verdict: Verdict) => !['conflict', 'missing'].includes(verdict)
    const bad = of.filter(({ index }) => !right(cases[index].expected))
    const good = of.filter(({ index }) => right(cases[index].expected))
    const id = ({ index }: { index: number }) => cases[index].id
    return {
      ...{ kind, problems: bad.length, fine: good.length },
      missed: bad.filter((a) => right(a.verdict)).map(id),
      wrong: good.filter((a) => !right(a.verdict)).map(id),
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [model, save] = process.argv.slice(2)
  const known = control()
  if (model) {
    const { JEV_API_KEY, GEMINI_API_KEY } = process.env
    const provider = GEMINI_API_KEY ? 'gemini' : 'jev'
    const token = GEMINI_API_KEY || JEV_API_KEY
    if (!token) throw new Error('Set JEV_API_KEY or GEMINI_API_KEY')
    if (JEV_API_KEY && GEMINI_API_KEY) throw new Error('Set only one of the two keys')
    // The error of Node would repeat such a key.
    if (!/^[\x21-\x7e]+$/.test(token)) throw new Error('The key has a space or a line break')
    // The control set belongs to the model that BAAG expects.
    if (provider === 'gemini' && save === 'save') throw new Error('Name a file for the answers')
    // Before the calls, so that no answer is lost if the file cannot be written.
    const target = save && save !== 'save' ? openSync(save, 'wx') : undefined
    const chances = await askAll(known.cases, provider, model, token).catch((e) => {
      if (target) rmSync(save)
      throw e
    })
    Object.assign(known, { model, asked: markOf(planOf(known.cases)), chances })
    if (save === 'save') writeFileSync(file, gzipSync(JSON.stringify(known), { level: 9 }))
    if (target) writeFileSync(target, JSON.stringify({ provider, model, chances }))
  }
  console.log(
    known.model,
    known.model === evaluated.model ? '' : '(BAAG expects ' + evaluated.model + ')',
  )
  for (const { kind, problems, fine, missed, wrong } of outcome(known)) {
    console.log(
      kind + ': found',
      problems - missed.length,
      'of',
      problems + ',',
      'missed',
      missed.join(' '),
    )
    console.log(kind + ': marked', wrong.length, 'of', fine, 'without a problem', wrong.join(' '))
  }
}
