import { MAX_REPLY, type Item, type Kind, type News, type Reply } from '../shared/protocol.ts'
import { openAuth } from './auth.ts'
import { boardOf } from '../shared/boards.ts'
import { visit } from './boards.ts'
import { ago, attempt, h, toast } from './dom.ts'
import { api } from './net.ts'
import { openReplay } from './replay.ts'
import { state } from './state.ts'

const NAMES: Record<Kind, string> = { pen: 'drawing', sticky: 'note', text: 'text', rect: 'shape', ellipse: 'shape', arrow: 'arrow', emoji: 'emoji', question: 'question', poll: 'poll' }

export const repliesDialog = h('dialog', { class: 'sheet replies', 'aria-labelledby': 'replies-title' })
const list = h('ul')
let shown: number | null = null
repliesDialog.addEventListener('close', () => (shown = null))

export function openReplies(item: Item) {
  shown = item.id
  const asked = item.kind === 'question'
  const text = h('input', { 'aria-label': asked ? 'Your answer' : 'Your reply', placeholder: asked ? 'What do you think?' : 'Say something nice', required: '', maxlength: MAX_REPLY, autocomplete: 'off' })
  const submit = h('button', { class: 'primary' }, asked ? 'Answer' : 'Reply')
  const form = h('form', {}, text, submit)
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    submit.disabled = true
    await attempt(api('reply', { id: item.id, text: text.value }), () => (text.value = ''))
    submit.disabled = false
    text.focus()
  })
  list.replaceChildren()
  repliesDialog.replaceChildren(
    h('h2', { id: 'replies-title' }, `${item.by}’s ${NAMES[item.kind]}`),
    ...(item.text && item.kind !== 'emoji' ? [h('p', {}, item.text)] : []),
    list,
    state.me ? form : h('button', { class: 'primary', click: () => (repliesDialog.close(), openAuth('signup')) }, asked ? 'Sign up to answer' : 'Sign up to reply'),
    h('button', { class: 'plain', click: () => repliesDialog.close() }, 'Close'),
  )
  repliesDialog.showModal()
  load(item.id)
}

async function load(id: number) {
  let replies: Reply[]
  try {
    replies = await api<Reply[]>(`replies?id=${id}`)
  } catch (e) {
    return toast((e as Error).message)
  }
  if (shown !== id) return
  list.replaceChildren(
    ...replies.map((r) => {
      const el = h('li', {},
        h('div', {}, h('b', {}, r.by), h('small', {}, ` ${ago(r.at)}`), h('p', {}, r.text)),
        r.canDelete
          ? h('button', { click: () => attempt(api('reply/delete', { id: r.id }), () => el.remove()) }, 'Delete')
          : h('button', { click: () => (state.me ? void attempt(api('reply/report', { id: r.id }), () => toast('Reported. A moderator will look at it.')) : (repliesDialog.close(), openAuth('signup'))) }, 'Report'),
      )
      return el
    }),
  )
  list.scrollTop = list.scrollHeight
}

/** Someone replied to something; keep the list current if it's open. */
export const repliesChanged = (id: number) => void (id === shown && load(id))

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
  newsBox.replaceChildren(...(news.length ? news.map(row) : [h('p', {}, 'Likes and replies to your drawings show up here.')]), h('hr'))
}
