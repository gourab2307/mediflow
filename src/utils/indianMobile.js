// Personal Indian mobile numbers only; hospital contacts may include landlines.
export function normalizeIndianMobile(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  const digits = trimmed.startsWith('+91') ? trimmed.slice(3).replace(/^ /, '') : trimmed
  return /^[6-9][0-9]{9}$/.test(digits) ? digits : null
}

export const INDIAN_MOBILE_HELP = 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9 (optional +91 prefix).'
