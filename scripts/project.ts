import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { graphSchema } from '../src/graph.ts'
import { packHistory } from '../src/transfer.ts'
import { checkHistory } from '../src/history.ts'
import { readArtifact } from './artifact.ts'

// One file with every approved release and the open draft of the next one.
// BAAG imports it as its own project, so the owner can compare and decide.
export function projectHistory(times: number[]) {
  const releases = times.map((time, i) => ({
    number: i + 1,
    name: 'BAAG R' + (i + 1),
    time,
    graph: readArtifact('spec/approved/R' + (i + 1) + '.json').graph,
  }))
  const base = releases.length
  const next = JSON.parse(readFileSync('spec/proposals/r' + (base + 1) + '.json', 'utf8'))
  const time = times[base - 1]
  const version = { base, time, questions: [] }
  const contents = {
    format: 'baag-history-1' as const,
    language: 'en' as const,
    releases,
    drafts: [
      {
        name: next.name,
        state: 'open' as const,
        versions: [
          { ...version, note: 'Start from R' + base, graph: releases[base - 1].graph },
          { ...version, note: 'Proposal for R' + (base + 1), graph: graphSchema.parse(next.items) },
        ],
      },
    ],
  }
  const bundle = packHistory(contents)
  checkHistory(bundle.contents)
  return bundle
}
if (import.meta.main) {
  // A release has no time of its own in Git. Use the commit that archived it.
  const added = (n: number) =>
    Number(
      execFileSync('git', ['log', '--diff-filter=A', '--format=%at', '--', `spec/approved/R${n}.json`], {
        encoding: 'utf8',
      })
        .trim()
        .split('\n')
        .at(-1),
    ) * 1000
  writeFileSync(
    'spec/baag-project.json',
    JSON.stringify(projectHistory([1, 2, 3, 4, 5].map(added))) + '\n',
  )
}
