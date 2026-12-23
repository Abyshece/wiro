// Everything the browser and the server must agree on.

/** The height grows as corners fill the board, on the server and in every browser. */
export const BOARD = { w: 12000, h: 8000 }
export const MAX_SIZE = 3000
/** Stickies and emoji are opaque, so they stay small enough not to bury other people's work. */
export const MAX_OPAQUE = 600
export const MAX_TEXT = 500
export const MAX_POINTS = 1500

export const STICKY_COLORS = ['#FFE58A', '#FFC59E', '#FFB3C7', '#C9B8FF', '#A9D4FF', '#A8E6CF', '#D9EE94', '#FFFFFF']
export const INK_COLORS = ['#1B1D29', '#E5484D', '#F08C00', '#2B9A66', '#1C7ED6', '#7048E8', '#D6409F', '#868E96']
export const EMOJI = ['❤️', '👍', '😂', '🔥', '👏', '🎉', '🤔', '👀', '💡', '⭐', '😍', '👋']

export const KINDS = ['pen', 'sticky', 'text', 'rect', 'ellipse', 'arrow', 'emoji'] as const
export type Kind = (typeof KINDS)[number]

export type Box = { x: number; y: number; w: number; h: number }

/** What a client sends to create something. */
export type Draft = Box & {
  kind: Kind
  color: string
  text: string
  /** Stroke width for lines and shapes, font size for text. */
  size: number
  /** Flat x,y pairs relative to the item's own x,y. Used by pen and arrow. */
  points: number[]
}

export type Item = Draft & { id: number; owner: number; by: string; at: number; likes: number; replies: number }
export type Patch = Partial<Box & { text: string; color: string; size: number; likes: number; replies: number }>
export type Me = { id: number; name: string; color: string; admin: boolean }

/** connection id, name, color, x, y, ink color while drawing (or '') */
export type Cursor = [number, string, string, number, number, string]
export type Person = { cid: number; name: string; color: string; x: number; y: number }

/** A named area that belongs to someone. `can` says whether the person receiving this may draw in it. */
export type Corner = Box & { id: number; owner: number; by: string; color: string; name: string; open: boolean; can: boolean }
export type CornerPerson = { id: number; name: string; blocked: boolean }
export const CORNER = { minW: 400, minH: 300, maxW: 1200, maxH: 900, maxName: 40 }
/** The middle of the board, where newcomers arrive. Nobody can claim it. */
export const PLAZA: Box = { x: 4800, y: 3300, w: 2400, h: 1450 }

/** `hidden` things have been reported often enough to be off the board until a moderator decides. */
export type Report = { count: number } & ({ item: Item; hidden: boolean; day: string | null } | { corner: Corner } | { reply: Reply })

export const MAX_REPLY = 200
export type Reply = { id: number; item: number; user: number; by: string; text: string; at: number; canDelete: boolean }
/** Something that happened to your drawing. `day` is set when it has moved to a past day's prompt. */
export type News = { item: number; kind: Kind; words: string; box: Box; day: string | null; who: string; others: number; reply: string | null; at: number; fresh: boolean }

export type Day = { day: string; prompt: string }
export type Replay = Day & { items: Item[] }
/** The prompt's area, and boxes that all start with the same squiggle. Both start fresh every day. */
export const TODAY: Box = { x: 5250, y: 3450, w: 1500, h: 1050 }
export const SQUIGGLES: Box[] = [3450, 3805, 4160].map((y) => ({ x: 4830, y, w: 340, h: 340 }))
export const contains = (b: Box, i: Box) => {
  const [x, y] = [i.x + i.w / 2, i.y + i.h / 2]
  return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h
}

/** Noughts and crosses. `cells` is nine characters: X, O or a space. */
export type Game = { table: number; cells: string; players: (string | null)[]; winner: '' | 'X' | 'O' | 'draw' }
export const TABLES: Box[] = [3480, 3840, 4200].map((y) => ({ x: 6860, y, w: 300, h: 300 }))

export type ClientMessage =
  | ({ t: 'view' } & Box)
  | { t: 'cursor'; x: number; y: number; ink: string }
  | { t: 'add'; ref: number; item: Draft }
  | { t: 'update'; id: number; patch: Patch }
  | { t: 'remove'; id: number }
  | { t: 'report'; id: number }
  | { t: 'like'; id: number; on: boolean }
  | { t: 'play'; table: number; cell: number }

export type ServerMessage =
  | { t: 'hello'; me: Me | null; cid: number; corners: Corner[]; today: Day; games: Game[]; height: number; liked: number[]; unread: number }
  | { t: 'today'; today: Day }
  | { t: 'game'; game: Game }
  | { t: 'grow'; height: number }
  | { t: 'news'; unread: number }
  | { t: 'tiles'; tiles: number[]; items: Item[]; cursors: Cursor[] }
  | { t: 'item'; item: Item }
  | { t: 'added'; ref: number; item: Item }
  | { t: 'patch'; id: number; patch: Patch }
  | { t: 'removed'; ids: number[] }
  | { t: 'cursors'; list: Cursor[] }
  | { t: 'left'; cid: number }
  | { t: 'corner'; corner: Corner }
  | { t: 'cornerGone'; id: number }
  | { t: 'people'; count: number; list: Person[] }
  | { t: 'notice'; text: string; ref?: number }

export const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

// The board is split into tiles. Each browser only hears about the tiles it is looking at.
const TILE = 1000
const COLS = Math.ceil(BOARD.w / TILE)
const rows = () => Math.ceil(BOARD.h / TILE)
export const tileCount = () => COLS * rows()

export function tilesOf(b: Box): number[] {
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, Math.floor(v / TILE)))
  const out: number[] = []
  for (let r = clamp(b.y, rows() - 1); r <= clamp(b.y + b.h, rows() - 1); r++)
    for (let c = clamp(b.x, COLS - 1); c <= clamp(b.x + b.w, COLS - 1); c++) out.push(r * COLS + c)
  return out
}
