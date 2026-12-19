import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, CalendarDays, ClipboardList, CreditCard, FileHeart, Pill, RefreshCw } from 'lucide-react';
import { formatPatientPaise, formatPatientUtc, patientOverviewRequest } from './patientOverviewApi.js';
import { appointmentStatusTone } from './patientAppointmentsApi.js';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-6';
const initial = { value: null, error: null, loading: true };
const number = (value) => value.toLocaleString('en-IN');

function useResource(key, token, onLogout) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState({ ...initial, revision: 0 });
  useEffect(() => {
    const controller = new AbortController();
    patientOverviewRequest(key, token, controller.signal).then((value) => {
      if (!controller.signal.aborted) setResult({ revision, value, error: null, loading: false });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setResult({ revision, value: null, error, loading: false });
    });
    return () => controller.abort();
  }, [key, token, onLogout, revision]);
  const retry = useCallback(() => setRevision((value) => value + 1), []);
  return { ...result, loading: result.revision !== revision || result.loading, retry };
}

function Resource({ title, resource, children }) {
  return <section className={panel} aria-label={title}>
    <h3 className="text-sm font-bold text-mf-muted">{title}</h3>
    {resource.loading ? <div role="status" aria-label={`Loading ${title}`} className="mt-3 h-9 w-28 rounded-lg bg-mf-skeleton motion-safe:animate-pulse" />
      : resource.error ? <div role="alert" className="mt-3"><p className="text-sm text-mf-muted">{resource.error.message}</p><button type="button" onClick={resource.retry} className="mt-2 text-sm font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent">Retry {title.toLowerCase()}</button></div>
        : children(resource.value)}
  </section>;
}

function AppointmentRow({ appointment }) {
  return <li className="flex min-w-0 flex-wrap items-start justify-between gap-2 border-b border-mf-border py-3 last:border-0">
    <div className="min-w-0"><p className="text-sm font-semibold [overflow-wrap:anywhere]">{appointment.doctor?.name || 'Doctor unavailable'}</p>
      <p className="mt-1 text-xs text-mf-muted">{formatPatientUtc(appointment.appointmentDate)} · {appointment.startTime}–{appointment.endTime} UTC</p>
      {appointment.department?.name && <p className="mt-1 text-xs text-mf-muted [overflow-wrap:anywhere]">{appointment.department.name}</p>}</div>
    <span className={'rounded-full px-2.5 py-1 text-xs font-semibold ' + appointmentStatusTone(appointment.status)}>{appointment.status}</span>
  </li>;
}

