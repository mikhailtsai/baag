import manifest from '../package.json' with { type: 'json' }
import { automationStatus, queueRelease, revokeAutomation } from './delivery/automation.ts'
import { studioHeader, studioOrigin } from './origin.ts'
import { languageSchema } from './languages.ts'
import { inspect } from './inspect-api.ts'
import { availableModels } from './catalog.ts'
import { isAdmin, routing, updatePlatform } from './providers.ts'
import { historyBundle, importHistory } from './transfer.ts'
import { prototype, draftReport, selection } from './prototype.ts'
import { recordCommand, recordAction, records } from './delivery/records.ts'
import { live } from './delivery/installation.ts'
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
import { id, ensure, uid, title, Problem, graphSchema } from './graph.ts'
import {
  action,
  initialize,
  laterWork,
  find,
  logEvent,
  personal,
  ready,
  publish,
  type Role,
  type Release,
} from './workflow.ts'
import {
  credential,
  deviceDays,
  Store,
  hash,
  passwordHash,
  secret,
  verifyPassword,
  type User,
  connectionId,
} from './store.ts'
import { dropTasks, newsAfter } from './progress.ts'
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
import {
  control,
  fleet,
  progress,
  readRun,
  reconcile,
  status as deliveryStatus,
} from './delivery/control.ts'
import { ownerCommand } from './delivery/protocol.ts'
import { artifact, frame, receive } from './delivery/worker-api.ts'
import { proof } from './delivery/results.ts'
import { mcp } from './mcp.ts'
import { maxProjectBytes } from './limits.ts'

