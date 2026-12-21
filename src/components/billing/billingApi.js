import { API_BASE_URL } from '../../api/config.js';
import { useEffect, useRef, useState } from 'react';

const API_URL = API_BASE_URL + '/api/billing';
const DAY = 86400000;
const MAX_PAISE = BigInt(Number.MAX_SAFE_INTEGER);
const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 0,
});
const date = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const month = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export const PAYMENT_STATES = ['Unpaid', 'Partially Paid', 'Paid', 'Void'];
export const PAYMENT_METHODS = ['Cash', 'UPI', 'Card', 'Bank Transfer'];
export const inputClass = 'w-full min-w-0 rounded-xl border border-mf-border bg-mf-surface px-3 py-2 text-sm text-mf-text placeholder:text-mf-muted focus-visible:outline-2 focus-visible:outline-mf-accent';
export const panelClass = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface shadow-sm';

export function money(paise) {
  if (!Number.isSafeInteger(paise) || paise < 0) return '—';
  const exact = BigInt(paise);
  return inr.format(exact / 100n) + '.' + (exact % 100n).toString().padStart(2, '0');
}

export function rupeeInput(paise) {
  if (!Number.isSafeInteger(paise) || paise < 0) return '';
  const exact = BigInt(paise);
  return (exact / 100n).toString() + '.' + (exact % 100n).toString().padStart(2, '0');
}

export function parsePaise(input) {
  const match = /^(\d{1,16})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const paise = BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  return paise <= MAX_PAISE ? Number(paise) : null;
}

export function invoiceDraft(appointmentId, consultation, charges) {
  if (!appointmentId) throw new Error('Select a completed appointment.');
  const consultationAmountPaise = parsePaise(consultation);
  if (consultationAmountPaise === null) throw new Error('Enter a consultation fee with at most two decimal places.');
  let total = BigInt(consultationAmountPaise);
  const additionalCharges = charges.map(({ description, amount }, index) => {
    const name = description.trim();
    const amountPaise = parsePaise(amount);
    if (!name || name.length > 200 || amountPaise === null) {
      throw new Error('Service ' + (index + 1) + ' needs a description and a valid rupee amount.');
    }
    total += BigInt(amountPaise);
    return { description: name, amountPaise };
  });
  if (total > MAX_PAISE) throw new Error('The invoice total exceeds the supported amount.');
  return { body: { appointmentId, consultationAmountPaise, additionalCharges }, totalPaise: Number(total) };
}

export function paymentAllowed(invoice) {
  return invoice?.status === 'Issued' &&
    (invoice.paymentStatus === 'Unpaid' || invoice.paymentStatus === 'Partially Paid') &&
    invoice.outstandingBalancePaise > 0;
}

export function paymentDraft(invoice, form) {
  if (!paymentAllowed(invoice)) throw new Error('This invoice has no payable balance.');
  const amountPaise = parsePaise(form.amount);
  if (!amountPaise) throw new Error('Enter a positive rupee amount with at most two decimal places.');
  if (amountPaise > invoice.outstandingBalancePaise) throw new Error('The payment exceeds the outstanding balance.');
  if (!PAYMENT_METHODS.includes(form.method)) throw new Error('Choose a payment method.');
  if (form.paymentDate && (!validDay(form.paymentDate) || form.paymentDate > utcDay())) {
    throw new Error('Use a valid payment date on or before today (UTC).');
  }
  const transactionReference = form.transactionReference.trim();
  const remarks = form.remarks.trim();
  if (transactionReference.length > 120 || remarks.length > 500) throw new Error('The payment reference or remarks are too long.');
  return {
    amountPaise, method: form.method, idempotencyKey: crypto.randomUUID(),
    ...(transactionReference ? { transactionReference } : {}),
    ...(form.paymentDate ? { paymentDate: form.paymentDate } : {}),
    ...(remarks ? { remarks } : {}),
  };
}

export function utcDay(value = new Date()) {
  return value.toISOString().slice(0, 10);
}

export function dateLabel(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '—' : date.format(parsed);
}

export function periodLabel(period) {
  return period.length === 7 ? month.format(new Date(period + '-01T00:00:00Z')) : dateLabel(period);
}

function validDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(parsed.getTime()) && utcDay(parsed) === value;
}

export function dateRangeError({ from, to, interval }, required = false) {
  if ((required && (!from || !to)) || (from && !validDay(from)) || (to && !validDay(to))) {
    return 'Enter valid start and end dates.';
  }
  if (!from || !to) return '';
  if (from > to) return 'The start date must be on or before the end date.';
  if (interval === 'daily' && (Date.parse(to) - Date.parse(from)) / DAY + 1 > 92) {
    return 'Daily trends support up to 92 days. Choose a shorter range or use monthly.';
  }
  if (interval === 'monthly') {
    const monthIndex = (value) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7));
    if (monthIndex(to) - monthIndex(from) + 1 > 24) return 'Monthly trends support up to 24 months.';
  }
  return '';
}

export function defaultAnalytics(interval = 'daily', end = utcDay()) {
  const start = new Date(end + 'T00:00:00Z');
  if (interval === 'monthly') {
    start.setUTCDate(1);
    start.setUTCMonth(start.getUTCMonth() - 11);
  } else {
    start.setUTCDate(start.getUTCDate() - 29);
  }
  return { interval, from: utcDay(start), to: end };
}

export function queryPath(path, options) {
  const query = new URLSearchParams();
  Object.entries(options).forEach(([key, value]) => { if (value !== '') query.set(key, String(value)); });
  return query.size ? path + '?' + query : path;
}

export class BillingRequestError extends Error {
  constructor(status, message, confirmed) {
    super(message);
    this.status = status;
    this.confirmed = confirmed;
  }
}

export async function billingRequest(token, path, { method = 'GET', body, signal, pdf = false } = {}) {
  const timeout = AbortSignal.timeout(20000);
  const response = await fetch(API_URL + path, {
    method,
    cache: 'no-store',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(pdf ? { Accept: 'application/pdf' } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (pdf && response.ok) {
    if (response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/pdf') {
      throw new Error('The billing service did not return a PDF.');
    }
    const header = response.headers.get('Content-Disposition') ?? '';
    const filename = /^attachment; filename="([a-z0-9_-]{1,160}\.pdf)"$/i.exec(header)?.[1];
    const blob = await response.blob();
    if (!blob.size || await blob.slice(0, 5).text() !== '%PDF-') throw new Error('The billing service returned an incomplete PDF.');
    return { blob, filename: filename ?? 'mediflow-document.pdf' };
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    throw new BillingRequestError(response.status, result?.message || 'The billing request could not be completed.', result?.success === false);
  }
  if (pdf) throw new Error('The billing service did not return a PDF.');
  if (!result?.success) throw new Error('The billing service returned an incomplete response.');
  return result;
}

const definitivePaymentConflicts = new Set([
  'Payments can only be recorded against issued invoices.',
  'This invoice is already fully paid.',
  'The payment exceeds the outstanding invoice balance.',
]);

export function uncertainPayment(error, retrying = false) {
  if (!(error instanceof BillingRequestError) || !error.confirmed) return true;
  if (error.status === 409) return !definitivePaymentConflicts.has(error.message);
  return retrying || ![400, 404, 413, 415, 422].includes(error.status);
}

export function useBillingRead(request, path, revision = 0) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const { signal } = controller;
    request(path, { signal }).then(
      (value) => { if (!signal.aborted) setResult({ path, revision, value }); },
      (error) => { if (!signal.aborted) setResult((last) => ({ path, revision, error, value: last?.path === path ? last.value : null })); }
    );
    return () => controller.abort();
  }, [request, path, revision]);

  const samePath = path && result?.path === path;
  const current = samePath && result.revision === revision;
  return {
    value: samePath ? result.value : null,
    error: current ? result.error : null,
    loading: Boolean(path && !current),
  };
}

export function useDebouncedValue(value, wait = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), wait);
    return () => clearTimeout(timer);
  }, [value, wait]);
  return settled;
}

export function useBillingAction() {
  const active = useRef(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => active.current?.abort(), []);
  async function run(callback) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try {
      await callback(controller.signal);
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return { busy, run };
}
