// Small helpers for building the interface.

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
  today: '<path d="M4 6h16v14H4zM4 10.5h16M8.5 3.5V8M15.5 3.5V8"/>',
  question: '<path d="M4 4.5h16v12h-8L7.5 20.5v-4H4z"/><path d="M10 8.8a2 2 0 113 1.7c-.7.4-1 .7-1 1.4M12 14v.1"/>',
  poll: '<path d="M4 5v15M4 7h9M4 12h15M4 17h6"/>',
  posts: '<path d="M4 5h16v5.5H4zM4 14h16M4 18.5h10"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  down: '<path d="M7 10l5 5 5-5"/>',
  shapes: '<rect x="3.5" y="3.5" width="11" height="11" rx="1.5"/><circle cx="15" cy="15" r="5.5"/>',
  heart: '<path d="M12 20S4 15 4 9.5A4 4 0 0112 8a4 4 0 018 1.5C20 15 12 20 12 20z"/>',
  reply: '<path d="M4 5h16v11.5h-8.5L7 20.5v-4H4z"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  flag: '<path d="M6 21V4h11l-2 4 2 4H6"/>',
}

type Props = { class?: string; label?: string; click?: () => void; [attr: string]: unknown }
/** Builds an element. Children are added as text, never as HTML, because names and notes come from strangers. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Node | string)[]) {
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
export function icon(name: keyof typeof ICONS) {
  const t = document.createElement('template')
  t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`
  return t.content.firstElementChild!
}
export const iconButton = (name: keyof typeof ICONS, label: string, click: () => void) => h('button', { class: 'icon', label, click }, icon(name))
export const colored = <T extends HTMLElement>(el: T, color: string) => (el.style.setProperty('--c', color), el)
export const swatches = (colors: string[], current: string, pick: (c: string) => void) =>
  colors.map((c, i) => colored(h('button', { type: 'button', class: 'swatch', label: `Color ${i + 1}`, 'aria-pressed': c === current, click: () => pick(c) }), c))
export const avatar = (name: string, color: string) => colored(h('span', { class: 'avatar' }, [...name][0].toUpperCase()), color)

export const logo = () => h('span', { class: 'logo' }, icon('select'), 'wiro')

const PAGES = [['use-cases', 'Use cases'], ['rules', 'Community rules'], ['privacy', 'Privacy policy'], ['terms', 'Terms and conditions']]
export const pageLinks = () => h('nav', { class: 'pages', 'aria-label': 'About wiro' }, ...PAGES.map(([page, name]) => h('a', { href: `/${page}` }, name)))

// A click on the grey behind a dialog closes it. Both ends of the click must be there, so that
// selecting text and letting go outside doesn't.
const behind = (e: MouseEvent) => {
  if (!(e.target instanceof HTMLDialogElement)) return null
  const { left, right, top, bottom } = e.target.getBoundingClientRect()
  return e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom ? e.target : null
}
let pressed: HTMLDialogElement | null = null
addEventListener('pointerdown', (e) => void (pressed = behind(e)))
addEventListener('click', (e) => {
  if (pressed && behind(e) === pressed) pressed.close()
})

// Notices
export const toasts = h('div', { class: 'toasts', role: 'status', popover: 'manual' })
export function toast(text: string) {
  if ([...toasts.children].some((t) => t.textContent === text)) return
  const el = h('div', { class: 'toast' }, text)
  toasts.append(el)
  // Reopening puts it above any dialog that has opened since.
  if (toasts.matches(':popover-open')) toasts.hidePopover()
  toasts.showPopover()
  setTimeout(() => el.remove(), 4000)
}
/** A heart that floats up from where something was liked. */
export function burst(x: number, y: number) {
  const el = h('span', { class: 'burst', 'aria-hidden': true }, icon('heart'))
  el.style.left = `${x}px`
  el.style.top = `${y}px`
  el.addEventListener('animationend', () => el.remove())
  document.body.append(el)
}
export const attempt = (work: Promise<unknown>, done: () => void) => work.then(done, (e) => toast(e.message))

export function ago(at: number) {
  const minutes = Math.round((Date.now() - at) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`
  const days = Math.round(minutes / 60 / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}
/** 2026-12-23 as "23 December". Days change at midnight UTC everywhere. */
export const dayName = (day: string) => new Date(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
