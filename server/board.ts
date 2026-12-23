import type { WebSocket } from 'ws'
import {
  BOARD, DAILY, INK_COLORS, MAX_HEIGHT, MAX_REPLY, PLAZA, REASONS, SQUIGGLES, TABLES, TODAY, contains, overlaps, plotsOf, tilesOf,
  type Box, type ClientMessage, type Corner, type Cursor, type Day, type Draft, type Found, type Item, type Me, type Patch, type Post, type Posts, type Replay, type Reply, type Report, type ServerMessage, type Sort,
} from '../shared/protocol.ts'
import { plain } from '../shared/cities.ts'
import { PROMPTS } from '../shared/prompts.ts'
import type { Db, User } from './db.ts'
import { limiter } from './auth.ts'
import { createCorners, type StoredCorner } from './corners.ts'
import { HttpError } from './errors.ts'
import { createGames } from './games.ts'
import { createSpace } from './space.ts'
import { applyPatch, cleanBox, cleanDraft, cleanText } from './validate.ts'

const MAX_ITEMS_PER_USER = 2000
const DAY = 86_400_000
const HOUR = 3_600_000
/** Accounts younger than a day are where most spam comes from. */
const MAX_ITEMS_FIRST_DAY = 300
const MAX_COPIES = 3
const REPORTS_TO_HIDE = 3
const MAX_REPLIES_FIRST_DAY = 30
const MAX_REPLAY = 3000
/** Coordinates in one replay, which keeps it to a few megabytes at most. */
const MAX_REPLAY_POINTS = 400_000
const GROW_BY = 2000
/** The board grows once corners and drawings cover this much of it. */
const CROWDED = 0.35
const CURSORS_PER_TILE = 60
const PEOPLE_LISTED = 40
const POSTS_LISTED = 60

type Client = {
  ws: WebSocket
  cid: number
  me: Me | null
  /** When the account was made. */
  since: number
  name: string
  color: string
  tiles: Set<number>
  cursor: { x: number; y: number; ink: string; tile: number } | null
}

const NO_SHARE = 'You’ve filled your share of the open space on this board. Delete something, or carry on in your own corner.'

export const userColor = (id: number) => INK_COLORS[1 + (id % (INK_COLORS.length - 2))]

export const asMe = (user: User | undefined): Me | null => (user ? { id: user.id, name: user.name, color: userColor(user.id), admin: !!user.admin } : null)

/** What all boards share, so that limits and news don't depend on which one someone is on. */
export type Hub = ReturnType<typeof createHub>
export function createHub(db: Db) {
  return {
    nextItem: db.lastItemId() + 1,
    owned: new Map<number, Set<Item>>(),
    clients: new Set<Client>(),
    mayAdd: limiter(3, 60),
    mayUpdate: limiter(30, 60),
    mayReport: limiter(0.1, 10),
    mayLike: limiter(1, 30),
    mayPlay: limiter(3, 20),
  }
}

const reasonOf = (v: unknown) => REASONS.find((r) => r === v) ?? 'Something else'
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)

const known = new WeakMap<Item, { text: string; plain: string }>()
/** An item's words as they are searched, worked out once. */
function searchable(item: Item) {
  const text = [item.text, ...(item.options ?? [])].join(' ')
  let entry = known.get(item)
  if (entry?.text !== text) known.set(item, (entry = { text, plain: plain(text) }))
  return entry!.plain
}
export const popularity = (p: { likes: number; replies: number; votes: number }) => p.likes * 2 + p.replies * 2 + p.votes
const asPost = ({ id, kind, by, text, at, likes, replies, votes = [], x, y, w, h }: Item): Post => ({ id, kind, by, text, at, likes, replies, votes: votes.reduce((a, b) => a + b, 0), x, y, w, h })

