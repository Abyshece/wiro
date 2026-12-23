import { CORNER, EMOJI, INK_COLORS, STICKY_COLORS, overlaps, type Box, type Corner, type CornerPerson, type Report } from '../shared/protocol.ts'
import { remember, remove, undo, update } from './actions.ts'
import { flyTo, showAll, zoomTo } from './camera.ts'
import { SHORTCUTS, canDelete, editItem, select } from './input.ts'
import { api, reconnect, send } from './net.ts'
import { redraw, toScreen } from './render.ts'
import { myCorner, selectedItem, state, type Tool } from './state.ts'

const ICONS = {
  select: '<path d="M5 3.5l14 7.6-6.2 1.8L9.6 19z"/>',
  sticky: '<path d="M4 4h16v10l-6 6H4z"/><path d="M20 14h-6v6"/>',
  text: '<path d="M5 7V5h14v2M12 5v14M9 19h6"/>',
  pen: '<path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 013 3L8 19z"/><path d="M14.5 6.5l3 3"/>',
  rect: '<rect x="4" y="5.5" width="16" height="13" rx="1.5"/>',
  ellipse: '<circle cx="12" cy="12" r="8"/>',
  arrow: '<path d="M5 19L19 5M9.5 5H19v9.5"/>',
  emoji: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14a4 4 0 007 0M9 9.5v.5M15 9.5v.5"/>',
  corner: '<path d="M4 9.5h16V20H4zM4 9.5V5h8v4.5"/>',
  undo: '<path d="M8 5L4 9l4 4"/><path d="M4 9h10a5.5 5.5 0 010 11h-3"/>',
  fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  minus: '<path d="M6 12h12"/>',
  plus: '<path d="M6 12h12M12 6v12"/>',
  link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
  trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>',
  edit: '<path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 013 3L8 19z"/>',
  flag: '<path d="M6 21V4h11l-2 4 2 4H6"/>',
}
const TOOLS: [Tool, string][] = [
  ['select', 'Select and move around'], ['sticky', 'Sticky note'], ['text', 'Text'], ['pen', 'Pen'],
  ['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['arrow', 'Arrow'], ['emoji', 'Emoji'], ['corner', 'Your corner'],
]

type Props = { class?: string; label?: string; click?: () => void; [attr: string]: unknown }
/** Builds an element. Children are added as text, never as HTML, because names and notes come from strangers. */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Node | string)[]) {
  const el = document.createElement(tag)
  const { class: cls, label, click, ...attrs } = props
  if (cls) el.className = cls
  if (label) el.title = label
  if (label) el.setAttribute('aria-label', label)
  if (click) el.addEventListener('click', click)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
  el.append(...children)
  return el
}
function icon(name: keyof typeof ICONS) {
  const t = document.createElement('template')
  t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`
  return t.content.firstElementChild!
}
const iconButton = (name: keyof typeof ICONS, label: string, click: () => void) => h('button', { class: 'icon', label, click }, icon(name))
const colored = <T extends HTMLElement>(el: T, color: string) => (el.style.setProperty('--c', color), el)
const swatches = (colors: string[], current: string, pick: (c: string) => void) =>
  colors.map((c, i) => colored(h('button', { class: 'swatch', label: `Color ${i + 1}`, 'aria-pressed': c === current, click: () => pick(c) }), c))
const avatar = (name: string, color: string) => colored(h('span', { class: 'avatar' }, [...name][0].toUpperCase()), color)

// Notices
const toasts = h('div', { class: 'toasts', role: 'status', popover: 'manual' })
export function toast(text: string) {
  if ([...toasts.children].some((t) => t.textContent === text)) return
  const el = h('div', { class: 'toast' }, text)
  toasts.append(el)
  // Reopening puts it above any dialog that has opened since.
  if (toasts.matches(':popover-open')) toasts.hidePopover()
  toasts.showPopover()
  setTimeout(() => el.remove(), 4000)
}

// Tools
const toolButtons = new Map<Tool, HTMLButtonElement>()
const options = h('div', { class: 'panel options' })
const toolbar = h('div', { class: 'panel tools', role: 'toolbar', 'aria-label': 'Tools' })
for (const [tool, name] of TOOLS) {
  const key = Object.keys(SHORTCUTS).find((k) => SHORTCUTS[k] === tool)!
  const b = iconButton(tool, `${name} (${key.toUpperCase()})`, () => setTool(tool))
  toolButtons.set(tool, b)
  toolbar.append(b)
}

export function setTool(tool: Tool) {
  if (tool !== 'select' && !state.me) return openAuth('signup')
  if (tool === 'corner') {
    const mine = myCorner()
    if (mine) return showCorner(mine), void openCorner(mine.id)
    // Far enough out to see past the shared middle.
    if (state.camera.z > 0.25) zoomTo(0.25)
  }
  state.tool = tool
  state.claim = null
  redraw()
  if (tool !== 'select') select(null)
  document.body.dataset.tool = tool
  showOptions()
}

function showOptions() {
  const { tool } = state
  for (const [t, b] of toolButtons) b.setAttribute('aria-pressed', String(t === tool))
  options.hidden = tool === 'select'
  if (tool === 'select') return
  if (tool === 'corner') return options.replaceChildren(h('p', {}, 'Click or drag on an empty spot to make it your corner. The blue area is shared by everyone.'))
  if (tool === 'emoji')
    return options.replaceChildren(
      ...EMOJI.map((e) => h('button', { class: 'emoji', label: e, 'aria-pressed': e === state.emoji, click: () => ((state.emoji = e), showOptions()) }, e)),
    )
  const key = tool === 'sticky' ? 'stickyColor' : 'inkColor'
  const parts: Node[] = swatches(tool === 'sticky' ? STICKY_COLORS : INK_COLORS, state[key], (c) => ((state[key] = c), showOptions()))
  if (tool !== 'sticky' && tool !== 'text')
    parts.push(
      ...([[2, 'Thin'], [4, 'Medium'], [10, 'Thick']] as const).map(([size, label]) => {
        const b = h('button', { class: 'width', label, 'aria-pressed': size === state.penSize, click: () => ((state.penSize = size), showOptions()) }, h('i'))
        b.style.setProperty('--w', `${size}px`)
        return b
      }),
    )
  options.replaceChildren(...parts)
}

// Top bar
const count = h('span', { class: 'count' }, 'Connecting…')
const peopleList = h('div', { class: 'panel menu', id: 'people', popover: 'auto' })
const accountMenu = h('div', { class: 'panel menu', id: 'account', popover: 'auto' })
const faces = h('button', { class: 'faces', label: 'Who’s here', popovertarget: 'people' })
const account = h('div', { class: 'account' })

function shareSpot() {
  const { x, y, z } = state.camera
  const url = `${location.origin}/#${Math.round(x + innerWidth / z / 2)},${Math.round(y + innerHeight / z / 2)},${Math.round(z * 100)}`
  navigator.clipboard.writeText(url).then(() => toast('Link to this spot copied.'), () => toast(url))
}

