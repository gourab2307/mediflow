import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FileHeart, RefreshCw, Search } from 'lucide-react';
import { departmentsRequest } from './patientDoctorsApi.js';
import { formatPatientUtc, patientOverviewRequest } from './patientOverviewApi.js';
import { initialMedicalRecordFilters, medicalRecordFilterError, medicalRecordQuery,
  patientMedicalRecordsRequest } from './patientMedicalRecordsApi.js';
import PatientMedicalRecordDetail from './PatientMedicalRecordDetail.jsx';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-6';
const input = 'mt-1 w-full min-w-0 rounded-xl border border-mf-border bg-mf-surface px-3 py-2.5 text-sm text-mf-text focus-visible:outline-2 focus-visible:outline-mf-accent';

function RecordCard({ record, onSelect }) {
  return <article className={panel}>
    <div className="flex min-w-0 items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><FileHeart size={19} aria-hidden="true" /></span>
      <div className="min-w-0"><h4 className="font-bold [overflow-wrap:anywhere]">{record.doctor?.name || 'Doctor unavailable'}</h4><p className="text-sm text-mf-muted [overflow-wrap:anywhere]">{record.doctor?.specialization || 'Specialization unavailable'} · {record.department?.name || 'Department unavailable'}</p></div></div>
    <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-xs text-mf-muted">Consultation date</dt><dd className="mt-1 font-semibold">{formatPatientUtc(record.consultationDate)}</dd></div>
      <div><dt className="text-xs text-mf-muted">Prescriptions</dt><dd className="mt-1 font-semibold">{record.prescriptions.length}</dd></div>
      <div><dt className="text-xs text-mf-muted">Follow-up</dt><dd className="mt-1 font-semibold">{record.followUpDate ? formatPatientUtc(record.followUpDate) : 'Not scheduled'}</dd></div></dl>
    <div className="mt-4 border-t border-mf-border pt-4"><p className="text-xs font-semibold text-mf-muted">Diagnosis</p><p className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{record.diagnosis}</p></div>
    <button type="button" onClick={(event) => onSelect(record.id, event.currentTarget)} className="mt-4 rounded-xl border border-mf-border px-3 py-2 text-sm font-semibold text-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent">View released record</button>
  </article>;
}

