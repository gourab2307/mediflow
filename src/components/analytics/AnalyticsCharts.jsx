import { useEffect, useId, useRef, useState } from 'react';
import { amount, bucketLabel, chartRows, count, outcomeRows, percent, populationShare, utcDate } from './analyticsFormat.js';
import { inputClass } from '../billing/billingApi.js';

const compactNumber = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });

export function TrendChart({ title, rows, series, monetary = false, compact = false, interval, stacked = false }) {
  const sorted = chartRows(rows);
  const [selection, setSelection] = useState(null);
  const holder = useRef(null);
  const [width, setWidth] = useState(480);
  const id = useId();
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(1, entry.contentRect.width)));
    observer.observe(holder.current);
    return () => observer.disconnect();
  }, []);
  const index = Math.min(selection ?? Math.max(0, sorted.length - 1), Math.max(0, sorted.length - 1));
  const row = sorted[index];
  const values = stacked
    ? sorted.map((entry) => series.reduce((sum, s) => sum + s.read(entry), 0))
    : sorted.flatMap((entry) => series.map((s) => s.read(entry))).filter((v) => Number.isSafeInteger(v) && v >= 0);
  const dataMax = Math.max(0, ...values);
  const max = Math.max(1, dataMax);
  const axisMax = monetary ? max / 100 : max;
  const left = axisMax >= 1e12 ? 68 : axisMax >= 1e8 || monetary ? 56 : 38;
  const right = width - 12;
  const top = 12;
  const bottom = compact ? 86 : 134;
  const height = bottom + 24;
  const step = (right - left) / sorted.length;
  const barWidth = Math.min(32, step * 0.78);
  const x = (i) => stacked ? left + step * (i + 0.5) : sorted.length <= 1 ? (left + right) / 2 : left + (right - left) * i / (sorted.length - 1);
  const y = (value) => bottom - (value / max) * (bottom - top);
  const format = monetary ? amount : count;
  const ticks = dataMax === 0 ? [0] : [...new Set([0, ...(monetary && dataMax < 100 ? [] : [monetary ? max / 2 : Math.ceil(max / 2)]), max])];
  const inspect = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    const cursor = (event.clientX - box.left) * width / box.width;
    const nearest = stacked ? Math.floor((cursor - left) / step) : Math.round((cursor - left) / (right - left) * (sorted.length - 1));
    setSelection(Math.max(0, Math.min(sorted.length - 1, nearest)));
  };
  return <div ref={holder} className="min-w-0">
    {!sorted.length ? <p className="rounded-xl bg-mf-soft p-5 text-sm text-mf-muted">No time-series data was returned for this period.</p> : <>
      {series.length > 1 && <div className="mb-2 flex flex-wrap gap-x-4 gap-y-2 text-xs text-mf-muted">{series.map((s) => <span key={s.key} className="inline-flex items-center gap-2"><svg width="18" height="6" aria-hidden="true">{stacked ? <rect width="18" height="6" rx="2" fill={s.color} /> : <line x1="0" x2="18" y1="3" y2="3" stroke={s.color} strokeWidth="2.5" strokeDasharray={s.dash} />}</svg>{s.label}</span>)}</div>}
      <svg role="img" tabIndex={0} aria-labelledby={id + '-title ' + id + '-desc'} viewBox={`0 0 ${width} ${height}`}
        className="block w-full rounded-lg text-mf-muted focus-visible:outline-2 focus-visible:outline-mf-accent" onPointerMove={inspect}
        onKeyDown={(event) => {
          const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: sorted.length - 1 }[event.key];
          if (next !== undefined) { event.preventDefault(); setSelection(Math.max(0, Math.min(sorted.length - 1, next))); }
        }}>
        <title id={id + '-title'}>{title}</title><desc id={id + '-desc'}>{interval === 'weekly' && 'Week labels mark Monday starts. '}Use Left and Right arrow keys to inspect each UTC bucket. Use Home and End to jump to the first or last bucket. Exact values and UTC dates appear below. {monetary && 'The axis shows approximate INR.'}</desc>
        {ticks.map((value) => <g key={value}><line x1={left} x2={right} y1={y(value)} y2={y(value)} stroke="var(--color-border)" strokeDasharray="3 4" />
          <text x={left - 8} y={y(value) + 4} textAnchor="end" fill="currentColor" fontSize="10">{monetary && dataMax < 100 ? (value / 100).toFixed(2) : compactNumber.format(monetary ? value / 100 : value)}</text></g>)}
        <line x1={x(index)} x2={x(index)} y1={top} y2={bottom} stroke="var(--color-text-muted)" strokeDasharray="2 4" opacity=".65" />
        {stacked ? <StackedBars rows={sorted} series={series} x={x} y={y} barWidth={barWidth} /> : series.map((s) => {
          const segments = [[]];
          sorted.forEach((entry, i) => { const value = s.read(entry); if (Number.isSafeInteger(value) && value >= 0) segments.at(-1).push([x(i), y(value)]); else segments.push([]); });
          return <g key={s.key}>{segments.filter((segment) => segment.length).map((points, i) => points.length === 1
            ? <circle key={i} cx={points[0][0]} cy={points[0][1]} r="3" fill={s.color} />
            : <polyline key={i} points={points.map((p) => p.join(',')).join(' ')} fill="none" stroke={s.color} strokeWidth="2.5" strokeDasharray={s.dash} strokeLinejoin="round" />)}
            {Number.isSafeInteger(s.read(row)) && <circle cx={x(index)} cy={y(s.read(row))} r="4" fill={s.color} stroke="var(--color-surface)" strokeWidth="2" />}</g>;
        })}
        {[...new Set([0, Math.floor((sorted.length - 1) / 2), sorted.length - 1])].map((i) => <text key={i} x={x(i)} y={bottom + 18} textAnchor={sorted.length === 1 ? 'middle' : i === 0 ? 'start' : i === sorted.length - 1 ? 'end' : 'middle'} fill="currentColor" fontSize="10">{bucketLabel(sorted[i].period)}</text>)}
      </svg>
      <div className="mt-2 flex flex-wrap items-start gap-x-4 gap-y-2 rounded-xl bg-mf-soft px-3 py-2">
        <label className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-mf-muted">
          <span>{interval === 'weekly' ? 'Inspect UTC week' : 'Inspect UTC bucket'}</span>
          <select className={inputClass.replace('w-full', 'w-auto max-w-full')} aria-label={title + ' period'} value={index} onChange={(e) => setSelection(Number(e.target.value))}>
            {sorted.map((entry, i) => <option key={entry.period} value={i}>{interval === 'weekly' ? `Week of ${utcDate(entry.period)}` : bucketLabel(entry.period)}</option>)}
          </select>
        </label>
        <div className="min-w-0 flex-[1_1_12rem] self-center" aria-live="polite" aria-atomic="true">
          <p className="text-xs text-mf-muted">{utcDate(row.effectiveStart)} – {utcDate(new Date(Date.parse(row.effectiveEndExclusive) - 1).toISOString())} · UTC{monetary ? ' · INR' : ''}</p>
          <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{series.map((s) => <div key={s.key} className="flex min-w-0 flex-wrap items-baseline gap-x-2"><dt className="text-xs text-mf-muted">{s.label}</dt><dd className="min-w-0 text-sm font-semibold tabular-nums [overflow-wrap:anywhere]">{format(s.read(row))}</dd></div>)}</dl>
        </div>
      </div>
    </>}
  </div>;
}

