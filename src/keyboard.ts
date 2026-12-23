import { state } from './state.ts'

/** Phones lay their keyboard over the page without making it smaller. Keeps track of how much it covers. */
export function watchKeyboard(changed: () => void) {
  const seen = visualViewport
  seen?.addEventListener('resize', () => {
    const covered = seen.scale > 1.05 ? 0 : Math.round(innerHeight - seen.height)
    const height = covered > 100 ? covered : 0 // less than that is the browser's own bars
    if (height === state.keyboard) return
    state.keyboard = height
    document.documentElement.style.setProperty('--keyboard', `${height}px`)
    document.body.classList.toggle('typing', height > 0)
    scrollTo(0, 0) // iPhones push the page up, but we make room ourselves
    document.activeElement?.closest('dialog') && document.activeElement.scrollIntoView({ block: 'nearest' })
    changed()
  })
}
