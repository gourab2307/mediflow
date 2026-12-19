import { useEffect, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { availableSlotsRequest, bookingWindow, calendarMonth, dateInWindow,
  retainAvailableSlot, shiftMonth, slotKey, slotPeriod } from './patientSlotsApi.js';
import { doctorFee } from './patientDoctorsApi.js';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-6';
const fullDate = (value) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'full' }).format(new Date(value + 'T00:00:00Z'));
const monthName = (value) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(value + '-01T00:00:00Z'));

export default function PatientDateTime({ doctor, token, date, selectedSlot, onDate, onSlot, onBack, onContinue, onLogout }) {
  const window = bookingWindow();
  const [month, setMonth] = useState((date || window.first).slice(0, 7));
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!date || !dateInWindow(date, bookingWindow())) return;
    const controller = new AbortController();
    availableSlotsRequest(doctor.id, date, token, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      onSlot((current) => retainAvailableSlot(current, data));
      setResult({ doctorId: doctor.id, date, reload, data, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      onSlot(null);
      if (error.status === 401) { onLogout(); return; }
      setResult({ doctorId: doctor.id, date, reload, data: null, error });
    });
    return () => controller.abort();
  }, [doctor.id, date, token, reload, onSlot, onLogout]);
  const settled = result?.doctorId === doctor.id && result?.date === date && result?.reload === reload;
  const data = settled ? result.data : null;
  const error = settled ? result.error : null;
  const activeSlot = data && retainAvailableSlot(selectedSlot, data);
  const canContinue = Boolean(activeSlot && doctor.availabilityStatus === 'Available' && dateInWindow(date, window));
  const { offset, dates } = calendarMonth(month);
  const firstMonth = window.first.slice(0, 7);
  const lastMonth = window.last.slice(0, 7);
  const groups = data?.configured ? ['Morning', 'Afternoon', 'Evening'].map((label) => ({ label,
    slots: data.slots.filter((slot) => slotPeriod(slot.startTime) === label) })).filter((group) => group.slots.length) : [];
  const chooseDate = (value) => { if (!dateInWindow(value, window)) return; onSlot(null); onDate(value); };
  return <div className="space-y-5">
    <section className={panel} aria-label="Selected doctor"><p className="text-xs font-bold uppercase tracking-wide text-mf-accent">Selected doctor</p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold">{doctor.name}</h3><p className="text-sm text-mf-muted">{doctor.specialization} · {doctor.department.name} · {doctorFee(doctor.consultationFee)}</p></div>
        <button type="button" onClick={onBack} className="text-sm font-semibold text-mf-accent hover:underline focus-visible:outline-2 focus-visible:outline-mf-accent">Change doctor</button></div>
      <p className="mt-3 text-xs text-mf-muted">Availability can change until booking is confirmed. All calendar dates and appointment times use UTC.</p></section>
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section className={panel} aria-label="Choose UTC date"><h3 className="font-bold">Choose a date · UTC</h3><p className="mt-1 text-xs text-mf-muted">Today through {fullDate(window.last)} UTC</p>
        <div className="mt-4 flex items-center justify-between gap-3"><button type="button" disabled={month <= firstMonth} onClick={() => setMonth((value) => shiftMonth(value, -1))} aria-label="Previous month" className="rounded-lg p-2 hover:bg-mf-soft disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-mf-accent"><ChevronLeft size={18} aria-hidden="true" /></button>
          <h4 aria-live="polite" className="font-semibold">{monthName(month)} · UTC</h4><button type="button" disabled={month >= lastMonth} onClick={() => setMonth((value) => shiftMonth(value, 1))} aria-label="Next month" className="rounded-lg p-2 hover:bg-mf-soft disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-mf-accent"><ChevronRight size={18} aria-hidden="true" /></button></div>
        <div className="mt-4 grid grid-cols-7 gap-1 text-center text-xs text-mf-muted" aria-hidden="true">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <span key={day}>{day}</span>)}</div>
        <div className="mt-2 grid grid-cols-7 gap-1">{Array.from({ length: offset }, (_, index) => <span key={'offset-' + index} aria-hidden="true" />)}
          {dates.map((day) => <button key={day} type="button" disabled={!dateInWindow(day, window)} onClick={() => chooseDate(day)}
            aria-label={fullDate(day) + ' UTC'} aria-pressed={date === day}
            className={'min-w-0 rounded-lg py-2 text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-mf-accent disabled:opacity-35 ' + (date === day ? 'bg-mf-accent text-mf-on-accent' : 'hover:bg-mf-accent-soft')}>{Number(day.slice(-2))}</button>)}</div></section>
      <section className={panel} aria-label="Available appointment slots"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold">Available times · UTC</h3><p className="mt-1 text-xs text-mf-muted">{date ? fullDate(date) + ' UTC' : 'Choose a date'}</p></div>
        <button type="button" disabled={!date || !settled} onClick={() => setReload((value) => value + 1)} className="inline-flex items-center gap-1 rounded-xl border border-mf-border px-3 py-2 text-sm font-semibold hover:bg-mf-soft disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent"><RefreshCw size={15} aria-hidden="true" />Refresh</button></div>
        {!date ? <p className="mt-5 rounded-xl bg-mf-soft p-4 text-sm text-mf-muted">Select a UTC date to see actual available slots.</p>
          : !settled ? <div role="status" aria-label="Loading available slots" className="mt-5 space-y-2 motion-safe:animate-pulse"><div className="h-10 rounded-lg bg-mf-skeleton" /><div className="h-10 rounded-lg bg-mf-skeleton" /></div>
            : error ? <div role="alert" className="mt-5 rounded-xl bg-mf-soft p-4 text-sm"><p>{error.message}</p><button type="button" onClick={() => setReload((value) => value + 1)} className="mt-2 font-semibold text-mf-accent hover:underline">Retry</button></div>
              : !data.configured ? <p className="mt-5 rounded-xl bg-mf-soft p-4 text-sm text-mf-muted">This doctor has no configured booking schedule. Choose another doctor.</p>
                : data.total === 0 ? <p className="mt-5 rounded-xl bg-mf-soft p-4 text-sm text-mf-muted">No appointment slots are available on this date. Try another UTC date.</p>
                  : <div className="mt-5 space-y-5"><p className="text-xs text-mf-muted">Consultation duration: {data.slotDurationMinutes} minutes · {data.total} {data.total === 1 ? 'slot' : 'slots'}</p>
                    {groups.map((group) => <fieldset key={group.label}><legend className="mb-2 text-sm font-semibold">{group.label} · UTC</legend><div className="grid gap-2 sm:grid-cols-2">{group.slots.map((slot) => <button key={slotKey(slot)} type="button" onClick={() => onSlot(slot)} aria-pressed={slotKey(activeSlot) === slotKey(slot)}
                      className={'rounded-xl border px-3 py-2.5 text-sm font-semibold tabular-nums focus-visible:outline-2 focus-visible:outline-mf-accent ' + (slotKey(activeSlot) === slotKey(slot) ? 'border-mf-accent bg-mf-accent-soft text-mf-accent' : 'border-mf-border hover:bg-mf-soft')}>{slot.startTime}–{slot.endTime} UTC</button>)}</div></fieldset>)}</div>}
      </section>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3"><button type="button" onClick={onBack} className="rounded-xl border border-mf-border px-4 py-2.5 text-sm font-semibold hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent">Back to doctors</button>
      <button type="button" disabled={!canContinue} onClick={() => onContinue({ doctor, date, slot: activeSlot, slotDurationMinutes: data.slotDurationMinutes })}
        className="inline-flex items-center gap-2 rounded-xl bg-mf-accent px-4 py-2.5 text-sm font-semibold text-mf-on-accent disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-mf-accent">Continue <ArrowRight size={16} aria-hidden="true" /></button></div>
  </div>;
}
