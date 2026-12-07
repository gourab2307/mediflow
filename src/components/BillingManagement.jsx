import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { CheckCircle2, ChevronRight, LayoutDashboard, Plus, Receipt, RefreshCw, Search, Wallet, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { loadPaymentRetries, savePaymentRetry } from './billing/paymentRetry.js';
import BillingAnalytics, { FinancialSummary } from './billing/BillingAnalytics.jsx';
import { CreateInvoiceDialog, InvoiceDetailDialog, RecordPaymentDialog } from './billing/BillingDialogs.jsx';
import { Button, DateFields, Empty, Field, Identifier, InlineError, Loading, Pager, Panel, StatusBadge } from './billing/BillingUi.jsx';
import {
  PAYMENT_STATES, billingRequest, dateLabel, dateRangeError, inputClass, money, paymentAllowed,
  queryPath, useBillingRead, useDebouncedValue,
} from './billing/billingApi.js';

function InvoiceActions({ invoice, pending, storageError, onView, onRecord }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button variant="quiet" aria-label={'View invoice ' + invoice.invoiceNumber} onClick={() => onView(invoice._id)} className="px-2">
        View <ChevronRight size={15} aria-hidden="true" />
      </Button>
      <Button disabled={storageError || (!pending && !paymentAllowed(invoice))}
        aria-label={(pending ? 'Retry saved payment for ' : 'Record payment for ') + invoice.invoiceNumber}
        onClick={() => onRecord(invoice._id)} className="px-2">
        <Wallet size={15} aria-hidden="true" />{pending ? 'Retry saved payment' : 'Record payment'}
      </Button>
    </div>
  );
}

