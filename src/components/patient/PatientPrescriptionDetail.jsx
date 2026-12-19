import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { formatPatientUtc } from './patientOverviewApi.js';
import { patientPrescriptionDetailRequest } from './patientPrescriptionsApi.js';
import PatientPrescriptionDownload from './PatientPrescriptionDownload.jsx';

export default function PatientPrescriptionDetail({ id, token, onClose, onLogout, returnFocusRef, fallbackFocusRef }) {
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
    patientPrescriptionDetailRequest(id, token, controller.signal).then((data) => {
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
  return <dialog ref={dialog} aria-labelledby="patient-prescription-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    className="m-auto w-[min(94vw,48rem)] max-h-[88vh] overflow-y-auto rounded-3xl border border-mf-border bg-mf-surface p-5 text-mf-text shadow-xl backdrop:bg-mf-overlay sm:p-7">
    <div className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Released prescription</p>
      <h2 ref={heading} tabIndex={-1} id="patient-prescription-title" className="mt-1 text-xl font-bold outline-none">Prescription details</h2></div>
      <button type="button" onClick={onClose} aria-label="Close prescription" className="rounded-xl p-2 hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><X size={20} aria-hidden="true" /></button></div>
    {!settled && <p role="status" className="mt-6 text-sm text-mf-muted">Loading prescription…</p>}
    {error && <div role="alert" className="mt-6 rounded-xl bg-mf-danger-soft p-4 text-sm text-mf-danger"><p>{error.message}</p><button type="button" onClick={() => setRevision((value) => value + 1)} className="mt-2 font-semibold underline">Retry details</button></div>}
    {data && <div className="mt-6 space-y-5 text-sm"><div className="grid gap-3 rounded-xl bg-mf-soft p-4 sm:grid-cols-2"><div><p className="text-mf-muted">Doctor</p><p className="mt-1 font-semibold">{data.doctor?.name || 'Doctor unavailable'}</p><p className="text-xs text-mf-muted">{data.doctor?.specialization}</p></div>
      <div><p className="text-mf-muted">Department</p><p className="mt-1 font-semibold">{data.department?.name || 'Department unavailable'}</p></div>
      <div><p className="text-mf-muted">Consultation date</p><p className="mt-1 font-semibold">{formatPatientUtc(data.consultationDate)}</p></div>
      <div><p className="text-mf-muted">Released on</p><p className="mt-1 font-semibold">{new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(data.releasedAt))} UTC</p></div></div>
      <section aria-label="Released medicines"><h3 className="font-bold">Medicines ({data.prescriptions.length})</h3><ol className="mt-3 space-y-3">{data.prescriptions.map((item, index) => <li key={index} className="rounded-xl border border-mf-border p-4">
        <p className="font-bold [overflow-wrap:anywhere]">{index + 1}. {item.medicineName}</p><dl className="mt-2 grid gap-2 sm:grid-cols-2">{[['Dosage', item.dosage], ['Frequency', item.frequency], ['Duration', item.duration], ['Route', item.route], ['Instructions', item.instructions]]
          .filter(([, value]) => value).map(([label, value]) => <div key={label}><dt className="text-xs text-mf-muted">{label}</dt><dd className="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</dd></div>)}</dl></li>)}</ol></section>
      <div><h3 className="font-bold">Follow-up date</h3><p className="mt-2 text-mf-muted">{data.followUpDate ? formatPatientUtc(data.followUpDate) : 'No follow-up date recorded.'}</p></div>
      <PatientPrescriptionDownload token={token} recordId={data.id} onLogout={onLogout} />
      <p className="border-t border-mf-border pt-4 text-xs text-mf-muted">This prescription comes from an explicitly released medical record. Private clinical notes are not included.</p>
    </div>}
  </dialog>;
}
