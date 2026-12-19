import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { formatPatientUtc } from './patientOverviewApi.js';
import { formatPatientPaise, invoiceStatusLabel } from './patientBillingApi.js';
import { patientInvoiceDetailRequest } from './patientInvoiceDetailApi.js';
import PatientInvoiceDownload from './PatientInvoiceDownload.jsx';

const money = (value) => formatPatientPaise(value) ?? 'Unavailable';
export default function PatientInvoiceDetail({ invoiceId, token, onClose, onLogout, returnFocusRef, fallbackFocusRef, downloadGate }) {
  const dialog = useRef(null);
  const heading = useRef(null);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    const node = dialog.current;
    const previous = returnFocusRef.current;
    const fallback = fallbackFocusRef.current;
    node.showModal(); heading.current?.focus();
    return () => { node.close(); if (previous?.isConnected) previous.focus(); else if (fallback?.isConnected) fallback.focus(); };
  }, [returnFocusRef, fallbackFocusRef]);
  useEffect(() => {
    const controller = new AbortController();
    patientInvoiceDetailRequest(invoiceId, token, controller.signal).then((data) => {
      if (!controller.signal.aborted) setResult({ revision, data, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setResult({ revision, data: null, error });
    });
    return () => controller.abort();
  }, [invoiceId, token, revision, onLogout]);
  const settled = result?.revision === revision;
  const data = settled ? result.data : null;
  const error = settled ? result.error : null;
  return <dialog ref={dialog} aria-labelledby="patient-invoice-title" onCancel={(event) => { event.preventDefault(); onClose(); }}
    className="m-auto w-[min(94vw,52rem)] max-h-[88vh] overflow-y-auto rounded-3xl border border-mf-border bg-mf-surface p-5 text-mf-text shadow-xl backdrop:bg-mf-overlay sm:p-7">
    <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Invoice details</p>
      <h2 ref={heading} tabIndex={-1} id="patient-invoice-title" className="mt-1 break-all text-xl font-bold outline-none">{data?.invoiceNumber ?? 'Invoice'}</h2></div>
      <button type="button" onClick={onClose} aria-label="Close invoice" className="rounded-xl p-2 hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><X size={20} aria-hidden="true" /></button></div>
    {!settled && <p role="status" className="mt-6 text-sm text-mf-muted">Loading invoice…</p>}
    {error && <div role="alert" className="mt-6 rounded-xl bg-mf-danger-soft p-4 text-sm text-mf-danger"><p>{error.message}</p><button type="button" onClick={() => setRevision((value) => value + 1)} className="mt-2 font-semibold underline">Retry details</button></div>}
    {data && <div className="mt-6 space-y-5 text-sm"><div className="flex flex-wrap justify-between gap-3 rounded-xl bg-mf-accent-soft p-4"><div><p className="text-xs text-mf-muted">Payment status</p><p className="mt-1 font-bold text-mf-accent">{invoiceStatusLabel(data)}</p></div><div><p className="text-xs text-mf-muted">Issued</p><p className="mt-1 font-semibold">{formatPatientUtc(data.issuedAt)}</p></div></div>
      <dl className="grid gap-3 rounded-xl bg-mf-soft p-4 sm:grid-cols-2"><div><dt className="text-xs text-mf-muted">Patient at issue</dt><dd className="mt-1 font-semibold [overflow-wrap:anywhere]">{data.snapshot.patientName || 'Not recorded'}</dd></div>
        <div><dt className="text-xs text-mf-muted">Doctor at issue</dt><dd className="mt-1 font-semibold [overflow-wrap:anywhere]">{data.snapshot.doctorName || 'Not recorded'}</dd></div>
        <div><dt className="text-xs text-mf-muted">Department at issue</dt><dd className="mt-1 font-semibold [overflow-wrap:anywhere]">{data.snapshot.departmentName || 'Not recorded'}</dd></div>
        <div><dt className="text-xs text-mf-muted">Consultation date</dt><dd className="mt-1 font-semibold">{data.snapshot.appointmentDate ? formatPatientUtc(data.snapshot.appointmentDate) : 'Not recorded'}</dd></div></dl>
      <section aria-label="Itemized charges"><h3 className="font-bold">Itemized charges</h3>{data.lineItems.length ? <ul className="mt-3 divide-y divide-mf-border rounded-xl border border-mf-border px-4">{data.lineItems.map((item, index) => <li key={index} className="flex flex-wrap justify-between gap-3 py-3"><div className="min-w-0"><p className="font-semibold [overflow-wrap:anywhere]">{item.description}</p><p className="text-xs text-mf-muted">{item.type}</p></div><span className="shrink-0 font-semibold tabular-nums">{money(item.amountPaise)}</span></li>)}</ul>
        : <p className="mt-2 text-mf-muted">No itemized charges were recorded.</p>}</section>
      <dl className="grid gap-3 rounded-xl border border-mf-border p-4 sm:grid-cols-3">{[['Total', data.totalAmountPaise], ['Payments recorded', data.amountPaidPaise], [data.status === 'Void' ? 'Collectible balance' : 'Outstanding', data.outstandingBalancePaise]].map(([label, value]) => <div key={label}><dt className="text-xs text-mf-muted">{label}</dt><dd className="mt-1 font-bold tabular-nums">{money(value)}</dd></div>)}</dl>
      {data.status === 'Void' && <p className="text-xs text-mf-muted">This invoice is void. Historical payments remain recorded; its collectible balance is zero.</p>}
      <PatientInvoiceDownload token={token} invoice={data} onLogout={onLogout} gate={downloadGate} />
      <p className="border-t border-mf-border pt-4 text-xs text-mf-muted">This view uses recorded invoice snapshots. Issuer details appear in the PDF when available from the billing record.</p>
    </div>}
  </dialog>;
}
