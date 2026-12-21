// Personal Indian mobile numbers only. Hospital contact numbers have separate rules.
function normalizeIndianMobile(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const digits = trimmed.startsWith('+91') ? trimmed.slice(3).replace(/^ /, '') : trimmed;
  return /^[6-9][0-9]{9}$/.test(digits) ? digits : null;
}

module.exports = { normalizeIndianMobile };