export function showPeople() {
  const { people, online } = state
  count.replaceChildren(online.toLocaleString(), h('span', {}, ' here now'))
  faces.hidden = !people.length
  faces.replaceChildren(...people.slice(0, 4).map((p) => avatar(p.name, p.color)))
  const guests = online - people.length
  peopleList.replaceChildren(
    h('p', {}, 'Go to someone'),
    ...people.map((p) =>
      h('button', { click: () => (peopleList.hidePopover(), flyTo(p.x, p.y)) }, avatar(p.name, p.color), p.cid === state.cid ? `${p.name} (you)` : p.name),
    ),
    ...(guests > 0 ? [h('p', {}, `and ${guests.toLocaleString()} more`)] : []),
  )
}

const joinBar = h('div', { class: 'panel join' }, h('span', {}, 'You’re watching live.'), h('button', { class: 'primary', click: () => openAuth('signup') }, 'Sign up to draw'))

export function showAccount() {
  const { me } = state
  joinBar.hidden = !!me
  if (!me) {
    account.replaceChildren(h('button', { class: 'plain', click: () => openAuth('login') }, 'Log in'))
    return
  }
  const close = (f: () => void) => () => (accountMenu.hidePopover(), f())
  accountMenu.replaceChildren(
    h('p', {}, me.name),
    ...(me.admin ? [h('button', { click: close(openReports) }, 'Reports')] : []),
    h('button', { click: close(() => api('logout', {}).then(reconnect, (e) => toast(e.message))) }, 'Log out'),
  )
  account.replaceChildren(h('button', { class: 'me', label: 'Your account', popovertarget: 'account' }, avatar(me.name, me.color)))
}

