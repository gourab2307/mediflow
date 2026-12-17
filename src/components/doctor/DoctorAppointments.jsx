import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, CalendarDays, RefreshCw, RotateCcw, Search, X } from 'lucide-react';
import { inputClass, useDebouncedValue } from '../billing/billingApi.js';
import { Button, Empty, Field, InlineError, Loading, Pager } from '../billing/BillingUi.jsx';
import { appointmentDateError, doctorAppointmentDecision, doctorAppointmentDetail,
  doctorAppointmentList, statuses } from './doctorAppointmentsApi.js';
import DoctorPrescriptionDownload from './DoctorPrescriptionDownload.jsx';
import { canDownloadPrescription, canOpenFinalizedConsultation } from './doctorPrescriptionPdf.js';

const scopes = ['today', 'upcoming', 'past', 'all'];
const initial = { scope: 'upcoming', status: '', from: '', to: '', search: '', page: 1, limit: 10 };
const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-4 shadow-sm sm:p-5';
const day = (value) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium' }).format(new Date(value));
const badgeTone = { Pending: 'bg-mf-warn-soft text-mf-warn', Confirmed: 'bg-mf-info-soft text-mf-info',
  Completed: 'bg-mf-success-soft text-mf-success', Rejected: 'bg-mf-danger-soft text-mf-danger',
  Cancelled: 'bg-mf-soft text-mf-muted' };
function Badge({ status }) { return <span className={'inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ' + (badgeTone[status] ?? badgeTone.Cancelled)}>{status}</span>; }

