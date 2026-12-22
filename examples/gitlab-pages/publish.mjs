// Run only in the trusted deployment project's fresh CI checkout.
// The incoming artifact is data. Do not import or execute product scripts here.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const raw = readFileSync('baag-release.json')
assert(raw.length <= 3000000)
const { format, project, release, files } = JSON.parse(raw)
assert(format === 'baag-site-1' && project === process.env.BAAG_PROJECT && !!project)
assert(Number.isSafeInteger(release) && release > 0)
assert(Array.isArray(files) && files.length <= 48 && files.some((f) => f.path === 'public/index.html'))
mkdirSync('public')
for (const { path, text } of files) {
  assert(typeof path === 'string' && /^public\/.+\.(html|css|js|mjs|json|txt|svg)$/.test(path))
  assert(path.split('/').every((part) => /^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(part)))
  assert(typeof text === 'string')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text, { flag: 'wx' })
}
const observed = createHash('sha256').update(raw).digest('hex')
writeFileSync('public/baag-version.json', JSON.stringify({ release, observed }), { flag: 'wx' })
