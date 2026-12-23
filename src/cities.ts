import { CITIES, plain, type City } from '../shared/cities.ts'
import { boardOf, cityBoard } from '../shared/boards.ts'
import { boardsDialog, factsOn, infoOf, loadBoards } from './boards.ts'
import { h, icon, toast } from './dom.ts'
import { state } from './state.ts'

// Choosing a city. Every city has a board of its own.

const input = h('input', { type: 'search', placeholder: 'City or country', 'aria-label': 'Find a city', maxlength: 60, autocomplete: 'off', autofocus: '' })
const list = h('ul')
const form = h('form', {}, icon('search'), input)
export const citiesDialog = h('dialog', { class: 'search cities', 'aria-labelledby': 'cities-title' },
  h('header', {}, h('h2', { id: 'cities-title' }, 'Which city?'), h('button', { class: 'plain', click: () => citiesDialog.close() }, 'Back')),
  h('p', {}, 'Every city has its own board. Pick yours, or drop in on another one.'),
  form,
  list,
)

const row = (city: City) => {
  const id = cityBoard(city)
  const go = () => {
    location.hash = id
    citiesDialog.close()
    if (boardsDialog.open) boardsDialog.close()
  }
  return h('li', { 'aria-current': id === state.board }, h('button', { click: go }, h('span', {}, h('b', {}, city.name), ` ${city.country}`), h('small', {}, factsOn(id))))
}
function show() {
  const words = plain(input.value.trim())
  // Cities where something is going on come first.
  const busy = (c: City) => {
    const info = infoOf(cityBoard(c))
    return info ? info.here * 1000 + info.asked + (info.joined ? 1e6 : 0) : 0
  }
  // "Man" is Manchester or Manila before it is Oman.
  const starts = (c: City) => Number(plain(c.name).startsWith(words))
  const found = CITIES.filter((c) => ` ${c.also}`.includes(` ${words}`)).sort((a, b) => (words ? starts(b) - starts(a) : 0) || busy(b) - busy(a))
  list.replaceChildren(...(found.length ? found.map(row) : [h('li', { class: 'empty' }, 'That city isn’t on the list yet. Try the nearest big one.')]))
  list.scrollTop = 0
}
input.addEventListener('input', show)
form.addEventListener('submit', (e) => {
  e.preventDefault()
  list.querySelector('button')?.click()
})

export async function openCities() {
  input.value = ''
  show()
  citiesDialog.showModal()
  try {
    await loadBoards()
    show()
  } catch (e) {
    toast((e as Error).message)
  }
}
/** The city someone is in now, if they're on a city's board. */
export const onCityBoard = () => !!boardOf(state.board)?.city
