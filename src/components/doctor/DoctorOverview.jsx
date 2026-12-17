import { useEffect, useState } from 'react';
import { CalendarDays, CheckCircle2, Clock3, RefreshCw, UsersRound, ArrowRight, ClipboardPlus } from 'lucide-react';
import { doctorOverviewRequest } from './doctorOverviewApi.js';
import { doctorDescriptor } from './doctorDisplay.js';

const formatCount = (value) => value.toLocaleString('en-IN');
const formatDay = (value) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
  .format(new Date(value.slice(0, 10) + 'T00:00:00Z'));
const formatStamp = (value) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) + ' UTC';
const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-6';

function useOverview(token, onLogout) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    doctorOverviewRequest(token, controller.signal).then((value) => {
      if (!controller.signal.aborted) setResult({ revision, value, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setResult({ revision, value: null, error });
    });
    return () => controller.abort();
  }, [token, onLogout, revision]);
  return { value: result?.revision === revision ? result.value : null,
    error: result?.revision === revision ? result.error : null,
    loading: result?.revision !== revision, refresh: () => setRevision((value) => value + 1) };
}

function Metric({ label, value, detail, icon: Icon }) {
  return <article className={panel + ' motion-safe:transition-[transform,box-shadow] motion-safe:duration-200 hover:shadow-md'}>
    <div className="flex items-start justify-between gap-3"><p className="text-sm font-medium text-mf-muted">{label}</p>
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><Icon size={19} aria-hidden="true" /></span></div>
    <p className="mt-3 text-3xl font-bold tabular-nums tracking-tight">{formatCount(value)}</p>
    <p className="mt-1 text-xs text-mf-muted">{detail}</p>
  </article>;
}

function ActivityChart({ buckets }) {
  const [selected, setSelected] = useState(6);
  const active = buckets[Math.min(selected, buckets.length - 1)];
  const maximum = Math.max(1, ...buckets.map((row) => row.scheduled));
  const step = Math.max(1, Math.ceil(maximum / 4));
  const axisMaximum = step * 4;
  return <section aria-label="Last seven UTC days appointment activity" className={panel}>
    <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-base font-bold">Appointment activity</h3>
      <p className="text-xs text-mf-muted">Last 7 UTC days · by appointment date</p></div>
    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-mf-muted"><span><i className="mr-1.5 inline-block size-2.5 rounded-full bg-mf-accent" />Scheduled</span>
      <span><i className="mr-1.5 inline-block size-2.5 rounded-full bg-mf-success" />Completed</span></div>
    <div className="mt-5 grid min-w-0 grid-cols-[2rem_minmax(0,1fr)] gap-2" aria-label="Scheduled and completed appointments by UTC day">
      <div aria-hidden="true" className="flex h-64 flex-col justify-between pb-px text-right text-[10px] tabular-nums text-mf-muted sm:text-xs">
        {[4, 3, 2, 1, 0].map((index) => <span key={index}>{formatCount(step * index)}</span>)}
      </div>
      <div className="min-w-0">
        <div role="group" aria-label="Choose a UTC date to inspect" className="relative grid h-64 min-w-0 grid-cols-7 border-b border-mf-border">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex flex-col justify-between">
            {[4, 3, 2, 1, 0].map((index) => <span key={index} className="border-t border-mf-border/60" />)}
          </div>
          {buckets.map((row, index) => <button type="button" key={row.date} onClick={() => setSelected(index)}
            aria-pressed={active.date === row.date} aria-label={`${formatDay(row.date)} UTC: ${row.scheduled} scheduled, ${row.completed} completed`}
            className={'relative z-10 flex h-full min-w-0 items-end justify-center gap-0.5 rounded-t-lg px-0.5 motion-safe:transition-colors hover:bg-mf-soft/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-mf-accent sm:gap-1 ' +
              (active.date === row.date ? 'bg-mf-accent-soft/60 ring-1 ring-inset ring-mf-accent-line' : '')}>
            <span aria-hidden="true" className="w-[35%] max-w-5 rounded-t-sm bg-mf-accent" style={{ height: row.scheduled ? `${Math.max(2, row.scheduled / axisMaximum * 100)}%` : 0 }} />
            <span aria-hidden="true" className="w-[35%] max-w-5 rounded-t-sm bg-mf-success" style={{ height: row.completed ? `${Math.max(2, row.completed / axisMaximum * 100)}%` : 0 }} />
          </button>)}
        </div>
        <div aria-hidden="true" className="grid grid-cols-7 pt-2 text-center text-[10px] text-mf-muted sm:text-xs">
          {buckets.map((row) => <span key={row.date} className="min-w-0"><span className="sm:hidden">{Number(row.date.slice(-2))}</span><span className="hidden sm:inline">{new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(row.date + 'T00:00:00Z'))}</span></span>)}
        </div>
      </div>
    </div>
    <div role="status" className="mt-4 flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-mf-border pt-4 text-sm">
      <strong>{formatDay(active.date)} UTC</strong><span>{formatCount(active.scheduled)} scheduled</span><span>{formatCount(active.completed)} completed</span>
    </div>
  </section>;
}

