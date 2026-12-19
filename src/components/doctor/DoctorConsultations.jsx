import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CalendarDays, RefreshCw, Save, Stethoscope } from 'lucide-react';
import { Button, Empty, Field, InlineError, Loading, Pager } from '../billing/BillingUi.jsx';
import { inputClass } from '../billing/billingApi.js';
import { doctorAppointmentDetail, doctorAppointmentList } from './doctorAppointmentsApi.js';
import { doctorPatientHistory } from './doctorPatientsApi.js';
import { doctorConsultationRead, doctorConsultationSaveDraft, formFromConsultation,
  doctorConsultationFinalize, finalizationError, finalizationState, beginSubmission, validateDraftForm } from './doctorConsultationsApi.js';
import PrescriptionEditor from './PrescriptionEditor.jsx';
import ConsultationReviewDialog from './ConsultationReviewDialog.jsx';
import DoctorPrescriptionDownload from './DoctorPrescriptionDownload.jsx';
import DoctorMedicalRecordRelease from './DoctorMedicalRecordRelease.jsx';
import { canDownloadPrescription } from './doctorPrescriptionPdf.js';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-4 shadow-sm sm:p-6';
const day = (value) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium' }).format(new Date(value));
const fieldGroups = [
  { title: 'Presentation and examination', fields: [['symptoms', 'Symptoms', 4000], ['clinicalObservations', 'Clinical observations', 4000]] },
  { title: 'Assessment and plan', fields: [['diagnosis', 'Diagnosis', 2000], ['clinicalNotes', 'Clinical notes', 10000],
    ['treatmentRecommendations', 'Treatment recommendations', 4000]] },
];

function HistoryPanel({ token, patientId, onLogout }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    doctorPatientHistory(token, patientId, { page, limit: 5, status: 'Completed' }, controller.signal).then((value) => {
      if (!controller.signal.aborted) setResult({ page, revision, value, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setResult({ page, revision, value: null, error });
    });
    return () => controller.abort();
  }, [token, patientId, page, revision, onLogout]);
  const settled = result?.page === page && result?.revision === revision;
  const history = settled ? result.value : null;
  const error = settled ? result.error : null;
  return <section aria-label="Authorized patient clinical history" className={panel}>
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-bold">Your completed visits with this patient</h3>
      <p className="mt-1 text-xs text-mf-muted">Newest first · UTC · only your assigned appointments</p></div>
      <Button disabled={!settled} onClick={() => setRevision((value) => value + 1)} aria-label="Refresh clinical history"><RefreshCw size={16} aria-hidden="true" /></Button></div>
    {!settled && <div className="mt-4"><Loading label="Loading clinical history" lines={3} /></div>}
    {error && <div className="mt-4"><InlineError onRetry={() => setRevision((value) => value + 1)}>{error.message}</InlineError></div>}
    {history && (history.data.length ? <><ol className="mt-4 space-y-3">{history.data.map((visit) => {
      const record = visit.consultationSource === 'structured' ? visit.structuredConsultation : null;
      return <li key={visit.id} className="min-w-0 rounded-xl border border-mf-border bg-mf-soft text-sm">
        <details><summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 rounded-xl p-3 focus-visible:outline-2 focus-visible:outline-mf-accent">
          <strong>{day(visit.appointmentDate)} UTC · {visit.startTime}–{visit.endTime} UTC</strong>
          <span className="text-xs font-semibold text-mf-accent">{record ? 'Finalized structured' : 'Legacy notes'} · View record</span></summary>
        <div className="space-y-3 border-t border-mf-border p-3">{record ? <div className="space-y-2">{[['Diagnosis', record.diagnosis], ['Symptoms', record.symptoms], ['Observations', record.clinicalObservations],
          ['Clinical notes', record.clinicalNotes], ['Treatment', record.treatmentRecommendations]].filter(([, value]) => value)
          .map(([label, value]) => <p key={label} className="whitespace-pre-wrap [overflow-wrap:anywhere]"><span className="font-semibold">{label}: </span>{value}</p>)}
          {record.prescriptions?.length > 0 && <div><span className="font-semibold">Prescriptions:</span><ul className="mt-1 list-inside list-disc space-y-1">{record.prescriptions.map((item, index) =>
            <li key={index} className="[overflow-wrap:anywhere]">{[item.medicineName, item.dosage, item.frequency, item.duration, item.route, item.instructions].filter(Boolean).join(' · ')}</li>)}</ul></div>}
          {record.followUpDate && <p>Follow-up: {day(record.followUpDate)} UTC</p>}</div>
          : <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{visit.consultationNotes || 'No clinical notes recorded.'}</p>}
        {canDownloadPrescription(visit.status, visit.consultationSource, record)
          && <DoctorPrescriptionDownload token={token} appointmentId={visit.id} onLogout={onLogout} />}</div></details>
      </li>;
    })}</ol><Pager pagination={history.pagination} label="Clinical history" onPage={setPage} /></>
      : <div className="mt-4"><Empty>No completed visits with this patient are recorded.</Empty></div>)}
  </section>;
}

