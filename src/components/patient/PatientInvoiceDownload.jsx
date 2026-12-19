import { useEffect, useRef, useState } from 'react';
import { Download, LoaderCircle } from 'lucide-react';
import { downloadPatientInvoice, invoiceDownloadGate } from './patientInvoiceDetailApi.js';

export default function PatientInvoiceDownload({ token, invoice, onLogout, gate: sharedGate }) {
  const [ownGate] = useState(invoiceDownloadGate);
  const gate = sharedGate ?? ownGate;
  const controller = useRef(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  useEffect(() => () => controller.current?.abort(), []);
  const download = async () => {
    if (gate.busy) return;
    setBusy(true); setFeedback(null);
    const abort = new AbortController(); controller.current = abort;
    try {
      await gate.run(() => downloadPatientInvoice(token, invoice, abort.signal));
      if (!abort.signal.aborted) setFeedback({ message: 'Invoice PDF download started.' });
    } catch (error) {
      if (abort.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setFeedback({ error: true, message: error.message });
    } finally {
      controller.current = null; setBusy(false);
    }
  };
  return <div className="min-w-0 space-y-1"><button type="button" onClick={download} disabled={busy || gate.busy} aria-busy={busy}
    className="inline-flex items-center gap-2 rounded-xl border border-mf-accent-line bg-mf-accent-soft px-3 py-2 text-sm font-semibold text-mf-accent hover:bg-mf-soft disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-mf-accent">
    {busy ? <LoaderCircle size={16} aria-hidden="true" className="motion-safe:animate-spin" /> : <Download size={16} aria-hidden="true" />}
    {busy ? 'Preparing invoice…' : 'Download PDF'}</button>
    {feedback && <p role={feedback.error ? 'alert' : 'status'} className={'text-xs ' + (feedback.error ? 'text-mf-danger' : 'text-mf-muted')}>{feedback.message}</p>}</div>;
}
