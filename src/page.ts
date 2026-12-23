import '@fontsource-variable/onest'
import './page.css'
import { h, logo, pageLinks } from './dom.ts'

// The header and footer of the pages beside the board: use cases, rules, privacy and terms.

document.body.prepend(h('header', {}, h('a', { href: '/#world', label: 'Go to the World board' }, logo()), h('a', { class: 'open', href: '/' }, 'Open the boards')))
document.body.append(h('footer', {}, pageLinks()))
