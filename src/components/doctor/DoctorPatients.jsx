import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, RefreshCw, RotateCcw, Search, UserRound, X } from 'lucide-react';
import { inputClass, useDebouncedValue } from '../billing/billingApi.js';
import { Button, Empty, Field, InlineError, Loading, Pager } from '../billing/BillingUi.jsx';
import { doctorPatientDetail, doctorPatientHistory, doctorPatientList } from './doctorPatientsApi.js';
import DoctorPrescriptionDownload from './DoctorPrescriptionDownload.jsx';
import { canDownloadPrescription } from './doctorPrescriptionPdf.js';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-4 shadow-sm sm:p-5';
const initial = { page: 1, limit: 10, search: '' };
const statuses = ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected', 'Unknown'];
const day = (value) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium' }).format(new Date(value));
const stamp = (value) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) + ' UTC';
const count = (value) => value.toLocaleString('en-IN');
const badgeTone = { Pending: 'bg-mf-warn-soft text-mf-warn', Confirmed: 'bg-mf-info-soft text-mf-info',
  Completed: 'bg-mf-success-soft text-mf-success', Rejected: 'bg-mf-danger-soft text-mf-danger',
  Cancelled: 'bg-mf-soft text-mf-muted' };
function Badge({ status }) { return <span className={'rounded-full px-2.5 py-1 text-xs font-semibold ' + (badgeTone[status] ?? badgeTone.Cancelled)}>{status}</span>; }

