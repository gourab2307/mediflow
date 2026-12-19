import { useRef, useState } from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { bookingPayload, createSubmissionGate, submitPatientBooking } from './patientBookingApi.js';
import { doctorFee } from './patientDoctorsApi.js';
import { formatPatientUtc } from './patientOverviewApi.js';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-6';

export default function PatientBookingConfirm({ confirmation, patientName, type, reason, onType, onReason,
  token, onBack, onConflict, onSuccess, onLogout, onNavigate, result }) {
  const gate = useRef(createSubmissionGate());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  let validation = null;
  try { bookingPayload(confirmation, type, reason); } catch (problem) { validation = problem.message; }
  const submit = async (event) => {
    event.preventDefault();
    if (gate.current.pending || result) return;
    let payload;
    try { payload = bookingPayload(confirmation, type, reason); } catch (problem) { setError(problem); return; }
    setSubmitting(true); setError(null);
    try {
      const appointment = await gate.current.run(() => submitPatientBooking(payload, token));
      if (appointment) onSuccess(appointment);
    } catch (problem) {
      if (problem.status === 401) { onLogout(); return; }
      if (problem.status === 409) { onConflict(problem.message); return; }
      setError(problem);
    } finally { setSubmitting(false); }
  };
  if (result) return <section className={panel} aria-label="Booking request received">
    <div className="flex items-center gap-3 text-mf-success"><CheckCircle2 size={28} aria-hidden="true" /><div><p className="text-xs font-bold uppercase tracking-wider">Request received</p><h3 className="text-xl font-bold">Appointment request submitted</h3></div></div>
    <p className="mt-4 text-sm text-mf-muted">Your appointment is <strong>Pending</strong> until the doctor confirms it. No payment has been collected.</p>
    <dl className="mt-5 grid gap-3 rounded-xl bg-mf-soft p-4 text-sm sm:grid-cols-2">
      <div><dt className="text-mf-muted">Doctor</dt><dd className="font-semibold">{result.doctor?.name}</dd></div>
      <div><dt className="text-mf-muted">Department</dt><dd className="font-semibold">{result.department?.name}</dd></div>
      <div><dt className="text-mf-muted">Date</dt><dd className="font-semibold">{formatPatientUtc(result.appointmentDate)}</dd></div>
      <div><dt className="text-mf-muted">Time</dt><dd className="font-semibold">{result.startTime}–{result.endTime} UTC</dd></div>
      <div><dt className="text-mf-muted">Type</dt><dd className="font-semibold">{result.type}</dd></div>
      <div><dt className="text-mf-muted">Status</dt><dd className="font-semibold">{result.status}</dd></div>
      <div className="sm:col-span-2"><dt className="text-mf-muted">Reason</dt><dd className="whitespace-pre-wrap font-semibold">{result.reason}</dd></div>
    </dl>
    <div className="mt-5 flex flex-wrap gap-3"><button type="button" onClick={() => onNavigate('My Appointments')} className="rounded-xl bg-mf-accent px-4 py-2.5 text-sm font-semibold text-mf-on-accent focus-visible:outline-2 focus-visible:outline-mf-accent">My Appointments</button>
      <button type="button" onClick={() => onNavigate('Overview')} className="rounded-xl border border-mf-border px-4 py-2.5 text-sm font-semibold hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent">Overview</button></div>
  </section>;
  return <form onSubmit={submit} className="space-y-5" aria-label="Confirm appointment request">
    <section className={panel}><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Review booking request</p><h3 className="mt-2 text-xl font-bold">Confirm details</h3>
      <p className="mt-2 text-sm text-mf-muted">Submitting sends a request to the doctor. The appointment remains Pending until confirmed. Payment is separate.</p>
      <dl className="mt-5 grid gap-4 rounded-xl bg-mf-soft p-4 text-sm sm:grid-cols-2">
        <div><dt className="text-mf-muted">Doctor</dt><dd className="font-semibold">{confirmation.doctor.name}</dd><dd className="text-xs text-mf-muted">{confirmation.doctor.specialization}</dd></div>
        <div><dt className="text-mf-muted">Patient</dt><dd className="font-semibold">{patientName || 'Patient'}</dd></div>
        <div><dt className="text-mf-muted">Department</dt><dd className="font-semibold">{confirmation.doctor.department.name}</dd></div>
        <div><dt className="text-mf-muted">Date</dt><dd className="font-semibold">{formatPatientUtc(confirmation.date)}</dd></div>
        <div><dt className="text-mf-muted">Time</dt><dd className="font-semibold">{confirmation.slot.startTime}–{confirmation.slot.endTime} UTC</dd></div>
        <div><dt className="text-mf-muted">Consultation duration</dt><dd className="font-semibold">{confirmation.slotDurationMinutes} minutes</dd></div>
        <div><dt className="text-mf-muted">Listed consultation fee</dt><dd className="font-semibold">{doctorFee(confirmation.doctor.consultationFee)}</dd></div>
      </dl>
    </section>
    <section className={panel}><h4 className="font-bold">Visit details</h4><div className="mt-4 grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-semibold">Appointment type<select value={type} onChange={(event) => onType(event.target.value)} disabled={submitting} className="mt-1 w-full rounded-xl border border-mf-border bg-mf-surface px-3 py-2.5 text-mf-text focus-visible:outline-2 focus-visible:outline-mf-accent"><option value="In-Person">In-Person</option><option value="Teleconsultation">Teleconsultation</option></select></label>
      <label className="text-sm font-semibold sm:col-span-2">Reason for visit<textarea value={reason} onChange={(event) => onReason(event.target.value)} maxLength={500} required rows={4} disabled={submitting} placeholder="Briefly describe why you need this appointment" className="mt-1 w-full rounded-xl border border-mf-border bg-mf-surface px-3 py-2.5 text-mf-text focus-visible:outline-2 focus-visible:outline-mf-accent" /><span className="mt-1 block text-xs font-normal text-mf-muted">{reason.length}/500 characters</span></label>
      </div>
      {validation && reason.length > 0 && <p role="alert" className="mt-3 text-sm text-mf-danger">{validation}</p>}
      {error && <div role="alert" className="mt-4 rounded-xl bg-mf-danger-soft p-4 text-sm text-mf-danger"><p>{error.message}</p>{error.uncertain && <button type="button" onClick={() => onNavigate('My Appointments')} className="mt-2 font-semibold underline">Verify in My Appointments <ArrowRight size={14} className="inline" aria-hidden="true" /></button>}</div>}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3"><button type="button" disabled={submitting} onClick={onBack} className="rounded-xl border border-mf-border px-4 py-2.5 text-sm font-semibold hover:bg-mf-soft disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent">Back to date and time</button>
        <button type="submit" disabled={submitting || Boolean(validation)} className="rounded-xl bg-mf-accent px-4 py-2.5 text-sm font-semibold text-mf-on-accent disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent">{submitting ? 'Submitting request…' : 'Submit booking request'}</button></div>
    </section>
  </form>;
}
