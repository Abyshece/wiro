import { BOARD, type Draft, type Item, type Patch } from '../shared/protocol.ts'
import { send } from './net.ts'
import { redraw } from './render.ts'
import { state } from './state.ts'

// Changes to the board, with undo.

type Undo = { do: 'remove'; id: number } | { do: 'add'; item: Draft } | { do: 'update'; id: number; patch: Patch }
const history: Undo[] = []
const undoing = new Set<number>()
let nextRef = 1

let notify = (_: string) => {}
export const onNotice = (f: typeof notify) => void (notify = f)
const offline = () => notify('You’re offline. Reconnecting…')

export function add({ kind, x, y, w, h, color, text, size, points, options }: Draft, isUndo = false) {
  const item: Draft = { kind, x, y, w, h, color, text, size, points, ...(options && { options }) }
  item.x = Math.min(BOARD.w - w, Math.max(0, x))
  item.y = Math.min(BOARD.h - h, Math.max(0, y))
  const ref = nextRef++
  if (!send({ t: 'add', ref, item })) return offline()
  if (isUndo) undoing.add(ref)
  state.pending.set(ref, item)
  redraw()
}

export function confirmAdd(ref: number, item: Item) {
  state.pending.delete(ref)
  if (!undoing.delete(ref)) history.push({ do: 'remove', id: item.id })
}

export function remove(item: Item) {
  if (!send({ t: 'remove', id: item.id })) return offline()
  if (item.owner === state.me?.id) history.push({ do: 'add', item })
}

/** Records what an item looked like before a change, once per change. */
export function remember({ id, x, y, w, h, text, color, size }: Item) {
  history.push({ do: 'update', id, patch: { x, y, w, h, text, color, size } })
}

/** Shows the change at once. Returns false if it couldn't be sent. */
export function update(item: Item, patch: Patch) {
  if (!send({ t: 'update', id: item.id, patch })) return offline(), false
  Object.assign(item, patch)
  redraw()
  return true
}

export function like({ id }: { id: number }) {
  const on = !state.liked.has(id)
  if (!send({ t: 'like', id, on })) return offline()
  if (on) state.liked.add(id)
  else state.liked.delete(id)
}

/** Likes something, and leaves it at that if it's liked already. */
export function likeOnce(item: Item) {
  if (!state.liked.has(item.id)) like(item)
}

/** Votes in a poll. The same option again takes the vote back. */
export function vote({ id }: Item, option: number) {
  if (!send({ t: 'vote', id, option })) return offline()
  if (state.voted.get(id) === option) state.voted.delete(id)
  else state.voted.set(id, option)
}

export function undo() {
  const last = history.pop()
  if (!last) return
  if (last.do === 'add') return add(last.item, true)
  if (last.do === 'remove') return void send({ t: 'remove', id: last.id })
  const item = state.items.get(last.id)
  if (item) update(item, last.patch)
}

export function forgetHistory() {
  history.length = 0
}
