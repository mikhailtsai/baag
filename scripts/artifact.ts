import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { artifactSchema, type Artifact } from '../src/artifact.ts'
import { consistent } from '../src/graph.ts'
import * as english from '../src/graph.ts'
import * as russian from '../src/russian.ts'
import type { Language } from '../src/languages.ts'
export function readArtifact(file: string) {
  const data = artifactSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
  const issues = consistent(data.graph)
  if (issues.length) throw Error('Check the graph. ' + issues[0].message)
  return data
}
export function approved(dir: string) {
  if (!existsSync(dir)) return
  const names = readdirSync(dir).filter((f) => f.endsWith('.json'))
  if (!names.length) return
  let last: Artifact | undefined
  const versions = new Set(names)
  for (let n = 1; n <= names.length; n++) {
    const file = 'R' + n + '.json'
    if (!versions.has(file)) throw Error('Releases must start at R1 without a break. Missing ' + file)
    const data = readArtifact(join(dir, file))
    if (data.release !== n || data.name.toLowerCase() !== 'baag')
      throw Error('Check the project and the release number in ' + file)
    last = data
  }
  return last
}

// Treat user-authored Markdown as literal data in the generated Git view.
// The linked graph can always be opened with full formatting in BAAG.
function literal(value: string) {
  return value
    .split(/\r\n?|\n/)
    .map((s) => (s.trimEnd() ? '    ' + s.trimEnd() : ''))
    .join('\n')
}
export function releaseDocument(a: Artifact, language: Language = a.language ?? 'ru') {
  const en = language === 'en'
  const { labels, relations } = en ? english : russian
  const out = [
    (en ? '# Specification R' : '# Спецификация R') + a.release,
    literal(a.name),
    (en ? '[Import snapshot](R' : '[Снимок для импорта](R') + a.release + '.json)',
  ]
  const pos = new Map(a.graph.map((v, i) => [v.id, i]))
  for (const [i, n] of a.graph.entries()) {
    out.push(
      '## ' + labels[n.kind] + ' ' + (i + 1),
      literal(n.id + ' · ' + n.title + '\n' + n.context + '\n\n' + n.text),
    )
    if (n.links.length)
      out.push(
        n.links
          .map(
            (l) =>
              relations[l.type] +
              ' [' +
              l.to +
              '](#' +
              labels[a.graph[pos.get(l.to)!].kind].toLowerCase() +
              '-' +
              (pos.get(l.to)! + 1) +
              ')',
          )
          .join(' · '),
      )
    if (n.module) out.push(literal(n.module.layer + ' · ' + n.module.summary))
    for (const l of n.links) if (l.label) out.push(literal(l.type + ' → ' + l.to + ' · ' + l.label))
    const exact = [n.table, n.sample, n.assertions, n.choices, n.conditions, n.facts, n.accepted, n.later]
    if (exact.some(Boolean))
      out.push(
        literal(
          JSON.stringify(
            {
              table: n.table,
              sample: n.sample,
              assertions: n.assertions,
              choices: n.choices,
              conditions: n.conditions,
              facts: n.facts,
              accepted: n.accepted,
              later: n.later,
            },
            null,
            2,
          ),
        ),
      )
    for (const section of n.notes ?? [])
      out.push(literal(section.title + '\n' + section.text + '\n' + section.source))
    if (n.source) out.push(literal(n.source))
  }
  return out.join('\n\n') + '\n'
}
