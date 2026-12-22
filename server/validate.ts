import {
  BOARD, EMOJI, INK_COLORS, KINDS, MAX_OPAQUE, MAX_POINTS, MAX_SIZE, MAX_TEXT, STICKY_COLORS,
  type Box, type Draft, type Patch,
} from '../shared/protocol.ts'

// Nothing from a browser is trusted. Each function returns a clean value or null.

const num = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
const round = (v: number) => Math.round(v * 10) / 10

export function cleanText(v: unknown) {
  if (typeof v !== 'string' || v.length > MAX_TEXT) return null
  return v.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ')
}

export function cleanBox(b: Partial<Box> | undefined): Box | null {
  if (!b || !num(b.w, 0, MAX_SIZE) || !num(b.h, 0, MAX_SIZE)) return null
  if (!num(b.x, 0, BOARD.w - b.w) || !num(b.y, 0, BOARD.h - b.h)) return null
  return { x: round(b.x), y: round(b.y), w: round(b.w), h: round(b.h) }
}

export function cleanDraft(d: Partial<Draft> | undefined): Draft | null {
  const box = cleanBox(d)
  const text = cleanText(d?.text)
  if (!d || !box || text === null || !d.kind || !KINDS.includes(d.kind) || !num(d.size, 1, 200)) return null
  if ((d.kind === 'sticky' || d.kind === 'emoji') && Math.max(box.w, box.h) > MAX_OPAQUE) return null
  const colors = d.kind === 'sticky' ? STICKY_COLORS : INK_COLORS
  if (!colors.includes(d.color!)) return null
  if (d.kind === 'emoji' && !EMOJI.includes(text)) return null
  if (d.kind === 'text' && !text.trim()) return null

  let points: number[] = []
  if (d.kind === 'pen' || d.kind === 'arrow') {
    const p = d.points
    if (!Array.isArray(p) || p.length % 2 || p.length < 4 || p.length > MAX_POINTS * 2) return null
    if (d.kind === 'arrow' && p.length !== 4) return null
    if (!p.every((v, i) => num(v, 0, (i % 2 ? box.h : box.w) + 1))) return null
    points = p.map(round)
  }
  return { ...box, kind: d.kind, color: d.color!, text, size: round(d.size), points }
}

/** Applies a patch by validating the item it would produce. */
export function applyPatch(item: Draft, patch: Patch | undefined): Draft | null {
  if (!patch || typeof patch !== 'object') return null
  const next = { ...item }
  for (const k of ['x', 'y', 'text', 'color'] as const) if (patch[k] !== undefined) Object.assign(next, { [k]: patch[k] })
  // Lines keep their shape; their points are relative to a fixed box.
  if (!item.points.length)
    for (const k of ['w', 'h', 'size'] as const) if (patch[k] !== undefined) next[k] = patch[k]
  return cleanDraft(next)
}
