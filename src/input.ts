import { BOARD, MAX_OPAQUE, MAX_POINTS, MAX_SIZE, overlaps, type Box, type Draft, type Item, type Patch } from '../shared/protocol.ts'
import { add, likeOnce, remember, remove, undo, update, vote } from './actions.ts'
import { pan, showAll, zoomTo } from './camera.ts'
import { edit } from './editor.ts'
import { send } from './net.ts'
import { burst } from './dom.ts'
import { canResize, canvas, cornerTabAt, itemAt, redraw, toWorld } from './render.ts'
import { partAt } from './cards.ts'
import { cellAt } from './plaza.ts'
import { myCorner, selectedItem, state, type Tool } from './state.ts'

type Gesture =
  /** `tap` is what happens if the pointer lifts before it has moved. */
  | { do: 'pan'; x: number; y: number; tap?: () => void }
  | { do: 'pen' }
  | { do: 'shape'; x: number; y: number }
  | { do: 'clear'; x: number; y: number }
  | { do: 'move' | 'resize'; item: Item; before: Item; x: number; y: number; moved: boolean; sent: number; tap?: () => void }

let gesture: Gesture | null = null
let spaceDown = false
/** When the last tap was, to tell two quick ones from two separate ones. */
let lastTap = 0
export const DOUBLE = 350
/** When a click on the blurred board closed the comments. Its second click shouldn't like what was behind it. */
let closedAt = -Infinity
let lastCursor = 0
let last = { x: 0, y: 0 }
const pointers = new Map<number, { x: number; y: number }>()

let ui: { setTool: (t: Tool) => void; askToSignUp: () => void; selectionChanged: () => void; openCorner: (id: number) => void; cleanUp: (box: Box) => void; openAsk: (kind: 'question' | 'poll', x: number, y: number) => void; openThread: (item: Item, write: boolean) => void; showComments: (item: Item) => void; closeThread: () => void; toast: (text: string) => void }
export const onInput = (h: typeof ui) => void (ui = h)

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
/** New things look about the same size on screen however far you're zoomed. */
const scaled = (px: number, min: number, max: number) => clamp(px / state.camera.z, min, max)

export function select(id: number | null) {
  state.selected = id
  ui.selectionChanged()
  redraw()
}

const blank = (kind: Draft['kind'], x: number, y: number): Draft => ({
  kind, x, y, w: 0, h: 0, text: '', points: [], size: scaled(state.penSize, 0.5, 80), color: state.inkColor,
})

/** Exactly what was dragged over. */
const dragged = (x1: number, y1: number, x2: number, y2: number): Box => ({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) })

export const canDelete = (item: Item) => {
  const corner = myCorner()
  return !!state.me && (item.owner === state.me.id || state.me.admin || (!!corner && overlaps(corner, item)))
}

function sendCursor(x: number, y: number, force = false) {
  const now = performance.now()
  if (!force && now - lastCursor < 50) return
  lastCursor = now
  const drawing = gesture?.do === 'pen' ? state.inkColor : ''
  send({ t: 'cursor', x: clamp(x, 0, BOARD.w), y: clamp(y, 0, BOARD.h), ink: drawing })
}

function onHandle(item: Item, x: number, y: number) {
  const { z } = state.camera
  return canResize(item) && Math.hypot(x - item.x - item.w - 4 / z, y - item.y - item.h - 4 / z) < 12 / z
}

