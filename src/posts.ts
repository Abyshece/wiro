import type { Found, Listed, Patch, Posts, Sort } from '../shared/protocol.ts'
import { like } from './actions.ts'
import { openAuth } from './auth.ts'
import { count, visit } from './boards.ts'
import { showBeside } from './camera.ts'
import { ago, avatar, h, icon, iconButton, pageLinks, toast } from './dom.ts'
import { api } from './net.ts'
import { WIDTH, isPhone, openThread } from './replies.ts'
import { state } from './state.ts'

// Everything written on this board, as a column to read beside it.

const REFRESH = 20_000
/** Live changes can come many times a second, so the list waits this long between two loads. */
const PAUSE = 3000

const total = h('span', { class: 'total' })
const kinds = h('p', { class: 'kinds' })
const list = h('ul')
let sort: Sort = 'new'
const tab = (value: Sort, ...name: (Node | string)[]) => h('button', { 'data-sort': value, click: () => ((sort = value), (list.scrollTop = 0), load()) }, ...name)
const sorts = h('div', { class: 'sorts', role: 'group', 'aria-label': 'Order of the posts' },
  h('div', { class: 'tabs' }, tab('new', 'New'), tab('hot', 'Hot')),
  h('div', { class: 'chips' }, tab('liked', icon('heart'), 'Most liked'), tab('commented', icon('reply'), 'Most comments')),
)
export const postsPanel = h('aside', { class: 'posts', 'aria-label': 'Posts on this board' },
  h('header', {}, h('h2', {}, 'Posts'), total, iconButton('close', 'Close posts', () => showPanel(false))),
  kinds, sorts, list, pageLinks(),
)
export const postsButton = h('button', { label: 'Posts on this board', click: () => showPanel(!!postsPanel.hidden) }, icon('posts'), 'Posts')

/** Hidden until there is a board to list. */
postsPanel.hidden = true

/** The board and its toolbars make room for the column, except on phones, where it covers them. */
const makeRoom = () => {
  document.body.classList.toggle('with-posts', !postsPanel.hidden)
  state.covered = postsPanel.hidden || isPhone() ? 0 : postsPanel.offsetWidth
}
addEventListener('resize', makeRoom)

function showPanel(on: boolean) {
  postsPanel.hidden = !on
  postsButton.setAttribute('aria-pressed', String(on))
  makeRoom()
  if (on) load()
}

export const factsOf = (p: Found) => {
  const facts: [Parameters<typeof icon>[0], number, string][] = [['heart', p.likes, 'like'], ['reply', p.replies, p.kind === 'question' ? 'answer' : 'comment'], ['poll', p.votes, 'vote']]
  return h('small', { class: 'facts' }, ...facts.filter(([, n]) => n).map(([i, n, what]) => h('span', { title: count(n, what) }, icon(i), n.toLocaleString())))
}

const LABELS: Partial<Record<Listed['kind'], string>> = { question: 'Question', poll: 'Poll', sticky: 'Note' }
/** The cards on show, by post, to keep their numbers current. */
const cards = new Map<number, { post: Listed; el: HTMLElement }>()

function card(p: Listed): HTMLElement {
  const mine = p.owner === state.me?.id
  const liked = state.liked.has(p.id)
  const look = () => {
    if (isPhone()) showPanel(false)
    visit(state.board, p)
  }
  const discuss = () => {
    if (isPhone()) {
      look()
      return void setTimeout(() => openThread(p, true), 600) // which moves the board again to make room
    }
    showBeside(p, WIDTH + 14)
    openThread(p, true)
  }
  const heart = h('button', { class: liked ? 'liked' : '', label: mine ? 'Likes' : 'Like this post', 'aria-pressed': liked, click: () => {
    if (!state.me) return openAuth('signup')
    like(p)
    postChanged(p.id, { likes: Math.max(0, p.likes + (state.liked.has(p.id) ? 1 : -1)) })
  } }, icon('heart'), p.likes.toLocaleString())
  heart.disabled = mine
  const more = p.replies - p.comments.length
  const what = p.kind === 'question' ? 'answer' : 'comment'
  return h('li', {},
    h('button', { class: 'look', title: 'Show it on the board', click: look },
      h('span', { class: 'who' }, avatar(p.by, p.color), h('b', {}, p.by), h('small', {}, ago(p.at)), ...(LABELS[p.kind] ? [h('em', { class: p.kind }, LABELS[p.kind]!)] : [])),
      h('span', { class: 'words' }, p.text),
    ),
    h('footer', {},
      heart,
      h('button', { label: p.kind === 'question' ? 'Answer' : 'Comment', click: discuss }, icon('reply'), p.replies.toLocaleString()),
      ...(p.kind === 'poll' ? [h('span', {}, icon('poll'), count(p.votes, 'vote'))] : []),
    ),
    ...(p.comments.length ? [h('div', { class: 'said' },
      ...p.comments.map((c) => h('p', {}, h('b', {}, c.by), ` ${c.text}`)),
      ...(more > 0 ? [h('button', { click: discuss }, `See all ${count(p.replies, what)}`)] : []),
    )] : []),
  )
}
function putCard(post: Listed) {
  const el = card(post)
  cards.get(post.id)?.el.replaceWith(el)
  cards.set(post.id, { post, el })
  return el
}

/** What the list was made from, so that it's only made again when something is different. */
let shown = ''
async function load() {
  const { board } = state
  for (const b of sorts.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.sort === sort))
  try {
    const order = sort
    const { posts, counts } = await api<Posts>(`posts?sort=${order}`)
    if (board !== state.board || order !== sort) return
    const now = JSON.stringify([board, posts, counts, state.me?.id, posts.map((p) => [ago(p.at), state.liked.has(p.id)])])
    if (now === shown) return
    shown = now
    total.textContent = counts.posts.toLocaleString()
    kinds.textContent = ([[counts.questions, 'question'], [counts.polls, 'poll'], [counts.comments, 'comment']] as const).filter(([n]) => n).map(([n, what]) => count(n, what)).join(' · ')
    cards.clear()
    list.replaceChildren(...(posts.length ? posts.map(putCard) : [h('li', { class: 'empty' }, icon('posts'), h('b', {}, 'No posts yet'), 'Ask a question, make a poll or leave a note, and it shows up here.')]))
  } catch (e) {
    toast((e as Error).message)
  }
}

/** On arriving at a board. */
export function showPosts() {
  shown = ''
  total.textContent = kinds.textContent = ''
  list.replaceChildren()
  showPanel(innerWidth > 1050)
}
let waiting = 0
let loaded = 0
export function postsChanged() {
  if (postsPanel.hidden || waiting) return
  waiting = window.setTimeout(() => {
    waiting = 0
    loaded = Date.now()
    if (!postsPanel.hidden) load()
  }, Math.max(0, loaded + PAUSE - Date.now()))
}
/** New numbers for one post. Comments have to be fetched. */
export function postChanged(id: number, { likes, replies, votes }: Patch) {
  const post = cards.get(id)?.post
  if (!post) return
  if (likes !== undefined) post.likes = likes
  if (votes) post.votes = votes.reduce((a, b) => a + b, 0)
  shown = ''
  putCard(post)
  if (replies !== undefined && replies !== post.replies) postsChanged()
}
setInterval(() => document.hidden || !state.board || postsChanged(), REFRESH)
