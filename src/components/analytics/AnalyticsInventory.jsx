import { useId, useState } from 'react';
import { Activity, Archive, Boxes, PackageCheck, PackageMinus } from 'lucide-react';
import { Button } from '../billing/BillingUi.jsx';
import { inputClass } from '../billing/billingApi.js';
import { valuationNote, valueLabel } from '../inventory/inventoryFormat.js';
import { AnalyticsDefinitions, AnalyticsMetric, AnalyticsPanel } from './AnalyticsUi.jsx';
import { TrendChart } from './AnalyticsCharts.jsx';
import { count } from './analyticsFormat.js';
import { inventoryBatchAlerts, inventoryMovementTypes, inventoryQualityCounts, inventoryValuationLabels } from './analyticsApi.js';

const colors = ['accent', 'info', 'violet', 'warning', 'danger', 'text-muted-strong'];
const stockStatuses = { inStockItemCount: 'In stock', lowStockItemCount: 'Low stock', outOfStockItemCount: 'Out of stock', unknownStockItemCount: 'Unknown stock status' };
const unavailableKeys = ['quarantinedCostPaise', 'expiredCostPaise', 'missingExpiryCostPaise', 'otherUnavailableCostPaise'];

function CountList({ values, labels }) {
  return <dl className="divide-y divide-mf-border">
    {Object.entries(labels).map(([key, label]) => <div key={key} className="flex flex-wrap justify-between gap-x-3 py-1.5 text-xs">
      <dt className="text-mf-muted">{label}</dt><dd className="font-semibold tabular-nums">{count(values[key])}</dd>
    </div>)}
  </dl>;
}

function MovementValue({ row }) {
  return <>
    <span className="font-semibold tabular-nums [overflow-wrap:anywhere]">{valueLabel(row.acquisitionCostPaise)}</span>
    {(row.invalidValueCount > 0 || row.valueOverflow) && <span className="mt-0.5 block text-xs text-mf-warn">
      {row.invalidValueCount > 0 && `${count(row.invalidValueCount)} movements with invalid costing`}{row.invalidValueCount > 0 && row.valueOverflow && ' · '}
      {row.valueOverflow && 'Exceeds supported value'}
    </span>}
  </>;
}

function CategoryValuation({ rows }) {
  const fields = ['physicalCostPaise', 'usableCostPaise'];
  const maximum = Math.max(1, ...rows.flatMap(({ valuation }) => fields.map((key) => valuation[key])).filter(Number.isSafeInteger));
  return <AnalyticsPanel title="Acquisition cost by category" description="Current physical and usable values use the same scale across categories." compact>
    {rows.length === 0 && <p className="text-sm text-mf-muted">No category valuations in this snapshot.</p>}
    <ul className="space-y-3">{rows.map(({ category, activeItemCount, archivedItemCount, valuation }) => <li key={category} className="rounded-lg bg-mf-soft px-3 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h4 className="text-sm font-medium [overflow-wrap:anywhere]">{category}</h4>
        <p className="text-xs text-mf-muted">{count(activeItemCount)} active · {count(archivedItemCount)} archived items</p>
      </div>
      <dl className="mt-2 grid gap-2 @sm:grid-cols-2">{fields.map((key) => <div key={key} className="min-w-0 text-xs">
        <dt className="text-mf-muted">{inventoryValuationLabels[key]}</dt>
        <dd className="font-semibold tabular-nums [overflow-wrap:anywhere]">{valueLabel(valuation[key])}</dd>
        {valuation[key] === null ? <dd className="text-mf-warn">{valuationNote(valuation, key)}</dd>
          : <dd aria-hidden="true" className="mt-1 h-1.5 overflow-hidden rounded-full bg-mf-border">
            <div className={'h-full rounded-full ' + (key === 'physicalCostPaise' ? 'bg-mf-info' : 'bg-mf-accent')} style={{ width: `${valuation[key] / maximum * 100}%` }} />
          </dd>}
      </div>)}</dl>
    </li>)}</ul>
  </AnalyticsPanel>;
}