export default function PatientOverview({ token, user, onNavigate, onLogout }) {
  const overview = useResource('overview', token, onLogout);
  const billing = useResource('billing', token, onLogout);
  const records = useResource('records', token, onLogout);
  const prescriptions = useResource('prescriptions', token, onLogout);
  const refresh = () => { overview.retry(); billing.retry(); records.retry(); prescriptions.retry(); };
  const data = overview.value;
  return <div className="min-w-0 space-y-6">
    <section className={panel + ' bg-gradient-to-br from-mf-surface to-mf-accent-soft'}>
      <div className="flex flex-wrap items-start justify-between gap-4"><div>
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">MediFlow patient overview</p>
        <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Welcome, {data?.patient.name || user?.name || 'Patient'}</h2>
        <p className="mt-2 text-sm text-mf-muted">Your appointments and released records in one place.</p>
        {data && <p className="mt-2 text-xs text-mf-muted">Updated {formatPatientUtc(data.generatedAt)}</p>}
      </div><button type="button" onClick={refresh} className="inline-flex items-center gap-2 rounded-xl border border-mf-border bg-mf-surface px-3 py-2 text-sm font-semibold hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><RefreshCw size={16} aria-hidden="true" />Refresh</button></div>
    </section>
    <section aria-label="Patient summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Resource title="Total appointments" resource={overview}>{(value) => <p className="mt-2 text-3xl font-bold tabular-nums">{number(value.appointmentCounts.total)}</p>}</Resource>
      <Resource title="Upcoming appointments" resource={overview}>{(value) => <p className="mt-2 text-3xl font-bold tabular-nums">{number(value.appointmentCounts.upcoming)}</p>}</Resource>
      <Resource title="Outstanding balance" resource={billing}>{(value) => <p className="mt-2 break-words text-2xl font-bold tabular-nums">{formatPatientPaise(value.totalOutstandingPaise)}</p>}</Resource>
      <Resource title="Released medical records" resource={records}>{(value) => <p className="mt-2 text-3xl font-bold tabular-nums">{number(value)}</p>}</Resource>
    </section>
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section className={panel} aria-label="Next appointment"><h3 className="font-bold">Next appointment</h3>
        {overview.loading ? <p role="status" className="mt-4 text-sm text-mf-muted">Loading appointment…</p>
          : overview.error ? <p className="mt-4 text-sm text-mf-muted">Appointment information unavailable.</p>
            : data.upcoming.next ? <div className="mt-4"><AppointmentRow appointment={data.upcoming.next} /><button type="button" onClick={() => onNavigate('My Appointments')} className="mt-3 text-sm font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent">View appointments <ArrowRight size={14} className="inline" aria-hidden="true" /></button></div>
              : <p className="mt-4 rounded-xl bg-mf-soft p-4 text-sm text-mf-muted">No upcoming appointment is scheduled.</p>}
      </section>
      <section className={panel} aria-label="Appointment status"><h3 className="font-bold">Appointment status</h3>
        {overview.loading ? <p role="status" className="mt-4 text-sm text-mf-muted">Loading status…</p>
          : overview.error ? <p className="mt-4 text-sm text-mf-muted">Status information unavailable.</p>
            : <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">{['pending', 'confirmed', 'completed', 'cancelled', 'rejected'].map((key) => <div key={key} className="rounded-xl bg-mf-soft p-3"><dt className="capitalize text-mf-muted">{key}</dt><dd className="mt-1 text-xl font-bold tabular-nums">{number(data.appointmentCounts[key])}</dd></div>)}</dl>}
      </section>
    </div>
    <div className="grid min-w-0 gap-5 lg:grid-cols-2">
      <section className={panel} aria-label="Upcoming visits"><div className="flex items-baseline justify-between gap-3"><h3 className="font-bold">Upcoming visits</h3>{data && <span className="text-sm font-semibold text-mf-accent">{number(data.upcoming.total)} total</span>}</div>
        {overview.loading ? <p role="status" className="mt-4 text-sm text-mf-muted">Loading visits…</p> : overview.error ? <p className="mt-4 text-sm text-mf-muted">Visits unavailable.</p>
          : data.upcoming.data.length ? <ul className="mt-3">{data.upcoming.data.map((row) => <AppointmentRow key={row._id} appointment={row} />)}</ul>
            : <p className="mt-4 rounded-xl bg-mf-soft p-4 text-sm text-mf-muted">No upcoming visits.</p>}
      </section>
      <section className={panel} aria-label="Recent appointments"><h3 className="font-bold">Recent appointments</h3>
        {overview.loading ? <p role="status" className="mt-4 text-sm text-mf-muted">Loading history…</p> : overview.error ? <p className="mt-4 text-sm text-mf-muted">History unavailable.</p>
          : data.recentHistory.data.length ? <ul className="mt-3">{data.recentHistory.data.map((row) => <AppointmentRow key={row._id} appointment={row} />)}</ul>
            : <p className="mt-4 rounded-xl bg-mf-soft p-4 text-sm text-mf-muted">No past appointment activity.</p>}
      </section>
    </div>
    <section className={panel} aria-label="Quick navigation"><h3 className="font-bold">Quick navigation</h3><div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      {[["Book Appointment", CalendarDays], ["My Appointments", ClipboardList], ["Medical Records", FileHeart], ["My Prescriptions", Pill], ["Billing & Payments", CreditCard]].map(([page, Icon]) =>
        <button key={page} type="button" onClick={() => onNavigate(page)} className="flex items-center gap-3 rounded-xl border border-mf-border p-3 text-left text-sm font-semibold hover:border-mf-accent-line hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><Icon size={19} className="shrink-0 text-mf-accent" aria-hidden="true" />{page}</button>)}</div>
      <div className="mt-4 flex flex-wrap gap-4 text-sm"><span>Released prescriptions: {prescriptions.loading ? 'Loading…' : prescriptions.error ? <button type="button" onClick={prescriptions.retry} className="text-mf-accent underline">Unavailable · Retry</button> : <strong>{number(prescriptions.value)}</strong>}</span></div>
    </section>
  </div>;
}
