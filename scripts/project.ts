import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { nameOf } from '../src/development.ts'
import { graphSchema } from '../src/graph.ts'
import { packHistory } from '../src/transfer.ts'
import { checkHistory } from '../src/history.ts'
import { versionManifest } from '../src/version.ts'
import { approved, readArtifact } from './artifact.ts'

// When each release was decided, or archived if its record does not say it. The build runs
// without Git, and the same product gives the same file. A release or an edition that is not
// here gets the time of the one before it.
const times: Record<string, string> = {
  1: '2026-12-22T07:59:47Z',
  2: '2026-12-22T07:59:47Z',
  3: '2026-12-22T07:59:47Z',
  4: '2026-12-22T22:56:53Z',
  5: '2026-12-23T13:34:04Z',
  6: '2026-12-24T01:33:42Z',
  7: '2026-12-24T01:59:06Z',
  8: '2026-12-25T21:16:55Z',
  9: '2026-12-26T04:06:15Z',
  10: '2026-12-26T09:48:31Z',
  11: '2026-12-26T15:18:08Z',
  12: '2026-12-26T18:08:30Z',
  13: '2026-12-27T14:10:16Z',
  '13.2': '2026-12-27T23:19:03Z',
  14: '2026-12-28T18:46:15Z',
  15: '2026-12-29T01:23:12Z',
  '15.2': '2026-12-29T13:52:55Z',
  '15.3': '2026-12-29T18:51:14Z',
  '15.4': '2026-12-30T00:13:29Z',
  '15.5': '2026-12-30T11:12:17Z',
  16: '2026-12-30T18:37:49Z',
  17: '2026-12-30T22:11:25Z',
}

// One file with every approved release and an open draft, if there are proposals.
// Each proposal is a version of that draft, so the latest one holds them all.
// BAAG imports the file as its own project. `root` is the folder of the product.
export function projectHistory(root = '.') {
  const proposal = (n: number) => {
    const file = join(root, 'spec/proposals/r' + n + '.json')
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
  }
  const dir = join(root, 'spec/approved')
  const last = approved(dir)
  if (!last) throw Error('No approved release')
  const named = versionManifest.parse(JSON.parse(readFileSync(join(root, 'static/version.json'), 'utf8')))
  const latest = { release: last.release, edition: last.edition ?? 1 }
  const marked =
    named.mark && named.release === latest.release && (named.edition ?? 1) === latest.edition
      ? { marks: [named.mark] }
      : {}

  // Each edition is an approval of its own, so the place in the list is not the number of the
  // release. Only the text of its last edition is kept.
  const releases = []
  let time = 0
  for (let release = 1; release <= latest.release; release++) {
    const { graph, edition: editions = 1 } = readArtifact(join(dir, 'R' + release + '.json'))
    const presentation = proposal(release)?.presentation
    const kept = nameOf({ release, edition: editions })
    for (let edition = 1; edition <= editions; edition++) {
      const own = nameOf({ release, edition })
      const at = times[own.slice(1)]
      if (at) time = Date.parse(at)
      releases.push({
        number: releases.length + 1,
        name:
          'BAAG ' +
          own +
          (own === kept ? '' : ' · blocked, its own text is not kept, this is the text of ' + kept),
        ...(edition > 1 ? { rework: true as const } : {}),
        time,
        graph,
        ...(presentation ? { presentation } : {}),
        ...(release === latest.release && edition === editions ? marked : {}),
      })
    }
  }

  const next = []
  for (let n = latest.release + 1, p; (p = proposal(n)); n++) next.push({ n, ...p })
  const version = { base: releases.length, time, questions: [] }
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
              { ...version, note: 'Start from ' + nameOf(latest), graph: last.graph },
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
  mkdirSync('dist', { recursive: true })
  writeFileSync('dist/baag-project.json', JSON.stringify(projectHistory()) + '\n')
}
