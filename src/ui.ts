import { BOARD, CORNER, EMOJI, INK_COLORS, STICKY_COLORS, overlaps, type Box, type Corner, type CornerPerson, type Report } from '../shared/protocol.ts'
import { like, remember, remove, undo, update } from './actions.ts'
import { accountDialog, openAccount, recoveryDialog } from './account.ts'
import { authDialog, openAuth } from './auth.ts'
import { enterCorner, flyTo, showAll, showBox, zoomTo } from './camera.ts'
import { attempt, avatar, h, icon, iconButton, swatches, toast, toasts } from './dom.ts'
import { SHORTCUTS, canDelete, editItem, select } from './input.ts'
import { api, reconnect, send } from './net.ts'
import { closeThread, isPhone, isShown, loadNews, newsBox, openThread, thread } from './replies.ts'
import { openReport, reportDialog } from './report.ts'
import { openReplay, replayDialog } from './replay.ts'
import { boardOf } from '../shared/boards.ts'
import { askDialog } from './ask.ts'
import { boardsDialog, homeButton, infoOf, joinButton, loadBoards, onChooseCity, openBoards, visit } from './boards.ts'
import { citiesDialog, openCities } from './cities.ts'
import { searchButton, searchDialog } from './search.ts'
import { postsButton, postsPanel } from './posts.ts'
import { todayMenu, todayPill } from './today.ts'
import { redraw, toScreen } from './render.ts'
import { myCorner, selectedItem, state, type Tool } from './state.ts'

