import { BOARDS, CITY_CARD, boardOf, type BoardInfo } from '../shared/boards.ts'
import { type Box, type Me } from '../shared/protocol.ts'
import { authDialog, openAuth } from './auth.ts'
import { PAGE, flyTo, showBox, spotFor } from './camera.ts'
import { attempt, colored, h, logo, pageLinks, toast } from './dom.ts'
import { api } from './net.ts'
import { closeThread } from './replies.ts'
import { state } from './state.ts'

// Which board you're on. The address says so, like #startups, and maybe a spot or an invitation after it.

export function placeInUrl() {
  const m = /^#([a-z]+(?:-[a-z]+)*)(?:\/(\d+),(\d+),(\d+)|\/corner-(\d+)-([\w-]+))?$/.exec(location.hash)
  if (!m || !boardOf(m[1])) return
  return {
    board: m[1],
    spot: m[2] ? ([+m[2], +m[3], Math.min(4, Math.max(0.05, +m[4] / 100))] as const) : null,
    invite: m[5] ? { id: +m[5], key: m[6] } : null,
  }
}

/** Goes to something that may be on another board, close up. */
export function visit(board: string, b: Box, isCorner = false) {
  const [x, y, z] = spotFor(b, isCorner ? 1.05 : 1.7)
  closeThread()
  state.found = { x: b.x, y: b.y, w: b.w, h: b.h, from: performance.now() }
  if (board === state.board) flyTo(x, y, z)
  else location.hash = `${board}/${Math.round(x)},${Math.round(y)},${Math.round(z * 100)}`
}

/** The logo leads to the middle of the world's board. */
export const homeButton = () => h('button', { class: 'home', label: 'Go to the World board', click: () => {
  if (state.board === 'world') showBox(PAGE)
  else location.hash = 'world'
  boardsDialog.close()
} }, logo())

const known = new Map<string, BoardInfo>()
export const infoOf = (board: string) => known.get(board)
export async function loadBoards() {
  const { me, boards } = await api<{ me: Me | null; boards: BoardInfo[] }>('boards')
  for (const b of boards) known.set(b.id, b)
  if (!state.board) state.me = me
}

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

/** Joining keeps a board at the top of the list, with how much is new there. */
export function joinButton(board: string, changed: () => void) {
  const joined = !!known.get(board)?.joined
  const join = (on = true) => attempt(api('boards/join', { id: board, on }).then(loadBoards), changed)
  const click = () => {
    if (!state.me) return openAuth('signup', { title: `Join ${boardOf(board)!.name}`, then: join })
    join(!joined)
  }
  return h('button', { class: 'join-board', 'aria-pressed': joined, click }, joined ? 'Joined' : 'Join')
}

// Choosing a board
const grid = h('ul')
const mine = h('section')
const logIn = h('button', { class: 'plain', click: () => openAuth('login') }, 'Log in')
export const boardsDialog = h('dialog', { class: 'boards', 'aria-labelledby': 'boards-title' },
  h('header', {}, homeButton(), logIn),
  h('h2', { id: 'boards-title', tabindex: -1, autofocus: '' }, 'Which board do you want to join?'),
  h('p', {}, 'Each one is live, with its own people, drawings, questions and polls. Look around before you sign up.'),
  mine,
  h('h3', {}, 'All boards'),
  grid,
  pageLinks(),
)
export function factsOn(id: string) {
  const info = known.get(id)
  return [...(info?.here ? [`${info.here.toLocaleString()} here`] : []), ...(info?.asked ? [count(info.asked, 'question')] : [])].join(' · ')
}
/** Opens the list of cities. Set in ui.ts, as that list needs this file. */
let chooseCity = () => {}
export const onChooseCity = (f: () => void) => void (chooseCity = f)
type Card = { icon: string; name: string; hint: string; color: string }
const face = ({ icon, name, hint, color }: Card, facts: string, fresh = 0) => [
  colored(h('span', { class: 'tile' }, icon), color),
  h('span', {}, h('b', {}, name, ...(fresh ? [h('em', {}, `${fresh} new`)] : [])), h('span', {}, hint), h('small', {}, facts)),
]
function show() {
  logIn.hidden = !!state.me
  const cities = [...known.values()].filter((b) => boardOf(b.id)?.city)
  const here = cities.reduce((sum, b) => sum + b.here, 0)
  const cityCard = h('li', {}, h('button', { class: 'enter', click: () => chooseCity() }, ...face(CITY_CARD, here ? `${here.toLocaleString()} here` : '')), h('span', { class: 'join-board', 'aria-hidden': true }, 'Choose'))
  const cardFor = (id: string) => {
    const enter = () => {
      location.hash = id
      boardsDialog.close()
    }
    return h('li', { 'aria-current': id === state.board }, h('button', { class: 'enter', click: enter }, ...face(boardOf(id)!, factsOn(id), known.get(id)?.fresh)), joinButton(id, show))
  }
  const joined = [...known.values()].filter((b) => b.joined && boardOf(b.id)).map((b) => b.id)
  mine.hidden = !joined.length
  mine.replaceChildren(h('h3', {}, 'Your boards'), h('ul', {}, ...joined.map(cardFor)))
  const [world, ...rest] = BOARDS.map((b) => b.id).filter((id) => !joined.includes(id)).map(cardFor)
  grid.replaceChildren(world, cityCard, ...rest)
}

async function refresh() {
  try {
    await loadBoards()
  } catch (e) {
    toast((e as Error).message)
  }
}

export async function openBoards() {
  if (boardsDialog.open) return
  show()
  boardsDialog.showModal()
  await refresh()
  show()
}
// Closing it without choosing leads to the world's board.
boardsDialog.addEventListener('close', () => {
  if (!placeInUrl()) location.hash = state.board || 'world'
})
authDialog.addEventListener('close', () => {
  if (boardsDialog.open) refresh().then(show)
})
