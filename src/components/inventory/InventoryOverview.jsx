import { useCallback, useState } from 'react';
import {
  Archive, Boxes, CalendarClock, CircleAlert, CircleSlash, PackageCheck,
  RefreshCw, ShieldAlert, Truck, Warehouse,
} from 'lucide-react';
import { Button, DateFields, Empty, Field, Pager } from '../billing/BillingUi.jsx';
import { dateLabel, dateRangeError, defaultAnalytics, inputClass } from '../billing/billingApi.js';
import { CategoryValuation, InventoryTrends } from './InventoryCharts.jsx';
import { InventoryPanel, Metric, ReadState, Tag } from './InventoryUi.jsx';
import { quantity, timeLabel, valuationNote, valueLabel } from './inventoryFormat.js';
import { alertTypes, movementValue, recentInventoryMovements, useInventoryRead } from './inventoryApi.js';

const countMetrics = [
  ['activeItemCount', 'Active items', Boxes, 'info'],
  ['inStockItemCount', 'In-stock items', PackageCheck, 'accent'],
  ['lowStockItemCount', 'Low-stock items', CircleAlert, 'warn'],
  ['outOfStockItemCount', 'Out-of-stock items', CircleSlash, 'danger'],
  ['expiringSoonBatchCount', 'Expiring-soon batches', CalendarClock, 'warn'],
  ['expiredBatchCount', 'Expired batches', Archive, 'danger'],
  ['quarantinedBatchCount', 'Quarantined batches', ShieldAlert, 'violet'],
  ['activeSupplierCount', 'Active suppliers', Truck, 'info'],
];

const movementTone = {
  Receipt: 'accent', Issue: 'info', 'Adjustment Increase': 'violet', 'Adjustment Decrease': 'warn', Disposal: 'danger',
};

function StockSummary({ data, days }) {
  return (
    <section aria-label="Current inventory metrics" className="space-y-3">
      <dl className="grid gap-3 @lg:grid-cols-2">
        <Metric label="Physical inventory value" value={valueLabel(data.valuation.physicalCostPaise)}
          detail={valuationNote(data.valuation, 'physicalCostPaise') || 'Acquisition cost of all on-hand stock'} icon={Warehouse} />
        <Metric label="Usable inventory value" value={valueLabel(data.valuation.usableCostPaise)}
          detail={valuationNote(data.valuation, 'usableCostPaise') || 'Acquisition cost of stock available to issue'} icon={PackageCheck} tone="info" />
      </dl>
      <dl className="grid grid-cols-2 gap-2 @lg:gap-3 @lg:grid-cols-3 @4xl:grid-cols-4">
        {countMetrics.filter(([field]) => Number.isSafeInteger(data[field])).map(([field, label, Icon, tone]) => (
          <Metric key={field} label={label} value={quantity(data[field])} icon={Icon} tone={tone}
            detail={field === 'expiringSoonBatchCount' ? 'Next ' + quantity(days) + ' days, including today' : undefined} />
        ))}
      </dl>
    </section>
  );
}

function TrendFilters({ applied, onApply }) {
  const [draft, setDraft] = useState(applied);
  const [error, setError] = useState('');
  function change(field, value) {
    setDraft((previous) => ({ ...previous, [field]: value }));
    setError('');
  }
  function submit(event) {
    event.preventDefault();
    const message = dateRangeError(draft, true);
    setError(message);
    if (!message) onApply(draft);
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-3">
      <div className="grid gap-3 @min-[26rem]:grid-cols-2 @2xl:grid-cols-4 @2xl:items-end">
        <Field label="Interval">
          <select value={draft.interval} className={inputClass} onChange={(event) => change('interval', event.target.value)}>
            <option value="daily">Daily</option><option value="monthly">Monthly</option>
          </select>
        </Field>
        <DateFields from={draft.from} to={draft.to} onChange={change} />
        <Button type="submit" variant="primary">Apply range</Button>
      </div>
      {error && <p role="alert" className="text-sm text-mf-danger">{error}</p>}
    </form>
  );
}