type Shape = 'rect' | 'ellipse' | 'arrow'
const SHAPES: [Shape, string][] = [['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['arrow', 'Arrow']]
const isShape = (tool: Tool): tool is Shape => SHAPES.some(([s]) => s === tool)
/** The shape picked last, which the Shapes button goes back to. */
let shape: Shape = 'rect'
const TOOLS: [Exclude<Tool, 'clear' | Shape> | 'shapes', string][] = [
  ['select', 'Select and move around'], ['sticky', 'Sticky note'], ['text', 'Text'], ['pen', 'Pen'],
  ['shapes', 'Shapes'], ['emoji', 'Emoji'], ['question', 'Ask a question'], ['poll', 'Make a poll'], ['corner', 'Your corner'],
]

// Tools
const toolButtons = new Map<Tool | 'shapes', HTMLButtonElement>()
const options = h('div', { class: 'panel options' })
const toolbar = h('div', { class: 'panel tools', role: 'toolbar', 'aria-label': 'Tools' })
for (const [tool, name] of TOOLS) {
  const key = Object.keys(SHORTCUTS).find((k) => SHORTCUTS[k] === (tool === 'shapes' ? 'rect' : tool))!
  const b = iconButton(tool, `${name} (${key.toUpperCase()})`, () => setTool(tool === 'shapes' ? shape : tool))
  toolButtons.set(tool, b)
  toolbar.append(b)
}

export function setTool(tool: Tool) {
  if (tool !== 'select' && !state.me) return openAuth('signup')
  if (tool === 'corner') {
    const mine = myCorner()
    if (!mine) return newCorner()
    enterCorner(mine)
    return void openCorner(mine.id)
  }
  if (tool !== 'select') closeThread()
  if (isShape(tool)) shape = tool
  state.tool = tool
  state.claim = null
  redraw()
  if (tool !== 'select') select(null)
  document.body.dataset.tool = tool
  showOptions()
}

function showOptions() {
  const { tool } = state
  for (const [t, b] of toolButtons) b.setAttribute('aria-pressed', String(t === (isShape(tool) ? 'shapes' : tool)))
  options.hidden = tool === 'select'
  if (tool === 'select') return
  if (tool === 'question' || tool === 'poll') return options.replaceChildren(h('p', {}, `Tap where your ${tool} should go.`))
  if (tool === 'clear') return options.replaceChildren(h('p', {}, 'Drag over the area to clean up.'))
  if (tool === 'emoji')
    return options.replaceChildren(
      ...EMOJI.map((e) => h('button', { class: 'emoji', label: e, 'aria-pressed': e === state.emoji, click: () => ((state.emoji = e), showOptions()) }, e)),
    )
  const key = tool === 'sticky' ? 'stickyColor' : 'inkColor'
  const parts: Node[] = swatches(tool === 'sticky' ? STICKY_COLORS : INK_COLORS, state[key], (c) => ((state[key] = c), showOptions()))
  if (isShape(tool)) parts.unshift(h('div', { class: 'shapes' }, ...SHAPES.map(([s, name]) => h('button', { class: 'icon', label: name, 'aria-pressed': s === tool, click: () => setTool(s) }, icon(s)))))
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
  const url = `${location.origin}/#${state.board}/${Math.round(x + innerWidth / z / 2)},${Math.round(y + innerHeight / z / 2)},${Math.round(z * 100)}`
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
    newsBox,
    ...(me.admin ? [h('button', { click: close(openReports) }, 'Reports'), h('button', { click: close(() => setTool('clear')) }, 'Clean up an area')] : []),
    h('button', { click: close(() => openAccount(me.name)) }, 'Account settings'),
    h('button', { click: close(() => api('logout', {}).then(reconnect, (e) => toast(e.message))) }, 'Log out'),
  )
  account.replaceChildren(h('button', { class: 'me', label: 'Your account', popovertarget: 'account' }, avatar(me.name, me.color), unread))
  showUnread()
}
const unread = h('span', { class: 'unread' })
/** How many likes and replies someone hasn't seen yet. */
export function showUnread() {
  unread.hidden = !state.unread
  unread.textContent = state.unread > 99 ? '99+' : String(state.unread)
}
accountMenu.addEventListener('beforetoggle', async (e) => {
  if ((e as ToggleEvent).newState !== 'open' || !state.me) return
  await loadNews(() => accountMenu.hidePopover())
  showUnread()
})

// Corners
const cornerDialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'corner-title' })
cornerDialog.addEventListener('close', () => {
  state.claim = null
  redraw()
})
function showCornerDialog(...children: Node[]) {
  cornerDialog.replaceChildren(...children)
  if (!cornerDialog.open) cornerDialog.showModal()
}
export const cornerLink = (id: number, key: string) => `${location.origin}/#${state.board}/corner-${id}-${key}`

