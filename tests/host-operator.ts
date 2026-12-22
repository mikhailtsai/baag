// Runs solely inside the disposable test studio. No HTTP control endpoints
// are added to the real service. The fixture owns its synthetic project.
import { queueRelease } from '../src/delivery/automation.ts'
import { Store } from '../src/store.ts'
import { apply, initialize, publish, ref } from '../src/workflow.ts'
import { uid } from '../src/graph.ts'
import { studio } from '../src/studio.ts'
import { status, control } from '../src/delivery/control.ts'
import { readFileSync } from 'node:fs'

const db = new Store('.data/baag.sqlite')
const request = JSON.parse(readFileSync(0, 'utf8'))
const actor = {
  user: db.get<{ owner: string }>('SELECT owner FROM platform')!.owner,
  name: 'operator',
  role: 'owner',
  channel: 'web',
} as const
const project = () => db.read(request.id)
function handle() {
  if (request.op === 'seed') {
    const p = initialize('Remote fixture', studio(), actor)
    apply(p, { op: 'build', name: 'Training', base: 0, branches: [ref(p.branches[0])] }, actor)
    db.save(p)
    db.run("INSERT INTO members VALUES(?,?,'owner')", p.id, actor.user)
    return p.id
  }
  db.website = { origin: 'https://lessons.test:7411', project: request.id }
  const p = project()
  if (request.op === 'release') {
    const now = Date.now()
    publish(p, p.candidates[0], actor, uid(), now)
    queueRelease(db, p, actor, 1, now)
    db.save(p)
    return { release: p.releases.length }
  }
  if (request.op === 'status') return status(db, p, true, Date.now())
  return control(db, p, actor, request.command, Date.now())
}
console.log(JSON.stringify(db.tx(handle)))
db.db.close()
