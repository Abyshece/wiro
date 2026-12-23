import { BOARD, PLAZA, type Box, type Corner, type Draft, type Item } from '../shared/protocol.ts'
import { drawCard, layoutCard } from './cards.ts'
import { trace } from './path.ts'
import { drawPlaza } from './plaza.ts'
import { selectedItem, state } from './state.ts'
import { FONT, LINE, fitSticky, wrap, type Layout } from './text.ts'

export const canvas = document.querySelector<HTMLCanvasElement>('#board')!
const main = canvas.getContext('2d')!
let ctx = main
// While someone reads comments, the board is blurred and the item they're about is drawn again, sharp, on top.
const veil = Object.assign(document.createElement('div'), { className: 'veil' })
const sharp = Object.assign(document.createElement('canvas'), { className: 'sharp' })
const sharpCtx = sharp.getContext('2d')!
canvas.after(veil, sharp)
/** Pixels per board unit on whatever is being drawn to. */
let scale = 1
const ACCENT = '#3F5BF6'

const layouts = new WeakMap<Draft, Layout & { key: string }>()
const paths = new WeakMap<Draft, Path2D>()
let queued = false
let afterRender = () => {}

export const onRender = (f: () => void) => void (afterRender = f)
export function redraw() {
  if (queued) return
  queued = true
  requestAnimationFrame(() => {
    queued = false
    render()
    afterRender()
  })
}

