import { useCallback, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { BarChart3, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, InlineError } from './billing/BillingUi.jsx';
import { inputClass } from './billing/billingApi.js';
import { analyticsRequest, useAnalyticsRead } from './analytics/analyticsApi.js';
import { intervals, intervalLabels, presetRange, rangeError, rangeKey } from './analytics/analyticsDateRange.js';
import { rangeLabel, updatedLabel } from './analytics/analyticsFormat.js';
import AnalyticsFilters from './analytics/AnalyticsFilters.jsx';
import AnalyticsOverview from './analytics/AnalyticsOverview.jsx';
import AnalyticsAppointments from './analytics/AnalyticsAppointments.jsx';
import AnalyticsClinicalActivity from './analytics/AnalyticsClinicalActivity.jsx';
import AnalyticsInventory from './analytics/AnalyticsInventory.jsx';
import AnalyticsFinancial from './analytics/AnalyticsFinancial.jsx';
import AnalyticsPatients from './analytics/AnalyticsPatients.jsx';
import AnalyticsReports from './analytics/AnalyticsReports.jsx';
import { AnalyticsLoading } from './analytics/AnalyticsUi.jsx';
const sections = ['Overview', 'Patients', 'Appointments', 'Clinical Activity', 'Financial', 'Inventory', 'Reports'];
const activeReports = { Overview: AnalyticsOverview, Patients: AnalyticsPatients, Appointments: AnalyticsAppointments, 'Clinical Activity': AnalyticsClinicalActivity, Financial: AnalyticsFinancial, Inventory: AnalyticsInventory };

function ReportWorkspace({ section, token, logout, range, preset, onApply }) {
  const report = section === 'Clinical Activity' ? 'clinical' : section.toLowerCase();
  const Report = activeReports[section];
  const supported = intervals[report];
  const blocked = Boolean(rangeError(range, supported));
  const [revision, setRevision] = useState(0);
  const request = useCallback(async (signal) => {
    try { return await analyticsRequest(range, token, signal, report); }
    catch (error) { if (error.status === 401 && !signal.aborted) logout(); throw error; }
  }, [range, token, logout, report]);
  const { value, loading, stale, error } = useAnalyticsRead(blocked ? null : request, range, revision);
  const refresh = () => setRevision((value) => value + 1);
  return <>
    <AnalyticsFilters applied={range} appliedPreset={preset} onApply={onApply} supported={supported} reportName={section} />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 text-xs leading-5 text-mf-muted"><p className="font-medium text-mf-text" data-testid="applied-range">{rangeLabel(range)} · {intervalLabels[range.interval]} · UTC</p>
        <p role="status">{value ? `Last successful snapshot: ${updatedLabel(value.generatedAt)}${stale ? ' · Previous snapshot; refresh pending or failed.' : ''}` : loading ? 'Retrieving a consistent hospital snapshot…' : blocked ? 'Waiting for a supported reporting interval.' : 'No report loaded for this range.'}</p></div>
      <Button onClick={refresh} disabled={loading || blocked} aria-label="Refresh analytics"><RefreshCw size={15} aria-hidden="true" className={loading ? 'motion-safe:animate-spin' : ''} />{loading ? 'Refreshing' : 'Refresh'}</Button>
    </div>
    {error && <InlineError onRetry={refresh}>{error.message}</InlineError>}
    {loading && !value && <AnalyticsLoading report={report} />}
    {value && <div aria-busy={loading}><Report data={value} /></div>}
  </>;
}
export default function AnalyticsManagement() {
  const { token, user, logout } = useAuth();
  return <AnalyticsSections key={token + ':' + (user?.id ?? user?._id ?? '')} token={token} logout={logout} />;
}

function AnalyticsSections({ token, logout }) {
  const [range, setRange] = useState(() => ({ ...presetRange(), interval: 'daily' }));
  const [preset, setPreset] = useState('last30');
  function apply(next, nextPreset) {
    setRange((previous) => rangeKey(previous) === rangeKey(next) ? previous : next);
    setPreset(nextPreset);
  }
  const [section, setSection] = useState('Overview');
  const reduced = useReducedMotion();
  return <motion.section aria-label="Analytics and Reports" initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0 : 0.18 }} className="@container min-w-0 space-y-5">
    <header className="flex items-start gap-3"><span className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><BarChart3 size={21} aria-hidden="true" /></span><div className="min-w-0"><h1 className="text-xl font-bold tracking-tight @lg:text-2xl">Analytics & Reports</h1><p className="mt-1 text-sm leading-5 text-mf-muted">A clear view of hospital activity, collections and stock health.</p></div></header>
    <nav aria-label="Analytics sections" className="min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-1.5">
      <label className="block px-1 py-1 text-xs text-mf-muted @3xl:hidden">Analytics section<select aria-label="Analytics section" className={inputClass + ' mt-1'} value={section} onChange={(e) => setSection(e.target.value)}>{sections.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
      <div className="hidden flex-wrap gap-1 @3xl:flex">{sections.map((name) => <button key={name} type="button" aria-current={section === name ? 'page' : undefined} onClick={() => setSection(name)} className={'min-h-10 rounded-xl px-3 py-2 text-sm font-medium transition-colors ' + (section === name ? 'bg-mf-accent-soft text-mf-accent' : 'text-mf-muted hover:bg-mf-soft hover:text-mf-text')}>{name}</button>)}</div>
    </nav>
    {activeReports[section] ? <ReportWorkspace key={section} section={section} token={token} logout={logout} range={range} preset={preset} onApply={apply} />
      : <AnalyticsReports token={token} logout={logout} range={range} preset={preset} onApply={apply} />}
  </motion.section>;
}
