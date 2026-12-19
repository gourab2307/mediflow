import { useEffect, useRef, useState } from 'react';
import { Download, LoaderCircle } from 'lucide-react';
import { downloadPatientPrescription, prescriptionDownloadGate } from './patientPrescriptionsApi.js';

export default function PatientPrescriptionDownload({ token, recordId, onLogout, className = '' }) {
  const gate = useRef(prescriptionDownloadGate());
  const controller = useRef(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  useEffect(() => () => controller.current?.abort(), []);
  const download = async () => {
    if (gate.current.busy) return;
    setBusy(true); setFeedback(null);
    const abort = new AbortController(); controller.current = abort;
    try {
      await gate.current.run(() => downloadPatientPrescription(token, recordId, abort.signal));
      if (!abort.signal.aborted) setFeedback({ message: 'Prescription PDF download started.' });
    } catch (error) {
      if (abort.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setFeedback({ error: true, message: error.message });
    } finally {
      controller.current = null; setBusy(false);
    }
  };
  return <div className={'min-w-0 space-y-1 ' + className}>
    <button type="button" onClick={download} disabled={busy} aria-busy={busy}
      className="inline-flex items-center gap-2 rounded-xl border border-mf-accent-line bg-mf-accent-soft px-3 py-2 text-sm font-semibold text-mf-accent hover:bg-mf-soft disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-mf-accent">
      {busy ? <LoaderCircle size={16} aria-hidden="true" className="motion-safe:animate-spin" /> : <Download size={16} aria-hidden="true" />}
      {busy ? 'Preparing prescription…' : 'Download Prescription'}
    </button>
    {feedback && <p role={feedback.error ? 'alert' : 'status'} className={'text-xs ' + (feedback.error ? 'text-mf-danger' : 'text-mf-muted')}>{feedback.message}</p>}
  </div>;
}