// Sign up and log in
const authDialog = h('dialog', { class: 'auth', 'aria-labelledby': 'auth-title' })
export function openAuth(mode: 'signup' | 'login', title = mode === 'signup' ? 'Join the board' : 'Welcome back') {
  const joining = mode === 'signup'
  const name = h('input', { name: 'name', autocomplete: 'username', required: '', maxlength: 20, autocapitalize: 'off', spellcheck: 'false' })
  const password = h('input', { name: 'password', type: 'password', autocomplete: joining ? 'new-password' : 'current-password', required: '', minlength: joining ? 8 : 1, maxlength: 200 })
  const error = h('p', { class: 'error', role: 'alert' })
  const submit = h('button', { class: 'primary' }, joining ? 'Sign up' : 'Log in')
  const form = h('form', {},
    h('h2', { id: 'auth-title' }, title),
    h('label', {}, 'Name', name, ...(joining ? [h('small', {}, 'Everyone sees this next to your cursor.')] : [])),
    h('label', {}, 'Password', password, ...(joining ? [h('small', {}, 'At least 8 characters. There’s no reset yet, so keep it safe.')] : [])),
    error,
    submit,
    h('button', { type: 'button', class: 'plain', click: () => openAuth(joining ? 'login' : 'signup') }, joining ? 'I already have an account' : 'I’m new here'),
  )
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    submit.disabled = true
    error.textContent = ''
    try {
      await api(mode, { name: name.value.trim(), password: password.value })
      authDialog.close()
      reconnect()
    } catch (err) {
      error.textContent = (err as Error).message
    }
    submit.disabled = false
  })
  authDialog.replaceChildren(form)
  if (!authDialog.open) authDialog.showModal()
  name.focus()
}

// Corners
const cornerDialog = h('dialog', { class: 'corner', 'aria-labelledby': 'corner-title' })
cornerDialog.addEventListener('close', () => {
  state.claim = null
  redraw()
})
function showCornerDialog(...children: Node[]) {
  cornerDialog.replaceChildren(...children)
  if (!cornerDialog.open) cornerDialog.showModal()
}
const attempt = (work: Promise<unknown>, done: () => void) => work.then(done, (e) => toast(e.message))
const showCorner = (c: Box) => flyTo(c.x + c.w / 2, c.y + c.h / 2, Math.min(1, (innerWidth - 160) / c.w, (innerHeight - 220) / c.h))
export const cornerLink = (id: number, key: string) => `${location.origin}/#corner-${id}-${key}`

function cornerForm(title: string, button: string, now: { name: string; open: boolean }, save: (v: { name: string; open: boolean }) => Promise<unknown>) {
  const name = h('input', { id: 'corner-name', required: '', maxlength: CORNER.maxName, value: now.name, placeholder: 'Tea house', autocomplete: 'off' })
  const choice = (value: string, text: string) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'who', value, ...((value === 'open') === now.open ? { checked: '' } : {}) }), text)
  const error = h('p', { class: 'error', role: 'alert' })
  const submit = h('button', { class: 'primary' }, button)
  const form = h('form', {},
    h('h2', { id: 'corner-title' }, title),
    h('label', {}, 'Name', name),
    h('fieldset', {}, h('legend', {}, 'Who can draw here?'), choice('open', 'Everyone'), choice('invited', 'Only people I invite'), h('small', {}, 'Everyone can look either way.')),
    error,
    submit,
  )
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    submit.disabled = true
    error.textContent = ''
    try {
      await save({ name: name.value, open: new FormData(form).get('who') === 'open' })
    } catch (err) {
      error.textContent = (err as Error).message
    }
    submit.disabled = false
  })
  return form
}

export function nameCorner(box: Box) {
  showCornerDialog(
    cornerForm('Make this your corner', 'Create corner', { name: '', open: true }, async (v) => {
      const { id } = await api<{ id: number }>('corner/claim', { ...box, ...v })
      setTool('select')
      showCorner(box)
      openCorner(id)
    }),
    h('button', { class: 'plain', click: () => cornerDialog.close() }, 'Pick another spot'),
  )
}