function cornerForm(title: string, button: string, now: { name: string; open: boolean }, save: (v: { name: string; open: boolean }) => Promise<unknown>, hint = '') {
  const name = h('input', { id: 'corner-name', required: '', maxlength: CORNER.maxName, value: now.name, placeholder: 'Tea house', autocomplete: 'off' })
  const choice = (value: string, text: string) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'who', value, ...((value === 'open') === now.open ? { checked: '' } : {}) }), text)
  const error = h('p', { class: 'error', role: 'alert' })
  const submit = h('button', { class: 'primary' }, button)
  const form = h('form', {},
    h('h2', { id: 'corner-title' }, title),
    ...(hint ? [h('p', {}, hint)] : []),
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

function newCorner() {
  showCornerDialog(
    cornerForm('Get your own corner', 'Take me there', { name: '', open: true }, async (v) => {
      const corner = await api<Corner>('corner/claim', v)
      // The board may only hear of these a moment later.
      state.corners.set(corner.id, corner)
      BOARD.h = Math.max(BOARD.h, corner.y + corner.h)
      cornerDialog.close()
      setTool('select')
      enterCorner(corner)
      toast('This is your corner. Click its name to invite people.')
    }, 'It’s in the nearest free space on this board, with room for about 40 notes.'),
    h('button', { class: 'plain', click: () => cornerDialog.close() }, 'Cancel'),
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
    h('button', { class: 'primary', click: () => (cornerDialog.close(), showBox(c, 4)) }, 'Take a look'),
    h('footer', {},
      h('button', { class: 'plain', click: () => (cornerDialog.close(), openReport(`“${c.name}”`, (reason) => attempt(api('corner/report', { id: c.id, reason }), () => toast('Reported. A moderator will look at it.')))) }, 'Report'),
      ...(state.me?.admin ? [h('button', { class: 'danger', click: () => attempt(api('corner/give-up', { id: c.id }), () => cornerDialog.close()) }, 'Remove corner')] : []),
      h('button', { class: 'plain', click: () => cornerDialog.close() }, 'Close'),
    ),
  )
}

/** Follows an invite link. Someone without an account signs up first. */
export function acceptInvite(id: number, key: string) {
  const corner = state.corners.get(id)
  if (!corner) return toast('That corner is gone.')
  enterCorner(corner)
  if (!state.me) return openAuth('signup', { title: `${corner.by} invited you to “${corner.name}”` })
  history.replaceState(null, '', `#${state.board}`)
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
    // What each kind of thing needs to be shown, kept and deleted.
    const it =
      'item' in r ? { ...r.item, what: r.item.kind, ref: { itemId: r.item.id }, drop: 'reports/delete' }
      : 'corner' in r ? { ...r.corner, what: 'corner', text: r.corner.name, ref: { cornerId: r.corner.id }, drop: 'corner/give-up' }
      : { ...r.reply, what: 'comment', owner: r.reply.user, ref: { replyId: r.reply.id }, drop: 'reply/delete' }
    const look = () => {
      reportsDialog.close()
      if ('item' in r && r.day) openReplay(r.day, false, r.board)
      else if ('w' in it) visit(r.board, it, 'corner' in r)
    }
    const el = h('li', {},
      h('div', {}, h('b', {}, it.by), ` · ${it.what} on ${boardOf(r.board)?.name} · ${r.count} ${r.count === 1 ? 'report' : 'reports'}${'hidden' in r && r.hidden ? ' · hidden for now' : ''}`, h('p', {}, it.text), ...(r.reasons.length ? [h('small', {}, r.reasons.join(' · '))] : [])),
      ...('reply' in r ? [] : [h('button', { click: look }, 'Look')]),
      h('button', { click: () => attempt(api('reports/keep', it.ref, r.board), () => el.remove()) }, 'Keep'),
      h('button', { click: () => attempt(api(it.drop, { ...it.ref, id: it.id }, r.board), () => el.remove()) }, 'Delete'),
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

/** Lets a moderator undo a spree in one go: everything put in an area in the last while. */
export function cleanUp(box: Box) {
  const since = h('select', { id: 'since' }, ...([[10, 'In the last 10 minutes'], [60, 'In the last hour'], [24 * 60, 'In the last day'], [60 * 24 * 36500, 'Ever']] as const).map(([m, text]) => h('option', { value: m }, text)))
  const go = h('button', { class: 'primary' }, 'Delete')
  const ask = (count: boolean) => api<{ count: number }>('clear', { ...box, minutes: Number(since.value), count })
  const recount = () => ask(true).then(({ count }) => {
    go.textContent = count === 1 ? 'Delete 1 thing' : `Delete ${count.toLocaleString()} things`
    go.disabled = !count
  }, (e) => toast(e.message))
  since.addEventListener('change', recount)
  go.addEventListener('click', () => attempt(ask(false), () => {
    cornerDialog.close()
    setTool('select')
  }))
  recount()
  showCornerDialog(
    h('h2', { id: 'corner-title' }, 'Clean up this area'),
    h('p', {}, 'Deletes what everyone put here, for good.'),
    h('label', {}, 'Added', since),
    go,
    h('button', { class: 'plain', click: () => cornerDialog.close() }, 'Cancel'),
  )
}

// The little bar above whatever is selected
const context = h('div', { class: 'panel context' })
export function selectionChanged() {
  const item = selectedItem()
  context.hidden = !item
  if (!item) return
  if (!isShown(item.id)) closeThread()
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
  const liked = state.liked.has(item.id)
  const likes = item.likes ? String(item.likes) : ''
  if (mine) parts.push(...(item.likes ? [h('span', { class: 'liked' }, icon('heart'), likes)] : []))
  else parts.push(h('button', { class: liked ? 'counted liked' : 'counted', label: 'Like', 'aria-pressed': liked, click: () => (state.me ? like(item) : openAuth('signup')) }, icon('heart'), likes))
  parts.push(h('button', { class: 'counted', label: 'Comments', click: () => openThread(item, true) }, icon('reply'), item.replies ? String(item.replies) : ''))
  if (canDelete(item)) parts.push(iconButton('trash', 'Delete', () => remove(item)))
  if (!mine) parts.push(iconButton('flag', 'Report', () => openReport(`${item.by}’s post`, (reason) => void send({ t: 'report', id: item.id, reason }))))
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
  const left = Math.min(innerWidth - state.covered - half, Math.max(half, x))
  const above = y - context.offsetHeight - 16
  const free = isPhone() ? 120 : 70 // below the bars at the top
  const top = above > free ? above : Math.min(innerHeight - 130, Math.max(free, toScreen(0, item.y + item.h).y + 16))
  context.style.transform = `translate(${left}px, ${top}px) translateX(-50%)`
}

const offline = h('div', { class: 'panel offline', hidden: '' }, 'Connection lost. Reconnecting…')
export const showStatus = (online: boolean) => void (offline.hidden = online)

const boardButton = h('button', { class: 'name', label: 'Choose another board', click: openBoards })
export const showBoard = () => {
  const { icon: picture, name } = boardOf(state.board)!
  document.title = `${name} · wiro`
  boardButton.replaceChildren(picture, h('span', {}, name), icon('down'))
}

/** Offers to join the board, until you have. */
const joining = h('span', { class: 'joining' })
const showJoin = () => joining.replaceChildren(...(!state.board || infoOf(state.board)?.joined ? [] : [joinButton(state.board, showJoin)]))
export async function showMembership() {
  joining.replaceChildren()
  await loadBoards().catch(() => {}) // the button then asks again
  showJoin()
}
boardsDialog.addEventListener('close', showJoin)

document.querySelector('#ui')!.append(
  h('header', {}, h('div', { class: 'bar' },
    h('div', { class: 'panel' }, homeButton(), boardButton, joining, count),
    h('div', { class: 'panel today' }, searchButton(), postsButton, todayPill),
    h('div', { class: 'panel' }, faces, h('button', { class: 'share', label: 'Copy a link to this spot', click: shareSpot }, icon('link'), h('span', {}, 'Share')), account),
  )),
  h('nav', {}, h('div', { class: 'stack' }, toolbar, h('div', { class: 'panel tools' }, iconButton('undo', 'Undo (Ctrl+Z)', undo))), options),
  h('div', { class: 'panel zooming' },
    iconButton('fit', 'See the whole board (Shift+1)', showAll),
    iconButton('minus', 'Zoom out', () => zoomTo(state.camera.z / 1.25)),
    zoomLabel,
    iconButton('plus', 'Zoom in', () => zoomTo(state.camera.z * 1.25)),
  ),
  context, joinBar, offline, postsPanel, todayMenu, boardsDialog, citiesDialog, searchDialog, askDialog, peopleList, accountMenu, authDialog, accountDialog, recoveryDialog, reportsDialog, cornerDialog, thread, reportDialog, replayDialog, toasts,
)
onChooseCity(openCities)
boardsDialog.querySelector('section')!.before(searchButton('Search all boards, like “Barcelona itinerary”'))
setTool('select')
showAccount()
selectionChanged()
redraw()
