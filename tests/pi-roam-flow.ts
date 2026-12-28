import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { scheme } from '../integrations/pi-roam/plugin/flow.ts'

// Every step that the scheme shows of the container has to be taken in its tests. They run in
// several processes, so this looks at what all of them wrote into one new file:
// BAAG_FLOW=/tmp/flow node --test tests/pi-roam*.test.ts && BAAG_FLOW=/tmp/flow node tests/pi-roam-flow.ts

const taken = new Set(readFileSync(process.env.BAAG_FLOW!, 'utf8').split('\n'))
const { nodes, links } = scheme('en', { branch: 'main', minutes: 60 })
const group = new Map(nodes.map((n) => [n.id, n.group]))
// What Baag, the owner and the turn of the team lead do is only described.
const walked = links.filter(
  (l) =>
    ['plan', 'task', 'whole', 'run'].includes(group.get(l.from)!) ||
    ['dev', 'gone', 'had', 'undone', 'same', 'fresh', 'reopen'].includes(l.from),
)
assert.ok(walked.length > 80)
assert.deepEqual(
  walked.map((l) => l.id).filter((id) => !taken.has(id)),
  [],
)
console.log(`The tests took all ${walked.length} steps of the scheme`)
