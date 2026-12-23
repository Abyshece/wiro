import { BOARD, tilesOf, type Box } from '../shared/protocol.ts'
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

/** How far to zoom so an area fits between the toolbars. */
const zoomFor = (b: Box) => Math.min(1, (innerWidth - state.covered - (innerWidth < 700 ? 24 : 160)) / b.w, (innerHeight - 250) / b.h)
/** The middle of an area, moved aside for the list of posts. */
const middle = (b: Box, z = zoomFor(b)) => [b.x + b.w / 2 + state.covered / 2 / z, b.y + b.h / 2, z] as const
export const showBox = (b: Box) => flyTo(...middle(b))
export const startAt = (b: Box) => lookAt(...middle(b))
export const showAll = () => flyTo(BOARD.w / 2, BOARD.h / 2, Math.min((innerWidth - 160) / BOARD.w, (innerHeight - 140) / BOARD.h))

addEventListener('resize', moved)
