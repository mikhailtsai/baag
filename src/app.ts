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
  find,
  logEvent,
  personal,
  ready,
  publish,
  head,
  ref,
  type Role,
  type Release,
} from './workflow.ts'
import { credential, Store, hash, passwordHash, secret, verifyPassword, type User } from './store.ts'
import { compare, configured, draft, providers } from './models.ts'
import { mcp } from './mcp.ts'

const loginName = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .transform((s) => s.toLowerCase())
const password = z.string().min(10, 'Нужно не менее 10 символов').max(256)
const credentials = z.object({ name: loginName, password, invite: id.optional() }).strict()
export function createApp(store: Store, origin: string, localPassword = false) {
  const app = express()
  const url = new URL(origin)
  ensure(
    url.origin === origin && url.hostname === 'localhost' && ['http:', 'https:'].includes(url.protocol),
    'BAAG_ORIGIN должен быть локальным адресом localhost без завершающего /',
  )
  const rpID = url.hostname
  const cookie = 'baag_' + (url.port || 'web')
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; object-src 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; base-uri 'none'; img-src 'self' data:; font-src 'self' data:",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
    })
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
  app.use(express.json({ limit: '3mb' }))
  function session(req: Request) {
    const key = req
      .get('cookie')
      ?.split(';')
      .map((v) => v.trim())
      .find((v) => v.startsWith(cookie + '='))
      ?.slice(cookie.length + 1)
    return key ? store.session(key) : undefined
  }
  const requireUser = (req: Request) => {
    const u = session(req)
    ensure(u, 'Войдите заново', 401)
    return u
  }
  const access = (req: Request) => {
    const u = requireUser(req),
      pid = id.parse(req.params.project)
    return { pid, u, a: store.agent(pid, u.id) }
  }
  const first = () => !store.get('SELECT id FROM users LIMIT 1')
  const throttled = new Map<string, { start: number; n: number }>()
  function limit(address: string) {
    const now = Date.now()
    const val = throttled.get(address)
    if (!val || now - val.start >= 60000) throttled.set(address, { start: now, n: 1 })
    else ensure(++val.n <= 20, 'Слишком много попыток. Повторите через минуту.', 429)
  }
  app.get('/api/health', (_, res) => {
    res.json({ ok: true })
  })
  app.get('/api/me', (req, res) => {
    const s = session(req)
    if (!s) return res.json({ first: first() })
    res.json({
      user: { id: s.id, name: s.name, passkey: !!store.user(s.id).credential },
      projects: store.all(
        'SELECT id,name,role FROM projects JOIN members ON project=id WHERE user=? ORDER BY projects.rowid DESC',
        s.id,
      ),
      models: configured(),
      localPassword,
      origin,
    })
  })
  app.post('/api/login', async (req, res) => {
    limit('account')
    const body = credentials.parse(req.body)
    const prev = store.get<User>('SELECT * FROM users WHERE name=?', body.name)
    const digest = prev ? prev.password : await passwordHash(body.password)
    if (prev) ensure(await verifyPassword(body.password, digest), 'Не удалось войти', 401)
    const key = store.tx(() => {
      const invite =
        body.invite &&
        store.get<{ name: string; role: Role; project: string }>(
          'SELECT * FROM invites WHERE token=? AND expires>?',
          hash(body.invite),
          Date.now(),
        )
      if (body.invite)
        ensure(invite && invite.name === body.name, 'Приглашение недоступно для этой учётной записи', 403)
      const userId = prev?.id ?? uid()
      if (!prev) {
        ensure(first() || invite, 'Вход только по приглашению', 403)
        ensure(!store.get('SELECT id FROM users WHERE name=?', body.name), 'Повторите вход', 409)
        store.run('INSERT INTO users(id,name,password) VALUES(?,?,?)', userId, body.name, digest)
      }
      if (invite) {
        ensure(
          !store.get('SELECT * FROM members WHERE project=? AND user=?', invite.project, userId),
          'Участник уже в проекте',
        )
        store.run('INSERT INTO members VALUES(?,?,?)', invite.project, userId, invite.role)
        store.run('DELETE FROM invites WHERE token=?', hash(body.invite!))
      }
      return { session: store.createSession(userId), project: invite ? invite.project : undefined }
    })
    res.cookie(cookie, key.session, {
      httpOnly: true,
      sameSite: 'strict',
      secure: url.protocol === 'https:',
      maxAge: 604800000,
      path: '/',
    })
    res.json({ ok: true, project: key.project })
  })
  app.post('/api/logout', (req, res) => {
    const s = requireUser(req)
    store.run('DELETE FROM sessions WHERE sid=?', s.sid)
    res.clearCookie(cookie).json({ ok: true })
  })
  app.post('/api/projects', (req, res) => {
    const s = requireUser(req)
    const body = z
      .object({ name: title, graph: graphSchema.default([]) })
      .strict()
      .parse(req.body)
    const p = initialize(body.name, body.graph, {
      user: s.id,
      name: s.name,
      role: 'owner',
      channel: 'web',
    })
    store.tx(() => {
      store.save(p)
      store.run('INSERT INTO members VALUES(?,?,?)', p.id, s.id, 'owner')
    })
    res.json({ id: p.id })
  })
  app.get('/api/projects/:project', (req, res) => {
    const { pid, a, u } = access(req)
    const p = store.read(pid)
    const members = store.all(
      'SELECT user,role,name FROM members JOIN users ON id=user WHERE project=?',
      pid,
    )
    const keys = store.all(
      'SELECT substr(token,1,16) AS id,scope,expires FROM keys WHERE project=? AND user=? AND expires>?',
      pid,
      u.id,
      Date.now(),
    )
    const evaluations = store
      .all('SELECT * FROM evaluations WHERE project=? ORDER BY time DESC LIMIT 100', pid)
      .map((v: any) => ({ ...v, result: v.result ? JSON.parse(v.result) : null }))
    const calls = store.get<{ n: number }>(
      "SELECT count(*) n FROM evaluations WHERE project=? AND provider NOT IN ('local','draft-local')",
      pid,
    )?.n
    res.json({
      p: req.query.compact === '1' ? pack(p) : p,
      role: a.role,
      members,
      keys,
      evaluations,
      calls,
    })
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
        z.object({ op: z.literal('key'), scope: z.enum(['read', 'write']) }),
        z.object({ op: z.literal('revoke'), key: id }),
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
        ensure(old.role !== 'owner', 'Нельзя удалить владельца')
        if (body.role === 'remove')
          store.run('DELETE FROM members WHERE user=? AND project=?', body.user, pid)
        else store.run('UPDATE members SET role=? WHERE user=? AND project=?', body.role, body.user, pid)
        store.run('DELETE FROM keys WHERE user=? AND project=?', body.user, pid)
      } else if (body.op === 'key') {
        ensure(body.scope === 'read' || a.role !== 'viewer', 'Недостаточно прав', 403)
        store.run(
          'INSERT INTO keys VALUES(?,?,?,?,?)',
          hash(key),
          pid,
          u.id,
          body.scope,
          Date.now() + 2592000000,
        )
        token = key
      } else
        store.run(
          'DELETE FROM keys WHERE project=? AND user=? AND substr(token,1,16)=?',
          pid,
          u.id,
          body.key,
        )
      logEvent(
        p,
        u.name,
        {
          invite: 'Создано приглашение',
          role: 'Изменён доступ участника',
          key: 'Подключён MCP',
          revoke: 'MCP отключён',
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
      'Не удалось подтвердить регистрацию',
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
    ensure(proof.op === 'register', 'Запрос другого типа')
    const result = await verifyRegistrationResponse({
      response: req.body.response,
      expectedChallenge: proof.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    }).catch(() => null)
    ensure(result?.verified, 'Подтверждение ключа не прошло', 403)
    const key = result.registrationInfo.credential
    store.tx(() => {
      store.proof(s.sid, code)
      ensure(!store.user(s.id).credential, 'Ключ уже зарегистрирован')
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
    ensure(body.review === c.review, 'Проверка обновилась', 409)
    const key = credential(store.user(u.id))
    ensure(key || localPassword, 'Зарегистрируйте ключ в настройках', 403)
    const options = key
      ? await generateAuthenticationOptions({
          rpID,
          userVerification: 'required',
          allowCredentials: [{ id: key.id, transports: key.transports }],
          timeout: 300000,
        })
      : undefined
    res.json({
      ...store.challenge(u.sid, { op: 'publish', ...body, pid, challenge: options?.challenge ?? null }),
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
    ensure(receipt, 'Выпуск пока не зафиксирован. Обновите историю перед повтором.', 404)
    const saved = JSON.parse(receipt.request)
    ensure(
      saved.type === 'publish' && saved.candidate === body.candidate && saved.review === body.review,
      'Другое намерение',
      409,
    )
    res.json(JSON.parse(receipt.result))
  })
  app.post('/api/projects/:project/publish', async (req, res) => {
    const { pid, u, a } = access(req)
    personal(a)
    ensure(!req.get('authorization'), 'Только в личной сессии', 403)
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
        'Намерение уже использовано',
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
      'Условия не совпадают',
      403,
    )
    const user = store.user(u.id)
    const key = credential(user)
    let nextCounter: number | undefined
    if (key && proof.challenge) {
      const verified = await verifyAuthenticationResponse({
        credential: key,
        response: req.body.response,
        expectedChallenge: proof.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      }).catch(() => null)
      ensure(verified?.verified, 'Подтверждение отклонено', 403)
      nextCounter = verified.authenticationInfo.newCounter
    } else {
      ensure(
        !key &&
          localPassword &&
          proof.challenge === null &&
          (await verifyPassword(password.parse(req.body.password), user.password)),
        'Неверное подтверждение',
        403,
      )
    }
    const receipt = store.tx(() => {
      const current = access(req)
      personal(current.a)
      ensure(current.u.sid === u.sid, 'Изменилась сессия', 403)
      return store.once(pid, a, body.intent, request, () => {
        const p = store.read(pid),
          c = find(p.candidates, body.candidate)
        ensure(
          user.credential === store.user(u.id).credential && c.review === body.review,
          'Условия изменились',
          409,
        )
        const result = publish(p, c, a, body.intent, Date.now())
        if (key && nextCounter !== undefined) {
          const saved = JSON.parse(user.credential!)
          store.run(
            'UPDATE users SET credential=? WHERE id=?',
            JSON.stringify({ ...saved, counter: nextCounter }),
            u.id,
          )
        }
        store.save(p)
        // Recheck at the write boundary. An expired proof rolls back all writes.
        store.proof(u.sid, code)
        store.run('DELETE FROM challenges WHERE id=?', code)
        return result
      })
    })
    res.json(receipt)
  })
  app.post('/api/projects/:project/evaluate', async (req, res) => {
    const { pid, a } = access(req)
    const body = z
      .object({
        intent: id,
        branch: id,
        revision: z.number().int().positive(),
        source: id,
        target: id.optional(),
        provider: z.enum([...providers, 'llm']),
        consent: z.literal(true),
      })
      .strict()
      .parse(req.body)
    const cfg = configured()
    ensure(a.role !== 'viewer', 'Только чтение', 403)
    ensure(cfg[body.provider], 'Модель не подключена', 400)
    if (body.provider !== 'local') personal(a)
    const b = find(store.read(pid).branches, body.branch)
    ensure(b.state === 'open' && ref(b).rev === body.revision, 'Изменилась версия ветки', 409)
    const g = head(b).graph
    const source = find(g, body.source)
    const target = body.provider === 'llm' ? null : find(g, body.target ?? '')
    ensure(
      source.text.trim() && (!target || (target.text.trim() && source.id !== target.id)),
      'Выберите два разных непустых текста',
    )
    const run = body.intent
    const route = body.provider === 'llm' && cfg.localDraft ? 'draft-local' : body.provider
    store.tx(() => {
      ensure(
        !store.get('SELECT id FROM evaluations WHERE id=?', run),
        'Запрос уже принят. Откройте журнал моделей.',
        409,
      )
      if (route !== 'local' && route !== 'draft-local') {
        const n = store.get<{ n: number }>(
          "SELECT count(*) n FROM evaluations WHERE project=? AND provider NOT IN ('local','draft-local')",
          pid,
        )!.n
        ensure(n < cfg.limit, 'Лимит вызовов исчерпан', 429)
      }
      store.run(
        'INSERT INTO evaluations VALUES(?,?,?,?,?,?,?,?,?,NULL,?)',
        run,
        pid,
        a.name,
        b.id,
        body.revision,
        source.id,
        target?.id ?? '',
        route,
        'pending',
        Date.now(),
      )
    })
    try {
      const result =
        body.provider === 'llm' ? await draft(source.text) : await compare(body.provider, source, target!)
      store.run("UPDATE evaluations SET status='ok',result=? WHERE id=?", JSON.stringify(result), run)
      access(req)
      res.json({ run, result })
    } catch (err) {
      store.run("UPDATE evaluations SET status='failed' WHERE id=? AND status='pending'", run)
      if (err instanceof Problem) throw err
      throw new Problem('Нет достоверного ответа. Продолжите ручную проверку.', 502)
    }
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
    if (err instanceof SyntaxError)
      return res.status(400).json({ error: 'Некорректное содержимое запроса' })
    if ((err as { status?: number })?.status === 413)
      return res.status(413).json({ error: 'Слишком большой запрос' })
    console.error('Unhandled error', err instanceof Error ? err.name : 'unknown')
    res.status(500).json({ error: 'Ошибка сервера. Проверьте состояние операции.' })
  })
  return app
}
