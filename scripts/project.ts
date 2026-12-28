import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { graphSchema } from '../src/graph.ts'
import { packHistory } from '../src/transfer.ts'
import { checkHistory } from '../src/history.ts'
import { approved, readArtifact } from './artifact.ts'

// When each release was approved, or archived if nobody noted that. A release keeps its time for
// ever: with another one BAAG takes the same history for a new project. So never take a time from
// Git, where it depends on the clone. That is how R1 to R3 got the time of a later commit. It
// stays, because it is published with 0.5.0.
const times = [
  '2026-12-22T07:59:47Z', // R1
  '2026-12-22T07:59:47Z', // R2
  '2026-12-22T07:59:47Z', // R3
  '2026-12-22T22:56:53Z', // R4
  '2026-12-23T13:34:04Z', // R5
  '2026-12-24T01:33:42Z', // R6
  '2026-12-24T01:59:06Z', // R7
  '2026-12-25T21:16:55Z', // R8
  '2026-12-26T04:06:15Z', // R9
  '2026-12-26T09:48:31Z', // R10
  '2026-12-26T15:18:08Z', // R11
  '2026-12-26T18:08:30Z', // R12
].map((time) => Date.parse(time))

const proposal = (n: number) => {
  const file = 'spec/proposals/r' + n + '.json'
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
}

// One file with every approved release and an open draft, if there are proposals.
// Each proposal is a version of that draft, so the latest one holds them all.
// BAAG imports the file as its own project.
export function projectHistory(count: number) {
  if (!times[count - 1]) throw Error(`Add the time of the approval of R${count} to scripts/project.ts`)
  const releases = times.slice(0, count).map((time, i) => {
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
  const next = []
  for (let n = base + 1, p; (p = proposal(n)); n++) next.push({ n, ...p })
  const time = times[base - 1]
  const version = { base, time, questions: [] }
  const bundle = packHistory({
    format: 'baag-history-1' as const,
    language: 'en' as const,
    releases,
    drafts: next.length
      ? [
          {
            name: next.at(-1)!.name,
            state: 'open' as const,
            versions: [
              { ...version, note: 'Start from R' + base, graph: releases[base - 1].graph },
              ...next.map((p) => ({
                ...version,
                note: 'Proposal for R' + p.n,
                graph: graphSchema.parse(p.items),
              })),
            ],
          },
        ]
      : [],
  })
  checkHistory(bundle.contents)
  return bundle
}
if (import.meta.main) {
  const { release } = approved('spec/approved')!
  writeFileSync('spec/baag-project.json', JSON.stringify(projectHistory(release)) + '\n')
}
