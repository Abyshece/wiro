import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { WebSocketServer } from 'ws'
import { boardOf } from '../shared/boards.ts'
import { createApi } from './api.ts'
import { checkPassword, hashPassword, hashRecoveryCode, hashToken, limiter, newRecoveryCode, newToken } from './auth.ts'
import { createBoards } from './boards.ts'
import { openDb, type User } from './db.ts'
import { HttpError } from './errors.ts'

const DIST = join(import.meta.dirname, '../dist')
const SESSION_DAYS = 30
const SOCKETS_PER_IP = 30
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
}

type Options = {
  port: number
  dbPath: string
  dev?: boolean
  /**
   * The header in which the host's HTTPS proxy puts the visitor's address. It must be one that the proxy
   * overwrites, or visitors could dodge limits by sending it themselves. Also makes cookies HTTPS-only.
   */
  clientIpHeader?: string
  /** The accounts that are moderators. Without this, whoever was one stays one. */
  admins?: string[]
  /** The clock, so tests can move to tomorrow. */
  now?: () => number
}

export async function startServer({ port, dbPath, dev, clientIpHeader, admins, now }: Options) {
  const db = openDb(dbPath)
  for (const name of admins ? db.setAdmins(admins) : []) console.warn(`ADMINS: there is no account called ${name} yet`)
  const boards = createBoards(db, now)
  const actions = createApi(boards)
  const maySignUp = limiter(20 / 3600, 20)
  const mayAsk = limiter(1, 40)
  const mayLogIn = limiter(10 / 60, 20)
  const sockets = new Map<string, number>()

  const http = createServer((req, res) => {
    route(req, res).catch((e) => {
      const known = e instanceof HttpError
      if (!known) console.error(e)
      json(res, known ? e.status : 500, { error: known ? e.message : 'Something broke on our side. Try again.' })
    })
  })

  const vite = dev
    ? await (await import('vite')).createServer({ appType: 'spa', server: { middlewareMode: true, hmr: { server: http } } })
    : null

  const ipOf = (req: IncomingMessage) => String((clientIpHeader && req.headers[clientIpHeader]) || req.socket.remoteAddress)
  const tokenOf = (req: IncomingMessage) => /(?:^|; )session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1]
  const userOf = (req: IncomingMessage) => {
    const token = tokenOf(req)
    return token ? db.sessionUser(hashToken(token)) : undefined
  }
  const sameOrigin = (req: IncomingMessage) => {
    try {
      return new URL(req.headers.origin ?? '').host === req.headers.host
    } catch {
      return false
    }
  }

  function json(res: ServerResponse, status: number, body: unknown) {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))
  }
  function setCookie(res: ServerResponse, value: string, maxAge: number) {
    res.setHeader('set-cookie', `session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${clientIpHeader ? '; Secure' : ''}`)
  }
  function logIn(res: ServerResponse, user: User, code?: string) {
    const token = newToken()
    db.addSession(hashToken(token), user.id, Date.now() + SESSION_DAYS * 86_400_000)
    setCookie(res, token, SESSION_DAYS * 86_400)
    json(res, 200, { ok: true, code })
  }

  function checkNewPassword(password: unknown): asserts password is string {
    if (typeof password !== 'string' || password.length < 8 || password.length > 200)
      throw new HttpError(400, 'Use at least 8 characters for your password.')
  }
  const matches = (user: User, password: unknown) => checkPassword(String(password).slice(0, 200), user.pass)

  async function readBody(req: IncomingMessage) {
    let raw = ''
    for await (const chunk of req) {
      raw += chunk
      if (raw.length > 5000) throw new HttpError(413, 'Too large.')
    }
    try {
      return Object(JSON.parse(raw)) as Record<string, unknown>
    } catch {
      throw new HttpError(400, 'Expected JSON.')
    }
  }

  async function route(req: IncomingMessage, res: ServerResponse) {
    const { pathname: path, searchParams } = new URL(req.url ?? '/', 'http://x')
    if (path.startsWith('/api/')) return api(req, res, `${req.method} ${path.slice(5)}`, searchParams)
    if (boardOf(path.slice(1))) return void res.writeHead(302, { location: `/#${path.slice(1)}` }).end() // easy to say out loud
    if (vite) return void vite.middlewares(req, res)
    return serveFile(res, path)
  }

  async function api(req: IncomingMessage, res: ServerResponse, call: string, query: URLSearchParams) {
    if (req.method !== 'GET' && !sameOrigin(req)) throw new HttpError(403, 'Wrong origin.')

    if (call === 'POST signup') {
      const { name, password } = await readBody(req)
      if (typeof name !== 'string' || !/^[\p{L}\p{M}\p{N}_-]{2,20}$/u.test(name))
        throw new HttpError(400, 'Use 2–20 letters, numbers, dashes or underscores for your name.')
      checkNewPassword(password)
      if (db.userByName(name)) throw new HttpError(409, 'That name is taken. Try another.')
      if (!maySignUp(ipOf(req))) throw new HttpError(429, 'Too many new accounts from your network. Try again later.')
      const code = newRecoveryCode()
      const user = db.addUser(name, await hashPassword(password), hashRecoveryCode(code))
      if (!user) throw new HttpError(409, 'That name is taken. Try another.')
      return logIn(res, user, code)
    }
    if (call === 'POST login') {
      const { name, password } = await readBody(req)
      if (!mayLogIn(ipOf(req))) throw new HttpError(429, 'Too many tries. Wait a minute.')
      const user = db.userByName(String(name))
      if (!user || !(await matches(user, password)))
        throw new HttpError(401, 'That name and password don’t match.')
      if (user.banned) throw new HttpError(403, 'This account has been banned.')
      return logIn(res, user)
    }
    if (call === 'POST reset') {
      const { name, code, password } = await readBody(req)
      if (!mayLogIn(ipOf(req))) throw new HttpError(429, 'Too many tries. Wait a minute.')
      const user = db.userByName(String(name))
      const given = hashRecoveryCode(String(code))
      if (!user || user.recovery !== given) throw new HttpError(401, 'That name and recovery code don’t match.')
      if (user.banned) throw new HttpError(403, 'This account has been banned.')
      checkNewPassword(password)
      const pass = await hashPassword(password)
      if (db.userById(user.id)?.recovery !== given) throw new HttpError(401, 'That recovery code has been used.')
      const next = newRecoveryCode()
      db.setPassword(user.id, pass, hashRecoveryCode(next))
      return logIn(res, user, next)
    }
    // These two ask for the password again, in case someone else is at the keyboard.
    if (call === 'POST account/recovery' || call === 'POST account/delete') {
      const { password } = await readBody(req)
      const user = userOf(req)
      if (!user) throw new HttpError(401, 'Log in first.')
      if (!mayLogIn(ipOf(req))) throw new HttpError(429, 'Too many tries. Wait a minute.')
      if (!(await matches(user, password))) throw new HttpError(401, 'That isn’t your password.')
      if (call === 'POST account/recovery') {
        const code = newRecoveryCode()
        db.setRecovery(user.id, hashRecoveryCode(code))
        return json(res, 200, { code })
      }
      // Otherwise whoever took the name next would become a moderator.
      if (user.admin) throw new HttpError(403, 'This account is a moderator. Take its name out of ADMINS and restart wiro first.')
      boards.deleteAccount(user.id)
      setCookie(res, '', 0)
      return json(res, 200, { ok: true })
    }
    if (call === 'POST logout') {
      const token = tokenOf(req)
      if (token) db.dropSession(hashToken(token))
      setCookie(res, '', 0)
      return json(res, 200, { ok: true })
    }

    const action = Object.hasOwn(actions, call) ? actions[call] : null
    if (!action) throw new HttpError(404, 'Not found.')
    const user = userOf(req)
    if (!mayAsk(user?.id ?? ipOf(req))) throw new HttpError(429, 'That was a lot at once. Wait a few seconds.')
    const input = req.method === 'GET' ? Object.fromEntries(query) : await readBody(req)
    json(res, 200, action(user, input, boards.get(query.get('board') ?? 'world')) ?? { ok: true })
  }

  async function serveFile(res: ServerResponse, path: string) {
    let file: string
    try {
      file = path === '/' ? '/index.html' : normalize(decodeURIComponent(path))
    } catch {
      throw new HttpError(400, 'Bad path.')
    }
    if (!extname(file)) file += '.html' // such as /privacy
    const body = file.startsWith('/') && !file.includes('\0') ? await readFile(join(DIST, file)).catch(() => null) : null
    if (!body) throw new HttpError(404, 'Not found.')
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': file.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
    }).end(body)
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 })
  http.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.pathname !== '/ws') {
      if (!vite) socket.destroy()
      return // Vite's hot reload has its own listener in dev
    }
    const ip = ipOf(req)
    const board = url.searchParams.get('board') ?? 'world'
    if (!sameOrigin(req) || !boardOf(board) || (sockets.get(ip) ?? 0) >= SOCKETS_PER_IP) return socket.destroy()
    wss.handleUpgrade(req, socket, head, (ws) => {
      sockets.set(ip, (sockets.get(ip) ?? 0) + 1)
      ws.on('close', () => {
        const left = sockets.get(ip)! - 1
        if (left) sockets.set(ip, left)
        else sockets.delete(ip)
      })
      let alive = true
      ws.on('pong', () => (alive = true))
      const ping = setInterval(() => {
        if (!alive) return ws.terminate()
        alive = false
        ws.ping()
      }, 30_000)
      ws.on('close', () => clearInterval(ping))
      boards.get(board).connect(ws, userOf(req))
    })
  })

  await new Promise<void>((ok) => http.listen(port, ok))
  return {
    port: (http.address() as { port: number }).port,
    async close() {
      for (const ws of wss.clients) ws.terminate()
      await vite?.close()
      await new Promise((ok) => (http.close(ok), http.closeAllConnections()))
      boards.close()
      db.close()
    },
  }
}
