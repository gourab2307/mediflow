import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CalendarDays, ChevronLeft, ChevronRight, RefreshCw, Search } from 'lucide-react';
import { formatPatientUtc, patientOverviewRequest } from './patientOverviewApi.js';
import { appointmentFilterError, appointmentQuery, appointmentScopes, appointmentStatuses,
  appointmentStatusTone, initialAppointmentFilters, patientAppointmentsRequest } from './patientAppointmentsApi.js';
import PatientAppointmentDetail from './PatientAppointmentDetail.jsx';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-6';
const input = 'mt-1 w-full min-w-0 rounded-xl border border-mf-border bg-mf-surface px-3 py-2.5 text-sm text-mf-text focus-visible:outline-2 focus-visible:outline-mf-accent';
const number = (value) => value.toLocaleString('en-IN');

function AppointmentCard({ row, onSelect }) {
  return <article data-appointment-id={row._id} className={panel}>
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h4 className="font-bold [overflow-wrap:anywhere]">{row.doctor?.name || 'Doctor unavailable'}</h4>
      <p className="mt-0.5 text-sm text-mf-muted">{row.doctor?.specialization || 'Specialization unavailable'}</p></div>
      <span className={'rounded-full px-2.5 py-1 text-xs font-semibold ' + appointmentStatusTone(row.status)}>{row.status}</span></div>
    <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-xs text-mf-muted">Department</dt><dd className="mt-1 font-medium">{row.department?.name || 'Department unavailable'}</dd></div>
      <div><dt className="text-xs text-mf-muted">Appointment date</dt><dd className="mt-1 font-medium">{formatPatientUtc(row.appointmentDate)}</dd></div>
      <div><dt className="text-xs text-mf-muted">Time</dt><dd className="mt-1 font-medium tabular-nums">{row.startTime}–{row.endTime} UTC</dd></div>
      <div><dt className="text-xs text-mf-muted">Type</dt><dd className="mt-1 font-medium">{row.type}</dd></div></dl>
    <button type="button" onClick={(event) => onSelect(row._id, event.currentTarget)}
      className="mt-4 rounded-xl border border-mf-border px-3 py-2 text-sm font-semibold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent">View details</button>
  </article>;
}

