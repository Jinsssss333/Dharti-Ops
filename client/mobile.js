export function validateMobile(input) {
  const value = input.value.trim()
  const email = input.name === 'login' && value.includes('@')
  input.setCustomValidity(input.value && !email && !/^(?:\+91)?[6-9]\d{9}$/.test(value) ? 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9, optionally prefixed with +91.' : '')
}