export async function openCorner(id: number) {
  const corner = state.corners.get(id)
  if (!corner) return
  if (corner.owner !== state.me?.id) return showSomeonesCorner(corner)
  let details: { key: string; people: CornerPerson[] }
  try {
    details = await api('corner')
  } catch (e) {
    return toast((e as Error).message)
  }
  const { key, people } = details
  const invite = () => navigator.clipboard.writeText(cornerLink(id, key)).then(() => toast('Invite link copied. Anyone who opens it can draw here.'), () => toast(cornerLink(id, key)))
  const giveUp = h('button', { class: 'danger', click: () => {
    if (giveUp.dataset.sure) return void attempt(api('corner/give-up', { id }), () => cornerDialog.close())
    giveUp.dataset.sure = 'yes'
    giveUp.textContent = 'Yes, give it up. The drawings stay.'
  } }, 'Give up this corner')
  showCornerDialog(
    cornerForm('Your corner', 'Save', corner, async (v) => {
      await api('corner/update', v)
      cornerDialog.close()
    }),
    h('button', { class: 'invite', click: invite }, icon('link'), 'Copy invite link'),
    ...(people.length ? [h('ul', {}, ...people.map((p) => h('li', {}, h('div', {}, p.name, ...(p.blocked ? [h('small', {}, ' blocked')] : [])), h('button', { click: () => attempt(api('corner/forget', { id: p.id }), () => openCorner(id)) }, p.blocked ? 'Unblock' : 'Remove'))))] : []),
    h('footer', {}, giveUp, h('button', { class: 'plain', click: () => cornerDialog.close() }, 'Close')),
  )
}

function showSomeonesCorner(c: Corner) {
  showCornerDialog(
    h('h2', { id: 'corner-title' }, c.name),
    h('p', {}, `${c.by}’s corner. ${c.open ? 'Everyone can draw here.' : c.can ? 'You’re invited to draw here.' : 'Only people they invite can draw here.'}`),
    h('button', { class: 'primary', click: () => (cornerDialog.close(), showCorner(c)) }, 'Take a look'),
    h('footer', {},
      h('button', { class: 'plain', click: () => (state.me ? void attempt(api('corner/report', { id: c.id }), () => (cornerDialog.close(), toast('Reported. A moderator will look at it.'))) : (cornerDialog.close(), openAuth('signup'))) }, 'Report'),
      ...(state.me?.admin ? [h('button', { class: 'danger', click: () => attempt(api('corner/give-up', { id: c.id }), () => cornerDialog.close()) }, 'Remove corner')] : []),
      h('button', { class: 'plain', click: () => cornerDialog.close() }, 'Close'),
    ),
  )
}

/** Follows an invite link. Someone without an account signs up first. */
export function acceptInvite(id: number, key: string) {
  const corner = state.corners.get(id)
  if (!corner) return toast('That corner is gone.')
  showCorner(corner)
  if (!state.me) return openAuth('signup', `${corner.by} invited you to “${corner.name}”`)
  history.replaceState(null, '', '/')
  if (corner.owner !== state.me.id) attempt(api('corner/join', { id, key }), () => toast(`You can draw in “${corner.name}” now.`))
}

// Moderation
const reportsDialog = h('dialog', { class: 'reports', 'aria-label': 'Reports' })
async function openReports() {
  let reports: Report[]
  try {
    reports = await api<Report[]>('reports')
  } catch (e) {
    return toast((e as Error).message)
  }
  const row = (r: Report) => {
    const it = 'item' in r ? r.item : r.corner
    const what = 'item' in r ? r.item.kind : 'corner'
    const drop = () => ('item' in r ? void send({ t: 'remove', id: it.id }) : void attempt(api('corner/give-up', { id: it.id }), () => {}))
    const el = h('li', {},
      h('div', {}, h('b', {}, it.by), ` · ${what} · ${r.count} ${r.count === 1 ? 'report' : 'reports'}${'hidden' in r && r.hidden ? ' · hidden for now' : ''}`, h('p', {}, 'item' in r ? r.item.text : r.corner.name)),
      h('button', { click: () => (reportsDialog.close(), flyTo(it.x + it.w / 2, it.y + it.h / 2)) }, 'Look'),
      h('button', { click: () => attempt(api('reports/keep', 'item' in r ? { itemId: it.id } : { cornerId: it.id }), () => el.remove()) }, 'Keep'),
      h('button', { click: () => (drop(), el.remove()) }, 'Delete'),
      h('button', { class: 'danger', click: () => ban(it) }, 'Ban'),
    )
    return el
  }
  reportsDialog.replaceChildren(
    h('h2', {}, 'Reports'),
    reports.length ? h('ul', {}, ...reports.map(row)) : h('p', {}, 'Nothing has been reported.'),
    h('button', { class: 'plain', click: () => reportsDialog.close() }, 'Close'),
  )
  if (!reportsDialog.open) reportsDialog.showModal()
}
async function ban(item: { by: string; owner: number }) {
  if (!confirm(`Ban ${item.by} and delete everything they’ve made? This can’t be undone.`)) return
  try {
    await api('ban', { userId: item.owner })
    toast(`${item.by} is banned.`)
    if (reportsDialog.open) openReports()
  } catch (e) {
    toast((e as Error).message)
  }
}

