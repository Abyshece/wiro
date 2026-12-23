import { tilesOf, type Box, type Corner, type Cursor, type Day, type Draft, type Game, type Item, type Me, type Person } from '../shared/protocol.ts'

export type Tool = 'select' | 'corner' | 'clear' | Draft['kind']
export type RemoteCursor = {
  name: string
  color: string
  /** Where it is drawn, easing towards where it really is. */
  x: number
  y: number
  tx: number
  ty: number
  ink: string
  /** The line being drawn right now, before it lands on the board as an item. */
  trail: number[]
}

export const state = {
  /** Empty until someone has chosen one. */
  board: '',
  me: null as Me | null,
  cid: 0,
  online: 0,
  people: [] as Person[],
  items: new Map<number, Item>(),
  /** Sent but not yet confirmed by the server. */
  pending: new Map<number, Draft>(),
  cursors: new Map<number, RemoteCursor>(),
  corners: new Map<number, Corner>(),
  today: { day: '', prompt: '' } as Day,
  games: new Map<number, Game>(),
  /** Items this person likes. */
  liked: new Set<number>(),
  /** Which option this person voted for, by poll. */
  voted: new Map<number, number>(),
  unread: 0,
  /** The area being marked out to clean up. */
  claim: null as Box | null,
  /** The item whose comments are being read. The rest of the board is blurred. */
  reading: null as number | null,
  /** What someone was just taken to, outlined for a moment so they see it at once. */
  found: null as (Box & { from: number }) | null,
  tiles: new Set<number>(),
  /** How much of the right side of the screen is behind the list of posts, in pixels. */
  covered: 0,
  /** Height of a phone's keyboard while it covers the page. */
  keyboard: 0,
  tool: 'select' as Tool,
  stickyColor: '#FFE58A',
  inkColor: '#1B1D29',
  cardColor: '#1C7ED6',
  penSize: 4,
  emoji: '❤️',
  selected: null as number | null,
  /** The shape or line under the pointer while drawing. */
  drawing: null as Draft | null,
  editing: null as Draft | Item | null,
  camera: { x: 0, y: 0, z: 0.6 },
}

export const selectedItem = () => (state.selected === null ? undefined : state.items.get(state.selected))

export const myCorner = () => [...state.corners.values()].find((c) => c.owner === state.me?.id)

const inView = (tiles: number[]) => tiles.some((t) => state.tiles.has(t))

/** Forgets whatever the server will no longer keep us posted about. */
export function dropUnwatched() {
  for (const [id, item] of state.items) if (!inView(tilesOf(item))) state.items.delete(id)
  for (const [cid, c] of state.cursors) if (!inView(tilesOf({ x: c.tx, y: c.ty, w: 0, h: 0 }))) state.cursors.delete(cid)
}

export function putItem(item: Item) {
  if (!inView(tilesOf(item))) return void state.items.delete(item.id)
  // Keep creation order, so newer things stay on top after older ones scroll back into view.
  const isLate = !state.items.has(item.id) && [...state.items.keys()].some((id) => id > item.id)
  state.items.set(item.id, item)
  if (isLate) sortItems()
}

export function sortItems() {
  state.items = new Map([...state.items].sort((a, b) => a[0] - b[0]))
}

export function putCursor([cid, name, color, x, y, ink]: Cursor) {
  if (cid === state.cid) return
  const c = state.cursors.get(cid) ?? { name, color, x, y, tx: x, ty: y, ink: '', trail: [] }
  c.tx = x
  c.ty = y
  if (ink) {
    if (!c.ink) c.trail = []
    c.trail.push(x, y)
  } else if (c.ink) {
    const done = c.trail
    // Normally the finished line replaces this at once. If it was refused, let it go.
    setTimeout(() => c.trail === done && (c.trail = []), 800)
  }
  c.ink = ink
  state.cursors.set(cid, c)
}