function StackedBars({ rows, series, x, y, barWidth }) {
  return rows.map((row, i) => {
    const bars = [];
    let cumulative = 0;
    for (const metric of series) {
      const value = metric.read(row);
      if (!value) continue;
      const bottom = y(cumulative);
      cumulative += value;
      const top = y(cumulative);
      bars.push(<rect key={metric.key} x={x(i) - barWidth / 2} y={top} width={barWidth} height={bottom - top} fill={metric.color} />);
    }
    return <g key={row.period}>{bars}</g>;
  });
}

export function OutcomeChart({ outcomes, scheduled }) {
  const rows = outcomeRows(outcomes);
  const total = rows.reduce((sum, row) => sum + BigInt(row.value), 0n);
  return <div>
    {!rows.length ? <p className="rounded-xl bg-mf-soft p-5 text-sm text-mf-muted">No appointments scheduled in this period.</p> : <div className="flex flex-wrap items-center gap-5">
      <svg viewBox="0 0 144 144" role="img" aria-label={`Current outcomes for ${count(scheduled)} scheduled appointments`} className="mx-auto size-36 shrink-0">
        {rows.map((row, i) => { const share = row.value / Number(total) * 100; const start = Number(rows.slice(0, i).reduce((sum, entry) => sum + BigInt(entry.value), 0n)) / Number(total) * 100;
          return <circle key={row.status} cx="72" cy="72" r="54" pathLength="100" fill="none" stroke={row.color} strokeWidth="13" strokeDasharray={`${share} ${100 - share}`} strokeDashoffset={-start} transform="rotate(-90 72 72)"><title>{row.status}: {count(row.value)}</title></circle>; })}
        <text x="72" y="69" textAnchor="middle" fill="var(--color-text)" fontSize="16" fontWeight="600">{count(scheduled).length > 10 ? 'Scheduled' : count(scheduled)}</text><text x="72" y="87" textAnchor="middle" fill="var(--color-text-muted-strong)" fontSize="10">scheduled</text>
      </svg>
      <dl className="min-w-36 flex-1 space-y-2.5">{rows.map((row) => <div key={row.status} className="flex items-center justify-between gap-4 text-sm"><dt className="flex items-center gap-2"><span className="size-2 rounded-full" style={{ background: row.color }} />{row.status}</dt><dd className="min-w-0 text-right font-semibold tabular-nums [overflow-wrap:anywhere]">{count(row.value)}</dd></div>)}</dl>
    </div>}
    {total !== BigInt(scheduled) && <p role="status" className="mt-3 text-xs text-mf-warn">Outcome counts do not reconcile with the scheduled cohort. Refresh this report.</p>}
  </div>;
}