canvas.addEventListener('pointerdown', (e) => {
  if (state.editing) {
    // Clicking away finishes the text; it shouldn't also start something new.
    ;(document.activeElement as HTMLElement).blur()
    return e.preventDefault()
  }
  canvas.focus()
  canvas.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  last = { x: e.clientX, y: e.clientY }
  if (pointers.size === 2) {
    // A second finger means pinch, so drop whatever the first one started.
    state.drawing = null
    state.claim = null
    gesture = null
    return redraw()
  }
  const { x, y } = toWorld(e.clientX, e.clientY)
  if (e.button === 1 || spaceDown) return void (gesture = { do: 'pan', x: e.clientX, y: e.clientY })
  if (e.button !== 0) return
  if (state.reading !== null) {
    const read = state.items.get(state.reading)
    if (!read || x < read.x || y < read.y || x > read.x + read.w || y > read.y + read.h) {
      closedAt = performance.now()
      return ui.closeThread()
    }
  }

  const { tool } = state
  const cell = cellAt(x, y)
  if (cell && tool !== 'clear') {
    select(null)
    gesture = { do: 'pan', x: e.clientX, y: e.clientY, tap: () => (state.me ? void send({ t: 'play', ...cell }) : ui.askToSignUp()) }
    return
  }
  if (tool === 'select') {
    const tab = cornerTabAt(e.clientX, e.clientY)
    if (tab) return ui.openCorner(tab.id)
    const current = selectedItem()
    if (current && onHandle(current, x, y)) {
      gesture = { do: 'resize', item: current, before: { ...current }, x, y, moved: false, sent: 0 }
      return
    }
    const hit = itemAt(x, y)
    const part = hit && partAt(hit, x, y)
    const act = part === undefined ? undefined : () => {
      if (performance.now() - lastTap < DOUBLE) return // or a double click would vote and take it back
      lastTap = performance.now()
      if (part === 'answers') ui.openThread(hit!, true)
      else if (state.me) vote(hit!, part)
      else ui.askToSignUp()
    }
    select(act ? null : (hit?.id ?? null))
    // A click on something with comments shows them, but dragging it doesn't.
    const tap = act ?? (hit?.replies ? () => ui.showComments(hit) : undefined)
    gesture = hit && hit.owner === state.me?.id
      ? { do: 'move', item: hit, before: { ...hit }, x, y, moved: false, sent: 0, tap }
      : { do: 'pan', x: e.clientX, y: e.clientY, tap }
    return
  }
  if (!state.me) return ui.askToSignUp()
  if (x < 0 || y < 0 || x > BOARD.w || y > BOARD.h) return
  if (tool === 'clear') return void (gesture = { do: 'clear', x, y })
  // Say so before someone spends time on a note that would be refused.
  const closed = [...state.corners.values()].find((c) => !c.can && overlaps(c, { x, y, w: 0, h: 0 }))
  if (closed) return ui.toast(`${closed.by} chooses who can draw in “${closed.name}”.`)

  if (tool === 'question' || tool === 'poll') {
    e.preventDefault()
    ui.setTool('select')
    ui.openAsk(tool, x, y)
  } else if (tool === 'sticky') {
    e.preventDefault()
    const w = scaled(180, 40, MAX_OPAQUE)
    ui.setTool('select')
    const place = (v: number, max: number) => clamp(v - w / 2, 0, max - w)
    edit({ ...blank('sticky', place(x, BOARD.w), place(y, BOARD.h)), w, h: w, size: 1, color: state.stickyColor })
  } else if (tool === 'text') {
    e.preventDefault()
    const size = scaled(24, 5, 160)
    ui.setTool('select')
    edit({ ...blank('text', x, clamp(y - size * 0.65, 0, BOARD.h)), size })
  } else if (tool === 'emoji') {
    const w = scaled(52, 10, MAX_OPAQUE)
    add({ ...blank('emoji', x - w / 2, y - w / 2), w, h: w, size: 1, text: state.emoji })
  } else if (tool === 'pen') {
    gesture = { do: 'pen' }
    state.drawing = { ...blank('pen', 0, 0), points: [x, y] }
    sendCursor(x, y, true)
  } else {
    gesture = { do: 'shape', x, y }
  }
})

