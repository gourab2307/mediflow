import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { formatPatientUtc } from './patientOverviewApi.js';
import { appointmentStatusTone } from './patientAppointmentsApi.js';
import { appointmentDuration, canCancelAppointment, cancellationGate, cancellationPayload,
  cancelPatientAppointment, patientAppointmentDetailRequest } from './patientAppointmentDetailApi.js';

const panel = 'rounded-xl border border-mf-border bg-mf-soft p-3';

function StatusProgress({ status }) {
  const sequence = ['Pending', 'Confirmed', 'Completed'];
  const active = sequence.indexOf(status);
  return <div aria-label={'Appointment status: ' + status}>
    <p className="text-xs font-bold uppercase tracking-wide text-mf-muted">Current progress</p>
    <ol className="mt-3 grid grid-cols-3 gap-2 text-xs">{sequence.map((step, index) => <li key={step}
      className={'rounded-lg px-2 py-2 text-center font-semibold ' + (active >= index ? 'bg-mf-accent-soft text-mf-accent' : 'bg-mf-soft text-mf-muted')}>{step}</li>)}</ol>
    {(status === 'Cancelled' || status === 'Rejected') && <p className="mt-3 text-sm text-mf-muted">This appointment was {status.toLowerCase()} and will not proceed.</p>}
  </div>;
}

