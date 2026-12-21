import { API_BASE_URL } from '../../api/config.js';
import { intervals, rangeError } from './analyticsDateRange.js';

export const reportTypes = Object.freeze([
  { id: 'overview', title: 'Hospital Overview', description: 'Hospital snapshot, selected activity, outcomes and stock health.' },
  { id: 'patients', title: 'Patient Analytics', description: 'Profile demographics, registrations and recorded lifecycle activity.' },
  { id: 'appointments', title: 'Appointment Analytics', description: 'Bookings, scheduled outcomes, appointment types and rates.' },
  { id: 'clinical-activity', title: 'Clinical Activity', description: 'Doctor and department workload, directory status and attribution.' },
  { id: 'financial', title: 'Financial Analytics', description: 'Issued invoices, collections, payment methods and attribution.' },
  { id: 'inventory', title: 'Inventory Analytics', description: 'Stock valuation, movements, categories and supplier activity.' },
]);
export const reportFormats = ['pdf', 'csv'];
export const reportIntervals = (type) => intervals[type === 'clinical-activity' ? 'clinical' : type];
export const reportError = (type, format, range) => {
  if (!reportTypes.some((report) => report.id === type)) return 'Choose a supported report.';
  if (!reportFormats.includes(format)) return 'Choose PDF or CSV.';
  return rangeError(range, reportIntervals(type));
};
export function exportUrl(type, format, range) {
  const problem = reportError(type, format, range);
  if (problem) throw new Error(problem);
  return `${API_BASE_URL}/api/analytics/reports/${type}/export?` +
    new URLSearchParams({ format, from: range.from, to: range.to, interval: range.interval });
}

export function safeFilename(header, type, format, range) {
  const fallback = `mediflow-${type}-${range.from}-to-${range.to}.${format}`;
  const match = /^attachment\s*;\s*filename="?([^";]+)"?\s*$/i.exec(header ?? '');
  const candidate = match?.[1];
  return candidate && /^[a-z0-9][a-z0-9._-]{0,159}$/i.test(candidate)
    && !candidate.includes('..') && candidate.toLowerCase().endsWith(`.${format}`) ? candidate : fallback;
}

export class ReportDownloadError extends Error {
  constructor(status, message, advice) { super(message); this.status = status; this.advice = advice; }
}
const messages = {
  400: ['Review the reporting dates, interval and format.', 'Change the report configuration.'],
  401: ['Your session has expired. Please sign in again.', 'Sign in again.'],
  403: ['An active administrator account is required to export reports.', 'Use an active administrator account.'],
  404: ['This report type is unavailable.', 'Choose a supported report.'],
  413: ['This report exceeds an export limit.', 'Shorten the date range; CSV may work if only the PDF limit was reached.'],
  422: ['The PDF font cannot display some report text.', 'Choose CSV to preserve the full Unicode text.'],
  503: ['Report exports are busy or exceeded the execution deadline.', 'Retry later or choose a shorter range.'],
  500: ['The report could not be generated from the current source data.', 'Contact an administrator if this persists.'],
};
export function reportFailure(status) {
  const [message, advice] = messages[status] ?? ['The report could not be generated.', 'Retry after checking your connection.'];
  return new ReportDownloadError(status, message, advice);
}

export async function requestReport(config, token, signal) {
  const url = exportUrl(config.type, config.format, config.range);
  signal.throwIfAborted();
  let response;
  try {
    response = await fetch(url, { cache: 'no-store', headers: { Authorization: `Bearer ${token}`, Accept: config.format === 'pdf' ? 'application/pdf' : 'text/csv' }, signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ReportDownloadError(0, 'Unable to reach report exports.', 'Check your connection and retry.');
  }
  signal.throwIfAborted();
  if (!response.ok) {
    // Consume the documented JSON envelope, but never echo unexpected server text.
    await response.json().catch(() => null);
    signal.throwIfAborted();
    throw reportFailure(response.status);
  }
  const contentType = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (contentType !== (config.format === 'pdf' ? 'application/pdf' : 'text/csv')) {
    throw new ReportDownloadError(0, 'The report server returned an unexpected file type.', 'Retry or contact an administrator.');
  }
  const blob = await response.blob();
  signal.throwIfAborted();
  if (!blob.size || (config.format === 'pdf' && await blob.slice(0, 5).text() !== '%PDF-')) {
    throw new ReportDownloadError(0, 'The report file was incomplete.', 'Retry or contact an administrator.');
  }
  signal.throwIfAborted();
  return { blob, filename: safeFilename(response.headers.get('Content-Disposition'), config.type, config.format, config.range) };
}

export function startReportDownload(blob, filename, environment = { URL, document, setTimeout: (callback, delay) => setTimeout(callback, delay) }) {
  const url = environment.URL.createObjectURL(blob);
  let link;
  try {
    link = environment.document.createElement('a');
    link.href = url;
    link.download = filename;
    environment.document.body.append(link);
    link.click();
  } finally {
    link?.remove();
    environment.setTimeout(() => environment.URL.revokeObjectURL(url), 1000);
  }
}
