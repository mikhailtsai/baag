import { lookupProfile, profiles, roleAllowed, selectRole } from './agents.ts'
import { inspectBundle } from './repository.ts'
import { reserveMachine } from './resources.ts'
import { reserveStarts, debit, releaseStarts } from './usage.ts'
import { ensure, uid, equal, Problem } from '../graph.ts'
import { releaseGraph, type Project } from '../workflow.ts'
import { hash, type Store } from '../store.ts'
import { example, executableRules } from '../runner/site.ts'
import { begin, leaseMs, matches, offer, type Job, type Run, type Runner } from './dispatch.ts'
import { artifact, output, validateOutput } from './results.ts'
import { releasePlan } from './plan.ts'
import { installationMs } from '../limits.ts'
import type { Command, Reply, SiteCommand } from './protocol.ts'

const day = 86400000
type Package = {
  run: string
  release: number
  plan: string
  digest: string
  interactive: boolean
  repository?: boolean
}
type Site = {
  agents?: Run['agents']
  id: string
  revision: number
  op: SiteCommand['op'] | 'withdraw'
  owner: string
  observer: string
  started: number
  until: number
  seen?: number
  reason?: string
  state: 'checking' | 'recovering' | 'confirmed' | 'restored' | 'unknown' | 'empty'
  current?: Package
  previous?: Package
  check?: Job
}
function read(store: Store, pid: string): Site | undefined {
  const row = store.get<{ body: string }>('SELECT body FROM installations WHERE project=?', pid)
  return row && JSON.parse(row.body)
}
function save(store: Store, pid: string, s: Site, now: number, event = true) {
  store.run(
    'INSERT INTO installations VALUES(?,?) ON CONFLICT(project) DO UPDATE SET body=excluded.body',
    pid,
    JSON.stringify(s),
  )
  if (event)
    store.run(
      'INSERT INTO installation_events VALUES(?,?,?,?,?)',
      pid,
      now,
      s.id,
      s.state,
      JSON.stringify({
        revision: s.revision,
        op: s.op,
        release: s.current?.release,
        digest: s.current?.digest,
        run: s.current?.run,
        reason: s.reason,
      }),
    )
}
function getRun(store: Store, pid: string, id: string): Run {
  const row = store.get<{ body: string }>(
    'SELECT body FROM delivery_runs WHERE project=? AND id=?',
    pid,
    id,
  )
  ensure(row, 'No confirmed result', 409)
  return JSON.parse(row.body)
}
export function candidatePackage(run: Run) {
  const digest = run.jobs.find((j) => j.id === 'build')?.result?.digest
  // A reference stays with the project. Only a package can open in the studio.
  if (!digest || run.state !== 'verified' || run.engine === 'agent' || run.service) return
  return {
    run: run.id,
    release: run.plan.release,
    plan: run.plan.id,
    digest,
    interactive: run.engine === 'local' && !run.repository,
    ...(run.repository ? { repository: true } : {}),
  }
}
// The offline compiler has a small fixed script. Never render arbitrary model
// output on the studio origin, even when a trusted browser passed every case.
function verifyPackage(p: Project, ref: Package, run: Run, html: string) {
  const expected = releasePlan(
    { ...p, language: run.plan.language, name: run.plan.name },
    ref.release,
    run.plan.verified,
    run.plan.scopeVersion ?? 1,
  )
  ensure(
    equal(candidatePackage(run), ref) &&
      expected.id === ref.plan &&
      equal(expected.tasks, run.plan.tasks) &&
      equal(expected.removed, run.plan.removed) &&
      equal(expected.checks, run.plan.checks) &&
      hash(html) === ref.digest,
    'The package or its criteria changed',
    409,
  )
  if (run.repository) {
    ensure(
      run.repository.project === p.id &&
        run.repository.plan === ref.plan &&
        run.repository.release === ref.release,
      'The package or its criteria changed',
      409,
    )
    inspectBundle(JSON.parse(html), run.repository)
  }
  if (ref.interactive) {
    const rules = executableRules(releaseGraph(p, ref.release), expected.checks)
    ensure(
      example({
        phase: 'build',
        name: expected.name,
        lang: expected.language,
        checks: expected.checks,
        rules,
        removed: [],
        briefs: [],
      }) === html,
      'The package or its criteria changed',
      409,
    )
  }
}
function installed(store: Store, p: Project, ref: Package) {
  const html = store.get<{ body: string }>(
    'SELECT body FROM installed_packages WHERE project=? AND run=?',
    p.id,
    ref.run,
  )?.body
  ensure(html, 'No confirmed result', 409)
  const run = getRun(store, p.id, ref.run)
  verifyPackage(p, ref, run, html)
  return { run, html }
}
function reserve(store: Store, pid: string, s: Site, r: Runner, now: number) {
  ensure(
    r.harness === 'browser' &&
      r.id === s.observer &&
      !store.get('SELECT machine FROM runner_slots WHERE machine=?', r.machine),
    'An idle browser runner is required',
    409,
  )
  s.check = {
    id: 'verify',
    agent: selectRole(store, pid, s.agents, r, 'verify'),
    attempts: 0,
    generation: s.revision,
  }
  const l = offer(s.check, r, now)
  l.expires = Math.min(s.until, l.expires)
  reserveMachine(store, pid, r, l)
}
function release(store: Store, s: Site, now: number, clean: boolean) {
  const l = s.check?.lease
  if (l) {
    if (clean || l.started === undefined) store.run('DELETE FROM runner_slots WHERE lease=?', l.id)
    else store.run('UPDATE runner_slots SET expires=? WHERE lease=?', now, l.id)
  }
  delete s.check
}
function revert(store: Store, pid: string, s: Site, now: number, reason: string, available?: Runner) {
  release(store, s, now, !!available)
  s.reason = reason
  s.revision++
  if (s.state === 'checking' && s.op !== 'observe') {
    s.current = s.previous
    delete s.previous
    s.state = s.current ? 'unknown' : 'empty'
    if (s.current && available && available.phase === 'ready' && now + 15000 < s.until) {
      reserve(store, pid, s, available, now)
      s.state = 'recovering'
    }
  } else s.state = 'unknown'
  if (!s.check) releaseStarts(store, s.id)
  save(store, pid, s, now)
}
// Also run this on startup and when the UI is closed. The target pointer,
// write lock, browser reservation and journal share a single SQLite commit.
export function settleSite(store: Store, pid: string, now: number, revoked?: string) {
  const s = read(store, pid)
  const l = s?.check?.lease
  if (s && l) {
    const { agent } = s.check!
    // Only the agent that runs this check matters, not the rest of its team.
    if (revoked === l.runner || (agent && !lookupProfile(store, pid, agent)))
      revert(store, pid, s, now, 'revoked')
    else if (now >= s.until || now >= l.expires || now < s.started) revert(store, pid, s, now, 'timeout')
  }
  return s
}
export function maintainSites(store: Store, now: number) {
  const rows = store.all<{ project: string }>(
    "SELECT project FROM installations WHERE json_extract(body,'$.check') IS NOT NULL",
  )
  for (const row of rows) store.tx(() => settleSite(store, row.project, now))
}
export function withdraw(
  store: Store,
  pid: string,
  owner: string,
  revision: number,
  digest: string,
  now: number,
) {
  const s = settleSite(store, pid, now)
  ensure(
    s?.current && s.current.digest === digest && s.revision === revision && !s.check,
    'Refresh the installation status',
    409,
  )
  const id = uid()
  save(
    store,
    pid,
    {
      id,
      owner,
      revision: revision + 1,
      started: now,
      until: now,
      state: 'empty',
      op: 'withdraw',
      observer: '',
    },
    now,
  )
  return { id }
}
export function switchSite(
  store: Store,
  p: Project,
  owner: string,
  cmd: SiteCommand,
  run: Run | undefined,
  pool: Runner[],
  now: number,
) {
  const old = settleSite(store, p.id, now)
  ensure(!old?.check && cmd.revision === (old?.revision ?? 0), 'Refresh the installation status', 409)
  const observer = pool.find((r) => r.id === cmd.observer)
  // A copy that was open before can be checked by any browser agent the owner
  // approves today. The build that made it may be older than the current team.
  const active = profiles(store, p.id).filter((a) => a.revoked === null)
  const teams = [run?.agents, ...(cmd.op === 'install' ? [] : [undefined, active])]
  const team = teams.findIndex((refs) => observer && roleAllowed(store, p.id, refs, observer, 'verify'))
  ensure(observer && team !== -1, 'An idle browser runner is required', 409)
  const target =
    cmd.op === 'install'
      ? run && candidatePackage(run)
      : cmd.op === 'observe'
        ? old?.current
        : old?.previous
  ensure(
    target && target.plan === cmd.plan && target.digest === cmd.digest,
    'The package or its criteria changed',
    409,
  )
  // A larger package needs more time in the browser.
  const checks = Math.max(
    run?.plan.checks.length ?? 0,
    getRun(store, p.id, target.run).plan.checks.length,
  )
  ensure(
    cmd.until > now + 30000 && cmd.until <= now + Math.max(600000, installationMs(checks)),
    'The deployment window closed',
    409,
  )
  if (cmd.op !== 'observe' && old?.current) {
    ensure(
      old.seen &&
        now >= old.seen &&
        now - old.seen < day &&
        ['confirmed', 'restored'].includes(old.state),
      'Check the installed version first',
      409,
    )
    ensure(target.run !== old.current.run, 'This version is already installed', 409)
    installed(store, p, old.current)
  }
  if (cmd.op === 'install') {
    ensure(
      run && target.release === p.releases.length && run.plan.candidate === p.releases.at(-1)?.candidate,
      'Refresh the plan',
      409,
    )
    const html = artifact(store, run)
    verifyPackage(p, target, run, html)
    const proof = run.jobs.at(-1)!
    ensure(proof.result && proof.result.time <= now, 'The verification expired', 409)
    validateOutput(run, proof, JSON.parse(output(store, run, 'verify')))
    store.run('INSERT OR IGNORE INTO installed_packages VALUES(?,?,?)', p.id, target.run, html)
  }
  installed(store, p, target)
  const s: Site = {
    id: uid(),
    revision: cmd.revision + 1,
    owner,
    op: cmd.op,
    observer: observer.id,
    agents: teams[team]?.map(({ key, revision }) => ({ key, revision })),
    started: now,
    until: cmd.until,
    state: 'checking',
    current: target,
    previous: cmd.op === 'observe' ? old?.previous : old?.current,
  }
  ensure(
    reserveStarts(store, p.id, s.id, s.previous && s.op !== 'observe' ? 2 : 1, now, s.until),
    'Insufficient time, capacity or budget for installation and recovery',
    409,
  )
  reserve(store, p.id, s, observer, now)
  save(store, p.id, s, now)
  return { id: s.id }
}
export function siteStatus(store: Store, p: Project, now: number, run?: Run) {
  const pid = p.id
  const s = settleSite(store, pid, now)
  // Report the same readiness that the application endpoint enforces, including
  // a changed compiler or acceptance criteria after an installation upgrade.
  if (s?.current && s.seen && !s.check) {
    try {
      installed(store, p, s.current)
    } catch (e) {
      if (!(e instanceof Problem)) throw e
      s.state = 'unknown'
      s.reason = 'drift'
      delete s.seen
      s.revision++
      save(store, pid, s, now)
    }
  }
  const history = store
    .all<{ time: number; operation: string; state: Site['state']; body: string }>(
      'SELECT time,operation,state,body FROM installation_events WHERE project=? ORDER BY rowid DESC LIMIT 20',
      pid,
    )
    .map(({ body, ...r }) => ({
      ...r,
      ...(JSON.parse(body) as {
        revision: number
        release?: number
        digest?: string
        run?: string
        reason?: string
      }),
    }))
  const state =
    s?.seen && (s.seen > now || now - s.seen >= day)
      ? ('stale' as const)
      : (s?.state ?? ('empty' as const))
  return {
    revision: s?.revision ?? 0,
    state,
    reason: s?.reason,
    current: s?.current,
    previous: s?.previous,
    seen: s?.seen,
    until: s?.check ? s.until : undefined,
    proposal: run && candidatePackage(run),
    history,
  }
}
export function live(store: Store, p: Project, now: number) {
  const s = settleSite(store, p.id, now)
  ensure(
    s?.current &&
      s.seen &&
      now >= s.seen &&
      now - s.seen < day &&
      (s.state === 'confirmed' || s.state === 'restored'),
    'Check the installed version first',
    409,
  )
  return { ...installed(store, p, s.current), ref: s.current, revision: s.revision }
}
export function observe(store: Store, p: Project, r: Runner, c: Command, now: number): Reply | undefined {
  const s = settleSite(store, p.id, now)
  const j = s?.check
  const l = j?.lease
  if (!s?.current || !j || !l || l.runner !== r.id || !matches(l, r, l.id, now)) return
  if (c.op === 'poll')
    return { status: l.started === undefined ? 'offer' : 'active', lease: l.id, expires: l.expires }
  if (!('lease' in c) || l.id !== c.lease || c.op === 'clean') return
  ensure(
    store.get(
      'SELECT lease FROM runner_slots WHERE project=? AND lease=? AND machine=?',
      p.id,
      l.id,
      l.machine,
    ),
    'Invalid assignment',
    409,
  )
  const { run, html } = installed(store, p, s.current)
  if (c.op === 'start' || c.op === 'renew') {
    if (c.op === 'start') {
      if (l.started === undefined) debit(store, p.id, s.id, now)
      begin(j, now)
    } else ensure(l.started !== undefined, 'Start not confirmed', 409)
    l.expires = Math.min(s.until, now + leaseMs)
    store.run('UPDATE runner_slots SET started=1,expires=? WHERE lease=?', l.expires, l.id)
    save(store, p.id, s, now, false)
    return {
      status: 'active',
      lease: l.id,
      expires: l.expires,
      input:
        c.op === 'start'
          ? {
              phase: 'verify',
              checks: run.plan.checks,
              html,
              ...(run.repository ? { repository: true } : {}),
            }
          : undefined,
    }
  }
  ensure(
    l.started !== undefined && !!c.failure !== (c.output !== undefined),
    'Missing attempt or result',
    409,
  )
  const receipt = uid()
  const value = c.failure || !c.clean ? undefined : validateOutput(run, j, c.output)
  store.run(
    "INSERT INTO delivery_results VALUES(?,?,?,?,?,?,NULLIF(?,''))",
    l.id,
    r.id,
    run.id,
    'observe-' + s.id,
    hash(JSON.stringify(c)),
    receipt,
    value ?? '',
  )
  if (value) {
    release(store, s, now, true)
    releaseStarts(store, s.id)
    s.seen = now
    s.state = s.state === 'recovering' || s.op === 'rollback' ? 'restored' : 'confirmed'
    s.revision++
    save(store, p.id, s, now)
  } else revert(store, p.id, s, now, c.clean ? c.failure! : 'cleanup', c.clean ? r : undefined)
  return { status: 'received', receipt }
}
