import manifest from '../package.json' with { type: 'json' }
import { studioHeader, studioOrigin } from './origin.ts'
import { languageSchema } from './languages.ts'
import { inspect } from './inspect-api.ts'
import { availableModels } from './catalog.ts'
import { isAdmin, routing, updatePlatform } from './providers.ts'
import { historyFile, importHistory } from './transfer.ts'
import { prototype, draftReport, selection } from './prototype.ts'
import { earlierFile, earlierImage, earlierResult, earlierResults } from './earlier.ts'
import { released } from './artifact.ts'
import { pack } from './snapshots.ts'
import express, { type Request, type Response, type NextFunction } from 'express'
import { z } from 'zod'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server'
import { id, ensure, equal, uid, title, Problem, graphSchema } from './graph.ts'
import {
  action,
  initialize,
  laterWork,
  withLatest,
  find,
  logEvent,
  personal,
  ready,
  publish,
  type Role,
  type Release,
} from './workflow.ts'
import {
  connectionId,
  credential,
  deviceDays,
  Store,
  hash,
  passwordHash,
  refuseSecret,
  secret,
  verifyPassword,
  type User,
  workConnections,
} from './store.ts'
import {
  developmentOf,
  mayApprove,
  replaceable,
  standing,
  nameOf,
  next,
  send,
  sending,
  sendingWait,
  shownOf,
  stop,
  stopping,
  withoutShown,
} from './development.ts'
import {
  openReview,
  requestReview,
  reviewBrief,
  reviewDetails,
  reviewRequest,
  reviewsOf,
  withoutFindings,
} from './spec-review.ts'
import { configured } from './models.ts'
import {
  evaluation,
  evaluateModel,
  allowance,
  countExternal,
  routes,
  setPolicy,
  policy,
} from './integrations.ts'
import { manage, ownerCommand } from './manage.ts'
import { runningVersion } from './version.ts'
import { mcp, specFile } from './mcp.ts'
import { receive, turns, type Place } from './turns.ts'
import { maxRequestBytes, maxUploadBytes } from './limits.ts'
import { stableJson } from './stable.ts'

