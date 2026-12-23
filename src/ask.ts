import { CARD, INK_COLORS, MAX_OPAQUE, cardHeight } from '../shared/protocol.ts'
import { add } from './actions.ts'
import { h, swatches } from './dom.ts'
import { state } from './state.ts'

// Writing a question or a poll before it goes on the board.

export const askDialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'ask-title' })

export function openAsk(kind: 'question' | 'poll', x: number, y: number) {
  const poll = kind === 'poll'
  const text = h('textarea', { required: '', rows: 3, maxlength: CARD.maxText, placeholder: poll ? 'Tea or coffee?' : 'What would you like to know?' })
  const error = h('p', { class: 'error', role: 'alert' })
  const options = h('div', { class: 'choices' })
  const more = h('button', { type: 'button', class: 'plain', click: () => addOption().focus() }, 'Add an option')
  const addOption = () => {
    const n = options.children.length + 1
    const input = h('input', { 'aria-label': `Option ${n}`, placeholder: `Option ${n}`, maxlength: CARD.maxOption, autocomplete: 'off', ...(n <= 2 ? { required: '' } : {}) })
    options.append(input)
    more.hidden = n >= CARD.maxOptions
    return input
  }
  if (poll) for (let i = 0; i < 2; i++) addOption()
  const colors = h('div', { class: 'colors' })
  const showColors = () => colors.replaceChildren(...swatches(INK_COLORS, state.cardColor, (c) => ((state.cardColor = c), showColors())))
  showColors()

  const form = h('form', {},
    h('h2', { id: 'ask-title' }, poll ? 'Make a poll' : 'Ask a question'),
    h('label', {}, 'Question', text),
    ...(poll ? [h('fieldset', {}, h('legend', {}, 'Options'), options, more)] : []),
    h('fieldset', {}, h('legend', {}, 'Color'), colors),
    error,
    h('button', { class: 'primary' }, 'Put it on the board'),
    h('button', { type: 'button', class: 'plain', click: () => askDialog.close() }, 'Cancel'),
  )
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const list = poll ? [...options.querySelectorAll('input')].map((i) => i.value.trim()).filter(Boolean) : undefined
    if (!text.value.trim()) return void (error.textContent = 'Write a question first.')
    if (list && list.length < 2) return void (error.textContent = 'Give people at least two options.')
    if (list && new Set(list.map((o) => o.toLowerCase())).size < list.length) return void (error.textContent = 'Two options are the same.')
    // About the same size on screen however far you're zoomed out, like everything else.
    const w = Math.min(MAX_OPAQUE, Math.max(200, 320 / state.camera.z))
    const height = cardHeight(w, list)
    add({ kind, x: x - w / 2, y: y - height / 2, w, h: height, color: state.cardColor, text: text.value.trim(), size: 1, points: [], options: list })
    askDialog.close()
  })
  askDialog.replaceChildren(form)
  askDialog.showModal()
  text.focus()
}
