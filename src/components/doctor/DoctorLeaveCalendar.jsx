import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { Button, Field, InlineError, Loading } from '../billing/BillingUi.jsx';
import { inputClass } from '../billing/billingApi.js';
import { doctorExceptionDelete, doctorExceptionList, doctorExceptionSave,
  exceptionForm, monthRange, validateException } from './doctorExceptionsApi.js';

const panel = 'min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-4 shadow-sm sm:p-6';
const monthNow = () => new Date().toISOString().slice(0, 7);
const monthLabel = (month) => new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
const fullDate = (date) => new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
function moveMonth(month, shift) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + shift);
  return date.toISOString().slice(0, 7);
}
function calendarDays(month) {
  const { from, to } = monthRange(month);
  const offset = new Date(`${from}T00:00:00Z`).getUTCDay();
  const count = Number(to.slice(-2));
  return { offset, days: Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`) };
}
function statusFor(date, exception, weekly) {
  if (exception?.fullDay) return 'Full-day leave';
  if (exception) return 'Partial-day leave';
  if (weekly && !weekly[new Date(`${date}T00:00:00Z`).getUTCDay()]?.intervals?.length) return 'Non-working day';
  return 'No leave recorded';
}
function messageFor(error) {
  if (error.conflict) return `An existing appointment on ${error.conflict.date} at ${error.conflict.startTime}–${error.conflict.endTime} UTC conflicts with this leave. Existing appointments were not changed.`;
  if (error.status === 409) return 'This leave record changed. Your edits are preserved. Reload the latest calendar explicitly before saving again.';
  return error.message;
}

export default function DoctorLeaveCalendar({ token, weekly, registerExceptionGuard, onLogout }) {
  const [month, setMonth] = useState(monthNow);
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState(null);
  const [baseline, setBaseline] = useState(null);
  const [record, setRecord] = useState(null);
  const [dialogError, setDialogError] = useState('');
  const [revisionConflict, setRevisionConflict] = useState(false);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const dialog = useRef(null);
  const trigger = useRef(null);
  const mutation = useRef(null);
  const lock = useRef(false);
  const dirty = Boolean(selected && form && baseline && JSON.stringify(form) !== JSON.stringify(baseline));
  const validation = form ? validateException(form) : '';
  useEffect(() => registerExceptionGuard(() => dirty || lock.current), [registerExceptionGuard, dirty]);
  useEffect(() => () => mutation.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    doctorExceptionList(token, month, controller.signal).then((data) => {
      if (!controller.signal.aborted) setResult({ month, reload, data, error: null });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setResult({ month, reload, data: null, error });
    });
    return () => controller.abort();
  }, [token, month, reload, onLogout]);

  const settled = result?.month === month && result?.reload === reload;
  const exceptions = settled ? result.data : null;
  const loadError = settled ? result.error : null;
  const byDate = new Map((exceptions ?? []).map((item) => [item.date, item]));
  const { offset, days } = calendarDays(month);
  const close = useCallback(() => {
    if (lock.current) return;
    if (dirty && !window.confirm('Discard unsaved leave changes?')) return;
    dialog.current?.close(); setSelected(null); setForm(null); setBaseline(null); setDialogError('');
    if (trigger.current?.isConnected) trigger.current.focus();
  }, [dirty]);
  const open = (date, event) => {
    const existing = byDate.get(date) ?? null;
    const next = exceptionForm(existing);
    trigger.current = event.currentTarget;
    setSelected(date); setRecord(existing); setForm(next); setBaseline(next); setDialogError(''); setRevisionConflict(false); setNotice('');
    dialog.current?.showModal();
  };
  const refresh = () => { setNotice(''); setReload((value) => value + 1); };
  const change = (patch) => { setForm((current) => ({ ...current, ...patch })); setDialogError(''); };
  const reloadSelected = async () => {
    if (lock.current || !selected || dirty && !window.confirm('Discard your local leave edits and reload the saved record?')) return;
    lock.current = true; setSaving(true); setDialogError('');
    const controller = new AbortController(); mutation.current = controller;
    try {
      const data = await doctorExceptionList(token, month, controller.signal);
      if (controller.signal.aborted) return;
      const latest = data.find((item) => item.date === selected) ?? null;
      const next = exceptionForm(latest);
      setRecord(latest); setForm(next); setBaseline(next); setRevisionConflict(false);
      setResult({ month, reload, data, error: null });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      setDialogError(error.message);
    } finally {
      if (mutation.current === controller) mutation.current = null;
      lock.current = false; setSaving(false);
    }
  };
  const mutate = async (kind) => {
    if (lock.current || !selected || revisionConflict || kind === 'save' && validation || kind === 'delete' && !record) return;
    if (kind === 'delete' && !window.confirm(`Delete leave on ${selected} UTC?`)) return;
    lock.current = true; setSaving(true); setDialogError('');
    const controller = new AbortController(); mutation.current = controller;
    try {
      if (kind === 'delete') await doctorExceptionDelete(token, selected, record.revision, controller.signal);
      else await doctorExceptionSave(token, selected, form, record?.revision ?? 0, controller.signal);
      if (controller.signal.aborted) return;
      dialog.current?.close(); setSelected(null); setForm(null); setBaseline(null); setRecord(null);
      setNotice(kind === 'delete' ? 'Leave removed.' : 'Leave saved.');
      setReload((value) => value + 1);
      if (trigger.current?.isConnected) trigger.current.focus();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 401) { onLogout(); return; }
      if (error.status === 409 && !error.conflict) setRevisionConflict(true);
      setDialogError(messageFor(error));
    } finally {
      if (mutation.current === controller) mutation.current = null;
      lock.current = false; setSaving(false);
    }
  };

  return <section className={panel} aria-labelledby="doctor-leave-heading">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Schedule exceptions · UTC</p>
      <h2 id="doctor-leave-heading" className="mt-1 text-xl font-bold sm:text-2xl">Leave calendar</h2>
      <p className="mt-1 text-sm text-mf-muted">Choose a date to add or edit leave. Existing appointments remain protected.</p></div>
      <Button onClick={refresh} disabled={!settled} aria-label="Refresh leave calendar"><RefreshCw size={16} aria-hidden="true" />Refresh</Button></div>
    <div className="mt-5 flex items-center justify-between gap-2"><Button onClick={() => setMonth((value) => moveMonth(value, -1))} aria-label="Previous month"><ChevronLeft size={18} aria-hidden="true" /></Button>
      <h3 aria-live="polite" className="text-center text-base font-bold">{monthLabel(month)} · UTC</h3>
      <Button onClick={() => setMonth((value) => moveMonth(value, 1))} aria-label="Next month"><ChevronRight size={18} aria-hidden="true" /></Button></div>
    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-mf-muted" aria-label="Calendar legend">
      <span><span className="mr-1 text-mf-danger" aria-hidden="true">●</span>Full-day leave</span>
      <span><span className="mr-1 text-mf-warn" aria-hidden="true">●</span>Partial-day leave</span>
      <span><span className="mr-1 text-mf-muted" aria-hidden="true">●</span>Non-working day</span></div>
    {!settled && <div className="mt-4"><Loading label="Loading leave calendar" lines={4} /></div>}
    {loadError && <div className="mt-4"><InlineError onRetry={refresh}>{loadError.message}</InlineError></div>}
    {notice && <p className="mt-3 text-sm text-mf-success" role="status">{notice}</p>}
    {exceptions && <><div className="mt-4 grid grid-cols-7 gap-1 text-center text-xs font-semibold text-mf-muted sm:gap-2">
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <span key={day}>{day}</span>)}
      {Array.from({ length: offset }, (_, index) => <span key={`blank-${index}`} aria-hidden="true" />)}
      {days.map((date) => { const status = statusFor(date, byDate.get(date), weekly);
        const color = status === 'Full-day leave' ? 'text-mf-danger' : status === 'Partial-day leave' ? 'text-mf-warn' : 'text-mf-muted';
        return <button key={date} type="button" onClick={(event) => open(date, event)} aria-label={`${fullDate(date)} UTC, ${status}`}
          className="flex min-h-12 min-w-0 flex-col items-center justify-center rounded-xl border border-mf-border bg-mf-soft text-sm font-semibold transition-colors hover:border-mf-accent hover:bg-mf-accent-soft focus-visible:outline-2 focus-visible:outline-mf-accent sm:min-h-16">
          <span>{Number(date.slice(-2))}</span>{status !== 'No leave recorded' && <span aria-hidden="true" className={color}>●</span>}</button>; })}
    </div>{exceptions.length === 0 && <p className="mt-4 text-sm text-mf-muted">No leave recorded this month. Select a date to add an exception.</p>}</>}
    <dialog ref={dialog} aria-labelledby="leave-dialog-title" onCancel={(event) => { event.preventDefault(); close(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-xl rounded-2xl border border-mf-border bg-mf-surface p-0 text-mf-text shadow-xl backdrop:bg-mf-overlay">
      {selected && form && <div className="max-h-[90vh] overflow-y-auto p-4 sm:p-6">
        <div className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wider text-mf-accent">UTC schedule exception</p>
          <h3 id="leave-dialog-title" className="mt-1 text-xl font-bold">{record ? 'Edit leave' : 'Add leave'}</h3>
          <p className="mt-1 text-sm text-mf-muted">{fullDate(selected)} · UTC · {statusFor(selected, record, weekly)}</p></div>
          <Button onClick={close} disabled={saving} aria-label="Close leave dialog"><X size={18} aria-hidden="true" /></Button></div>
        <div className="mt-5 space-y-4"><label className="flex min-h-10 items-center gap-2 text-sm font-semibold"><input type="checkbox" className="size-4 accent-mf-accent"
          checked={form.fullDay} onChange={(event) => change({ fullDay: event.target.checked,
            blockedIntervals: event.target.checked ? [] : [{ startTime: '', endTime: '' }] })} />Full-day leave</label>
          {!form.fullDay && <div className="space-y-3"><div className="flex items-center justify-between gap-2"><h4 className="font-semibold">Blocked times · UTC</h4>
            <Button disabled={form.blockedIntervals.length >= 16} onClick={() => change({ blockedIntervals: [...form.blockedIntervals, { startTime: '', endTime: '' }] })}><Plus size={16} aria-hidden="true" />Add interval</Button></div>
            {form.blockedIntervals.map((interval, index) => <div key={index} className="flex flex-wrap items-end gap-2 rounded-xl border border-mf-border bg-mf-soft p-3">
              <Field label={`Start ${index + 1} (UTC)`} className="min-w-28 flex-1"><input type="time" step="60" className={inputClass} value={interval.startTime}
                onChange={(event) => change({ blockedIntervals: form.blockedIntervals.map((item, i) => i === index ? { ...item, startTime: event.target.value } : item) })} /></Field>
              <Field label={`End ${index + 1} (UTC)`} className="min-w-28 flex-1"><input type="time" step="60" className={inputClass} value={interval.endTime}
                onChange={(event) => change({ blockedIntervals: form.blockedIntervals.map((item, i) => i === index ? { ...item, endTime: event.target.value } : item) })} /></Field>
              <Button onClick={() => change({ blockedIntervals: form.blockedIntervals.filter((_, i) => i !== index) })} aria-label={`Remove blocked interval ${index + 1}`}><Trash2 size={16} aria-hidden="true" /></Button>
            </div>)}</div>}
          <Field label="Reason (optional, private)"><textarea className={inputClass + ' min-h-20 resize-y'} maxLength={500} value={form.reason}
            onChange={(event) => change({ reason: event.target.value })} /></Field>
          <p className="text-xs text-mf-muted">The reason is stored with this exception and is not included in activity logs or public slot responses.</p>
          {validation && <p className="text-sm text-mf-danger" role="alert">{validation}</p>}
          {dialogError && <InlineError>{dialogError}</InlineError>}
          <div className="flex flex-wrap justify-between gap-2 border-t border-mf-border pt-4">
            {record ? <Button onClick={() => mutate('delete')} disabled={saving || revisionConflict}><Trash2 size={16} aria-hidden="true" />Delete leave</Button> : <span />}
            <div className="flex flex-wrap gap-2"><Button onClick={reloadSelected} disabled={saving}><RefreshCw size={16} aria-hidden="true" />Reload saved</Button>
              <Button onClick={close} disabled={saving}>Cancel</Button>
              <Button variant="primary" onClick={() => mutate('save')} disabled={saving || revisionConflict || Boolean(validation) || Boolean(record) && !dirty}>{saving ? 'Saving…' : 'Save leave'}</Button></div></div>
        </div>
      </div>}
    </dialog>
  </section>;
}
