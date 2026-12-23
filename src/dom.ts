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
export const avatar = (name: string, color: string) => colored(h('span', { class: 'avatar' }, [...name][0].toUpperCase()), color)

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
