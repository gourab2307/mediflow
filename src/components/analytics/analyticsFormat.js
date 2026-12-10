import { money } from '../billing/billingApi.js';
export const amount = (value) => Number.isSafeInteger(value) && value >= 0 ? money(value) : 'Unavailable';
export const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString('en-IN') : 'Unavailable';
export const percent = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
  ? `${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value)}%` : 'No appointments';
export function utcDate(value, options = {}) {
  const date = new Date(value);
  return value && !Number.isNaN(date.getTime()) ? new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', ...options,
  }).format(date) : 'Unavailable';
}
export const rangeLabel = ({ from, to }) => `${utcDate(from)} – ${utcDate(to)}`;
export const updatedLabel = (value) => utcDate(value, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' UTC';
export const bucketLabel = (period) => utcDate(period.length === 7 ? period + '-01' : period,
  period.length === 7 ? { day: undefined, month: 'short' } : { year: undefined });
export const outcomeStyles = {
  Completed: 'var(--color-accent)', Confirmed: 'var(--color-info)', Pending: 'var(--color-warning)',
  Cancelled: 'var(--color-danger)', Rejected: 'var(--color-violet)', Unknown: 'var(--color-text-muted-strong)',
};
export function outcomeRows(outcomes = {}) {
  return Object.keys(outcomeStyles).map((status) => ({ status, value: outcomes[status], color: outcomeStyles[status] }))
    .filter((row) => Number.isSafeInteger(row.value) && row.value > 0);
}
export function chartRows(rows = []) {
  return [...rows].sort((a, b) => a.period.localeCompare(b.period));
}

// Null shares keep unavailable counts and an empty population distinct from 0%.
export function populationShare(value, total) {
  if (!Number.isSafeInteger(value) || value < 0 || !Number.isSafeInteger(total) || total <= 0 || value > total) return null;
  return value / total * 100;
}
