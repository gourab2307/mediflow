import { API_BASE_URL } from '../../api/config.js';
const API_URL = API_BASE_URL + '/api/activity-logs';
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const id = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
const timestamp = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));

export const activityModules = ['Authentication', 'Patient', 'Appointment', 'Clinical', 'Billing', 'Inventory', 'Administration'];
export const activityActions = {
  Authentication: ['Register', 'Login', 'DoctorPasswordChange', 'PatientPasswordChange'],
  Patient: ['Create', 'Update', 'Archive', 'Reactivate'],
  Appointment: ['Create', 'StatusChange'],
  Clinical: ['DoctorCreate', 'DoctorUpdate', 'DoctorDeactivate', 'DoctorReactivate', 'DepartmentCreate', 'DepartmentUpdate', 'DepartmentDeactivate', 'DepartmentReactivate', 'DoctorSelfProfileUpdate', 'DoctorSelfAvailabilityChange', 'AvailabilityUpdate', 'ScheduleExceptionUpsert', 'ScheduleExceptionDelete', 'ConsultationFinalize', 'MedicalRecordRelease'],
  Billing: ['InvoiceIssue', 'InvoiceVoid', 'PaymentRecord'],
  Inventory: ['ItemCreate', 'ItemUpdate', 'ItemArchive', 'ItemReactivate', 'SupplierCreate', 'SupplierUpdate', 'SupplierArchive', 'SupplierReactivate', 'Quarantine', 'Release', 'Receipt', 'Issue', 'Adjustment', 'Disposal'],
  Administration: ['UserUpdate', 'ProfileUpdate', 'PasswordChange', 'HospitalSettingsUpdate'],
};

export function utcDateError(from, to) {
  const valid = (value) => !value || /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value + 'T00:00:00Z')) &&
    new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
  if (!valid(from) || !valid(to)) return 'Enter real UTC dates in YYYY-MM-DD format.';
  if (from && to && from > to) return 'From must be on or before To.';
  return '';
}

export function validActivityPage(body) {
  if (!object(body) || body.success !== true || !Array.isArray(body.data) || !object(body.pagination)) return false;
  const { page, limit, total, totalPages } = body.pagination;
  if (![page, limit, total, totalPages].every(count) || page < 1 || limit < 1 || limit > 100 ||
    totalPages !== Math.ceil(total / limit) || body.data.length > limit || body.count !== body.data.length) return false;
  return body.data.every((row) => object(row) && typeof row.id === 'string' &&
    ['activityLog', 'patientLifecycle', 'inventoryBatchLifecycle', 'stockMovement'].includes(row.source) &&
    activityModules.includes(row.module) && activityActions[row.module].includes(row.action) &&
    typeof row.summary === 'string' && row.summary.length > 0 && timestamp(row.timestamp) &&
    object(row.actor) && id(row.actor.id) && typeof row.actor.name === 'string' &&
    ['admin', 'doctor', 'patient'].includes(row.actor.role));
}

export class ActivityRequestError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function activityRequest(token, params, signal) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '' && value != null));
  const timeout = AbortSignal.timeout(20000);
  let response;
  let body;
  try {
    response = await fetch(API_URL + (query.size ? '?' + query : ''), {
      method: 'GET', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      cache: 'no-store', signal: AbortSignal.any([signal, timeout]),
    });
    body = await response.json().catch(() => null);
    signal.throwIfAborted();
    timeout.throwIfAborted();
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ActivityRequestError(timeout.aborted ? 'Activity Logs took too long to respond. Try again.' :
      'Could not reach Activity Logs. Check your connection and try again.');
  }
  if (!response.ok) {
    const messages = {
      400: 'The selected activity filters are invalid. Review them and try again.',
      401: 'Your session expired. Sign in again to view Activity Logs.',
      403: 'Only active administrators can view Activity Logs.',
    };
    throw new ActivityRequestError(messages[response.status] ?? 'Activity Logs could not be loaded. Try again.', response.status);
  }
  if (!validActivityPage(body)) throw new ActivityRequestError('Activity Logs returned an incomplete response.');
  return body;
}
