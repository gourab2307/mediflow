import { useId, useState } from 'react';
import { Empty, Field } from '../billing/BillingUi.jsx';
import { dateLabel, inputClass } from '../billing/billingApi.js';
import { quantity, valueLabel, valuationNote } from './inventoryFormat.js';

const movementSeries = [
  ['Receipt', 'Receipts', 'var(--color-accent)', ''],
  ['Issue', 'Issues', 'var(--color-info)', '9 4'],
  ['Adjustment Increase', 'Adjustment increases', 'var(--color-violet)', '3 3'],
  ['Adjustment Decrease', 'Adjustment decreases', 'var(--color-warning)', '10 3 2 3'],
  ['Disposal', 'Disposals', 'var(--color-danger)', '2 5'],
];
const countSeries = [
  ['logicalOperationCount', 'Logical operations', 'var(--color-accent)', ''],
  ['movementCount', 'Batch movements', 'var(--color-info)', '9 4'],
];
const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function periodLabel(period) {
  return period.length === 7 ? monthLabel.format(new Date(period + '-01T00:00:00Z')) : dateLabel(period);
}

function linePoints(rows, getValue, x, y) {
  const segments = [];
  let segment = [];
  for (const [index, row] of rows.entries()) {
    const value = getValue(row);
    if (value == null) {
      if (segment.length) segments.push(segment);
      segment = [];
    } else {
      segment.push([x(index), y(value)]);
    }
  }
  if (segment.length) segments.push(segment);
  return segments;
}

