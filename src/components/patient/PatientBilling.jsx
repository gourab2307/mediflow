import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FileText, History, RefreshCw, Search } from 'lucide-react';
import { formatPatientUtc } from './patientOverviewApi.js';
import { formatPatientPaise, initialInvoiceFilters, invoiceFilterError, invoiceQuery,
  invoiceStatusLabel, patientBillingSummaryRequest, patientInvoicesRequest } from './patientBillingApi.js';
import { invoiceDownloadGate } from './patientInvoiceDetailApi.js';
import PatientInvoiceDownload from './PatientInvoiceDownload.jsx';
import PatientInvoiceDetail from './PatientInvoiceDetail.jsx';
import PatientPaymentHistory from './PatientPaymentHistory.jsx';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-6';
const input = 'mt-1 w-full min-w-0 rounded-xl border border-mf-border bg-mf-surface px-3 py-2.5 text-sm text-mf-text focus-visible:outline-2 focus-visible:outline-mf-accent';
const money = (value) => formatPatientPaise(value) ?? 'Unavailable';
const statusStyle = { Paid: 'bg-mf-accent-soft text-mf-accent', 'Partially Paid': 'bg-mf-warning-soft text-mf-warning',
  Unpaid: 'bg-mf-warning-soft text-mf-warning', Void: 'bg-mf-soft text-mf-muted' };

function InvoiceCard({ invoice, token, onLogout, onSelect, downloadGate }) {
  const label = invoiceStatusLabel(invoice);
  return <article className={panel} data-invoice-id={invoice.id}>
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3"><div className="flex min-w-0 items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><FileText size={19} aria-hidden="true" /></span>
      <div className="min-w-0"><h4 className="break-all font-bold">{invoice.invoiceNumber}</h4><p className="text-sm text-mf-muted">Issued {formatPatientUtc(invoice.issuedAt)}</p></div></div>
      <span className={'rounded-full px-3 py-1 text-xs font-bold ' + statusStyle[label]}>{label}</span></div>
    <dl className="mt-4 grid gap-x-4 gap-y-3 text-sm sm:grid-cols-2"><div><dt className="text-xs text-mf-muted">Doctor</dt><dd className="mt-1 font-semibold">{invoice.doctorName || 'Not recorded'}</dd></div>
      <div><dt className="text-xs text-mf-muted">Department</dt><dd className="mt-1 font-semibold">{invoice.departmentName || 'Not recorded'}</dd></div>
      <div><dt className="text-xs text-mf-muted">Invoice total</dt><dd className="mt-1 font-semibold tabular-nums">{money(invoice.totalAmountPaise)}</dd></div>
      <div><dt className="text-xs text-mf-muted">Payments recorded</dt><dd className="mt-1 font-semibold tabular-nums">{money(invoice.amountPaidPaise)}</dd></div>
      <div><dt className="text-xs text-mf-muted">{invoice.status === 'Void' ? 'Collectible balance' : 'Outstanding balance'}</dt><dd className="mt-1 font-bold tabular-nums">{money(invoice.outstandingBalancePaise)}</dd></div></dl>
    {invoice.status === 'Void' && invoice.amountPaidPaise > 0 && <p className="mt-4 border-t border-mf-border pt-3 text-xs text-mf-muted">Historical payments remain recorded. This void invoice has no collectible balance.</p>}
    <div className="mt-4 flex flex-wrap items-start gap-2 border-t border-mf-border pt-4"><button type="button" onClick={(event) => onSelect(invoice.id, event.currentTarget)} className="rounded-xl border border-mf-border px-3 py-2 text-sm font-semibold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent">View details</button>
      <PatientInvoiceDownload token={token} invoice={invoice} onLogout={onLogout} gate={downloadGate} /></div>
  </article>;
}

