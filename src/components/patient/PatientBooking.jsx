import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { canSelectDoctor, departmentsRequest, doctorDetailRequest, doctorFee, doctorInitials,
  doctorQuery, doctorsRequest } from './patientDoctorsApi.js';
import PatientDateTime from './PatientDateTime.jsx';
import PatientBookingConfirm from './PatientBookingConfirm.jsx';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-6';
const input = 'w-full rounded-xl border border-mf-border bg-mf-surface px-3 py-2.5 text-sm text-mf-text focus-visible:outline-2 focus-visible:outline-mf-accent';

function DoctorCard({ doctor, selected, onSelect, onDetails }) {
  return <article className={panel + ' flex flex-col gap-4'}>
    <div className="flex min-w-0 items-start gap-3"><span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-mf-accent-soft text-sm font-bold text-mf-accent">{doctorInitials(doctor.name)}</span>
      <div className="min-w-0 flex-1"><h4 className="font-bold [overflow-wrap:anywhere]">{doctor.name}</h4><p className="text-sm text-mf-muted [overflow-wrap:anywhere]">{doctor.specialization}</p></div></div>
    <span className={'self-start rounded-full px-2.5 py-1 text-xs font-semibold ' + (canSelectDoctor(doctor) ? 'bg-mf-success-soft text-mf-success' : 'bg-mf-warn-soft text-mf-warn')}>{doctor.availabilityStatus}</span>
    <dl className="grid grid-cols-2 gap-3 text-sm"><div><dt className="text-xs text-mf-muted">Qualification</dt><dd className="mt-1 font-medium">{doctor.qualification}</dd></div>
      <div><dt className="text-xs text-mf-muted">Experience</dt><dd className="mt-1 font-medium">{doctor.experience} {doctor.experience === 1 ? 'year' : 'years'}</dd></div>
      <div><dt className="text-xs text-mf-muted">Department</dt><dd className="mt-1 font-medium">{doctor.department.name}</dd></div>
      <div><dt className="text-xs text-mf-muted">Consultation fee</dt><dd className="mt-1 font-semibold tabular-nums">{doctorFee(doctor.consultationFee)}</dd></div></dl>
    <div className="mt-auto flex flex-wrap gap-2 border-t border-mf-border pt-4"><button type="button" onClick={() => onDetails(doctor.id)} className="rounded-xl border border-mf-border px-3 py-2 text-sm font-semibold hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent">View profile</button>
      <button type="button" disabled={!canSelectDoctor(doctor)} onClick={() => onSelect(doctor)} aria-pressed={selected}
        className="inline-flex items-center gap-1.5 rounded-xl bg-mf-accent px-3 py-2 text-sm font-semibold text-mf-on-accent disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent">{selected ? <Check size={15} aria-hidden="true" /> : null}{selected ? 'Selected' : 'Choose doctor'}</button></div>
    {!canSelectDoctor(doctor) && <p className="text-xs text-mf-muted">This doctor is currently unavailable for new bookings.</p>}
  </article>;
}

