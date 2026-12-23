import { type Day } from '../shared/protocol.ts'
import { PAGE, showBox } from './camera.ts'
import { dayName, h, icon, toast } from './dom.ts'
import { api } from './net.ts'
import { openReplay } from './replay.ts'
import { state } from './state.ts'

// Today's prompt, at the top of the screen, and the days before it.

export const todayPill = h('button', { popovertarget: 'today', label: 'Today’s prompt and past days' })
export const todayMenu = h('div', { class: 'panel menu', id: 'today', popover: 'auto' })

/** Only the world's board has a prompt. */
export function showToday() {
  todayPill.hidden = !state.today.day
  todayPill.replaceChildren(icon('today'), h('span', {}, h('small', {}, 'Today'), h('span', { class: 'prompt' }, `: ${state.today.prompt}`)))
}

const past = h('div')
const close = (f: () => void) => () => (todayMenu.hidePopover(), f())
todayMenu.append(
  h('button', { click: close(() => showBox(PAGE)) }, icon('pen'), 'Go and draw it'),
  h('button', { click: close(() => openReplay(state.today.day)) }, icon('play'), 'Watch today’s page draw itself'),
  h('button', { click: close(() => openReplay(state.today.day, true)) }, icon('play'), 'Watch the whole board today'),
  past,
)
todayMenu.addEventListener('beforetoggle', async (e) => {
  if ((e as ToggleEvent).newState !== 'open') return
  try {
    const days = (await api<Day[]>('days')).filter((d) => d.day !== state.today.day)
    past.replaceChildren(
      ...(days.length ? [h('hr'), h('p', {}, 'Past days')] : []),
      ...days.map((d) => h('button', { class: 'two', click: close(() => openReplay(d.day)) }, d.prompt, h('small', {}, dayName(d.day)))),
    )
  } catch (err) {
    toast((err as Error).message)
  }
})
