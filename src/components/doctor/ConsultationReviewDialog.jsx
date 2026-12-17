import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { Button } from '../billing/BillingUi.jsx';

const day = (value) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium' }).format(new Date(value));
const fields = [['Symptoms', 'symptoms'], ['Clinical observations', 'clinicalObservations'],
  ['Diagnosis', 'diagnosis'], ['Clinical notes', 'clinicalNotes'],
  ['Treatment recommendations', 'treatmentRecommendations']];

export default function ConsultationReviewDialog({ appointment, form, revision, busy, error, uncertain, onClose, onFinalize, onVerify }) {
  const dialog = useRef(null);
  const heading = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement;
    node.showModal();
    heading.current.focus();
    return () => { node.close(); if (previous?.isConnected) previous.focus(); };
  }, []);
  return <dialog ref={dialog} aria-labelledby="consultation-review-title"
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
    className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-3xl overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl border border-mf-border bg-mf-surface p-0 text-mf-text shadow-xl backdrop:bg-mf-overlay">
    <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-mf-border bg-mf-surface p-4 sm:px-6">
      <div><p className="text-xs font-bold uppercase tracking-wider text-mf-accent">Final review</p>
        <h2 id="consultation-review-title" ref={heading} tabIndex={-1} className="mt-1 text-xl font-bold">Finalize consultation?</h2></div>
      <button type="button" onClick={onClose} disabled={busy} aria-label="Close finalization review"
        className="rounded-xl p-2 hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><X size={20} aria-hidden="true" /></button></div>
    <div className="space-y-4 p-4 sm:p-6">
      <p className="rounded-xl bg-mf-warn-soft p-3 text-sm text-mf-warn">Finalization completes the appointment and makes this clinical record read-only. Review every field before continuing.</p>
      <div className="grid gap-2 text-sm sm:grid-cols-2"><p><strong>Patient:</strong> {appointment.patient?.name ?? 'Unavailable'}</p>
        <p><strong>Demographics:</strong> {appointment.patient ? `${appointment.patient.age} years · ${appointment.patient.gender}` : 'Unavailable'}</p>
        <p><strong>Appointment:</strong> {day(appointment.appointmentDate)} UTC · {appointment.startTime}–{appointment.endTime} UTC</p>
        <p><strong>Department:</strong> {appointment.department?.name ?? 'Unavailable'}</p></div>
      <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]"><strong>Reason for visit:</strong> {appointment.reason || 'Not recorded'}</p>
      <p className="text-xs text-mf-muted">Saved draft revision {revision}</p>
      <div className="space-y-3 border-t border-mf-border pt-4">{fields.map(([label, key]) => <div key={key}>
        <h3 className="text-xs font-semibold text-mf-muted">{label}</h3><p className="mt-1 whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{form[key] || 'Not recorded'}</p>
      </div>)}</div>
      <section aria-label="Prescriptions in final review" className="border-t border-mf-border pt-4"><h3 className="text-sm font-semibold">Prescriptions ({form.prescriptions.length})</h3>
        {form.prescriptions.length ? <ol className="mt-2 space-y-2">{form.prescriptions.map((item, index) => <li key={index} className="rounded-xl bg-mf-soft p-3 text-sm">
          <p className="font-semibold [overflow-wrap:anywhere]">{index + 1}. {item.medicineName}</p>
          {[['Dosage', item.dosage], ['Frequency', item.frequency], ['Duration', item.duration], ['Route', item.route], ['Instructions', item.instructions]]
            .filter(([, value]) => value).map(([label, value]) => <p key={label} className="mt-1 [overflow-wrap:anywhere]"><span className="font-medium">{label}:</span> {value}</p>)}
        </li>)}</ol> : <p className="mt-2 text-sm text-mf-muted">No prescriptions recorded.</p>}</section>
      <p className="text-sm"><strong>Follow-up:</strong> {form.followUpDate ? `${day(form.followUpDate + 'T00:00:00Z')} UTC` : 'Not scheduled'}</p>
      {error && <p role="alert" className="rounded-xl bg-mf-danger-soft p-3 text-sm text-mf-danger">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2 border-t border-mf-border pt-4">
        <Button variant="quiet" disabled={busy} onClick={onClose}>Return to draft</Button>
        {uncertain && <Button disabled={busy} onClick={onVerify}>Verify saved status</Button>}
        <Button variant="primary" disabled={busy || uncertain} onClick={onFinalize}>{busy ? 'Checking…' : 'Finalize saved draft'}</Button>
      </div>
    </div>
  </dialog>;
}
