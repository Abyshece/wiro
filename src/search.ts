import { BOARDS, boardOf, cityBoard } from '../shared/boards.ts'
import { CITIES, plain } from '../shared/cities.ts'
import type { Found } from '../shared/protocol.ts'
import { boardsDialog, visit } from './boards.ts'
import { ago, h, icon } from './dom.ts'
import { api } from './net.ts'
import { factsOf } from './posts.ts'

// Finding what people wrote, and corners by name, on every board at once.

const input = h('input', { type: 'search', placeholder: 'Try “Barcelona”', 'aria-label': 'Search all boards', maxlength: 80, autocomplete: 'off', autofocus: '' })
const results = h('ul')
const note = h('p', { role: 'status' })
const form = h('form', {}, icon('search'), input, h('button', { type: 'button', class: 'plain', click: () => searchDialog.close() }, 'Close'))
export const searchDialog = h('dialog', { class: 'search', 'aria-label': 'Search all boards' }, form, note, results)

const HINT = 'Finds notes, questions, polls and corners on every board. Handwriting can’t be searched.'
let timer = 0
let asked = 0

export function openSearch() {
  if (searchDialog.open) return
  searchDialog.showModal()
  input.select()
  if (!input.value) note.textContent = HINT
}
export const searchButton = (text = 'Search all boards') => h('button', { class: 'search-button', label: 'Search all boards (/)', click: openSearch }, icon('search'), h('span', {}, text))

const leave = () => {
  searchDialog.close()
  if (boardsDialog.open) boardsDialog.close()
}
const boardRow = ({ id, icon: picture, name, hint }: NonNullable<ReturnType<typeof boardOf>>) =>
  h('li', {}, h('button', { click: () => ((location.hash = id), leave()) }, h('span', { class: 'asked' }, `${picture} ${name}`), h('small', {}, hint)))
const row = (f: Found) => {
  const { icon: picture, name } = boardOf(f.board)!
  return h('li', {}, h('button', { click: () => (visit(f.board, f, f.kind === 'corner' ? 2 : undefined), leave()) },
    h('small', {}, `${picture} ${name} · ${f.by}${f.kind === 'corner' ? '’s corner' : ` · ${ago(f.at)}`}`),
    h('span', { class: f.kind === 'question' || f.kind === 'poll' || f.kind === 'corner' ? 'asked' : '' }, f.text),
    factsOf(f),
  ))
}

async function search() {
  const words = input.value.trim()
  const turn = ++asked
  if (words.length < 2) {
    note.textContent = HINT
    return results.replaceChildren()
  }
  const boards = [
    ...BOARDS.filter((b) => plain(b.name).includes(plain(words))),
    ...CITIES.filter((c) => plain(c.name).startsWith(plain(words))).slice(0, 3).map((c) => boardOf(cityBoard(c))!),
  ]
  try {
    const found = await api<Found[]>(`search?q=${encodeURIComponent(words)}`)
    if (turn !== asked) return // they typed on
    results.replaceChildren(...boards.map(boardRow), ...found.map(row))
    note.textContent = results.children.length ? '' : `Nothing found for “${words}”. Ask about it on a board, and it shows up here.`
  } catch (e) {
    note.textContent = (e as Error).message
  }
}
input.addEventListener('input', () => {
  clearTimeout(timer)
  timer = window.setTimeout(search, 250)
})
form.addEventListener('submit', (e) => {
  e.preventDefault()
  results.querySelector('button')?.click()
})
addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || (e.target as Element).closest?.('input, textarea, select, dialog:not(.boards)')) return
  e.preventDefault()
  openSearch()
})
