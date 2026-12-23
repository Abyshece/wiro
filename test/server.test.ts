import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { WebSocket } from 'ws'
import type { ClientMessage, Draft, Item, ServerMessage } from '../shared/protocol.ts'
import { openDb } from '../server/db.ts'
import { startServer } from '../server/server.ts'

const dir = mkdtempSync(join(tmpdir(), 'wiro-'))
const dbPath = join(dir, 'test.db')
let server: Awaited<ReturnType<typeof startServer>>
before(async () => void (server = await startServer({ port: 0, dbPath })))
after(async () => {
  await server.close()
  rmSync(dir, { recursive: true })
})

const base = () => `http://localhost:${server.port}`
const post = (path: string, body: unknown, cookie = '', origin = base()) =>
  fetch(base() + path, { method: 'POST', headers: { origin, cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })
const cookieOf = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]
const signUp = async (name: string) => cookieOf(await post('/api/signup', { name, password: 'correct horse' }))

async function join_(cookie = '', view = { x: 0, y: 0, w: 900, h: 900 }) {
  const ws = new WebSocket(`${base().replace('http', 'ws')}/ws`, { headers: { origin: base(), cookie } })
  const log: ServerMessage[] = []
  ws.on('message', (d) => log.push(JSON.parse(String(d))))
  const send = (m: ClientMessage) => ws.send(JSON.stringify(m))
  async function next<T extends ServerMessage['t']>(t: T): Promise<Extract<ServerMessage, { t: T }>> {
    for (let i = 0; i < 300; i++) {
      const at = log.findIndex((m) => m.t === t)
      if (at >= 0) return log.splice(at, 1)[0] as never
      await new Promise((ok) => setTimeout(ok, 10))
    }
    throw new Error(`No "${t}" message arrived`)
  }
  const hello = await next('hello')
  send({ t: 'view', ...view })
  const first = await next('tiles')
  /** Waits until the server has handled everything sent so far. */
  const settle = () => new Promise<void>((ok) => (ws.once('pong', () => ok()), ws.ping()))
  return { ws, log, send, next, hello, first, settle }
}

const sticky = (over: Partial<Draft> = {}): Draft => ({
  kind: 'sticky', x: 100, y: 100, w: 200, h: 200, color: '#FFE58A', text: 'hi', size: 20, points: [], ...over,
})
async function put(c: Awaited<ReturnType<typeof join_>>, d: Draft): Promise<Item> {
  c.send({ t: 'add', ref: 1, item: d })
  return (await c.next('added')).item
}

test('accounts: sign up, log in, reject bad input and other origins', async () => {
  const cookie = await signUp('Ada')
  assert.equal((await join_(cookie)).hello.me?.name, 'Ada')
  assert.equal((await post('/api/signup', { name: 'ADA', password: 'correct horse' })).status, 409)
  assert.equal((await post('/api/signup', { name: 'x y', password: 'correct horse' })).status, 400)
  assert.equal((await post('/api/signup', { name: 'short', password: 'abc' })).status, 400)
  assert.equal((await post('/api/login', { name: 'ada', password: 'wrong wrong' })).status, 401)
  assert.equal((await post('/api/login', { name: 'ada', password: 'correct horse' })).status, 200)
  assert.equal((await post('/api/login', { name: 'ada', password: 'correct horse' }, '', 'http://evil.test')).status, 403)
  await post('/api/logout', {}, cookie)
  assert.equal((await join_(cookie)).hello.me, null)
})

test('what one person adds, moves and deletes shows up for others', async () => {
  const a = await join_(await signUp('Bea'))
  const guest = await join_()
  const item = await put(a, sticky())
  assert.equal((await guest.next('item')).item.by, 'Bea')
  a.send({ t: 'update', id: item.id, patch: { x: 300 } })
  assert.deepEqual(await guest.next('patch'), { t: 'patch', id: item.id, patch: { x: 300 } })
  a.send({ t: 'remove', id: item.id })
  assert.deepEqual((await guest.next('removed')).ids, [item.id])
})

