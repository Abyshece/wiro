import { h } from './dom.ts'
import { api, reconnect } from './net.ts'

// Sign up and log in
export const authDialog = h('dialog', { class: 'auth', 'aria-labelledby': 'auth-title' })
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
    ...(joining ? [h('small', {}, 'By signing up you agree to the ', h('a', { href: '/terms' }, 'terms'), ' and the ', h('a', { href: '/privacy' }, 'privacy policy'), '.')] : []),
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