function AlertRow({ row, onInspectItem, onInspectBatch }) {
  const { label, tone } = alertTypes[row.type];
  const itemLevel = row.type === 'low-stock' || row.type === 'out-of-stock';
  const unit = itemLevel ? row.stockUnit : row.item?.stockUnit;
  const name = itemLevel ? row.name : row.item?.name;
  return (
    <li className="rounded-xl border border-mf-border px-3 py-2.5">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{name || 'Item details unavailable'}</p>
        <Tag tone={tone}>{label}</Tag>
      </div>
      {itemLevel ? (
        <p className="mt-1.5 text-xs leading-5 text-mf-muted [overflow-wrap:anywhere]">
          Usable {quantity(row.usableQuantity, unit)} · Reorder level {quantity(row.reorderThreshold, unit)} · Shortfall {quantity(row.shortfall, unit)}
        </p>
      ) : (
        <p className="mt-1.5 text-xs leading-5 text-mf-muted [overflow-wrap:anywhere]">
          Batch {row.batchNumber} · {row.expiresOn
            ? 'Expires ' + dateLabel(row.expiresOn) + (row.daysUntilExpiry === 0 ? ' (today UTC)' : '')
            : 'Expiry date unavailable'}
        </p>
      )}
      <Button variant="quiet" className="mt-1 min-h-8 px-0 py-1 text-xs"
        aria-label={itemLevel ? 'View item ' + (row.sku || name) : 'View batch ' + row.batchNumber}
        onClick={() => itemLevel ? onInspectItem(row.itemId) : onInspectBatch(row.batchId)}>
        {itemLevel ? 'View item' : 'View batch'}
      </Button>
    </li>
  );
}

