import { readFileSync, lstatSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { agentSchema, type InstalledSkill } from '../delivery/protocol.ts'
import { hash } from '../store.ts'

// The host operator curates a text manifest. Never enumerate a home directory
// or resolve a path, command or plugin supplied by the studio.
function installed() {
  const file = process.env.BAAG_RUNNER_SKILLS
  if (!file) return []
  if (!isAbsolute(file)) throw Error('Use an absolute skills path')
  const info = lstatSync(file)
  if (!info.isFile() || info.size > 256000 || info.mode & 0o022)
    throw Error('Check skills file permissions')
  return agentSchema.shape.skills.parse(JSON.parse(readFileSync(file, 'utf8')))
}
export function inventory() {
  const items = installed()
  return items.length
    ? items.map(({ key, version, body }) => ({ key, version, digest: hash(body) }))
    : undefined
}
export function resolveSkills(pins: InstalledSkill[]) {
  const items = installed()
  return pins
    .map((pin) => {
      const skill = items.find(
        (s) => s.key === pin.key && s.version === pin.version && hash(s.body) === pin.digest,
      )
      if (!skill) throw Error('Skill changed')
      return 'Skill ' + skill.key + ' @ ' + skill.version + '\n' + skill.body
    })
    .join('\n\n')
}
