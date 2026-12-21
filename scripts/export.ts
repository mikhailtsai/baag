import { approved } from './artifact.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { compileBaag } from './baag.ts'
const source = approved('spec/approved')
const graph = source?.graph ?? compileBaag()
mkdirSync('public', { recursive: true })
const snapshot = JSON.stringify({
  format: 'baag-graph-1',
  name: 'BAAG',
  version: source ? 'R' + source.release : 'Проект спецификации',
  graph,
})
writeFileSync('public/baag.json', snapshot + '\n')
console.log(
  'BAAG',
  graph.length,
  'items,',
  graph.reduce((s, n) => s + n.links.length, 0),
  'links,',
  Buffer.byteLength(snapshot),
  'bytes',
)