export default function DoctorConsultations({ token, initialAppointmentId, registerUnsavedGuard, onLogout }) {
  const [page, setPage] = useState(1);
  const [listRevision, setListRevision] = useState(0);
  const [listResult, setListResult] = useState(null);
  const [appointmentId, setAppointmentId] = useState(initialAppointmentId);
  const [readRevision, setReadRevision] = useState(0);
  const [readResult, setReadResult] = useState(null);
  const [form, setForm] = useState(null);
  const [baseline, setBaseline] = useState(null);
  const [saveError, setSaveError] = useState('');
  const [saveSuccess, setSaveSuccess] = useState('');
  const [reviewOpen, setReviewOpen] = useState(false);
  const [finalizeError, setFinalizeError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const saveController = useRef(null);
  const dirty = form && baseline && JSON.stringify(form) !== JSON.stringify(baseline);
  useEffect(() => registerUnsavedGuard(() => Boolean(dirty || saving)), [registerUnsavedGuard, dirty, saving]);
  useEffect(() => () => saveController.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    doctorAppointmentList(token, { scope: 'all', status: 'Confirmed', page, limit: 10 }, controller.signal).then((value) => {
      if (!controller.signal.aborted) setListResult({ page, revision: listRevision, value, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setListResult({ page, revision: listRevision, value: null, error });
    });
    return () => controller.abort();
  }, [token, page, listRevision, onLogout]);
  useEffect(() => {
    if (!appointmentId) return;
    const controller = new AbortController();
    Promise.all([doctorAppointmentDetail(token, appointmentId, controller.signal),
      doctorConsultationRead(token, appointmentId, controller.signal)]).then(([appointment, consultation]) => {
      if (controller.signal.aborted) return;
      const nextForm = formFromConsultation(consultation.consultation);
      setForm(nextForm);
      setBaseline(nextForm);
      setReadResult({ id: appointmentId, revision: readRevision, value: { appointment, consultation }, error: null });
      setSaveError('');
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setReadResult({ id: appointmentId, revision: readRevision, value: null, error });
    });
    return () => controller.abort();
  }, [token, appointmentId, readRevision, onLogout]);
  const listSettled = listResult?.page === page && listResult?.revision === listRevision;
  const list = listSettled ? listResult.value : null;
  const listError = listSettled ? listResult.error : null;
  const readSettled = readResult?.id === appointmentId && readResult?.revision === readRevision;
  const selected = readSettled ? readResult.value : null;
  const readError = readSettled ? readResult.error : null;
  const appointment = selected?.appointment;
  const consultation = selected?.consultation?.consultation;
  const editable = appointment?.status === 'Confirmed' && selected?.consultation?.appointmentStatus === 'Confirmed'
    && (!consultation || consultation.status === 'Draft');
  const validation = form ? validateDraftForm(form) : '';
  const hasSavedDraft = Boolean(consultation);
  const revision = consultation?.revision ?? 0;
  const finalizeValidation = form ? finalizationError(form, consultation, Boolean(dirty)) : 'Load a consultation first.';
  const select = (id) => {
    if (id === appointmentId) return;
    if (savingRef.current || reviewOpen) return;
    if (dirty && !window.confirm('Discard unsaved consultation changes?')) return;
    setAppointmentId(id);
    setReadRevision(0);
    setReadResult(null);
    setForm(null);
    setBaseline(null);
    setSaveError('');
    setSaveSuccess('');
    setFinalizeError('');
    setUncertain(false);
  };
  const reload = () => {
    if (savingRef.current) return;
    if (dirty && !window.confirm('Discard your local edits and load the latest consultation?')) return;
    setReadRevision((value) => value + 1);
    setSaveError('');
    setSaveSuccess('');
    setFinalizeError('');
    setUncertain(false);
  };
  const refreshList = useCallback(() => setListRevision((value) => value + 1), []);
  async function save() {
    if (!editable || !dirty || validation || !beginSubmission(savingRef)) return;
    setSaving(true);
    setSaveError('');
    setSaveSuccess('');
    const controller = new AbortController();
    saveController.current = controller;
    try {
      const updated = await doctorConsultationSaveDraft(token, appointmentId, form, revision, controller.signal);
      if (controller.signal.aborted) return;
      const nextForm = formFromConsultation(updated);
      setForm(nextForm);
      setBaseline(nextForm);
      setReadResult((current) => ({ ...current, value: { ...current.value,
        consultation: { ...current.value.consultation, consultation: updated } } }));
      setSaveSuccess(hasSavedDraft ? 'Draft changes saved.' : 'Consultation draft created.');
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setSaveError(error.message);
      if (error.status === 409) refreshList();
    } finally {
      savingRef.current = false;
      saveController.current = null;
      setSaving(false);
    }
  }
  function showFinalReview() {
    if (savingRef.current || !editable || finalizeValidation) return;
    setFinalizeError('');
    setUncertain(false);
    setReviewOpen(true);
  }
  function applyFinalized(record, refreshedAppointment) {
    const nextForm = formFromConsultation(record);
    setForm(nextForm);
    setBaseline(nextForm);
    setReadResult((current) => ({ ...current, value: {
      appointment: refreshedAppointment ?? { ...current.value.appointment, status: 'Completed' },
      consultation: { appointmentStatus: 'Completed', consultation: record },
    } }));
    setReviewOpen(false);
    setUncertain(false);
    setFinalizeError('');
    setSaveSuccess('Consultation finalized and appointment completed.');
    refreshList();
    setHistoryRevision((value) => value + 1);
  }
  async function verifyFinalization(expectedRevision) {
    const controller = new AbortController();
    saveController.current = controller;
    try {
      const [freshAppointment, fresh] = await Promise.all([
        doctorAppointmentDetail(token, appointmentId, controller.signal),
        doctorConsultationRead(token, appointmentId, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      const state = finalizationState(fresh, expectedRevision);
      if (state === 'finalized') { applyFinalized(fresh.consultation, freshAppointment); return; }
      if (state === 'retryable') {
        setUncertain(false);
        setFinalizeError('The saved draft is still confirmed and unchanged. Review it, then retry finalization if needed.');
        return;
      }
      setUncertain(false);
      setReviewOpen(false);
      setSaveError('The consultation or appointment changed. Your local edits remain here. Reload latest to inspect the current record.');
      refreshList();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setUncertain(true);
      setFinalizeError('Finalization outcome could not be verified. Verify saved status before another attempt.');
    } finally { saveController.current = null; }
  }
  async function finalize() {
    if (!editable || finalizeValidation || uncertain || !beginSubmission(savingRef)) return;
    setSaving(true);
    setFinalizeError('');
    const expectedRevision = revision;
    const controller = new AbortController();
    saveController.current = controller;
    try {
      const result = await doctorConsultationFinalize(token, appointmentId, expectedRevision, controller.signal);
      if (controller.signal.aborted) return;
      applyFinalized(result.consultation);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      if (error.status === 409) {
        setReviewOpen(false);
        setSaveError('The consultation or appointment changed. Your local edits remain here. Reload latest to inspect the current record.');
        refreshList();
      } else if (!error.status || error.status >= 500) {
        setUncertain(true);
        setFinalizeError('Checking whether finalization completed…');
        await verifyFinalization(expectedRevision);
      } else setFinalizeError(error.message);
    } finally {
      savingRef.current = false;
      saveController.current = null;
      setSaving(false);
    }
  }
  async function verify() {
    if (!uncertain || !beginSubmission(savingRef)) return;
    setSaving(true);
    try { await verifyFinalization(revision); }
    finally { savingRef.current = false; setSaving(false); }
  }
  return <section aria-label="Doctor consultation workspace" className="@container min-w-0 space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Clinical workspace</p>
      <h2 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">Consultations</h2>
      <p className="mt-1 text-sm text-mf-muted">Save a draft, review it, then finalize the consultation for a confirmed appointment.</p></div>
      <Button disabled={!listSettled} onClick={refreshList}><RefreshCw size={16} aria-hidden="true" />Refresh appointments</Button></header>
    <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(18rem,1fr)_minmax(0,2fr)]">
      <section aria-label="Confirmed appointments" className={panel}><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Confirmed appointments</h3>
        {list && <span className="text-xs text-mf-muted">{list.pagination.total.toLocaleString('en-IN')} total</span>}</div>
        {!listSettled && <div className="mt-4"><Loading label="Loading confirmed appointments" lines={5} /></div>}
        {listError && <div className="mt-4"><InlineError onRetry={refreshList}>{listError.message}</InlineError></div>}
        {list && (list.data.length ? <><ul className="mt-4 space-y-2">{list.data.map((row) =>
          <li key={row.id}><button type="button" onClick={() => select(row.id)} aria-current={appointmentId === row.id ? 'true' : undefined}
            className={'w-full min-w-0 rounded-xl border px-3 py-3 text-left focus-visible:outline-2 focus-visible:outline-mf-accent ' +
              (appointmentId === row.id ? 'border-mf-accent-line bg-mf-accent-soft' : 'border-mf-border hover:bg-mf-soft')}>
            <span className="block text-sm font-semibold [overflow-wrap:anywhere]">{row.patient.name}</span>
            <span className="mt-1 block text-xs text-mf-muted [overflow-wrap:anywhere]"><CalendarDays size={13} className="mr-1 inline" aria-hidden="true" />{day(row.appointmentDate)} UTC · {row.startTime}–{row.endTime} UTC</span>
            <span className="mt-1 block text-xs text-mf-muted [overflow-wrap:anywhere]">{row.department.name} · {row.type}</span>
          </button></li>)}</ul><Pager pagination={list.pagination} label="Confirmed appointments" onPage={setPage} /></>
          : <div className="mt-4"><Empty>No confirmed appointments are available.</Empty></div>)}
      </section>
      <div className="min-w-0 space-y-5">
        {!appointmentId && <section className={panel}><div className="flex items-center gap-3"><Stethoscope size={21} className="text-mf-accent" aria-hidden="true" /><div><h3 className="font-bold">Choose an appointment</h3><p className="mt-1 text-sm text-mf-muted">Select a confirmed appointment to review its consultation draft.</p></div></div></section>}
        {appointmentId && !readSettled && <section className={panel}><Loading label="Loading consultation" lines={6} /></section>}
        {appointmentId && readError && <section className={panel}><InlineError onRetry={reload}>{readError.message}</InlineError></section>}
        {appointment && <>
          <section aria-label="Selected appointment" className={panel}><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs font-bold uppercase tracking-wider text-mf-accent">Selected appointment</p>
            <h3 className="mt-1 text-lg font-bold">{appointment.patient?.name ?? 'Patient unavailable'}</h3>
            {appointment.patient && <p className="mt-1 text-sm text-mf-muted">{appointment.patient.age} years · {appointment.patient.gender}</p>}</div>
            <span className="rounded-full bg-mf-info-soft px-3 py-1 text-xs font-semibold text-mf-info">{appointment.status}</span></div>
            <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2"><p><strong>Date:</strong> {day(appointment.appointmentDate)} UTC</p><p><strong>Time:</strong> {appointment.startTime}–{appointment.endTime} UTC</p>
              <p><strong>Type:</strong> {appointment.type}</p><p><strong>Department:</strong> {appointment.department?.name ?? 'Unavailable'}</p></div>
            <div className="mt-3 rounded-xl bg-mf-soft p-3"><h4 className="text-xs font-semibold text-mf-muted">Reason for visit</h4>
              <p tabIndex={0} aria-label="Full reason for visit" className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-mf-accent">{appointment.reason || 'No reason recorded.'}</p></div>
          </section>
          <section aria-label="Consultation draft" className={panel}><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold">{consultation?.status === 'Finalized' ? 'Finalized consultation' : 'Consultation draft'}</h3>
            <p className="mt-1 text-xs text-mf-muted">{consultation ? `Revision ${revision} · ${consultation.status}` : 'No draft saved yet'}</p></div>
            <Button variant="quiet" disabled={saving} onClick={reload}><RefreshCw size={15} aria-hidden="true" />Reload latest</Button></div>
            {!editable && <p role="status" className="mt-4 rounded-xl bg-mf-warn-soft p-3 text-sm text-mf-warn">This appointment is no longer confirmed or its consultation is finalized. The record is read-only.</p>}
            {form && <div className="mt-5 space-y-6">{fieldGroups.map((group) => <section key={group.title} aria-label={group.title} className="space-y-3">
              <h4 className="border-b border-mf-border pb-2 text-sm font-bold text-mf-accent">{group.title}</h4>
              <div className="grid min-w-0 gap-4 @3xl:grid-cols-2">{group.fields.map(([key, label, limit]) => <Field key={key}
                className={key === 'clinicalNotes' ? '@3xl:col-span-2' : ''} label={`${label} (max ${limit.toLocaleString('en-IN')})`}>
                <textarea value={form[key]} maxLength={limit} disabled={!editable || saving} rows={key === 'clinicalNotes' ? 5 : 3}
                  onChange={(event) => { setForm((current) => ({ ...current, [key]: event.target.value })); setSaveSuccess(''); }}
                  className={inputClass + ' resize-y'} /></Field>)}</div></section>)}
              <Field label="Follow-up date (UTC, optional)" className="max-w-sm"><input type="date" value={form.followUpDate} disabled={!editable || saving}
                onChange={(event) => { setForm((current) => ({ ...current, followUpDate: event.target.value })); setSaveSuccess(''); }} className={inputClass} /></Field></div>}
            {form && <div className="mt-5"><PrescriptionEditor prescriptions={form.prescriptions} disabled={!editable || saving}
              onChange={(prescriptions) => { setForm((current) => ({ ...current, prescriptions })); setSaveSuccess(''); }} /></div>}
            {canDownloadPrescription(appointment.status, consultation?.status === 'Finalized' ? 'structured' : null, consultation)
              && <DoctorPrescriptionDownload token={token} appointmentId={appointmentId} onLogout={onLogout} className="mt-5" />}
            {validation && <p role="alert" className="mt-3 text-sm text-mf-danger">{validation}</p>}
            {saveError && <div className="mt-3"><InlineError>{saveError}</InlineError>
              {saveError.includes('changed') && <p className="mt-2 text-xs text-mf-muted">Your edits remain on this page. Use Reload latest to discard them and inspect the current record.</p>}</div>}
            {saveSuccess && <p role="status" className="mt-3 text-sm font-semibold text-mf-success">{saveSuccess}</p>}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-mf-border pt-4"><p className="text-xs text-mf-muted">{dirty ? 'Unsaved changes' : 'No unsaved changes'} · Draft saves are explicit.</p>
              {editable && <div className="flex flex-wrap gap-2"><Button variant={dirty ? 'primary' : 'secondary'} disabled={saving || !dirty || Boolean(validation)} onClick={save}><Save size={16} aria-hidden="true" />{saving ? 'Saving…' : 'Save draft'}</Button>
                <Button variant={!dirty && !finalizeValidation ? 'primary' : 'secondary'} disabled={saving || Boolean(finalizeValidation)} onClick={showFinalReview}>Review and finalize</Button></div>}</div>
            {editable && finalizeValidation && <p className="mt-2 text-xs text-mf-muted">{finalizeValidation}</p>}
          </section>
          {appointment.status === 'Completed' && consultation?.status === 'Finalized' &&
            <DoctorMedicalRecordRelease key={appointmentId} appointmentId={appointmentId} token={token} onLogout={onLogout} />}
          {appointment.patient?.id && <HistoryPanel key={`${appointment.patient.id}:${historyRevision}`} token={token} patientId={appointment.patient.id} onLogout={onLogout} />}
          <button type="button" onClick={() => select(null)} className="inline-flex items-center gap-2 text-sm font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent"><ArrowLeft size={16} aria-hidden="true" />Back to appointment list</button>
        </>}
        {reviewOpen && appointment && form && <ConsultationReviewDialog appointment={appointment} form={form} revision={revision}
          busy={saving} error={finalizeError} uncertain={uncertain} onClose={() => { if (!savingRef.current) setReviewOpen(false); }}
          onFinalize={finalize} onVerify={verify} />}
      </div>
    </div>
  </section>;
}