canvas.addEventListener('pointermove', (e) => {
  const from = pointers.get(e.pointerId)
  const { x, y } = toWorld(e.clientX, e.clientY)
  if (from && pointers.size === 2) {
    const other = [...pointers].find(([id]) => id !== e.pointerId)![1]
    const spread = (p: { x: number; y: number }) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y))
    const now = { x: e.clientX, y: e.clientY }
    pan((now.x - from.x) / 2, (now.y - from.y) / 2)
    zoomTo((state.camera.z * spread(now)) / spread(from), (now.x + other.x) / 2, (now.y + other.y) / 2)
    pointers.set(e.pointerId, now)
    return
  }
  if (from) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  sendCursor(x, y)

  if (!gesture) {
    if (state.tool === 'select' && !spaceDown) {
      const sel = selectedItem()
      canvas.style.cursor = sel && onHandle(sel, x, y) ? 'nwse-resize' : cornerTabAt(e.clientX, e.clientY) || cellAt(x, y) || itemAt(x, y) ? 'pointer' : ''
    }
  } else if (gesture.do === 'pan') {
    if (gesture.tap && Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) < 6) return
    gesture.tap = undefined
    canvas.style.cursor = 'grabbing'
    pan(e.clientX - last.x, e.clientY - last.y)
  } else if (gesture.do === 'pen') {
    // Browsers batch fast movement; the in-between points keep curves smooth.
    const events = e.getCoalescedEvents?.() ?? []
    for (const p of events.length ? events : [e]) {
      const w = toWorld(p.clientX, p.clientY)
      addPoint(clamp(w.x, 0, BOARD.w), clamp(w.y, 0, BOARD.h))
    }
    redraw()
  } else if (gesture.do === 'clear') {
    state.claim = dragged(gesture.x, gesture.y, x, y)
    redraw()
  } else if (gesture.do === 'shape') {
    const x2 = clamp(x, Math.max(0, gesture.x - MAX_SIZE), Math.min(BOARD.w, gesture.x + MAX_SIZE))
    const y2 = clamp(y, Math.max(0, gesture.y - MAX_SIZE), Math.min(BOARD.h, gesture.y + MAX_SIZE))
    const d = blank(state.tool as Draft['kind'], Math.min(gesture.x, x2), Math.min(gesture.y, y2))
    d.w = Math.abs(x2 - gesture.x)
    d.h = Math.abs(y2 - gesture.y)
    if (e.shiftKey && d.kind !== 'arrow') d.w = d.h = Math.min(d.w, d.h)
    if (d.kind === 'arrow') d.points = [gesture.x - d.x, gesture.y - d.y, x2 - d.x, y2 - d.y]
    state.drawing = d
    redraw()
  } else dragItem(gesture, x, y)
  last = { x: e.clientX, y: e.clientY }
})

function addPoint(x: number, y: number) {
  const p = state.drawing!.points
  if (Math.hypot(x - p[p.length - 2], y - p[p.length - 1]) * state.camera.z < 1.5) return
  p.push(x, y)
  const xs = p.filter((_, i) => i % 2 === 0)
  const ys = p.filter((_, i) => i % 2)
  const tooBig = Math.max(...xs) - Math.min(...xs) > MAX_SIZE - 100 || Math.max(...ys) - Math.min(...ys) > MAX_SIZE - 100
  if (p.length >= MAX_POINTS * 2 || tooBig) {
    finishStroke()
    state.drawing = { ...blank('pen', 0, 0), points: [x, y] } // carry on as a new line from here
  }
}

function finishStroke() {
  const d = state.drawing
  state.drawing = null
  if (!d) return
  if (d.points.length === 2) d.points.push(d.points[0] + 0.1, d.points[1]) // a tap is a dot
  const xs = d.points.filter((_, i) => i % 2 === 0)
  const ys = d.points.filter((_, i) => i % 2)
  d.x = Math.min(...xs)
  d.y = Math.min(...ys)
  d.w = Math.max(...xs) - d.x
  d.h = Math.max(...ys) - d.y
  add({ ...d, points: d.points.map((v, i) => Math.round((v - (i % 2 ? d.y : d.x)) * 10) / 10) })
}

function dragItem(g: Extract<Gesture, { before: Item }>, x: number, y: number) {
  const { item, before } = g
  const [dx, dy] = [x - g.x, y - g.y]
  if (!g.moved && Math.hypot(dx, dy) * state.camera.z < 4) return
  g.moved = true
  if (g.do === 'move') {
    item.x = clamp(before.x + dx, 0, BOARD.w - item.w)
    item.y = clamp(before.y + dy, 0, BOARD.h - item.h)
  } else {
    const square = item.kind === 'sticky' || item.kind === 'emoji'
    const max = square ? MAX_OPAQUE : MAX_SIZE
    item.w = clamp(before.w + (square ? Math.max(dx, dy) : dx), 20, Math.min(max, BOARD.w - item.x))
    item.h = square ? item.w : clamp(before.h + dy, 20, Math.min(max, BOARD.h - item.y))
    if (square) item.w = item.h = Math.min(item.w, BOARD.h - item.y)
  }
  redraw()
  if (performance.now() - g.sent > 60) sendDrag(g)
}

function sendDrag(g: Extract<Gesture, { before: Item }>) {
  g.sent = performance.now()
  const { x, y, w, h } = g.item
  const patch: Patch = g.do === 'move' ? { x, y } : { w, h }
  update(g.item, patch)
}

