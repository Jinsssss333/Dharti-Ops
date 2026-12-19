import { validateMobile } from './mobile.js'
const form = document.querySelector('form')
const button = form.querySelector('button')
const error = document.querySelector('[role=alert]')
const password = form.elements.password
document.querySelector('#reveal').onchange = event => {
  password.type = event.target.checked ? 'text' : 'password'
}
try {
  const response = await fetch('/api/auth/status')
  if (!response.ok) throw Error()
  const {setup,local} = await response.json()
  const title = setup ? 'Create first owner' : 'Sign in'
  document.querySelector('h1').textContent = button.textContent = title
  document.querySelector('#help').textContent = setup
    ? local ? 'Use your own email or phone and a password of at least 10 characters.' : 'Open this page on the server using localhost to set up the owner.'
    : 'Use your Dharti Ops staff account.'
  form.hidden = setup && !local
  form.elements.name.parentElement.hidden = !setup
  form.elements.name.disabled = !setup
  form.elements.name.required = setup
  if (setup) {
    password.autocomplete = 'new-password'
    form.elements.login.oninput = () => validateMobile(form.elements.login)
  }
  form.onsubmit = async event => {
    event.preventDefault()
    error.textContent = ''
    button.disabled = true
    try {
      const result = await fetch('/api/auth/'+(setup?'setup':'login'), {
        method:'POST',headers:{'X-Dharti':'1','Content-Type':'application/json'},
        body:JSON.stringify(Object.fromEntries(new FormData(form)))
      })
      if (result.ok) return location.replace('/')
      const details = await result.json()
      error.textContent = [details.message,...Object.values(details.fields || {})].join(' ')
    } catch { error.textContent = 'Cannot reach Dharti Ops. Please try again.' }
    finally { button.disabled = false }
  }
} catch {
  document.querySelector('h1').textContent = 'Service unavailable'
  error.textContent = 'Check the server and database connection, then reload.'
}
