import { useState } from 'react';
import { BillingDownload } from './BillingDownloads.jsx';
import { Archive, CheckCircle2, FileText, Plus, Search, Trash2, Wallet } from 'lucide-react';
import { Button, Empty, Field, Identifier, InlineError, Loading, Modal, Pager, StatusBadge, modalActions } from './BillingUi.jsx';
import {
  PAYMENT_METHODS, dateLabel, inputClass, invoiceDraft, money, parsePaise, paymentAllowed,
  paymentDraft, queryPath, rupeeInput, uncertainPayment, useBillingAction,
  useBillingRead, useDebouncedValue, utcDay,
} from './billingApi.js';

function InvoiceAmounts({ invoice }) {
  return (
    <dl className="grid gap-2 rounded-xl border border-mf-border bg-mf-soft p-3 sm:grid-cols-3 sm:p-4">
      {[
        ['Invoice total', invoice.totalAmountPaise],
        ['Already paid', invoice.amountPaidPaise],
        ['Outstanding', invoice.outstandingBalancePaise],
      ].map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs font-medium text-mf-muted">{label}</dt>
          <dd className="mt-1 font-semibold tabular-nums [overflow-wrap:anywhere]">{money(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function LineItems({ items }) {
  return (
    <ul className="divide-y divide-mf-border rounded-xl border border-mf-border">
      {items.map((item, index) => (
        <li key={index} className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2.5 text-sm">
          <span className="min-w-0 [overflow-wrap:anywhere]">{item.description}</span>
          <span className="font-semibold tabular-nums">{money(item.amountPaise)}</span>
        </li>
      ))}
    </ul>
  );
}

function PartyDetails({ patient, doctor, department, appointment }) {
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      {Object.entries({ Patient: patient, Doctor: doctor, Department: department, Appointment: appointment }).map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs font-medium text-mf-muted">{label}</dt>
          <dd className="mt-0.5 font-medium [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function AppointmentChoice({ request, revision, selected, onSelect, disabled }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const query = useDebouncedValue(search.trim());
  const path = query === search.trim() ? queryPath('/eligible-appointments', { search: query, page, limit: 5 }) : null;
  const [retry, setRetry] = useState(0);
  const result = useBillingRead(request, path, revision + retry);

  return (
    <div className="space-y-2">
      <Field label="Find a completed appointment">
        <div className="relative"><Search size={16} aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 my-auto text-mf-muted" />
          <input type="search" className={inputClass + ' pl-9'} placeholder="Patient, doctor, department or appointment ID" maxLength={100} value={search} disabled={disabled}
            onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        </div>
      </Field>
      {result.error && <InlineError onRetry={() => setRetry((value) => value + 1)}>{result.error.message}</InlineError>}
      {(!path || (result.loading && !result.value)) && <Loading label="Loading eligible appointments" lines={3} />}
      {result.value && (result.value.data.length ? (
        <div className="space-y-1.5">
          {result.value.data.map((item) => {
            const checked = selected?._id === item._id;
            return (
              <label key={item._id} className={'flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 text-sm ' +
                (checked ? 'border-mf-accent bg-mf-accent-soft' : 'border-mf-border hover:bg-mf-soft')}>
                <input type="radio" name="billing-appointment" checked={checked} onChange={() => onSelect(item)} disabled={disabled} className="mt-0.5 size-4 shrink-0 accent-mf-accent" />
                <span className="min-w-0">
                  <span className="block font-semibold [overflow-wrap:anywhere]">{item.patient.name}</span>
                  <span className="block text-xs leading-5 text-mf-muted [overflow-wrap:anywhere]">{item.doctor.name} · {item.department.name}</span>
                  <span className="block text-xs text-mf-muted">{dateLabel(item.appointmentDate)} · {item.startTime}–{item.endTime} · {item.type}</span>
                </span>
              </label>
            );
          })}
        </div>
      ) : <Empty>No eligible appointments match this search.</Empty>)}
      <Pager pagination={result.value?.pagination} onPage={setPage} disabled={disabled || result.loading} label="Eligible appointment" />
    </div>
  );
}

export function CreateInvoiceDialog({ request, revision, onClose, onComplete, onRefresh, fallback }) {
  const [selected, setSelected] = useState(null);
  const [consultation, setConsultation] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [charges, setCharges] = useState([]);
  const [review, setReview] = useState(null);
  const [error, setError] = useState('');
  const { busy, run } = useBillingAction();

  function select(appointment) {
    setSelected(appointment);
    setConsultation(rupeeInput(appointment.suggestedConsultationAmountPaise));
    setConfirmed(false);
    setCharges([]);
    setError('');
  }

  function changeCharge(id, field, value) {
    setCharges((items) => items.map((item) => item.id === id ? { ...item, [field]: value } : item));
  }

  let preview = null;
  if (selected) {
    try { preview = invoiceDraft(selected._id, consultation, charges); } catch { /* Show the validation message when reviewing. */ }
  }

  function reviewInvoice(event) {
    event.preventDefault();
    setError('');
    try {
      const draft = invoiceDraft(selected?._id, consultation, charges);
      if (!confirmed) throw new Error('Confirm the consultation charge before reviewing the invoice.');
      setReview(draft);
    } catch (problem) {
      setError(problem.message);
    }
  }

  function issueInvoice() {
    if (!review) return;
    run(async (signal) => {
      setError('');
      try {
        const result = await request('/invoices', { method: 'POST', body: review.body, signal });
        if (!signal.aborted) onComplete(result.message || 'Invoice issued.', result.data._id);
      } catch (problem) {
        if (signal.aborted) return;
        if (problem.status === 409) {
          onRefresh();
          setReview(null);
          setSelected(null);
          setConfirmed(false);
        }
        setError(problem.status === 409 ? problem.message + ' The eligible appointment list was refreshed.' : problem.message || 'The invoice could not be issued.');
      }
    });
  }

  return (
    <Modal title={review ? 'Review invoice' : 'Create invoice'} subtitle={review ? 'Confirm the charges before issuing this invoice.' : 'Choose a completed appointment to bill.'} onClose={onClose} busy={busy} fallback={fallback}>
      {error && <InlineError>{error}</InlineError>}
      {review && selected ? (
        <>
          <PartyDetails patient={selected.patient.name} doctor={selected.doctor.name} department={selected.department.name} appointment={dateLabel(selected.appointmentDate) + ' · ' + selected.startTime} />
          <LineItems items={[{ description: 'Consultation', amountPaise: review.body.consultationAmountPaise }, ...review.body.additionalCharges]} />
          <p className="flex justify-between gap-3 rounded-xl bg-mf-soft p-3 text-sm font-semibold"><span>Invoice total</span><span>{money(review.totalPaise)}</span></p>
          <div className={modalActions}>
            <Button disabled={busy} onClick={() => setReview(null)}>Edit charges</Button>
            <Button disabled={busy} onClick={issueInvoice} variant="primary">{busy ? 'Issuing…' : 'Confirm and issue'}</Button>
          </div>
        </>
      ) : (
        <form onSubmit={reviewInvoice} className="space-y-4">
          <AppointmentChoice request={request} revision={revision} selected={selected} onSelect={select} disabled={busy} />
          {selected && (
            <div className="space-y-4 border-t border-mf-border pt-4">
              <div>
                <Field label="Consultation fee (₹)">
                  <input className={inputClass} inputMode="decimal" maxLength={21} required value={consultation} onChange={(event) => { setConsultation(event.target.value); setConfirmed(false); }} />
                </Field>
                <p className="mt-1.5 text-xs text-mf-muted">Current doctor fee suggestion: {money(selected.suggestedConsultationAmountPaise)}. Confirm the charge for this visit.</p>
                <label className="mt-2 flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-mf-accent" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
                  I confirm the consultation charge.
                </label>
              </div>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Additional service charges</h3>
                  <Button disabled={charges.length >= 20} onClick={() => setCharges((items) => [...items, { id: crypto.randomUUID(), description: '', amount: '' }])}><Plus size={16} aria-hidden="true" /> Add service</Button>
                </div>
                {charges.map((item, i) => (
                  <div key={item.id} className="grid items-end gap-2 rounded-xl border border-mf-border p-2.5 sm:grid-cols-[1fr_8rem_auto]">
                    <Field label={'Service ' + (i + 1)}><input required maxLength={200} className={inputClass} value={item.description} onChange={(event) => changeCharge(item.id, 'description', event.target.value)} /></Field>
                    <Field label="Amount (₹)"><input required inputMode="decimal" maxLength={21} className={inputClass} value={item.amount} onChange={(event) => changeCharge(item.id, 'amount', event.target.value)} /></Field>
                    <Button onClick={() => setCharges((items) => items.filter(({ id }) => id !== item.id))} aria-label={'Remove service ' + (i + 1)} className="justify-self-end px-2.5"><Trash2 size={16} aria-hidden="true" /></Button>
                  </div>
                ))}
              </div>
              <p className="flex justify-between gap-3 rounded-xl bg-mf-soft p-3 text-sm font-semibold"><span>Estimated total</span><span>{money(preview?.totalPaise)}</span></p>
            </div>
          )}
          <div className={modalActions}>
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={!selected}>Review invoice</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

const emptyPayment = { amount: '', method: 'Cash', transactionReference: '', paymentDate: '', remarks: '' };

export function RecordPaymentDialog({ invoiceId, request, revision, pending, storageError, onPending, onClose, onComplete, onRefresh, fallback }) {
  const [form, setForm] = useState(emptyPayment);
  const [error, setError] = useState('');
  const { busy, run } = useBillingAction();
  const path = '/invoices/' + invoiceId;
  const result = useBillingRead(request, path, revision);
  const invoice = result.value?.data;
  const amount = parsePaise(form.amount);
  const outstanding = invoice?.outstandingBalancePaise;
  const isNewPayment = !pending;
  const remaining = isNewPayment && Number.isSafeInteger(outstanding) && amount !== null && amount <= outstanding
    ? outstanding - amount
    : null;

  function update(key, value) {
    setForm((previous) => ({ ...previous, [key]: value }));
    setError('');
  }

  async function submitPayment(signal) {
    setError('');
    let body = pending;
    try {
      if (!body) {
        if (storageError || result.loading || result.error) throw new Error('Refresh the invoice and check saved payment data before recording a payment.');
        const latest = await request(path, { signal });
        if (signal.aborted) return;
        if (latest.data.outstandingBalancePaise !== outstanding || latest.data.status !== invoice?.status) {
          throw new Error('The invoice balance or status changed. Review the refreshed invoice before submitting again.');
        }
        body = paymentDraft(latest.data, form);
      }
      onPending(invoiceId, body, pending);
    } catch (problem) {
      if (!signal.aborted) {
        setError(problem.message);
        onRefresh();
      }
      return;
    }

    function clearSubmission() {
      try {
        onPending(invoiceId, null, body);
        return true;
      } catch {
        setError('The server responded, but the saved submission could not be cleared. Check payment history before recording another payment.');
        onRefresh();
        return false;
      }
    }

    try {
      const response = await request(path + '/payments', { method: 'POST', body, signal });
      if (signal.aborted) return;
      if (!response.data?.payment?.receiptNumber || typeof response.data.replayed !== 'boolean') {
        throw new Error('The payment receipt could not be confirmed.');
      }
      if (clearSubmission()) onComplete(response.data.replayed ? 'Existing payment receipt confirmed.' : 'Payment recorded.', invoiceId);
    } catch (problem) {
      if (signal.aborted) return;
      if (uncertainPayment(problem, Boolean(pending))) {
        setError('The payment outcome is unresolved. Retry this saved request to check for a receipt, or review payment history before recording another payment.');
      } else if (clearSubmission()) {
        setError(problem.message);
      }
      onRefresh();
    }
  }

  function submit(event) {
    event.preventDefault();
    run(async (signal) => {
      if (!navigator.locks) {
        await submitPayment(signal);
        return;
      }
      try {
        await navigator.locks.request('mediflow:record-payment:' + invoiceId, { ifAvailable: true }, async (lock) => {
          if (signal.aborted) return;
          if (!lock) {
            setError('This invoice is being submitted in another tab. Check its payment history before trying again.');
            onRefresh();
            return;
          }
          await submitPayment(signal);
        });
      } catch {
        if (!signal.aborted) setError('The payment could not be coordinated across tabs. Check payment history and try again.');
      }
    });
  }

  return (
    <Modal title="Record payment" subtitle={invoice?.invoiceNumber} onClose={onClose} busy={busy} fallback={fallback}>
      <p className="rounded-xl border border-mf-border bg-mf-info-soft p-3 text-sm leading-6 text-mf-info">
        Record money already received. Use this tab and check payment history if another tab or administrator may have recorded it.
      </p>
      {result.error && <InlineError onRetry={onRefresh}>{result.error.message}</InlineError>}
      {result.loading && !invoice && <Loading label="Loading invoice balance" lines={2} />}
      {invoice && <InvoiceAmounts invoice={invoice} />}
      {error && <InlineError>{error}</InlineError>}
      {pending && !busy && (
        <div className="rounded-xl border border-mf-border bg-mf-warn-soft p-3 text-sm text-mf-warn">
          <p className="font-semibold">Payment confirmation pending</p>
          <p className="mt-1">The saved submission is for {money(pending.amountPaise)} by {pending.method}. Retry it with the original details in this tab.</p>
        </div>
      )}
      {invoice && !paymentAllowed(invoice) && !pending && <Empty>This invoice has no payable balance.</Empty>}
      <form onSubmit={submit} className="space-y-4">
        {invoice && paymentAllowed(invoice) && isNewPayment && (
          <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
            <Field label="Payment amount (₹)">
              <input required className={inputClass} inputMode="decimal" maxLength={21} value={form.amount} onChange={(event) => update('amount', event.target.value)} />
            </Field>
            <Field label="Payment method">
              <select className={inputClass} value={form.method} onChange={(event) => update('method', event.target.value)}>
                {PAYMENT_METHODS.map((method) => <option key={method}>{method}</option>)}
              </select>
            </Field>
            <Field label="Transaction reference (optional)">
              <input className={inputClass} maxLength={120} value={form.transactionReference} onChange={(event) => update('transactionReference', event.target.value)} />
            </Field>
            <Field label="Payment date (UTC, optional)">
              <input className={inputClass} type="date" max={utcDay()} value={form.paymentDate} onChange={(event) => update('paymentDate', event.target.value)} />
            </Field>
            <Field label="Remarks (optional)" className="sm:col-span-2">
              <textarea className={inputClass + ' resize-y'} rows={2} maxLength={500} value={form.remarks} onChange={(event) => update('remarks', event.target.value)} />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
              <Button variant="quiet" onClick={() => update('amount', rupeeInput(outstanding))}>Use full balance</Button>
              <p className="text-sm text-mf-muted">Remaining after payment <strong className="ml-1 text-mf-text">{money(remaining)}</strong></p>
            </div>
          </fieldset>
        )}
        <div className={modalActions}>
          <Button disabled={busy} onClick={onClose}>{pending ? 'Close and keep retry' : 'Cancel'}</Button>
          {(pending || paymentAllowed(invoice)) && (
            <Button type="submit" variant="primary" disabled={busy || storageError || (!pending && (result.loading || Boolean(result.error)))}>
              <Wallet size={16} aria-hidden="true" />{busy ? 'Checking payment…' : pending ? 'Retry saved payment' : 'Record payment'}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  );
}

function PaymentHistory({ result, onPage, onRetry, request, path }) {
  const list = result.value;
  return (
    <section className="space-y-2" aria-label="Payment history">
      <h3 className="text-sm font-semibold">Payment history</h3>
      {result.error && <InlineError onRetry={onRetry}>{result.error.message}</InlineError>}
      {result.loading && !list && <Loading label="Loading payment history" lines={2} />}
      {list && (list.data.length ? (
        <ul className="divide-y divide-mf-border rounded-xl border border-mf-border">
          {list.data.map((payment) => (
            <li key={payment._id} className="space-y-1 p-3 text-sm">
              <div className="flex flex-wrap justify-between gap-1.5">
                <p className="font-semibold">{payment.method} · {money(payment.amountPaise)}</p>
                <span className="text-xs text-mf-muted">{payment.status} · {dateLabel(payment.paymentDate)}</span>
              </div>
              <Identifier label="Receipt number" value={payment.receiptNumber} />
              {(payment.transactionReference || payment.recordedBy?.name) && (
                <p className="text-xs text-mf-muted [overflow-wrap:anywhere]">
                  {[payment.transactionReference && 'Reference ' + payment.transactionReference, payment.recordedBy?.name && 'Recorded by ' + payment.recordedBy.name].filter(Boolean).join(' · ')}
                </p>
              )}
              {payment.remarks && <p className="text-xs text-mf-muted [overflow-wrap:anywhere]">{payment.remarks}</p>}
              <BillingDownload request={request} path={path + '/payments/' + payment._id + '/pdf'}
                label="Download Receipt" identifier={payment.receiptNumber} />
            </li>
          ))}
        </ul>
      ) : <Empty>No payments recorded on this page.</Empty>)}
      <Pager pagination={list?.pagination} onPage={onPage} disabled={result.loading} label="Payment history" />
    </section>
  );
}

export function InvoiceDetailDialog({ invoiceId, request, revision, pending, notice, storageError, onClose, onRecord, onRefresh, fallback }) {
  const [page, setPage] = useState(1);
  const path = '/invoices/' + invoiceId;
  const details = useBillingRead(request, path, revision);
  const history = useBillingRead(request, queryPath(path + '/payments', { page, limit: 5 }), revision);
  const invoice = details.value?.data;
  const balance = history.value?.invoiceSummary ?? invoice;
  return (
    <Modal title="Invoice details" onClose={onClose} fallback={fallback}>
      {notice && <p role="status" className="flex items-center gap-2 rounded-xl bg-mf-accent-soft p-3 text-sm font-medium text-mf-accent"><CheckCircle2 size={17} aria-hidden="true" />{notice}</p>}
      {details.error && <InlineError onRetry={onRefresh}>{details.error.message}</InlineError>}
      {details.loading && !invoice && <Loading label="Loading invoice details" lines={3} />}
      {invoice && (
        <>
          <Identifier label="Invoice number" value={invoice.invoiceNumber} truncate={false} />
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium text-mf-muted">Issued {dateLabel(invoice.issuedAt)} · UTC</span><StatusBadge status={balance.paymentStatus} />
          </div>
          <InvoiceAmounts invoice={balance} />
          <PartyDetails patient={invoice.snapshot.patientName} doctor={invoice.snapshot.doctorName}
            department={invoice.snapshot.departmentName} appointment={dateLabel(invoice.snapshot.appointmentDate)} />
          <section className="space-y-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold"><FileText aria-hidden="true" size={16} /> Invoice charges</h3>
            <LineItems items={invoice.lineItems} />
          </section>
          <div className="flex flex-wrap items-start justify-end gap-2">
            <BillingDownload request={request} path={path + '/pdf'} label="Download Invoice PDF" />
            <Button variant="primary" disabled={storageError || (!pending && (details.loading || history.loading || Boolean(details.error || history.error) || !paymentAllowed({ ...invoice, ...balance })))} onClick={onRecord}>
              {pending ? 'Retry saved payment' : 'Record payment'}
            </Button>
          </div>
        </>
      )}
      {invoice?.status === 'Void' && <p className="flex items-center gap-2 text-sm text-mf-muted"><Archive size={16} aria-hidden="true" /> Historical payments remain available for this Void invoice.</p>}
      <PaymentHistory result={history} onPage={setPage} onRetry={onRefresh} request={request} path={path} />
    </Modal>
  );
}