function InvoiceTable({ invoices, pending, storageError, onView, onRecord }) {
  const columns = ['Invoice / patient', 'Doctor / department', 'Issued (UTC)', 'Total', 'Paid', 'Outstanding', 'Status', 'Actions'];
  const amountFields = [
    ['Total', 'totalAmountPaise'], ['Paid', 'amountPaidPaise'], ['Outstanding', 'outstandingBalancePaise'],
  ];
  const cell = 'p-2 align-top';
  const actions = (invoice) => <InvoiceActions invoice={invoice} pending={pending[invoice._id]} storageError={storageError} onView={onView} onRecord={onRecord} />;
  return (
    <>
      <ul aria-label="Invoices" className="grid gap-2 @5xl:hidden">
        {invoices.map((invoice) => (
          <li key={invoice._id} className="min-w-0 space-y-2.5 rounded-xl border border-mf-border p-3 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-1.5">
              <div className="min-w-0 max-w-full flex-1 basis-36">
                <p className="font-semibold [overflow-wrap:anywhere]">{invoice.snapshot.patientName}</p>
                <Identifier label="Invoice number" value={invoice.invoiceNumber} />
              </div>
              <StatusBadge status={invoice.paymentStatus} />
            </div>
            <p className="text-xs text-mf-muted [overflow-wrap:anywhere]">{invoice.snapshot.doctorName} · {invoice.snapshot.departmentName}</p>
            <p className="text-xs text-mf-muted">Issued {dateLabel(invoice.issuedAt)} · UTC</p>
            <dl className="flex flex-wrap gap-x-3 gap-y-1 rounded-lg bg-mf-soft p-2">
              {amountFields.map(([name, key]) => (
                <div key={name} className="min-w-0 flex-1 basis-auto">
                  <dt className="text-xs text-mf-muted">{name}</dt>
                  <dd className="font-semibold tabular-nums [overflow-wrap:anywhere]">{money(invoice[key])}</dd>
                </div>
              ))}
            </dl>
            {actions(invoice)}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto @5xl:block" role="region" aria-label="Invoice table" tabIndex={0}>
        <table className="w-full text-left text-sm">
          <thead className="bg-mf-soft">
            <tr>{columns.map((heading) => <th key={heading} scope="col" className="whitespace-nowrap px-2 py-3 text-xs font-semibold text-mf-muted">{heading}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-mf-border">
            {invoices.map((invoice) => (
              <tr key={invoice._id} className="hover:bg-mf-soft">
                <td className={cell + ' w-1/5 min-w-36'}>
                  <div className="max-w-44">
                    <p className="font-semibold [overflow-wrap:anywhere]">{invoice.snapshot.patientName}</p>
                    <Identifier label="Invoice number" value={invoice.invoiceNumber} />
                  </div>
                </td>
                <td className={cell + ' min-w-30'}>
                  <p className="font-medium [overflow-wrap:anywhere]">{invoice.snapshot.doctorName}</p>
                  <p className="text-xs text-mf-muted [overflow-wrap:anywhere]">{invoice.snapshot.departmentName}</p>
                </td>
                <td className={cell + ' whitespace-nowrap'}>{dateLabel(invoice.issuedAt)}</td>
                {amountFields.map(([, key]) => (
                  <td key={key} className={cell + ' w-px whitespace-nowrap font-medium tabular-nums'}>{money(invoice[key])}</td>
                ))}
                <td className={cell + ' whitespace-nowrap'}><StatusBadge status={invoice.paymentStatus} /></td>
                <td className={cell + ' min-w-32'}>{actions(invoice)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const emptyDates = { from: '', to: '' };

function InvoiceDirectory({ request, revision, pending, storageError, onView, onRecord }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [draft, setDraft] = useState(emptyDates);
  const [dates, setDates] = useState(emptyDates);
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const query = useDebouncedValue(search.trim());
  const current = query === search.trim();
  const path = current ? queryPath('/invoices', { search: query, paymentStatus: status, ...dates, page, limit: 10 }) : null;
  const result = useBillingRead(request, path, revision + retry);
  const validation = dateRangeError(draft);
  const clear = () => { setSearch(''); setStatus(''); setDraft(emptyDates); setDates(emptyDates); setPage(1); };

  return (
    <Panel title="Invoice directory" description="Search by invoice number, patient, doctor or department.">
      <form className="mb-3 grid grid-cols-2 items-end gap-2 @2xl:flex @2xl:flex-wrap" onSubmit={(event) => {
        event.preventDefault();
        if (!validation) { setDates(draft); setPage(1); }
      }}>
        <Field label="Search invoices" className="col-span-2 @2xl:flex-[1_1_13rem]">
          <div className="relative"><Search size={17} aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 my-auto text-mf-muted" />
            <input className={inputClass + ' pl-9'} type="search" value={search} placeholder="Search invoice records" maxLength={100}
              onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
          </div>
        </Field>
        <Field label="Payment status">
          <select value={status} className={inputClass} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            {PAYMENT_STATES.map((state) => <option key={state}>{state}</option>)}
          </select>
        </Field>
        <DateFields {...draft} onChange={(key, value) => setDraft((previous) => ({ ...previous, [key]: value }))} />
        <Button type="submit" disabled={Boolean(validation) || (dates.from === draft.from && dates.to === draft.to)}>Apply dates</Button>
        {(search || status || draft.from || draft.to) && <Button variant="quiet" onClick={clear}>Clear filters</Button>}
      </form>
      {validation && <p role="alert" className="mb-3 text-sm text-mf-danger">{validation}</p>}
      {result.error && <InlineError onRetry={() => setRetry((value) => value + 1)}>{result.error.message}</InlineError>}
      {(!current || (result.loading && !result.value)) && <Loading label="Loading invoices" lines={5} />}
      {result.value && (
        <div className="space-y-2" aria-busy={result.loading}>
          {result.value.data.length
            ? <InvoiceTable invoices={result.value.data} pending={pending} storageError={storageError} onView={onView} onRecord={onRecord} />
            : <Empty>{result.value.pagination.total ? 'No invoices remain on this page.' : 'No invoices match this view.'}</Empty>}
          <Pager pagination={result.value.pagination} onPage={setPage} disabled={result.loading} label="Invoice directory" />
        </div>
      )}
    </Panel>
  );
}

function BillingWorkspace({ token, logout, adminId }) {
  const [{ pending, storageError }, setRetries] = useState(() => loadPaymentRetries(adminId));
  const reduced = useReducedMotion();
  const heading = useRef(null);
  const [tab, setTab] = useState('overview');
  const [dialog, setDialog] = useState(null);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState(null);

  const request = useCallback(async (path, options) => {
    try {
      return await billingRequest(token, path, options);
    } catch (error) {
      if (error.status === 401 && !options?.signal?.aborted) logout();
      throw error;
    }
  }, [logout, token]);
  const summary = useBillingRead(request, '/summary', revision);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  function remember(id, body, expected) {
    try {
      const saved = savePaymentRetry(adminId, id, body, expected);
      setRetries({ pending: saved, storageError: false });
    } catch (error) {
      setRetries((current) => {
        const recovered = loadPaymentRetries(adminId);
        return recovered.storageError ? { ...current, storageError: true } : recovered;
      });
      throw error;
    }
  }

  function checkStorage() {
    setRetries((current) => {
      const recovered = loadPaymentRetries(adminId);
      return recovered.storageError ? { ...current, storageError: true } : recovered;
    });
  }

  const refresh = () => setRevision((current) => current + 1);
  const view = (invoiceId) => setDialog({ type: 'details', invoiceId });
  const record = (invoiceId) => setDialog({ type: 'payment', invoiceId });
  const close = () => setDialog(null);

  function complete(message, invoiceId) {
    refresh();
    setNotice(message);
    view(invoiceId);
  }

  const dialogProps = { request, revision, fallback: heading, onClose: close, onRefresh: refresh };
  return (
    <div className="@container min-w-0">
      <motion.div className="space-y-5" initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduced ? 0 : 0.24 }}>
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid size-12 shrink-0 place-items-center rounded-2xl border border-mf-border bg-mf-accent-soft text-mf-accent">
              <Receipt size={23} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight @lg:text-3xl">Billing &amp; payments</h2>
              <p className="mt-1 text-sm leading-6 text-mf-muted">Track issued invoices, outstanding balances and payments received.</p>
            </div>
          </div>
          <Button variant="primary" onClick={() => setDialog({ type: 'create' })}><Plus size={17} aria-hidden="true" /> Create invoice</Button>
        </header>

        {storageError && <InlineError onRetry={checkStorage}>Saved payment data could not be read. New payments are paused in this tab. Check payment history and resolve any earlier submission before recording another payment.</InlineError>}
        {Object.entries(pending).length > 0 && !dialog && (
          <section aria-label="Payments awaiting confirmation" className="rounded-2xl border border-mf-border bg-mf-warn-soft p-3 text-sm text-mf-warn">
            <h3 className="font-semibold">Payments awaiting confirmation</h3>
            <p className="mt-1">Retry in this tab to check for a receipt. Check payment history before recording the same receipt elsewhere.</p>
            {storageError && <InlineError onRetry={checkStorage}>Saved payment data could not be read. New payments are paused in this tab. Check payment history and resolve any earlier submission before recording another payment.</InlineError>}
        {Object.entries(pending).map(([id, operation]) => (
              <div key={id} className="mt-1 flex flex-wrap items-center justify-between gap-2">
                <span>{money(operation.amountPaise)} by {operation.method} · Invoice ending {id.slice(-6)}</span>
                <Button onClick={() => record(id)}>Retry saved payment</Button>
              </div>
            ))}
          </section>
        )}

        <nav aria-label="Billing views" className="flex flex-wrap items-center justify-between gap-2 border-b border-mf-border pb-2">
          <div className="flex flex-wrap gap-1">
            {[
              ['overview', 'Overview', LayoutDashboard], ['invoices', 'Invoices', Receipt],
            ].map(([value, label, Icon]) => (
              <Button key={value} variant={tab === value ? 'quiet' : 'secondary'} aria-pressed={tab === value} onClick={() => setTab(value)}
                className={tab === value ? 'bg-mf-accent-soft' : 'border-transparent bg-transparent text-mf-muted'}>
                <Icon size={16} aria-hidden="true" />{label}
              </Button>
            ))}
          </div>
          <Button onClick={refresh} aria-label="Refresh billing data" title="Refresh billing data"><RefreshCw size={16} aria-hidden="true" /></Button>
        </nav>

        <div hidden={tab !== 'overview'} className="space-y-5">
          <FinancialSummary result={summary} onRetry={refresh} />
          <BillingAnalytics request={request} revision={revision} onView={view} />
        </div>
        <div hidden={tab !== 'invoices'}>
          <InvoiceDirectory request={request} revision={revision} pending={pending} storageError={storageError} onView={view} onRecord={record} />
        </div>
      </motion.div>

      <AnimatePresence mode="wait">
        {dialog?.type === 'create' && <CreateInvoiceDialog key="create" {...dialogProps} onComplete={complete} />}
        {dialog?.type === 'details' && <InvoiceDetailDialog key={'details-' + dialog.invoiceId} {...dialogProps} invoiceId={dialog.invoiceId} notice={notice}
          pending={pending[dialog.invoiceId]} storageError={storageError} onRecord={() => record(dialog.invoiceId)} />}
        {dialog?.type === 'payment' && <RecordPaymentDialog key={'payment-' + dialog.invoiceId} {...dialogProps} invoiceId={dialog.invoiceId}
          pending={pending[dialog.invoiceId]} storageError={storageError} onPending={remember} onComplete={complete} />}
      </AnimatePresence>

      <div className="pointer-events-none fixed inset-x-3 bottom-3 z-50 flex justify-end sm:inset-x-6 sm:bottom-6">
        <AnimatePresence>
          {notice && !dialog && (
            <motion.div key={notice} initial={reduced ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
              transition={{ duration: reduced ? 0 : 0.18 }}
              className="pointer-events-auto flex items-center gap-2 rounded-xl border border-mf-border bg-mf-surface p-3 text-sm text-mf-accent shadow-md">
              <CheckCircle2 size={18} aria-hidden="true" /> <p role="status">{notice}</p>
              <Button variant="quiet" onClick={() => setNotice(null)} aria-label="Dismiss notification" className="min-h-8 px-2"><X size={16} aria-hidden="true" /></Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

export default function BillingManagement() {
  const { token, user, logout } = useAuth();
  const adminId = user?.role === 'admin' ? user.id : undefined;
  return <BillingWorkspace key={adminId} token={token} logout={logout} adminId={adminId} />;
}
