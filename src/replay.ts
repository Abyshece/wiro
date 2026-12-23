import { TODAY, type Box, type Draft, type Item, type Replay } from '../shared/protocol.ts'
import { dayName, h, icon, toast } from './dom.ts'
import { api } from './net.ts'
import { drawOnto } from './render.ts'
import { state } from './state.ts'
import { FONT } from './text.ts'

// Watching a day's page draw itself, and saving that as a video.

const W = 1200
const H = 840
const CAPTION = 84
/** How long a video stays on the finished picture, in seconds. */
const HOLD = 1.5

const canvas = h('canvas', { width: W, height: H + CAPTION, role: 'img' })
const ctx = canvas.getContext('2d')!
/** Everything that is already finished, so each frame only draws what's new. */
const done = new OffscreenCanvas(W, H).getContext('2d')! as unknown as CanvasRenderingContext2D
let drawn = 0

let items: Item[] = []
let area: Box = TODAY
let title = ''
let date = ''
let at = 0 // seconds
let length = 1
let frame = 0
let last = 0
let recorder: MediaRecorder | null = null

const slider = h('input', { type: 'range', min: 0, max: 1, step: 'any', 'aria-label': 'Time' })
const playButton = h('button', { class: 'icon', click: () => (frame ? pause() : play()) })
const saveButton = h('button', { class: 'plain', click: save }, 'Save video')
export const replayDialog = h('dialog', { class: 'replay', 'aria-label': 'Timelapse' },
  canvas,
  h('footer', {}, playButton, slider, saveButton, h('button', { class: 'plain', click: () => replayDialog.close() }, 'Close')),
)
slider.addEventListener('input', () => {
  pause()
  at = Number(slider.value) * length
  show()
})
replayDialog.addEventListener('close', () => {
  const unfinished = recorder
  recorder = null
  if (unfinished) unfinished.stop()
  pause()
})

/** Grows a box to the picture's proportions, with a little room around it. */
function framed(list: Item[]): Box {
  const x1 = Math.min(...list.map((i) => i.x)), y1 = Math.min(...list.map((i) => i.y))
  const x2 = Math.max(...list.map((i) => i.x + i.w)), y2 = Math.max(...list.map((i) => i.y + i.h))
  const w = Math.max(TODAY.w, (x2 - x1) * 1.06, ((y2 - y1) * 1.06 * W) / H)
  return { x: (x1 + x2 - w) / 2, y: (y1 + y2 - (w * H) / W) / 2, w, h: (w * H) / W }
}

export async function openReplay(day: string, wholeBoard = false, board = state.board) {
  let replay: Replay
  try {
    replay = await api<Replay>(`replay?day=${day}${wholeBoard ? '&scope=board' : ''}`, undefined, board)
  } catch (e) {
    return toast((e as Error).message)
  }
  if (!replay.items.length) return toast('Nothing has been drawn there yet. Be the first!')
  items = replay.items.sort((a, b) => a.at - b.at || a.id - b.id)
  area = wholeBoard ? framed(items) : TODAY
  title = wholeBoard ? 'The whole board' : replay.prompt
  date = dayName(day)
  length = Math.min(20, Math.max(3, items.length * 0.4))
  canvas.setAttribute('aria-label', `${title}, ${date}: ${items.length} drawings, one after another`)
  saveButton.hidden = !videoType()
  drawn = Infinity
  // For people who prefer less motion, start with the finished picture.
  at = matchMedia('(prefers-reduced-motion: reduce)').matches ? length : 0
  replayDialog.showModal()
  if (at) show()
  else play()
}

function part(item: Item, share: number): Draft {
  if (item.kind !== 'pen') return item
  return { ...item, points: item.points.slice(0, Math.max(4, Math.ceil((item.points.length / 2) * share) * 2)) }
}

function show() {
  const zoom = W / area.w
  const place = (c: CanvasRenderingContext2D) => c.setTransform(zoom, 0, 0, zoom, -area.x * zoom, -area.y * zoom)
  const progress = Math.min(1, at / length) * items.length
  const finished = Math.floor(progress)
  if (finished < drawn) {
    done.setTransform(1, 0, 0, 1, 0, 0)
    done.fillStyle = '#fff'
    done.fillRect(0, 0, W, H)
    drawn = 0
  }
  place(done)
  drawOnto(done, zoom, items.slice(drawn, finished))
  drawn = finished

  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.drawImage(done.canvas, 0, 0)
  if (finished < items.length) {
    const share = progress - finished
    place(ctx)
    if (items[finished].kind !== 'pen') ctx.globalAlpha = share
    drawOnto(ctx, zoom, [part(items[finished], share)])
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
  }
  ctx.fillStyle = '#FFD83D'
  ctx.fillRect(0, H, W, CAPTION)
  ctx.fillStyle = '#1C1C1E'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.font = `700 34px ${FONT}`
  ctx.fillText(title, 28, H + CAPTION / 2, 780)
  ctx.textAlign = 'right'
  ctx.font = `600 26px ${FONT}`
  ctx.fillText(`${date} · wiro`, W - 28, H + CAPTION / 2)
  slider.value = String(Math.min(1, at / length))
}

function button(playing: boolean) {
  playButton.replaceChildren(icon(playing ? 'pause' : 'play'))
  playButton.title = playing ? 'Pause' : 'Play'
  playButton.setAttribute('aria-label', playButton.title)
}

function play() {
  if (at >= length) at = 0
  last = performance.now()
  const step = (now: number) => {
    at += Math.max(0, now - last) / 1000 // the first frame can have begun before play was pressed
    last = now
    show()
    if (at < length + (recorder ? HOLD : 0)) return void (frame = requestAnimationFrame(step))
    pause()
    recorder?.stop()
  }
  frame = requestAnimationFrame(step)
  button(true)
}

function pause() {
  cancelAnimationFrame(frame)
  frame = 0
  button(false)
}

const videoType = () => ['video/mp4', 'video/webm'].find((t) => window.MediaRecorder?.isTypeSupported(t))

/** Plays it once from the start while recording the canvas. */
function save() {
  const type = videoType()!
  const recording = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 5_000_000 })
  const chunks: Blob[] = []
  const lock = (on: boolean) => {
    for (const el of [playButton, slider, saveButton]) el.disabled = on
    saveButton.textContent = on ? 'Recording…' : 'Save video'
  }
  recording.ondataavailable = (e) => chunks.push(e.data)
  recording.onstop = () => {
    lock(false)
    if (recorder !== recording) return // closed before it was done
    recorder = null
    const url = URL.createObjectURL(new Blob(chunks, { type }))
    h('a', { href: url, download: `wiro ${date}.${type.split('/')[1]}` }).click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
  pause()
  lock(true)
  recorder = recording
  at = 0
  recording.start()
  play()
}