export function InventoryTrends({ data }) {
  const [mode, setMode] = useState('value');
  const [selected, setSelected] = useState(null);
  const id = useId();
  const rows = data.trends;
  const valueMode = mode === 'value';
  const series = valueMode ? movementSeries : countSeries;
  const read = (row, key) => valueMode ? row.byType[key].acquisitionCostPaise : row[key];
  const values = rows.flatMap((row) => series.map(([key]) => read(row, key)));
  const peak = Math.max(1, ...values.filter((value) => value !== null));
  const hasGap = values.includes(null);
  const hasActivity = rows.some((row) => row.movementCount > 0 || row.logicalOperationCount > 0);
  const picked = rows.findIndex((row) => row.period === selected);
  const activeIndex = picked === -1 ? rows.length - 1 : picked;
  const active = rows[activeIndex];
  const x = (index) => rows.length === 1 ? 330 : 76 + index * 506 / (rows.length - 1);
  const y = (value) => 152 - value / peak * 130;
  const format = valueMode ? valueLabel : quantity;

  return (
    <figure aria-labelledby={id} className="min-w-0 space-y-3">
      <figcaption id={id} className="sr-only">Inventory movement trends by UTC period</figcaption>
      <div className="grid gap-3 @lg:grid-cols-2">
        <Field label="Chart measure">
          <select className={inputClass} value={mode} onChange={(event) => setMode(event.target.value)}>
            <option value="value">Acquisition cost (INR)</option>
            <option value="counts">Operations and movements</option>
          </select>
        </Field>
        {hasActivity && <Field label="Inspect UTC period">
          <select className={inputClass} value={active?.period ?? ''} onChange={(event) => setSelected(event.target.value)}>
            {rows.map((row) => <option value={row.period} key={row.period}>{periodLabel(row.period)}</option>)}
          </select>
        </Field>}
      </div>
      {!hasActivity ? <Empty>No stock movements in this date range.</Empty> : (
        <>
          <div className="rounded-xl border border-mf-border bg-mf-soft/45 p-2 @md:p-3">
            <div aria-hidden="true" className="flex justify-between gap-2 px-1 text-xs text-mf-muted">
              <span>Scale · {format(values.some((value) => value > 0) ? peak : 0)}</span>
              <span>{valueMode ? 'INR' : 'Count'}</span>
            </div>
            <svg viewBox="0 0 600 168" className="block h-auto w-full"
              role="img" aria-label={valueMode ? 'Acquisition cost by movement type over time' : 'Logical operations and batch movements over time'}>
              {[0, 0.33, 0.66, 1].map((ratio) => {
                const tick = Math.round(peak * ratio);
                const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
                return <g key={ratio}>
                  <text x="66" y={y(tick) + 4} textAnchor="end" fill="var(--color-text-muted-strong)" fontSize="11">
                    {valueMode ? 'INR ' + compact.format(tick / 100) : compact.format(tick)}
                  </text>
                  <line x1="76" x2="582" y1={y(tick)} y2={y(tick)} stroke="var(--color-border)" vectorEffect="non-scaling-stroke" />
                </g>;
              })}
              {active && <line x1={x(activeIndex)} x2={x(activeIndex)} y1="18" y2="157"
                stroke="var(--color-text-muted)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
              {series.map(([key, , color, dash]) => linePoints(rows, (row) => read(row, key), x, y).map((points) => (
                points.length === 1 ? <circle key={key + points[0][0]} cx={points[0][0]} cy={points[0][1]} r="4" fill={color} /> :
                  <polyline key={key + points[0][0]} points={points.map((point) => point.join(',')).join(' ')}
                    fill="none" stroke={color} strokeWidth="2" strokeDasharray={dash} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              )))}
            </svg>
            <div className="flex justify-between gap-2 px-1 text-xs text-mf-muted">
              <span>{periodLabel(rows[0].period)}</span>
              {rows.length > 1 && <span className="text-right">{periodLabel(rows.at(-1).period)}</span>}
            </div>
          </div>
          {valueMode && hasGap && <p className="text-xs leading-5 text-mf-warn">Gaps indicate incomplete values or amounts above the supported range.</p>}
          <dl aria-label={active ? 'Exact values for ' + periodLabel(active.period) : undefined}
            className="grid gap-x-4 gap-y-2 rounded-xl bg-mf-soft p-3 text-sm @min-[25rem]:grid-cols-2">
            {active && series.map(([key, name, color, dash]) => (
              <div key={key} className="min-w-0">
                <dt className="flex items-center gap-2 text-xs text-mf-muted">
                  <span aria-hidden="true" className={'w-4 shrink-0 border-t-2 ' + (dash ? 'border-dashed' : '')} style={{ borderColor: color }} />{name}
                </dt>
                <dd className="ml-6 font-semibold tabular-nums [overflow-wrap:anywhere]">{format(read(active, key))}</dd>
              </div>
            ))}
          </dl>
          {!valueMode && <p className="text-xs leading-5 text-mf-muted">One logical request can create several batch movements.</p>}
        </>
      )}
    </figure>
  );
}

export function CategoryValuation({ categories }) {
  const peak = Math.max(1, ...categories.map((row) => row.valuation.physicalCostPaise ?? 0));
  if (!categories.length) return <Empty>No inventory categories were returned.</Empty>;
  return (
    <ul className="grid gap-3">
      {categories.map(({ category, activeItemCount, valuation }) => (
        <li key={category} className="rounded-xl border border-mf-border p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h4 className="text-sm font-semibold [overflow-wrap:anywhere]">{category}</h4>
            <p className="text-xs text-mf-muted">{quantity(activeItemCount)} active {activeItemCount === 1 ? 'item' : 'items'}</p>
          </div>
          <div aria-hidden="true" className="relative mt-2 h-1.5 rounded-full bg-mf-soft">
            <span className="absolute inset-y-0 left-0 rounded-full bg-mf-info/50" style={{ width: (valuation.physicalCostPaise ?? 0) / peak * 100 + '%' }} />
            {valuation.physicalCostPaise !== null && <span className="absolute inset-y-0 left-0 rounded-full bg-mf-accent"
              style={{ width: Math.min(100, (valuation.usableCostPaise ?? 0) / peak * 100) + '%' }} />}
          </div>
          <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs @min-[25rem]:grid-cols-2">
            {[['Physical', 'physicalCostPaise'], ['Usable', 'usableCostPaise']].map(([label, key]) => (
              <div key={key} className="min-w-0">
                <dt className="text-mf-muted">{label}</dt>
                <dd className="font-semibold tabular-nums [overflow-wrap:anywhere]">{valueLabel(valuation[key])}</dd>
                {valuationNote(valuation, key) && <dd className="mt-0.5 leading-5 text-mf-warn">{valuationNote(valuation, key)}</dd>}
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}