const loginName = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .transform((s) => s.toLowerCase())
const password = z.string().min(10, 'Use at least 10 characters').max(256)
const credentials = z.object({ name: loginName, password, invite: id.optional() }).strict()
export function createApp(store: Store, origin: string, localPassword = false, line = turns()) {
  const app = express()
  const url = studioOrigin(origin)
  const remote = url.hostname !== 'localhost'
  const secure = url.protocol === 'https:'
  ensure(!remote || !localPassword, 'Remote installations require passkeys for owner decisions')
  ensure(
    !remote || store.get('SELECT owner FROM platform WHERE singleton=1'),
    'Create an owner offline before enabling HTTPS. See docs/self-hosted.md',
  )
  const rpID = url.hostname
  const cookie = (secure ? '__Host-baag_' : 'baag_') + (url.port || 'web')
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; object-src 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; base-uri 'none'; img-src 'self' data:; font-src 'self' data:",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
      [studioHeader]: '1',
      // For every spelling of a path. Only the files of the page itself are kept.
      'Cache-Control': 'no-store',
    })
    // A machine of an earlier version may still ask for work, in any form.
    if (req.path === '/api/runner')
      return res.status(410).json({
        error: 'BAAG no longer gives out work. Connect an executor with a connection for work.',
      })
    if (secure && !('encrypted' in req.socket && req.socket.encrypted)) return res.sendStatus(403)
    if (req.get('host') !== url.host || (req.get('origin') && req.get('origin') !== origin))
      return res.sendStatus(403)
    if (
      req.method === 'POST' &&
      (!req.is('application/json') || (req.path !== '/mcp' && req.get('origin') !== origin))
    )
      return res.sendStatus(403)
    next()
  })
  // Only a signed-in person can send a body as large as a whole project.
  const signedIn = (req: Request, _res: Response, next: NextFunction) => {
    requireUser(req)
    next()
  }
  app.use(['/api/transfer', '/api/projects'], signedIn, express.json({ limit: maxUploadBytes }))
  app.post('/api/transfer', (req, res) => {
    res.json(importHistory(store, requireUser(req).id, req.body))
  })
  // Agents send theirs to /mcp, where the key is checked before anything is read. A GET
  // or HEAD has nothing to say there, so nothing of it is read or unpacked.
  const small = express.json({ limit: maxRequestBytes })
  app.use((req, res, next) =>
    req.path === '/mcp' || ['GET', 'HEAD'].includes(req.method) ? next() : small(req, res, next),
  )
  const deviceCookie = cookie + '_device'
  function cookieValue(req: Request, name: string) {
    return req
      .get('cookie')
      ?.split(';')
      .map((v) => v.trim())
      .find((v) => v.startsWith(name + '='))
      ?.slice(name.length + 1)
  }
  function session(req: Request) {
    const key = cookieValue(req, cookie)
    return key ? store.session(key) : undefined
  }
  const requireUser = (req: Request) => {
    const u = session(req)
    ensure(u, 'Sign in again', 401)
    return u
  }
  const access = (req: Request) => {
    const u = requireUser(req),
      pid = id.parse(req.params.project)
    const a = store.agent(pid, u.id)
    const life = store.lifecycle(pid)
    if (life.state !== 'active') {
      const base = '/api/projects/:project'
      const route = req.route.path
      const allowed =
        (req.method === 'GET' &&
          (route === base || (life.state === 'archived' && route === base + '/history'))) ||
        (req.method === 'POST' &&
          [base + '/manage', base + '/manage/confirm'].includes(route) &&
          ['restoreProject', 'closeProject'].includes(req.body?.cmd?.op))
      ensure(allowed && a.role === 'owner', 'Project closed', 409)
    }
    return { pid, u, a }
  }
  const first = () => !store.get('SELECT id FROM users LIMIT 1')
  const throttled = new Map<string, { start: number; n: number }>()
  function limit(address: string, times = 20) {
    const now = Date.now()
    for (const [key, v] of throttled) if (now - v.start >= 60000) throttled.delete(key)
    const val = throttled.get(address)
    if (!val) throttled.set(address, { start: now, n: 1 })
    else ensure(++val.n <= times, 'Too many attempts. Try again in a minute.', 429)
  }
  // Rule SI1. Only failures count, per account. A browser where this person has
  // already signed in keeps its own count, so a stranger cannot lock them out.
  const failures = new Map<string, { start: number; n: number }>()
  function attempt(req: Request, name: string) {
    const now = Date.now()
    for (const [key, v] of failures) if (now - v.start >= 60000) failures.delete(key)
    const device = cookieValue(req, deviceCookie)
    const known = !!device && store.device(device, name)
    const key = known ? 'known:' + hash(device) + name : 'new:' + name
    const count = failures.get(key) ?? { start: now, n: 0 }
    ensure(count.n < (known ? 20 : 10), 'Too many attempts. Try again in a minute.', 429)
    // Count first and give the attempt back on success. Parallel guesses get no extra tries.
    count.n++
    failures.set(key, count)
    return () => {
      count.n--
    }
  }
  app.get('/api/health', (_, res) => {
    try {
      store.get('SELECT id FROM projects LIMIT 1')
      res.json({ ok: true, version: manifest.version })
    } catch {
      res.status(503).json({ ok: false })
    }
  })
  app.get('/api/me', (req, res) => {
    const s = session(req)
    if (!s) return res.json({ first: first() })
    res.json({
      user: { id: s.id, name: s.name, passkey: !!store.user(s.id).credential },
      projects: store.all(
        "SELECT id,name,role,COALESCE(state,'active') AS state FROM projects JOIN members ON members.project=id LEFT JOIN lifecycle ON lifecycle.project=id WHERE user=? AND (role='owner' OR COALESCE(state,'active')='active') ORDER BY projects.rowid DESC",
        s.id,
      ),
      localPassword,
      origin,
    })
  })
  app.post('/api/login', async (req, res) => {
    const body = credentials.parse(req.body)
    const succeeded = attempt(req, body.name)
    const invitation = () => {
      if (!body.invite) return
      const invite = store.get<{ name: string; role: Role; project: string }>(
        'SELECT * FROM invites WHERE token=? AND expires>?',
        hash(body.invite),
        Date.now(),
      )
      ensure(
        invite?.name === body.name,
        'This invitation has expired, was used, or names another person. Ask for a new one.',
        403,
      )
      return invite
    }
    // Check the invitation before the password, so the answer never tells
    // whether an account exists.
    const invited = invitation()
    const prev = store.get<User>('SELECT * FROM users WHERE name=?', body.name)
    const digest = prev ? prev.password : await passwordHash(body.password)
    if (prev) ensure(await verifyPassword(body.password, digest), 'Could not sign in', 401)
    else ensure((!remote && first()) || invited, 'Could not sign in', 401)
    const key = store.tx(() => {
      if (prev) ensure(store.user(prev.id).password === digest, 'Sign in again', 401)
      const invite = invitation()
      const userId = prev?.id ?? uid()
      if (!prev) {
        ensure((!remote && first()) || invite, 'Could not sign in', 401)
        ensure(!store.get('SELECT id FROM users WHERE name=?', body.name), 'Try signing in again', 409)
        store.run('INSERT INTO users(id,name,password) VALUES(?,?,?)', userId, body.name, digest)
        store.run('INSERT OR IGNORE INTO platform(singleton,owner) VALUES(1,?)', userId)
      }
      if (invite) {
        ensure(
          !store.get('SELECT * FROM members WHERE project=? AND user=?', invite.project, userId),
          'This person is already a member',
        )
        store.run('INSERT INTO members VALUES(?,?,?)', invite.project, userId, invite.role)
        store.run('DELETE FROM invites WHERE token=?', hash(body.invite!))
        const { name, role } = invite
        store.access(invite.project, name, 'joined', { user: userId, name, role })
      }
      const device = cookieValue(req, deviceCookie)
      return {
        session: store.createSession(userId),
        device: device && store.device(device, body.name) ? undefined : store.createDevice(userId),
        project: invite ? invite.project : undefined,
      }
    })
    succeeded()
    const settings = { httpOnly: true, sameSite: 'strict', secure, path: '/' } as const
    res.cookie(cookie, key.session, { ...settings, maxAge: 604800000 })
    if (key.device) res.cookie(deviceCookie, key.device, { ...settings, maxAge: deviceDays * 86400000 })
    res.json({ ok: true, project: key.project })
  })
  app.post('/api/logout', (req, res) => {
    const s = requireUser(req)
    store.run('DELETE FROM sessions WHERE sid=?', s.sid)
    res.clearCookie(cookie, { httpOnly: true, sameSite: 'strict', secure, path: '/' }).json({ ok: true })
  })
  app.post('/api/projects', (req, res) => {
    const s = requireUser(req)
    refuseSecret(req.body)
    const body = z
      .object({ name: title, graph: graphSchema.default([]), language: languageSchema.default('en') })
      .strict()
      .parse(req.body)
    const p = initialize(
      body.name,
      body.graph,
      {
        user: s.id,
        name: s.name,
        role: 'owner',
        channel: 'web',
      },
      body.language,
    )
    store.tx(() => {
      store.save(p, store.projectBytes)
      store.run('INSERT INTO members VALUES(?,?,?)', p.id, s.id, 'owner')
    })
    res.json({ id: p.id })
  })
  const technical = (pid: string) =>
    store.all('SELECT * FROM evaluations WHERE project=? ORDER BY time DESC LIMIT 100', pid)
  app.get('/api/projects/:project', (req, res) => {
    const { pid, a, u } = access(req)
    const lifecycle = store.lifecycle(pid)
    if (lifecycle.state !== 'active') {
      const { name, language } = store.read(pid)
      return res.json({
        p: { id: pid, name, language, branches: [], candidates: [], releases: [], events: [] },
        lifecycle,
        ...(a.role === 'owner' ? { size: store.bytes(pid) } : {}),
        role: a.role,
        refusals: [],
        access: [],
        members: [],
        keys: [],
        evaluations: [],
        calls: 0,
        quotas: {},
      })
    }
    const p = withoutFindings(withoutShown(store.read(pid)))
    const members = store.all(
      'SELECT user,role,name,credential IS NOT NULL AS passkey FROM members JOIN users ON id=user WHERE project=?',
      pid,
    )
    const keys = store.all(
      'SELECT substr(token,1,16) AS id,scope,expires,label,lastUsed,user FROM keys WHERE project=? AND (user=? OR ?=1) AND expires>? ORDER BY expires DESC',
      pid,
      u.id,
      Number(a.role === 'owner'),
      Date.now(),
    )
    // Technical records of the checks. A viewer reads their outcome in the version itself.
    const evaluations = (a.role === 'viewer' ? [] : technical(pid)).map((v: any) => ({
      ...v,
      result: v.result ? JSON.parse(v.result) : null,
      assignment: v.assignment ? JSON.parse(v.assignment) : null,
    }))
    const owner = a.role === 'owner'
    const models = routes(store, p)
    const admin = owner && isAdmin(store, u.id)
    const config = routing(store)
    const tasks = { ...config.tasks }
    if (!owner) {
      tasks.draft = null
      tasks.vision = null
      if (!tasks.decision?.local) tasks.decision = null
      delete p.models
      models.llm = models.llmHost = models.gemini = models.jev = null
      models.localDraft = false
    }
    res.json({
      lifecycle,
      ...(owner ? { size: store.bytes(pid) } : {}),
      models,
      tasks,
      // Whose earlier answers count in a draft. Everybody sees the same state.
      checkedBy: config.tasks.decision && {
        provider: config.tasks.decision.provider,
        model: config.tasks.decision.model,
      },
      platform: admin ? config : undefined,
      available: owner ? { ...configured(), limit: config.limit } : undefined,
      policy: owner
        ? {
            ...policy(p),
            limit: policy(p).limit === null ? null : models.limit,
            mcpCompare: Boolean(
              policy(p).mcpCompare && models.local && tasks.decision?.provider === 'local',
            ),
          }
        : undefined,
      p: req.query.compact === '1' ? pack(p) : p,
      role: a.role,
      refusals: owner ? store.refusals(pid) : [],
      access: owner ? store.accessChanges(pid) : [],
      members,
      keys,
      evaluations,
      calls: countExternal(store, pid),
      dailyLimits: owner && !!config.daily,
      quotas: owner
        ? Object.fromEntries(
            Object.entries(tasks).flatMap(([job, t]) =>
              t && !t.local ? [[job, allowance(store, p, t)]] : [],
            ),
          )
        : {},
    })
  })
  // A sign-in proxy leaves exactly these paths open and can limit them. Another
  // case or a trailing slash must not reach the same code around that limit.
  const open = express.Router({ strict: true, caseSensitive: true })
  app.use(open)
  // One key must not keep the studio busy for everybody else. Whatever it writes stays
  // for good, so it writes less often than it reads.
  const sender = (token: string) => {
    const { project, a } = store.client(token)
    return { project, person: a.user, connection: project + a.connection }
  }
  // The key can be revoked while its request waits.
  const turn = (token: string, place: Place, answer: () => unknown) =>
    place.turn(() => {
      store.client(token)
      return answer()
    })
  function counted(req: Request) {
    const token = req.get('Authorization') ?? ''
    const from = sender(token)
    limit('calls:' + hash(token), 600)
    return { token, from }
  }
  open.post('/mcp', async (req, res) => {
    const { token, from } = counted(req)
    const place = line.enter(from, res)
    const text = await receive(req, place.count)
    return turn(token, place, () => {
      // Taken apart, a body needs many times its size, so this waits for its turn too.
      const body = JSON.parse(text)
      ensure(body && typeof body === 'object' && !Array.isArray(body), 'Send one request at a time')
      if (['report', 'review_report', 'prepare'].includes(body.params?.name))
        limit('write:' + hash(token), 60)
      return mcp(req, res, body, store, origin)
    })
  })
  open.get('/mcp', (req, res) => {
    // Without a version it has nothing to say to anybody.
    if (!Object.keys(req.query).length) return specFile(req, res, store, limit)
    const token = req.get('Authorization') ?? ''
    const from = sender(token)
    return turn(token, line.enter(from, res, true), () => specFile(req, res, store, limit))
  })
  app.get('/api/projects/:project/development', (req, res) => {
    const { pid, a } = access(req)
    const p = store.view(pid)
    const now = Date.now()
    const running = runningVersion(store, p, a.role === 'owner', now)
    const latest = developmentOf(p, now)
    // Only the page of the work draws it. The scheme changes rarely, so whoever has it says so.
    const shown = req.query.shown === undefined || !latest ? undefined : shownOf(p, latest.release)
    if (shown?.scheme && String(shown.scheme.time) === req.query.shown) delete shown.scheme
    // `taken` has the sum of the links.
    if (shown) shown.runs = shown.runs.map(({ went: _, ...r }) => r)
    res.json({
      now,
      // What it is about now, and what an approval would do.
      latest: latest ?? null,
      ...(shown && { shown }),
      next: next(p, running),
      sending: sendingWait(p, running) ?? null,
      running,
      connections: workConnections(store, pid, now),
      earlier: earlierResults(store, pid),
    })
  })
  app.post('/api/projects/:project/development', (req, res) => {
    const { pid, a } = access(req)
    const { intent, ...body } = sending.extend({ intent: id }).parse(req.body)
    ensure(a.role === 'owner', 'Owner only', 403)
    refuseSecret(body)
    const request = { type: 'send', digest: hash(stableJson(body)) }
    store.tx(() =>
      // If its answer was lost, the same decision comes again and decides nothing twice.
      store.once(pid, a, intent, request, () => {
        const p = store.read(pid)
        const now = Date.now()
        send(p, a, body, now, runningVersion(store, p, true, now))
        // A decision of the owner works in a full project too.
        store.save(p)
        return {}
      }),
    )
    res.json({})
  })
  app.post('/api/projects/:project/development/stop', (req, res) => {
    const { pid, a } = access(req)
    const { intent, ...body } = stopping.extend({ intent: id }).parse(req.body)
    ensure(a.role === 'owner', 'Owner only', 403)
    refuseSecret(body)
    const request = { type: 'stop', digest: hash(stableJson(body)) }
    store.tx(() =>
      // As with sending: a repeated request stops once, and a full project does not prevent it.
      store.once(pid, a, intent, request, () => {
        const p = store.read(pid)
        stop(p, a, body)
        store.save(p)
        return {}
      }),
    )
    res.json({})
  })
  // Everybody who can read drafts can read what the executor has said about them.
  const reviewed = z.union([
    z.object({ branch: id, review: id.optional() }).strict(),
    z.object({ candidate: id, review: id.optional() }).strict(),
  ])
  app.get('/api/projects/:project/reviews', (req, res) => {
    const { pid } = access(req)
    const p = store.view(pid)
    const { review, ...of } = reviewed.parse(req.query)
    const all = reviewsOf(p, of)
    // Without a choice the last report, also while a new request waits.
    const shown = review ? find(all, review) : all.find((r) => r.report)
    const open = openReview(p)
    const now = Date.now()
    res.json({
      now,
      reviews: all.map((r) => reviewBrief(p, r, of)),
      ...(shown?.report && { report: { review: shown.id, ...reviewDetails(p, shown, of) } }),
      // The one request of the project, which can be about another version.
      open: open ? reviewBrief(p, open) : null,
      connections: workConnections(store, pid, now),
    })
  })
  app.post('/api/projects/:project/reviews', (req, res) => {
    const { pid, a } = access(req)
    const { intent, request } = z.object({ intent: id, request: reviewRequest }).strict().parse(req.body)
    ensure(a.role === 'owner', 'Owner only', 403)
    store.active(pid)
    refuseSecret(request)
    const digest = hash(stableJson(request))
    const result = store.tx(() =>
      store.once(pid, a, intent, { type: 'review', digest }, () => {
        const p = store.read(pid)
        const review = requestReview(p, a, request, Date.now())
        // To withdraw it works in a full project too. A report would have no room there.
        store.save(p, request.op === 'send' ? store.projectBytes : Infinity)
        return { review }
      }),
    )
    res.json(result)
  })
  type UserSession = ReturnType<typeof requireUser>
  async function confirmationOptions(u: UserSession) {
    const key = credential(store.user(u.id))
    ensure(key || localPassword, 'Register a passkey in settings', 403)
    const options = key
      ? await generateAuthenticationOptions({
          rpID,
          userVerification: 'required',
          allowCredentials: [{ id: key.id, transports: key.transports }],
          timeout: 300000,
        })
      : undefined
    return options
  }
  async function authenticate(req: Request, u: UserSession, challenge: string | null, code: string) {
    try {
      return await proven(req, u, challenge, code)
    } catch (e) {
      const { pid, a } = access(req)
      if (e instanceof Problem && e.status === 403)
        store.refused(pid, a.name, 'confirmationFailed', e.message)
      throw e
    }
  }
  async function proven(req: Request, u: UserSession, challenge: string | null, code: string) {
    const user = store.user(u.id)
    const key = credential(user)
    let nextCounter: number | undefined
    if (key && challenge) {
      const verified = await verifyAuthenticationResponse({
        credential: key,
        response: req.body.response,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      }).catch(() => null)
      ensure(verified?.verified, 'Confirmation rejected', 403)
      nextCounter = verified.authenticationInfo.newCounter
    } else {
      ensure(
        !key &&
          localPassword &&
          challenge === null &&
          (await verifyPassword(password.parse(req.body.password), user.password)),
        'Invalid confirmation',
        403,
      )
    }
    return () => {
      ensure(user.credential === store.user(u.id).credential, 'Conditions changed', 409)
      if (key && nextCounter !== undefined) {
        const saved = JSON.parse(user.credential!)
        store.run(
          'UPDATE users SET credential=? WHERE id=?',
          JSON.stringify({ ...saved, counter: nextCounter }),
          u.id,
        )
      }
      // An expired or consumed challenge must roll back all writes.
      store.proof(u.sid, code)
      store.run('DELETE FROM challenges WHERE id=?', code)
    }
  }
  const ownerAction = z.object({ intent: id, cmd: ownerCommand })
  app.post('/api/projects/:project/manage/confirm', async (req, res) => {
    const { pid, a, u } = access(req)
    personal(a)
    limit('manage:' + u.id)
    const { intent, cmd } = ownerAction.parse(req.body)
    // Archiving and deleting name the project, which could hold the blocked text for long.
    if (cmd.op === 'versionSource') refuseSecret(cmd.url)
    const options = await confirmationOptions(u)
    res.json({
      ...store.challenge(u.sid, {
        op: 'manage',
        pid,
        intent,
        digest: hash(JSON.stringify(cmd)),
        challenge: options?.challenge ?? null,
      }),
      options,
    })
  })
  app.post('/api/projects/:project/manage', async (req, res) => {
    const { pid, a, u } = access(req)
    personal(a)
    ensure(!req.get('authorization'), 'Personal session required', 403)
    const { intent, cmd } = ownerAction.parse(req.body)
    // Archiving and deleting name the project, which could hold the blocked text for long.
    if (cmd.op === 'versionSource') refuseSecret(cmd.url)
    const digest = hash(JSON.stringify(cmd))
    const request = { manage: digest }
    const prior = store.get<{ request: string; result: string }>(
      'SELECT request,result FROM receipts WHERE project=? AND user=? AND intent=?',
      pid,
      a.user,
      intent,
    )
    if (prior) {
      ensure(JSON.parse(prior.request).manage === digest, 'This request ID is already in use', 409)
      return res.json(JSON.parse(prior.result))
    }
    limit('manage-verify:' + u.id)
    const code = id.parse(req.body.code)
    const proof = store.proof(u.sid, code)
    ensure(
      proof.op === 'manage' && proof.pid === pid && proof.intent === intent && proof.digest === digest,
      'Conditions do not match',
      403,
    )
    const commitProof = await authenticate(req, u, proof.challenge, code)
    res.json(
      store.tx(() => {
        const current = access(req)
        personal(current.a)
        ensure(current.u.sid === u.sid, 'Session changed', 403)
        return store.once(pid, a, intent, request, () => {
          commitProof()
          return manage(store, store.read(pid), a, cmd, Date.now())
        })
      }),
    )
  })
  app.get('/api/projects/:project/history', (req, res) => {
    const { pid, a } = access(req)
    personal(a)
    res.set('Content-Disposition', 'attachment; filename="baag-history.json"')
    res.json(historyFile(store.read(pid)))
  })
  app.post('/api/projects/:project/preview', (req, res) => {
    const { pid } = access(req)
    const { base, branches, scope } = selection.parse(req.body)
    res.json(draftReport(store.read(pid), base, branches, scope))
  })
  app.get('/api/projects/:project/prototype', (req, res) => {
    const { pid } = access(req)
    const html = prototype(store.read(pid), req.query)
    res.set(
      'Content-Security-Policy',
      "sandbox allow-scripts; default-src 'none'; base-uri 'none'; script-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'self'; style-src 'unsafe-inline'",
    )
    res.type('html').send(html)
  })
  const release = (req: Request) => z.coerce.number().int().positive().parse(req.params.release)
  app.get('/api/projects/:project/earlier/:release', (req, res) => {
    res.json(earlierResult(store, access(req).pid, release(req)))
  })
  app.get('/api/projects/:project/earlier/:release/image/:width', (req, res) => {
    const { pid } = access(req)
    const width = z.enum(['390', '1280']).parse(req.params.width)
    const image = earlierImage(store, pid, release(req), width === '390')
    res.set('Content-Security-Policy', "sandbox; default-src 'none'")
    res.type('image/jpeg').send(image)
  })
  app.get('/api/projects/:project/earlier/:release/file', (req, res) => {
    const { pid, a } = access(req)
    personal(a)
    const { body, name } = earlierFile(store, pid, release(req))
    // Never serve generated code as a page under the studio origin.
    res.set('Content-Disposition', 'attachment; filename="' + name + '"')
    res.set('Content-Security-Policy', "sandbox; default-src 'none'")
    res.type('text/plain').send(body)
  })
  app.get('/api/projects/:project/releases/:number/export', (req, res) => {
    const { pid, a } = access(req)
    personal(a)
    res.json(released(store.read(pid), z.coerce.number().int().positive().parse(req.params.number)))
  })
  app.post('/api/projects/:project/change', (req, res) => {
    const { pid, a } = access(req)
    const { intent, cmd } = z.object({ intent: id, cmd: action }).strict().parse(req.body)
    const result = store.act(pid, a, intent, cmd)
    res.json('rev' in result ? result : withLatest(store.read(pid), result))
  })
  app.post('/api/projects/:project/connect', (req, res) => {
    const { pid, u, a } = access(req)
    const body = z
      .discriminatedUnion('op', [
        z.object({ op: z.literal('invite'), name: loginName, role: z.enum(['editor', 'viewer']) }),
        z.object({ op: z.literal('role'), user: id, role: z.enum(['viewer', 'editor', 'remove']) }),
        z.object({
          op: z.literal('key'),
          scope: z.enum(['read', 'write', 'work']),
          label: title.max(60).default('MCP'),
        }),
        z.object({ op: z.literal('revoke'), key: id }),
      ])
      .parse(req.body)
    refuseSecret(body)
    // Without the key. The ID is the one that the reports of the connection have.
    const connected = (user: string, scope: string, label: string) => ({
      connection: connectionId(user, scope, label),
      scope,
      label,
      person: store.user(user).name,
    })
    const value = store.tx(() => {
      const p = store.read(pid),
        key = secret()
      let token = ''
      let keysLeft = 0
      if (body.op === 'invite') {
        personal(a)
        ensure(
          !store.get(
            'SELECT 1 FROM members JOIN users ON id=user WHERE project=? AND name=?',
            pid,
            body.name,
          ),
          'This person is already a member',
          409,
        )
        store.run('DELETE FROM invites WHERE project=? AND name=?', pid, body.name)
        store.run(
          'INSERT INTO invites VALUES(?,?,?,?,?)',
          hash(key),
          pid,
          body.name,
          body.role,
          Date.now() + 172800000,
        )
        store.access(pid, u.name, 'invited', { name: body.name, role: body.role })
        token = key
      } else if (body.op === 'role') {
        personal(a)
        const old = store.agent(pid, body.user)
        if (old.role === 'owner') {
          ensure(
            store.all("SELECT user FROM members WHERE project=? AND role='owner'", pid).length > 1,
            'A project always keeps at least one owner',
            409,
          )
        }
        if (body.role === 'remove')
          store.run('DELETE FROM members WHERE user=? AND project=?', body.user, pid)
        else store.run('UPDATE members SET role=? WHERE user=? AND project=?', body.role, body.user, pid)
        store.run('DELETE FROM keys WHERE user=? AND project=?', body.user, pid)
        // An invitation that is still open would undo this.
        store.run('DELETE FROM invites WHERE project=? AND name=?', pid, old.name)
        const { name, role } = old
        if (body.role === 'remove')
          store.access(pid, u.name, 'removed', { user: body.user, name, from: role })
        else store.access(pid, u.name, 'role', { user: body.user, name, from: role, to: body.role })
      } else if (body.op === 'key') {
        const expires = Date.now() + 2592000000
        ensure(body.scope === 'read' || a.role !== 'viewer', 'Insufficient permissions', 403)
        store.run(
          'INSERT INTO keys(token,project,user,scope,expires,label) VALUES(?,?,?,?,?,?)',
          hash(key),
          pid,
          u.id,
          body.scope,
          expires,
          body.label,
        )
        token = key
        const { scope, label } = body
        store.access(pid, u.name, 'connected', { ...connected(u.id, scope, label), expires })
      } else {
        const found = store.get<{ user: string; scope: string; label: string }>(
          'SELECT user,scope,label FROM keys WHERE project=? AND substr(token,1,16)=?',
          pid,
          body.key,
        )
        const result = store.run(
          'DELETE FROM keys WHERE project=? AND (user=? OR ?=1) AND substr(token,1,16)=?',
          pid,
          u.id,
          Number(a.role === 'owner'),
          body.key,
        )
        ensure(result.changes === 1, 'Connection not found', 404)
        const { user, scope, label } = found!
        // A connection can have several keys, and it ends with the last one.
        const { keys } = store.get<{ keys: number }>(
          'SELECT count(*) AS keys FROM keys WHERE project=? AND user=? AND scope=? AND label=? AND expires>?',
          pid,
          user,
          scope,
          label,
          Date.now(),
        )!
        keysLeft = keys
        store.access(pid, u.name, 'revoked', { ...connected(user, scope, label), ...(keys && { keys }) })
      }
      logEvent(
        p,
        u.name,
        {
          invite: 'Invitation created',
          role: 'Member access updated',
          key: 'MCP token created',
          revoke: keysLeft ? 'One key of an MCP connection revoked' : 'MCP disconnected',
        }[body.op],
      )
      store.save(p)
      return { token }
    })
    res.json(value)
  })

  app.post('/api/passkey/start', async (req, res) => {
    const s = requireUser(req)
    limit('key:' + s.id)
    const user = store.user(s.id)
    ensure(
      !user.credential && (await verifyPassword(password.parse(req.body.password), user.password)),
      'Could not confirm registration',
      403,
    )
    const options = await generateRegistrationOptions({
      rpID,
      rpName: 'BAAG',
      userID: new TextEncoder().encode(user.id),
      userName: s.name,
      attestationType: 'none',
      authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
    })
    res.json({ ...store.challenge(s.sid, { op: 'register', challenge: options.challenge }), options })
  })
  app.post('/api/passkey/finish', async (req, res) => {
    const s = requireUser(req)
    const code = id.parse(req.body.code)
    const proof = store.proof(s.sid, code)
    ensure(proof.op === 'register', 'Wrong request type')
    const result = await verifyRegistrationResponse({
      response: req.body.response,
      expectedChallenge: proof.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    }).catch(() => null)
    ensure(result?.verified, 'Passkey verification failed', 403)
    const key = result.registrationInfo.credential
    store.tx(() => {
      store.proof(s.sid, code)
      ensure(!store.user(s.id).credential, 'Passkey already registered')
      store.run(
        'UPDATE users SET credential=? WHERE id=?',
        JSON.stringify({ ...key, publicKey: Buffer.from(key.publicKey).toString('base64url') }),
        s.id,
      )
      store.run('DELETE FROM challenges WHERE sid=?', s.sid)
    })
    res.json({ ok: true })
  })
  const approval = z.object({ candidate: id, review: z.number().int().positive(), intent: id })
  app.post('/api/projects/:project/confirm', async (req, res) => {
    const { pid, u, a } = access(req)
    personal(a)
    const body = approval.parse(req.body)
    const p = store.read(pid),
      c = find(p.candidates, body.candidate)
    ready(p, c)
    const target = nameOf(mayApprove(p, runningVersion(store, p, true, Date.now())))
    ensure(body.review === c.review, 'The review has changed', 409)
    const connections = workConnections(store, pid, Date.now())
    const replaces = replaceable(p)
    const options = await confirmationOptions(u)
    res.json({
      ...store.challenge(u.sid, {
        op: 'publish',
        ...body,
        pid,
        target,
        latest: standing(p),
        takers: connections.map((k) => k.id),
        challenge: options?.challenge ?? null,
      }),
      target,
      // Whoever builds this edition without reports has to read the release again.
      ...(replaces && { replaces }),
      // The release goes into development at once, and these take it.
      connections,
      // The page can be older than the draft, so the owner sees what is true now.
      laterWork: laterWork(store.read(pid), c),
      options,
    })
  })

  app.post('/api/projects/:project/receipt', (req, res) => {
    const { pid, a } = access(req)
    personal(a)
    const body = approval.parse(req.body)
    const receipt = store.get<{ request: string; result: string }>(
      'SELECT request,result FROM receipts WHERE project=? AND user=? AND intent=?',
      pid,
      a.user,
      body.intent,
    )
    ensure(receipt, 'No release recorded yet. Refresh history before retrying.', 404)
    const saved = JSON.parse(receipt.request)
    ensure(
      saved.type === 'publish' && saved.candidate === body.candidate && saved.review === body.review,
      'Different confirmation request',
      409,
    )
    res.json(JSON.parse(receipt.result))
  })
  app.post('/api/projects/:project/publish', async (req, res) => {
    const { pid, u, a } = access(req)
    personal(a)
    ensure(!req.get('authorization'), 'Personal session required', 403)
    const body = approval.parse(req.body)
    const request = { ...body, type: 'publish' }
    function prior() {
      const receipt = store.get<{ result: string; request: string }>(
        'SELECT result,request FROM receipts WHERE project=? AND user=? AND intent=?',
        pid,
        a.user,
        body.intent,
      )
      if (!receipt) return
      ensure(
        JSON.parse(receipt.request).type === 'publish' &&
          JSON.parse(receipt.request).candidate === body.candidate &&
          JSON.parse(receipt.request).review === body.review,
        'This request ID is already in use',
        409,
      )
      return JSON.parse(receipt.result) as Release
    }
    const existing = prior()
    if (existing) return res.json(existing)
    limit('release:' + u.id)
    const code = id.parse(req.body.code)
    const proof = store.proof(u.sid, code)
    ensure(
      proof.op === 'publish' &&
        proof.pid === pid &&
        proof.intent === body.intent &&
        proof.candidate === body.candidate &&
        proof.review === body.review,
      'Conditions do not match',
      403,
    )
    const commitProof = await authenticate(req, u, proof.challenge, code)
    const receipt = store.tx(() => {
      const current = access(req)
      personal(current.a)
      ensure(current.u.sid === u.sid, 'Session changed', 403)
      return store.once(pid, a, body.intent, request, () => {
        const p = store.read(pid),
          c = find(p.candidates, body.candidate)
        const now = Date.now()
        const reading = runningVersion(store, p, true, now)
        ensure(c.review === body.review, 'Conditions changed', 409)
        const target = nameOf(mayApprove(p, reading))
        // Any change counts, also one after which the approval would be allowed and get the same number.
        // A confirmation of an earlier version of the studio does not say how the release was.
        ensure(
          equal(standing(p), proof.latest),
          'The latest release has changed since you requested the confirmation. Release progress shows its present state. You can confirm again.',
          409,
        )
        ensure(target === proof.target, 'Conditions changed', 409)
        // The owner has confirmed who takes the release, and saw exactly these.
        ensure(
          equal(
            workConnections(store, pid, now).map((k) => k.id),
            proof.takers,
          ),
          'The connections that take the release have changed. Look at them and confirm again.',
          409,
        )
        const result = publish(p, c, a, body.intent, now, reading)
        commitProof()
        store.save(p)
        return result
      })
    })
    res.json(receipt)
  })
  app.post('/api/projects/:project/providers', (req, res) => {
    const { a } = access(req)
    updatePlatform(store, a, req.body)
    res.json({ ok: true })
  })
  app.get('/api/projects/:project/providers/:provider/models', async (req, res) => {
    const { a } = access(req)
    res.json({ models: await availableModels(store, a, req.params.provider) })
  })
  app.post('/api/projects/:project/models', (req, res) => {
    const { pid, a } = access(req)
    setPolicy(store, pid, a, req.body)
    res.json({ ok: true })
  })
  app.post('/api/projects/:project/inspect', async (req, res) => {
    const { pid } = access(req)
    res.json(await inspect(store, pid, () => access(req).a, req.body))
  })
  app.post('/api/projects/:project/evaluate', async (req, res) => {
    const { pid, a } = access(req)
    const result = await evaluateModel(store, pid, a, evaluation.parse(req.body))
    access(req)
    res.json(result)
  })
  app.use('/mcp', (_, res) => res.sendStatus(405))
  app.use(
    express.static('dist', {
      index: 'index.html',
      setHeaders: (res) => {
        res.removeHeader('Cache-Control')
      },
    }),
  )
  app.use((err: unknown, _: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return res.end()
    if (err instanceof Problem)
      return res.status(err.status).json({ error: err.message, ...(err.sent && { sent: true }) })
    if (err instanceof z.ZodError)
      return res.status(400).json({
        error: err.issues
          .map((i) => i.path.join('.') + ' ' + i.message)
          .slice(0, 3)
          .join(' · '),
      })
    if (err instanceof SyntaxError) return res.status(400).json({ error: 'Invalid request body' })
    if ((err as { status?: number })?.status === 413)
      return res.status(413).json({ error: 'Request too large' })
    console.error('Unhandled error', err instanceof Error ? err.name : 'unknown')
    res.status(500).json({ error: 'Server error. Check the status of the operation.' })
  })
  return app
}