function endPointer(e: PointerEvent) {
  pointers.delete(e.pointerId)
  const g = gesture
  gesture = null
  canvas.style.cursor = ''
  if (!g) return
  if (g.do === 'pan') {
    if (g.tap) g.tap()
    else if (state.selected === null && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 6) ui.closeThread()
  } else if (g.do === 'pen') {
    finishStroke()
    const { x, y } = toWorld(e.clientX, e.clientY)
    sendCursor(x, y, true)
  } else if (g.do === 'shape') {
    const d = state.drawing
    state.drawing = null
    if (d && Math.max(d.w, d.h) * state.camera.z > 6) {
      add(d)
      ui.setTool('select')
    }
  } else if (g.do === 'clear') {
    if (state.claim?.w && state.claim.h) ui.cleanUp(state.claim)
  } else if (g.moved) {
    remember(g.before)
    sendDrag(g)
  } else g.tap?.()
  // Phones don't all send a double click.
  if (e.pointerType === 'touch' && state.tool === 'select' && Math.hypot(e.clientX - touched.x, e.clientY - touched.y) < 24 && performance.now() - touched.at < DOUBLE) likeAt(e)
  touched = { x: e.clientX, y: e.clientY, at: performance.now() }
  redraw()
}
let touched = { x: 0, y: 0, at: 0 }

/** Likes what's there. Returns someone's own thing instead, as that can't be liked. */
function likeAt({ clientX, clientY }: { clientX: number; clientY: number }) {
  if (performance.now() - closedAt < 2 * DOUBLE) return
  const { x, y } = toWorld(clientX, clientY)
  const hit = cellAt(x, y) ? undefined : itemAt(x, y)
  if (!hit || partAt(hit, x, y) !== undefined) return
  if (!state.me) return ui.askToSignUp()
  if (hit.owner === state.me.id) return hit
  likeOnce(hit)
  burst(clientX, clientY)
}
canvas.addEventListener('pointerup', endPointer)
canvas.addEventListener('pointercancel', endPointer)

canvas.addEventListener('dblclick', (e) => {
  if (state.tool !== 'select') return
  const mine = likeAt(e)
  if (mine) editItem(mine)
})

export function editItem(item: Item) {
  if (item.owner !== state.me?.id || (item.kind !== 'sticky' && item.kind !== 'text')) return
  select(null)
  ui.closeThread()
  edit(item)
}

canvas.addEventListener('wheel', (e) => {
  e.preventDefault()
  const unit = e.deltaMode === 1 ? 20 : 1
  if (e.ctrlKey || e.metaKey) zoomTo(state.camera.z * Math.exp(-clamp(e.deltaY * unit, -60, 60) * 0.008), e.clientX, e.clientY)
  else if (e.shiftKey && !e.deltaX) pan(-e.deltaY * unit, 0)
  else pan(-e.deltaX * unit, -e.deltaY * unit)
}, { passive: false })

export const SHORTCUTS: Record<string, Tool> = {
  v: 'select', n: 'sticky', t: 'text', p: 'pen', r: 'rect', o: 'ellipse', a: 'arrow', e: 'emoji', q: 'question', l: 'poll', c: 'corner',
}

addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).closest?.('input, textarea, dialog')) return
  const key = e.key.toLowerCase()
  if (e.ctrlKey || e.metaKey) {
    if (key === 'z' && !e.shiftKey) undo()
    else if (key === '=' || key === '+') zoomTo(state.camera.z * 1.25)
    else if (key === '-') zoomTo(state.camera.z / 1.25)
    else if (key === '0') zoomTo(1)
    else return
    return e.preventDefault()
  }
  if (e.altKey) return
  const sel = selectedItem()
  if (key === ' ' && (e.target === canvas || e.target === document.body)) {
    spaceDown = true
    canvas.style.cursor = 'grab'
    e.preventDefault()
  } else if (SHORTCUTS[key]) {
    e.preventDefault() // or the letter lands in the sign-up form this may open
    ui.setTool(SHORTCUTS[key])
  } else if (key === '1' && e.shiftKey || key === '!') showAll()
  else if (key === 'escape') {
    select(null)
    ui.closeThread()
    ui.setTool('select')
  } else if ((key === 'delete' || key === 'backspace') && sel && canDelete(sel)) remove(sel)
  else if (key === 'enter' && sel && e.target === canvas) {
    e.preventDefault()
    editItem(sel)
  }
})
addEventListener('keyup', (e) => {
  if (e.key !== ' ') return
  spaceDown = false
  canvas.style.cursor = ''
})
