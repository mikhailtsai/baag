// Offline example. Strip erasable types from src/*.ts and copy public files.
// Input files are data. Never import the product or run its package scripts.
import { stripTypeScriptTypes } from 'node:module'
import { readFileSync } from 'node:fs'

const { files } = JSON.parse(readFileSync(0, 'utf8'))
const output = []
for (const { path, text } of files) {
  if (path.startsWith('public/')) output.push({ path, text })
  if (path.startsWith('src/') && path.endsWith('.ts')) {
    output.push({
      path: 'public/' + path.slice(4, -3) + '.js',
      text: stripTypeScriptTypes(text),
    })
  }
}
process.stdout.write(JSON.stringify(output))
