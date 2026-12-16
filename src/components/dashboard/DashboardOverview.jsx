import { ArrowRight, Banknote, Building2, CalendarDays, CreditCard, PackageCheck, RefreshCw, UserRound, Users, Warehouse } from 'lucide-react';
import AnalyticsFilters from '../analytics/AnalyticsFilters.jsx';
import { TrendChart } from '../analytics/AnalyticsCharts.jsx';
import { AnalyticsPanel } from '../analytics/AnalyticsUi.jsx';
import { amount, count, rangeLabel, updatedLabel } from '../analytics/analyticsFormat.js';
import DashboardMetric from './DashboardMetric.jsx';
import { appointmentSeries, chartRows, revenueSeries } from './dashboardView.js';
import { AttentionRequired, DashboardDepartments, DashboardOutcomes, RecentActivity, TodaySchedule } from './DashboardWidgets.jsx';

export default function DashboardOverview({ user, onNavigate, dashboard }) {
  const { range, preset, apply, refresh, data, error, loading } = dashboard;
  const current = data?.currentSnapshot;
  const period = data?.selectedPeriod;
  const primary = current ? [
    ['Active patients', count(current.patients.active), 'Current patient profiles', Users, 'accent'],
    ['Active doctors', count(current.doctors.active), 'Current doctor directory', UserRound, 'info'],
    ["Today's scheduled appointments", count(current.today.scheduledCount), `${current.today.date} · UTC`, CalendarDays, 'violet'],
    ['Total collected', amount(current.financial.totalCollectedPaise), 'All-time Billing collections', Banknote, 'accent'],
  ] : [];
  const secondary = current ? [
    ['Active departments', count(current.departments.active), Building2, 'accent'],
    ['Outstanding balance', amount(current.financial.totalOutstandingPaise), CreditCard, 'info'],
    ['Usable inventory value', amount(current.inventory.valuation.usableCostPaise), PackageCheck, 'violet'],
    ['Low-stock items', count(current.inventory.lowStockItemCount), Warehouse, current.inventory.lowStockItemCount > 0 ? 'warn' : 'accent'],
  ] : [];
  return <div className="space-y-6">
    <section className="relative overflow-hidden rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-7 @3xl:p-8">
      <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-16 size-52 rounded-full bg-mf-accent-soft opacity-70 blur-3xl" />
      <div className="relative flex flex-wrap items-start justify-between gap-5">
        <div className="min-w-0"><p className="text-xs font-bold uppercase tracking-[0.16em] text-mf-accent">Hospital overview</p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Welcome back, {user?.name?.split(' ')[0] || 'Administrator'}</h2>
          <p className="mt-2 text-sm text-mf-secondary [overflow-wrap:anywhere]">{current?.hospitalName || (loading ? 'Loading hospital information…' : 'Hospital information unavailable')}</p>
          <p className="mt-3 text-xs text-mf-muted">{data ? `Last updated ${updatedLabel(data.generatedAt)}` : 'Live dashboard snapshot'}</p>
        </div>
        <button type="button" onClick={refresh} disabled={loading} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-mf-border bg-mf-surface px-4 py-2 text-sm font-semibold hover:bg-mf-soft disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-mf-accent">
          <RefreshCw size={16} aria-hidden="true" className={loading ? 'motion-safe:animate-spin' : ''} />Refresh
        </button>
      </div>
    </section>
    <AnalyticsFilters applied={range} appliedPreset={preset} onApply={apply} supported={['daily', 'monthly']} reportName="Dashboard" />
    {error && <div role={error.status === 403 ? 'alert' : 'status'} className="rounded-2xl border border-mf-border bg-mf-surface p-5">
      <p className="font-semibold">{error.status === 403 ? 'Access denied' : 'Dashboard unavailable'}</p><p className="mt-1 text-sm text-mf-muted">{error.message}</p>
      {error.status !== 403 && <button type="button" onClick={refresh} className="mt-3 rounded-lg bg-mf-accent px-4 py-2 text-sm font-semibold text-mf-on-accent">Retry</button>}
    </div>}
    {loading && <div role="status" aria-label="Loading dashboard" className="space-y-5 animate-pulse motion-reduce:animate-none">
      <div className="h-6 w-44 rounded-lg bg-mf-soft" /><div className="grid gap-4 sm:grid-cols-2 @4xl:grid-cols-4">{Array.from({ length: 4 }, (_, index) => <div key={index} className="h-36 rounded-2xl bg-mf-soft" />)}</div>
      <div className="h-6 w-36 rounded-lg bg-mf-soft" /><div className="grid gap-4 sm:grid-cols-2 @4xl:grid-cols-4">{Array.from({ length: 4 }, (_, index) => <div key={index} className="h-28 rounded-2xl bg-mf-soft" />)}</div>
    </div>}
    {current && <>
      <section aria-labelledby="dashboard-current"><div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h3 id="dashboard-current" className="text-base font-bold">Current hospital snapshot</h3><p className="text-xs text-mf-muted">Independent of selected reporting dates</p></div>
        <div className="grid gap-4 sm:grid-cols-2 @4xl:grid-cols-4">{primary.map(([label, value, detail, icon, tone]) => <DashboardMetric key={label} label={label} value={value} detail={detail} icon={icon} tone={tone} />)}</div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 @4xl:grid-cols-4">{secondary.map(([label, value, icon, tone]) => <DashboardMetric key={label} compact label={label} value={value} icon={icon} tone={tone} />)}</div>
        {current.inventory.valuation.usableCostPaise === null && <p role="status" className="mt-3 text-xs text-mf-warn">Usable inventory value is unavailable because recorded stock or cost data is incomplete.</p>}
      </section>
      <section aria-labelledby="dashboard-period" className="rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 id="dashboard-period" className="text-base font-bold">Selected-period activity</h3><p className="text-xs text-mf-muted">{rangeLabel(range)} · {range.interval} UTC buckets</p></div>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2 @4xl:grid-cols-4">{[
          ['Appointments scheduled', count(period.metrics.appointments.scheduled), 'By appointment date'],
          ['Appointments booked', count(period.metrics.appointments.booked), 'By creation date'],
          ['Payments collected', amount(period.metrics.financial.collectedPaise), 'By payment date'],
          ['Amount billed', amount(period.metrics.financial.billedPaise), 'By issue date'],
        ].map(([label, value, detail]) => <div key={label} className="min-w-0 rounded-xl bg-mf-soft p-4"><dt className="text-xs text-mf-secondary">{label}</dt><dd className="mt-2 text-lg font-bold tabular-nums [overflow-wrap:anywhere]">{value}</dd><p className="mt-1 text-xs text-mf-muted">{detail}</p></div>)}</dl>
      </section>
      <section aria-label="Selected-period charts" className="grid min-w-0 items-start gap-5 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-5">
          <AnalyticsPanel title="Appointment trends" description="Bookings and scheduled visits by UTC date."><TrendChart title="Dashboard appointment trends" rows={chartRows(period.trends)} series={appointmentSeries} interval={range.interval} /></AnalyticsPanel>
          <AnalyticsPanel title="Revenue trends · INR" description="Billed and collected amounts by UTC date."><TrendChart title="Dashboard revenue trends" rows={chartRows(period.trends)} series={revenueSeries} monetary interval={range.interval} /></AnalyticsPanel>
          <DashboardDepartments departments={period.departments} onNavigate={onNavigate} />
        </div>
        <div className="min-w-0 space-y-5">
          <DashboardOutcomes outcomes={period.appointmentOutcomes} scheduled={period.metrics.appointments.scheduled} />
          <TodaySchedule today={current.today} onNavigate={onNavigate} />
          <AttentionRequired alerts={data.alerts} onNavigate={onNavigate} />
        </div>
      </section>
      <RecentActivity activity={data.recentActivity} onNavigate={onNavigate} />
      <section aria-label="Quick navigation" className="rounded-2xl border border-mf-border bg-mf-surface p-5 shadow-sm sm:p-6"><h3 className="font-bold">Quick navigation</h3><p className="mt-1 text-xs text-mf-muted">Open a management workspace</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 @4xl:grid-cols-4">{[
          ['Patients', Users], ['Appointments', CalendarDays], ['Billing', CreditCard], ['Analytics', Banknote],
        ].map(([label, Icon]) => <button key={label} type="button" onClick={() => onNavigate(label)} className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-mf-border p-3 text-left text-sm font-semibold hover:border-mf-accent hover:bg-mf-soft focus-visible:outline-2 focus-visible:outline-mf-accent"><span className="flex items-center gap-2"><Icon size={18} aria-hidden="true" className="text-mf-accent" />{label}</span><ArrowRight size={16} aria-hidden="true" className="text-mf-muted" /></button>)}</div>
      </section>
    </>}
  </div>;
}
