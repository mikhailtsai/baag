import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readArtifact, releaseDocument } from './artifact.ts'

const [, , input, output] = process.argv
if (!input || !output) throw Error('Укажите выгрузку утверждённого релиза и новый каталог')
const data = readArtifact(input)
const md = releaseDocument(data)
mkdirSync(output)
const name = join(output, 'R' + data.release)
writeFileSync(name + '.json', JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
writeFileSync(name + '.md', md, { flag: 'wx' })
console.log(
  'R' + data.release + ' · ' + data.graph.length + ' элементов. Проверьте содержимое перед публикацией.',
)