function useDirectory(token, filters, revision, onLogout) {
  const [result, setResult] = useState(null);
  const key = JSON.stringify(filters);
  useEffect(() => {
    const controller = new AbortController();
    doctorPatientList(token, JSON.parse(key), controller.signal).then((value) => {
      if (!controller.signal.aborted) setResult({ key, revision, value, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setResult({ key, revision, value: null, error });
    });
    return () => controller.abort();
  }, [token, key, revision, onLogout]);
  const settled = result?.key === key && result?.revision === revision;
  return { value: settled ? result.value : null, error: settled ? result.error : null, loading: !settled };
}

function Stat({ label, value }) {
  return <div className="rounded-xl bg-mf-soft px-3 py-2.5"><dt className="text-xs text-mf-muted">{label}</dt><dd className="mt-1 text-lg font-bold tabular-nums">{count(value)}</dd></div>;
}

function ClinicalRecord({ visit, token, onLogout }) {
  if (visit.status !== 'Completed') return null;
  const structured = visit.consultationSource === 'structured' ? visit.structuredConsultation : null;
  if (!structured) return <section aria-label="Legacy clinical notes" className="mt-3 rounded-xl bg-mf-soft p-3">
    <h4 className="text-xs font-bold uppercase tracking-wider text-mf-muted">Legacy clinical notes</h4>
    <p className="mt-2 whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{visit.consultationNotes || 'No clinical notes recorded for this visit.'}</p>
  </section>;
  return <section aria-label="Finalized structured consultation" className="mt-3 space-y-3 rounded-xl bg-mf-soft p-3">
    <div><h4 className="text-xs font-bold uppercase tracking-wider text-mf-accent">Finalized structured consultation</h4>
      {structured.finalizedAt && <p className="mt-1 text-xs text-mf-muted">Finalized {stamp(structured.finalizedAt)}</p>}</div>
    {[['Diagnosis', 'diagnosis'], ['Symptoms', 'symptoms'], ['Clinical observations', 'clinicalObservations'],
      ['Clinical notes', 'clinicalNotes'], ['Treatment recommendations', 'treatmentRecommendations']].map(([label, key]) =>
      structured[key] && <div key={key}><h5 className="text-xs font-semibold text-mf-muted">{label}</h5>
        <p className="mt-1 whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{structured[key]}</p></div>)}
    {structured.prescriptions?.length > 0 && <div><h5 className="text-xs font-semibold text-mf-muted">Prescriptions</h5>
      <ol className="mt-2 space-y-2">{structured.prescriptions.map((item, index) => <li key={index} className="rounded-lg border border-mf-border bg-mf-surface p-3 text-sm">
        <p className="font-semibold [overflow-wrap:anywhere]">{index + 1}. {item.medicineName}</p>
        <dl className="mt-2 grid gap-x-3 gap-y-1 text-xs sm:grid-cols-2">
          {[['Dosage', item.dosage], ['Frequency', item.frequency], ['Duration', item.duration], ['Route', item.route], ['Instructions', item.instructions]]
            .filter(([, value]) => value).map(([label, value]) => <div key={label} className="min-w-0"><dt className="inline text-mf-muted">{label}: </dt><dd className="inline [overflow-wrap:anywhere]">{value}</dd></div>)}</dl>
      </li>)}</ol></div>}
    {structured.followUpDate && <p className="text-sm font-medium">Follow-up: {day(structured.followUpDate)} UTC</p>}
    {canDownloadPrescription(visit.status, visit.consultationSource, structured)
      && <DoctorPrescriptionDownload token={token} appointmentId={visit.id} onLogout={onLogout} />}
  </section>;
}

function Visit({ visit, token, onLogout }) {
  return <li className="min-w-0 rounded-xl border border-mf-border bg-mf-surface">
    <details className="group"><summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 p-3 focus-visible:outline-2 focus-visible:outline-mf-accent sm:p-4">
      <span className="min-w-0"><span className="block text-sm font-semibold">{day(visit.appointmentDate)} UTC · {visit.startTime}–{visit.endTime} UTC</span>
        <span className="mt-1 block text-xs text-mf-muted [overflow-wrap:anywhere]">{visit.type} · {visit.department.name}</span></span><Badge status={visit.status} />
    </summary><div className="border-t border-mf-border px-3 pb-3 pt-3 sm:px-4 sm:pb-4">
      <div><h4 className="text-xs font-semibold text-mf-muted">Reason for visit</h4><p className="mt-1 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{visit.reason || 'No reason recorded.'}</p></div>
      <ClinicalRecord visit={visit} token={token} onLogout={onLogout} />
    </div></details>
  </li>;
}

function PatientDialog({ patientId, token, onClose, onLogout }) {
  const dialog = useRef(null);
  const title = useRef(null);
  const [profileRevision, setProfileRevision] = useState(0);
  const [profileResult, setProfileResult] = useState(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [historyFilters, setHistoryFilters] = useState({ page: 1, limit: 10, status: '' });
  const [historyResult, setHistoryResult] = useState(null);
  const historyKey = JSON.stringify(historyFilters);
  useEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement;
    node.showModal();
    title.current.focus();
    return () => { node.close(); if (previous?.isConnected) previous.focus(); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    doctorPatientDetail(token, patientId, controller.signal).then((value) => {
      if (!controller.signal.aborted) setProfileResult({ revision: profileRevision, value, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setProfileResult({ revision: profileRevision, value: null, error });
    });
    return () => controller.abort();
  }, [token, patientId, profileRevision, onLogout]);
  useEffect(() => {
    const controller = new AbortController();
    doctorPatientHistory(token, patientId, JSON.parse(historyKey), controller.signal).then((value) => {
      if (!controller.signal.aborted) setHistoryResult({ key: historyKey, revision: historyRevision, value, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setHistoryResult({ key: historyKey, revision: historyRevision, value: null, error });
    });
    return () => controller.abort();
  }, [token, patientId, historyKey, historyRevision, onLogout]);
  const profile = profileResult?.revision === profileRevision ? profileResult.value : null;
  const profileError = profileResult?.revision === profileRevision ? profileResult.error : null;
  const historySettled = historyResult?.key === historyKey && historyResult?.revision === historyRevision;
  const history = historySettled ? historyResult.value : null;
  const historyError = historySettled ? historyResult.error : null;
  const historyLoading = !historySettled;
  return <dialog ref={dialog} aria-labelledby="doctor-patient-title" onCancel={(event) => { event.preventDefault(); onClose(); }}
    className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-3xl overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl border border-mf-border bg-mf-surface p-0 text-mf-text shadow-xl backdrop:bg-mf-overlay">
    <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-mf-border bg-mf-surface p-4 sm:px-6">
      <div><p className="text-xs font-bold uppercase tracking-wider text-mf-accent">Authorized patient history</p>
        <h2 ref={title} tabIndex={-1} id="doctor-patient-title" className="mt-1 text-xl font-bold">Patient details</h2></div>
      <button type="button" onClick={onClose} aria-label="Close patient details" className="rounded-xl p-2 hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><X size={20} aria-hidden="true" /></button></div>
    <div className="space-y-5 p-4 sm:p-6">
      {!profile && !profileError && <Loading label="Loading patient details" lines={3} />}
      {profileError && <InlineError onRetry={() => setProfileRevision((value) => value + 1)}>{profileError.message}</InlineError>}
      {profile && <section aria-label="Patient demographics"><div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-bold">{profile.name}</h3>
        {profile.isArchived && <span className="rounded-full bg-mf-warn-soft px-2.5 py-1 text-xs font-semibold text-mf-warn">Archived profile</span>}</div>
        <p className="mt-1 text-sm text-mf-muted">{profile.age} years · {profile.gender}</p>
        <dl className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4"><Stat label="Total appointments" value={profile.totalAppointments} />
          <Stat label="Completed visits" value={profile.completedConsultations} /><Stat label="Upcoming active" value={profile.upcomingActiveAppointments} />
          <div className="rounded-xl bg-mf-soft px-3 py-2.5"><dt className="text-xs text-mf-muted">Latest completed visit</dt><dd className="mt-1 text-sm font-bold">{profile.latestCompletedAppointmentDate ? `${day(profile.latestCompletedAppointmentDate)} UTC` : 'None recorded'}</dd></div></dl>
      </section>}
      {profile && <section aria-label="Patient appointment history" className="border-t border-mf-border pt-5"><div className="flex flex-wrap items-end justify-between gap-3">
        <div><h3 className="font-bold">Visit history</h3><p className="mt-1 text-xs text-mf-muted">Your assigned appointments · newest first · UTC</p></div>
        <div className="flex flex-wrap items-end gap-2"><Field label="Status"><select className={inputClass} value={historyFilters.status}
          onChange={(event) => setHistoryFilters((previous) => ({ ...previous, status: event.target.value, page: 1 }))}>
          <option value="">All statuses</option>{statuses.map((status) => <option key={status}>{status}</option>)}</select></Field>
          <Button disabled={historyLoading} onClick={() => setHistoryRevision((value) => value + 1)} aria-label="Refresh patient history"><RefreshCw size={16} aria-hidden="true" /></Button></div></div>
        {historyLoading && <div className="mt-4"><Loading label="Loading patient history" lines={4} /></div>}
        {historyError && <div className="mt-4"><InlineError onRetry={() => setHistoryRevision((value) => value + 1)}>{historyError.message}</InlineError></div>}
        {history && <>{history.data.length ? <ol className="mt-4 space-y-3">{history.data.map((visit) => <Visit key={visit.id} visit={visit} token={token} onLogout={onLogout} />)}</ol>
          : <div className="mt-4"><Empty>No visits match this status.</Empty></div>}
          <Pager pagination={history.pagination} label="Patient history" disabled={historyLoading} onPage={(page) => setHistoryFilters((previous) => ({ ...previous, page }))} /></>}
      </section>}
    </div>
  </dialog>;
}

export default function DoctorPatients({ token, onLogout }) {
  const [filters, setFilters] = useState(initial);
  const [revision, setRevision] = useState(0);
  const [selectedId, setSelectedId] = useState(null);
  const search = useDebouncedValue(filters.search.trim());
  const searching = search !== filters.search.trim();
  const query = { ...filters, search };
  const result = useDirectory(token, query, revision, onLogout);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  return <section aria-label="Doctor patient directory" className="@container min-w-0 space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Your care history</p>
      <h2 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">My Patients</h2>
      <p className="mt-1 text-sm text-mf-muted">Patients with appointments assigned to you, including authorized archived history.</p></div>
      <Button onClick={refresh} disabled={result.loading} aria-label="Refresh patients"><RefreshCw size={16} aria-hidden="true" />Refresh</Button></header>
    <section aria-label="Patient search" className={panel}><div className="flex flex-wrap items-end gap-3"><Field label="Search patient name" className="min-w-0 flex-1">
      <span className="relative block"><Search size={16} className="absolute left-3 top-3 text-mf-muted" aria-hidden="true" />
        <input type="search" value={filters.search} maxLength={80} placeholder="Patient name" className={inputClass + ' pl-9'}
          onChange={(event) => setFilters((previous) => ({ ...previous, search: event.target.value, page: 1 }))} /></span></Field>
      <Button variant="quiet" onClick={() => { setFilters(initial); refresh(); }}><RotateCcw size={15} aria-hidden="true" />Reset</Button></div></section>
    {result.error && <InlineError onRetry={refresh}>{result.error.message}</InlineError>}
    <section aria-label="Patient results" aria-busy={result.loading || searching} className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Patients</h3>
        {result.value && <p role="status" className="text-sm text-mf-muted">{count(result.value.pagination.total)} matching {result.value.pagination.total === 1 ? 'patient' : 'patients'}</p>}</div>
      {(result.loading || searching) && <Loading label="Loading patients" lines={5} />}
      {!result.loading && !searching && result.value && (result.value.data.length ? <ul className="mt-4 divide-y divide-mf-border">{result.value.data.map((patient) =>
        <li key={patient.id} className="flex min-w-0 flex-wrap items-center gap-3 py-4 first:pt-0">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><UserRound size={19} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1 basis-[calc(100%-3.25rem)] sm:basis-0"><div className="flex flex-wrap items-center gap-2"><p className="font-semibold [overflow-wrap:anywhere]">{patient.name}</p>
            {patient.isArchived && <span className="rounded-full bg-mf-warn-soft px-2 py-0.5 text-xs font-semibold text-mf-warn">Archived</span>}</div>
            <p className="mt-1 text-xs text-mf-muted">{patient.age} years · {patient.gender}</p>
            <p className="mt-1 text-xs text-mf-muted">{count(patient.totalAppointments)} {patient.totalAppointments === 1 ? 'appointment' : 'appointments'} · {count(patient.completedConsultations)} completed · {count(patient.upcomingActiveAppointments)} upcoming</p>
            <p className="mt-1 text-xs text-mf-muted"><CalendarDays size={13} className="mr-1 inline" aria-hidden="true" />Latest completed: {patient.latestCompletedAppointmentDate ? `${day(patient.latestCompletedAppointmentDate)} UTC` : 'None recorded'}</p></div>
          <button type="button" onClick={() => setSelectedId(patient.id)} aria-label={`View history for ${patient.name}`}
            className="ml-13 rounded-xl border border-mf-border px-3 py-2 text-xs font-semibold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent sm:ml-0">View history</button>
        </li>)}</ul> : <div className="mt-4"><Empty>No patients match this search.</Empty></div>)}
      {result.value && !result.loading && !searching && <Pager pagination={result.value.pagination} label="Doctor patients" disabled={result.loading} onPage={(page) => setFilters((previous) => ({ ...previous, page }))} />}
    </section>
    {selectedId && <PatientDialog key={selectedId} patientId={selectedId} token={token} onClose={() => setSelectedId(null)} onLogout={onLogout} />}
  </section>;
}
