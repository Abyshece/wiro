import '@fontsource-variable/onest'
import './style.css'
import { BOARD, PLAZA, tilesOf, type ServerMessage } from '../shared/protocol.ts'
import { confirmAdd, forgetHistory, onNotice } from './actions.ts'
import { openAuth } from './auth.ts'
import { PAGE, flyTo, lookAt, lookNear, startAt, syncView } from './camera.ts'
import { toast } from './dom.ts'
import { keepEditorInView, placeEditor } from './editor.ts'
import { onInput, select } from './input.ts'
import { watchKeyboard } from './keyboard.ts'
import { connect, enter } from './net.ts'
import { onRender, redraw } from './render.ts'
import { putCursor, putItem, sortItems, state } from './state.ts'
import { openAsk } from './ask.ts'
import { boardsDialog, openBoards, placeInUrl } from './boards.ts'
import { postChanged, postsChanged, showPosts } from './posts.ts'
import { showToday } from './today.ts'
import { closeThread, isShown, keyboardMoved, openThread, placeThread, repliesChanged, showComments } from './replies.ts'
import { acceptInvite, cleanUp, openCorner, placeUi, selectionChanged, setTool, showAccount, showBoard, showMembership, showPeople, showStatus, showUnread } from './ui.ts'

onInput({ setTool, selectionChanged, askToSignUp: () => openAuth('signup'), openCorner, cleanUp, openAsk, openThread, showComments, closeThread, toast })
onNotice(toast)
onRender(() => {
  placeUi()
  placeThread()
  placeEditor()
})
watchKeyboard(() => {
  keyboardMoved()
  keepEditorInView()
  redraw()
})

/** Follows the address: to a board, and to a spot or a corner on it. */
function follow() {
  const place = placeInUrl()
  if (!place) return openBoards()
  if (boardsDialog.open) boardsDialog.close()
  if (place.board !== state.board) return arrive(place.board)
  if (place.invite) acceptInvite(place.invite.id, place.invite.key)
  else if (place.spot) flyTo(...place.spot)
}
addEventListener('hashchange', follow)

let placed = false
function arrive(board: string) {
  state.board = board
  placed = false
  forgetHistory()
  state.today = { day: '', prompt: '' }
  leaveBoard()
  setTool('select')
  showBoard()
  showPosts()
  showMembership()
  enter()
}
function leaveBoard() {
  for (const known of [state.items, state.cursors, state.pending, state.tiles, state.corners, state.games]) known.clear()
  select(null)
  closeThread()
}

function receive(m: ServerMessage) {
  switch (m.t) {
    case 'hello': {
      if (m.me?.id !== state.me?.id) forgetHistory()
      state.me = m.me
      state.cid = m.cid
      // Start over: anything could have changed while we were away.
      leaveBoard()
      BOARD.h = m.height
      state.today = m.today
      state.games = new Map(m.games.map((g) => [g.table, g]))
      state.liked = new Set(m.liked)
      state.voted = new Map(m.voted)
      state.unread = m.unread
      showToday()
      for (const corner of m.corners) state.corners.set(corner.id, corner)
      if (!state.me) setTool('select')
      showAccount()
      const place = placeInUrl()
      if (!placed && place?.spot) lookAt(...place.spot)
      else if (!placed && state.today.day) startAt(PAGE)
      else if (!placed) lookNear(m.start ?? PLAZA)
      else {
        showMembership()
        postsChanged()
      }
      placed = true
      if (state.found) state.found.from = performance.now() // it only comes into view now
      syncView()
      if (place?.invite) acceptInvite(place.invite.id, place.invite.key)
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
      if (m.item.text) postsChanged()
      break
    case 'item':
      putItem(m.item)
      if (m.item.kind === 'pen') for (const c of state.cursors.values()) if (c.name === m.item.by) c.trail = []
      break
    case 'patch': {
      const item = state.items.get(m.id)
      if (item) putItem(Object.assign(item, m.patch))
      postChanged(m.id, m.patch)
      if (m.patch.likes !== undefined && m.id === state.selected) selectionChanged()
      if (m.patch.replies !== undefined) repliesChanged(m.id)
      break
    }
    case 'removed':
      for (const id of m.ids) state.items.delete(id)
      if (m.ids.some(isShown)) closeThread()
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
follow()