export default function PatientBooking({ token, user, onLogout, onNavigate, registerUnsavedGuard, initialDoctorId, invalidBookingDoctor = false, onIntentHandled }) {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [availabilityStatus, setAvailabilityStatus] = useState('');
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [list, setList] = useState({ loading: true, data: null, error: null });
  const [departments, setDepartments] = useState({ loading: true, data: null, error: null });
  const [selectedDoctor, setSelectedDoctor] = useState(null);
  const [intentNotice, setIntentNotice] = useState(invalidBookingDoctor ? 'The selected doctor link is invalid. Choose a doctor below.' : '');
  const [intentLoading, setIntentLoading] = useState(Boolean(initialDoctorId));
  const [stage, setStage] = useState(0);
  const [selectedDate, setSelectedDate] = useState(null);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [type, setType] = useState('In-Person');
  const [reason, setReason] = useState('');
  const [bookingResult, setBookingResult] = useState(null);
  const [conflictNotice, setConflictNotice] = useState('');
  const [detailId, setDetailId] = useState(null);
  const [detailRetry, setDetailRetry] = useState(0);
  const [detail, setDetail] = useState({ loading: false, data: null, error: null });
  const dialog = useRef(null);
  const detailTrigger = useRef(null);
  useEffect(() => registerUnsavedGuard(() => Boolean(!bookingResult &&
    (selectedDoctor || reason.trim()))), [registerUnsavedGuard, bookingResult, selectedDoctor, reason]);
  useEffect(() => {
    if (!initialDoctorId) return undefined;
    const controller = new AbortController();
    doctorDetailRequest(initialDoctorId, token, controller.signal).then((doctor) => {
      if (controller.signal.aborted) return;
      if (canSelectDoctor(doctor)) { setSelectedDoctor(doctor); setIntentNotice('Doctor selected. Choose a date and an available slot to continue.'); }
      else setIntentNotice('This doctor is currently unavailable for new bookings. Choose another doctor below.');
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setIntentNotice(error.status === 404 ? 'This doctor is no longer listed. Choose another doctor below.' : 'Could not verify the selected doctor. Choose a doctor below.');
    }).finally(() => { if (!controller.signal.aborted) { setIntentLoading(false); onIntentHandled?.(); } });
    return () => controller.abort();
  }, [initialDoctorId, token, onLogout, onIntentHandled]);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const controller = new AbortController();
    const key = doctorQuery({ search: debouncedSearch, departmentId, availabilityStatus, page }) + ':' + retry;
    doctorsRequest({ search: debouncedSearch, departmentId, availabilityStatus, page }, token, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setList({ key, loading: false, data, error: null }); })
      .catch((error) => { if (controller.signal.aborted) return; if (error.status === 401) { onLogout(); return; }
        setList({ key, loading: false, data: null, error }); });
    return () => controller.abort();
  }, [debouncedSearch, departmentId, availabilityStatus, page, retry, token, onLogout]);
  useEffect(() => {
    const controller = new AbortController();
    departmentsRequest(token, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setDepartments({ loading: false, data, error: null }); })
      .catch((error) => { if (controller.signal.aborted) return; if (error.status === 401) { onLogout(); return; }
        setDepartments({ loading: false, data: null, error }); });
    return () => controller.abort();
  }, [retry, token, onLogout]);
  useEffect(() => {
    const node = dialog.current;
    if (!detailId || !node) return;
    const trigger = detailTrigger.current;
    node.showModal();
    return () => { node.close(); if (trigger?.isConnected) trigger.focus(); };
  }, [detailId]);
  useEffect(() => {
    if (!detailId) return;
    const controller = new AbortController();
    doctorDetailRequest(detailId, token, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setDetail({ loading: false, data, error: null }); })
      .catch((error) => { if (controller.signal.aborted) return; if (error.status === 401) { onLogout(); return; }
        setDetail({ loading: false, data: null, error }); });
    return () => controller.abort();
  }, [detailId, detailRetry, token, onLogout]);
  const filtersPending = search !== debouncedSearch;
  const showListLoading = filtersPending || list.loading || list.key !==
    doctorQuery({ search: debouncedSearch, departmentId, availabilityStatus, page }) + ':' + retry;
  const openDetail = (id) => { detailTrigger.current = document.activeElement; setDetail({ loading: true, data: null, error: null }); setDetailId(id); };
  const chooseDoctor = (doctor) => {
    if (doctor === null) { setSelectedDoctor(null); setSelectedDate(null); setSelectedSlot(null); setConfirmation(null); return; }
    if (!canSelectDoctor(doctor)) return;
    if (selectedDoctor?.id !== doctor.id) { setSelectedDate(null); setSelectedSlot(null); setConfirmation(null); }
    setSelectedDoctor(doctor);
  };
  const steps = <ol aria-label="Booking stages" className="grid gap-3 sm:grid-cols-3">{['Choose Doctor', 'Date & Time', 'Confirm'].map((name, index) =>
    <li key={name} aria-current={index === stage ? 'step' : undefined} className={'rounded-2xl border p-4 text-sm ' + (index === stage ? 'border-mf-accent-line bg-mf-accent-soft text-mf-accent' : 'border-mf-border bg-mf-surface text-mf-muted')}>
      <span className="text-xs font-bold">STEP {index + 1}</span><strong className="mt-1 block">{name}</strong></li>)}</ol>;
  if (stage !== 0 && selectedDoctor) return <div className="min-w-0 space-y-6">
    <section className={panel + ' bg-gradient-to-br from-mf-surface to-mf-accent-soft'}><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Patient booking</p>
      <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Book an appointment</h2><p className="mt-2 text-sm text-mf-muted">{stage === 1 ? 'Choose an actual available UTC appointment slot.' : 'Review and submit your booking request.'}</p></section>
    {steps}
    {stage === 1 ? <>{conflictNotice && <p role="alert" className="rounded-xl bg-mf-warn-soft p-4 text-sm text-mf-warn">{conflictNotice} Availability is being refreshed; select a current slot.</p>}<PatientDateTime doctor={selectedDoctor} token={token} date={selectedDate} selectedSlot={selectedSlot}
      onDate={setSelectedDate} onSlot={setSelectedSlot} onBack={() => setStage(0)}
      onContinue={(value) => { setConflictNotice(''); setConfirmation(value); setStage(2); }} onLogout={onLogout} /></>
      : <PatientBookingConfirm confirmation={confirmation} patientName={user?.name} type={type} reason={reason}
        onType={setType} onReason={setReason} token={token} onBack={() => setStage(1)}
        onConflict={(message) => { setConflictNotice(message); setSelectedSlot(null); setConfirmation(null); setStage(1); }}
        onSuccess={setBookingResult} onLogout={onLogout} onNavigate={onNavigate} result={bookingResult} />}
  </div>;
  return <div className="min-w-0 space-y-6">
    <section className={panel + ' bg-gradient-to-br from-mf-surface to-mf-accent-soft'}><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Patient booking</p>
      <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Book an appointment</h2><p className="mt-2 text-sm text-mf-muted">Find a doctor and review their professional profile before choosing a UTC date and time.</p></section>
    {steps}
    {intentLoading && <p role="status" className={panel + ' text-sm text-mf-muted'}>Verifying selected doctor…</p>}
    {intentNotice && !intentLoading && <p role="status" className={panel + ' text-sm text-mf-muted'}>{intentNotice}</p>}
    {selectedDoctor && <section className={panel} aria-label="Selected doctor"><p className="text-xs font-bold uppercase tracking-wide text-mf-accent">Selected doctor</p><div className="mt-2 flex flex-wrap items-center justify-between gap-3"><div><p className="font-bold">{selectedDoctor.name}</p><p className="text-sm text-mf-muted">{selectedDoctor.specialization} · {selectedDoctor.department.name}</p></div><button type="button" onClick={() => { chooseDoctor(null); setIntentNotice(''); }} className="text-sm font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent">Change selection</button></div><p className="mt-3 text-xs text-mf-muted">Available status does not guarantee an open appointment slot.</p><button type="button" onClick={() => setStage(1)} className="mt-3 inline-flex items-center gap-2 rounded-xl bg-mf-accent px-4 py-2.5 text-sm font-semibold text-mf-on-accent focus-visible:outline-2 focus-visible:outline-mf-accent">Choose date and time <ArrowRight size={16} aria-hidden="true" /></button></section>}
    <section className={panel} aria-label="Find a doctor"><div className="flex flex-wrap items-baseline justify-between gap-3"><h3 className="font-bold">Find a doctor</h3><p className="text-xs text-mf-muted">Search by name or specialization</p></div>
      <div className="mt-4 grid gap-3 md:grid-cols-3"><label className="min-w-0 text-xs font-semibold text-mf-muted">Search<input value={search} onChange={(event) => { setSearch(event.target.value.slice(0, 80)); setPage(1); }} placeholder="Doctor or specialization" className={input + ' mt-1'} /></label>
        <label className="min-w-0 text-xs font-semibold text-mf-muted">Department<select value={departmentId} onChange={(event) => { setDepartmentId(event.target.value); setPage(1); }} className={input + ' mt-1'}><option value="">All departments</option>{departments.data?.map((row) => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
        <label className="min-w-0 text-xs font-semibold text-mf-muted">Availability<select value={availabilityStatus} onChange={(event) => { setAvailabilityStatus(event.target.value); setPage(1); }} className={input + ' mt-1'}><option value="">All statuses</option><option value="Available">Available</option><option value="Unavailable">Unavailable</option></select></label></div>
      {departments.loading && <p role="status" className="mt-3 text-xs text-mf-muted">Loading departments…</p>}
      {departments.error && <p role="alert" className="mt-3 text-xs text-mf-danger">Departments unavailable. <button type="button" onClick={() => setRetry((value) => value + 1)} className="underline">Retry</button></p>}
    </section>
    {showListLoading ? <section role="status" aria-label="Loading doctors" className="grid gap-4 md:grid-cols-2">{[0, 1, 2, 3].map((key) => <div key={key} className={panel + ' h-60 bg-mf-skeleton motion-safe:animate-pulse'} />)}</section>
      : list.error ? <section role="alert" className={panel}><h3 className="font-bold">Doctor directory unavailable</h3><p className="mt-2 text-sm text-mf-muted">{list.error.message}</p><button type="button" onClick={() => setRetry((value) => value + 1)} className="mt-3 rounded-xl bg-mf-accent px-4 py-2 text-sm font-semibold text-mf-on-accent">Retry</button></section>
        : <section aria-label="Doctor results"><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Doctors</h3><span className="text-sm text-mf-muted">{list.data.total.toLocaleString('en-IN')} {list.data.total === 1 ? 'result' : 'results'}</span></div>
          {list.data.data.length ? <div className="grid gap-4 md:grid-cols-2">{list.data.data.map((doctor) => <DoctorCard key={doctor.id} doctor={doctor} selected={selectedDoctor?.id === doctor.id}
            onSelect={chooseDoctor} onDetails={openDetail} />)}</div>
            : <p className={panel + ' text-sm text-mf-muted'}>No doctors match these filters.</p>}
          {list.data.totalPages > 1 && <div className="mt-4 flex items-center justify-between gap-3"><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="inline-flex items-center gap-1 rounded-xl border border-mf-border px-3 py-2 text-sm disabled:opacity-50"><ChevronLeft size={16} aria-hidden="true" />Previous</button><span className="text-sm text-mf-muted">Page {page} of {list.data.totalPages}</span><button type="button" disabled={page >= list.data.totalPages} onClick={() => setPage((value) => value + 1)} className="inline-flex items-center gap-1 rounded-xl border border-mf-border px-3 py-2 text-sm disabled:opacity-50">Next<ChevronRight size={16} aria-hidden="true" /></button></div>}</section>}
    <dialog ref={dialog} aria-label="Doctor profile" onCancel={(event) => { event.preventDefault(); setDetailId(null); }} className="m-auto w-[min(92vw,34rem)] max-h-[85vh] overflow-y-auto rounded-3xl border border-mf-border bg-mf-surface p-6 text-mf-text shadow-xl backdrop:bg-mf-overlay">
      <div className="flex items-start justify-between gap-3"><h3 className="text-xl font-bold">Doctor profile</h3><button type="button" onClick={() => setDetailId(null)} aria-label="Close doctor profile" className="rounded-lg p-2 hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><X size={18} aria-hidden="true" /></button></div>
      {detail.loading ? <p role="status" className="mt-5 text-sm text-mf-muted">Loading profile…</p> : detail.error ? <div role="alert" className="mt-5 text-sm text-mf-muted"><p>{detail.error.message}</p><button type="button" onClick={() => { setDetail({ loading: true, data: null, error: null }); setDetailRetry((value) => value + 1); }} className="mt-2 text-mf-accent underline">Retry</button></div>
        : detail.data && <div className="mt-5 space-y-4"><div className="flex items-center gap-3"><span className="grid size-12 place-items-center rounded-2xl bg-mf-accent-soft font-bold text-mf-accent">{doctorInitials(detail.data.name)}</span><div><p className="font-bold">{detail.data.name}</p><p className="text-sm text-mf-muted">{detail.data.specialization}</p></div></div>
          <dl className="grid grid-cols-2 gap-3 text-sm"><div><dt className="text-mf-muted">Qualification</dt><dd className="font-semibold">{detail.data.qualification}</dd></div><div><dt className="text-mf-muted">Experience</dt><dd className="font-semibold">{detail.data.experience} years</dd></div><div><dt className="text-mf-muted">Department</dt><dd className="font-semibold">{detail.data.department.name}</dd></div><div><dt className="text-mf-muted">Consultation fee</dt><dd className="font-semibold">{doctorFee(detail.data.consultationFee)}</dd></div></dl>
          <div><h4 className="text-sm font-bold">About</h4><p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-mf-muted">{detail.data.bio || 'No professional biography provided.'}</p></div>
          <p className="text-sm font-semibold">{detail.data.availabilityStatus}</p><button type="button" disabled={!canSelectDoctor(detail.data)} onClick={() => { chooseDoctor(detail.data); setDetailId(null); }} className="inline-flex items-center gap-1 rounded-xl bg-mf-accent px-4 py-2 text-sm font-semibold text-mf-on-accent disabled:opacity-50">Choose doctor <ArrowRight size={16} aria-hidden="true" /></button>
          <p className="text-xs text-mf-muted">Available status does not guarantee an open appointment slot.</p></div>}
    </dialog>
  </div>;
}
