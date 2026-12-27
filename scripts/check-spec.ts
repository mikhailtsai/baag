import { existsSync, readFileSync } from 'node:fs'
import { acceptance } from '../src/acceptance.ts'
import { gaps, openGaps } from '../src/gaps.ts'
import { graphSchema, validate, type Graph } from '../src/graph.ts'
import { checkSources, presentationSchema } from '../src/presentation.ts'
import { approved } from './artifact.ts'

function inspect(release: number, state: string, graph: Graph) {
  const links = graph.reduce((n, item) => n + item.links.length, 0)
  console.log(
    `BAAG R${release} · ${state} · ${graph.length} items, ${links} links, ` +
      `${acceptance(graph).length} exact checks, ${gaps(graph).length} explained gaps`,
  )
  const issues = validate(graph).map((i) => i.id + ' · ' + i.message)
  // Releases up to R12 were approved before this check and never change. The next one
  // cannot be approved with them.
  const open = issues.filter((i) => release <= 12 && i.includes(' · This needs a planned item «'))
  if (open.length) console.log('To correct in the next release\n' + open.join('\n'))
  const problems = [
    ...issues.filter((i) => !open.includes(i)),
    ...openGaps(graph).map((g) => g.id + ' · ' + g.check + ' · ' + (g.detail ?? '')),
  ]
  if (problems.length) throw Error('Unexplained gaps\n' + problems.join('\n'))
}

// Approved releases never change. The current one and a proposal for the next
// one have to be free of unexplained gaps.
const latest = approved('spec/approved')
if (!latest) throw Error('No approved release')
inspect(latest.release, 'approved', latest.graph)

// Proposals can follow each other before the first is approved.
for (let n = latest.release + 1; existsSync(`spec/proposals/r${n}.json`); n++) {
  const file = `spec/proposals/r${n}.json`
  const next = JSON.parse(readFileSync(file, 'utf8'))
  const graph = graphSchema.parse(next.items)
  checkSources(presentationSchema.parse(next.presentation), graph)
  inspect(n, 'proposed', graph)
}
