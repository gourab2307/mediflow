import { useCallback, useState } from 'react';
import { Activity, CalendarDays, ClipboardList, CreditCard, Package, RefreshCw, Settings,
  RotateCcw, Search, ShieldCheck, Stethoscope, UserRound } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, Empty, Field, InlineError, Loading, Pager } from './billing/BillingUi.jsx';
import { inputClass, useDebouncedValue } from './billing/billingApi.js';
import { useInventoryRead } from './inventory/inventoryApi.js';
import { activityActions, activityModules, activityRequest, utcDateError } from './activity/activityApi.js';

const icons = { Authentication: ShieldCheck, Patient: UserRound, Appointment: CalendarDays,
  Clinical: Stethoscope, Billing: CreditCard, Inventory: Package, Administration: Settings };
const tones = { Authentication: 'bg-mf-violet-soft text-mf-violet', Patient: 'bg-mf-accent-soft text-mf-accent',
  Appointment: 'bg-mf-info-soft text-mf-info', Clinical: 'bg-mf-success-soft text-mf-success',
  Billing: 'bg-mf-warn-soft text-mf-warn', Inventory: 'bg-mf-info-soft text-mf-info',
  Administration: 'bg-mf-violet-soft text-mf-violet' };
const blank = { search: '', module: '', action: '', role: '', from: '', to: '', page: 1, limit: 10 };
const actionLabel = (value) => ({ ProfileUpdate: 'Profile updated', PasswordChange: 'Password changed',
  HospitalSettingsUpdate: 'Hospital information updated', UserUpdate: 'User account updated',
  DoctorSelfProfileUpdate: 'Doctor profile updated', DoctorSelfAvailabilityChange: 'Doctor availability changed',
  DoctorPasswordChange: 'Doctor password changed' })[value] ?? value.replace(/([a-z])([A-Z])/g, '$1 $2');

function ActivityRow({ row }) {
  const Icon = icons[row.module] ?? Activity;
  const timestamp = new Date(row.timestamp);
  const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(timestamp);
  return <li className="min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-4 shadow-sm @lg:p-5">
    <div className="flex min-w-0 items-start gap-3">
      <span className={'grid size-10 shrink-0 place-items-center rounded-xl ' + (tones[row.module] ?? tones.Administration)}>
        <Icon size={19} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="min-w-0 text-sm font-semibold leading-6 [overflow-wrap:anywhere] @lg:text-base">{row.summary}</h3>
          <span className="rounded-full border border-mf-border bg-mf-soft px-2.5 py-0.5 text-xs font-semibold text-mf-secondary">{row.module}</span>
        </div>
        <p className="mt-1 text-xs leading-5 text-mf-muted [overflow-wrap:anywhere]">{actionLabel(row.action)} <span aria-hidden="true">·</span> {row.actor.name} <span aria-hidden="true">·</span> <span className="capitalize">{row.actor.role}</span></p>
      </div>
      <time dateTime={row.timestamp} title={timestamp.toISOString()} className="hidden shrink-0 text-right text-xs leading-5 text-mf-muted @2xl:block">{when} UTC</time>
    </div>
    <time dateTime={row.timestamp} title={timestamp.toISOString()} className="mt-3 block border-t border-mf-border pt-2.5 text-xs text-mf-muted @2xl:hidden">{when} UTC</time>
  </li>;
}

