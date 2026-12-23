import '@fontsource-variable/onest'
import './style.css'
import { BOARD, TODAY, tilesOf, type ServerMessage } from '../shared/protocol.ts'
import { confirmAdd, forgetHistory, onNotice } from './actions.ts'
import { openAuth } from './auth.ts'
import { flyTo, lookAt, startAt, syncView } from './camera.ts'
import { toast } from './dom.ts'
import { placeEditor } from './editor.ts'
import { onInput, select } from './input.ts'
import { connect } from './net.ts'
import { onRender, redraw } from './render.ts'
import { putCursor, putItem, sortItems, state } from './state.ts'
import { showToday } from './today.ts'
import { repliesChanged } from './replies.ts'
import { acceptInvite, cleanUp, nameCorner, openCorner, placeUi, selectionChanged, setTool, showAccount, showPeople, showStatus, showUnread } from './ui.ts'

onInput({ setTool, selectionChanged, askToSignUp: () => openAuth('signup'), openCorner, nameCorner, cleanUp, toast })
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
      BOARD.h = m.height
      state.today = m.today
      state.games = new Map(m.games.map((g) => [g.table, g]))
      state.liked = new Set(m.liked)
      state.unread = m.unread
      showToday()
      for (const corner of m.corners) state.corners.set(corner.id, corner)
      if (!state.me) setTool('select')
      showAccount()
      const spot = spotInUrl()
      if (!placed && spot) lookAt(...spot)
      else if (!placed) startAt(TODAY)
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
      if (m.patch.likes !== undefined && m.id === state.selected) selectionChanged()
      if (m.patch.replies !== undefined) repliesChanged(m.id)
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
    case 'today':
      state.today = m.today
      showToday()
      break
    case 'game':
      state.games.set(m.game.table, m.game)
      break
    case 'grow':
      BOARD.h = m.height
      syncView()
      break
    case 'news':
      state.unread = m.unread
      showUnread()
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