function StatusBadge({ status }) {
  const tone = status === 'Confirmed' ? 'bg-mf-info-soft text-mf-info' : status === 'Pending' ? 'bg-mf-warn-soft text-mf-warn'
    : status === 'Completed' ? 'bg-mf-success-soft text-mf-success' : 'bg-mf-soft text-mf-muted';
  return <span className={'rounded-full px-2.5 py-1 text-xs font-semibold ' + tone}>{status}</span>;
}

function AppointmentList({ title, list, description, empty, onNavigate }) {
  return <section className={panel} aria-label={title}>
    <div className="flex items-start justify-between gap-3"><div><h3 className="font-bold">{title}</h3><p className="mt-1 text-xs text-mf-muted">{description}</p></div>
      <span className="rounded-xl bg-mf-accent-soft px-2.5 py-1 text-sm font-bold tabular-nums text-mf-accent" aria-label={`${list.total} total`}>{formatCount(list.total)}</span></div>
    {list.data.length ? <><ul className="mt-4 divide-y divide-mf-border">{list.data.map((row) => <li key={row.id} className="flex min-w-0 flex-wrap items-start justify-between gap-2 py-3 first:pt-0">
      <div className="min-w-0 flex-1"><p className="text-sm font-semibold [overflow-wrap:anywhere]">{row.patient.name}</p>
        <p className="mt-0.5 text-xs text-mf-muted">{formatDay(row.appointmentDate)} UTC · {row.startTime}–{row.endTime} UTC</p></div><StatusBadge status={row.status} /></li>)}</ul>
      {list.total > list.data.length && <p className="border-t border-mf-border pt-3 text-xs text-mf-muted">Showing {list.data.length} of {formatCount(list.total)}. Open Appointments for the full list.</p>}</>
      : <p className="mt-5 rounded-xl bg-mf-soft p-4 text-sm text-mf-muted">{empty}</p>}
    <button type="button" onClick={() => onNavigate('Appointments')} className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent">Open Appointments <ArrowRight size={15} aria-hidden="true" /></button>
  </section>;
}

