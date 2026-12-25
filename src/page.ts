import { built, type Case } from './acceptance.ts'
import type { Graph, Item } from './graph.ts'
import { stableJson } from './stable.ts'

type RuleInput = {
  id: string
  title: string
} & (
  | {
      table: NonNullable<Item['table']>
      conditions?: undefined
      samples: { key: string; input: number }[]
    }
  | {
      conditions: NonNullable<Item['conditions']>
      table?: undefined
      samples: { key: string; values: Record<string, string | number> }[]
    }
)
type Page = { name: string; lang: string; checks: Case[]; rules: RuleInput[] }

export function executableRules(graph: Graph, checks: Case[]): RuleInput[] {
  const nodes = new Map(graph.map((n) => [n.id, n]))
  // Each example belongs to one rule, so all checks are searched only once.
  const cases = new Map<string, Case[]>()
  for (const c of checks) {
    const example = c.sample ? nodes.get(c.sample) : undefined
    for (const rule of new Set([example?.facts?.rule, example?.sample?.rule]))
      if (rule) {
        if (!cases.has(rule)) cases.set(rule, [])
        cases.get(rule)!.push(c)
      }
  }
  return built(graph).flatMap(({ id, title, table, conditions }): RuleInput[] => {
    if (conditions) {
      const samples = (cases.get(id) ?? []).flatMap((c) => {
        const s = c.sample && nodes.get(c.sample)?.facts
        return s && s.rule === id ? [{ key: c.key, values: s.values }] : []
      })
      return samples.length ? [{ id, title, conditions, samples }] : []
    }
    if (!table) return []
    const samples = (cases.get(id) ?? []).flatMap((c) => {
      const s = c.sample && nodes.get(c.sample)?.sample
      return s && s.rule === id ? [{ key: c.key, input: s.input }] : []
    })
    return samples.length ? [{ id, title, table, samples }] : []
  })
}
const safeJson = (v: unknown) => stableJson(v).replaceAll('<', '\\u003c')

// Both scripts are constant. Data resides in an inert JSON block with escaped tag delimiters.
const tableScript = `const {rules,values} = JSON.parse(document.getElementById('data').textContent)
function calculate(rule,n){
  const rows=rule.table.rows.filter(r=>
   (r.min===null||n>r.min||(n===r.min&&r.lower))&&
   (r.max===null||n<r.max||(n===r.max&&r.upper)))
  return rows.length===1 ? rows[0].result : '—'
}
document.querySelectorAll('form').forEach((form,i)=>{
  const field=form.querySelector('input')
  const submit=()=>{
    if(!field.reportValidity())return
    const result=form.querySelector('output')
    result.textContent=calculate(rules[i],field.valueAsNumber)
    result.scrollIntoView({block:'nearest'})
  }
  form.querySelector('button').onclick=submit
  field.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();submit()}}
  field.oninput=()=>form.querySelector('output').textContent=''
})
for(const b of document.querySelectorAll('button[data-case]')) b.onclick=()=>{
  const key=b.dataset.case
  const rule=rules.find(r=>r.samples.some(s=>s.key===key))
  const value=rule?calculate(rule,rule.samples.find(s=>s.key===key).input):values[key]
  for(const x of b.closest('section').querySelectorAll('button[data-case]')){
    x.setAttribute('aria-pressed',x===b)
    x.nextElementSibling.textContent=x===b?value:''
  }
}`
const factsScript = `const {rules,values} = JSON.parse(document.getElementById('data').textContent)
const inside=(r,n)=>
   (r.min===null||n>r.min||(n===r.min&&r.lower))&&
   (r.max===null||n<r.max||(n===r.max&&r.upper))
const given=(rule,s)=>rule.conditions?s.values:s.input
function calculate(rule,input){
  const rows=rule.conditions
   ? rule.conditions.rows.filter(r=>Object.entries(r.when).every(([k,c])=>
      Array.isArray(c)?c.includes(input[k]):inside(c,input[k])))
   : rule.table.rows.filter(r=>inside(r,input))
  return rows.length===1 ? rows[0].result : '—'
}
document.querySelectorAll('form').forEach((form,i)=>{
  const fields=[...form.querySelectorAll('input,select')]
  const read=f=>f.type==='number'?f.valueAsNumber:f.value
  const submit=()=>{
    if(!fields.every(f=>f.reportValidity()))return
    const result=form.querySelector('output')
    result.textContent=calculate(rules[i],rules[i].conditions
     ? Object.fromEntries(fields.map(f=>[f.name,read(f)]))
     : read(fields[0]))
    result.scrollIntoView({block:'nearest'})
  }
  form.querySelector('button').onclick=submit
  for(const field of fields){
    field.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();submit()}}
    field.oninput=()=>form.querySelector('output').textContent=''
  }
})
for(const b of document.querySelectorAll('button[data-case]')) b.onclick=()=>{
  const key=b.dataset.case
  const rule=rules.find(r=>r.samples.some(s=>s.key===key))
  const value=rule?calculate(rule,given(rule,rule.samples.find(s=>s.key===key))):values[key]
  for(const x of b.closest('section').querySelectorAll('button[data-case]')){
    x.setAttribute('aria-pressed',x===b)
    x.nextElementSibling.textContent=x===b?value:''
  }
}`
// Only a page with a table whose order decides differs from the pages before it.
const orderedScript = factsScript.replace(
  "return rows.length===1 ? rows[0].result : '—'",
  "return rows.length===1||(rule.conditions?.first&&rows.length) ? rows[0].result : '—'",
)

