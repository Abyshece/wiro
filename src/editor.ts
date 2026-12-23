import { MAX_TEXT, type Draft, type Item } from '../shared/protocol.ts'
import { add, remember, remove, update } from './actions.ts'
import { showBetween } from './camera.ts'
import { redraw, toScreen } from './render.ts'
import { state } from './state.ts'
import { LINE, fitSticky, measureText } from './text.ts'

const box = document.createElement('textarea')
box.className = 'editor'
box.maxLength = MAX_TEXT
box.hidden = true
box.setAttribute('aria-label', 'Text')
document.body.append(box)

export function edit(item: Draft | Item) {
  state.editing = item
  state.selected = null
  box.value = item.text
  box.hidden = false
  placeEditor()
  box.focus({ preventScroll: true })
  box.select()
  redraw()
}

export function placeEditor() {
  const item = state.editing
  if (!item) return
  const { z } = state.camera
  const { x, y } = toScreen(item.x, item.y)
  const sticky = item.kind === 'sticky'
  const layout = sticky ? fitSticky(box.value, item.w) : null
  const size = layout?.size ?? item.size
  const area = sticky ? item : measureText(box.value, size)
  const top = layout ? ((item.h - layout.lines.length * size * LINE) / 2) * z : 0
  Object.assign(box.style, {
    transform: `translate(${x}px, ${y}px)`,
    width: `${area.w * z + (sticky ? 0 : size * z)}px`,
    height: `${area.h * z}px`,
    fontSize: `${size * z}px`,
    lineHeight: String(LINE),
    padding: sticky ? `${top}px ${item.w * 0.07 * z}px 0` : '0',
    textAlign: sticky ? 'center' : 'left',
    color: sticky ? '#1B1D29' : item.color,
  })
}

/** Moves what's being written out from under a phone's keyboard. */
export function keepEditorInView() {
  const item = state.editing
  if (!item || !state.keyboard) return
  const area = item.kind === 'text' ? { ...item, ...measureText(box.value, item.size) } : item
  const bottom = innerHeight - state.keyboard - 14
  // Below where the top bar comes back afterwards, if there's room.
  showBetween(area, 130 + area.h * state.camera.z < bottom ? 130 : 14, bottom)
}

function finish() {
  const item = state.editing
  if (!item) return
  state.editing = null
  box.hidden = true
  const text = box.value.trimEnd()
  const size = item.kind === 'text' ? measureText(text, item.size) : {}
  if (!('id' in item)) {
    if (text) add({ ...item, ...size, text })
  } else if (!text && item.kind === 'text') remove(item)
  else if (text !== item.text) {
    remember(item)
    update(item, { text, ...size })
  }
  redraw()
}

box.addEventListener('input', () => {
  placeEditor()
  keepEditorInView()
})
box.addEventListener('blur', finish)
box.addEventListener('keydown', (e) => {
  e.stopPropagation()
  if (e.key === 'Escape') box.blur()
})
