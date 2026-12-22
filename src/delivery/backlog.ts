import { ensure } from '../graph.ts'
import type { Store } from '../store.ts'
import type { Project } from '../workflow.ts'
import { releasePlan, type Plan } from './plan.ts'
import { planningMode, reviewPlan, requireReview } from './review.ts'

export type Preparation = 'manual' | 'automatic'
type Backlog = {
  revision: number
  release: number
  preparation: Preparation
  created: number
  plan?: Plan
  review?: ReturnType<typeof reviewPlan>
  reviewedAt?: number
  ready?: { by: string; time: number }
}

export function readBacklog(db: Store, project: string, release: number): Backlog | undefined {
  const r = db.get<{ body: string }>(
    'SELECT body FROM backlogs WHERE project=? AND release=? ORDER BY revision DESC LIMIT 1',
    project,
    release,
  )
  return r && JSON.parse(r.body)
}
function save(db: Store, project: string, b: Backlog) {
  db.run(
    'UPDATE backlogs SET body=? WHERE project=? AND release=? AND revision=?',
    JSON.stringify(b),
    project,
    b.release,
    b.revision,
  )
}
export function propose(db: Store, p: Project) {
  if (!p.releases.length || planningMode() === 'off') return
  const prior = db.get<{ release: number }>(
    "SELECT release FROM delivery_runs WHERE project=? AND release<? AND json_extract(body,'$.state')='verified' ORDER BY release DESC LIMIT 1",
    p.id,
    p.releases.length,
  )
  return releasePlan(p, p.releases.length, prior?.release)
}

// The release transaction records an intent even when the planner is offline.
// All tasks start as new. The review sweep reads the frozen proposal separately.
export function openBacklog(
  db: Store,
  p: Project,
  preparation: Preparation,
  now: number,
  replace?: number,
) {
  const release = p.releases.length
  ensure(release > (p.importedThrough ?? 0), 'A local release is required', 409)
  const previous = readBacklog(db, p.id, release)
  if (previous && replace === undefined) return previous
  ensure((previous?.revision ?? 0) === (replace ?? 0), 'Refresh the backlog', 409)
  const b: Backlog = { revision: (previous?.revision ?? 0) + 1, release, preparation, created: now }
  try {
    b.plan = propose(db, p)
  } catch {
    /* retry planning after the release commits */
  }
  db.run('INSERT INTO backlogs VALUES(?,?,?,?)', p.id, release, b.revision, JSON.stringify(b))
  return b
}
export function reviewBacklog(db: Store, p: Project, b: Backlog, now: number) {
  if (b.ready || !b.plan) return
  b.review = reviewPlan(p, b.plan)
  b.reviewedAt = now
  if (b.review.state === 'checked' && b.preparation === 'automatic')
    b.ready = { by: b.review.reviewer, time: now }
  save(db, p.id, b)
}
export function acceptBacklog(
  db: Store,
  p: Project,
  revision: number,
  plan: string,
  by: string,
  now: number,
) {
  const b = readBacklog(db, p.id, p.releases.length)
  ensure(
    b &&
      b.revision === revision &&
      b.plan?.id === plan &&
      !b.ready &&
      b.review?.state === 'checked' &&
      b.review.plan === plan,
    'Review the current plan before acceptance',
    409,
  )
  requireReview(p, b.plan)
  b.ready = { by, time: now }
  save(db, p.id, b)
}
export function maintainBacklogs(db: Store, now: number) {
  if (planningMode() === 'off') return
  const pending = db.all<{ project: string; release: number }>(`SELECT b.project,b.release FROM backlogs b
 JOIN projects p ON p.id=b.project
 LEFT JOIN lifecycle l ON l.project=b.project
 WHERE coalesce(l.state,'active')='active'
 AND b.release=json_array_length(p.body,'$.releases')
 AND b.revision=(SELECT max(revision) FROM backlogs WHERE project=b.project AND release=b.release)
 AND json_extract(b.body,'$.ready') IS NULL
 AND coalesce(json_extract(b.body,'$.review.state'),'') IN ('','reviewUnavailable','plannerUnavailable')`)
  for (const { project, release } of pending) {
    try {
      db.tx(() => {
        const p = db.read(project)
        const b = readBacklog(db, project, release)
        if (!b || b.ready || release !== p.releases.length) return
        if (!b.plan) {
          b.plan = propose(db, p)
          save(db, project, b)
          return
        }
        if (b.review?.state === 'reviewUnavailable' && planningMode() === 'preview') return
        reviewBacklog(db, p, b, now)
      })
    } catch {
      console.error('BAAG backlog review pending', project, release)
    }
  }
}
export function backlogView(db: Store, p: Project) {
  const b = readBacklog(db, p.id, p.releases.length)
  if (!b) return
  const history = db.all<{ release: number; revision: number; created: number; ready: number | null }>(
    "SELECT release,revision,json_extract(body,'$.created') AS created,json_extract(body,'$.ready.time') AS ready FROM backlogs WHERE project=? ORDER BY release DESC,revision DESC LIMIT 30",
    p.id,
  )
  return {
    revision: b.revision,
    release: b.release,
    preparation: b.preparation,
    created: b.created,
    review: b.review,
    reviewedAt: b.reviewedAt,
    ready: b.ready,
    plan: b.plan?.id,
    history,
  }
}