// A page that lets a person try the authored examples. All authored strings are
// treated as text and nothing is loaded from outside.
export function page(input: Page) {
  const ru = input.lang === 'ru'
  const esc = (s: string) =>
    s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
  const groups = new Map<string, typeof input.checks>()
  for (const c of input.checks) {
    const key = c.item + ' / ' + c.title
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(c)
  }
  const cards = Array.from(
    groups.values(),
    (cases, i) =>
      '<section><small>' +
      String(i + 1).padStart(2, '0') +
      '</small><h2>' +
      esc(cases[0].title) +
      '</h2>' +
      cases
        .map(
          (c) =>
            '<div><button data-case="' +
            esc(c.key) +
            '">' +
            esc(c.label) +
            '</button><output data-result="' +
            esc(c.key) +
            '"></output></div>',
        )
        .join('') +
      '</section>',
  ).join('')
  const { rules } = input
  const facts = rules.some((r) => r.conditions)
  const numeric = new Set(rules.flatMap((r) => r.samples.map((s) => s.key)))
  const values = Object.fromEntries(
    input.checks.filter((c) => !numeric.has(c.key)).map((c) => [c.key, c.expected]),
  )
  const forms = rules
    .map(
      (r) =>
        '<section><h2>' +
        esc(r.title) +
        '</h2><form>' +
        (r.table
          ? '<label>' + esc(r.table.unit) + '<input type="number" required step="any" /></label>'
          : r.conditions.facts
              .map(
                (f) =>
                  '<label>' +
                  esc(f.name + (f.unit ? ', ' + f.unit : '')) +
                  (f.values
                    ? '<select name="' +
                      esc(f.id) +
                      '">' +
                      f.values.map((v) => '<option>' + esc(v) + '</option>').join('') +
                      '</select>'
                    : '<input name="' + esc(f.id) + '" type="number" required step="any" />') +
                  '</label>',
              )
              .join('')) +
        '<button type="button">' +
        (ru ? 'Рассчитать' : 'Calculate') +
        '</button><output aria-live="polite"></output></form></section>',
    )
    .join('')
  return (
    '<!doctype html><html lang="' +
    esc(input.lang) +
    '"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    esc(input.name) +
    '</title>' +
    '<style>*{box-sizing:border-box}body{margin:0;color:#192636;background:#f3f5f8;font:16px/1.6 system-ui}main{max-width:780px;margin:5vh auto;padding:20px;overflow-wrap:anywhere}h1{line-height:1.12;font-size:clamp(32px,5vw,54px);margin:.35em 0}h2{line-height:1.25;font-size:20px;margin:.4em 0 1em}section{border-radius:18px;background:white;border:1px solid #d8e1eb;padding:clamp(18px,4vw,32px);margin:18px 0}small{color:#236652;letter-spacing:.09em;font-weight:700}' +
    (facts ? 'input,select' : 'input') +
    '{display:block;width:100%;box-sizing:border-box;font:inherit;border:1px solid #adbfd3;border-radius:10px;padding:9px 12px}form button{background:#153e34;color:#fff;text-align:center}button{display:block;width:100%;margin:.7em 0;text-align:left;color:#1d3f60;border:1px solid #d3deed;border-radius:10px;background:#f7f9fd;font:inherit;cursor:pointer;padding:10px 16px;overflow-wrap:anywhere}button:hover,button[aria-pressed=true]{background:#153e34;color:white}output:not(:empty){display:block;padding:10px 15px;border-left:3px solid #4b9783;background:#eef8f3;white-space:pre-wrap}@media(max-height:560px){main{margin:0 auto;padding:12px}h1{font-size:22px}main>p{font-size:14px;margin:6px 0}section{padding:14px;margin:10px 0}h2{font-size:17px;margin:0 0 8px}form button{margin:8px 0}}</style>' +
    '<main><small>BAAG / ' +
    (ru ? 'СЦЕНАРИИ' : 'SCENARIOS') +
    '</small><h1>' +
    esc(input.name) +
    '</h1><p>' +
    (ru
      ? 'Выберите действие и посмотрите результат из спецификации.'
      : 'Choose an action to see the expected outcome.') +
    '</p>' +
    forms +
    cards +
    '</main><script type="application/json" id="data">' +
    safeJson({ values, rules }) +
    '</script><script>' +
    (rules.some((r) => r.conditions?.first) ? orderedScript : facts ? factsScript : tableScript) +
    '</script></html>'
  )
}