export const toWorld = (sx: number, sy: number) => ({ x: state.camera.x + sx / state.camera.z, y: state.camera.y + sy / state.camera.z })
export const toScreen = (x: number, y: number) => ({ x: (x - state.camera.x) * state.camera.z, y: (y - state.camera.y) * state.camera.z })
export const viewBox = (): Box => ({ x: state.camera.x, y: state.camera.y, w: innerWidth / state.camera.z, h: innerHeight / state.camera.z })
const overlaps = (a: Box, b: Box, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad

function layoutOf(item: Draft) {
  const key = `${item.text}|${item.w}|${item.size}|${fontVersion}`
  let l = layouts.get(item)
  if (l?.key !== key) {
    l = { key, ...(item.kind === 'question' || item.kind === 'poll' ? layoutCard(item) : item.kind === 'sticky' ? fitSticky(item.text, item.w) : { size: item.size, lines: wrap(item.text, item.size, item.w) }) }
    layouts.set(item, l)
  }
  return l
}

function drawItem(item: Draft) {
  const { x, y, w, h, kind, color, size } = item
  ctx.strokeStyle = ctx.fillStyle = color
  ctx.lineWidth = size
  ctx.lineCap = ctx.lineJoin = 'round'

  if (kind === 'pen') {
    let path = item === state.drawing ? undefined : paths.get(item)
    if (!path) {
      path = new Path2D()
      trace(path, item.points)
      paths.set(item, path)
    }
    ctx.save()
    ctx.translate(x, y)
    ctx.stroke(path)
    ctx.restore()
  } else if (kind === 'arrow') {
    const [x1, y1, x2, y2] = item.points
    const angle = Math.atan2(y2 - y1, x2 - x1)
    const head = Math.min(size * 5, Math.hypot(x2 - x1, y2 - y1) / 2)
    ctx.beginPath()
    ctx.moveTo(x + x1, y + y1)
    ctx.lineTo(x + x2, y + y2)
    for (const side of [-0.5, 0.5]) {
      ctx.moveTo(x + x2, y + y2)
      ctx.lineTo(x + x2 - head * Math.cos(angle + side), y + y2 - head * Math.sin(angle + side))
    }
    ctx.stroke()
  } else if (kind === 'rect') {
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, Math.min(size * 2, w / 2, h / 2))
    ctx.stroke()
  } else if (kind === 'ellipse') {
    ctx.beginPath()
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
    ctx.stroke()
  } else if (kind === 'emoji') {
    ctx.fillStyle = '#000'
    ctx.font = `${w * 0.84}px ${FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(item.text, x + w / 2, y + h * 0.54)
  } else if (kind === 'question' || kind === 'poll') drawCard(ctx, item, layoutOf(item), scale)
  else {
    if (kind === 'sticky') {
      ctx.save()
      ctx.shadowColor = 'rgba(27, 29, 41, 0.2)'
      ctx.shadowBlur = w * 0.06 * scale
      ctx.shadowOffsetY = w * 0.025 * scale
      ctx.fillRect(x, y, w, h)
      ctx.restore()
      ctx.fillStyle = '#1B1D29'
    }
    if (item === state.editing) return // the text box is on top of it
    const { size: font, lines } = layoutOf(item)
    if (font * scale < 2) return // too small to read, so don't spend time on it
    const centered = kind === 'sticky'
    ctx.font = `500 ${font}px ${FONT}`
    ctx.textAlign = centered ? 'center' : 'left'
    ctx.textBaseline = 'middle'
    const top = centered ? y + (h - lines.length * font * LINE) / 2 : y
    lines.forEach((l, i) => ctx.fillText(l.trimEnd(), centered ? x + w / 2 : x, top + (i + 0.5) * font * LINE))
  }
}

/** Draws items onto another canvas, which already has its transform set to `zoom`. */
export function drawOnto(target: CanvasRenderingContext2D, zoom: number, list: Draft[]) {
  ctx = target
  scale = zoom
  list.forEach(drawItem)
  ctx = main
}

function drawBackground() {
  const { x, y, z } = state.camera
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
  ctx.fillStyle = '#DCDCDF'
  ctx.fillRect(0, 0, innerWidth, innerHeight)
  ctx.setTransform(z * devicePixelRatio, 0, 0, z * devicePixelRatio, -x * z * devicePixelRatio, -y * z * devicePixelRatio)
  ctx.fillStyle = '#F2F2F2'
  ctx.fillRect(0, 0, BOARD.w, BOARD.h)

  // Dots stay a comfortable distance apart at any zoom.
  let gap = 25
  while (gap * z < 18) gap *= 2
  const view = viewBox()
  const r = 1.1 / z
  ctx.fillStyle = '#CBCBD0'
  for (let gx = Math.max(gap, Math.ceil(view.x / gap) * gap); gx < Math.min(BOARD.w, view.x + view.w); gx += gap)
    for (let gy = Math.max(gap, Math.ceil(view.y / gap) * gap); gy < Math.min(BOARD.h, view.y + view.h); gy += gap)
      ctx.fillRect(gx - r, gy - r, r * 2, r * 2)
}

function drawCorners() {
  const { z } = state.camera
  const outline = (b: Box, color: string, dashed: boolean) => {
    ctx.strokeStyle = color
    ctx.lineWidth = 2 / z
    ctx.setLineDash(dashed ? [8 / z, 6 / z] : [])
    ctx.strokeRect(b.x, b.y, b.w, b.h)
    ctx.setLineDash([])
  }
  for (const c of state.corners.values()) {
    if (!overlaps(c, viewBox())) continue
    ctx.fillStyle = '#fff'
    ctx.fillRect(c.x, c.y, c.w, c.h)
    outline(c, c.color, false)
  }
  if (state.claim) {
    ctx.fillStyle = '#FCE3E3'
    ctx.fillRect(state.claim.x, state.claim.y, state.claim.w, state.claim.h)
    outline(state.claim, '#C62A2F', true)
  }
}

const TAB = 26
const tabFont = `600 13px ${FONT}`
/** Where a corner's name tab is on screen, or null when it's too small to have one. */
function tabOf(c: Corner) {
  const room = c.w * state.camera.z
  if (room < 50) return null
  ctx.font = tabFont
  let text = c.open ? c.name : `${c.name} · invite only`
  if (ctx.measureText(text).width > room - 18) {
    while (text && ctx.measureText(`${text}…`).width > room - 18) text = [...text].slice(0, -1).join('')
    text += '…'
  }
  const { x, y } = toScreen(c.x, c.y)
  return { text, x: x - 1, y: y - TAB, w: ctx.measureText(text).width + 18, h: TAB }
}

function drawTabs() {
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
  for (const c of state.corners.values()) {
    const tab = overlaps(c, viewBox(), TAB / state.camera.z) && tabOf(c)
    if (!tab) continue
    ctx.fillStyle = c.color
    ctx.beginPath()
    ctx.roundRect(tab.x, tab.y, tab.w, tab.h, [6, 6, 0, 0])
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.font = tabFont
    ctx.fillText(tab.text, tab.x + 9, tab.y + TAB / 2 + 1)
  }
}

export const cornerTabAt = (sx: number, sy: number) =>
  [...state.corners.values()].find((c) => {
    const t = tabOf(c)
    return t && sx >= t.x && sx <= t.x + t.w && sy >= t.y && sy <= t.y + t.h
  })

const HEART = new Path2D('M12 20S4 15 4 9.5A4 4 0 0112 8a4 4 0 018 1.5C20 15 12 20 12 20z')
const BUBBLE = new Path2D('M4 5h16v11.5h-8.5L7 20.5v-4H4z')
const SHOWN = 3000
function drawFound() {
  const { found, camera } = state
  if (!found) return
  const age = performance.now() - found.from
  if (age > SHOWN) return void (state.found = null)
  const pad = (10 + 5 * Math.sin(age / 160)) / camera.z
  ctx.globalAlpha = Math.min(1, (SHOWN - age) / 600)
  ctx.strokeStyle = ACCENT
  ctx.lineWidth = 4 / camera.z
  ctx.beginPath()
  ctx.roundRect(found.x - pad, found.y - pad, found.w + pad * 2, found.h + pad * 2, 10 / camera.z)
  ctx.stroke()
  ctx.globalAlpha = 1
  redraw()
}

/** Likes and comments, on the lower right corner of whatever got them. */
function drawCounts(items: Iterable<Item>) {
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
  ctx.font = `600 12px ${FONT}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  for (const item of items) {
    if (item.id === state.reading && ctx === main) continue
    const replies = item.kind === 'question' ? 0 : item.replies // questions show their own
    if (!item.likes && !replies) continue
    if (Math.max(item.w, item.h) * state.camera.z < 40 || !overlaps(item, viewBox())) continue
    const parts = ([[HEART, '#E5484D', item.likes], [BUBBLE, '#5C5F6B', replies]] as const).filter((p) => p[2])
    const widths = parts.map((p) => 20 + ctx.measureText(String(p[2])).width)
    const w = widths.reduce((a, b) => a + b, 10)
    const corner = toScreen(item.x + item.w, item.y + item.h)
    let x = corner.x - w + 8
    const y = corner.y - 11
    ctx.fillStyle = '#fff'
    ctx.strokeStyle = '#D5D7DE'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.roundRect(x, y, w, 22, 11)
    ctx.fill()
    ctx.stroke()
    parts.forEach(([shape, color, n], i) => {
      ctx.save()
      ctx.translate(x + 6, y + 4)
      ctx.scale(14 / 24, 14 / 24)
      ctx.fillStyle = color
      ctx.fill(shape)
      ctx.restore()
      ctx.fillStyle = '#1C1C1E'
      ctx.fillText(String(n), x + 22, y + 11.5)
      x += widths[i]
    })
  }
}

function drawCursors() {
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
  let moving = false
  for (const c of state.cursors.values()) {
    const dx = c.tx - c.x
    const dy = c.ty - c.y
    if (Math.hypot(dx, dy) * state.camera.z < 0.5) [c.x, c.y] = [c.tx, c.ty]
    else {
      c.x += dx * 0.3
      c.y += dy * 0.3
      moving = true
    }
    const { x, y } = toScreen(c.x, c.y)
    if (x < -200 || y < -50 || x > innerWidth + 20 || y > innerHeight + 20) continue
    ctx.save()
    ctx.translate(x, y)
    ctx.fillStyle = c.color
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 1.5
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(16, 8.6)
    ctx.lineTo(9, 10.6)
    ctx.lineTo(5.4, 17.5)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.font = `600 12px ${FONT}`
    ctx.beginPath()
    ctx.roundRect(13, 17, ctx.measureText(c.name).width + 14, 21, 5)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(c.name, 20, 28)
    ctx.restore()
  }
  if (moving) redraw()
}

let fontVersion = 0
document.fonts.load(`500 20px ${FONT}`).then(() => {
  fontVersion++
  redraw()
})

export const canResize = (i: Item) => i.owner === state.me?.id && !['pen', 'arrow', 'text', 'question', 'poll'].includes(i.kind)

function render() {
  const [w, h] = [innerWidth * devicePixelRatio, innerHeight * devicePixelRatio].map(Math.round)
  if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h]

  scale = state.camera.z * devicePixelRatio
  drawBackground()
  const view = viewBox()
  if (state.today.day && overlaps(PLAZA, view)) drawPlaza(ctx)
  drawCorners()
  for (const item of state.items.values()) if (item.id !== state.reading && overlaps(item, view, item.size)) drawItem(item)
  for (const item of state.pending.values()) drawItem(item)
  for (const c of state.cursors.values()) {
    if (c.trail.length < 4) continue
    ctx.strokeStyle = c.color
    ctx.globalAlpha = 0.6
    ctx.lineWidth = 3 / state.camera.z
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.beginPath()
    trace(ctx, c.trail)
    ctx.stroke()
    ctx.globalAlpha = 1
  }
  if (state.drawing) drawItem(state.drawing)
  if (state.editing && !('id' in state.editing)) drawItem(state.editing)

  const sel = selectedItem()
  if (sel && sel.id !== state.reading) {
    const { z } = state.camera
    const pad = (sel.points.length ? sel.size / 2 : 0) + 4 / z
    ctx.strokeStyle = sel.owner === state.me?.id ? ACCENT : '#868E96'
    ctx.lineWidth = 1.5 / z
    ctx.strokeRect(sel.x - pad, sel.y - pad, sel.w + pad * 2, sel.h + pad * 2)
    if (canResize(sel)) {
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.arc(sel.x + sel.w + pad, sel.y + sel.h + pad, 5.5 / z, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  }
  drawFound()
  drawCounts(state.items.values())
  drawTabs()
  drawCursors()
  drawSharp()
}

function drawSharp() {
  const item = state.reading === null ? undefined : state.items.get(state.reading)
  veil.classList.toggle('on', item ? overlaps(item, viewBox()) : state.reading !== null)
  sharp.hidden = !item
  if (!item) return
  if (sharp.width !== canvas.width || sharp.height !== canvas.height) [sharp.width, sharp.height] = [canvas.width, canvas.height]
  const { x, y, z } = state.camera
  ctx = sharpCtx
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, sharp.width, sharp.height)
  ctx.setTransform(z * devicePixelRatio, 0, 0, z * devicePixelRatio, -x * z * devicePixelRatio, -y * z * devicePixelRatio)
  drawItem(item)
  drawCounts([item])
  ctx = main
}

/** The topmost item under a point. Outlined shapes only count on their line, so things inside stay reachable. */
export function itemAt(x: number, y: number): Item | undefined {
  const slack = 7 / state.camera.z
  return [...state.items.values()].reverse().find((i) => {
    if (!overlaps(i, { x, y, w: 0, h: 0 }, slack + i.size / 2)) return false
    const reach = i.size / 2 + slack
    if (i.points.length) {
      for (let p = 0; p < i.points.length - 2; p += 2) {
        const [ax, ay, bx, by] = [i.x + i.points[p], i.y + i.points[p + 1], i.x + i.points[p + 2], i.y + i.points[p + 3]]
        const len = (bx - ax) ** 2 + (by - ay) ** 2
        const t = len ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len)) : 0
        if (Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) <= reach) return true
      }
      return false
    }
    if (i.kind === 'rect') return !(x > i.x + reach && x < i.x + i.w - reach && y > i.y + reach && y < i.y + i.h - reach)
    if (i.kind === 'ellipse') {
      const [rx, ry] = [i.w / 2, i.h / 2]
      const d = Math.hypot((x - i.x - rx) / rx, (y - i.y - ry) / ry)
      return Math.abs(d - 1) * Math.min(rx, ry) <= reach
    }
    return true
  })
}