export function DepartmentChart({ departments, compactIds = false }) {
  const rows = [...departments.rows, ...(departments.other ? [departments.other] : []), ...(departments.unattributed ? [departments.unattributed] : [])];
  const names = new Map();
  for (const row of rows) names.set(row.name, (names.get(row.name) ?? 0) + 1);
  const max = Math.max(1, ...rows.map((row) => row.scheduled));
  return rows.length ? <ol className="space-y-4">{rows.map((row, i) => <li key={row.id ?? 'group-' + i}>
    <div className="mb-1.5 flex items-start justify-between gap-3 text-sm"><div className="min-w-0"><span className="block font-medium [overflow-wrap:anywhere]" title={row.name}>{row.name}</span>
      {row.id && (!compactIds || names.get(row.name) > 1 || row.attribution === 'danglingReference') && <span title={row.id} className="block text-[10px] text-mf-muted"><span className="sr-only">Department {row.id}. </span><span aria-hidden="true">Department …{row.id.slice(-6)}</span>{row.attribution === 'danglingReference' ? ' · directory record missing' : ''}</span>}</div><span className="shrink-0 font-semibold tabular-nums">{count(row.scheduled)}</span></div>
    <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-mf-soft"><div className="h-full rounded-full bg-mf-accent" style={{ width: `${row.scheduled / max * 100}%` }} /></div>
  </li>)}</ol> : <p className="text-sm text-mf-muted">No department activity for this period.</p>;
}

export function PopulationChart({ rows, total, empty, donut = false, centerLabel }) {
  const segments = [];
  let offset = 0;
  for (const row of rows) {
    const share = populationShare(row.value, total);
    if (!share) continue;
    segments.push({ ...row, share, offset });
    offset += share;
  }
  return <div className={donut && segments.length ? 'flex flex-wrap items-center gap-x-4 gap-y-3' : ''}>
    {donut && segments.length > 0 && <svg viewBox="0 0 104 104" aria-hidden="true" className="mx-auto size-26 shrink-0">
      {segments.map(({ label, color, share, offset }) => <circle key={label} cx="52" cy="52" r="40" pathLength="100"
        fill="none" stroke={color} strokeWidth="12" strokeDasharray={`${share} ${100 - share}`} strokeDashoffset={-offset}
        transform="rotate(-90 52 52)" />)}
      {centerLabel && count(total).length <= 10 && <text x="52" y="49" textAnchor="middle" fill="currentColor" className="text-[12px] font-semibold">{count(total)}</text>}
      <text x="52" y={centerLabel && count(total).length <= 10 ? 64 : 55} textAnchor="middle" fill="currentColor" className="text-[11px] font-medium">{centerLabel ?? 'Profiles'}</text>
    </svg>}
    {!donut && segments.length > 0 && <div aria-hidden="true" className="mb-3 flex h-2.5 overflow-hidden rounded-full bg-mf-soft">
      {segments.map(({ label, color, share }) => <span key={label} style={{ width: `${share}%`, backgroundColor: color }} />)}
    </div>}
    {segments.length === 0 && <p className="mb-3 rounded-lg bg-mf-soft px-3 py-2 text-xs text-mf-muted">{empty}</p>}
    <dl className="min-w-0 flex-[1_1_10rem] space-y-2">
      {rows.map(({ label, color, value }) => <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs">
        <dt className="flex min-w-0 items-baseline gap-2 text-mf-muted"><span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />{label}</dt>
        <dd className="min-w-0 font-semibold tabular-nums [overflow-wrap:anywhere]">{count(value)}</dd>
      </div>)}
    </dl>
  </div>;
}

export function PopulationBars({ rows, total, showPercent = false }) {
  return <dl className="space-y-2.5">
    {rows.map(({ label, value, color }) => {
      const share = populationShare(value, total);
      return <div key={label}>
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs">
          <dt className="min-w-0 text-mf-muted [overflow-wrap:anywhere]">{label}</dt>
          <dd className="min-w-0 font-semibold tabular-nums [overflow-wrap:anywhere]">
            {count(value)}
            {showPercent && share !== null && <span className="ml-2 font-normal text-mf-muted">{percent(share)}</span>}
          </dd>
        </div>
        <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-mf-soft">
          <div className="h-full rounded-full" style={{ width: `${share ?? 0}%`, backgroundColor: color }} />
        </div>
      </div>;
    })}
  </dl>;
}