const loginName = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .transform((s) => s.toLowerCase())
const password = z.string().min(10, 'Use at least 10 characters').max(256)
const credentials = z.object({ name: loginName, password, invite: id.optional() }).strict()
export function createApp(store: Store, origin: string, localPassword = false) {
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
    })
    if (secure && !('encrypted' in req.socket && req.socket.encrypted)) return res.sendStatus(403)
    if (req.get('host') !== url.host || (req.get('origin') && req.get('origin') !== origin))
      return res.sendStatus(403)
    if (req.path.startsWith('/api') || req.path === '/mcp') res.set('Cache-Control', 'no-store')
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
  app.use(['/api/transfer', '/api/projects'], signedIn, express.json({ limit: maxProjectBytes }))
  app.post('/api/transfer', (req, res) => {
    res.json(importHistory(store, requireUser(req).id, req.body))
  })
  app.use(express.json({ limit: '3mb' }))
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
          [base + '/delivery', base + '/delivery/confirm'].includes(route) &&
          ['restoreProject', 'closeProject'].includes(req.body?.cmd?.op))
      ensure(allowed && a.role === 'owner', 'Project closed', 409)
    }
    return { pid, u, a }
  }
  const first = () => !store.get('SELECT id FROM users LIMIT 1')
  const throttled = new Map<string, { start: number; n: number }>()
  function limit(address: string) {
    const now = Date.now()
    const val = throttled.get(address)
    if (!val || now - val.start >= 60000) throttled.set(address, { start: now, n: 1 })
    else ensure(++val.n <= 20, 'Too many attempts. Try again in a minute.', 429)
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
      store.save(p)
      store.run('INSERT INTO members VALUES(?,?,?)', p.id, s.id, 'owner')
    })
    res.json({ id: p.id })
  })
  app.get('/api/projects/:project', (req, res) => {
    const { pid, a, u } = access(req)
    const lifecycle = store.lifecycle(pid)
    if (lifecycle.state !== 'active') {
      const { name, language } = store.read(pid)
      return res.json({
        p: { id: pid, name, language, branches: [], candidates: [], releases: [], events: [] },
        lifecycle,
        role: a.role,
        members: [],
        keys: [],
        evaluations: [],
        calls: 0,
        quotas: {},
      })
    }
    const p = store.read(pid)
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
    const evaluations = store
      .all('SELECT * FROM evaluations WHERE project=? ORDER BY time DESC LIMIT 100', pid)
      .map((v: any) => ({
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
      models,
      tasks,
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
  app.post('/api/runner', (req, res) => {
    if (req.body?.message?.op === 'join') limit('pair')
    res.json(receive(store, origin, req.body))
  })
  app.get('/api/projects/:project/delivery/progress', (req, res) => {
    const { pid } = access(req)
    res.json(progress(store, store.read(pid), Date.now()) ?? null)
  })
  app.get('/api/projects/:project/delivery', (req, res) => {
    const { pid, a } = access(req)
    res.json(store.tx(() => deliveryStatus(store, store.read(pid), a.role === 'owner', Date.now())))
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
  const deliveryAction = z.object({ intent: id, cmd: ownerCommand })
  app.post('/api/projects/:project/delivery/confirm', async (req, res) => {
    const { pid, a, u } = access(req)
    personal(a)
    limit('delivery:' + u.id)
    const { intent, cmd } = deliveryAction.parse(req.body)
    const options = await confirmationOptions(u)
    res.json({
      ...store.challenge(u.sid, {
        op: 'delivery',
        pid,
        intent,
        digest: hash(JSON.stringify(cmd)),
        challenge: options?.challenge ?? null,
      }),
      options,
    })
  })
  app.post('/api/projects/:project/delivery', async (req, res) => {
    const { pid, a, u } = access(req)
    personal(a)
    ensure(!req.get('authorization'), 'Personal session required', 403)
    const { intent, cmd } = deliveryAction.parse(req.body)
    const digest = hash(JSON.stringify(cmd))
    const request = { delivery: digest }
    const prior = store.get<{ request: string; result: string }>(
      'SELECT request,result FROM receipts WHERE project=? AND user=? AND intent=?',
      pid,
      a.user,
      intent,
    )
    if (prior) {
      ensure(JSON.parse(prior.request).delivery === digest, 'This request ID is already in use', 409)
      return res.json(JSON.parse(prior.result))
    }
    let commitProof: (() => void) | undefined
    if (!['pause', 'cancel', 'revoke', 'drain'].includes(cmd.op)) {
      limit('delivery-verify:' + u.id)
      const code = id.parse(req.body.code)
      const proof = store.proof(u.sid, code)
      ensure(
        proof.op === 'delivery' &&
          proof.pid === pid &&
          proof.intent === intent &&
          proof.digest === digest,
        'Conditions do not match',
        403,
      )
      commitProof = await authenticate(req, u, proof.challenge, code)
    }
    res.json(
      store.tx(() => {
        const current = access(req)
        personal(current.a)
        ensure(current.u.sid === u.sid, 'Session changed', 403)
        return store.once(pid, a, intent, request, () => {
          commitProof?.()
          return control(store, store.read(pid), a, cmd, Date.now())
        })
      }),
    )
  })
  app.get('/api/projects/:project/history', (req, res) => {
    const { pid, a } = access(req)
    personal(a)
    res.set('Content-Disposition', 'attachment; filename="baag-history.json"')
    res.json(historyBundle(store.read(pid)))
  })
  app.post('/api/projects/:project/preview', (req, res) => {
    const { pid } = access(req)
    const { base, branches } = selection.parse(req.body)
    res.json(draftReport(store.read(pid), base, branches))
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
  app.get('/api/projects/:project/live/records', (req, res) => {
    const { pid, a } = access(req)
    res.json(store.tx(() => records(store, store.read(pid), a, Date.now())))
  })
  app.post('/api/projects/:project/live/records', (req, res) => {
    const { pid, a } = access(req)
    ensure(a.role !== 'viewer' && !req.get('authorization'), 'Read only', 403)
    const { intent, cmd } = z.object({ intent: id, cmd: recordCommand }).strict().parse(req.body)
    res.json(
      store.tx(() =>
        store.once(pid, a, intent, { records: cmd }, () =>
          recordAction(store, store.read(pid), a, cmd, Date.now()),
        ),
      ),
    )
  })
  app.get('/api/projects/:project/live', (req, res) => {
    const { pid, a } = access(req)
    const { ref, html, revision } = store.tx(() => live(store, store.read(pid), Date.now()))
    res.set('X-BAAG-Revision', String(revision))
    res.set('X-BAAG-Package', ref.digest)
    if (!ref.interactive) {
      personal(a)
      res.set(
        'Content-Disposition',
        'attachment; filename="package-r' + ref.release + (ref.repository ? '.baag.json"' : '.html.txt"'),
      )
      return res.type('text/plain').send(html)
    }
    res.set(
      'Content-Security-Policy',
      "sandbox allow-scripts; default-src 'none'; base-uri 'none'; script-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'",
    )
    return res.type('html').send(html)
  })
  app.get('/api/projects/:project/delivery/:release/frame/:width', (req, res) => {
    const { pid } = access(req)
    const release = z.coerce.number().int().positive().parse(req.params.release)
    const width = z.enum(['390', '1280']).parse(req.params.width)
    const run = readRun(store, pid, release)
    ensure(run, 'Build not found', 404)
    res.set('Content-Security-Policy', "sandbox; default-src 'none'")
    res.type('image/jpeg').send(frame(store, run, width === '390' ? 390 : 1280))
  })
  app.get('/api/projects/:project/delivery/:release/proof', (req, res) => {
    const { pid } = access(req)
    const run = readRun(store, pid, z.coerce.number().int().positive().parse(req.params.release))
    ensure(run, 'Build not found', 404)
    res.json(proof(store, run))
  })
  app.get('/api/projects/:project/delivery/:release/output', (req, res) => {
    const { pid, a } = access(req)
    personal(a)
    const release = z.coerce.number().int().positive().parse(req.params.release)
    const run = readRun(store, pid, release)
    ensure(run, 'Build not found', 404)
    // Never serve generated code as a page under the studio origin.
    res.set(
      'Content-Disposition',
      'attachment; filename="BAAG-R' +
        release +
        (run.repository || run.service || run.engine === 'agent' ? '.baag.json"' : '.html.txt"'),
    )
    res.set('Content-Security-Policy', "sandbox; default-src 'none'")
    res.type('text/plain').send(artifact(store, run))
  })
  app.get('/api/projects/:project/releases/:number/export', (req, res) => {
    const { pid, a } = access(req)
    personal(a)
    res.json(released(store.read(pid), z.coerce.number().int().positive().parse(req.params.number)))
  })
  app.post('/api/projects/:project/change', (req, res) => {
    const { pid, a } = access(req)
    const { intent, cmd } = z.object({ intent: id, cmd: action }).strict().parse(req.body)
    res.json(store.act(pid, a, intent, cmd))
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
        // compromised: what this connection confirmed so far no longer counts.
        z.object({ op: z.literal('revoke'), key: id, compromised: z.boolean().optional() }),
      ])
      .parse(req.body)
    const value = store.tx(() => {
      const p = store.read(pid),
        key = secret()
      let token = ''
      if (body.op === 'invite') {
        personal(a)
        store.run('DELETE FROM invites WHERE project=? AND name=?', pid, body.name)
        store.run(
          'INSERT INTO invites VALUES(?,?,?,?,?)',
          hash(key),
          pid,
          body.name,
          body.role,
          Date.now() + 172800000,
        )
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
          revokeAutomation(store, body.user, Date.now(), pid)
        }
        if (body.role === 'remove')
          store.run('DELETE FROM members WHERE user=? AND project=?', body.user, pid)
        else store.run('UPDATE members SET role=? WHERE user=? AND project=?', body.role, body.user, pid)
        store.run('DELETE FROM keys WHERE user=? AND project=?', body.user, pid)
      } else if (body.op === 'key') {
        ensure(body.scope === 'read' || a.role !== 'viewer', 'Insufficient permissions', 403)
        store.run(
          'INSERT INTO keys(token,project,user,scope,expires,label) VALUES(?,?,?,?,?,?)',
          hash(key),
          pid,
          u.id,
          body.scope,
          Date.now() + 2592000000,
          body.label,
        )
        token = key
      } else {
        const gone = store.get<{ user: string; scope: string; label: string }>(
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
        if (body.compromised && gone) {
          const { user, scope, label } = gone
          store.run(
            'DELETE FROM keys WHERE project=? AND user=? AND scope=? AND label=?',
            pid,
            user,
            scope,
            label,
          )
          p.distrusted = { ...p.distrusted, [connectionId(user, scope, label)]: Date.now() }
        }
      }
      logEvent(
        p,
        u.name,
        {
          invite: 'Invitation created',
          role: 'Member access updated',
          key: 'MCP token created',
          revoke: 'MCP disconnected',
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
    ensure(body.review === c.review, 'The review has changed', 409)
    const options = await confirmationOptions(u)
    const { settings, replacements: _, ...automation } = automationStatus(store, pid, true, Date.now())
    const recipients = settings ? [...settings.builders, ...settings.browsers] : []
    res.json({
      ...store.challenge(u.sid, {
        op: 'publish',
        ...body,
        pid,
        policyRevision: automation.revision,
        challenge: options?.challenge ?? null,
      }),
      automation: {
        ...automation,
        agents: settings?.agents,
        recipients: recipients.length
          ? fleet(store, pid)
              .filter((r) => recipients.includes(r.id))
              .map((r) =>
                [r.name, r.harness, r.model, r.account, r.id.slice(0, 12)].filter(Boolean).join(' · '),
              )
          : [],
      },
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
        ensure(c.review === body.review, 'Conditions changed', 409)
        const result = publish(p, c, a, body.intent, Date.now())
        reconcile(store, p, result.time)
        queueRelease(store, p, a, Number(proof.policyRevision ?? 0), result.time)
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
  // For a small program that wakes an agent only when something is new.
  app.get('/api/events', (req, res) => {
    const token = req.get('Authorization') ?? ''
    const { project } = store.client(token)
    store.used(token)
    const after = z.coerce.number().int().min(0).default(0).parse(req.query.after)
    res.json(newsAfter(store.read(project), after))
  })
  app.post('/api/projects/:project/tasks', (req, res) => {
    const { pid, a } = access(req)
    const { drop } = z.object({ drop: id }).strict().parse(req.body)
    ensure(a.role === 'owner', 'Owner only', 403)
    store.tx(() => {
      const keys = store.all<{ user: string; scope: string; label: string }>(
        'SELECT user,scope,label FROM keys WHERE project=? AND expires>?',
        pid,
        Date.now(),
      )
      ensure(
        !keys.some((k) => connectionId(k.user, k.scope, k.label) === drop),
        'This connection still works. Disconnect it first.',
        409,
      )
      const p = store.read(pid)
      dropTasks(p, drop, a)
      store.save(p)
    })
    res.json({})
  })
  app.post('/mcp', (req, res) => mcp(req, res, store, origin))
  app.use('/mcp', (_, res) => res.sendStatus(405))
  app.use(express.static('dist', { index: 'index.html' }))
  app.use((err: unknown, _: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return res.end()
    if (err instanceof Problem) return res.status(err.status).json({ error: err.message })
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
