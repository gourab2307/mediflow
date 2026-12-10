import { useId } from 'react';
export function AnalyticsPanel({ title, description, children, action, compact = false }) {
  const id = useId();
  return <section aria-labelledby={id} className="min-w-0 rounded-2xl border border-mf-border bg-mf-surface shadow-sm">
    <header className={'flex flex-wrap items-start justify-between gap-3 px-4 pt-4 @lg:px-5' + (compact ? '' : ' @lg:pt-5')}>
      <div className="min-w-0 flex-1"><h3 id={id} className="font-semibold tracking-tight">{title}</h3>
        {description && <p className="mt-1 text-xs leading-5 text-mf-muted">{description}</p>}</div>{action}
    </header><div className={compact ? 'px-4 pt-2 pb-4 @lg:px-5' : 'p-4 @lg:p-5'}>{children}</div>
  </section>;
}
export function AnalyticsMetric({ label, value, detail, icon: Icon, accent = false }) {
  return <div className="min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-4 shadow-sm @lg:p-5">
    <div className="mb-3 flex items-center justify-between gap-2"><p className="text-xs font-medium text-mf-muted">{label}</p>
      <span className={'grid size-8 shrink-0 place-items-center rounded-lg ' + (accent ? 'bg-mf-accent-soft text-mf-accent' : 'bg-mf-soft text-mf-muted')}><Icon size={16} aria-hidden="true" /></span></div>
    <p className="text-xl font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere] @lg:text-2xl">{value}</p>
    <p className="mt-1.5 text-xs leading-5 text-mf-muted [overflow-wrap:anywhere]">{detail}</p>
  </div>;
}
export function AnalyticsDefinitions({ children, notice = '' }) {
  return <details className="min-w-0 rounded-2xl border border-mf-border bg-mf-surface p-4 text-xs text-mf-muted">
    <summary className="cursor-pointer font-medium text-mf-text">Report definitions &amp; data quality{notice && ` · ${notice}`}</summary>
    <div className="mt-3 space-y-2 leading-5">{children}</div>
  </details>;
}

export function AnalyticsLoading({ report }) {
  const patients = report === 'patients';
  const metricCount = { patients: 6, appointments: 4, clinical: 6 }[report] ?? 8;
  return <div role="status" aria-label="Loading analytics report" className="space-y-5">
    <p className="text-sm text-mf-muted">Preparing your hospital report…</p>
    <div className={'grid grid-cols-1 gap-3 @xs:grid-cols-2 ' + (patients ? '@2xl:grid-cols-3' : '@4xl:grid-cols-4')}>{Array.from({ length: metricCount }, (_, i) => <div key={i} className="h-32 rounded-2xl bg-mf-skeleton motion-safe:animate-pulse" />)}</div>
    <div className="grid gap-5 @4xl:grid-cols-[3fr_2fr]"><div className="h-80 rounded-2xl bg-mf-skeleton motion-safe:animate-pulse" /><div className="h-64 rounded-2xl bg-mf-skeleton motion-safe:animate-pulse" /></div>
  </div>;
}