export default function DoctorOverview({ token, user, onNavigate, onLogout }) {
  const { value, error, loading, refresh } = useOverview(token, onLogout);
  return <div className="min-w-0 space-y-6">
    <section className={panel + ' bg-gradient-to-br from-mf-surface to-mf-accent-soft'}>
      <div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">MediFlow doctor overview</p>
        <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Welcome, {value?.doctor.name || user?.name || 'Doctor'}</h2>
        {value && <p className="mt-2 text-sm text-mf-muted">{doctorDescriptor(value.doctor.specialization, value.doctor.department?.name)}</p>}
        {value && <p className="mt-3 text-xs text-mf-muted">Updated {formatStamp(value.generatedAt)}</p>}
      </div><div className="flex flex-wrap items-center gap-2">
        {value && <span className={'rounded-full px-3 py-1.5 text-xs font-semibold ' + (value.doctor.availabilityStatus === 'Available' ? 'bg-mf-success-soft text-mf-success' : 'bg-mf-warn-soft text-mf-warn')}>{value.doctor.availabilityStatus}</span>}
        <button type="button" onClick={refresh} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-mf-border bg-mf-surface px-3 py-2 text-sm font-semibold hover:bg-mf-soft disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-mf-accent"><RefreshCw size={16} aria-hidden="true" />Refresh</button>
      </div></div>
    </section>
    {loading && <div role="status" aria-label="Loading doctor overview" className="space-y-5 motion-safe:animate-pulse"><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((key) => <div key={key} className={panel + ' h-36 bg-mf-soft'} />)}</div><div className={panel + ' h-64 bg-mf-soft'} /></div>}
    {error && <section role="alert" className={panel}><p className="font-semibold">Doctor overview unavailable</p><p className="mt-1 text-sm text-mf-muted">{error.message}</p><button type="button" onClick={refresh} className="mt-3 rounded-xl bg-mf-accent px-4 py-2 text-sm font-semibold text-mf-on-accent focus-visible:outline-2 focus-visible:outline-mf-accent">Retry</button></section>}
    {value && <>
      <section aria-label="Doctor overview metrics"><div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-bold">Your activity</h3><p className="text-xs text-mf-muted">Today: {formatDay(value.today.date)} UTC · Last 30 days: {formatDay(value.last30Days.from)}–{formatDay(value.last30Days.to)} UTC</p></div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><Metric label="Today's appointments" value={value.today.total} detail="All statuses · today UTC" icon={CalendarDays} />
          <Metric label="Pending requests" value={value.pendingRequests.total} detail="Current pending · all dates" icon={Clock3} />
          <Metric label="Completed consultations" value={value.last30Days.completedConsultations} detail="Last 30 UTC days · appointment date" icon={CheckCircle2} />
          <Metric label="Unique patients seen" value={value.last30Days.distinctCompletedPatients} detail="Completed visits · last 30 UTC days" icon={UsersRound} /></div></section>
      <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"><ActivityChart buckets={value.last7Days.buckets} />
        <section className={panel}><h3 className="font-bold">Quick navigation</h3><p className="mt-1 text-xs text-mf-muted">Open your clinical workspace</p><div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-1">
          {[["Appointments", CalendarDays, "Review your assigned visits"], ["My Patients", UsersRound, "View your patient history"],
            ["Consultations", ClipboardPlus, "Manage clinical records"], ["Availability", Clock3, "Manage your schedule"]].map(([page, Icon, description]) =>
            <button key={page} type="button" onClick={() => onNavigate(page)} className="flex min-w-0 items-center gap-3 rounded-xl border border-mf-border px-3 py-2.5 text-left motion-safe:transition-colors hover:border-mf-accent-line hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-mf-accent-soft text-mf-accent"><Icon size={18} aria-hidden="true" /></span>
              <span className="min-w-0 flex-1"><strong className="block text-sm">{page}</strong><span className="block text-xs text-mf-muted">{description}</span></span><ArrowRight size={15} className="shrink-0 text-mf-accent" aria-hidden="true" />
            </button>)}</div></section></div>
      <div className="grid min-w-0 items-start gap-5 md:grid-cols-2 xl:grid-cols-3">
        <AppointmentList title="Today's schedule" description={`${formatDay(value.today.date)} UTC · Pending and confirmed`} empty="No appointments are scheduled for today." list={value.today.schedule} onNavigate={onNavigate} />
        <AppointmentList title="Upcoming appointments" description="Pending and confirmed · from now UTC" empty="No upcoming appointments are scheduled." list={value.upcoming} onNavigate={onNavigate} />
        <AppointmentList title="Pending requests" description="All dates · earliest first" empty="No appointment requests need a response." list={value.pendingRequests} onNavigate={onNavigate} />
      </div>
    </>}
  </div>;
}