function InventoryRanking({ title, group, idField, description }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const shown = expanded ? group.rows : group.rows.slice(0, 5);
  return <AnalyticsPanel title={title} description={description} compact>
    {group.rows.length === 0 ? <p className="rounded-xl bg-mf-soft px-3 py-2 text-sm text-mf-muted">No movement groups in this reporting period.</p> : <>
      <p className="mb-2 text-xs leading-5 text-mf-muted" id={id + '-summary'}>
        Showing {count(shown.length)} of {count(group.returnedGroups)} returned groups · ranked by movement count (limit {count(group.limit)}).
        {group.other && ` Other summarizes ${count(group.omittedGroups)} omitted groups. ${count(group.totalGroups)} groups in total.`}
      </p>
      <p className="mb-2 text-xs text-mf-muted @2xl:hidden">Scroll the table to see all metrics.</p>
      <div id={id} role="region" aria-label={title + ' table'} aria-describedby={id + '-summary'} tabIndex={0} className="max-w-full overflow-x-auto rounded-xl border border-mf-border">
        <table className="w-full min-w-[27rem] table-fixed text-sm">
          <caption className="sr-only">{title} in the selected period</caption>
          <thead className="bg-mf-soft text-xs text-mf-muted"><tr>
            <th scope="col" className="w-[42%] px-3 py-2 text-left">Group</th>
            <th scope="col" className="w-[20%] px-3 py-2 text-right">Movements</th>
            <th scope="col" className="px-3 py-2 text-right">Acquisition cost</th>
          </tr></thead>
          <tbody>{(group.other ? [...shown, group.other] : shown).map((row, index) => <tr key={row[idField] ?? index} className="border-t border-mf-border align-top">
            <th scope="row" className="px-3 py-2.5 text-left font-medium [overflow-wrap:anywhere]">
              {row === group.other ? 'Other' : row.currentName || (row[idField] === null ? 'Unattributed' : 'Directory name unavailable')}
            </th>
            <td className="px-3 py-2.5 text-right tabular-nums [overflow-wrap:anywhere]">{count(row.count)}</td>
            <td className="px-3 py-2.5 text-right"><MovementValue row={row} /></td>
          </tr>)}</tbody>
        </table>
      </div>
      {group.rows.length > 5 && <Button className="mt-3" aria-controls={id} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Show fewer groups' : `Show all ${count(group.returnedGroups)} ranked groups`}
      </Button>}
    </>}
  </AnalyticsPanel>;
}

function InventoryDefinitions({ quality }) {
  const hasIssues = quality.incompleteFields.length || quality.overflowingFields.length || Object.keys(inventoryQualityCounts).some((key) => quality[key] > 0);
  const fieldNames = (fields) => fields.map((field) => inventoryValuationLabels[field] ?? field).join(', ');
  return <AnalyticsDefinitions notice={hasIssues ? 'review diagnostics' : ''}>
    <p>Current values use acquisition cost. Physical stock includes archived-item and legacy stock. Usable stock follows current availability rules. Item statuses cover active items and use their recorded reorder levels. A batch remains valid through its expiry day in UTC.</p>
    <p>Batch alerts can overlap. Expiry and quarantine alerts exclude depleted batches. Unavailable cost classifications are exclusive and apply quarantine before expiry, then missing required expiry and other unavailability.</p>
    <p>Activity uses movement and operation recording dates. One logical operation may produce multiple batch movements. Acquisition costs describe stock activity. Supplier payments and department cash spending are outside this report.</p>
    <p>Issues use the stored movement department. Receipts use the supplier recorded on the batch. Display names come from current directory records.</p>
    {quality.incompleteFields.length > 0 && <p>Incomplete valuations: {fieldNames(quality.incompleteFields)}.</p>}
    {quality.overflowingFields.length > 0 && <p>Valuations exceeding supported values: {fieldNames(quality.overflowingFields)}.</p>}
    <CountList values={quality} labels={inventoryQualityCounts} />
  </AnalyticsDefinitions>;
}

