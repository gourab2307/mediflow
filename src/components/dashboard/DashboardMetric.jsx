export default function DashboardMetric({ label, value, detail, icon: Icon, tone = 'accent', compact = false }) {
  const tones = { accent: 'bg-mf-accent-soft text-mf-accent', info: 'bg-mf-info-soft text-mf-info',
    violet: 'bg-mf-violet-soft text-mf-violet', warn: 'bg-mf-warn-soft text-mf-warn' };
  return <article className={'min-w-0 rounded-2xl border border-mf-border bg-mf-surface shadow-sm motion-safe:transition-shadow hover:shadow-md ' + (compact ? 'p-4' : 'p-5')}>
    <div className="flex items-start justify-between gap-3"><p className="text-sm font-medium text-mf-secondary">{label}</p>
      <span className={'grid size-10 shrink-0 place-items-center rounded-xl ' + tones[tone]}><Icon size={19} aria-hidden="true" /></span></div>
    <p className={'mt-4 font-bold tabular-nums tracking-tight [overflow-wrap:anywhere] ' + (tone === 'warn' ? 'text-mf-warn ' : '') + (compact ? 'text-xl' : 'text-2xl @2xl:text-3xl')}>{value}</p>
    {detail && <p className="mt-2 text-xs leading-5 text-mf-muted">{detail}</p>}
  </article>;
}
