import { REASONS } from '../shared/protocol.ts'
import { openAuth } from './auth.ts'
import { h } from './dom.ts'
import { state } from './state.ts'

// Asking what's wrong before a report goes to the moderators.

export const reportDialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'report-title' })

export function openReport(what: string, send: (reason: string) => void) {
  if (!state.me) return openAuth('signup')
  const form = h('form', {},
    h('h2', { id: 'report-title' }, `Report ${what}`),
    h('fieldset', {}, h('legend', {}, 'What’s wrong with it?'), ...REASONS.map((r) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'reason', value: r, required: '' }), r))),
    h('small', {}, 'Moderators see the reason. Nobody is told who sent it.'),
    h('button', { class: 'primary' }, 'Send report'),
    h('button', { type: 'button', class: 'plain', click: () => reportDialog.close() }, 'Cancel'),
  )
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    send(String(new FormData(form).get('reason')))
    reportDialog.close()
  })
  reportDialog.replaceChildren(form)
  reportDialog.showModal()
}
