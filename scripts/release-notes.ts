import { readFileSync } from 'node:fs'

// What the change log says about a version, as the text of its release on GitHub. There a
// link into the repository needs the whole address.
export function releaseNotes(log: string, version: string, repository: string) {
  const part = log.split(/^(?=## )/m).find((p) => p.startsWith(`## [${version}](`))
  if (!part) throw Error(`CHANGELOG.md has no section for ${version}`)
  const files = `https://github.com/${repository}/blob/v${version}/`
  return part
    .slice(part.indexOf('\n'))
    .trim()
    .replace(/\]\((?![a-z]+:)/g, `](${files}`)
}
if (import.meta.main) {
  const { version, repository } = JSON.parse(readFileSync('package.json', 'utf8'))
  console.log(
    releaseNotes(readFileSync('CHANGELOG.md', 'utf8'), version, repository.replace('github:', '')),
  )
}