export default function PatientMedicalRecords({ token, onLogout, onNavigate }) {
  const [filters, setFilters] = useState(initialMedicalRecordFilters);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState(null);
  const [overall, setOverall] = useState(null);
  const [departments, setDepartments] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const detailTrigger = useRef(null);
  const refreshButton = useRef(null);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(filters.search), 300);
    return () => clearTimeout(timer);
  }, [filters.search]);
  const effective = useMemo(() => ({ page: filters.page, search: debouncedSearch,
    departmentId: filters.departmentId, from: filters.from, to: filters.to }),
  [filters.page, debouncedSearch, filters.departmentId, filters.from, filters.to]);
  const validation = medicalRecordFilterError(effective);
  const key = medicalRecordQuery(effective) + ':' + revision;
  useEffect(() => {
    if (medicalRecordFilterError(effective)) return;
    const controller = new AbortController();
    patientMedicalRecordsRequest(effective, token, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      const last = Math.max(1, data.pagination.totalPages);
      if (effective.page > last) { setFilters((current) => ({ ...current, page: last })); return; }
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
    patientOverviewRequest('records', token, controller.signal).then((total) => {
      if (!controller.signal.aborted) setOverall({ revision, total, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setOverall({ revision, total: null, error });
    });
    return () => controller.abort();
  }, [revision, token, onLogout]);
  useEffect(() => {
    const controller = new AbortController();
    departmentsRequest(token, controller.signal).then((data) => {
      if (!controller.signal.aborted) setDepartments({ data, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setDepartments({ data: null, error });
    });
    return () => controller.abort();
  }, [revision, token, onLogout]);
  const settled = list?.key === key && filters.search === debouncedSearch;
  const data = settled ? list.data : null;
  const listError = settled ? list.error : null;
  const overallResult = overall?.revision === revision ? overall : null;
  const change = (patch) => setFilters((current) => ({ ...current, ...patch, page: 1 }));
  const refresh = () => setRevision((value) => value + 1);
  const reset = () => { setFilters({ ...initialMedicalRecordFilters }); setDebouncedSearch(''); setRevision((value) => value + 1); };
  return <div className="min-w-0 space-y-6">
    <section className={panel + ' bg-gradient-to-br from-mf-surface to-mf-accent-soft'}><div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Patient records</p>
      <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Medical Records</h2><p className="mt-2 text-sm text-mf-muted">Only records explicitly released by your doctor appear here. Consultation dates and release dates use UTC.</p></div>
      <div className="flex flex-wrap gap-2"><button ref={refreshButton} type="button" onClick={refresh} className="inline-flex items-center gap-2 rounded-xl border border-mf-border bg-mf-surface px-3 py-2 text-sm font-semibold hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><RefreshCw size={16} aria-hidden="true" />Refresh</button>
        <button type="button" onClick={() => onNavigate('My Prescriptions')} className="rounded-xl bg-mf-accent px-3 py-2 text-sm font-semibold text-mf-on-accent focus-visible:outline-2 focus-visible:outline-mf-accent">My Prescriptions</button></div></div></section>
    <section aria-label="Overall medical record total" className={panel}><p className="text-xs font-bold uppercase tracking-wide text-mf-muted">All released medical records</p>
      {!overallResult ? <div role="status" className="mt-3 h-9 w-24 rounded-lg bg-mf-skeleton motion-safe:animate-pulse" />
        : overallResult.error ? <p role="alert" className="mt-3 text-sm text-mf-danger">Overall count unavailable. <button type="button" onClick={refresh} className="underline">Retry</button></p>
          : <p className="mt-2 text-3xl font-bold tabular-nums">{overallResult.total.toLocaleString('en-IN')}</p>}</section>
    <section aria-label="Medical record filters" className={panel}><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-bold">Filter records</h3><button type="button" onClick={reset} className="text-sm font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent">Reset filters</button></div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><label className="min-w-0 text-xs font-semibold text-mf-muted">Doctor or specialization<div className="relative"><Search size={16} className="pointer-events-none absolute left-3 top-4 text-mf-muted" aria-hidden="true" /><input value={filters.search} maxLength={80} onChange={(event) => change({ search: event.target.value })} placeholder="Search doctors" className={input + ' pl-9'} /></div></label>
        <label className="min-w-0 text-xs font-semibold text-mf-muted">Department<select value={filters.departmentId} onChange={(event) => change({ departmentId: event.target.value })} className={input}><option value="">All departments</option>{departments?.data?.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
        <label className="min-w-0 text-xs font-semibold text-mf-muted">Consulted from · UTC<input type="date" value={filters.from} onChange={(event) => change({ from: event.target.value })} className={input} /></label>
        <label className="min-w-0 text-xs font-semibold text-mf-muted">Consulted to · UTC<input type="date" value={filters.to} onChange={(event) => change({ to: event.target.value })} className={input} /></label></div>
      {!departments && <p role="status" className="mt-3 text-xs text-mf-muted">Loading departments…</p>}
      {departments?.error && <p role="alert" className="mt-3 text-xs text-mf-danger">Departments unavailable. <button type="button" onClick={refresh} className="underline">Retry</button></p>}
      {validation && <p role="alert" className="mt-3 text-sm text-mf-danger">{validation}</p>}</section>
    <section aria-label="Filtered medical records"><div className="mb-3 flex flex-wrap items-baseline justify-between gap-3"><div><h3 className="font-bold">Released records</h3><p className="text-xs text-mf-muted">Filtered results · newest consultation first</p></div>
      {data && <span className="text-sm font-semibold text-mf-accent">{data.pagination.total.toLocaleString('en-IN')} {data.pagination.total === 1 ? 'result' : 'results'}</span>}</div>
      {validation ? <p className={panel + ' text-sm text-mf-muted'}>Correct the UTC consultation date range to view results.</p>
        : !settled ? <div role="status" aria-label="Loading medical records" className="grid gap-4 md:grid-cols-2">{[0, 1, 2, 3].map((index) => <div key={index} className={panel + ' h-48 bg-mf-skeleton motion-safe:animate-pulse'} />)}</div>
          : listError ? <div role="alert" className={panel}><p className="font-bold">Records unavailable</p><p className="mt-1 text-sm text-mf-muted">{listError.message}</p><button type="button" onClick={refresh} className="mt-3 text-sm font-semibold text-mf-accent hover:underline">Retry</button></div>
            : data.data.length ? <div className="grid gap-4 md:grid-cols-2">{data.data.map((record) => <RecordCard key={record.id} record={record}
              onSelect={(id, trigger) => { detailTrigger.current = trigger; setSelectedId(id); }} />)}</div>
              : <p className={panel + ' text-sm text-mf-muted'}>No released records match these filters.</p>}
      {data && data.pagination.totalPages > 1 && <nav aria-label="Medical record pages" className="mt-5 flex items-center justify-between gap-3"><button type="button" disabled={filters.page <= 1} onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))} className="inline-flex items-center gap-1 rounded-xl border border-mf-border px-3 py-2 text-sm disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent"><ChevronLeft size={16} aria-hidden="true" />Previous</button>
        <span className="text-center text-sm text-mf-muted">Page {filters.page} of {data.pagination.totalPages}</span><button type="button" disabled={filters.page >= data.pagination.totalPages} onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))} className="inline-flex items-center gap-1 rounded-xl border border-mf-border px-3 py-2 text-sm disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent">Next<ChevronRight size={16} aria-hidden="true" /></button></nav>}
    </section>
    {selectedId && <PatientMedicalRecordDetail id={selectedId} token={token} onClose={() => setSelectedId(null)}
      onLogout={onLogout} returnFocusRef={detailTrigger} fallbackFocusRef={refreshButton} />}
  </div>;
}
