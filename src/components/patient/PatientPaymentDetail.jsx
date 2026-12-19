import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { formatPatientPaise } from './patientBillingApi.js';
import { formatPaymentUtc, patientPaymentDetailRequest } from './patientPaymentsApi.js';
import PatientReceiptDownload from './PatientReceiptDownload.jsx';

export default function PatientPaymentDetail({ id, token, onClose, onLogout, onInvoice, returnFocusRef, fallbackFocusRef, downloadGate }) {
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
    patientPaymentDetailRequest(id, token, controller.signal).then((data) => {
      if (!controller.signal.aborted) setResult({ revision, data, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setResult({ revision, data: null, error });
    });
    return () => controller.abort();
  }, [id, token, revision, onLogout]);
  const settled = result?.revision === revision;
  const data = settled ? result.data : null;
  const error = settled ? result.error : null;
  return <dialog ref={dialog} aria-labelledby="patient-payment-title" onCancel={(event) => { event.preventDefault(); onClose(); }}
    className="m-auto w-[min(94vw,44rem)] max-h-[88vh] overflow-y-auto rounded-3xl border border-mf-border bg-mf-surface p-5 text-mf-text shadow-xl backdrop:bg-mf-overlay sm:p-7">
    <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Recorded payment</p>
      <h2 ref={heading} tabIndex={-1} id="patient-payment-title" className="mt-1 break-all text-xl font-bold outline-none">{data?.receiptNumber ?? 'Payment details'}</h2></div>
      <button type="button" onClick={onClose} aria-label="Close payment" className="rounded-xl p-2 hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><X size={20} aria-hidden="true" /></button></div>
    {!settled && <p role="status" className="mt-6 text-sm text-mf-muted">Loading payment…</p>}
    {error && <div role="alert" className="mt-6 rounded-xl bg-mf-danger-soft p-4 text-sm text-mf-danger"><p>{error.message}</p><button type="button" onClick={() => setRevision((value) => value + 1)} className="mt-2 font-semibold underline">Retry details</button></div>}
    {data && <div className="mt-6 space-y-5"><dl className="grid gap-4 rounded-xl bg-mf-soft p-4 text-sm sm:grid-cols-2">
      <div><dt className="text-xs text-mf-muted">Amount paid</dt><dd className="mt-1 text-xl font-bold tabular-nums">{formatPatientPaise(data.amountPaise)}</dd></div>
      <div><dt className="text-xs text-mf-muted">Payment method</dt><dd className="mt-1 font-semibold">{data.method}</dd></div>
      <div><dt className="text-xs text-mf-muted">Recorded on</dt><dd className="mt-1 font-semibold">{formatPaymentUtc(data.paymentDate)}</dd></div>
      <div><dt className="text-xs text-mf-muted">Linked invoice</dt><dd className="mt-1 break-all font-semibold">{data.invoice.invoiceNumber}</dd></div></dl>
      <div className="flex flex-wrap items-start gap-2"><button type="button" onClick={() => onInvoice(data.invoice.id, data.invoice.invoiceNumber)} className="rounded-xl border border-mf-border px-3 py-2 text-sm font-semibold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent">View linked invoice</button>
        <PatientReceiptDownload token={token} payment={data} onLogout={onLogout} gate={downloadGate} /></div>
      <p className="border-t border-mf-border pt-4 text-xs text-mf-muted">This receipt reflects a recorded payment. Historical receipts remain available even if an invoice is later voided.</p>
    </div>}
  </dialog>;
}