test('guests can look but not touch, and nobody can change someone else’s things', async () => {
  const a = await join_(await signUp('Cem'))
  const b = await join_(await signUp('Dot'))
  const guest = await join_()
  const item = await put(a, sticky())
  guest.send({ t: 'add', ref: 1, item: sticky() })
  assert.match((await guest.next('notice')).text, /Sign up/)
  b.send({ t: 'update', id: item.id, patch: { text: 'vandalised' } })
  b.send({ t: 'remove', id: item.id })
  guest.send({ t: 'remove', id: item.id })
  await Promise.all([b.settle(), guest.settle()])
  const seen = (await join_()).first.items.find((i) => i.id === item.id)
  assert.equal(seen?.text, 'hi')
})

test('people only hear about the part of the board they are looking at', async () => {
  const a = await join_(await signUp('Eve'))
  const far = await join_('', { x: 9000, y: 6000, w: 900, h: 900 })
  const item = await put(a, sticky())
  a.send({ t: 'cursor', x: 10, y: 10, ink: '' })
  await a.settle()
  await new Promise((ok) => setTimeout(ok, 120))
  assert.ok(!far.log.some((m) => m.t === 'item' || m.t === 'cursors'))
  // Moving it into view delivers the whole item, not just the difference.
  a.send({ t: 'update', id: item.id, patch: { x: 9100, y: 6100 } })
  assert.equal((await far.next('item')).item.text, 'hi')
  a.send({ t: 'cursor', x: 9200, y: 6200, ink: '#E5484D' })
  assert.deepEqual((await far.next('cursors')).list[0].slice(3), [9200, 6200, '#E5484D'])
  a.ws.close()
  assert.equal((await far.next('left')).cid, a.hello.cid)
})

test('invalid items are refused', async () => {
  const a = await join_(await signUp('Fay'))
  const bad: unknown[] = [
    sticky({ x: -5 }), sticky({ x: 11_900 }), sticky({ w: 99_999 }), sticky({ w: 700 }), sticky({ color: 'red' }), sticky({ text: 'x'.repeat(501) }),
    sticky({ kind: 'script' as never }), sticky({ x: NaN }), sticky({ kind: 'emoji', color: '#1B1D29', text: 'spam' }),
    sticky({ kind: 'pen', color: '#1B1D29', points: [0, 0, 5000, 5000] }), sticky({ kind: 'pen', color: '#1B1D29', points: [] }), null, 7,
  ]
  for (const item of bad) {
    a.send({ t: 'add', ref: 9, item: item as Draft })
    assert.equal((await a.next('notice')).ref, 9)
  }
  a.ws.send('not json')
  a.ws.send('null')
  await put(a, sticky()) // still connected and working
})

test('flooding is rate limited', async () => {
  const a = await join_(await signUp('Gus'))
  for (let i = 0; i < 80; i++) a.send({ t: 'add', ref: i, item: sticky() })
  await a.settle()
  const added = a.log.filter((m) => m.t === 'added').length
  assert.ok(added >= 60 && added <= 63, `${added} were added`)
})

test('moderators see reports and can ban, which wipes the account’s work', async () => {
  const troll = await join_(await signUp('Troll'))
  const modCookie = await signUp('Mod')
  const reporter = await join_(await signUp('Hal'))
  const item = await put(troll, sticky({ text: 'nasty' }))
  await put(troll, sticky())
  reporter.send({ t: 'report', id: item.id })
  assert.match((await reporter.next('notice')).text, /Reported/)

  assert.equal((await post('/api/ban', { userId: item.owner }, modCookie)).status, 403)
  const db = openDb(dbPath)
  assert.ok(db.makeAdmin('mod'))
  db.close()
  const reports = (await (await fetch(`${base()}/api/reports`, { headers: { cookie: modCookie } })).json()) as { item: Item }[]
  assert.equal(reports[0].item.text, 'nasty')

  const closed = new Promise((ok) => troll.ws.once('close', ok))
  assert.equal((await post('/api/ban', { userId: item.owner }, modCookie)).status, 200)
  await closed
  assert.equal((await reporter.next('removed')).ids.length, 2)
  assert.equal((await post('/api/login', { name: 'Troll', password: 'correct horse' })).status, 403)
})

