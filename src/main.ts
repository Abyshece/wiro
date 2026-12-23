import '@fontsource-variable/onest'
import './style.css'
import { tilesOf, type ServerMessage } from '../shared/protocol.ts'
import { confirmAdd, forgetHistory, onNotice } from './actions.ts'
import { flyTo, lookAt, syncView } from './camera.ts'
import { placeEditor } from './editor.ts'
import { onInput, select } from './input.ts'
import { connect } from './net.ts'
import { onRender, redraw } from './render.ts'
import { putCursor, putItem, sortItems, state } from './state.ts'
import { acceptInvite, nameCorner, openAuth, openCorner, placeUi, selectionChanged, setTool, showAccount, showPeople, showStatus, toast } from './ui.ts'

onInput({ setTool, selectionChanged, askToSignUp: () => openAuth('signup'), openCorner, nameCorner, toast })
onNotice(toast)
onRender(() => {
  placeUi()
  placeEditor()
})

function spotInUrl() {
  const m = /^#(\d+),(\d+),(\d+)$/.exec(location.hash)
  return m && ([+m[1], +m[2], Math.min(4, Math.max(0.05, +m[3] / 100))] as const)
}
const inviteInUrl = () => /^#corner-(\d+)-([\w-]+)$/.exec(location.hash)
addEventListener('hashchange', () => {
  const invite = inviteInUrl()
  if (invite) return acceptInvite(+invite[1], invite[2])
  const spot = spotInUrl()
  if (spot) flyTo(...spot)
})

let placed = false
function receive(m: ServerMessage) {
  switch (m.t) {
    case 'hello': {
      if (m.me?.id !== state.me?.id) forgetHistory()
      state.me = m.me
      state.cid = m.cid
      // Start over: anything could have changed while we were away.
      for (const known of [state.items, state.cursors, state.pending, state.tiles, state.corners]) known.clear()
      for (const corner of m.corners) state.corners.set(corner.id, corner)
      if (!state.me) setTool('select')
      showAccount()
      if (!placed) lookAt(...(spotInUrl() ?? ([m.focus.x, m.focus.y, 0.6] as const)))
      placed = true
      syncView()
      const invite = inviteInUrl()
      if (invite) acceptInvite(+invite[1], invite[2])
      break
    }
    case 'tiles': {
      const fresh = new Set(m.tiles)
      for (const [id, item] of state.items) if (tilesOf(item).some((t) => fresh.has(t))) state.items.delete(id)
      for (const item of m.items) if (tilesOf(item).some((t) => state.tiles.has(t))) state.items.set(item.id, item)
      sortItems()
      m.cursors.forEach(putCursor)
      break
    }
    case 'added':
      confirmAdd(m.ref, m.item)
      putItem(m.item)
      break
    case 'item':
      putItem(m.item)
      if (m.item.kind === 'pen') for (const c of state.cursors.values()) if (c.name === m.item.by) c.trail = []
      break
    case 'patch': {
      const item = state.items.get(m.id)
      if (item) putItem(Object.assign(item, m.patch))
      break
    }
    case 'removed':
      for (const id of m.ids) state.items.delete(id)
      if (state.selected !== null && !state.items.has(state.selected)) select(null)
      break
    case 'cursors':
      m.list.forEach(putCursor)
      break
    case 'left':
      state.cursors.delete(m.cid)
      break
    case 'corner':
      state.corners.set(m.corner.id, m.corner)
      break
    case 'cornerGone':
      state.corners.delete(m.id)
      break
    case 'people':
      state.online = m.count
      state.people = m.list
      showPeople()
      break
    case 'notice':
      if (m.ref !== undefined) state.pending.delete(m.ref)
      toast(m.text)
  }
  redraw()
}

connect({ message: receive, status: showStatus })
