import { showRecovery } from './account.ts'
import { h } from './dom.ts'
import { api, reconnect } from './net.ts'

// Sign up, log in and set a new password
type Mode = 'signup' | 'login' | 'reset'
const TITLES = { signup: 'Join the board', login: 'Welcome back', reset: 'Set a new password' }
const BUTTONS = { signup: 'Sign up', login: 'Log in', reset: 'Save and log in' }

export const authDialog = h('dialog', { class: 'auth', 'aria-labelledby': 'auth-title' })
type Options = {
  title?: string
  /** A name that was already typed. */
  typed?: string
  /** What the person was doing, to carry on with once they're in. */
  then?: () => void
}
export function openAuth(mode: Mode, { title = TITLES[mode], typed = '', then }: Options = {}) {
  const joining = mode === 'signup'
  const fresh = mode !== 'login'
  const name = h('input', { name: 'name', autocomplete: 'username', required: '', maxlength: 20, autocapitalize: 'off', spellcheck: 'false', value: typed })
  const code = h('input', { name: 'code', autocomplete: 'off', required: '', maxlength: 40, autocapitalize: 'characters', spellcheck: 'false', placeholder: 'ABCDE-FGHJK-LMNPQ-RSTUV' })
  const password = h('input', { name: 'password', type: 'password', autocomplete: fresh ? 'new-password' : 'current-password', required: '', minlength: fresh ? 8 : 1, maxlength: 200 })
  const error = h('p', { class: 'error', role: 'alert' })
  const submit = h('button', { class: 'primary' }, BUTTONS[mode])
  const go = (to: Mode, text: string) => h('button', { type: 'button', class: 'plain', click: () => openAuth(to, { typed: name.value, then }) }, text)
  const form = h('form', {},
    h('h2', { id: 'auth-title' }, title),
    h('label', {}, 'Name', name, ...(joining ? [h('small', {}, 'Everyone sees this next to your cursor.')] : [])),
    ...(mode === 'reset' ? [h('label', {}, 'Recovery code', code, h('small', {}, 'You got this when you signed up. Without it, nobody can get the account back.'))] : []),
    h('label', {}, fresh && !joining ? 'New password' : 'Password', password, ...(fresh ? [h('small', {}, 'At least 8 characters.')] : [])),
    ...(joining ? [h('small', {}, 'By signing up you agree to the ', h('a', { href: '/terms' }, 'terms'), ' and the ', h('a', { href: '/privacy' }, 'privacy policy'), '.')] : []),
    error,
    submit,
    ...(mode === 'login' ? [go('reset', 'I forgot my password')] : []),
    joining ? go('login', 'I already have an account') : mode === 'login' ? go('signup', 'I’m new here') : go('login', 'Back to log in'),
  )
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    submit.disabled = true
    error.textContent = ''
    try {
      const done = await api<{ code?: string }>(mode, { name: name.value.trim(), password: password.value, ...(mode === 'reset' && { code: code.value }) })
      authDialog.close()
      reconnect()
      then?.()
      if (done.code) showRecovery(done.code)
    } catch (err) {
      error.textContent = (err as Error).message
    }
    submit.disabled = false
  })
  authDialog.replaceChildren(form)
  if (!authDialog.open) authDialog.showModal()
  ;(typed && mode !== 'signup' ? (mode === 'reset' ? code : password) : name).focus()
}
