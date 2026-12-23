import { MAX_REPLY, type Box, type Item, type Kind, type News, type Reply } from '../shared/protocol.ts'
import { openAuth } from './auth.ts'
import { boardOf } from '../shared/boards.ts'
import { showBeside, showBetween } from './camera.ts'
import { visit } from './boards.ts'
import { ago, attempt, h, icon, iconButton, toast } from './dom.ts'
import { DOUBLE } from './input.ts'
import { api } from './net.ts'
import { openReplay } from './replay.ts'
import { redraw, toScreen } from './render.ts'
import { openReport } from './report.ts'
import { state } from './state.ts'

const NAMES: Record<Kind, string> = { pen: 'drawing', sticky: 'note', text: 'text', rect: 'shape', ellipse: 'shape', arrow: 'arrow', emoji: 'emoji', question: 'question', poll: 'poll' }

// Comments sit on the board beside what they're about, and move along with it.
export const thread = h('section', { class: 'panel thread', 'aria-labelledby': 'thread-title', hidden: '' })
const list = h('ul')
export const WIDTH = 300
/** The list of posts can open comments on something that isn't loaded yet. */
type Subject = Box & Pick<Item, 'id' | 'kind'>
let shown: Subject | null = null
/** How far someone had zoomed in when they opened the comments. */
let zoom = 1

export const isPhone = () => innerWidth <= 700
export const isShown = (id: number) => shown?.id === id
export function closeThread() {
  shown = null
  thread.hidden = true
  state.reading = null
  redraw()
}
thread.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeThread()
})

/** After a click on something with comments. Phones wait, in case it's the first half of a double tap. */
export function showComments(item: Item) {
  if (!isPhone()) return openThread(item, false)
  setTimeout(() => state.selected === item.id && openThread(item, false), DOUBLE)
}

/** Shows the comments and blurs everything else. `write` puts the cursor in the text field, for someone who asked to comment. */
export function openThread(item: Subject, write: boolean) {
  if (isShown(item.id)) {
    if (write) thread.querySelector('input')?.focus({ preventScroll: true })
    return
  }
  shown = state.items.get(item.id) ?? item
  zoom = state.camera.z
  const asked = item.kind === 'question'
  const text = h('input', { 'aria-label': asked ? 'Your answer' : 'Your comment', placeholder: asked ? 'What do you think?' : 'Say something nice', required: '', maxlength: MAX_REPLY, autocomplete: 'off' })
  const submit = h('button', { class: 'primary' }, asked ? 'Answer' : 'Send')
  const form = h('form', {}, text, submit)
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    submit.disabled = true
    await attempt(api('reply', { id: item.id, text: text.value }), () => (text.value = ''))
    submit.disabled = false
    text.focus()
  })
  list.replaceChildren()
  thread.replaceChildren(
    h('header', {}, h('h2', { id: 'thread-title' }, asked ? 'Answers' : 'Comments'), iconButton('close', 'Close comments', closeThread)),
    list,
    state.me ? form : h('button', { class: 'primary', click: () => openAuth('signup') }, asked ? 'Sign up to answer' : 'Sign up to comment'),
  )
  thread.hidden = false
  state.reading = item.id
  state.found = null // its outline would show through as a glow
  redraw()
  if (!isPhone() && !sideFor(shown)) showBeside(shown, WIDTH + 14)
  placeThread()
  if (write && state.me) text.focus({ preventScroll: true })
  load(item.id)
}

/** Moves the board on phones so that what the comments are about shows above them, also while typing. */
function keepInView() {
  if (!shown || !isPhone()) return
  showBetween(state.items.get(shown.id) ?? shown, state.keyboard ? 14 : 196, thread.getBoundingClientRect().top - 24, zoom)
}

/** A phone's keyboard opened or closed, which leaves another amount of room. */
export function keyboardMoved() {
  list.scrollTop = list.scrollHeight
  keepInView()
}

