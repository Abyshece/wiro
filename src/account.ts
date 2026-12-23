import { h, toast } from './dom.ts'
import { api, reconnect } from './net.ts'

// The recovery code, and an account's settings.

export const recoveryDialog = h('dialog', { class: 'sheet recovery', 'aria-labelledby': 'recovery-title' })
recoveryDialog.addEventListener('close', () => recoveryDialog.replaceChildren())
/** Shows a code that can only be seen now, because the server keeps no readable copy. */
export function showRecovery(code: string) {
  const copy = () => navigator.clipboard.writeText(code).then(() => toast('Recovery code copied.'), () => toast('Couldn’t copy it. Select the code and copy it yourself.'))
  recoveryDialog.replaceChildren(
    h('h2', { id: 'recovery-title' }, 'Save your recovery code'),
    h('p', {}, 'It’s the only way back in if you forget your password, because wiro doesn’t have your email address.'),
    h('code', {}, code),
    h('button', { class: 'invite copy', click: copy }, 'Copy code'),
    h('button', { class: 'primary', click: () => recoveryDialog.close() }, 'I’ve saved it'),
    h('small', {}, 'It’s shown only once. You can get a new one under Account settings.'),
  )
  recoveryDialog.showModal()
}

export const accountDialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'account-title' })
export function openAccount(name: string) {
  const password = h('input', { type: 'password', autocomplete: 'current-password', required: '', maxlength: 200 })
  const error = h('p', { class: 'error', role: 'alert' })
  const renew = h('button', { class: 'primary' }, 'Get a new recovery code')
  const erase = h('button', { class: 'danger' }, 'Delete my account')
  const warning = h('p', { hidden: '' }, 'This deletes your account and everything you made on every board: drawings, posts, comments, votes and corners. It can’t be undone.')
  const form = h('form', {},
    h('h2', { id: 'account-title' }, 'Account settings'),
    h('input', { type: 'text', autocomplete: 'username', value: name, hidden: '' }), // for password managers
    h('label', {}, 'Your password', password, h('small', {}, 'Needed for both of these.')),
    warning,
    error,
    renew,
    h('footer', {}, erase, h('button', { type: 'button', class: 'plain', click: () => accountDialog.close() }, 'Close')),
  )
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const deleting = e.submitter === erase
    if (deleting && warning.hidden) {
      warning.hidden = false
      erase.textContent = 'Yes, delete everything'
      return
    }
    renew.disabled = erase.disabled = true
    error.textContent = ''
    try {
      const { code } = await api<{ code?: string }>(deleting ? 'account/delete' : 'account/recovery', { password: password.value })
      accountDialog.close()
      if (code) return showRecovery(code)
      reconnect()
      toast('Your account and everything you made are gone.')
    } catch (err) {
      error.textContent = (err as Error).message
    } finally {
      renew.disabled = erase.disabled = false
    }
  })
  accountDialog.replaceChildren(form)
  accountDialog.showModal()
}
