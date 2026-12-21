import { API_BASE_URL } from '../../api/config.js';
import { rangeError, rangeKey } from '../analytics/analyticsDateRange.js';

export class DashboardRequestError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'DashboardRequestError'; this.status = status; }
}

const count = (value) => Number.isSafeInteger(value) && value >= 0;
const money = (value) => value === null || count(value);
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const nullableMoney = (value) => value === null || count(value);
const validTrend = (row) => object(row) && typeof row.period === 'string'
  && Number.isFinite(Date.parse(row.effectiveStart)) && Number.isFinite(Date.parse(row.effectiveEndExclusive))
  && object(row.appointments) && count(row.appointments.booked) && count(row.appointments.scheduled)
  && object(row.financial) && nullableMoney(row.financial.billedPaise) && nullableMoney(row.financial.collectedPaise);

export function validDashboard(value, range) {
  if (value?.success !== true || value.range?.timezone !== 'UTC' || rangeKey(value.range ?? {}) !== rangeKey(range)
    || !Number.isFinite(Date.parse(value.generatedAt))) return false;
  const current = value.currentSnapshot;
  const period = value.selectedPeriod;
  if (!object(current) || !object(period) || !object(current.patients) || !object(current.doctors)
    || !object(current.departments) || !object(current.today) || !object(current.financial)
    || !object(current.inventory?.valuation) || !object(period.metrics?.appointments)
    || !object(period.metrics?.financial) || typeof current.hospitalName !== 'string') return false;
  if (![current.patients.active, current.doctors.active, current.departments.active,
    current.today.scheduledCount, current.inventory.lowStockItemCount,
    period.metrics.appointments.scheduled, period.metrics.appointments.booked].every(count)) return false;
  if (![current.financial.totalCollectedPaise, current.financial.totalOutstandingPaise,
    current.inventory.valuation.usableCostPaise, period.metrics.financial.collectedPaise,
    period.metrics.financial.billedPaise].every(money)) return false;
  const outcomes = period.appointmentOutcomes;
  const departments = period.departments;
  const inventoryAlerts = value.alerts?.inventory;
  const appointmentAlerts = value.alerts?.appointments;
  const activity = value.recentActivity;
  return current.today.timezone === 'UTC' && typeof current.today.date === 'string'
    && Array.isArray(current.today.schedule) && current.today.schedule.length <= 10
    && current.today.schedule.every((row) => object(row) && typeof row.id === 'string' && typeof row.startTime === 'string')
    && Array.isArray(period.trends) && period.trends.length <= (range.interval === 'daily' ? 92 : 24)
    && period.trends.every(validTrend)
    && object(outcomes) && ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected', 'Unknown'].every((status) => count(outcomes[status]))
    && object(departments) && Array.isArray(departments.rows) && departments.rows.length <= 5
    && [...departments.rows, departments.other, departments.unattributed].filter(Boolean).every((row) => typeof row.name === 'string' && count(row.scheduled))
    && object(inventoryAlerts) && count(inventoryAlerts.total) && Array.isArray(inventoryAlerts.data) && inventoryAlerts.data.length <= 5
    && object(appointmentAlerts) && count(appointmentAlerts.count) && Array.isArray(appointmentAlerts.data) && appointmentAlerts.data.length <= 5
    && object(activity) && count(activity.limit) && activity.limit <= 5 && Array.isArray(activity.data) && activity.data.length <= activity.limit
    && activity.data.every((row) => typeof row.id === 'string' && typeof row.summary === 'string' && typeof row.module === 'string');
}

export async function dashboardRequest(range, token, signal) {
  if (rangeError(range, ['daily', 'monthly'])) throw new DashboardRequestError('Review the UTC reporting dates and interval.', 400);
  signal.throwIfAborted();
  const timeout = AbortSignal.timeout(25000);
  let response;
  try {
    response = await fetch(API_BASE_URL + '/api/dashboard/overview?' + new URLSearchParams(range), {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: AbortSignal.any([signal, timeout]),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new DashboardRequestError(timeout.aborted ? 'Dashboard timed out. Try a shorter range or retry.' : 'Unable to reach the dashboard. Check your connection and retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) {
    const messages = { 400: 'Review the UTC reporting dates and interval.', 401: 'Your session has expired. Please sign in again.',
      403: 'Dashboard access is limited to active administrators.', 503: 'Dashboard is busy. Try a shorter range or retry shortly.' };
    throw new DashboardRequestError(messages[response.status] ?? 'Unable to load the dashboard. Please retry.', response.status);
  }
  let value;
  try { value = await response.json(); } catch {
    signal.throwIfAborted();
    throw new DashboardRequestError('Dashboard returned an unreadable response. Please retry.');
  }
  signal.throwIfAborted();
  if (!validDashboard(value, range)) throw new DashboardRequestError('Dashboard returned incomplete data. Please retry.');
  return value;
}