/** Where the comments fit beside an item, in pixels from the left. */
function sideFor(b: Box) {
  const [left, right] = [toScreen(b.x, 0).x - 14 - WIDTH, toScreen(b.x + b.w, 0).x + 14]
  return right + WIDTH < innerWidth - state.covered ? right : left > 70 ? left : undefined
}

/** Keeps the comments next to their item, on whichever side has room. On phones they sit at the bottom. */
export function placeThread() {
  if (!shown) return
  const item = state.items.get(shown.id) ?? shown
  const from = toScreen(item.x, item.y)
  const to = toScreen(item.x + item.w, item.y + item.h)
  thread.classList.toggle('away', to.x < 0 || to.y < 0 || from.x > innerWidth || from.y > innerHeight)
  if (isPhone()) return void (thread.style.transform = '')
  const x = sideFor(item) ?? innerWidth - state.covered - WIDTH - 14
  const y = Math.min(Math.max(120, from.y), innerHeight - state.keyboard - thread.offsetHeight - 16)
  thread.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
}

async function load(id: number) {
  let replies: Reply[]
  try {
    replies = await api<Reply[]>(`replies?id=${id}`)
  } catch (e) {
    return toast((e as Error).message)
  }
  if (shown?.id !== id) return
  const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 20
  list.replaceChildren(...(replies.length ? replies.map(row) : [h('li', { class: 'none' }, 'Nothing here yet. Be the first!')]))
  if (atEnd) list.scrollTop = list.scrollHeight
  placeThread()
  keepInView()
}

function row(r: Reply) {
  const mine = r.user === state.me?.id
  const like = (on: boolean) => {
    if (!state.me) return openAuth('signup')
    if (!mine && on !== r.liked) attempt(api('reply/like', { id: r.id, on }), () => {}) // the new count comes with the live update
  }
  const heart = h('button', { class: r.liked ? 'liked' : '', label: mine ? 'Likes' : 'Like this comment', 'aria-pressed': r.liked, click: () => like(!r.liked) }, icon('heart'), r.likes ? String(r.likes) : '')
  heart.disabled = mine
  const el = h('li', {},
    h('div', {}, h('b', {}, r.by), h('small', {}, ` ${ago(r.at)}`)),
    h('p', {}, r.text),
    h('footer', {},
      ...(mine && !r.likes ? [] : [heart]),
      r.canDelete
        ? h('button', { click: () => attempt(api('reply/delete', { id: r.id }), () => el.remove()) }, 'Delete')
        : h('button', { click: () => openReport(`${r.by}’s comment`, (reason) => attempt(api('reply/report', { id: r.id, reason }), () => toast('Reported. A moderator will look at it.'))) }, 'Report'),
    ),
  )
  el.addEventListener('dblclick', () => like(true))
  return el
}

/** Someone commented on something, or liked a comment; keep the list current if it's open. */
export const repliesChanged = (id: number) => void (isShown(id) && load(id))

/** What happened to your drawings lately, in the account menu. */
export const newsBox = h('div', { class: 'news' })
/** Loading it also counts as having seen it. */
export async function loadNews(close: () => void) {
  let news: News[]
  try {
    news = await api<News[]>('news')
  } catch (e) {
    return toast((e as Error).message)
  }
  state.unread = 0
  const row = (n: News) => {
    const who = n.others ? `${n.who} and ${n.others} ${n.others === 1 ? 'other' : 'others'}` : n.who
    const thing = `your ${NAMES[n.kind]}${n.words && n.kind !== 'emoji' ? ` “${n.words}”` : ''}`
    const look = () => (close(), n.day ? void openReplay(n.day, false, n.board) : visit(n.board, n.box))
    return h('button', { class: n.fresh ? 'two fresh' : 'two', click: look }, h('span', {}, h('b', {}, who), n.reply ? ` on ${thing}: ${n.reply}` : ` liked ${thing}`), h('small', {}, `${ago(n.at)} · ${boardOf(n.board)?.name ?? ''}`))
  }
  newsBox.replaceChildren(...(news.length ? news.map(row) : [h('p', {}, 'Likes and comments on your drawings show up here.')]), h('hr'))
}
