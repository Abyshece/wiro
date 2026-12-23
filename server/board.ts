import type { WebSocket } from 'ws'
import {
  INK_COLORS, TILE_COUNT, BOARD, overlaps, tilesOf,
  type Box, type ClientMessage, type Corner, type Cursor, type Draft, type Item, type Me, type Patch, type Report, type ServerMessage,
} from '../shared/protocol.ts'
import type { Db, User } from './db.ts'
import { limiter } from './auth.ts'
import { createCorners, type StoredCorner } from './corners.ts'
import { HttpError } from './errors.ts'
import { applyPatch, cleanBox, cleanDraft } from './validate.ts'

const MAX_ITEMS_PER_USER = 2000
const DAY = 86_400_000
/** Accounts younger than a day are where most spam comes from. */
const MAX_ITEMS_FIRST_DAY = 300
const MAX_COPIES = 3
const REPORTS_TO_HIDE = 3
const CURSORS_PER_TILE = 60
const PEOPLE_LISTED = 40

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

export const userColor = (id: number) => INK_COLORS[1 + (id % (INK_COLORS.length - 2))]

export function createBoard(db: Db) {
  const items = new Map<number, Item>()
  const owned = new Map<number, Set<Item>>()
  const hidden = new Set<number>()
  const corners = createCorners(db)
  const clients = new Set<Client>()
  const tiles = Array.from({ length: TILE_COUNT }, () => ({
    items: new Set<Item>(),
    viewers: new Set<Client>(),
    cursors: new Set<Client>(),
    moved: new Set<Client>(),
  }))
  const dirty = new Map<number, Item>()
  const removed = new Set<number>()
  let nextItem = 1
  let nextCid = 1
  let focus = { x: BOARD.w / 2, y: BOARD.h / 2 }

  const mayAdd = limiter(3, 60)
  const mayUpdate = limiter(30, 60)
  const mayReport = limiter(0.1, 10)
  const mayTalk = limiter(100, 200)

  const ownedBy = (user: number) => owned.get(user) ?? new Set<Item>()
  function index(item: Item) {
    items.set(item.id, item)
    owned.set(item.owner, ownedBy(item.owner).add(item))
    for (const t of tilesOf(item)) tiles[t].items.add(item)
    // Newcomers land where things are happening, but not where they aren't allowed to join in.
    if ([...corners.all.values()].every((c) => c.open || !overlaps(c, item))) focus = { x: item.x + item.w / 2, y: item.y + item.h / 2 }
  }
  for (const item of db.loadItems()) {
    index(item)
    nextItem = item.id + 1
  }

  const sendRaw = (c: Client, data: string) => c.ws.readyState === c.ws.OPEN && c.ws.send(data)
  const send = (c: Client, m: ServerMessage) => sendRaw(c, JSON.stringify(m))
  const viewersOf = (list: number[]) => new Set(list.flatMap((t) => [...tiles[t].viewers]))
  const asCorner = ({ key: _key, people: _people, ...c }: StoredCorner, me: Me | null): Corner => ({
    ...c, color: userColor(c.owner), can: !!me && corners.mayDraw(corners.all.get(c.id)!, me.id),
  })
  const announce = (corner: StoredCorner) => {
    for (const c of clients) send(c, { t: 'corner', corner: asCorner(corner, c.me) })
    return corner
  }
  function dropCorner(id: number) {
    corners.drop(id)
    for (const c of clients) send(c, { t: 'cornerGone', id })
  }

  function hide(item: Item) {
    hidden.add(item.id)
    const on = tilesOf(item)
    for (const t of on) tiles[t].items.delete(item)
    for (const c of viewersOf(on)) send(c, { t: 'removed', ids: [item.id] })
  }
  function unhide(item: Item) {
    if (!hidden.delete(item.id)) return
    const on = tilesOf(item)
    for (const t of on) tiles[t].items.add(item)
    for (const c of viewersOf(on)) send(c, { t: 'item', item })
  }

  const asCursor = (c: Client): Cursor => [c.cid, c.name, c.color, c.cursor!.x, c.cursor!.y, c.cursor!.ink]

  function setView(c: Client, next: Set<number>) {
    for (const t of c.tiles) if (!next.has(t)) tiles[t].viewers.delete(c)
    const fresh = [...next].filter((t) => !c.tiles.has(t))
    for (const t of fresh) tiles[t].viewers.add(c)
    c.tiles = next
    if (!fresh.length) return
    const found = new Set(fresh.flatMap((t) => [...tiles[t].items]))
    const cursors = fresh.flatMap((t) => [...tiles[t].cursors].filter((o) => o !== c).slice(0, CURSORS_PER_TILE).map(asCursor))
    send(c, { t: 'tiles', tiles: fresh, items: [...found], cursors })
  }

  function add(user: Me, draft: Draft): Item {
    const item: Item = { ...draft, id: nextItem++, owner: user.id, by: user.name }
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
    const after = tilesOf(item)
    for (const t of before) tiles[t].items.delete(item)
    for (const t of after) tiles[t].items.add(item)
    dirty.set(item.id, item)

    // People who already had it get the difference; people it just moved in front of get all of it.
    const had = viewersOf(before)
    const patchData = JSON.stringify({ t: 'patch', id: item.id, patch } satisfies ServerMessage)
    const itemData = JSON.stringify({ t: 'item', item } satisfies ServerMessage)
    for (const c of viewersOf([...before, ...after])) if (c !== except) sendRaw(c, had.has(c) ? patchData : itemData)
  }

  function remove(list: Item[]) {
    const byViewer = new Map<Client, number[]>()
    for (const item of list) {
      items.delete(item.id)
      dirty.delete(item.id)
      removed.add(item.id)
      hidden.delete(item.id)
      ownedBy(item.owner).delete(item)
      const on = tilesOf(item)
      for (const t of on) tiles[t].items.delete(item)
      for (const c of viewersOf(on)) byViewer.set(c, [...(byViewer.get(c) ?? []), item.id])
    }
    for (const [c, ids] of byViewer) send(c, { t: 'removed', ids })
  }

  function flush() {
    if (!dirty.size && !removed.size) return
    db.save(dirty.values(), removed)
    dirty.clear()
    removed.clear()
  }

  function handle(c: Client, m: ClientMessage) {
    if (m.t === 'view') {
      if ([m.x, m.y, m.w, m.h].every(Number.isFinite)) setView(c, new Set(tilesOf(m)))
      return
    }
    if (m.t === 'cursor') {
      const at = cleanBox({ x: m.x, y: m.y, w: 0, h: 0 })
      if (!at) return
      const tile = tilesOf(at)[0]
      if (c.cursor && c.cursor.tile !== tile) {
        tiles[c.cursor.tile].cursors.delete(c)
        tiles[c.cursor.tile].moved.add(c) // so people watching the old tile see it leave
      }
      c.cursor = { x: at.x, y: at.y, ink: c.me && INK_COLORS.includes(m.ink) ? m.ink : '', tile }
      tiles[tile].cursors.add(c)
      tiles[tile].moved.add(c)
      return
    }

    // Everything below changes the board, so it needs an account.
    const { me } = c
    if (!me) return send(c, { t: 'notice', text: 'Sign up to add to the board.' })

    if (m.t === 'add') {
      const refuse = (text: string) => send(c, { t: 'notice', text, ref: Number(m.ref) })
      if (!mayAdd(me.id)) return refuse('That was a lot at once. Wait a few seconds and carry on.')
      const had = ownedBy(me.id)
      if (had.size >= MAX_ITEMS_FIRST_DAY && Date.now() - c.since < DAY)
        return refuse(`New accounts can add ${MAX_ITEMS_FIRST_DAY} things on their first day. You can add more tomorrow.`)
      if (had.size >= MAX_ITEMS_PER_USER)
        return refuse(`You have ${MAX_ITEMS_PER_USER} things on the board, which is the limit. Delete some to add more.`)
      const draft = cleanDraft(m.item)
      if (!draft) return refuse('That doesn’t fit on the board. Try it further from the edge, or smaller.')
      const refusing = corners.refusing(draft, me.id)
      if (refusing) return refuse(`${refusing.by} chooses who can draw in “${refusing.name}”.`)
      const words = draft.text.trim().toLowerCase()
      if (words.length >= 8 && [...had].filter((i) => i.text.trim().toLowerCase() === words).length >= MAX_COPIES)
        return refuse(`You’ve already put that on the board ${MAX_COPIES} times.`)
      const item = add(me, draft)
      send(c, { t: 'added', ref: Number(m.ref), item })
      const data = JSON.stringify({ t: 'item', item } satisfies ServerMessage)
      for (const v of viewersOf(tilesOf(item))) if (v !== c) sendRaw(v, data)
      return
    }

    const item = items.get(m.id)
    if (!item || hidden.has(item.id)) return
    if (m.t === 'report') {
      if (!mayReport(me.id)) return send(c, { t: 'notice', text: 'You’ve sent a lot of reports. Try again in a minute.' })
      flush() // the report row points at the item row
      if (db.report(item.id, me.id, Date.now() - c.since >= DAY) >= REPORTS_TO_HIDE) hide(item)
      return send(c, { t: 'notice', text: 'Reported. A moderator will look at it.' })
    }
    const mine = item.owner === me.id
    if (m.t === 'remove') {
      const corner = corners.ownedBy(me.id)
      if (mine || me.admin || (corner && overlaps(corner, item))) remove([item])
    } else if (m.t === 'update' && mine) {
      const next = mayUpdate(me.id) ? applyPatch(item, m.patch) : null
      const refusing = next && corners.refusing(next, me.id)
      if (next && !refusing) return change(item, next, c)
      send(c, { t: 'item', item }) // put the sender's copy back
      if (refusing) send(c, { t: 'notice', text: `${refusing.by} chooses who can draw in “${refusing.name}”.` })
    }
  }

  function connect(ws: WebSocket, user: User | undefined) {
    const me = user ? { id: user.id, name: user.name, color: userColor(user.id), admin: !!user.admin } : null
    const c: Client = { ws, cid: nextCid++, me, since: user?.created ?? 0, name: me?.name ?? 'Guest', color: me?.color ?? '#868E96', tiles: new Set(), cursor: null }
    clients.add(c)
    send(c, { t: 'hello', me, cid: c.cid, focus, corners: [...corners.all.values()].map((k) => asCorner(k, me)) })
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
      clients.delete(c)
      setView(c, new Set())
      if (!c.cursor) return
      const t = tiles[c.cursor.tile]
      t.cursors.delete(c)
      for (const tile of tiles) tile.moved.delete(c)
      for (const v of t.viewers) send(v, { t: 'left', cid: c.cid })
    })
  }

  for (const { id, trusted } of db.reports()) if (trusted >= REPORTS_TO_HIDE) hide(items.get(id)!)

  const cursorTimer = setInterval(() => {
    for (const t of tiles) {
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
  }, 2000)

  const saveTimer = setInterval(flush, 1000)

  return {
    connect,
    reports: (): Report[] => [
      ...db.cornerReports().map(({ id, count }) => ({ corner: asCorner(corners.all.get(id)!, null), count })),
      ...db.reports().flatMap(({ id, count }) => (items.has(id) ? [{ item: items.get(id)!, count, hidden: hidden.has(id) }] : [])).slice(0, 100),
    ],
    /** A moderator decided it can stay. */
    keep({ itemId, cornerId }: { itemId?: unknown; cornerId?: unknown }) {
      if (cornerId) return db.dismissCornerReports(Number(cornerId))
      const item = items.get(Number(itemId))
      if (!item) return
      db.dismissReports(item.id)
      unhide(item)
    },
    corner: {
      mine(user: User) {
        const { key, people } = corners.mine(user.id)
        return { key, people: [...people.values()] }
      },
      claim(user: User, input: Record<string, unknown>) {
        const isTaken = (box: Box) => tilesOf(box).flatMap((t) => [...tiles[t].items]).some((i) => i.owner !== user.id && overlaps(i, box))
        return announce(corners.claim(user, input, isTaken)).id
      },
      update: (user: User, input: Record<string, unknown>) => void announce(corners.update(user.id, input)),
      join: (user: User, id: number, key: unknown) => void announce(corners.join({ id: user.id, name: user.name }, id, key)),
      /** Also clears away what they put there. */
      block(user: User, personId: number) {
        const person = db.userById(personId)
        if (!person) throw new HttpError(404, 'There’s no such person.')
        const corner = announce(corners.block(user.id, { id: person.id, name: person.name }))
        remove([...ownedBy(personId)].filter((i) => overlaps(corner, i)))
      },
      forget: (user: User, personId: number) => void announce(corners.forget(user.id, personId)),
      /** Drawings stay; only the claim goes. */
      giveUp(user: User, id: number) {
        const corner = corners.all.get(id)
        if (!corner || (corner.owner !== user.id && !user.admin)) throw new HttpError(403, 'That isn’t your corner.')
        dropCorner(id)
      },
      report(user: User, id: number) {
        if (!corners.all.has(id)) throw new HttpError(404, 'That corner is gone.')
        db.reportCorner(id, user.id)
      },
    },
    /** Bans the user, removes everything they made and disconnects them. */
    ban(userId: number) {
      if (!db.ban(userId)) return false
      remove([...ownedBy(userId)])
      const corner = corners.ownedBy(userId)
      if (corner) dropCorner(corner.id)
      for (const c of clients)
        if (c.me?.id === userId) {
          c.me = null // messages already on the wire must not count
          c.ws.close(1008, 'Banned')
        }
      return true
    },
    close() {
      for (const t of [cursorTimer, peopleTimer, saveTimer]) clearInterval(t)
      flush()
    },
  }
}