function useList(token, filters, revision, onLogout) {
  const [result, setResult] = useState(null);
  const key = JSON.stringify(filters);
  useEffect(() => {
    const controller = new AbortController();
    doctorAppointmentList(token, JSON.parse(key), controller.signal).then((value) => {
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

function DetailDialog({ id, token, onClose, onChanged, onNavigate, onLogout }) {
  const dialog = useRef(null);
  const heading = useRef(null);
  const controller = useRef(null);
  const busyRef = useRef(false);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  useEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement;
    node.showModal();
    heading.current.focus();
    return () => { node.close(); if (previous?.isConnected) previous.focus(); };
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    doctorAppointmentDetail(token, id, abort.signal).then((value) => {
      if (!abort.signal.aborted) setResult({ revision, value, error: null });
    }).catch((error) => {
      if (abort.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setResult({ revision, value: null, error });
    });
    return () => abort.abort();
  }, [token, id, revision, onLogout]);
  useEffect(() => () => controller.current?.abort(), []);
  const detail = result?.revision === revision ? result.value : null;
  const error = result?.revision === revision ? result.error : null;
  const close = () => { if (!busyRef.current) onClose(); };
  async function decide(status) {
    if (busyRef.current || !detail || detail.status !== 'Pending') return;
    if (!window.confirm(`${status === 'Confirmed' ? 'Confirm' : 'Reject'} this appointment for ${detail.patient?.name ?? 'this patient'}?`)) return;
    busyRef.current = true;
    setBusy(true);
    setActionError('');
    const abort = new AbortController();
    controller.current = abort;
    try {
      await doctorAppointmentDecision(token, id, status, abort.signal);
      if (abort.signal.aborted) return;
      onChanged();
      setRevision((value) => value + 1);
    } catch (problem) {
      if (abort.signal.aborted) return;
      if (problem.status === 401) { onLogout(); return; }
      setActionError(problem.message);
      if ([403, 409].includes(problem.status)) { onChanged(); setRevision((value) => value + 1); }
    } finally { busyRef.current = false; setBusy(false); controller.current = null; }
  }
  return <dialog ref={dialog} aria-labelledby="doctor-appointment-detail-title" onCancel={(event) => { event.preventDefault(); close(); }}
    className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-mf-border bg-mf-surface p-0 text-mf-text shadow-xl backdrop:bg-mf-overlay">
    <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-mf-border bg-mf-surface p-4 sm:px-6">
      <div><p className="text-xs font-bold uppercase tracking-wider text-mf-accent">Assigned appointment</p><h2 ref={heading} tabIndex={-1} id="doctor-appointment-detail-title" className="mt-1 text-xl font-bold">Appointment details</h2></div>
      <button type="button" onClick={close} disabled={busy} aria-label="Close appointment details" className="rounded-xl p-2 hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><X size={20} aria-hidden="true" /></button>
    </div>
    <div className="space-y-5 p-4 sm:p-6">
      {!detail && !error && <Loading label="Loading appointment details" lines={5} />}
      {error && <InlineError onRetry={() => setRevision((value) => value + 1)}>{error.message}</InlineError>}
      {detail && <>
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-lg font-bold">{detail.patient?.name ?? 'Patient unavailable'}</h3>
          {detail.patient && <p className="text-sm text-mf-muted">{detail.patient.age} years · {detail.patient.gender}</p>}</div><Badge status={detail.status} /></div>
        <dl className="grid gap-3 rounded-xl bg-mf-soft p-4 text-sm sm:grid-cols-2">
          {[["Date", `${day(detail.appointmentDate)} UTC`], ["Time", `${detail.startTime}–${detail.endTime} UTC`],
            ["Type", detail.type], ["Department", detail.department?.name ?? 'Unavailable']].map(([label, value]) =>
            <div key={label}><dt className="text-xs text-mf-muted">{label}</dt><dd className="mt-1 font-medium [overflow-wrap:anywhere]">{value}</dd></div>)}</dl>
        <div><h3 className="text-sm font-semibold">Reason for visit</h3><p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-mf-secondary [overflow-wrap:anywhere]">{detail.reason || 'No reason recorded.'}</p></div>
        {detail.status === 'Completed' && <section aria-label="Consultation record" className="space-y-3 border-t border-mf-border pt-4">
          <h3 className="text-sm font-semibold">{detail.consultationSource === 'structured' ? 'Finalized consultation' : 'Legacy consultation notes'}</h3>
          {detail.structuredConsultation ? <>
            {[['Diagnosis', 'diagnosis'], ['Symptoms', 'symptoms'], ['Clinical observations', 'clinicalObservations'],
              ['Clinical notes', 'clinicalNotes'], ['Treatment recommendations', 'treatmentRecommendations']].map(([label, key]) =>
              detail.structuredConsultation[key] && <div key={key}><h4 className="text-xs font-semibold text-mf-muted">{label}</h4><p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{detail.structuredConsultation[key]}</p></div>)}
            {detail.structuredConsultation.prescriptions?.length > 0 && <div><h4 className="text-xs font-semibold text-mf-muted">Prescriptions</h4><ul className="mt-1 list-inside list-disc space-y-1 text-sm">{detail.structuredConsultation.prescriptions.map((item, index) =>
              <li key={index} className="[overflow-wrap:anywhere]">{[item.medicineName, item.dosage, item.frequency, item.duration, item.route, item.instructions].filter(Boolean).join(' · ')}</li>)}</ul></div>}
            {detail.structuredConsultation.followUpDate && <p className="text-sm">Follow-up: {day(detail.structuredConsultation.followUpDate)} UTC</p>}
            {detail.structuredConsultation.finalizedAt && <p className="text-xs text-mf-muted">Finalized {new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(detail.structuredConsultation.finalizedAt))} UTC</p>}
          </> : <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{detail.consultationNotes || 'No consultation notes recorded.'}</p>}</section>}
        {detail.status === 'Pending' && <div className="flex flex-wrap gap-2 border-t border-mf-border pt-4">
          <Button disabled={busy} onClick={() => decide('Confirmed')}>Confirm appointment</Button>
          <Button disabled={busy} variant="quiet" onClick={() => decide('Rejected')}>Reject appointment</Button></div>}
        {detail.status === 'Confirmed' && <div className="border-t border-mf-border pt-4"><button type="button" onClick={() => { if (onNavigate('Consultations', id)) onClose(); }}
          className="inline-flex items-center gap-2 text-sm font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent">Open consultation draft <ArrowRight size={16} aria-hidden="true" /></button>
          <p className="mt-1 text-xs text-mf-muted">Review and save this appointment’s consultation.</p></div>}
        {canOpenFinalizedConsultation(detail.status, detail.consultationSource, detail.structuredConsultation) && <div className="flex flex-wrap items-start gap-3 border-t border-mf-border pt-4">
          <button type="button" onClick={() => { if (onNavigate('Consultations', id)) onClose(); }}
            className="inline-flex items-center gap-2 rounded-xl border border-mf-border px-3 py-2 text-sm font-semibold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent">Open finalized consultation <ArrowRight size={16} aria-hidden="true" /></button>
          {canDownloadPrescription(detail.status, detail.consultationSource, detail.structuredConsultation)
            && <DoctorPrescriptionDownload token={token} appointmentId={id} onLogout={onLogout} />}
        </div>}
        {actionError && <p role="alert" className="rounded-xl bg-mf-danger-soft p-3 text-sm text-mf-danger">{actionError}</p>}
      </>}
    </div>
  </dialog>;
}

export default function DoctorAppointments({ token, onNavigate, onLogout }) {
  const [filters, setFilters] = useState(initial);
  const [dates, setDates] = useState({ from: '', to: '' });
  const [dateError, setDateError] = useState('');
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState(null);
  const search = useDebouncedValue(filters.search.trim());
  const searching = search !== filters.search.trim();
  const query = { ...filters, search };
  const result = useList(token, query, revision, onLogout);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const change = (key, value) => setFilters((previous) => ({ ...previous, [key]: value, page: key === 'page' ? value : 1 }));
  const applyDates = (event) => { event.preventDefault(); const problem = appointmentDateError(dates.from, dates.to); setDateError(problem);
    if (!problem) setFilters((previous) => ({ ...previous, ...dates, page: 1 })); };
  const reset = () => { setFilters(initial); setDates({ from: '', to: '' }); setDateError(''); refresh(); };
  return <section aria-label="Doctor appointments" className="@container min-w-0 space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Your assigned appointments</p>
      <h2 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">Appointments</h2><p className="mt-1 text-sm text-mf-muted">Review visits and respond to pending requests. Dates and times use UTC.</p></div>
      <Button onClick={refresh} disabled={result.loading} aria-label="Refresh appointments"><RefreshCw size={16} aria-hidden="true" />Refresh</Button></header>
    <section aria-label="Appointment filters" className={panel}>
      <div className="grid min-w-0 gap-3 @3xl:grid-cols-[auto_minmax(0,1fr)] @3xl:items-end"><div role="group" aria-label="Appointment scope" className="flex flex-wrap gap-2">{scopes.map((scope) =>
        <button type="button" key={scope} onClick={() => change('scope', scope)} aria-pressed={filters.scope === scope}
          className={'min-h-10 rounded-xl px-3 py-2 text-sm font-semibold motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-mf-accent ' +
            (filters.scope === scope ? 'bg-mf-accent-soft text-mf-accent' : 'bg-mf-soft text-mf-muted hover:text-mf-text')}>{scope[0].toUpperCase() + scope.slice(1)}</button>)}</div>
      <div className="grid min-w-0 gap-3 @lg:grid-cols-2">
        <Field label="Search patient name"><span className="relative block"><Search size={16} aria-hidden="true" className="absolute left-3 top-3 text-mf-muted" />
          <input type="search" className={inputClass + ' pl-9'} value={filters.search} maxLength={80} onChange={(event) => change('search', event.target.value)} placeholder="Patient name" /></span></Field>
        <Field label="Status"><select className={inputClass} value={filters.status} onChange={(event) => change('status', event.target.value)}><option value="">All statuses</option>
          {[...statuses, 'Unknown'].map((status) => <option key={status}>{status}</option>)}</select></Field>
      </div></div>
      <form onSubmit={applyDates} className="mt-3 grid items-end gap-3 border-t border-mf-border pt-3 @lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <Field label="From (UTC)"><input type="date" className={inputClass} value={dates.from} onChange={(event) => setDates((previous) => ({ ...previous, from: event.target.value }))} /></Field>
        <Field label="To (UTC)"><input type="date" className={inputClass} value={dates.to} onChange={(event) => setDates((previous) => ({ ...previous, to: event.target.value }))} /></Field>
        <Button type="submit">Apply dates</Button></form>
      {dateError && <p role="alert" className="mt-2 text-sm text-mf-danger">{dateError}</p>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-mf-muted">Date range includes both UTC calendar days.</p><Button variant="quiet" onClick={reset}><RotateCcw size={15} aria-hidden="true" />Reset</Button></div>
    </section>
    {result.error && <InlineError onRetry={refresh}>{result.error.message}</InlineError>}
    <section aria-label="Appointment results" aria-busy={result.loading || searching} className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Results</h3>{result.value && <p role="status" className="text-sm text-mf-muted">{result.value.pagination.total.toLocaleString('en-IN')} matching {result.value.pagination.total === 1 ? 'appointment' : 'appointments'}</p>}</div>
      {(result.loading || searching) && <Loading label="Loading appointments" lines={5} />}
      {!result.loading && !searching && result.value && (result.value.data.length ? <ul className="mt-4 divide-y divide-mf-border">{result.value.data.map((row) =>
        <li key={row.id} className="flex min-w-0 flex-col items-start gap-3 py-4 first:pt-0 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 w-full flex-1"><p className="font-semibold [overflow-wrap:anywhere]">{row.patient.name}</p><p className="mt-1 text-xs text-mf-muted [overflow-wrap:anywhere]"><CalendarDays size={14} className="mr-1 inline" aria-hidden="true" />{day(row.appointmentDate)} UTC · {row.startTime}–{row.endTime} UTC</p>
            <p className="mt-1 text-xs text-mf-muted [overflow-wrap:anywhere]">{row.type} · {row.department.name}</p></div>
          <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:shrink-0 sm:justify-end"><Badge status={row.status} /><button type="button" onClick={() => setSelected(row.id)}
            className="rounded-xl border border-mf-border px-3 py-2 text-xs font-semibold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent" aria-label={`View appointment for ${row.patient.name}`}>View details</button></div>
        </li>)}</ul> : <div className="mt-4"><Empty>No appointments match these filters.</Empty></div>)}
      {result.value && !result.loading && !searching && <Pager pagination={result.value.pagination} label="Doctor appointments" disabled={result.loading} onPage={(page) => change('page', page)} />}
    </section>
    {selected && <DetailDialog key={selected} id={selected} token={token} onClose={() => setSelected(null)} onChanged={refresh} onNavigate={onNavigate} onLogout={onLogout} />}
  </section>;
}