test('the board survives a restart', async () => {
  const cookie = await signUp('Ivy')
  const a = await join_(cookie)
  const kept = await put(a, sticky({ text: 'still here' }))
  const gone = await put(a, sticky())
  a.send({ t: 'remove', id: gone.id })
  await a.settle()
  await server.close()
  server = await startServer({ port: 0, dbPath })
  const b = await join_(cookie)
  assert.equal(b.hello.me?.name, 'Ivy')
  assert.equal(b.first.items.find((i) => i.id === kept.id)?.text, 'still here')
  assert.ok(!b.first.items.some((i) => i.id === gone.id))
})

test('files outside dist are not served', async () => {
  for (const path of ['/..%2fpackage.json', '/%2e%2e%2fdata%2fwiro.db', '/%00']) assert.equal((await fetch(base() + path)).status, 404)
})

test('behind a proxy, connection limits count each visitor separately', async () => {
  const proxied = await startServer({ port: 0, dbPath: ':memory:', clientIpHeader: 'x-real-ip' })
  const origin = `http://localhost:${proxied.port}`
  const opens = (ip: string) =>
    new Promise<boolean>((ok) => {
      const ws = new WebSocket(`${origin.replace('http', 'ws')}/ws`, { headers: { origin, 'x-real-ip': ip } })
      ws.on('open', () => ok(true))
      ws.on('error', () => ok(false))
    })
  const first = await Promise.all(Array.from({ length: 31 }, () => opens('203.0.113.1')))
  assert.equal(first.filter(Boolean).length, 30)
  assert.equal(await opens('203.0.113.2'), true)
  await proxied.close()
})

const ok = async (r: Promise<Response>) => assert.equal((await r).status, 200)
const spot = (over = {}) => ({ name: 'Tea house', open: true, x: 500, y: 5500, w: 800, h: 600, ...over })
const near = { x: 400, y: 5400, w: 900, h: 900 }

test('a corner: only empty spots outside the middle, one each', async () => {
  const cookie = await signUp('Jo')
  const other = await signUp('Kim')
  await put(await join_(other), sticky({ x: 3000, y: 5500 }))
  assert.equal((await post('/api/corner/claim', spot())).status, 401)
  assert.equal((await post('/api/corner/claim', spot({ x: 5000, y: 4000 }), cookie)).status, 409, 'middle')
  assert.equal((await post('/api/corner/claim', spot({ x: 2800 }), cookie)).status, 409, 'someone drew there')
  assert.equal((await post('/api/corner/claim', spot({ w: 5000 }), cookie)).status, 400, 'too big')
  assert.equal((await post('/api/corner/claim', spot({ name: ' ' }), cookie)).status, 400, 'no name')
  await ok(post('/api/corner/claim', spot(), cookie))
  assert.equal((await post('/api/corner/claim', spot({ x: 9000 }), cookie)).status, 409, 'second one')
  assert.equal((await post('/api/corner/claim', spot({ x: 900 }), other)).status, 409, 'overlap')
  const hello = (await join_(other)).hello
  assert.equal(hello.corners.find((c) => c.by === 'Jo')?.can, true)
  assert.ok(!JSON.stringify(hello.corners).includes('key'), 'the invite key must stay secret')
})

