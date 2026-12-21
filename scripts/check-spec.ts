import { approved } from './artifact.ts'
import { compileBaag } from './baag.ts'

// Repository specifications are separate from starter content in the editor.
const release = approved('spec/approved')
const graph = release?.graph ?? compileBaag()
console.log(
  'BAAG',
  release ? 'R' + release.release : 'draft',
  graph.length,
  'items,',
  graph.reduce((s, item) => s + item.links.length, 0),
  'links',
)
