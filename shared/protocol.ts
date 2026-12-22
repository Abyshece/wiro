// Everything the browser and the server must agree on.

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

export type Item = Draft & { id: number; owner: number; by: string }
export type Patch = Partial<Box & { text: string; color: string; size: number }>
export type Me = { id: number; name: string; color: string; admin: boolean }

/** connection id, name, color, x, y, ink color while drawing (or '') */
export type Cursor = [number, string, string, number, number, string]
export type Person = { cid: number; name: string; color: string; x: number; y: number }
export type Report = { item: Item; count: number }

export type ClientMessage =
  | ({ t: 'view' } & Box)
  | { t: 'cursor'; x: number; y: number; ink: string }
  | { t: 'add'; ref: number; item: Draft }
  | { t: 'update'; id: number; patch: Patch }
  | { t: 'remove'; id: number }
  | { t: 'report'; id: number }

export type ServerMessage =
  | { t: 'hello'; me: Me | null; cid: number; focus: { x: number; y: number } }
  | { t: 'tiles'; tiles: number[]; items: Item[]; cursors: Cursor[] }
  | { t: 'item'; item: Item }
  | { t: 'added'; ref: number; item: Item }
  | { t: 'patch'; id: number; patch: Patch }
  | { t: 'removed'; ids: number[] }
  | { t: 'cursors'; list: Cursor[] }
  | { t: 'left'; cid: number }
  | { t: 'people'; count: number; list: Person[] }
  | { t: 'notice'; text: string; ref?: number }

// The board is split into tiles. Each browser only hears about the tiles it is looking at.
const TILE = 1000
const COLS = Math.ceil(BOARD.w / TILE)
const ROWS = Math.ceil(BOARD.h / TILE)
export const TILE_COUNT = COLS * ROWS

export function tilesOf(b: Box): number[] {
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, Math.floor(v / TILE)))
  const out: number[] = []
  for (let r = clamp(b.y, ROWS - 1); r <= clamp(b.y + b.h, ROWS - 1); r++)
    for (let c = clamp(b.x, COLS - 1); c <= clamp(b.x + b.w, COLS - 1); c++) out.push(r * COLS + c)
  return out
}
