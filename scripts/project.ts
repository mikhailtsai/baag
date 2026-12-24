import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { graphSchema } from '../src/graph.ts'
import { packHistory } from '../src/transfer.ts'
import { checkHistory } from '../src/history.ts'
import { approved, readArtifact } from './artifact.ts'

const proposal = (n: number) => {
  const file = 'spec/proposals/r' + n + '.json'
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
}

// One file with every approved release and the open draft of the next one, if
// there is a proposal. BAAG imports it as its own project.
export function projectHistory(times: number[]) {
  const releases = times.map((time, i) => {
    const presentation = proposal(i + 1)?.presentation
    return {
      number: i + 1,
      name: 'BAAG R' + (i + 1),
      time,
      graph: readArtifact('spec/approved/R' + (i + 1) + '.json').graph,
      ...(presentation ? { presentation } : {}),
    }
  })
  const base = releases.length
  const next = proposal(base + 1)
  const time = times[base - 1]
  const version = { base, time, questions: [] }
  const bundle = packHistory({
    format: 'baag-history-1' as const,
    language: 'en' as const,
    releases,
    drafts: next
      ? [
          {
            name: next.name,
            state: 'open' as const,
            versions: [
              { ...version, note: 'Start from R' + base, graph: releases[base - 1].graph },
              { ...version, note: 'Proposal for R' + (base + 1), graph: graphSchema.parse(next.items) },
            ],
          },
        ]
      : [],
  })
  checkHistory(bundle.contents)
  return bundle
}
if (import.meta.main) {
  // A release has no time of its own in Git. Use the commit that archived it.
  const added = (n: number) => {
    const log = execFileSync(
      'git',
      ['log', '--diff-filter=A', '--format=%at', '--', `spec/approved/R${n}.json`],
      { encoding: 'utf8' },
    ).trim()
    if (!log) throw Error('Commit R' + n + '.json first')
    return Number(log.split('\n').at(-1)) * 1000
  }
  const { release } = approved('spec/approved')!
  const times = Array.from({ length: release }, (_, i) => added(i + 1))
  writeFileSync('spec/baag-project.json', JSON.stringify(projectHistory(times)) + '\n')
}