export default function AnalyticsInventory({ data }) {
  const [measure, setMeasure] = useState('cost');
  const { currentSnapshot: snapshot, periodMetrics: activity, breakdowns, trends } = data;
  const { valuation } = snapshot;
  const series = inventoryMovementTypes.filter((type) => type !== 'Other' || activity.movementTotalsByType.Other.count > 0)
    .map((type, index) => ({ key: type, label: type, color: `var(--color-${colors[index]})`,
      dash: [undefined, '6 4', '2 3', '9 3', '6 3 2 3', '1 3'][index],
      read: (row) => measure === 'cost' ? row.metrics.byType[type].acquisitionCostPaise : row.metrics.byType[type].count,
    }));
  return <div className="space-y-5">
    <section aria-labelledby="inventory-snapshot">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="inventory-snapshot" className="text-sm font-semibold">Current inventory snapshot</h2>
        <p className="text-xs text-mf-muted">Acquisition cost · independent of reporting dates</p>
      </div>
      <div className="grid gap-3 @xs:grid-cols-2 @4xl:grid-cols-4">
        <AnalyticsMetric icon={Boxes} accent label="Physical stock value" value={valueLabel(valuation.physicalCostPaise)} detail={valuationNote(valuation, 'physicalCostPaise') || 'Includes archived-item and legacy stock'} />
        <AnalyticsMetric icon={PackageCheck} accent label="Usable stock value" value={valueLabel(valuation.usableCostPaise)} detail={valuationNote(valuation, 'usableCostPaise') || 'Stock meeting current availability rules'} />
        <AnalyticsMetric icon={PackageMinus} label="Unavailable stock value" value={valueLabel(valuation.unavailableCostPaise)} detail={valuationNote(valuation, 'unavailableCostPaise') || 'Physical stock excluded from usable stock'} />
        <AnalyticsMetric icon={Archive} label="Active items" value={count(snapshot.activeItemCount)} detail={`${count(snapshot.activeSupplierCount)} active suppliers · ${count(snapshot.stockedBatchCount)} stocked batches`} />
      </div>
    </section>
    <AnalyticsPanel title="Selected-period stock activity" description="Stock acquisition costs and movement counts by recorded date." action={<Activity size={18} aria-hidden="true" className="text-mf-accent" />}>
      <div className="mb-4 grid gap-2 @xs:grid-cols-2">
        <div className="rounded-xl bg-mf-soft p-3"><p className="text-xs text-mf-muted">Logical operations</p><p className="font-semibold tabular-nums">{count(activity.logicalOperationCount)}</p>
          <p className="mt-1 text-xs text-mf-muted">{Object.entries(activity.logicalOperationCountsByType).map(([type, value]) => `${type} ${count(value)}`).join(' · ')}</p></div>
        <div className="rounded-xl bg-mf-soft p-3"><p className="text-xs text-mf-muted">Batch movements</p><p className="font-semibold tabular-nums">{count(activity.movementCount)}</p>
          <p className="mt-1 text-xs text-mf-muted">{activity.movementCount === 0 ? 'No movements in the selected dates.' : 'One operation can produce multiple batch movements.'}</p></div>
      </div>
      <dl className="mb-4 grid gap-2 @xs:grid-cols-2 @3xl:grid-cols-3">
        {series.map(({ key }) => <div key={key} className="min-w-0 rounded-xl border border-mf-border px-3 py-2 text-xs">
          <dt className="text-mf-muted">{key} · {count(activity.movementTotalsByType[key].count)} movements</dt>
          <dd><MovementValue row={activity.movementTotalsByType[key]} /></dd>
        </div>)}
      </dl>
      <label className="mb-3 block max-w-64 text-xs font-medium text-mf-muted">Chart measure
        <select aria-label="Chart measure" value={measure} onChange={(event) => setMeasure(event.target.value)} className={inputClass + ' mt-1'}>
          <option value="cost">Acquisition cost (INR)</option><option value="count">Batch movements</option>
        </select>
      </label>
      <TrendChart title="Stock activity trend" rows={trends} series={series} monetary={measure === 'cost'} interval={data.range.interval} />
    </AnalyticsPanel>
    <div className="grid min-w-0 items-start gap-5 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-w-0 space-y-5">
        <CategoryValuation rows={breakdowns.currentByCategory} />
        <AnalyticsPanel title="Unavailable acquisition cost" description="Exclusive classifications reported by the stock snapshot." compact>
          <dl className="divide-y divide-mf-border">{unavailableKeys.map((key) => <div key={key} className="flex flex-wrap justify-between gap-x-3 py-1.5 text-xs">
            <dt className="text-mf-muted">{inventoryValuationLabels[key]}</dt><dd className="min-w-0 font-semibold tabular-nums [overflow-wrap:anywhere]">{valueLabel(valuation[key])}</dd>
            {valuation[key] === null && <dd className="basis-full text-mf-warn">{valuationNote(valuation, key)}</dd>}
          </div>)}</dl>
        </AnalyticsPanel>
      </div>
      <div className="min-w-0 space-y-5">
        <AnalyticsPanel title="Active-item stock health" description="Current usable stock against recorded reorder levels." compact>
          <CountList values={snapshot} labels={stockStatuses} />
          <p className="mt-2 text-xs text-mf-muted">{count(snapshot.archivedItemCount)} archived items · {count(snapshot.archivedSupplierCount)} archived suppliers</p>
        </AnalyticsPanel>
        <AnalyticsPanel title="Current batch alerts" description={`Expiring soon means within ${count(snapshot.expiringSoonDays)} days (UTC). Alert categories can overlap.`} compact>
          <CountList values={snapshot} labels={inventoryBatchAlerts} />
          <p className="mt-2 text-xs text-mf-muted">{count(snapshot.stockedBatchCount)} stocked of {count(snapshot.batchCount)} recorded batches</p>
        </AnalyticsPanel>
      </div>
    </div>
    <InventoryRanking title="Department issue activity" group={breakdowns.issuedByDepartment} idField="departmentId" description="Issued movements and acquisition cost, attributed by the department recorded on the movement." />
    <InventoryRanking title="Supplier receipt activity" group={breakdowns.receivedBySupplier} idField="supplierId" description="Receipts and received acquisition cost, attributed by the supplier recorded on the batch." />
    <InventoryDefinitions quality={data.dataQuality} />
  </div>;
}
