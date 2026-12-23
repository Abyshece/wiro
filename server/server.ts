import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { WebSocketServer } from 'ws'
import { checkPassword, hashPassword, hashToken, limiter, newToken } from './auth.ts'
import { createBoard } from './board.ts'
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
  /** Accounts to make moderators. */
  admins?: string[]
}

export async function startServer({ port, dbPath, dev, clientIpHeader, admins = [] }: Options) {
  const db = openDb(dbPath)
  for (const name of admins) if (!db.makeAdmin(name)) console.warn(`ADMINS: there is no account called ${name} yet`)
  const board = createBoard(db)
  const maySignUp = limiter(20 / 3600, 20)
  const mayManage = limiter(0.5, 30)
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
  function logIn(res: ServerResponse, user: User) {
    const token = newToken()
    db.addSession(hashToken(token), user.id, Date.now() + SESSION_DAYS * 86_400_000)
    setCookie(res, token, SESSION_DAYS * 86_400)
    json(res, 200, { ok: true })
  }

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
    const path = new URL(req.url ?? '/', 'http://x').pathname
    if (path.startsWith('/api/')) return api(req, res, `${req.method} ${path}`)
    if (vite) return void vite.middlewares(req, res)
    return serveFile(res, path)
  }

  async function api(req: IncomingMessage, res: ServerResponse, call: string) {
    if (req.method !== 'GET' && !sameOrigin(req)) throw new HttpError(403, 'Wrong origin.')

    if (call === 'POST /api/signup') {
      const { name, password } = await readBody(req)
      if (typeof name !== 'string' || !/^[\p{L}\p{M}\p{N}_-]{2,20}$/u.test(name))
        throw new HttpError(400, 'Use 2–20 letters, numbers, dashes or underscores for your name.')
      if (typeof password !== 'string' || password.length < 8 || password.length > 200)
        throw new HttpError(400, 'Use at least 8 characters for your password.')
      if (db.userByName(name)) throw new HttpError(409, 'That name is taken. Try another.')
      if (!maySignUp(ipOf(req))) throw new HttpError(429, 'Too many new accounts from your network. Try again later.')
      const user = db.addUser(name, await hashPassword(password))
      if (!user) throw new HttpError(409, 'That name is taken. Try another.')
      return logIn(res, user)
    }
    if (call === 'POST /api/login') {
      const { name, password } = await readBody(req)
      if (!mayLogIn(ipOf(req))) throw new HttpError(429, 'Too many tries. Wait a minute.')
      const user = db.userByName(String(name))
      if (!user || !(await checkPassword(String(password).slice(0, 200), user.pass)))
        throw new HttpError(401, 'That name and password don’t match.')
      if (user.banned) throw new HttpError(403, 'This account has been banned.')
      return logIn(res, user)
    }
    if (call === 'POST /api/logout') {
      const token = tokenOf(req)
      if (token) db.dropSession(hashToken(token))
      setCookie(res, '', 0)
      return json(res, 200, { ok: true })
    }

    if (call === 'GET /api/corner' || call.startsWith('POST /api/corner/')) {
      const user = userOf(req)
      if (!user) throw new HttpError(401, 'Sign up first.')
      if (!mayManage(user.id)) throw new HttpError(429, 'That was a lot at once. Wait a few seconds.')
      if (req.method === 'GET') return json(res, 200, board.corner.mine(user))
      const input = await readBody(req)
      const id = Number(input.id)
      const action = call.slice('POST /api/corner/'.length)
      if (action === 'claim') return json(res, 200, { id: board.corner.claim(user, input) })
      if (action === 'update') board.corner.update(user, input)
      else if (action === 'join') board.corner.join(user, id, input.key)
      else if (action === 'block') board.corner.block(user, id)
      else if (action === 'forget') board.corner.forget(user, id)
      else if (action === 'give-up') board.corner.giveUp(user, id)
      else if (action === 'report') board.corner.report(user, id)
      else throw new HttpError(404, 'Not found.')
      return json(res, 200, { ok: true })
    }

    if (['GET /api/reports', 'POST /api/reports/keep', 'POST /api/ban'].includes(call)) {
      if (!userOf(req)?.admin) throw new HttpError(403, 'Moderators only.')
      if (req.method === 'GET') return json(res, 200, board.reports())
      const input = await readBody(req)
      if (call === 'POST /api/reports/keep') board.keep(input)
      else if (!board.ban(Number(input.userId))) throw new HttpError(400, 'That account can’t be banned.')
      return json(res, 200, { ok: true })
    }
    throw new HttpError(404, 'Not found.')
  }

  async function serveFile(res: ServerResponse, path: string) {
    let file: string
    try {
      file = path === '/' ? '/index.html' : normalize(decodeURIComponent(path))
    } catch {
      throw new HttpError(400, 'Bad path.')
    }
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
    if (req.url !== '/ws') {
      if (!vite) socket.destroy()
      return // Vite's hot reload has its own listener in dev
    }
    const ip = ipOf(req)
    if (!sameOrigin(req) || (sockets.get(ip) ?? 0) >= SOCKETS_PER_IP) return socket.destroy()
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
      board.connect(ws, userOf(req))
    })
  })

  await new Promise<void>((ok) => http.listen(port, ok))
  return {
    port: (http.address() as { port: number }).port,
    async close() {
      for (const ws of wss.clients) ws.terminate()
      await vite?.close()
      await new Promise((ok) => (http.close(ok), http.closeAllConnections()))
      board.close()
      db.close()
    },
  }
}
