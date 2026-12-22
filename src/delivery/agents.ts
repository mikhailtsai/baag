import { ensure } from '../graph.ts'
import { hash, type Store } from '../store.ts'
import type { Runner, Run } from './dispatch.ts'
import { eligible, allowed, selections } from './matching.ts'
import type { AgentProfile, AgentRef, AutomationSettings, Control } from './protocol.ts'
import type { Task } from './plan.ts'

type RecordRow = { body: string; revision: number; revoked: number | null }
export type ProfileVersion = AgentProfile & { revision: number; revoked: number | null }
export function profiles(db: Store, pid: string): ProfileVersion[] {
  return db
    .all<RecordRow>(
      'SELECT body,revision,revoked FROM agent_profiles WHERE project=? ORDER BY agent,revision DESC',
      pid,
    )
    .map(({ body, revision, revoked }) => ({ ...JSON.parse(body), revision, revoked }))
}
export function lookupProfile(db: Store, pid: string, ref: AgentRef) {
  const row = db.get<RecordRow>(
    'SELECT body,revision,revoked FROM agent_profiles WHERE project=? AND agent=? AND revision=?',
    pid,
    ref.key,
    ref.revision,
  )
  if (!row || row.revoked !== null) return
  return JSON.parse(row.body) as AgentProfile
}
export function saveProfile(
  db: Store,
  pid: string,
  op: Extract<Control, { op: 'saveAgent' }>,
  pool: Runner[],
) {
  const a = op.profile
  const current = db.get<{ revision: number }>(
    'SELECT max(revision) revision FROM agent_profiles WHERE project=? AND agent=?',
    pid,
    a.key,
  )
  ensure((current?.revision ?? 0) === op.revision, 'Refresh the current agent version', 409)
  const operations =
    a.client === 'browser'
      ? ['verify']
      : a.client === 'devops'
        ? ['deploy']
        : ['design', 'build', 'repository']
  ensure(
    a.operations.every((x) => operations.includes(x)) && a.operations.some((x) => x !== 'repository'),
    'Check the allowed operations',
  )
  ensure(
    !a.areas.length || (a.operations.includes('design') && !a.operations.includes('build')),
    'Area filters apply only to area briefs',
  )
  ensure(!a.installed?.some((x) => a.skills.some((s) => s.key === x.key)), 'Do not repeat a skill name')
  const coding = a.client === 'pi' || a.client === 'claude'
  ensure(
    coding || (!a.model && !a.instructions && !a.skills.length && !a.installed),
    'Only coding clients accept a model, instructions and skills',
  )
  ensure(
    a.machines.every((id) => pool.some((r) => r.id === id && r.phase === 'ready' && eligible(a, r))),
    'Check worker identity, client, tags, source and model',
    409,
  )
  db.run(
    'INSERT INTO agent_profiles VALUES(?,?,?,?,NULL)',
    pid,
    a.key,
    op.revision + 1,
    JSON.stringify(a),
  )
}
function pinned(db: Store, pid: string, refs: AgentRef[]) {
  return refs.map((ref) => {
    const profile = lookupProfile(db, pid, ref)
    ensure(profile, 'An approved agent version is unavailable', 409)
    return { ref, profile }
  })
}
export function validateTeam(db: Store, pid: string, s: AutomationSettings, pool: Runner[]) {
  const target = s.destination
  const ids = [...s.builders, ...s.browsers, ...('runner' in target ? [target.runner] : [])]
  if (!s.agents) {
    ensure(
      !pool.some((r) => r.tags && ids.includes(r.id)),
      'Select approved agent versions for invited runners',
      409,
    )
    return
  }
  const agents = pinned(db, pid, s.agents)
  function covered(group: string[], phase: Task['phase'] | 'deploy') {
    return pool.some(
      (r) =>
        group.includes(r.id) &&
        agents.some(({ profile: a }) => eligible(a, r) && a.operations.includes(phase)),
    )
  }
  ensure(
    covered(s.builders, 'design') &&
      covered(s.builders, 'build') &&
      covered(s.browsers, 'verify') &&
      (!('runner' in target) || covered([target.runner], 'deploy')),
    'Check agent coverage for every required role',
    409,
  )
  ensure(
    ids.every((id) => pool.some((r) => r.id === id && agents.some(({ profile: a }) => eligible(a, r)))),
    'Each recipient must have an eligible profile',
    409,
  )
}
export function assign(db: Store, pid: string, run: Run, pool: Runner[]) {
  if (!run.agents) {
    ensure(
      !pool.some((r) => r.tags && run.assigned.includes(r.id)),
      'An invited machine requires explicit agent selection',
      409,
    )
    return
  }
  const agents = pinned(db, pid, run.agents)
  const picks = selections(
    run.plan.tasks,
    run.engine,
    agents,
    pool.filter((r) => run.assigned.includes(r.id)),
    run.jobs.map((j) => (j.result || j.lease ? j.agent : undefined)),
  )
  for (const [i, j] of run.jobs.entries()) {
    if (j.result || j.lease) continue
    const selected = picks[i]
    ensure(selected, 'No eligible agent for ' + j.id, 409)
    j.agent = selected
  }
}
export function agentBusy(db: Store, pid: string, run: Run, index: number) {
  const job = run.jobs[index]
  const ref = job.agent
  if (!ref || job.lease) return false
  const limit = lookupProfile(db, pid, ref)?.parallel
  return (
    !!limit &&
    run.jobs.filter((j) => j.lease && j.agent?.key === ref.key && j.agent.revision === ref.revision)
      .length >= limit
  )
}
export function recipients(db: Store, pid: string, run: Run, index: number, pool: Runner[]) {
  const ref = run.jobs[index].agent
  const t = run.plan.tasks[index]
  if (!ref)
    return run.agents ? [] : pool.filter((r) => !r.tags && run.assigned.includes(r.id)).map((r) => r.id)
  if (!run.agents?.some((x) => x.key === ref.key && x.revision === ref.revision)) return []
  const a = lookupProfile(db, pid, ref)
  return a
    ? pool.filter((r) => run.assigned.includes(r.id) && allowed(a, r, t.phase, t)).map((r) => r.id)
    : []
}
export function selectRole(
  db: Store,
  pid: string,
  refs: AgentRef[] | undefined,
  r: Runner,
  phase: 'deploy' | 'verify',
) {
  return refs
    ?.flatMap((ref) => {
      const a = lookupProfile(db, pid, ref)
      return a && allowed(a, r, phase) ? [{ ref, priority: a.priority }] : []
    })
    .sort(
      (a, b) => a.priority - b.priority || (a.ref.key < b.ref.key ? -1 : a.ref.key === b.ref.key ? 0 : 1),
    )[0]?.ref
}
export function roleAllowed(
  db: Store,
  pid: string,
  refs: AgentRef[] | undefined,
  r: Runner,
  phase: 'deploy' | 'verify',
) {
  return refs ? !!selectRole(db, pid, refs, r, phase) : !r.tags
}
export function agentInstructions(db: Store, pid: string, run: Run, ref?: AgentRef) {
  if (!ref) return run.instructions
  const a = lookupProfile(db, pid, ref)
  ensure(a, 'Agent access revoked', 409)
  return [
    run.instructions,
    a.instructions,
    ...a.skills.map((s) => 'Skill ' + s.key + ' @ ' + s.version + '\n' + s.body),
  ]
    .filter(Boolean)
    .join('\n\n')
}
type Invite = { slug: string; tags: string[]; digest: string; expires: number }
export function invitations(db: Store, pid: string, now: number): Invite[] {
  return db
    .all<{ body: string; digest: string; expires: number }>(
      'SELECT body,digest,expires FROM runner_invitations WHERE project=? AND runner IS NULL AND expires>? ORDER BY expires',
      pid,
      now,
    )
    .map(({ body, digest, expires }) => ({ ...JSON.parse(body), digest, expires }))
}
export function issueInvitation(
  db: Store,
  pid: string,
  op: Extract<Control, { op: 'inviteRunner' }>,
  pool: Runner[],
  now: number,
) {
  ensure(
    !pool.some(
      (r) => r.name === op.slug && r.phase !== 'revoked' && (r.phase !== 'pending' || r.expires > now),
    ),
    'Runner name already in use',
    409,
  )
  const open = invitations(db, pid, now)
  ensure(
    open.length < 32 && !open.some((x) => x.slug === op.slug),
    'Invitation already exists or invitation limit reached',
    409,
  )
  db.run('DELETE FROM runner_invitations WHERE project=? AND slug=?', pid, op.slug)
  db.run(
    'INSERT INTO runner_invitations VALUES(?,?,?,?,?,NULL)',
    pid,
    op.slug,
    op.digest,
    JSON.stringify({ slug: op.slug, tags: op.tags }),
    now + 600000,
  )
}
export function redeem(db: Store, pid: string, r: Runner, token: string | undefined, now: number) {
  const existing = db.get<{ body: string; digest: string; expires: number; runner: string | null }>(
    'SELECT * FROM runner_invitations WHERE project=? AND slug=?',
    pid,
    r.name,
  )
  if (!token) {
    ensure(!r.account && !r.installed, 'Named access and host skills require an invitation', 403)
    ensure(
      !existing || (!existing.runner && existing.expires <= now),
      'Pair with the invitation issued by the studio',
      403,
    )
    return
  }
  ensure(
    existing && existing.expires > now && existing.runner === null && existing.digest === hash(token),
    'Invalid or expired runner invitation',
    403,
  )
  ensure(
    db.run(
      'UPDATE runner_invitations SET runner=? WHERE project=? AND slug=? AND runner IS NULL',
      r.id,
      pid,
      r.name,
    ).changes === 1,
    'Runner invitation already used',
    409,
  )
  ensure(!r.guidance, 'Put instructions on the invited agent', 409)
  r.tags = JSON.parse(existing.body).tags
  r.expires = existing.expires
}
