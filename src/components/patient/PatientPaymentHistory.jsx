import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ReceiptText, RefreshCw, Search } from 'lucide-react';
import { formatPatientPaise, patientInvoicesRequest } from './patientBillingApi.js';
import { formatPaymentUtc, initialPaymentFilters, paymentDownloadGate, paymentFilterError, paymentQuery,
  patientPaymentsRequest } from './patientPaymentsApi.js';
import PatientPaymentDetail from './PatientPaymentDetail.jsx';
import PatientReceiptDownload from './PatientReceiptDownload.jsx';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-6';
const input = 'mt-1 w-full min-w-0 rounded-xl border border-mf-border bg-mf-surface px-3 py-2.5 text-sm text-mf-text focus-visible:outline-2 focus-visible:outline-mf-accent';
function PaymentCard({ payment, token, onLogout, onSelect, onInvoice, downloadGate }) {
  return <article className={panel}><div className="flex min-w-0 items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><ReceiptText size={19} aria-hidden="true" /></span>
    <div className="min-w-0"><h4 className="break-all font-bold">{payment.receiptNumber}</h4><p className="text-sm text-mf-muted">Recorded {formatPaymentUtc(payment.paymentDate)}</p></div></div>
    <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-xs text-mf-muted">Amount paid</dt><dd className="mt-1 font-bold tabular-nums">{formatPatientPaise(payment.amountPaise)}</dd></div>
      <div><dt className="text-xs text-mf-muted">Method</dt><dd className="mt-1 font-semibold">{payment.method}</dd></div>
      <div><dt className="text-xs text-mf-muted">Invoice</dt><dd className="mt-1 break-all font-semibold">{payment.invoice.invoiceNumber}</dd></div></dl>
    <div className="mt-4 flex flex-wrap items-start gap-2 border-t border-mf-border pt-4"><button type="button" onClick={(event) => onSelect(payment.id, event.currentTarget)} className="rounded-xl border border-mf-border px-3 py-2 text-sm font-semibold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent">View payment</button>
      <button type="button" onClick={(event) => onInvoice(payment.invoice.id, payment.invoice.invoiceNumber, event.currentTarget)} className="rounded-xl border border-mf-border px-3 py-2 text-sm font-semibold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent">View invoice</button>
      <PatientReceiptDownload token={token} payment={payment} onLogout={onLogout} gate={downloadGate} /></div>
  </article>;
}
export default function PatientPaymentHistory({ token, onLogout, onInvoice, active }) {
  const [filters, setFilters] = useState(initialPaymentFilters);
  const [debouncedReceipt, setDebouncedReceipt] = useState('');
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [debouncedInvoice, setDebouncedInvoice] = useState('');
  const [invoiceOptions, setInvoiceOptions] = useState(null);
  const [selectedInvoiceNumber, setSelectedInvoiceNumber] = useState('');
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const detailTrigger = useRef(null);
  const refreshButton = useRef(null);
  const [downloadGate] = useState(paymentDownloadGate);
  useEffect(() => { const timer = setTimeout(() => setDebouncedReceipt(filters.receiptNumber), 300);
    return () => clearTimeout(timer); }, [filters.receiptNumber]);
  useEffect(() => { const timer = setTimeout(() => setDebouncedInvoice(invoiceSearch.trim()), 300);
    return () => clearTimeout(timer); }, [invoiceSearch]);
  useEffect(() => {
    if (!debouncedInvoice || selectedInvoiceNumber || debouncedInvoice !== invoiceSearch.trim()) return;
    const controller = new AbortController();
    patientInvoicesRequest({ search: debouncedInvoice, paymentStatus: '', from: '', to: '', page: 1 }, token, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setInvoiceOptions({ search: debouncedInvoice, data: data.data, error: null }); })
      .catch((error) => { if (controller.signal.aborted) return;
        if (error.status === 401) { onLogout(); return; }
        setInvoiceOptions({ search: debouncedInvoice, data: null, error }); });
    return () => controller.abort();
  }, [debouncedInvoice, invoiceSearch, selectedInvoiceNumber, revision, token, onLogout]);
  const effective = useMemo(() => ({ ...filters, receiptNumber: debouncedReceipt }), [filters, debouncedReceipt]);
  const validation = paymentFilterError(effective);
  const key = paymentQuery(effective) + ':' + revision;
  useEffect(() => {
    if (validation || !active) return;
    const controller = new AbortController();
    patientPaymentsRequest(effective, token, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      const last = Math.max(1, data.pagination.totalPages);
      if (effective.page > last) { setFilters((current) => ({ ...current, page: last })); return; }
      setList({ key, data, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setList({ key, data: null, error });
    });
    return () => controller.abort();
  }, [effective, key, validation, token, onLogout, active]);
  const settled = list?.key === key && filters.receiptNumber === debouncedReceipt;
  const current = settled ? list : null;
  const data = current?.data;
  const change = (patch) => setFilters((currentFilters) => ({ ...currentFilters, ...patch, page: 1 }));
  const refresh = () => setRevision((value) => value + 1);
  const reset = () => { setFilters({ ...initialPaymentFilters }); setDebouncedReceipt(''); setInvoiceSearch('');
    setDebouncedInvoice(''); setSelectedInvoiceNumber(''); setInvoiceOptions(null); refresh(); };
  const chooseInvoice = (value) => { const option = invoiceOptions?.data?.find((row) => row.id === value);
    change({ invoiceId: value }); setSelectedInvoiceNumber(option?.invoiceNumber ?? ''); setInvoiceSearch(option?.invoiceNumber ?? ''); };
  return <div className="space-y-5"><section aria-label="Payment filters" className={panel}><div className="flex flex-wrap justify-between gap-2"><h3 className="font-bold">Filter payments</h3><div className="flex gap-3"><button ref={refreshButton} type="button" onClick={refresh} className="inline-flex items-center gap-1 text-sm font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent"><RefreshCw size={15} aria-hidden="true" />Refresh</button><button type="button" onClick={reset} className="text-sm font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent">Reset filters</button></div></div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3"><label className="min-w-0 text-xs font-semibold text-mf-muted">Receipt number<div className="relative"><Search size={16} className="pointer-events-none absolute left-3 top-4 text-mf-muted" aria-hidden="true" /><input value={filters.receiptNumber} maxLength={80} onChange={(event) => change({ receiptNumber: event.target.value })} placeholder="Search receipt number" className={input + ' pl-9'} /></div></label>
      <label className="min-w-0 text-xs font-semibold text-mf-muted">Payment method<select value={filters.method} onChange={(event) => change({ method: event.target.value })} className={input}><option value="">All methods</option>{['Cash', 'UPI', 'Card', 'Bank Transfer'].map((method) => <option key={method}>{method}</option>)}</select></label>
      <div className="min-w-0"><label className="text-xs font-semibold text-mf-muted" htmlFor="payment-invoice-search">Invoice number</label><input id="payment-invoice-search" value={invoiceSearch} maxLength={80} onChange={(event) => { setInvoiceSearch(event.target.value); setSelectedInvoiceNumber(''); setInvoiceOptions(null); change({ invoiceId: '' }); }} placeholder="Find an invoice" className={input} />
        {filters.invoiceId ? <button type="button" onClick={() => { setInvoiceSearch(''); setSelectedInvoiceNumber(''); change({ invoiceId: '' }); }} className="mt-1 text-xs font-semibold text-mf-accent underline">Clear invoice filter</button>
          : invoiceSearch.trim() && <><label className="sr-only" htmlFor="payment-invoice-choice">Matching invoices</label><select id="payment-invoice-choice" value="" onChange={(event) => chooseInvoice(event.target.value)} disabled={!invoiceOptions?.data?.length || invoiceOptions.search !== debouncedInvoice} className={input}><option value="">{invoiceOptions?.error ? 'Invoice search unavailable' : invoiceOptions?.data?.length ? 'Select matching invoice' : invoiceOptions?.search === debouncedInvoice ? 'No matching invoices' : 'Searching invoices…'}</option>{invoiceOptions?.data?.map((row) => <option key={row.id} value={row.id}>{row.invoiceNumber}</option>)}</select>
            {invoiceOptions?.error && <p role="alert" className="mt-1 text-xs text-mf-danger">Invoice search unavailable. <button type="button" onClick={() => { setInvoiceOptions(null); refresh(); }} className="underline">Retry</button></p>}</>}</div>
      <label className="min-w-0 text-xs font-semibold text-mf-muted">Paid from · UTC<input type="date" value={filters.from} onChange={(event) => change({ from: event.target.value })} className={input} /></label>
      <label className="min-w-0 text-xs font-semibold text-mf-muted">Paid to · UTC<input type="date" value={filters.to} onChange={(event) => change({ to: event.target.value })} className={input} /></label></div>
    {validation && <p role="alert" className="mt-3 text-sm text-mf-danger">{validation}</p>}</section>
    <section aria-label="Filtered payments"><div className="mb-3 flex flex-wrap items-baseline justify-between gap-3"><div><h3 className="font-bold">Payment History</h3><p className="text-xs text-mf-muted">Recorded payments · newest first · UTC</p></div>{data && <span className="text-sm font-semibold text-mf-accent">{data.pagination.total.toLocaleString('en-IN')} {data.pagination.total === 1 ? 'result' : 'results'}</span>}</div>
      {validation ? <p className={panel + ' text-sm text-mf-muted'}>Correct the payment filters to view results.</p>
        : !current ? <div role="status" aria-label="Loading payments" className="grid gap-4 lg:grid-cols-2">{[0, 1, 2, 3].map((i) => <div key={i} className={panel + ' h-48 bg-mf-skeleton motion-safe:animate-pulse'} />)}</div>
          : current.error ? <div role="alert" className={panel}><p className="font-bold">Payments unavailable</p><p className="mt-1 text-sm text-mf-muted">{current.error.message}</p><button type="button" onClick={refresh} className="mt-3 text-sm font-semibold text-mf-accent underline">Retry</button></div>
            : data.data.length ? <div className="grid gap-4 lg:grid-cols-2">{data.data.map((payment) => <PaymentCard key={payment.id} payment={payment} token={token} onLogout={onLogout} downloadGate={downloadGate}
              onSelect={(id, trigger) => { detailTrigger.current = trigger; setSelectedId(id); }} onInvoice={onInvoice} />)}</div>
              : <p className={panel + ' text-sm text-mf-muted'}>No recorded payments match these filters.</p>}
      {data && data.pagination.totalPages > 1 && <nav aria-label="Payment pages" className="mt-5 flex items-center justify-between gap-3"><button type="button" disabled={filters.page <= 1} onClick={() => setFilters((currentFilters) => ({ ...currentFilters, page: currentFilters.page - 1 }))} className="inline-flex items-center gap-1 rounded-xl border border-mf-border px-3 py-2 text-sm disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent"><ChevronLeft size={16} aria-hidden="true" />Previous</button><span className="text-center text-sm text-mf-muted">Page {filters.page} of {data.pagination.totalPages}</span><button type="button" disabled={filters.page >= data.pagination.totalPages} onClick={() => setFilters((currentFilters) => ({ ...currentFilters, page: currentFilters.page + 1 }))} className="inline-flex items-center gap-1 rounded-xl border border-mf-border px-3 py-2 text-sm disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent">Next<ChevronRight size={16} aria-hidden="true" /></button></nav>}
    </section>
    {selectedId && <PatientPaymentDetail id={selectedId} token={token} onClose={() => setSelectedId(null)} onLogout={onLogout}
      onInvoice={(id, number) => { setSelectedId(null); onInvoice(id, number, detailTrigger.current); }}
      returnFocusRef={detailTrigger} fallbackFocusRef={refreshButton} downloadGate={downloadGate} />}
  </div>;
}