export default function PatientAppointments({ token, onLogout, onNavigate }) {
  const [filters, setFilters] = useState(initialAppointmentFilters);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState(null);
  const [overview, setOverview] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const detailTrigger = useRef(null);
  const refreshButton = useRef(null);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(filters.search), 300);
    return () => clearTimeout(timer);
  }, [filters.search]);
  const effective = useMemo(() => ({ scope: filters.scope, status: filters.status,
    search: debouncedSearch, from: filters.from, to: filters.to, page: filters.page }),
  [filters.scope, filters.status, debouncedSearch, filters.from, filters.to, filters.page]);
  const validation = appointmentFilterError(effective);
  const key = appointmentQuery(effective) + ':' + revision;
  useEffect(() => {
    if (appointmentFilterError(effective)) return;
    const controller = new AbortController();
    patientAppointmentsRequest(effective, token, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      const lastPage = Math.max(1, data.pagination.totalPages);
      if (effective.page > lastPage) { setFilters((current) => ({ ...current, page: lastPage })); return; }
      setList({ key, data, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setList({ key, data: null, error });
    });
    return () => controller.abort();
  }, [effective, key, token, onLogout]);
  useEffect(() => {
    const controller = new AbortController();
    patientOverviewRequest('overview', token, controller.signal).then((data) => {
      if (!controller.signal.aborted) setOverview({ revision, data, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setOverview({ revision, data: null, error });
    });
    return () => controller.abort();
  }, [revision, token, onLogout]);
  const change = (patch) => setFilters((current) => ({ ...current, ...patch, page: 1 }));
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const reset = () => { setFilters({ ...initialAppointmentFilters }); setDebouncedSearch(''); setRevision((value) => value + 1); };
  const stats = overview?.revision === revision ? overview : null;
  const settled = list?.key === key && filters.search === debouncedSearch;
  const data = settled ? list.data : null;
  const listError = settled ? list.error : null;
  return <div className="min-w-0 space-y-6">
    <section className={panel + ' bg-gradient-to-br from-mf-surface to-mf-accent-soft'}><div className="flex flex-wrap items-start justify-between gap-4"><div>
      <p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Patient appointments</p><h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">My Appointments</h2>
      <p className="mt-2 text-sm text-mf-muted">Review your scheduled visits and appointment history. Dates and times are UTC.</p></div>
      <div className="flex flex-wrap gap-2"><button ref={refreshButton} type="button" onClick={refresh} className="inline-flex items-center gap-2 rounded-xl border border-mf-border bg-mf-surface px-3 py-2 text-sm font-semibold hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><RefreshCw size={16} aria-hidden="true" />Refresh</button>
        <button type="button" onClick={() => onNavigate('Book Appointment')} className="inline-flex items-center gap-2 rounded-xl bg-mf-accent px-3 py-2 text-sm font-semibold text-mf-on-accent focus-visible:outline-2 focus-visible:outline-mf-accent"><CalendarDays size={16} aria-hidden="true" />Book Appointment</button></div></div></section>
    <section aria-label="Overall appointment statistics"><div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-bold">All appointment activity</h3><p className="text-xs text-mf-muted">Overall counts, independent of filters</p></div>
      {!stats ? <div role="status" aria-label="Loading appointment statistics" className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((index) => <div key={index} className={panel + ' h-24 bg-mf-skeleton motion-safe:animate-pulse'} />)}</div>
        : stats.error ? <div role="alert" className={panel}><p className="text-sm text-mf-muted">Statistics unavailable. {stats.error.message}</p><button type="button" onClick={refresh} className="mt-2 text-sm font-semibold text-mf-accent hover:underline">Retry statistics</button></div>
          : <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[['Total', 'total'], ['Upcoming', 'upcoming'], ['Pending', 'pending'], ['Confirmed', 'confirmed'], ['Completed', 'completed'], ['Cancelled', 'cancelled'], ['Rejected', 'rejected']].map(([label, field]) =>
            <div key={field} className={panel + (field === 'total' ? ' col-span-2 lg:col-span-1' : '')}><p className="text-xs font-semibold text-mf-muted">{label}</p><p className="mt-2 text-2xl font-bold tabular-nums">{number(stats.data.appointmentCounts[field])}</p></div>)}</div>}</section>
    <section className={panel} aria-label="Appointment filters"><div className="flex flex-wrap items-baseline justify-between gap-3"><h3 className="font-bold">Filter appointments</h3><button type="button" onClick={reset} className="text-sm font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent">Reset filters</button></div>
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Appointment scope">{appointmentScopes.map((scope) => <button key={scope} type="button" onClick={() => change({ scope })} aria-pressed={filters.scope === scope}
        className={'rounded-xl px-3 py-2 text-sm font-semibold capitalize focus-visible:outline-2 focus-visible:outline-mf-accent ' + (filters.scope === scope ? 'bg-mf-accent text-mf-on-accent' : 'bg-mf-soft text-mf-muted hover:text-mf-text')}>{scope}</button>)}</div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><label className="min-w-0 text-xs font-semibold text-mf-muted">Doctor or specialization<div className="relative"><Search size={16} className="pointer-events-none absolute left-3 top-4 text-mf-muted" aria-hidden="true" /><input value={filters.search} maxLength={80} onChange={(event) => change({ search: event.target.value })} placeholder="Search doctors" className={input + ' pl-9'} /></div></label>
        <label className="min-w-0 text-xs font-semibold text-mf-muted">Status<select value={filters.status} onChange={(event) => change({ status: event.target.value })} className={input}><option value="">All statuses</option>{appointmentStatuses.map((status) => <option key={status} value={status}>{status}</option>)}</select></label>
        <label className="min-w-0 text-xs font-semibold text-mf-muted">From · UTC<input type="date" value={filters.from} onChange={(event) => change({ from: event.target.value })} className={input} /></label>
        <label className="min-w-0 text-xs font-semibold text-mf-muted">To · UTC<input type="date" value={filters.to} onChange={(event) => change({ to: event.target.value })} className={input} /></label></div>
      {validation && <p role="alert" className="mt-3 text-sm text-mf-danger">{validation}</p>}
    </section>
    <section aria-label="Filtered appointments"><div className="mb-3 flex flex-wrap items-baseline justify-between gap-3"><div><h3 className="font-bold">Results</h3><p className="text-xs text-mf-muted">Filtered list total; overall statistics above do not change with filters.</p></div>
      {data && <span className="text-sm font-semibold text-mf-accent">{number(data.pagination.total)} {data.pagination.total === 1 ? 'result' : 'results'}</span>}</div>
      {validation ? <p className={panel + ' text-sm text-mf-muted'}>Correct the UTC date range to view results.</p>
        : !settled ? <div role="status" aria-label="Loading appointments" className="grid gap-4 md:grid-cols-2">{[0, 1, 2, 3].map((index) => <div key={index} className={panel + ' h-48 bg-mf-skeleton motion-safe:animate-pulse'} />)}</div>
          : listError ? <div role="alert" className={panel}><p className="font-bold">Appointments unavailable</p><p className="mt-1 text-sm text-mf-muted">{listError.message}</p><button type="button" onClick={refresh} className="mt-3 text-sm font-semibold text-mf-accent hover:underline">Retry</button></div>
            : data.data.length ? <div className="grid gap-4 md:grid-cols-2">{data.data.map((row) => <AppointmentCard key={row._id} row={row}
              onSelect={(id, trigger) => { detailTrigger.current = trigger; setSelectedId(id); }} />)}</div>
              : <div className={panel}><p className="text-sm text-mf-muted">No appointments match these filters.</p><button type="button" onClick={reset} className="mt-3 text-sm font-semibold text-mf-accent hover:underline">Clear filters <ArrowRight size={15} className="inline" aria-hidden="true" /></button></div>}
      {data && data.pagination.totalPages > 1 && <nav aria-label="Appointment pages" className="mt-5 flex items-center justify-between gap-3"><button type="button" disabled={filters.page <= 1} onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))} className="inline-flex items-center gap-1 rounded-xl border border-mf-border px-3 py-2 text-sm disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent"><ChevronLeft size={16} aria-hidden="true" />Previous</button>
        <span className="text-center text-sm text-mf-muted">Page {filters.page} of {data.pagination.totalPages}</span><button type="button" disabled={filters.page >= data.pagination.totalPages} onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))} className="inline-flex items-center gap-1 rounded-xl border border-mf-border px-3 py-2 text-sm disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent">Next<ChevronRight size={16} aria-hidden="true" /></button></nav>}
    </section>
    {selectedId && <PatientAppointmentDetail id={selectedId} token={token} returnFocusRef={detailTrigger} fallbackFocusRef={refreshButton}
      onClose={() => setSelectedId(null)} onChanged={refresh} onLogout={onLogout} />}
  </div>;
}
