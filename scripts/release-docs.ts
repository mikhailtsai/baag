import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readArtifact, releaseDocument } from './artifact.ts'

const [, , input, output, language] = process.argv
if (language !== undefined && language !== 'en' && language !== 'ru') throw Error('Choose en or ru')
if (!input || !output) throw Error('Give the exported release and a new directory')
const data = readArtifact(input)
const md = releaseDocument(data, language)
mkdirSync(output)
const name = join(output, 'R' + data.release)
writeFileSync(name + '.json', JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
writeFileSync(name + '.md', md, { flag: 'wx' })
console.log(
  'R' + data.release + ' · ' + data.graph.length + ' items. Review the contents before publishing.',
)
