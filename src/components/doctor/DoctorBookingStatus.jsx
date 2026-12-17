import { useEffect, useRef, useState } from 'react';
import { CalendarCheck2, RefreshCw } from 'lucide-react';
import { Button, InlineError, Loading } from '../billing/BillingUi.jsx';
import { doctorBookingStatusChange, doctorBookingStatusRead } from './doctorBookingStatusApi.js';

export default function DoctorBookingStatus({ token, onLogout }) {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [changeError, setChangeError] = useState('');
  const [success, setSuccess] = useState('');
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const request = useRef(null);
  useEffect(() => {
    const controller = new AbortController(); request.current = controller;
    doctorBookingStatusRead(token, controller.signal).then((value) => {
      if (controller.signal.aborted) return;
      setStatus(value); setError(''); setLoading(false);
    }).catch((cause) => {
      if (controller.signal.aborted) return;
      if (cause.status === 401) { onLogout(); return; }
      setError(cause.message); setLoading(false);
    });
    return () => controller.abort();
  }, [token, onLogout, revision]);
  useEffect(() => () => request.current?.abort(), []);

  const refresh = () => {
    if (lock.current) return;
    setLoading(true); setError(''); setChangeError(''); setSuccess('');
    setRevision((value) => value + 1);
  };
  const change = async () => {
    if (lock.current || loading || !status) return;
    const next = status === 'Available' ? 'Unavailable' : 'Available';
    const explanation = next === 'Unavailable'
      ? 'Become unavailable? This blocks new bookings. Existing appointments will not be cancelled.'
      : 'Become available? New bookings may be accepted subject to your working hours, leave and existing appointments.';
    if (!window.confirm(explanation)) return;
    lock.current = true; setSaving(true); setChangeError(''); setSuccess('');
    const controller = new AbortController(); request.current = controller;
    try {
      const confirmed = await doctorBookingStatusChange(token, next, controller.signal);
      if (controller.signal.aborted) return;
      setStatus(confirmed); setSuccess(`Booking status changed to ${confirmed}.`);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause.status === 401) { onLogout(); return; }
      setChangeError(cause.message);
    } finally {
      if (request.current === controller) request.current = null;
      lock.current = false; setSaving(false);
    }
  };

  return <section aria-labelledby="doctor-booking-status-heading" className="min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-4 shadow-sm sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div className="flex min-w-0 items-start gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><CalendarCheck2 size={20} aria-hidden="true" /></span>
      <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">New appointment bookings</p>
        <h2 id="doctor-booking-status-heading" className="mt-1 text-xl font-bold sm:text-2xl">Booking availability</h2>
        <p className="mt-1 max-w-xl text-sm text-mf-muted">Unavailable blocks new bookings without cancelling existing appointments. Your working hours, leave and booked slots still apply when available.</p></div></div>
      <Button onClick={refresh} disabled={loading || saving} aria-label="Refresh booking status"><RefreshCw size={16} aria-hidden="true" />Refresh</Button></div>
    {loading && <div className="mt-5"><Loading label="Loading booking availability" lines={2} /></div>}
    {!loading && error && <div className="mt-5"><InlineError onRetry={refresh}>{error}</InlineError></div>}
    {!loading && status && <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-mf-border bg-mf-soft p-4">
      <div><p className="text-xs font-semibold uppercase tracking-wide text-mf-muted">Current server status</p>
        <p className={'mt-1 inline-flex rounded-full px-3 py-1 text-sm font-bold ' + (status === 'Available'
          ? 'bg-mf-success-soft text-mf-success' : 'bg-mf-warn-soft text-mf-warn')}>{status}</p></div>
      <Button onClick={change} disabled={saving} variant={status === 'Available' ? 'secondary' : 'primary'}>
        {saving ? 'Updating…' : status === 'Available' ? 'Become unavailable' : 'Become available'}</Button></div>}
    {changeError && <div className="mt-3"><InlineError onRetry={refresh}>{changeError}</InlineError></div>}
    {success && <p className="mt-3 text-sm text-mf-success" role="status">{success}</p>}
  </section>;
}