test('an invite-only corner lets in people with the link, and nobody else', async () => {
  const owner = await signUp('Lea')
  const { id } = (await (await post('/api/corner/claim', spot({ x: 1500, open: false }), owner)).json()) as { id: number }
  const friend = await signUp('Max')
  const f = await join_(friend)
  const inside = sticky({ x: 1600, y: 5600 })
  f.send({ t: 'add', ref: 1, item: inside })
  assert.match((await f.next('notice')).text, /Lea chooses/)
  // Nor by dragging something in from outside.
  const outside = await put(f, sticky({ x: 100, y: 7000 }))
  f.send({ t: 'update', id: outside.id, patch: { x: 1600, y: 5600 } })
  assert.equal((await f.next('item')).item.x, 100)

  assert.equal((await post('/api/corner/join', { id, key: 'guess' }, friend)).status, 404)
  const { key } = (await (await fetch(`${base()}/api/corner`, { headers: { cookie: owner } })).json()) as { key: string }
  await ok(post('/api/corner/join', { id, key }, friend))
  assert.equal((await put(f, inside)).by, 'Max')

  // Taking someone off the list also retires the link they have.
  await ok(post('/api/corner/forget', { id: f.hello.me!.id }, owner))
  assert.equal((await post('/api/corner/join', { id, key }, friend)).status, 404)
  assert.equal((await post('/api/corner/update', { name: 'x', open: true }, friend)).status, 404)
  assert.equal((await post('/api/corner/give-up', { id }, friend)).status, 403)
})

test('owners can clean up their corner and block people from it', async () => {
  const cookie = await signUp('Nia')
  await ok(post('/api/corner/claim', spot({ x: 2400, y: 6500 }), cookie))
  const owner = await join_(cookie)
  const pest = await join_(await signUp('Pest'), { x: 2300, y: 6400, w: 900, h: 900 })
  const a = await put(pest, sticky({ x: 2500, y: 6600 }))
  const b = await put(pest, sticky({ x: 2800, y: 6600 }))
  const elsewhere = await put(pest, sticky({ x: 2500, y: 7300 }))
  owner.send({ t: 'remove', id: elsewhere.id })
  owner.send({ t: 'remove', id: a.id })
  assert.deepEqual((await pest.next('removed')).ids, [a.id])
  await ok(post('/api/corner/block', { id: a.owner }, cookie))
  assert.deepEqual((await pest.next('removed')).ids, [b.id])
  pest.send({ t: 'add', ref: 1, item: sticky({ x: 2500, y: 6600 }) })
  assert.match((await pest.next('notice')).text, /Nia chooses/)
})

test('repeating the same message is stopped', async () => {
  const a = await join_(await signUp('Ola'))
  for (let i = 0; i < 3; i++) await put(a, sticky({ text: 'Buy cheap watches' }))
  a.send({ t: 'add', ref: 1, item: sticky({ text: ' buy CHEAP watches ' }) })
  assert.match((await a.next('notice')).text, /already put that/)
})

test('three reports from established accounts hide something until a moderator decides', async () => {
  const author = await join_(await signUp('Pam'), near)
  const item = await put(author, sticky({ x: 450, y: 6300, text: 'reported' }))
  const names = ['Rep1', 'Rep2', 'Rep3']
  const cookies = await Promise.all(names.map(signUp))
  const report = async (cookie: string) => {
    const c = await join_(cookie)
    c.send({ t: 'report', id: item.id })
    await c.next('notice')
  }
  await Promise.all(cookies.map(report))
  assert.ok(!author.log.some((m) => m.t === 'removed'), 'brand-new accounts can’t hide things')

  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(dbPath)
  db.exec(`UPDATE users SET created = 0 WHERE name LIKE 'Rep%'; UPDATE users SET admin = 1 WHERE name = 'Rep1'; DELETE FROM reports`)
  db.close()
  await Promise.all(cookies.map(report))
  assert.deepEqual((await author.next('removed')).ids, [item.id])

  // Still hidden after a restart, until a moderator keeps it.
  await server.close()
  server = await startServer({ port: 0, dbPath })
  const seen = async () => (await join_('', near)).first.items.some((i) => i.id === item.id)
  assert.equal(await seen(), false)
  assert.equal((await post('/api/reports/keep', { itemId: item.id }, cookies[1])).status, 403)
  await ok(post('/api/reports/keep', { itemId: item.id }, cookies[0]))
  assert.equal(await seen(), true)
  await Promise.all(cookies.map(report))
  assert.equal(await seen(), true, 'the same people can’t hide it again')
  assert.ok((await join_()).hello.corners.some((c) => c.name === 'Tea house'), 'corners survive a restart too')
})
