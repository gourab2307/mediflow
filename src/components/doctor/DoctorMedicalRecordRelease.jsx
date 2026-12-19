import { useEffect, useRef, useState } from 'react';
import { FileHeart, RefreshCw, X } from 'lucide-react';
import { doctorReleaseRead, doctorReleaseSubmit, releaseGate } from './doctorMedicalRecordReleaseApi.js';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-4 shadow-sm sm:p-6';
const stamp = (value) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) + ' UTC';
const day = (value) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium' }).format(new Date(value)) + ' UTC';

export default function DoctorMedicalRecordRelease({ appointmentId, token, onLogout }) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [mutationError, setMutationError] = useState('');
  const [verificationRequired, setVerificationRequired] = useState(false);
  const [notice, setNotice] = useState('');
  const gate = useRef(releaseGate());
  const dialog = useRef(null);
  const trigger = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    doctorReleaseRead(appointmentId, token, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      setResult({ revision, data, error: null });
      setVerificationRequired(false);
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setResult({ revision, data: null, error });
    });
    return () => controller.abort();
  }, [appointmentId, token, revision, onLogout]);
  useEffect(() => {
    if (!confirming) return;
    const node = dialog.current;
    const previous = trigger.current;
    node.showModal();
    return () => { node.close(); if (previous?.isConnected) previous.focus(); };
  }, [confirming]);
  const refresh = () => setRevision((value) => value + 1);
  const settled = result?.revision === revision;
  const data = settled ? result.data : null;
  const error = settled ? result.error : null;
  const submit = async () => {
    if (gate.current.busy || verificationRequired || data?.released) return;
    setSubmitting(true); setMutationError('');
    try {
      const released = await gate.current.run(() => doctorReleaseSubmit(appointmentId, token));
      if (!released) return;
      setResult({ revision, data: released, error: null });
      setConfirming(false);
      setNotice('Medical record released to the patient.');
    } catch (problem) {
      if (problem.status === 401) { onLogout(); return; }
      setConfirming(false);
      setMutationError(problem.message);
      if (problem.uncertain || problem.status === 409) {
        setVerificationRequired(true);
        refresh();
      }
    } finally { setSubmitting(false); }
  };
  return <section aria-label="Medical record release" className={panel}>
    <div className="flex flex-wrap items-start justify-between gap-3"><div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><FileHeart size={20} aria-hidden="true" /></span>
      <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Patient-facing record</p><h3 className="mt-1 text-lg font-bold">Medical record release</h3>
        <p className="mt-1 text-sm text-mf-muted">Finalization does not share this record. Release requires your explicit confirmation.</p></div></div>
      <button type="button" onClick={refresh} disabled={!settled || submitting} aria-label="Refresh release status" className="rounded-xl border border-mf-border px-3 py-2 text-sm font-semibold hover:bg-mf-soft disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent"><RefreshCw size={16} aria-hidden="true" /></button></div>
    {!settled && <p role="status" className="mt-5 rounded-xl bg-mf-soft p-4 text-sm text-mf-muted">Loading release status and patient-facing preview…</p>}
    {error && <div role="alert" className="mt-5 rounded-xl bg-mf-danger-soft p-4 text-sm text-mf-danger"><p>{error.message}</p><button type="button" onClick={refresh} className="mt-2 font-semibold underline">Retry status</button></div>}
    {mutationError && <p role="alert" className="mt-5 rounded-xl bg-mf-warn-soft p-4 text-sm text-mf-warn">{mutationError}{verificationRequired ? ' Release is blocked until current server status is verified.' : ''}</p>}
    {notice && <p role="status" className="mt-5 rounded-xl bg-mf-success-soft p-4 text-sm text-mf-success">{notice}</p>}
    {data && <div className="mt-5 space-y-5"><div className="flex flex-wrap items-center gap-3"><span className={'rounded-full px-3 py-1 text-xs font-bold ' + (data.released ? 'bg-mf-success-soft text-mf-success' : 'bg-mf-warn-soft text-mf-warn')}>{data.released ? 'Released' : 'Not released'}</span>
      {data.releasedAt && <span className="text-xs text-mf-muted">Released {stamp(data.releasedAt)}</span>}</div>
      <div className="rounded-xl border border-mf-accent-line bg-mf-accent-soft p-4"><h4 className="text-sm font-bold">Patient-facing preview</h4>
        <p className="mt-1 text-xs text-mf-muted">Only these fields are shared with the patient. Clinical notes, observations and symptoms remain private.</p>
        <dl className="mt-4 space-y-3 text-sm"><div><dt className="font-semibold">Diagnosis</dt><dd className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{data.preview.diagnosis}</dd></div>
          <div><dt className="font-semibold">Treatment recommendations</dt><dd className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{data.preview.treatmentRecommendations || 'None recorded'}</dd></div>
          <div><dt className="font-semibold">Follow-up date</dt><dd className="mt-1">{data.preview.followUpDate ? day(data.preview.followUpDate) : 'None recorded'}</dd></div></dl>
        <div className="mt-4"><h5 className="text-sm font-semibold">Prescriptions ({data.preview.prescriptions.length})</h5>
          {data.preview.prescriptions.length ? <ol className="mt-2 space-y-2">{data.preview.prescriptions.map((item, index) => <li key={index} className="rounded-lg bg-mf-surface p-3 text-sm">
            <p className="font-semibold [overflow-wrap:anywhere]">{index + 1}. {item.medicineName}</p>
            {[['Dosage', item.dosage], ['Frequency', item.frequency], ['Duration', item.duration], ['Route', item.route], ['Instructions', item.instructions]]
              .filter(([, value]) => value).map(([label, value]) => <p key={label} className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]"><strong>{label}:</strong> {value}</p>)}</li>)}</ol>
            : <p className="mt-2 text-sm text-mf-muted">No prescriptions recorded.</p>}</div></div>
      {data.released ? <p className="text-xs text-mf-muted">This is an immutable, single release. Corrections require a separate future amendment workflow.</p>
        : <div><p className="text-xs text-mf-muted">A release creates one immutable patient-facing snapshot. It cannot be edited or replaced through this workflow.</p>
          <button type="button" disabled={verificationRequired || submitting} onClick={(event) => { trigger.current = event.currentTarget; setConfirming(true); }}
            className="mt-3 rounded-xl bg-mf-accent px-4 py-2.5 text-sm font-semibold text-mf-on-accent disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent">Review and release to patient</button></div>}</div>}
    {confirming && <dialog ref={dialog} aria-labelledby="medical-record-release-title" onCancel={(event) => { event.preventDefault(); if (!submitting) setConfirming(false); }}
      className="m-auto w-[min(92vw,34rem)] max-h-[85vh] overflow-y-auto rounded-2xl border border-mf-border bg-mf-surface p-5 text-mf-text shadow-xl backdrop:bg-mf-overlay sm:p-6">
      <div className="flex items-start justify-between gap-3"><h3 id="medical-record-release-title" className="text-xl font-bold">Release medical record?</h3><button type="button" disabled={submitting} onClick={() => setConfirming(false)} aria-label="Close release confirmation" className="rounded-lg p-2 hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><X size={18} aria-hidden="true" /></button></div>
      <p className="mt-4 text-sm text-mf-muted">The diagnosis, treatment recommendations, prescriptions and follow-up date shown above will become visible to the patient. Clinical notes, observations and symptoms remain private.</p>
      <p className="mt-3 rounded-xl bg-mf-warn-soft p-3 text-sm text-mf-warn">This creates one immutable release. This workflow cannot amend or withdraw it.</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" disabled={submitting} onClick={() => setConfirming(false)} className="rounded-xl border border-mf-border px-4 py-2 text-sm font-semibold disabled:opacity-50">Keep private</button>
        <button type="button" disabled={submitting} onClick={submit} className="rounded-xl bg-mf-accent px-4 py-2 text-sm font-semibold text-mf-on-accent disabled:opacity-50">{submitting ? 'Releasing…' : 'Confirm release'}</button></div></dialog>}
  </section>;
}
