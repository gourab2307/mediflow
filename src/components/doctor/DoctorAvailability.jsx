import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, Clock3, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { Button, Field, InlineError, Loading } from '../billing/BillingUi.jsx';
import { inputClass } from '../billing/billingApi.js';
import { WEEKDAYS, doctorAvailabilityRead, doctorAvailabilitySave, formFromAvailability,
  validateAvailability } from './doctorAvailabilityApi.js';
import DoctorLeaveCalendar from './DoctorLeaveCalendar.jsx';
import DoctorBookingStatus from './DoctorBookingStatus.jsx';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-4 shadow-sm sm:p-6';
const starter = { startTime: '09:00', endTime: '17:00' };

export default function DoctorAvailability({ token, registerUnsavedGuard, onLogout }) {
  const [record, setRecord] = useState(null);
  const [form, setForm] = useState(null);
  const [baseline, setBaseline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [success, setSuccess] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const saveLock = useRef(false);
  const saveController = useRef(null);
  const exceptionGuard = useRef(null);
  const registerExceptionGuard = useCallback((guard) => {
    exceptionGuard.current = guard;
    return () => { if (exceptionGuard.current === guard) exceptionGuard.current = null; };
  }, []);
  const dirty = form && baseline && JSON.stringify(form) !== JSON.stringify(baseline);
  const validation = form ? validateAvailability(form) : '';

  useEffect(() => registerUnsavedGuard(() => Boolean(dirty || saveLock.current || exceptionGuard.current?.())), [registerUnsavedGuard, dirty]);
  useEffect(() => () => saveController.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    doctorAvailabilityRead(token, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      const next = formFromAvailability(data);
      setRecord(data); setForm(next); setBaseline(next); setError(''); setLoading(false);
    }).catch((cause) => {
      if (controller.signal.aborted) return;
      if (cause.status === 401) { onLogout(); return; }
      setError(cause.message); setLoading(false);
    });
    return () => controller.abort();
  }, [token, refreshKey, onLogout]);

  const refresh = () => {
    if (saving || dirty && !window.confirm('Discard unsaved availability changes and load the latest schedule?')) return;
    setLoading(true); setError(''); setSaveError(''); setSuccess('');
    setRefreshKey((value) => value + 1);
  };
  const changeDay = useCallback((weekday, intervals) => {
    setForm((current) => ({ ...current, weeklyHours: current.weeklyHours.map((day) => day.weekday === weekday ? { ...day, intervals } : day) }));
    setSuccess(''); setSaveError('');
  }, []);
  const save = async (event) => {
    event.preventDefault();
    if (saveLock.current || !record || !form || validation || !dirty && record.configured) return;
    saveLock.current = true; setSaving(true); setSaveError(''); setSuccess('');
    const controller = new AbortController(); saveController.current = controller;
    try {
      const updated = await doctorAvailabilitySave(token, form, record.revision, controller.signal);
      if (controller.signal.aborted) return;
      const next = formFromAvailability(updated);
      setRecord(updated); setForm(next); setBaseline(next); setSuccess('Weekly availability saved.');
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause.status === 401) { onLogout(); return; }
      const conflict = cause.conflict;
      setSaveError(conflict
        ? `A future appointment on ${conflict.date} at ${conflict.startTime}–${conflict.endTime} UTC needs these hours. Adjust your draft without losing your edits.`
        : cause.status === 409 ? 'The schedule changed or conflicts with existing appointments. Your edits are preserved. Review them, then refresh to load the latest saved version if needed.' : cause.message);
    } finally {
      if (saveController.current === controller) saveController.current = null;
      saveLock.current = false; setSaving(false);
    }
  };

  return <div className="space-y-5 motion-safe:animate-in motion-safe:fade-in">
    <DoctorBookingStatus token={token} onLogout={onLogout} />
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Doctor schedule · UTC</p>
        <h2 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">Weekly working hours</h2>
        <p className="mt-2 max-w-2xl text-sm text-mf-muted">Set working days, breaks and appointment slot duration. All times are in UTC.</p></div>
      <Button onClick={refresh} disabled={loading || saving} aria-label="Refresh weekly availability"><RefreshCw size={16} aria-hidden="true" />Refresh</Button>
    </div>
    {loading && <div className={panel}><Loading label="Loading weekly availability" lines={5} /></div>}
    {!loading && error && <InlineError onRetry={refresh}>{error}</InlineError>}
    {!loading && record && form && <form onSubmit={save} className="space-y-5">
      {!record.configured && <div className="rounded-2xl border border-mf-border bg-mf-info-soft p-4 text-sm text-mf-text" role="status">
        <strong>Schedule not configured.</strong> Existing legacy booking rules apply until you save weekly hours. Start by adding intervals to working days.
      </div>}
      <section className={panel} aria-label="Appointment slot settings">
        <div className="flex flex-wrap items-end gap-4"><div className="flex min-w-0 w-full items-start gap-3 sm:w-auto sm:flex-1">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><Clock3 size={20} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1"><h3 className="font-semibold">Appointment slots</h3><p className="mt-1 text-sm text-mf-muted">Slots begin at each interval start. A shorter final fragment is not offered.</p></div></div>
          <Field label="Slot duration (minutes)" className="w-full sm:w-auto"><input className={inputClass + ' w-full sm:w-36'} type="number" min="5" max="120" step="1" required value={form.slotDurationMinutes}
            onChange={(event) => { setForm((current) => ({ ...current, slotDurationMinutes: event.target.value })); setSuccess(''); setSaveError(''); }} /></Field></div>
      </section>
      <section aria-label="Weekly hours" className="grid gap-3 lg:grid-cols-2">
        {form.weeklyHours.map((day) => <div className={panel} key={day.weekday}>
          <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2"><CalendarClock size={18} className="text-mf-accent" aria-hidden="true" />
            <h3 className="font-semibold">{WEEKDAYS[day.weekday]}</h3></div>
            <label className="inline-flex min-h-10 items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4 accent-mf-accent"
              checked={day.intervals.length > 0} onChange={(event) => changeDay(day.weekday, event.target.checked ? [{ ...starter }] : [])} />Working day</label></div>
          {day.intervals.length === 0 ? <p className="mt-3 rounded-xl bg-mf-soft px-3 py-3 text-sm text-mf-muted">Day off · no appointment slots</p>
            : <div className="mt-3 space-y-2">{day.intervals.map((interval, index) => <div key={index} className="flex flex-wrap items-end gap-2 rounded-xl border border-mf-border bg-mf-soft p-3">
              <Field label={`Start ${index + 1} (UTC)`} className="min-w-28 flex-1"><input className={inputClass} type="time" step="60" required value={interval.startTime}
                onChange={(event) => changeDay(day.weekday, day.intervals.map((item, i) => i === index ? { ...item, startTime: event.target.value } : item))} /></Field>
              <Field label={`End ${index + 1} (UTC)`} className="min-w-28 flex-1"><input className={inputClass} type="time" step="60" required value={interval.endTime}
                onChange={(event) => changeDay(day.weekday, day.intervals.map((item, i) => i === index ? { ...item, endTime: event.target.value } : item))} /></Field>
              <Button aria-label={`Remove ${WEEKDAYS[day.weekday]} interval ${index + 1}`} onClick={() => changeDay(day.weekday, day.intervals.filter((_, i) => i !== index))}><Trash2 size={16} aria-hidden="true" /></Button>
            </div>)}
              <Button disabled={day.intervals.length >= 8} onClick={() => changeDay(day.weekday, [...day.intervals, { startTime: '', endTime: '' }])}><Plus size={16} aria-hidden="true" />Add interval</Button>
              {day.intervals.length >= 8 && <p className="text-xs text-mf-muted">Maximum eight intervals per day.</p>}</div>}
        </div>)}
      </section>
      <div className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0 text-sm"><p className="font-semibold">{dirty ? 'Unsaved changes' : record.configured ? 'Saved schedule' : 'Ready to configure'}</p>
          <p className="text-mf-muted">{record.configured ? `Revision ${record.revision} · Updated ${new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(record.updatedAt))} UTC` : 'No saved weekly schedule yet'}</p></div>
          <Button type="submit" variant="primary" disabled={saving || Boolean(validation) || !dirty && record.configured}><Save size={16} aria-hidden="true" />{saving ? 'Saving…' : 'Save weekly hours'}</Button></div>
        {validation && <p className="mt-3 text-sm text-mf-danger" role="alert">{validation}</p>}
        {saveError && <div className="mt-3"><InlineError>{saveError}</InlineError></div>}
        {success && <p className="mt-3 text-sm text-mf-success" role="status">{success}</p>}
      </div>
    </form>}
    <DoctorLeaveCalendar token={token} weekly={record?.configured ? record.weeklyHours : null}
      registerExceptionGuard={registerExceptionGuard} onLogout={onLogout} />
  </div>;
}
