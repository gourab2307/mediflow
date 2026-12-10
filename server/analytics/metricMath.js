const { AnalyticsError } = require('./common');

function safeCount(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new AnalyticsError(500, 'Analytics requires non-negative safe integers.');
  return value;
}

function safeTotal(values) {
  const total = values.reduce((sum, value) => sum + BigInt(safeCount(value)), 0n);
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new AnalyticsError(500, 'Analytics total exceeds the supported integer range.');
  return Number(total);
}

function rate(numerator, denominator) {
  safeCount(numerator);
  safeCount(denominator);
  if (numerator > denominator) throw new AnalyticsError(500, 'Analytics rate has an inconsistent numerator.');
  if (!denominator) return { numerator, denominator, percentage: null };
  const percentHundredths = (BigInt(numerator) * 10000n + BigInt(denominator) / 2n) / BigInt(denominator);
  return { numerator, denominator, percentage: Number(percentHundredths) / 100 };
}

// Call after an exact aggregation. Missing data stays unavailable.
function monetaryResult(value, { incomplete = false } = {}) {
  if (incomplete || value == null) return { amountPaise: null, incomplete: true, overflow: false };
  if (typeof value === 'number') safeCount(value);
  const text = value.toString();
  if (!/^\d+$/.test(text)) throw new AnalyticsError(500, 'Invalid analytics amount in paise.');
  const exact = BigInt(text);
  if (exact > BigInt(Number.MAX_SAFE_INTEGER)) return { amountPaise: null, incomplete: false, overflow: true };
  return { amountPaise: Number(exact), incomplete: false, overflow: false };
}

module.exports = { safeCount, safeTotal, rate, monetaryResult };