export type Board = ReturnType<typeof createBoard>
export function createBoard(id: string, db: Db, hub: Hub, now: () => number) {
  const items = new Map<number, Item>()
  const hidden = new Set<number>()
  const corners = createCorners(db, id)
  const space = createSpace(corners.around)
  const clients = new Set<Client>()
  const newTile = () => ({ items: new Set<Item>(), viewers: new Set<Client>(), cursors: new Set<Client>(), moved: new Set<Client>() })
  /** Made when first needed, as most boards only ever use a few. */
  const tiles = new Map<number, ReturnType<typeof newTile>>()
  function tileAt(n: number) {
    let tile = tiles.get(n)
    if (!tile) tiles.set(n, (tile = newTile()))
    return tile
  }
  let height = BOARD.h
  const dirty = new Map<number, Item>()
  const removed = new Set<number>()
  let nextCid = 1
  const daily = id === DAILY
  let today: Day = (daily && db.days(id)[0]) || { day: '', prompt: '' }
  const games = createGames((game) => toAll({ t: 'game', game }))

  const { mayAdd, mayUpdate, mayReport, mayLike, mayPlay } = hub
  const mayTalk = limiter(100, 200)

  /** Everything someone has made, on every board. */
  const ownedBy = (user: number) => hub.owned.get(user) ?? new Set<Item>()
  function index(item: Item) {
    items.set(item.id, item)
    hub.owned.set(item.owner, ownedBy(item.owner).add(item))
    space.take(item)
    for (const t of tilesOf(item)) tileAt(t).items.add(item)
  }
  /** Makes the board taller once much of it is taken. */
  function grow() {
    const taken = [...corners.all.values()].reduce((sum, c) => sum + c.w * c.h, space.used())
    while (height < MAX_HEIGHT && taken > CROWDED * BOARD.w * height) height += GROW_BY
  }
  /** Runs something that may make the board taller, and lets everyone know if it did. */
  function growing<T>(f: () => T): T {
    const before = height
    const result = f()
    if (height > before) toAll({ t: 'grow', height })
    return result
  }
  /** The empty plot closest to the middle, making the board taller if there is none. */
  function freeSpot() {
    const far = (b: Box) => Math.hypot(b.x + b.w / 2 - PLAZA.x - PLAZA.w / 2, b.y + b.h / 2 - PLAZA.y - PLAZA.h / 2)
    const taken = (plot: Box) => tilesOf(plot).some((t) => [...tileAt(t).items].some((i) => overlaps(i, plot))) || [...corners.all.values()].some((c) => overlaps(c, plot))
    const given = new Set([...corners.all.values()].map((c) => `${c.x},${c.y}`)) // rules out nearly all of them at once
    for (;;) {
      const plot = plotsOf(height).filter((p) => !given.has(`${p.x},${p.y}`)).sort((a, b) => far(a) - far(b)).find((p) => !taken(p))
      if (plot || height >= MAX_HEIGHT) return plot
      height += GROW_BY
    }
  }
  const written = () => [...items.values()].filter((i) => i.kind !== 'emoji' && i.text.trim().length > 1 && !hidden.has(i.id))
  const sawBoard = (c: Client) => void (c.me && db.seeBoard(id, c.me.id, now()))
  const saved = db.loadItems(id)
  const lowest = [...saved, ...corners.all.values()].reduce((low, b) => Math.max(low, b.y + b.h), height)
  height = Math.ceil(lowest / GROW_BY) * GROW_BY
  saved.forEach(index)
  grow()

  const sendRaw = (c: Client, data: string) => c.ws.readyState === c.ws.OPEN && c.ws.send(data)
  const send = (c: Client, m: ServerMessage) => sendRaw(c, JSON.stringify(m))
  const toAll = (m: ServerMessage) => {
    const data = JSON.stringify(m)
    for (const c of clients) sendRaw(c, data)
  }
  const viewersOf = (list: number[]) => new Set(list.flatMap((t) => [...tileAt(t).viewers]))
  const asCorner = ({ key: _key, people: _people, ...c }: StoredCorner, me: Me | null): Corner => ({
    ...c, color: userColor(c.owner), can: !!me && corners.mayDraw(corners.all.get(c.id)!, me.id),
  })
  const announce = (corner: StoredCorner) => {
    for (const c of clients) send(c, { t: 'corner', corner: asCorner(corner, c.me) })
    return corner
  }
  function dropCorner(corner: number) {
    const box = corners.all.get(corner)!
    corners.drop(corner)
    for (const i of items.values()) if (overlaps(box, i)) space.take(i) // it's in the open now
    toAll({ t: 'cornerGone', id: corner })
  }

  function hide(item: Item) {
    hidden.add(item.id)
    const on = tilesOf(item)
    for (const t of on) tileAt(t).items.delete(item)
    for (const c of viewersOf(on)) send(c, { t: 'removed', ids: [item.id] })
  }
  function unhide(item: Item) {
    if (!hidden.delete(item.id)) return
    const on = tilesOf(item)
    for (const t of on) tileAt(t).items.add(item)
    for (const c of viewersOf(on)) send(c, { t: 'item', item })
  }

  const asCursor = (c: Client): Cursor => [c.cid, c.name, c.color, c.cursor!.x, c.cursor!.y, c.cursor!.ink]

  function setView(c: Client, next: Set<number>) {
    for (const t of c.tiles) if (!next.has(t)) tileAt(t).viewers.delete(c)
    const fresh = [...next].filter((t) => !c.tiles.has(t))
    for (const t of fresh) tileAt(t).viewers.add(c)
    c.tiles = next
    if (!fresh.length) return
    const found = new Set(fresh.flatMap((t) => [...tileAt(t).items]))
    const cursors = fresh.flatMap((t) => [...tileAt(t).cursors].filter((o) => o !== c).slice(0, CURSORS_PER_TILE).map(asCursor))
    send(c, { t: 'tiles', tiles: fresh, items: [...found], cursors })
  }

  function add(user: Me, draft: Draft): Item {
    const item: Item = { ...draft, id: hub.nextItem++, owner: user.id, by: user.name, at: now(), likes: 0, replies: 0, ...(draft.options && { votes: draft.options.map(() => 0) }) }
    index(item)
    dirty.set(item.id, item)
    return item
  }

  function change(item: Item, next: Draft, except: Client) {
    const before = tilesOf(item)
    const patch: Patch = {}
    for (const k of ['x', 'y', 'w', 'h', 'text', 'color', 'size'] as const)
      if (item[k] !== next[k]) Object.assign(patch, { [k]: next[k] })
    Object.assign(item, next)
    space.take(item)
    const after = tilesOf(item)
    for (const t of before) tileAt(t).items.delete(item)
    for (const t of after) tileAt(t).items.add(item)
    dirty.set(item.id, item)

    // People who already had it get the difference; people it just moved in front of get all of it.
    const had = viewersOf(before)
    const patchData = JSON.stringify({ t: 'patch', id: item.id, patch } satisfies ServerMessage)
    const itemData = JSON.stringify({ t: 'item', item } satisfies ServerMessage)
    for (const c of viewersOf([...before, ...after])) if (c !== except) sendRaw(c, had.has(c) ? patchData : itemData)
  }

  /** Takes things off the board. Unless `keep`, they are deleted for good. */
  function remove(list: Item[], keep = false) {
    const byViewer = new Map<Client, number[]>()
    for (const item of list) {
      items.delete(item.id)
      dirty.delete(item.id)
      if (!keep) removed.add(item.id)
      hidden.delete(item.id)
      space.free(item.id)
      ownedBy(item.owner).delete(item)
      const on = tilesOf(item)
      for (const t of on) tileAt(t).items.delete(item)
      for (const c of viewersOf(on)) byViewer.set(c, [...(byViewer.get(c) ?? []), item.id])
    }
    for (const [c, ids] of byViewer) send(c, { t: 'removed', ids })
  }

  function flush() {
    if (!dirty.size && !removed.size) return
    db.save(dirty.values(), removed, id)
    dirty.clear()
    removed.clear()
  }

  /** At midnight UTC the prompt's area starts fresh. What was there stays in the archive, to watch later. */
  function turnDay() {
    const day = dayOf(now())
    if (!daily || day <= today.day) return
    if (today.day) {
      const done = [...items.values()].filter((i) => [TODAY, ...SQUIGGLES].some((b) => contains(b, i)))
      flush()
      db.archive(done, today.day)
      remove(done, true)
    }
    db.startDay(id, day, PROMPTS[Math.floor(Date.parse(day) / DAY) % PROMPTS.length])
    today = db.day(id, day)!
    toAll({ t: 'today', today })
  }

  function showCounts(item: Item, patch: Patch) {
    Object.assign(item, patch)
    for (const c of viewersOf(tilesOf(item))) send(c, { t: 'patch', id: item.id, patch })
  }

  /** Updates the counts everyone sees on an item, and tells whoever made it. */
  function recount(item: Item) {
    const patch = db.counts(item.id)
    showCounts(item, patch)
    for (const c of hub.clients) if (c.me?.id === item.owner) send(c, { t: 'news', unread: db.unread(item.owner) })
  }

  /** Why someone can't put something here, or nothing if they can. */
  function refusal(box: Box, user: number) {
    if (daily && TABLES.some((t) => overlaps(t, box))) return 'That’s in the way of the game tables.'
    const corner = corners.refusing(box, user)
    return corner && `${corner.by} chooses who can draw in “${corner.name}”.`
  }
  const mayTidy = (user: { id: number; admin: unknown }, item: Item) => {
    const corner = corners.ownedBy(user.id)
    return item.owner === user.id || !!user.admin || (!!corner && overlaps(corner, item))
  }

  function handle(c: Client, m: ClientMessage) {
    if (m.t === 'view') {
      if ([m.x, m.y, m.w, m.h].every(Number.isFinite)) setView(c, new Set(tilesOf(m)))
      return
    }
    if (m.t === 'cursor') {
      const at = cleanBox({ x: m.x, y: m.y, w: 0, h: 0 }, height)
      if (!at) return
      const tile = tilesOf(at)[0]
      if (c.cursor && c.cursor.tile !== tile) {
        tileAt(c.cursor.tile).cursors.delete(c)
        tileAt(c.cursor.tile).moved.add(c) // so people watching the old tile see it leave
      }
      c.cursor = { x: at.x, y: at.y, ink: c.me && INK_COLORS.includes(m.ink) ? m.ink : '', tile }
      tileAt(tile).cursors.add(c)
      tileAt(tile).moved.add(c)
      return
    }

    // Everything below changes the board, so it needs an account.
    const { me } = c
    if (!me) return send(c, { t: 'notice', text: 'Sign up to add to the board.' })

    if (m.t === 'add') {
      const refuse = (text: string) => send(c, { t: 'notice', text, ref: Number(m.ref) })
      if (!mayAdd(me.id)) return refuse('That was a lot at once. Wait a few seconds and carry on.')
      const had = ownedBy(me.id)
      if (had.size >= MAX_ITEMS_FIRST_DAY && now() - c.since < DAY)
        return refuse(`New accounts can add ${MAX_ITEMS_FIRST_DAY} things on their first day. You can add more tomorrow.`)
      if (had.size >= MAX_ITEMS_PER_USER)
        return refuse(`You have ${MAX_ITEMS_PER_USER} things on the board, which is the limit. Delete some to add more.`)
      const draft = cleanDraft(m.item, height)
      if (!draft) return refuse('That doesn’t fit on the board. Try it further from the edge, or smaller.')
      const why = refusal(draft, me.id)
      if (why) return refuse(why)
      if (!space.fits(me.id, draft)) return refuse(NO_SHARE)
      const words = draft.text.trim().toLowerCase()
      if (words.length >= 8 && [...had].filter((i) => i.text.trim().toLowerCase() === words).length >= MAX_COPIES)
        return refuse(`You’ve already put that on the board ${MAX_COPIES} times.`)
      const item = add(me, draft)
      send(c, { t: 'added', ref: Number(m.ref), item })
      const data = JSON.stringify({ t: 'item', item } satisfies ServerMessage)
      for (const v of viewersOf(tilesOf(item))) if (v !== c) sendRaw(v, data)
      return
    }

    if (m.t === 'play') {
      const why = daily && mayPlay(me.id) ? games.play(me, m.table, m.cell) : undefined
      return why ? send(c, { t: 'notice', text: why }) : undefined
    }

    const item = items.get(m.id)
    if (!item || hidden.has(item.id)) return
    if (m.t === 'report') {
      if (!mayReport(me.id)) return send(c, { t: 'notice', text: 'You’ve sent a lot of reports. Try again in a minute.' })
      flush() // the report row points at the item row
      if (db.report(item.id, me.id, now() - c.since >= DAY, reasonOf(m.reason)) >= REPORTS_TO_HIDE) hide(item)
      return send(c, { t: 'notice', text: 'Reported. A moderator will look at it.' })
    }
    const mine = item.owner === me.id
    if (m.t === 'like') {
      if (mine || !mayLike(me.id)) return
      flush() // the like row points at the item row
      if (db.setLike(item.id, me.id, m.on === true, now())) recount(item)
      return
    }
    if (m.t === 'vote') {
      if (!item.options || !Number.isInteger(m.option) || !(m.option in item.options) || !mayLike(me.id)) return
      flush() // the vote row points at the item row
      db.vote(item.id, me.id, m.option)
      return showCounts(item, { votes: db.votes(item) })
    }
    if (m.t === 'remove') {
      if (mayTidy(me, item)) remove([item])
    } else if (m.t === 'update' && mine) {
      const next = mayUpdate(me.id) ? applyPatch(item, m.patch, height) : null
      const why = next && (refusal(next, me.id) ?? (space.fits(me.id, next, item.id) ? undefined : NO_SHARE))
      if (next && !why) return change(item, next, c)
      send(c, { t: 'item', item }) // put the sender's copy back
      if (why) send(c, { t: 'notice', text: why })
    }
  }

  const boxOf = (i: Item | undefined) => (i ? { x: i.x, y: i.y, w: i.w, h: i.h } : null)
  function connect(ws: WebSocket, user: User | undefined) {
    const me = asMe(user)
    const c: Client = { ws, cid: nextCid++, me, since: user?.created ?? 0, name: me?.name ?? 'Guest', color: me?.color ?? '#868E96', tiles: new Set(), cursor: null }
    clients.add(c)
    hub.clients.add(c)
    sawBoard(c)
    send(c, {
      t: 'hello', me, cid: c.cid, today, games: daily ? games.all() : [], height,
      // Without a page in the middle, people arrive where something was written last.
      start: daily ? null : boxOf([...items.values()].findLast((i) => i.text && !hidden.has(i.id) && !corners.around(i))),
      corners: [...corners.all.values()].map((k) => asCorner(k, me)),
      liked: me ? db.likedBy(me.id) : [],
      voted: me ? db.votedBy(me.id) : [],
      unread: me ? db.unread(me.id) : 0,
    })
    sendRaw(c, peopleData())

    ws.on('message', (data) => {
      if (!mayTalk(`c${c.cid}`)) return ws.close(1008, 'Too many messages')
      let m: ClientMessage | null = null
      try {
        m = JSON.parse(String(data))
      } catch {}
      if (m && typeof m === 'object') handle(c, m)
    })
    ws.on('error', () => {})
    ws.on('close', () => {
      hub.clients.delete(c)
      if (clients.delete(c)) sawBoard(c)
      setView(c, new Set())
      if (!c.cursor) return
      const t = tileAt(c.cursor.tile)
      t.cursors.delete(c)
      for (const tile of tiles.values()) tile.moved.delete(c)
      for (const v of t.viewers) send(v, { t: 'left', cid: c.cid })
    })
  }

  for (const r of db.reports()) if (r.trusted >= REPORTS_TO_HIDE && items.has(r.id)) hide(items.get(r.id)!)
  turnDay()

  const cursorTimer = setInterval(() => {
    for (const t of tiles.values()) {
      if (!t.moved.size) continue
      const list = [...t.moved].slice(0, CURSORS_PER_TILE).map(asCursor)
      t.moved.clear()
      const data = JSON.stringify({ t: 'cursors', list } satisfies ServerMessage)
      // A slow connection skips cursor frames instead of queueing them.
      for (const v of t.viewers) if (v.ws.bufferedAmount < 500_000) sendRaw(v, data)
    }
  }, 50)

  function peopleData() {
    const seen = new Map<number, Client>()
    for (const c of clients) if (c.me && c.cursor && seen.size < PEOPLE_LISTED) seen.set(c.me.id, c)
    const list = [...seen.values()].map((c) => ({ cid: c.cid, name: c.name, color: c.color, x: c.cursor!.x, y: c.cursor!.y }))
    return JSON.stringify({ t: 'people', count: clients.size, list } satisfies ServerMessage)
  }
  const peopleTimer = setInterval(() => {
    const data = peopleData()
    for (const c of clients) sendRaw(c, data)
    turnDay()
    games.tidy()
  }, 2000)

  const saveTimer = setInterval(() => {
    if (dirty.size) growing(grow)
    flush()
  }, 1000)

  const asReply = (r: Omit<Reply, 'canDelete' | 'liked'>, user: User | undefined, liked?: Set<number>): Reply => {
    const item = items.get(r.item)
    return { ...r, liked: !!liked?.has(r.id), canDelete: !!user && (r.user === user.id || !!user.admin || (!!item && mayTidy(user, item))) }
  }
  function findReply(id: number) {
    const reply = db.reply(id)
    if (!reply) throw new HttpError(404, 'That comment is gone.')
    return reply
  }

  return {
    connect,
    id,
    /** How busy it is: people here now, and questions and polls in all and since someone's last visit. */
    activity(since: number | undefined, user: number | undefined) {
      const asked = [...items.values()].filter((i) => (i.kind === 'question' || i.kind === 'poll') && !hidden.has(i.id))
      const fresh = since === undefined ? 0 : asked.filter((i) => i.at > since && i.owner !== user).length
      return { here: clients.size, asked: asked.length, fresh }
    },
    /** Everything with words in it, newest first or most popular first. */
    posts(sort: Sort): Posts {
      const all = written()
      const score = {
        new: () => 0,
        // What people react to, sinking as it gets older
        hot: (p: Post) => (popularity(p) + 1) / ((now() - p.at) / HOUR + 2) ** 1.2,
        liked: (p: Post) => p.likes,
        commented: (p: Post) => p.replies,
      }[sort]
      return {
        posts: all
          .map((i) => ({ ...asPost(i), owner: i.owner, color: userColor(i.owner) }))
          .sort((a, b) => score(b) - score(a) || b.at - a.at || b.id - a.id)
          .slice(0, POSTS_LISTED)
          .map((p) => ({ ...p, comments: p.replies ? db.latestReplies(p.id).map(({ by, text, likes }) => ({ by, text, likes })) : [] })),
        counts: {
          posts: all.length,
          questions: all.filter((i) => i.kind === 'question').length,
          polls: all.filter((i) => i.kind === 'poll').length,
          comments: all.reduce((n, i) => n + i.replies, 0),
        },
      }
    },
    /** What has all of these words in it. */
    search(words: string[]): Found[] {
      const has = (text: string) => words.every((w) => text.includes(w))
      return [
        ...[...corners.all.values()].filter((c) => has(plain(c.name))).map(({ id: corner, by, name, x, y, w, h }) => ({ board: id, id: corner, kind: 'corner' as const, by, text: name, at: 0, likes: 0, replies: 0, votes: 0, x, y, w, h })),
        ...written().filter((i) => has(searchable(i))).map((i) => ({ board: id, ...asPost(i) })),
      ]
    },
    reports(): Report[] {
      const board = id
      return [
        ...db.reportedReplies().flatMap(({ reply: r, reasons }) => (items.has(r.item) || db.archivedItem(r.item, id) ? [{ board, reply: asReply(r, undefined), count: 1, reasons }] : [])),
        ...db.cornerReports().flatMap((r) => (corners.all.has(r.id) ? [{ board, corner: asCorner(corners.all.get(r.id)!, null), count: r.count, reasons: r.reasons }] : [])),
        ...db.reports().flatMap((r) => {
          const found = items.has(r.id) ? { item: items.get(r.id)!, day: null } : db.archivedItem(r.id, id)
          return found ? [{ board, ...found, count: r.count, reasons: r.reasons, hidden: r.trusted >= REPORTS_TO_HIDE }] : []
        }).slice(0, 100),
      ]
    },
    /** A moderator decided it can stay. */
    keep({ itemId, cornerId, replyId }: { itemId?: unknown; cornerId?: unknown; replyId?: unknown }) {
      if (replyId) return db.keepReply(Number(replyId))
      if (cornerId) return db.dismissCornerReports(Number(cornerId))
      db.dismissReports(Number(itemId))
      const item = items.get(Number(itemId))
      if (item) unhide(item)
    },
    /** Works on past days' drawings too, which are no longer on the board. */
    deleteItem(itemId: number) {
      const item = items.get(itemId)
      if (item) return remove([item])
      if (db.archivedItem(itemId, id)) removed.add(itemId)
    },
    /** Removes what was added to an area in the last while. With `count`, only says how much that would be. */
    clear(input: { minutes?: unknown; count?: unknown } & Partial<Box>) {
      const { x, y, w, h } = input
      const minutes = Number(input.minutes)
      if (![x, y, w, h, minutes].every(Number.isFinite)) throw new HttpError(400, 'Pick an area and a time.')
      const box = { x, y, w, h } as Box
      const found = [...items.values()].filter((i) => contains(box, i) && i.at >= now() - minutes * 60_000)
      if (!input.count) remove(found)
      return { count: found.length }
    },
    days: {
      list: () => db.days(id).filter((d) => d.day === today.day || d.count > 0),
      replay(day: string, wholeBoard: boolean): Replay {
        const that = db.day(id, day)
        if (!that) throw new HttpError(404, 'There’s nothing from that day.')
        const live = wholeBoard || day === today.day
        const reported = new Set(db.reports().flatMap((r) => (r.trusted >= REPORTS_TO_HIDE ? [r.id] : [])))
        let room = MAX_REPLAY_POINTS
        const found = (live ? [...items.values()] : db.archivedItems(id, day))
          .filter((i) => !reported.has(i.id) && (wholeBoard ? dayOf(i.at) === day : contains(TODAY, i)))
          .slice(-MAX_REPLAY)
          .reverse()
          .filter((i) => (room -= i.points.length) >= 0)
        return { ...that, items: found.reverse() }
      },
    },
    social: {
      replies(user: User | undefined, id: number) {
        const liked = user && db.likedReplies(user.id, id)
        return db.replies(id).map((r) => asReply(r, user, liked))
      },
      likeReply(user: User, id: number, on: boolean) {
        const reply = findReply(id)
        if (reply.user === user.id) throw new HttpError(400, 'You can’t like your own comment.')
        if (!mayLike(user.id)) throw new HttpError(429, 'That was a lot at once. Wait a few seconds.')
        db.setReplyLike(id, user.id, on)
        const item = items.get(reply.item)
        if (item) showCounts(item, db.counts(item.id)) // so anyone reading along sees it
      },
      reply(user: User, id: number, input: unknown) {
        const item = items.get(id)
        if (!item || hidden.has(id)) throw new HttpError(404, 'That’s no longer on the board.')
        const text = cleanText(input)?.trim()
        if (!text || text.length > MAX_REPLY) throw new HttpError(400, `Write up to ${MAX_REPLY} characters.`)
        const { total, same } = db.repliesBy(user.id, text)
        if (text.length >= 8 && (same ?? 0) >= MAX_COPIES) throw new HttpError(429, `You’ve already said that ${MAX_COPIES} times.`)
        if (total >= MAX_REPLIES_FIRST_DAY && now() - user.created < DAY) throw new HttpError(429, 'New accounts can only comment so much on their first day. You can say more tomorrow.')
        flush() // the reply row points at the item row
        db.addReply(id, user.id, text, now())
        recount(item)
      },
      deleteReply(user: User, id: number) {
        const reply = asReply(findReply(id), user)
        if (!reply.canDelete) throw new HttpError(403, 'You can’t delete that.')
        db.dropReply(id)
        const item = items.get(reply.item)
        if (item) recount(item)
      },
      reportReply: (id: number, reason: unknown) => db.reportReply(findReply(id).id, reasonOf(reason)),
      /** Reading the list marks it as read. */
      news(user: User) {
        const list = db.news(user.id)
        db.markRead(user.id, now())
        return list
      },
    },
    corner: {
      mine(user: User) {
        const { key, people } = corners.mine(user.id)
        return { key, people: [...people.values()] }
      },
      claim(user: User, input: Record<string, unknown>) {
        const corner = growing(() => corners.claim(user, input, freeSpot))
        return asCorner(announce(corner), asMe(user))
      },
      update: (user: User, input: Record<string, unknown>) => void announce(corners.update(user.id, input)),
      join: (user: User, id: number, key: unknown) => void announce(corners.join({ id: user.id, name: user.name }, id, key)),
      /** Also clears away what they put there. */
      block(user: User, personId: number) {
        const person = db.userById(personId)
        if (!person) throw new HttpError(404, 'There’s no such person.')
        const corner = announce(corners.block(user.id, { id: person.id, name: person.name }))
        remove([...ownedBy(personId)].filter((i) => items.has(i.id) && overlaps(corner, i)))
      },
      forget: (user: User, personId: number) => void announce(corners.forget(user.id, personId)),
      /** Drawings stay; only the claim goes. */
      giveUp(user: User, id: number) {
        const corner = corners.all.get(id)
        if (!corner || (corner.owner !== user.id && !user.admin)) throw new HttpError(403, 'That isn’t your corner.')
        dropCorner(id)
      },
      report(user: User, id: number, reason: unknown) {
        if (!corners.all.has(id)) throw new HttpError(404, 'That corner is gone.')
        db.reportCorner(id, user.id, reasonOf(reason))
      },
    },
    /** Takes everything someone made off this board, with their corner, and disconnects them. */
    removePerson(userId: number) {
      remove([...ownedBy(userId)].filter((i) => items.has(i.id)))
      flush()
      const corner = corners.ownedBy(userId)
      if (corner) dropCorner(corner.id)
      for (const c of clients)
        if (c.me?.id === userId) {
          c.me = null // messages already on the wire must not count
          c.ws.close(1008, 'Account closed')
        }
    },
    forgetPerson: corners.forgetPerson,
    /** Shows the right counts again after likes, votes and replies have gone. */
    refresh(ids: number[]) {
      for (const item of ids.flatMap((i) => items.get(i) ?? [])) {
        recount(item)
        if (item.options) showCounts(item, { votes: db.votes(item) })
      }
    },
    close() {
      for (const t of [cursorTimer, peopleTimer, saveTimer]) clearInterval(t)
      clients.forEach(sawBoard)
      clients.clear() // they may only notice after the database has closed
      flush()
    },
  }
}