export default function PatientAppointmentDetail({ id, token, onClose, onChanged, onLogout, returnFocusRef, fallbackFocusRef }) {
  const dialog = useRef(null);
  const heading = useRef(null);
  const reader = useRef(null);
  const gate = useRef(cancellationGate());
  const mounted = useRef(true);
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [mutationError, setMutationError] = useState(null);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [notice, setNotice] = useState('');
  const loadDetail = useCallback(async (refreshParent = false) => {
    reader.current?.abort();
    const controller = new AbortController();
    reader.current = controller;
    setLoading(true); setDetailError(null);
    try {
      const value = await patientAppointmentDetailRequest(id, token, controller.signal);
      if (controller.signal.aborted || !mounted.current) return;
      setDetail(value); setNeedsVerification(false); setLoading(false);
      if (refreshParent) onChanged();
    } catch (error) {
      if (controller.signal.aborted || !mounted.current) return;
      if (error.status === 401) { onLogout(); return; }
      setDetailError(error); setLoading(false);
    }
  }, [id, token, onChanged, onLogout]);
  useEffect(() => {
    mounted.current = true;
    const node = dialog.current;
    const returnFocus = returnFocusRef.current;
    const fallbackFocus = fallbackFocusRef.current;
    node.showModal(); heading.current?.focus();
    return () => { mounted.current = false; reader.current?.abort(); node.close();
      if (returnFocus?.isConnected) returnFocus.focus();
      else if (fallbackFocus?.isConnected) fallbackFocus.focus(); };
  }, [returnFocusRef, fallbackFocusRef]);
  useEffect(() => {
    const controller = new AbortController();
    reader.current = controller;
    patientAppointmentDetailRequest(id, token, controller.signal).then((value) => {
      if (!controller.signal.aborted && mounted.current) { setDetail(value); setLoading(false); }
    }).catch((error) => {
      if (controller.signal.aborted || !mounted.current) return;
      if (error.status === 401) { onLogout(); return; }
      setDetailError(error); setLoading(false);
    });
    return () => controller.abort();
  }, [id, token, onLogout]);
  const close = () => { if (gate.current.pending) return; onClose(); };
  const cancel = async () => {
    if (gate.current.pending || needsVerification || !canCancelAppointment(detail?.status)) return;
    try { cancellationPayload(reason); } catch (error) { setMutationError(error); return; }
    setSubmitting(true); setMutationError(null);
    try {
      const updated = await gate.current.run(() => cancelPatientAppointment(id, reason, token));
      if (!updated || !mounted.current) return;
      setDetail(updated); setConfirming(false); setReason(''); setNotice('Appointment cancelled.');
      onChanged();
      await loadDetail();
    } catch (error) {
      if (!mounted.current) return;
      if (error.status === 401) { onLogout(); return; }
      setMutationError(error);
      if (error.status === 409 || error.uncertain) {
        setNeedsVerification(true);
        await loadDetail(true);
      }
    } finally { if (mounted.current) setSubmitting(false); }
  };
  const duration = detail ? appointmentDuration(detail.startTime, detail.endTime) : null;
  return <dialog ref={dialog} aria-labelledby="patient-appointment-title"
    onCancel={(event) => { event.preventDefault(); close(); }}
    className="m-auto w-[min(94vw,42rem)] max-h-[88vh] overflow-y-auto rounded-3xl border border-mf-border bg-mf-surface p-5 text-mf-text shadow-xl backdrop:bg-mf-overlay sm:p-7">
    <div className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Patient appointment</p>
      <h2 ref={heading} tabIndex={-1} id="patient-appointment-title" className="mt-1 text-xl font-bold outline-none">Appointment details</h2></div>
      <button type="button" disabled={submitting} onClick={close} aria-label="Close appointment details" className="rounded-xl p-2 hover:bg-mf-soft disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent"><X size={20} aria-hidden="true" /></button></div>
    {loading && <p role="status" className="mt-6 text-sm text-mf-muted">Loading current appointment…</p>}
    {detailError && <div role="alert" className="mt-6 rounded-xl bg-mf-danger-soft p-4 text-sm text-mf-danger"><p>{detailError.message}</p><button type="button" onClick={() => loadDetail(needsVerification)} className="mt-2 font-semibold underline">Retry details</button></div>}
    {!loading && detail && <div className="mt-6 space-y-5"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-bold">{detail.doctor?.name || 'Doctor unavailable'}</h3><p className="text-sm text-mf-muted">{detail.doctor?.specialization || 'Specialization unavailable'}</p></div>
      <span className={'rounded-full px-3 py-1 text-xs font-semibold ' + appointmentStatusTone(detail.status)}>{detail.status}</span></div>
      <dl className="grid gap-3 text-sm sm:grid-cols-2"><div className={panel}><dt className="text-mf-muted">Department</dt><dd className="mt-1 font-semibold">{detail.department?.name || 'Department unavailable'}</dd></div>
        <div className={panel}><dt className="text-mf-muted">Date</dt><dd className="mt-1 font-semibold">{formatPatientUtc(detail.appointmentDate)}</dd></div>
        <div className={panel}><dt className="text-mf-muted">Time</dt><dd className="mt-1 font-semibold tabular-nums">{detail.startTime}–{detail.endTime} UTC</dd></div>
        <div className={panel}><dt className="text-mf-muted">Duration</dt><dd className="mt-1 font-semibold">{duration === null ? 'Unavailable' : `${duration} minutes`}</dd></div>
        <div className={panel}><dt className="text-mf-muted">Type</dt><dd className="mt-1 font-semibold">{detail.type}</dd></div></dl>
      <div className={panel}><h3 className="text-sm font-bold">Your reason for visiting</h3><p className="mt-2 whitespace-pre-wrap break-words text-sm text-mf-muted">{detail.reason || 'No reason provided.'}</p></div>
      <StatusProgress status={detail.status} />
      {notice && <p role="status" className="rounded-xl bg-mf-success-soft p-3 text-sm text-mf-success">{notice}</p>}
      {mutationError && <div role="alert" className="rounded-xl bg-mf-warn-soft p-3 text-sm text-mf-warn"><p>{mutationError.message}</p>
        {needsVerification && <p className="mt-1">Current status must be verified before another cancellation attempt.</p>}</div>}
      {canCancelAppointment(detail.status) && !confirming && !notice && <button type="button" disabled={needsVerification || submitting} onClick={() => setConfirming(true)}
        className="rounded-xl border border-mf-danger px-4 py-2.5 text-sm font-semibold text-mf-danger hover:bg-mf-danger-soft disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent">Cancel appointment</button>}
      {confirming && canCancelAppointment(detail.status) && !notice && <section aria-label="Confirm cancellation" className="rounded-2xl border border-mf-border p-4"><h3 className="font-bold">Confirm cancellation</h3><p className="mt-1 text-sm text-mf-muted">This will cancel the appointment and release its reserved slot.</p>
        <label className="mt-4 block text-sm font-semibold">Reason (optional)<textarea value={reason} maxLength={500} rows={3} disabled={submitting} onChange={(event) => setReason(event.target.value)}
          className="mt-1 w-full rounded-xl border border-mf-border bg-mf-surface px-3 py-2 text-mf-text focus-visible:outline-2 focus-visible:outline-mf-accent" /></label>
        <p className="text-xs text-mf-muted">{reason.length}/500 characters</p><div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled={submitting} onClick={cancel} className="rounded-xl bg-mf-danger-action px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent">{submitting ? 'Cancelling…' : 'Confirm cancellation'}</button>
          <button type="button" disabled={submitting} onClick={() => { setConfirming(false); setReason(''); }} className="rounded-xl border border-mf-border px-4 py-2.5 text-sm font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent">Keep appointment</button></div></section>}
      <button type="button" disabled={submitting} onClick={() => loadDetail()} className="inline-flex items-center gap-2 text-sm font-semibold text-mf-accent hover:underline disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent"><RefreshCw size={15} aria-hidden="true" />Refresh details</button>
    </div>}
  </dialog>;
}