// The little bar above whatever is selected
const context = h('div', { class: 'panel context' })
export function selectionChanged() {
  const item = selectedItem()
  context.hidden = !item
  if (!item) return
  const mine = item.owner === state.me?.id
  const parts: Node[] = []
  if (mine && item.kind !== 'emoji') {
    const recolor = (color: string) => {
      remember(item)
      update(item, { color })
      selectionChanged()
    }
    parts.push(...swatches(item.kind === 'sticky' ? STICKY_COLORS : INK_COLORS, item.color, recolor))
  }
  if (mine && (item.kind === 'sticky' || item.kind === 'text')) parts.push(iconButton('edit', 'Edit text (Enter)', () => editItem(item)))
  if (!mine) parts.push(h('span', {}, `by ${item.by}`))
  if (canDelete(item)) parts.push(iconButton('trash', 'Delete', () => remove(item)))
  if (!mine) parts.push(iconButton('flag', 'Report', () => (state.me ? void send({ t: 'report', id: item.id }) : openAuth('signup'))))
  const corner = myCorner()
  if (!mine && corner && overlaps(corner, item))
    parts.push(h('button', { class: 'danger', label: `Block ${item.by} from your corner and clear what they put there`, click: () => attempt(api('corner/block', { id: item.owner }), () => toast(`${item.by} can’t draw in your corner any more.`)) }, 'Block'))
  if (!mine && state.me?.admin) parts.push(h('button', { class: 'danger', click: () => ban(item) }, 'Ban'))
  context.replaceChildren(...parts)
}

const zoomLabel = h('button', { class: 'zoom', label: 'Zoom to 100%', click: () => zoomTo(1) })
/** Keeps things that follow the board in place. Runs after every frame. */
export function placeUi() {
  zoomLabel.textContent = `${Math.round(state.camera.z * 100)}%`
  const item = selectedItem()
  if (!item) return void (context.hidden = true)
  const { x, y } = toScreen(item.x + item.w / 2, item.y)
  const half = context.offsetWidth / 2 + 8
  const left = Math.min(innerWidth - half, Math.max(half, x))
  const above = y - context.offsetHeight - 16
  const top = above > 70 ? above : Math.min(innerHeight - 130, Math.max(70, toScreen(0, item.y + item.h).y + 16))
  context.style.transform = `translate(${left}px, ${top}px) translateX(-50%)`
}

const offline = h('div', { class: 'panel offline', hidden: '' }, 'Connection lost. Reconnecting…')
export const showStatus = (online: boolean) => void (offline.hidden = online)

const logo = h('span', { class: 'logo' }, 'wiro')
logo.prepend(icon('select'))
document.querySelector('#ui')!.append(
  h('header', {},
    h('div', { class: 'panel' }, logo, h('span', { class: 'name' }, 'The world’s board'), count),
    h('div', { class: 'panel' }, faces, h('button', { class: 'share', label: 'Copy a link to this spot', click: shareSpot }, icon('link'), h('span', {}, 'Share')), account),
  ),
  h('nav', {}, h('div', { class: 'stack' }, toolbar, h('div', { class: 'panel tools' }, iconButton('undo', 'Undo (Ctrl+Z)', undo))), options),
  h('div', { class: 'panel zooming' },
    iconButton('fit', 'See the whole board (Shift+1)', showAll),
    iconButton('minus', 'Zoom out', () => zoomTo(state.camera.z / 1.25)),
    zoomLabel,
    iconButton('plus', 'Zoom in', () => zoomTo(state.camera.z * 1.25)),
  ),
  context, joinBar, offline, peopleList, accountMenu, authDialog, reportsDialog, cornerDialog, toasts,
)
setTool('select')
showAccount()
selectionChanged()
redraw()