function RecentActivity({ movements, onMovement }) {
  if (!movements.length) return <Empty>No stock movements have been recorded.</Empty>;
  const groups = new Map();
  for (const row of movements) {
    const previous = groups.get(row.operationId) ?? [];
    previous.push(row);
    groups.set(row.operationId, previous);
  }
  return (
    <ul className="space-y-2">
      {[...groups].slice(0, 5).map(([operation, rows]) => (
        <li key={operation} className="min-w-0 rounded-xl border border-mf-border px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <Tag tone={movementTone[rows[0].type]}>{rows[0].type}</Tag>
            <time className="text-xs text-mf-muted" dateTime={rows[0].recordedAt}>{timeLabel(rows[0].recordedAt)}</time>
          </div>
          <p title={operation} className="mt-1 text-xs text-mf-muted truncate">{operation}</p>
          <ul className="mt-1 divide-y divide-mf-border border-t border-mf-border">
            {rows.map((row) => (
              <li key={row._id} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-1.5 last:pb-0">
                <div className="min-w-0 flex-1 basis-36">
                  <button type="button" title={row.currentItem?.name} onClick={() => onMovement(row._id)} className="line-clamp-2 rounded text-left text-sm font-semibold text-mf-accent [overflow-wrap:anywhere] hover:underline">{row.currentItem?.name ?? 'View movement'}</button>
                  <p title={row.currentBatch?.batchNumber ?? row.batchId} className="truncate text-xs text-mf-muted">Batch {row.currentBatch?.batchNumber ?? row.batchId ?? 'unavailable'}</p>
                </div>
                <div className="min-w-0 text-sm tabular-nums [overflow-wrap:anywhere]">
                  <p>{quantity(row.quantity, row.stockUnit ?? '· unit unavailable')}</p>
                  <p className="text-xs text-mf-muted">{valueLabel(movementValue(row))}</p>
                </div>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

export default function InventoryOverview({ request, onInspectItem, onInspectBatch, externalRevision, stockActions, onMovement, onViewMovements }) {
  const [revision, setRevision] = useState(0);
  const [range, setRange] = useState(defaultAnalytics);
  const [filter, setFilter] = useState({ type: '', page: 1 });
  const refresh = () => setRevision((value) => value + 1);

  const loadSummary = useCallback((signal) => request('summary', { signal }), [request]);
  const loadAnalytics = useCallback((signal) => request('analytics', { params: range, signal }), [request, range]);
  const loadAlerts = useCallback((signal) => request('alerts', { params: { ...filter, limit: 5 }, signal }), [request, filter]);
  const loadActivity = useCallback((signal) => recentInventoryMovements(request, signal), [request]);

  const generation = externalRevision + ':' + revision;
  const summary = useInventoryRead(loadSummary, 'summary', generation);
  const analytics = useInventoryRead(loadAnalytics, JSON.stringify(range), generation);
  const alerts = useInventoryRead(loadAlerts, JSON.stringify(filter), generation);
  const activity = useInventoryRead(loadActivity, 'activity', generation);
  const loading = [summary, analytics, alerts, activity].some((result) => result.loading);

  function apply(nextRange) {
    if (JSON.stringify(nextRange) !== JSON.stringify(range)) setRange(nextRange);
    else refresh();
  }

  return (
    <div className="space-y-5 @xl:space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold tracking-tight">Stock overview</h3>
          <p role="status" className="mt-1 text-xs text-mf-muted">
            {loading ? 'Updating inventory…' : summary.refreshedAt ? 'Stock metrics refreshed ' + timeLabel(summary.refreshedAt) : 'Current stock metrics'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {stockActions}
          <Button onClick={refresh} disabled={loading}>
            <RefreshCw size={16} aria-hidden="true" className={loading ? 'motion-safe:animate-spin' : ''} />Refresh
          </Button>
        </div>
      </header>
      <ReadState result={summary} label="stock metrics" onRetry={refresh} variant="metrics">
        {({ data, expiringSoonDays }) => <StockSummary data={data} days={expiringSoonDays} />}
      </ReadState>

      <div className="grid min-w-0 items-start gap-5 @5xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-5">
        <InventoryPanel title="Inventory alerts"
          description="Open an alert to inspect its item or batch. One batch can raise several alerts.">
          <div className="space-y-3">
            <Field label="Alert type">
              <select className={inputClass} value={filter.type} onChange={(event) => setFilter({ type: event.target.value, page: 1 })}>
                <option value="">All alerts</option>
                {Object.entries(alertTypes).map(([type, { label }]) => <option key={type} value={type}>{label}</option>)}
              </select>
            </Field>
            <ReadState result={alerts} label="inventory alerts" onRetry={refresh}>
              {({ data, pagination }) => (
                <>
                  {data.length ? <ul className="space-y-2">{data.map((row) =>
                    <AlertRow key={row.type + ':' + (row.batchId ?? row.itemId)} row={row} onInspectItem={onInspectItem} onInspectBatch={onInspectBatch} />)}</ul>
                    : <Empty>{pagination.page > 1 ? 'No alerts on this page.' : 'No current alerts match this filter.'}</Empty>}
                  {pagination.total > 0 || pagination.page > 1
                    ? <Pager pagination={pagination} label="Inventory alerts" disabled={alerts.loading}
                      onPage={(page) => setFilter((current) => ({ ...current, page }))} /> : null}
                </>
              )}
            </ReadState>
          </div>
        </InventoryPanel>
        <InventoryPanel title="Stock activity over time"
          description="Historical acquisition-cost values and movement counts. The range includes both dates in UTC.">
          <div className="space-y-4">
            <TrendFilters applied={range} onApply={apply} />
            <ReadState result={analytics} label="stock activity trends" onRetry={refresh} variant="chart">
              {({ data }) => <InventoryTrends key={JSON.stringify(data.range)} data={data} />}
            </ReadState>
          </div>
        </InventoryPanel>
        </div>
        <div className="min-w-0 space-y-5">
        <InventoryPanel title="Recent stock movements"
          description="Recent batch movements grouped by operation. Names and units are current; costs are recorded."
          action={<Button variant="quiet" onClick={onViewMovements}>View all movements</Button>}>
          <ReadState result={activity} label="recent stock movements" onRetry={refresh}>
            {(rows) => <RecentActivity movements={rows} onMovement={onMovement} />}
          </ReadState>
        </InventoryPanel>
        <InventoryPanel title="Current valuation by category"
          description="On-hand acquisition costs today, with usable stock highlighted in teal.">
          <ReadState result={analytics} label="category valuation" onRetry={refresh}>
            {({ data }) => <CategoryValuation categories={data.currentByCategory} />}
          </ReadState>
        </InventoryPanel>
        </div>
      </div>


    </div>
  );
}
