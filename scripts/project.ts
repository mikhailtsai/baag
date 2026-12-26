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

// One file with every approved release and an open draft, if there are proposals.
// Each proposal is a version of that draft, so the latest one holds them all.
// BAAG imports the file as its own project.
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
  // When it was decided, if the record of the release says it.
  const decided: Record<number, string> = {
    8: '2026-12-25T21:16:55Z',
    9: '2026-12-26T04:06:15Z',
    10: '2026-12-26T09:48:31Z',
    11: '2026-12-26T15:18:08Z',
    12: '2026-12-26T18:08:30Z',
  }
  // Another release has no time of its own in Git. Use the commit that archived it.
  const added = (n: number) => {
    if (decided[n]) return Date.parse(decided[n])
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