export default function PatientBilling({ token, onLogout }) {
  const [tab, setTab] = useState('invoices');
  const [visitedPayments, setVisitedPayments] = useState(false);
  const [filters, setFilters] = useState(initialInvoiceFilters);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [revision, setRevision] = useState(0);
  const [summary, setSummary] = useState(null);
  const [list, setList] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const detailTrigger = useRef(null);
  const refreshButton = useRef(null);
  const [downloadGate] = useState(invoiceDownloadGate);
  useEffect(() => { const timer = setTimeout(() => setDebouncedSearch(filters.search), 300);
    return () => clearTimeout(timer); }, [filters.search]);
  const effective = useMemo(() => ({ ...filters, search: debouncedSearch }),
    [filters, debouncedSearch]);
  const validation = invoiceFilterError(effective);
  const key = invoiceQuery(effective) + ':' + revision;
  useEffect(() => {
    const controller = new AbortController();
    patientBillingSummaryRequest(token, controller.signal).then((data) => {
      if (!controller.signal.aborted) setSummary({ revision, data, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setSummary({ revision, data: null, error });
    });
    return () => controller.abort();
  }, [revision, token, onLogout]);
  useEffect(() => {
    if (validation || tab !== 'invoices') return;
    const controller = new AbortController();
    patientInvoicesRequest(effective, token, controller.signal).then((data) => {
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
  }, [effective, key, token, onLogout, validation, tab]);
  const currentSummary = summary?.revision === revision ? summary : null;
  const settled = list?.key === key && filters.search === debouncedSearch;
  const currentList = settled ? list : null;
  const data = currentList?.data;
  const change = (patch) => setFilters((current) => ({ ...current, ...patch, page: 1 }));
  const refresh = () => setRevision((value) => value + 1);
  const reset = () => { setFilters({ ...initialInvoiceFilters }); setDebouncedSearch(''); refresh(); };
  const figures = currentSummary?.data;
  return <div className="min-w-0 space-y-6">
    <section className={panel + ' bg-gradient-to-br from-mf-surface to-mf-accent-soft'}><div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Patient billing</p>
      <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Billing & Payments</h2><p className="mt-2 text-sm text-mf-muted">View your invoices and account totals. Invoice dates and filters use UTC. Amounts are in INR.</p></div>
      <button ref={refreshButton} type="button" onClick={refresh} className="inline-flex items-center gap-2 rounded-xl border border-mf-border bg-mf-surface px-3 py-2 text-sm font-semibold hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><RefreshCw size={16} aria-hidden="true" />Refresh</button></div></section>
    <section aria-label="Overall billing summary"><div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-bold">Overall account summary</h3><span className="text-xs text-mf-muted">All invoices · independent of filters</span></div>
      {!currentSummary ? <div role="status" aria-label="Loading billing summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className={panel + ' h-28 bg-mf-skeleton motion-safe:animate-pulse'} />)}</div>
        : currentSummary.error ? <div role="alert" className={panel}><p className="font-bold">Billing summary unavailable</p><p className="mt-1 text-sm text-mf-muted">{currentSummary.error.message}</p><button type="button" onClick={refresh} className="mt-3 text-sm font-semibold text-mf-accent underline">Retry</button></div>
          : <><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
            ['Total billed', money(figures.totalBilledPaise)], ['Payments recorded', money(figures.totalPaidPaise)],
            ['Outstanding balance', money(figures.totalOutstandingPaise)], ['Invoices', figures.invoiceCounts.total.toLocaleString('en-IN')],
          ].map(([label, value]) => <div key={label} className={panel}><p className="text-xs font-semibold text-mf-muted">{label}</p><p className="mt-2 break-words text-xl font-bold tabular-nums sm:text-2xl">{value}</p></div>)}</div>
          <p className="mt-3 text-xs text-mf-muted">{figures.invoiceCounts.issued} issued · {figures.paymentStatuses.Unpaid} unpaid · {figures.paymentStatuses['Partially Paid']} partially paid · {figures.paymentStatuses.Paid} paid · {figures.invoiceCounts.void} void. Void invoices may retain historical payments but have no collectible balance.</p></>}</section>
    <div role="tablist" aria-label="Billing sections" className="flex gap-2 border-b border-mf-border pb-2"><button type="button" role="tab" id="patient-invoices-tab" aria-controls="patient-billing-panel" aria-selected={tab === 'invoices'} onClick={() => setTab('invoices')}
      className={'inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-mf-accent ' + (tab === 'invoices' ? 'bg-mf-accent-soft text-mf-accent' : 'text-mf-muted hover:bg-mf-soft')}><FileText size={17} aria-hidden="true" />Invoices</button>
      <button type="button" role="tab" id="patient-payments-tab" aria-controls="patient-billing-panel" aria-selected={tab === 'payments'} onClick={() => { setVisitedPayments(true); setTab('payments'); }}
        className={'inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-mf-accent ' + (tab === 'payments' ? 'bg-mf-accent-soft text-mf-accent' : 'text-mf-muted hover:bg-mf-soft')}><History size={17} aria-hidden="true" />Payment History</button></div>
    <div id="patient-billing-panel" role="tabpanel" aria-labelledby={tab === 'invoices' ? 'patient-invoices-tab' : 'patient-payments-tab'}>
      {visitedPayments && <div hidden={tab !== 'payments'}><PatientPaymentHistory token={token} onLogout={onLogout} active={tab === 'payments'}
        onInvoice={(id, _number, trigger) => { detailTrigger.current = trigger; setSelectedId(id); }} /></div>}
      <div hidden={tab !== 'invoices'} className="space-y-5"><section aria-label="Invoice filters" className={panel}><div className="flex flex-wrap justify-between gap-2"><h3 className="font-bold">Filter invoices</h3><button type="button" onClick={reset} className="text-sm font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent">Reset filters</button></div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><label className="min-w-0 text-xs font-semibold text-mf-muted">Invoice number<div className="relative"><Search size={16} className="pointer-events-none absolute left-3 top-4 text-mf-muted" aria-hidden="true" /><input value={filters.search} maxLength={80} onChange={(event) => change({ search: event.target.value })} placeholder="Search invoice number" className={input + ' pl-9'} /></div></label>
            <label className="min-w-0 text-xs font-semibold text-mf-muted">Payment status<select value={filters.paymentStatus} onChange={(event) => change({ paymentStatus: event.target.value })} className={input}><option value="">All statuses</option>{['Unpaid', 'Partially Paid', 'Paid', 'Void'].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
            <label className="min-w-0 text-xs font-semibold text-mf-muted">Issued from · UTC<input type="date" value={filters.from} onChange={(event) => change({ from: event.target.value })} className={input} /></label>
            <label className="min-w-0 text-xs font-semibold text-mf-muted">Issued to · UTC<input type="date" value={filters.to} onChange={(event) => change({ to: event.target.value })} className={input} /></label></div>
          {validation && <p role="alert" className="mt-3 text-sm text-mf-danger">{validation}</p>}</section>
          <section aria-label="Filtered invoices"><div className="mb-3 flex flex-wrap items-baseline justify-between gap-3"><div><h3 className="font-bold">Invoices</h3><p className="text-xs text-mf-muted">Filtered results · newest issue date first</p></div>{data && <span className="text-sm font-semibold text-mf-accent">{data.pagination.total.toLocaleString('en-IN')} {data.pagination.total === 1 ? 'result' : 'results'}</span>}</div>
            {validation ? <p className={panel + ' text-sm text-mf-muted'}>Correct the UTC invoice date range to view results.</p>
              : !currentList ? <div role="status" aria-label="Loading invoices" className="grid gap-4 lg:grid-cols-2">{[0, 1, 2, 3].map((i) => <div key={i} className={panel + ' h-48 bg-mf-skeleton motion-safe:animate-pulse'} />)}</div>
                : currentList.error ? <div role="alert" className={panel}><p className="font-bold">Invoices unavailable</p><p className="mt-1 text-sm text-mf-muted">{currentList.error.message}</p><button type="button" onClick={refresh} className="mt-3 text-sm font-semibold text-mf-accent underline">Retry</button></div>
                  : data.data.length ? <div className="grid gap-4 lg:grid-cols-2">{data.data.map((invoice) => <InvoiceCard key={invoice.id} invoice={invoice} token={token} onLogout={onLogout} downloadGate={downloadGate}
                    onSelect={(id, trigger) => { detailTrigger.current = trigger; setSelectedId(id); }} />)}</div>
                    : <p className={panel + ' text-sm text-mf-muted'}>No invoices match these filters.</p>}
            {data && data.pagination.totalPages > 1 && <nav aria-label="Invoice pages" className="mt-5 flex items-center justify-between gap-3"><button type="button" disabled={filters.page <= 1} onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))} className="inline-flex items-center gap-1 rounded-xl border border-mf-border px-3 py-2 text-sm disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent"><ChevronLeft size={16} aria-hidden="true" />Previous</button><span className="text-center text-sm text-mf-muted">Page {filters.page} of {data.pagination.totalPages}</span><button type="button" disabled={filters.page >= data.pagination.totalPages} onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))} className="inline-flex items-center gap-1 rounded-xl border border-mf-border px-3 py-2 text-sm disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent">Next<ChevronRight size={16} aria-hidden="true" /></button></nav>}
          </section></div>
    </div>
    {selectedId && <PatientInvoiceDetail invoiceId={selectedId} token={token} onClose={() => setSelectedId(null)} onLogout={onLogout}
      returnFocusRef={detailTrigger} fallbackFocusRef={refreshButton} downloadGate={downloadGate} />}
  </div>;
}
