import { BOARD, PLAZA, tilesOf, TODAY, type Box } from '../shared/protocol.ts'
import { send } from './net.ts'
import { redraw, toWorld, viewBox } from './render.ts'
import { dropUnwatched, state } from './state.ts'

const MIN = 0.05
const MAX = 4
let timer = 0
let flight = 0

/** Tells the server which part of the board to keep us posted about. */
export function syncView() {
  clearTimeout(timer)
  timer = 0
  const v = viewBox()
  const pad = 200
  const box = { x: v.x - pad, y: v.y - pad, w: v.w + pad * 2, h: v.h + pad * 2 }
  const tiles = tilesOf(box)
  if (tiles.length === state.tiles.size && tiles.every((t) => state.tiles.has(t))) return
  if (!send({ t: 'view', ...box })) return
  state.tiles = new Set(tiles)
  dropUnwatched()
}

function moved() {
  const { camera: c } = state
  // Always keep some of the board on screen.
  const [halfW, halfH] = [innerWidth / c.z / 2, innerHeight / c.z / 2]
  c.x = Math.min(BOARD.w - halfW, Math.max(-halfW, c.x))
  c.y = Math.min(BOARD.h - halfH, Math.max(-halfH, c.y))
  timer ||= window.setTimeout(syncView, 100)
  redraw()
}

export function pan(dx: number, dy: number) {
  cancelAnimationFrame(flight)
  state.camera.x -= dx / state.camera.z
  state.camera.y -= dy / state.camera.z
  moved()
}

export function zoomTo(z: number, sx = innerWidth / 2, sy = innerHeight / 2) {
  cancelAnimationFrame(flight)
  const at = toWorld(sx, sy)
  state.camera.z = Math.min(MAX, Math.max(MIN, z))
  state.camera.x = at.x - sx / state.camera.z
  state.camera.y = at.y - sy / state.camera.z
  moved()
}

export function lookAt(x: number, y: number, z = state.camera.z) {
  state.camera = { x: x - innerWidth / z / 2, y: y - innerHeight / z / 2, z }
  moved()
}

export function flyTo(x: number, y: number, z = Math.max(0.5, state.camera.z)) {
  cancelAnimationFrame(flight)
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return lookAt(x, y, z)
  const v = viewBox()
  const from = { x: v.x + v.w / 2, y: v.y + v.h / 2, z: state.camera.z }
  const start = performance.now()
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / 500)
    const e = 1 - (1 - t) ** 3
    lookAt(from.x + (x - from.x) * e, from.y + (y - from.y) * e, from.z * (z / from.z) ** e)
    if (t < 1) flight = requestAnimationFrame(step)
  }
  flight = requestAnimationFrame(step)
}

/** Today's page with its title, which stands above it. */
export const PAGE: Box = { ...TODAY, y: TODAY.y - 100, h: TODAY.h + 100 }
/** How far to zoom so an area fits between the toolbars. */
const zoomFor = (b: Box, max = 1) => Math.min(max, (innerWidth - state.covered - (innerWidth < 700 ? 24 : 160)) / b.w, (innerHeight - 250) / b.h)
/** The middle of an area, moved aside for the list of posts. */
const middle = (b: Box, z = zoomFor(b)) => [b.x + b.w / 2 + state.covered / 2 / z, b.y + b.h / 2, z] as const
/** `max` is how far to zoom in at most, as what's in a corner is small. */
export const showBox = (b: Box, max = 1) => flyTo(...middle(b, zoomFor(b, max)))
export const startAt = (b: Box) => lookAt(...middle(b))
/** The whole board, or its full width around the middle once it's too tall to make anything out. */
export function showAll() {
  const across = (innerWidth - 160) / BOARD.w
  const all = Math.min(across, (innerHeight - 140) / BOARD.h)
  const z = Math.max(all, Math.min(across, MIN))
  flyTo(BOARD.w / 2, z > all ? PLAZA.y + PLAZA.h / 2 : BOARD.h / 2, z)
}
/** Zooms all the way in on a corner to work there, with its name in view. */
export function enterCorner(b: Box) {
  const small = innerWidth < 700
  const left = Math.max(small ? 14 : 90, (innerWidth - state.covered - b.w * MAX) / 2)
  const top = Math.max(small ? 180 : 110, (innerHeight - b.h * MAX) / 2)
  flyTo(b.x + (innerWidth / 2 - left) / MAX, b.y + (innerHeight / 2 - top) / MAX, MAX)
}
/** Close enough on something that it stands out, with some of what's around it. Gives x, y and zoom. */
export const spotFor = (b: Box, room: number) => middle(b, zoomFor({ ...b, w: b.w * room, h: b.h * room }, MAX))
/** Goes to something with `width` pixels free beside it, for its comments. */
export function showBeside(b: Box, width: number) {
  const free = innerWidth - state.covered - 90 - width - 40
  const z = Math.max(MIN, Math.min(spotFor(b, 1.7)[2], free / b.w))
  const [x, y] = middle(b, z)
  flyTo(x + (width / 2 - 35) / z, y, z)
}
/** On phones, moves the board if something doesn't show between two heights on the screen. */
export function showBetween(b: Box, top: number, bottom: number, zoom = state.camera.z) {
  const z = Math.min(zoom, Math.max(60, bottom - top) / b.h)
  const y = (b.y - state.camera.y) * state.camera.z
  if (z === state.camera.z && y >= top && y + b.h * z <= bottom) return
  flyTo(b.x + b.w / 2, b.y + b.h / 2 + (innerHeight - top - bottom) / 2 / z, z)
}
/** Arrives at something without zooming in on it. */
export const lookNear = (b: Box) => lookAt(...middle(b, 0.6))

addEventListener('resize', moved)
