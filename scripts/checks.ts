// The control set of the semantic checks: texts whose right answer is known, with what the
// model answered. Run it before BAAG asks in other words or uses another model.
//
//   node scripts/checks.ts                            shows what the recorded answers find
//   JEV_API_KEY=… node scripts/checks.ts MODEL        asks this model everything again
//   JEV_API_KEY=… node scripts/checks.ts MODEL save   and records its answers
import { readFileSync, writeFileSync } from 'node:fs'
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
import { post } from '../src/models.ts'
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
export function packetsOf(plan: Plan) {
  return inspectionStatus(plan, {}).batches.map((indices) => batch(plan, indices))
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
    const token = process.env.JEV_API_KEY
    if (!token) throw new Error('Set JEV_API_KEY')
    const plan = planOf(known.cases)
    Object.assign(known, { model, asked: markOf(plan), chances: {} })
    for (const packet of packetsOf(plan)) {
      const { state, questions } = packet
      const raw = await post(
        'https://api.typesafe.ai/v1/systemone',
        { model, state: JSON.stringify(state), questions },
        token,
      )
      for (const [key, n] of Object.entries(decode(raw, packet).chances))
        known.chances[key] = Math.round(n * 100)
    }
    if (save === 'save') writeFileSync(file, gzipSync(JSON.stringify(known), { level: 9 }))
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
