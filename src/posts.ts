import { boardOf } from '../shared/boards.ts'
import type { Post } from '../shared/protocol.ts'
import { count, infoOf, joinButton, loadBoards } from './boards.ts'
import { onCityBoard, openCities } from './cities.ts'
import { closeUp, flyTo } from './camera.ts'
import { ago, h, icon, iconButton, pageLinks, toast } from './dom.ts'
import { api } from './net.ts'
import { state } from './state.ts'

// What's on this board, as a list to read beside it.

const REFRESH = 20_000
const isNarrow = () => innerWidth <= 1050

const list = h('ul')
const about = h('div', { class: 'about' })
let sort: 'new' | 'top' = 'new'
const tab = (value: typeof sort, name: string) => h('button', { 'data-sort': value, click: () => ((sort = value), load()) }, name)
const tabs = h('div', { class: 'tabs' }, tab('new', 'New'), tab('top', 'Popular'))
export const postsPanel = h('aside', { class: 'panel posts', 'aria-label': 'Posts on this board' }, about, tabs, list, pageLinks())
export const postsButton = h('button', { label: 'Posts on this board', click: () => showPanel(!!postsPanel.hidden) }, icon('posts'), 'Posts')

/** Hidden until there is a board to list. */
postsPanel.hidden = true

function showPanel(on: boolean) {
  postsPanel.hidden = !on
  postsButton.setAttribute('aria-pressed', String(on))
  state.covered = on && !isNarrow() ? postsPanel.offsetWidth : 0
  if (on) load()
}

function showAbout() {
  const { icon: picture, name, hint } = boardOf(state.board)!
  const info = infoOf(state.board)
  about.replaceChildren(
    h('div', {}, h('h2', {}, `${picture} ${name}`), iconButton('close', 'Close posts', () => showPanel(false))),
    h('p', {}, hint),
    h('div', {}, h('small', {}, info ? count(info.members, 'member') : ''), joinButton(state.board, showAbout)),
    ...(onCityBoard() ? [h('button', { class: 'change-city', click: openCities }, 'Choose another city')] : []),
  )
}

export const factsOf = (p: Omit<Post, 'kind'> & { kind: string }) => {
  const facts: [Parameters<typeof icon>[0], number, string][] = [['heart', p.likes, 'like'], ['reply', p.replies, p.kind === 'question' ? 'answer' : 'reply'], ['poll', p.votes, 'vote']]
  return h('small', { class: 'facts' }, ...facts.filter(([, n]) => n).map(([i, n, what]) => h('span', { title: count(n, what, what === 'reply' ? 'replies' : `${what}s`) }, icon(i), n.toLocaleString())))
}

const row = (p: Post) => {
  const look = () => {
    if (isNarrow()) showPanel(false)
    flyTo(p.x + p.w / 2, p.y + p.h / 2, Math.max(closeUp(p), Math.min(1, 420 / p.w)))
  }
  return h('li', {}, h('button', { click: look },
    h('small', {}, `${p.by} · ${ago(p.at)}`),
    h('span', { class: p.kind === 'question' || p.kind === 'poll' ? 'asked' : '' }, p.text),
    factsOf(p),
  ))
}

async function load() {
  const { board } = state
  for (const b of tabs.children) b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.sort === sort))
  try {
    const posts = await api<Post[]>(`posts?sort=${sort}`)
    if (board !== state.board) return
    list.replaceChildren(...(posts.length ? posts.map(row) : [h('li', { class: 'empty' }, 'Nothing here yet. Ask a question, make a poll or leave a note, and it shows up in this list.')]))
  } catch (e) {
    toast((e as Error).message)
  }
}

/** After arriving on a board, or signing in on it. */
export async function showPosts(arriving: boolean) {
  if (arriving) {
    list.replaceChildren()
    showAbout()
    showPanel(!isNarrow())
  }
  await loadBoards().catch(() => {}) // the numbers can wait
  showAbout()
}
export const postsChanged = () => void (postsPanel.hidden || load())
setInterval(() => document.hidden || !state.board || postsChanged(), REFRESH)
