import { readFileSync } from 'node:fs'
import { acceptance } from '../src/acceptance.ts'
import { gaps, openGaps } from '../src/gaps.ts'
import { graphSchema, validate, type Graph } from '../src/graph.ts'
import { checkSources, presentationSchema } from '../src/presentation.ts'
import { approved } from './artifact.ts'

// Approved releases never change. The next one has to be free of gaps before
// the owner sees it.
const release = approved('spec/approved')
if (!release) throw Error('No approved release')
const count = (graph: Graph) =>
  graph.length + ' items, ' + graph.reduce((n, item) => n + item.links.length, 0) + ' links'
console.log('BAAG R' + release.release + ' · approved · ' + count(release.graph))

const next = JSON.parse(readFileSync('spec/proposals/r' + (release.release + 1) + '.json', 'utf8'))
const graph = graphSchema.parse(next.items)
checkSources(presentationSchema.parse(next.presentation), graph)
const problems = [
  ...validate(graph).map((i) => i.id + ' · ' + i.message),
  ...openGaps(graph).map((g) => g.id + ' · ' + g.check + ' · ' + (g.detail ?? '')),
]
console.log(
  'BAAG R' + (release.release + 1) + ' · proposed · ' + count(graph) + ', ' + acceptance(graph).length,
  'exact checks, ' + gaps(graph).length + ' explained gaps',
)
if (problems.length) throw Error('Unexplained gaps\n' + problems.join('\n'))
