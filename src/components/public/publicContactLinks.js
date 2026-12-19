export function safeEmailHref(email) {
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return null
  return `mailto:${email}`
}

export function safePhoneHref(phone) {
  if (typeof phone !== 'string' || !/^\+?[\d\s().-]{7,40}$/.test(phone)) return null
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) return null
  return `tel:${phone.startsWith('+') ? '+' : ''}${digits}`
}