function ActivityWorkspace({ token, logout }) {
  const [filters, setFilters] = useState(blank);
  const [dates, setDates] = useState({ from: '', to: '' });
  const [dateError, setDateError] = useState('');
  const [revision, setRevision] = useState(0);
  const settledSearch = useDebouncedValue(filters.search.trim());
  const searching = settledSearch !== filters.search.trim();
  const params = { ...filters, search: settledSearch };
  const key = JSON.stringify(params);
  const load = useCallback(async (signal) => {
    try { return await activityRequest(token, JSON.parse(key), signal); }
    catch (error) { if (error.status === 401 && !signal.aborted) logout(); throw error; }
  }, [token, logout, key]);
  const result = useInventoryRead(load, key, revision, !searching);
  const refresh = () => setRevision((value) => value + 1);
  const change = (field, value) => setFilters((current) => ({ ...current, [field]: value,
    ...(field === 'module' ? { action: '' } : {}), page: field === 'page' ? value : 1 }));
  const actions = filters.module ? activityActions[filters.module] : [...new Set(Object.values(activityActions).flat())].sort();
  function applyDates(event) {
    event.preventDefault();
    const problem = utcDateError(dates.from, dates.to);
    setDateError(problem);
    if (!problem) setFilters((current) => ({ ...current, ...dates, page: 1 }));
  }
  function reset() {
    setFilters(blank);
    setDates({ from: '', to: '' });
    setDateError('');
    setRevision((value) => value + 1);
  }
  const rows = result.value?.data ?? [];

  return <section aria-label="Activity Logs" className="@container min-w-0 space-y-5">
    <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><ClipboardList size={21} aria-hidden="true" /></span>
        <div className="min-w-0"><h1 className="text-xl font-bold tracking-tight @lg:text-2xl">Activity Logs</h1>
          <p className="mt-1 text-sm leading-6 text-mf-muted">A read-only record of hospital operations and account activity.</p></div>
      </div>
      <Button onClick={refresh} disabled={result.loading} aria-label="Refresh activity logs"><RefreshCw size={16} aria-hidden="true" className={result.loading ? 'motion-safe:animate-spin' : ''} />Refresh</Button>
    </header>

    <section aria-label="Activity filters" className="min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-4 shadow-sm @lg:p-5">
      <div className="grid min-w-0 gap-3 @xl:grid-cols-2 @3xl:grid-cols-4">
        <Field label="Search activity"><span className="relative block min-w-0"><Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-3 text-mf-muted" />
          <input type="search" className={inputClass + ' pl-9'} maxLength={80} placeholder="Summary, action or actor" value={filters.search} onChange={(event) => change('search', event.target.value)} /></span></Field>
        <Field label="Module"><select className={inputClass} value={filters.module} onChange={(event) => change('module', event.target.value)}>
          <option value="">All modules</option>{activityModules.map((module) => <option key={module}>{module}</option>)}</select></Field>
        <Field label="Action"><select className={inputClass} value={filters.action} onChange={(event) => change('action', event.target.value)}>
          <option value="">All actions</option>{actions.map((action) => <option key={action} value={action}>{actionLabel(action)}</option>)}</select></Field>
        <Field label="Actor role"><select className={inputClass} value={filters.role} onChange={(event) => change('role', event.target.value)}>
          <option value="">All roles</option><option value="admin">Administrator</option><option value="doctor">Doctor</option><option value="patient">Patient</option></select></Field>
      </div>
      <form onSubmit={applyDates} className="mt-4 grid min-w-0 items-end gap-3 border-t border-mf-border pt-4 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <Field label="From (UTC)"><input className={inputClass} type="date" value={dates.from} onChange={(event) => setDates((current) => ({ ...current, from: event.target.value }))} /></Field>
        <Field label="To (UTC)"><input className={inputClass} type="date" value={dates.to} onChange={(event) => setDates((current) => ({ ...current, to: event.target.value }))} /></Field>
        <Button type="submit">Apply dates</Button>
      </form>
      {dateError && <p role="alert" className="mt-2 text-sm text-mf-danger">{dateError}</p>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs leading-5 text-mf-muted">Times are shown in UTC. Date filters include the entire selected day.</p>
        <Button variant="quiet" onClick={reset}><RotateCcw size={15} aria-hidden="true" />Reset filters</Button>
      </div>
    </section>

    {result.error && <InlineError onRetry={refresh}>{result.error.message}</InlineError>}
    <section aria-label="Activity results" aria-busy={result.loading || searching} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Recorded activity</h2>
        {result.value && <p role="status" className="text-xs text-mf-muted">{result.value.pagination.total.toLocaleString('en-IN')} {result.value.pagination.total === 1 ? 'event' : 'events'}</p>}
      </div>
      {(result.loading || searching) && !result.value ? <div className="rounded-2xl border border-mf-border bg-mf-surface p-4"><Loading label="Loading activity logs" lines={5} /></div>
        : rows.length ? <><ol className="grid min-w-0 gap-3">{rows.map((row) => <ActivityRow key={row.id} row={row} />)}</ol>
          <Pager pagination={result.value.pagination} label="Activity logs" disabled={result.loading || searching} onPage={(page) => change('page', page)} /></>
          : !result.error && !result.loading && !searching ? <Empty>No activity matches these filters.</Empty> : null}
    </section>
  </section>;
}

export default function ActivityLogsManagement() {
  const { token, user, logout } = useAuth();
  return <ActivityWorkspace key={token + ':' + (user?.id ?? user?._id ?? '')} token={token} logout={logout} />;
}
