import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { WebSocket } from 'ws'
import { CORNER, MAX_HEIGHT, PLAZA, SQUIGGLES, TABLES, TODAY, cardHeight, overlaps, plotsOf, type Box, type ClientMessage, type Draft, type Item, type News, type Replay, type Reply, type Report, type ServerMessage } from '../shared/protocol.ts'
import type { Found, Posts } from '../shared/protocol.ts'
import type { BoardInfo } from '../shared/boards.ts'
import { openDb } from '../server/db.ts'
import { startServer } from '../server/server.ts'

const dir = mkdtempSync(join(tmpdir(), 'wiro-'))
const dbPath = join(dir, 'test.db')
let server: Awaited<ReturnType<typeof startServer>>
let ahead = 0
const options = { port: 0, dbPath, now: () => Date.now() + ahead }
before(async () => void (server = await startServer(options)))
after(async () => {
  await server.close()
  rmSync(dir, { recursive: true })
})

const base = () => `http://localhost:${server.port}`
const post = (path: string, body: unknown, cookie = '', origin = base()) =>
  fetch(base() + path, { method: 'POST', headers: { origin, cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })
const cookieOf = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]
const signUp = async (name: string) => cookieOf(await post('/api/signup', { name, password: 'correct horse' }))

async function join_(cookie = '', view: Box = { x: 0, y: 0, w: 900, h: 900 }, board = 'world') {
  const ws = new WebSocket(`${base().replace('http', 'ws')}/ws?board=${board}`, { headers: { origin: base(), cookie } })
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
  reporter.send({ t: 'report', id: item.id, reason: 'Hate or harassment' })
  assert.match((await reporter.next('notice')).text, /Reported/)

  assert.equal((await post('/api/ban', { userId: item.owner }, modCookie)).status, 403)
  const db = openDb(dbPath)
  assert.deepEqual(db.setAdmins(['mod', 'Nobody1']), ['Nobody1'])
  db.close()
  const reports = (await (await fetch(`${base()}/api/reports`, { headers: { cookie: modCookie } })).json()) as { item: Item }[]
  assert.equal(reports[0].item.text, 'nasty')

  assert.equal((await post('/api/account/delete', { password: 'correct horse' }, modCookie)).status, 403, 'the name must not fall to someone else')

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
  server = await startServer(options)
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
type Claimed = Box & { id: number }
/** Claims a corner and says where it is. */
async function claim(cookie: string, over = {}, board = 'world') {
  const r = await post(`/api/corner/claim?board=${board}`, { name: 'Tea house', open: true, ...over }, cookie)
  assert.equal(r.status, 200)
  return (await r.json()) as Claimed
}
const within = (c: Box, x = 20, y = 20) => ({ x: c.x + x, y: c.y + y, w: 100, h: 100 })

test('a corner: the nearest empty plot, the same size for everyone, one each', async () => {
  const cookie = await signUp('Jo')
  const other = await signUp('Kim')
  assert.equal((await post('/api/corner/claim', { name: 'Tea house' })).status, 401)
  assert.equal((await post('/api/corner/claim', { name: ' ' }, cookie)).status, 400, 'no name')
  // Asking for a bigger one, or for the middle, makes no difference.
  const mine = await claim(cookie, { x: 5000, y: 4000, w: 5000, h: 5000 })
  assert.deepEqual([mine.w, mine.h], [CORNER.w, CORNER.h])
  assert.equal((await post('/api/corner/claim', { name: 'Two' }, cookie)).status, 409, 'second one')

  // Someone's drawing on the next plot is left alone.
  const middle = (b: Box) => Math.hypot(b.x + b.w / 2 - PLAZA.x - PLAZA.w / 2, b.y + b.h / 2 - PLAZA.y - PLAZA.h / 2)
  const [first, second, third] = plotsOf(8000).sort((a, b) => middle(a) - middle(b))
  assert.deepEqual([mine.x, mine.y], [first.x, first.y])
  await put(await join_(cookie), sticky(within(second)))
  const theirs = await claim(other)
  assert.deepEqual([theirs.x, theirs.y], [third.x, third.y])

  const hello = (await join_(other)).hello
  assert.equal(hello.corners.find((c) => c.by === 'Jo')?.can, true)
  assert.ok(!JSON.stringify(hello.corners).includes('key'), 'the invite key must stay secret')
})

test('the middle third of a board never becomes corners', () => {
  const plots = plotsOf(MAX_HEIGHT)
  assert.ok(plots.length > 3900)
  assert.ok(plots.every((p) => p.x >= 0 && p.x + p.w <= 12000 && p.y + p.h <= MAX_HEIGHT && !overlaps(p, { x: 4000, y: 0, w: 4000, h: MAX_HEIGHT })))
  assert.ok(plots.every((p, i) => !plots.slice(i + 1, i + 40).some((q) => overlaps(p, q))))
})

test('nobody can cover more than their share of the open space', async () => {
  const cookie = await signUp('Greedy')
  const a = await join_(cookie, undefined, 'life')
  const refused = async (d: Draft) => (a.send({ t: 'add', ref: 1, item: d }), (await a.next('notice')).text)
  const box = (over: Partial<Draft>) => sticky({ kind: 'rect', color: '#1B1D29', text: '', size: 4, ...over })
  assert.match(await refused(box({ x: 0, y: 0, w: 3000, h: 3000 })), /your share/)
  const big = await put(a, box({ x: 0, y: 0, w: 2000, h: 960 }))
  await put(a, box({ x: 200, y: 200, w: 900, h: 700 })) // on top of it, so nothing more is covered
  assert.match(await refused(box({ x: 0, y: 2000, w: 400, h: 400 })), /your share/)
  // Moving it is fine, and so is making it smaller, but not bigger.
  a.send({ t: 'update', id: big.id, patch: { h: 1600 } })
  assert.match((await a.next('notice')).text, /your share/)
  assert.equal((await a.next('item')).item.h, 960)
  // A corner has its own space, and someone else has their own share.
  const corner = await claim(cookie, {}, 'life')
  await put(a, sticky(within(corner)))
  await put(await join_(await signUp('Modest'), undefined, 'life'), box({ x: 0, y: 2000, w: 400, h: 400 }))
  a.send({ t: 'remove', id: big.id })
  await put(a, box({ x: 0, y: 2000, w: 400, h: 400 }))
})

test('an invite-only corner lets in people with the link, and nobody else', async () => {
  const owner = await signUp('Lea')
  const corner = await claim(owner, { open: false })
  const { id } = corner
  const friend = await signUp('Max')
  const f = await join_(friend)
  const inside = sticky(within(corner))
  f.send({ t: 'add', ref: 1, item: inside })
  assert.match((await f.next('notice')).text, /Lea chooses/)
  // Nor by dragging something in from outside.
  const outside = await put(f, sticky({ x: 5000, y: 7000 }))
  f.send({ t: 'update', id: outside.id, patch: { x: inside.x, y: inside.y } })
  assert.equal((await f.next('item')).item.x, 5000)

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
  const corner = await claim(cookie)
  const owner = await join_(cookie)
  const pest = await join_(await signUp('Pest'), corner)
  const a = await put(pest, sticky(within(corner)))
  const b = await put(pest, sticky(within(corner, 200)))
  const elsewhere = await put(pest, sticky({ x: 5000, y: 7300 }))
  owner.send({ t: 'remove', id: elsewhere.id })
  owner.send({ t: 'remove', id: a.id })
  assert.deepEqual((await pest.next('removed')).ids, [a.id])
  await ok(post('/api/corner/block', { id: a.owner }, cookie))
  assert.deepEqual((await pest.next('removed')).ids, [b.id])
  pest.send({ t: 'add', ref: 1, item: sticky(within(corner)) })
  assert.match((await pest.next('notice')).text, /Nia chooses/)
})

test('a forgotten password: the recovery code sets a new one, once', async () => {
  const signed = await post('/api/signup', { name: 'Forgetful', password: 'correct horse' })
  const old = cookieOf(signed)
  const { code } = (await signed.json()) as { code: string }
  assert.match(code, /^[A-Z2-9]{5}(-[A-Z2-9]{5}){3}$/)
  const reset = (over = {}) => post('/api/reset', { name: 'forgetful', code, password: 'new horse 123', ...over })
  assert.equal((await reset({ code: 'AAAAA-AAAAA-AAAAA-AAAAA' })).status, 401)
  assert.equal((await reset({ code: undefined })).status, 401)
  assert.equal((await reset({ name: 'Ada' })).status, 401, 'someone else’s name')
  assert.equal((await reset({ password: 'short' })).status, 400)
  const done = await reset({ code: code.toLowerCase().replaceAll('-', ' ') })
  assert.equal(done.status, 200)
  const next = ((await done.json()) as { code: string }).code
  assert.ok(next && next !== code)
  assert.equal((await reset()).status, 401, 'used up')
  assert.equal((await post('/api/login', { name: 'Forgetful', password: 'correct horse' })).status, 401)
  await ok(post('/api/login', { name: 'Forgetful', password: 'new horse 123' }))
  assert.equal((await join_(old)).hello.me, null, 'logged out everywhere')

  // Asking for a new code takes the password, and retires the last one.
  const cookie = cookieOf(done)
  assert.equal((await post('/api/account/recovery', { password: 'wrong' }, cookie)).status, 401)
  assert.equal((await post('/api/account/recovery', { password: 'new horse 123' })).status, 401)
  await ok(post('/api/account/recovery', { password: 'new horse 123' }, cookie))
  assert.equal((await reset({ code: next })).status, 401)
})

test('comments can be liked, and reports say why', async () => {
  const author = await signUp('Wren')
  const fan = await signUp('Finch')
  const a = await join_(author, undefined, 'art')
  const item = await put(a, sticky({ text: 'My first sketch' }))
  assert.deepEqual((await join_('', undefined, 'art')).hello.start, { x: 100, y: 100, w: 200, h: 200 })
  await ok(post('/api/reply?board=art', { id: item.id, text: 'Lovely lines' }, fan))
  const read = async (cookie = '') => (await get<Reply[]>(`replies?board=art&id=${item.id}`, cookie))[0]
  const { id } = await read()
  const like = (on: boolean, cookie: string) => post('/api/reply/like?board=art', { id, on }, cookie)
  assert.equal((await like(true, '')).status, 401)
  assert.equal((await like(true, fan)).status, 400, 'their own')
  await a.settle()
  a.log.length = 0
  await ok(like(true, author))
  await ok(like(true, author))
  assert.equal((await a.next('patch')).id, item.id, 'people reading along hear of it')
  assert.deepEqual([(await read(author)).likes, (await read(author)).liked, (await read(fan)).liked], [1, true, false])
  await ok(like(false, author))
  assert.equal((await read(author)).likes, 0)

  // The list of posts can be ordered, and shows the latest comments.
  const c = await join_(author, undefined, 'books')
  const d = await join_(fan, undefined, 'books')
  const talked = await put(c, sticky({ text: 'Three chapters a night' }))
  const loved = await put(c, sticky({ kind: 'question', color: '#1C7ED6', text: 'Which book next?', x: 400, y: 100, w: 360 }))
  const newest = await put(c, sticky({ text: 'Swapping paperbacks', x: 900 }))
  d.send({ t: 'like', id: loved.id, on: true })
  await d.settle()
  for (const text of ['One', 'Two', 'Three']) await ok(post('/api/reply?board=books', { id: talked.id, text }, fan))
  const list = async (sort: string) => get<Posts>(`posts?board=books&sort=${sort}`)
  const first = async (sort: string) => (await list(sort)).posts[0].id
  assert.deepEqual([await first('new'), await first('liked'), await first('commented'), await first('hot')], [newest.id, loved.id, talked.id, talked.id])
  assert.equal(await first('nonsense'), newest.id)
  const { counts, posts } = await list('commented')
  assert.deepEqual(counts, { posts: 3, questions: 1, polls: 0, comments: 3 })
  assert.deepEqual(posts[0].comments.map((c) => [c.by, c.text]), [['Finch', 'Two'], ['Finch', 'Three']])

  a.send({ t: 'report', id: item.id, reason: 'Spam or advertising' })
  await a.settle()
  await ok(post('/api/reply/report?board=art', { id, reason: '<made up>' }, author))
  const corner = await claim(fan, {}, 'art')
  await ok(post('/api/corner/report?board=art', { id: corner.id, reason: 'Sexual or violent' }, author))
  const db = openDb(dbPath)
  db.setAdmins(['Wren'])
  db.close()
  const reports = (await get<Report[]>('reports', author)).filter((r) => r.board === 'art')
  assert.deepEqual(reports.map((r) => r.reasons), [['Something else'], ['Sexual or violent'], ['Spam or advertising']])
  const clean = openDb(dbPath)
  clean.setAdmins([])
  clean.close()
})

test('deleting an account takes everything with it, on every board', async () => {
  const cookie = await signUp('Leaver')
  const friend = await signUp('Stayer')
  const f = await join_(friend, undefined, 'pets')
  const theirs = await put(f, sticky({ text: 'Say hi' }))
  const me = await join_(cookie, undefined, 'pets')
  await put(me, sticky({ x: 400, text: 'Bye soon' }))
  me.send({ t: 'like', id: theirs.id, on: true })
  me.send({ t: 'report', id: theirs.id, reason: 'Hate or harassment' })
  await me.settle()
  await ok(post('/api/reply?board=pets', { id: theirs.id, text: 'hi' }, cookie))
  await ok(post('/api/boards/join', { id: 'pets', on: true }, cookie))
  const corner = await claim(cookie, { name: 'Going' }, 'music')
  // They're also on someone's list, and have reported that corner.
  const host = await claim(friend, {}, 'music')
  const { key } = (await (await fetch(`${base()}/api/corner?board=music`, { headers: { cookie: friend } })).json()) as { key: string }
  await ok(post('/api/corner/join?board=music', { id: host.id, key }, cookie))
  await ok(post('/api/corner/report?board=music', { id: host.id }, cookie))

  assert.equal((await post('/api/account/delete', { password: 'wrong' }, cookie)).status, 401)
  assert.equal((await post('/api/account/delete', { password: 'correct horse' })).status, 401)
  await ok(post('/api/account/delete', { password: 'correct horse' }, cookie))

  const pets = await join_(cookie, undefined, 'pets')
  assert.equal(pets.hello.me, null)
  assert.deepEqual(pets.first.items.map((i) => [i.by, i.likes, i.replies]), [['Stayer', 0, 0]])
  assert.ok(!(await join_('', undefined, 'music')).hello.corners.some((c) => c.id === corner.id))
  const { people } = (await (await fetch(`${base()}/api/corner?board=music`, { headers: { cookie: friend } })).json()) as { people: unknown[] }
  assert.deepEqual(people, [])
  assert.equal((await post('/api/login', { name: 'Leaver', password: 'correct horse' })).status, 401)
  await signUp('Leaver') // the name is free again
})

test('repeating the same message is stopped', async () => {
  const a = await join_(await signUp('Ola'))
  for (let i = 0; i < 3; i++) await put(a, sticky({ text: 'Buy cheap watches' }))
  a.send({ t: 'add', ref: 1, item: sticky({ text: ' buy CHEAP watches ' }) })
  assert.match((await a.next('notice')).text, /already put that/)
})

test('three reports from established accounts hide something until a moderator decides', async () => {
  const author = await join_(await signUp('Pam'), { x: 400, y: 5400, w: 900, h: 900 })
  const item = await put(author, sticky({ x: 450, y: 6300, text: 'reported' }))
  const names = ['Rep1', 'Rep2', 'Rep3']
  const cookies = await Promise.all(names.map(signUp))
  const report = async (cookie: string) => {
    const c = await join_(cookie)
    c.send({ t: 'report', id: item.id, reason: 'Hate or harassment' })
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
  server = await startServer(options)
  const seen = async () => (await join_('', { x: 400, y: 5400, w: 900, h: 900 })).first.items.some((i) => i.id === item.id)
  assert.equal(await seen(), false)
  assert.equal((await post('/api/reports/keep', { itemId: item.id }, cookies[1])).status, 403)
  await ok(post('/api/reports/keep', { itemId: item.id }, cookies[0]))
  assert.equal(await seen(), true)
  await Promise.all(cookies.map(report))
  assert.equal(await seen(), true, 'the same people can’t hide it again')
  assert.ok((await join_()).hello.corners.some((c) => c.name === 'Tea house'), 'corners survive a restart too')
})

const get = async <T>(path: string, cookie = '') => (await (await fetch(`${base()}/api/${path}`, { headers: { cookie } })).json()) as T
const promote = async (name: string) => {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(dbPath)
  db.prepare('UPDATE users SET admin = 1 WHERE name = ?').run(name)
  db.close()
}

test('likes and replies reach whoever made it', async () => {
  const [author, fan, other] = await Promise.all(['Quin', 'Rosa', 'Sven'].map(signUp))
  const a = await join_(author)
  const item = await put(a, sticky({ text: 'My cat' }))
  const f = await join_(fan)
  f.send({ t: 'like', id: item.id, on: true })
  f.send({ t: 'like', id: item.id, on: true }) // counts once
  a.send({ t: 'like', id: item.id, on: true }) // your own doesn't count
  assert.deepEqual((await a.next('patch')).patch, { likes: 1, replies: 0 })
  assert.equal((await a.next('news')).unread, 1)
  assert.equal((await post('/api/reply', { id: item.id, text: '   ' }, fan)).status, 400)
  assert.equal((await post('/api/reply', { id: item.id, text: 'Nice' })).status, 401)
  await ok(post('/api/reply', { id: item.id, text: 'Nice cat!' }, fan))
  assert.equal((await a.next('news')).unread, 2)
  assert.deepEqual((await join_(fan)).hello.liked, [item.id])
  assert.equal((await join_(author)).hello.unread, 2)

  const news = await get<News[]>('news', author)
  assert.deepEqual(news.map((n) => [n.who, n.reply, n.words, n.fresh]), [['Rosa', 'Nice cat!', 'My cat', true], ['Rosa', null, 'My cat', true]])
  assert.equal((await join_(author)).hello.unread, 0)

  // Whoever wrote it or whose drawing it is on can delete it; nobody else.
  const [reply] = await get<Reply[]>(`replies?id=${item.id}`, author)
  assert.equal(reply.canDelete, true)
  assert.equal((await post('/api/reply/delete', { id: reply.id }, other)).status, 403)
  await ok(post('/api/reply/delete', { id: reply.id }, author))
  f.send({ t: 'like', id: item.id, on: false })
  await f.settle()
  const again = (await join_('')).first.items.find((i) => i.id === item.id)!
  assert.deepEqual([again.likes, again.replies], [0, 0])
})

test('noughts and crosses: turns, winning and starting again', async () => {
  const a = await join_(await signUp('Tia'))
  const b = await join_(await signUp('Uma'))
  const c = await join_(await signUp('Vic'))
  const play = async (who: typeof a, cell: number) => {
    who.send({ t: 'play', table: 0, cell })
    return (await c.next('game')).game
  }
  assert.equal((await play(a, 0)).cells, 'X        ')
  a.send({ t: 'play', table: 0, cell: 1 })
  assert.match((await a.next('notice')).text, /someone else/)
  await play(b, 3)
  b.send({ t: 'play', table: 0, cell: 4 })
  assert.match((await b.next('notice')).text, /Tia’s turn/)
  c.send({ t: 'play', table: 0, cell: 4 })
  assert.match((await c.next('notice')).text, /another table/)
  await play(a, 1)
  await play(b, 4)
  assert.deepEqual(await play(a, 2), { table: 0, cells: 'XXXOO    ', players: ['Tia', 'Uma'], winner: 'X' })
  assert.equal((await play(c, 8)).cells, '        X')
  a.send({ t: 'add', ref: 1, item: sticky({ x: TABLES[0].x, y: TABLES[0].y }) })
  assert.match((await a.next('notice')).text, /game tables/)
})

test('moderators can clear what was just added to an area', async () => {
  const mod = await signUp('Wen')
  const a = await join_(await signUp('Xan'))
  const area = { x: 9000, y: 500, w: 1000, h: 1000 }
  const old = await put(a, sticky({ x: 9100, y: 600 }))
  ahead = 20 * 60_000
  const recent = await put(a, sticky({ x: 9300, y: 600 }))
  const nearby = await put(a, sticky({ x: 10100, y: 600 }))
  assert.equal((await post('/api/clear', { ...area, minutes: 10 }, mod)).status, 403)
  await promote('Wen')
  assert.deepEqual(await (await post('/api/clear', { ...area, minutes: 10, count: true }, mod)).json(), { count: 1 })
  assert.deepEqual(await (await post('/api/clear', { ...area, minutes: 10 }, mod)).json(), { count: 1 })
  const left = (await join_('', area)).first.items.map((i) => i.id)
  assert.ok(left.includes(old.id) && !left.includes(recent.id))
  assert.ok((await join_('', { ...area, x: 10050 })).first.items.some((i) => i.id === nearby.id))
})

test('the prompt area starts fresh each day, and past days can be replayed', async () => {
  const cookie = await signUp('Yan')
  const a = await join_(cookie, { x: 4800, y: 3300, w: 2400, h: 1450 })
  const drawn = await put(a, sticky({ x: TODAY.x + 100, y: TODAY.y + 100, text: 'toast' }))
  const finished = await put(a, sticky({ ...SQUIGGLES[0], w: 100, h: 100, text: '' }))
  const beside = await put(a, sticky({ x: TODAY.x + 100, y: TODAY.y + TODAY.h + 10, text: '' }))
  const { day } = a.hello.today
  assert.ok((await get<Replay>(`replay?day=${day}`)).items.some((i) => i.id === drawn.id))
  assert.ok((await get<Replay>(`replay?day=${day}&scope=board`)).items.some((i) => i.id === beside.id))

  // Reported by enough people to be hidden, just before the day is over.
  const bad = await put(a, sticky({ x: TODAY.x + 500, y: TODAY.y + 100, text: 'bad' }))
  for (const name of ['Rep1', 'Rep2', 'Rep3']) {
    const r = await join_(cookieOf(await post('/api/login', { name, password: 'correct horse' })))
    r.send({ t: 'report', id: bad.id, reason: 'Hate or harassment' })
    await r.next('notice')
  }
  await a.settle()
  a.log.length = 0

  ahead += 24 * 60 * 60_000
  const { today } = await a.next('today')
  assert.ok(today.day > day)
  const { ids } = await a.next('removed')
  assert.ok([drawn, finished, bad].every((i) => ids.includes(i.id)) && !ids.includes(beside.id))

  const past = async () => (await get<Replay>(`replay?day=${day}`)).items.map((i) => i.id)
  assert.deepEqual(await past(), [drawn.id])
  assert.deepEqual((await get<{ day: string }[]>('days')).slice(0, 2).map((d) => d.day), [today.day, day])

  // It can still be reviewed, and survives a restart.
  await server.close()
  server = await startServer(options)
  assert.equal((await join_()).hello.today.day, today.day)
  const mod = cookieOf(await post('/api/login', { name: 'Wen', password: 'correct horse' }))
  const reports = await get<Report[]>('reports', mod)
  assert.ok(reports.some((r) => 'item' in r && r.item.id === bad.id && r.day === day && r.hidden))
  await ok(post('/api/reports/keep', { itemId: bad.id }, mod))
  assert.deepEqual(await past(), [drawn.id, bad.id])
  await ok(post('/api/reports/delete', { itemId: bad.id }, mod))
  await new Promise((r) => setTimeout(r, 1100))
  assert.deepEqual(await past(), [drawn.id])

  // New things never reuse an archived id, and a ban clears past days too.
  const b = await join_(cookie)
  const next = await put(b, sticky())
  assert.ok(next.id > bad.id)
  await ok(post('/api/ban', { userId: next.owner }, mod))
  assert.deepEqual(await past(), [])
})

test('the board grows downwards when no plot is left', async () => {
  const path = join(dir, 'crowded.db')
  const db = openDb(path)
  const plots = plotsOf(8000)
  for (const [i, box] of plots.slice(1).entries()) {
    const user = db.addUser(`Crowd${i}`, 'x')!
    db.addCorner({ ...box, owner: user.id, name: `C${i}`, open: true, key: `k${i}`, by: '' }, 'world')
  }
  db.close()
  await server.close()
  server = await startServer({ ...options, dbPath: path })
  const zed = await signUp('Zed')
  const a = await join_(zed)
  const before = a.hello.height
  await claim(zed) // the last one, or the first of some new ones
  const late = await Promise.all(Array.from({ length: 15 }, (_, i) => signUp(`Late${i}`)))
  for (const cookie of late) await claim(cookie)
  const all = (await join_()).hello
  assert.equal(all.corners.length, plots.length + 15)
  assert.ok(all.corners.every((c, i) => !all.corners.slice(i + 1).some((d) => overlaps(c, d))))
  assert.ok(all.height > 8000 && all.height >= before)
  const low = await put(a, sticky({ x: 5000, y: all.height - 500 }))
  assert.ok((await join_('', { x: 4800, y: all.height - 900, w: 900, h: 900 })).first.items.some((i) => i.id === low.id))
  await server.close()
  server = await startServer({ ...options, dbPath: path })
  assert.equal((await join_()).hello.height, all.height)
  await server.close()
  server = await startServer(options)
})

test('polls: one vote each, which can be moved or taken back', async () => {
  const a = await join_(await signUp('Abe'))
  const cookie = await signUp('Bo')
  const b = await join_(cookie)
  const poll = (over: object = {}) => sticky({ kind: 'poll', color: '#1C7ED6', text: 'Tea or coffee?', options: ['Tea', 'Coffee', 'Neither'], x: 50, y: 50, w: 360, h: 1, ...over })
  for (const bad of [{ options: ['Tea'] }, { options: ['Tea', ' tea '] }, { options: Array(7).fill(0).map(String) }, { options: undefined }, { text: ' ' }]) {
    a.send({ t: 'add', ref: 1, item: poll(bad) })
    assert.match((await a.next('notice')).text, /doesn’t fit|needs/)
  }
  const item = await put(a, poll())
  assert.deepEqual([item.h, item.votes], [cardHeight(360, item.options), [0, 0, 0]])
  const vote = async (who: typeof a, option: number) => {
    who.send({ t: 'vote', id: item.id, option })
    return (await a.next('patch')).patch.votes
  }
  assert.deepEqual(await vote(a, 0), [1, 0, 0])
  assert.deepEqual(await vote(b, 0), [2, 0, 0])
  assert.deepEqual(await vote(b, 1), [1, 1, 0])
  assert.deepEqual((await join_(cookie)).hello.voted, [[item.id, 1]])
  assert.deepEqual(await vote(b, 1), [1, 0, 0])
  b.send({ t: 'vote', id: item.id, option: 9 })
  await b.settle()
  a.send({ t: 'update', id: item.id, patch: { text: 'Changed after voting' } })
  assert.equal((await a.next('item')).item.text, 'Tea or coffee?')
  assert.deepEqual((await join_()).first.items.find((i) => i.id === item.id)!.votes, [1, 0, 0])
})

test('boards are separate places with people, posts, prompts and corners of their own', async () => {
  const fan = await signUp('Cy')
  const cookie = await signUp('Di')
  const asker = await join_(cookie, undefined, 'startups')
  const visitor = await join_('')
  const elsewhere = await join_(fan, undefined, 'music')
  const boards = async (as = '') => new Map((await get<{ boards: BoardInfo[] }>('boards', as)).boards.map((b) => [b.id, b]))
  const ask = () => put(asker, sticky({ kind: 'question', color: '#1C7ED6', text: 'Who needs a designer?', x: 100, y: 100, w: 360 }))
  const first = await ask()

  // It is on that board and nowhere else.
  assert.ok((await join_('', undefined, 'startups')).first.items.some((i) => i.id === first.id))
  assert.ok(!(await join_('', undefined, 'music')).first.items.some((i) => i.id === first.id))
  await visitor.settle()
  assert.ok(!visitor.log.some((m) => m.t === 'item'))
  elsewhere.send({ t: 'like', id: first.id, on: true })
  await elsewhere.settle()
  assert.deepEqual((await get<Posts>('posts?board=startups')).posts.map((p) => [p.text, p.likes]), [['Who needs a designer?', 0]])
  assert.deepEqual((await get<Posts>('posts?board=music')).posts, [])
  // Only the world has a page in the middle. The others start empty, and people arrive where something was written.
  assert.ok(visitor.hello.today.prompt)
  assert.equal(asker.hello.today.prompt, '')
  const fresh = (await join_('', undefined, 'games')).hello
  assert.deepEqual([fresh.today, fresh.games, fresh.start], [{ day: '', prompt: '' }, [], null])

  // Joining one, and what has been asked there since the last visit.
  assert.equal((await post('/api/boards/join', { id: 'startups', on: true })).status, 401)
  assert.equal((await post('/api/boards/join', { id: 'nope', on: true }, fan)).status, 404)
  await ok(post('/api/boards/join', { id: 'startups', on: true }, fan))
  await new Promise((r) => setTimeout(r, 5)) // or joining and asking can happen in the same millisecond
  await ask()
  const startups = (await boards(fan)).get('startups')!
  assert.deepEqual([startups.members, startups.asked, startups.joined, startups.fresh], [1, 2, true, 1])
  assert.equal((await boards()).get('startups')!.joined, false)
  const visit = await join_(fan, undefined, 'startups')
  assert.equal((await boards(fan)).get('startups')!.fresh, 0)

  // A like reaches its maker on another board. The most liked post comes first when sorted by popularity.
  const away = await join_(cookie, undefined, 'pets')
  visit.send({ t: 'like', id: first.id, on: true })
  assert.equal((await away.next('news')).unread, 1)
  assert.equal((await get<News[]>('news', cookie))[0].board, 'startups')
  assert.equal((await get<Posts>('posts?board=startups&sort=liked')).posts[0].id, first.id)
  assert.notEqual((await get<Posts>('posts?board=startups')).posts[0].id, first.id)

  // Cities: each has its own board, which appears once someone goes there.
  assert.ok(!(await boards()).has('city-frankfurt'))
  const local = await join_(fan, undefined, 'city-frankfurt')
  await put(local, sticky({ text: 'Best view of the skyline?' }))
  assert.equal((await boards()).get('city-frankfurt')!.here, 1)
  assert.deepEqual((await get<Posts>('posts?board=city-frankfurt')).posts.map((p) => p.text), ['Best view of the skyline?'])
  assert.deepEqual((await get<Posts>('posts?board=city-berlin')).posts, [])
  assert.equal((await fetch(`${base()}/api/posts?board=city-atlantis`)).status, 404)
  await ok(post('/api/boards/join', { id: 'city-berlin', on: true }, fan))
  assert.equal((await boards(fan)).get('city-berlin')!.joined, true)

  // One corner on each board.
  await claim(cookie, {}, 'startups')
  assert.equal((await post('/api/corner/claim?board=startups', { name: 'Two' }, cookie)).status, 409)
  await claim(cookie, { name: 'Barcelona trip' }, 'pets')

  // Search covers every board: words in any order, without accents or capitals, and corners.
  await put(visit, sticky({ text: 'Itinerary: BARCELÓNA in 3 days', x: 400, y: 100 }))
  const search = async (q: string) => (await get<Found[]>(`search?q=${encodeURIComponent(q)}`)).map((f) => [f.board, f.kind, f.text])
  assert.deepEqual(await search('barcelona'), [['pets', 'corner', 'Barcelona trip'], ['startups', 'sticky', 'Itinerary: BARCELÓNA in 3 days']])
  assert.deepEqual(await search('an itinerary for Barcelona'), [['startups', 'sticky', 'Itinerary: BARCELÓNA in 3 days']])
  assert.deepEqual([await search('madrid'), await search(' '), await search('%')], [[], [], []])
  assert.equal((await fetch(`${base()}/api/posts?board=nope`)).status, 404)
  assert.equal((await fetch(`${base()}/startups`, { redirect: 'manual' })).headers.get('location'), '/#startups')

  // A ban reaches every board, and everything survives a restart.
  await server.close()
  server = await startServer(options)
  assert.equal((await get<Posts>('posts?board=startups')).posts.length, 3)
  assert.equal((await boards()).get('city-frankfurt')!.here, 0) // still known, though nobody is there
  const mod = await signUp('Mo')
  await promote('Mo')
  await ok(post('/api/ban', { userId: first.owner }, mod))
  assert.deepEqual((await get<Posts>('posts?board=startups')).posts.map((p) => p.by), ['Cy'])
  assert.equal((await join_('', undefined, 'pets')).hello.corners.length, 0)
})
