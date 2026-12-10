// Calendar arithmetic is UTC-only; local daylight-saving changes never affect buckets.
const dailyMonthly = ['daily', 'monthly'];
const allIntervals = ['daily', 'weekly', 'monthly'];
export const intervals = {
  overview: dailyMonthly, patients: allIntervals, appointments: allIntervals, clinical: allIntervals,
  financial: dailyMonthly, inventory: dailyMonthly,
};
export const intervalLabels = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
export const bucketLimits = { daily: 92, weekly: 52, monthly: 24 };
const dayMs = 86400000;
export const presets = [
  ['last7', 'Last 7 days'], ['last30', 'Last 30 days'], ['last90', 'Last 90 days'],
  ['month', 'This month'], ['previousMonth', 'Previous month'], ['custom', 'Custom range'],
];
export function isCalendarDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(value + 'T00:00:00.000Z'))
    && new Date(value + 'T00:00:00.000Z').toISOString().slice(0, 10) === value;
}
const day = (value) => value.toISOString().slice(0, 10);
export function utcWeekStart(value) {
  const date = new Date(value + 'T00:00:00.000Z');
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date;
}
export function presetRange(preset = 'last30', now = new Date()) {
  const end = new Date(day(now) + 'T00:00:00.000Z');
  const start = new Date(end);
  if (preset === 'month') start.setUTCDate(1);
  else if (preset === 'previousMonth') {
    end.setUTCDate(0);
    start.setTime(end.getTime());
    start.setUTCDate(1);
  } else {
    const days = { last7: 7, last30: 30, last90: 90 }[preset];
    if (!days) throw new RangeError('Unknown reporting preset.');
    start.setUTCDate(start.getUTCDate() - days + 1);
  }
  return { from: day(start), to: day(end) };
}
export function rangeError({ from, to, interval }, supported = intervals.overview) {
  if (!isCalendarDate(from) || !isCalendarDate(to)) return 'Enter both dates as valid UTC calendar dates.';
  if (from > to) return 'The start date must be on or before the end date.';
  if (!supported.includes(interval)) return 'Choose a supported reporting interval.';
  const daily = (Date.parse(to) - Date.parse(from)) / dayMs + 1;
  const weeks = interval === 'weekly' ? (utcWeekStart(to) - utcWeekStart(from)) / (7 * dayMs) + 1 : 0;
  const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
  if (interval === 'daily' && daily > bucketLimits.daily) return `Daily reports support at most 92 UTC calendar days. Shorten the range or choose ${supported.includes('weekly') ? 'Weekly or Monthly' : 'Monthly'}.`;
  if (interval === 'weekly' && weeks > bucketLimits.weekly) return 'Weekly reports support at most 52 Monday-based UTC buckets. Shorten the range or choose Monthly.';
  if (interval === 'monthly' && months > bucketLimits.monthly) return 'Monthly reports support at most 24 calendar-month buckets.';
  return '';
}
export const rangeKey = ({ from, to, interval }) => `${from}:${to}:${interval}`;
