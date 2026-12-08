import { useCallback, useEffect, useState } from 'react';
import { Button, Empty, Field, Pager } from '../billing/BillingUi.jsx';
import { dateRangeError, defaultAnalytics, inputClass, useDebouncedValue } from '../billing/billingApi.js';
import RecordPicker from './InventoryRecordPicker.jsx';
import { movementTypes, movementValue, readInventoryPage, useInventoryRead } from './inventoryApi.js';
import { quantity, recordedTime, valueLabel } from './inventoryFormat.js';
import { ReadState, Tag, surface } from './InventoryUi.jsx';

const blank = { search: '', type: '', itemId: '', batchId: '', departmentId: '', operationId: '', from: '', to: '', page: 1 };
const types = movementTypes.filter((type) => type !== 'Other');

function LedgerSummary({ request, revision, from, to }) {
  const range = from && to ? { from, to } : defaultAnalytics();
  const interval = Date.parse(range.to) - Date.parse(range.from) < 92 * 86400000 ? 'daily' : 'monthly';
  const partialRange = Boolean(from) !== Boolean(to);
  const error = partialRange ? 'Select both dates to display a period summary.' : dateRangeError({ ...range, interval }, true);
  const load = useCallback((signal) => request('analytics', { params: { from: range.from, to: range.to, interval }, signal }),
    [request, range.from, range.to, interval]);
  const [retry, setRetry] = useState(0);
  const result = useInventoryRead(load, range.from + range.to, revision + ':' + retry, !error);
  if (error) return <p role="status" className="text-sm text-mf-muted">{error}</p>;
  return <section className={surface + ' space-y-2 p-3'} aria-label="Ledger period totals">
    <h4 className="font-semibold">Inventory-wide totals</h4>
    <p className="text-xs text-mf-muted">{range.from} through {range.to} UTC · All item, batch and department records</p>
    <ReadState result={result} label="ledger totals" onRetry={() => setRetry((n) => n + 1)}>
      {({ data }) => {
        const sum = (field) => data.trends.reduce((total, row) => total + BigInt(row[field]), 0n).toLocaleString('en-IN');
        return <dl className="grid grid-cols-2 gap-2 text-sm @xl:grid-cols-4">
          {[['Logical operations', sum('logicalOperationCount')], ['Batch movements', sum('movementCount')],
            ...types.map((type) => [type + ' acquisition value', valueLabel(data.movementTotalsByType?.[type]?.acquisitionCostPaise)])]
            .map(([label, value]) => <div key={label} className="min-w-0 rounded-lg bg-mf-soft p-2 [overflow-wrap:anywhere]">
              <dt className="text-xs text-mf-muted">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
        </dl>;
      }}
    </ReadState>
  </section>;
}

function Row({ row, onView }) {
  const addition = row.type === 'Receipt' || row.type === 'Adjustment Increase';
  const fields = [
    ['Movement', <button className="block max-w-full truncate rounded text-left font-semibold text-mf-accent hover:underline"
      title={row.movementNumber} onClick={() => onView(row._id)}>View {row.movementNumber}</button>],
    ['Operation', <span title={row.operationId} className="block truncate">{row.operationId}</span>],
    ['Type', <Tag tone={addition ? 'accent' : 'warn'}>{row.type}</Tag>],
    ['Item / batch', <>{row.currentItem?.name ?? 'Item unavailable'} · {row.currentItem?.sku ?? '—'}<br /><span className="block truncate" title={row.currentBatch?.batchNumber}>{row.currentBatch?.batchNumber ?? '—'}</span></>],
    ['Quantity / balance', <>{addition ? '+' : '−'}{quantity(row.quantity)} · {quantity(row.quantityBefore)} → {quantity(row.quantityAfter)}</>],
    ['Unit / acquisition value', <>{valueLabel(row.unitCostPaise)} / {valueLabel(movementValue(row))}</>],
    ['Recorded', <>{recordedTime(row.recordedAt)}<br />{row.currentAdministrator?.name ?? '—'}{row.currentDepartment?.name && ' · ' + row.currentDepartment.name}{row.referenceNumber && ' · ' + row.referenceNumber}</>],
  ];
  return <tr className="grid min-w-0 grid-cols-2 gap-2 rounded-xl border border-mf-border p-3 text-xs @4xl:table-row @4xl:rounded-none @4xl:border-x-0 @4xl:p-0">
    {fields.map(([label, value]) => <td key={label} className="min-w-0 [overflow-wrap:anywhere] @4xl:p-2">
      <span className="block text-mf-muted @4xl:hidden">{label}</span>{value}</td>)}
  </tr>;
}

export default function InventoryMovements({ request, revision, initial, onView, headingRef }) {
  const [filters, setFilters] = useState({ ...blank, ...initial });
  const [reload, setReload] = useState(0);
  const [item, setItem] = useState(null);
  const [batch, setBatch] = useState(null);
  const [dates, setDates] = useState({ from: '', to: '', operationId: '' });
  const [error, setError] = useState('');
  const search = useDebouncedValue(filters.search.trim());
  const paramsKey = JSON.stringify({ ...filters, search, limit: 10 });
  const load = useCallback((signal) => readInventoryPage(request, 'movements', JSON.parse(paramsKey), signal), [request, paramsKey]);
  const data = useInventoryRead(load, revision + paramsKey, reload, search === filters.search.trim());
  const loadDepartments = useCallback((signal) => request('departments', { signal }), [request]);
  const departments = useInventoryRead(loadDepartments, 'ledger-departments', reload);
  const change = (key, value) => setFilters((previous) => ({ ...previous, [key]: value, page: key === 'page' ? value : 1 }));
  useEffect(() => { if (initial) headingRef.current?.focus({ preventScroll: true }); }, [initial, headingRef]);
  function apply(event) {
    event.preventDefault();
    const number = dates.operationId.trim().toUpperCase();
    const problem = dateRangeError(dates) || (number && !/^OP-[A-F0-9]{32}$/.test(number) ? 'Enter the complete operation number.' : '');
    setError(problem);
    if (!problem) setFilters((previous) => ({ ...previous, ...dates, operationId: number, page: 1 }));
  }
  return <section className="min-w-0 space-y-4" aria-labelledby="ledger-heading">
    <header className="flex flex-wrap justify-between gap-2">
      <div><h3 id="ledger-heading" ref={headingRef} tabIndex={-1} className="text-lg font-semibold">Stock movements</h3>
        <p className="text-sm text-mf-muted">Inspect recorded stock changes. One operation can produce multiple batch movements.</p></div>
      <Button onClick={() => setReload((n) => n + 1)}>Refresh</Button>
    </header>
    <LedgerSummary request={request} revision={revision + ':' + reload} from={filters.from} to={filters.to} />
    <div className={surface + ' space-y-3 p-3'}>
      <div className="grid items-start gap-3 @xl:grid-cols-2 @4xl:grid-cols-3">
        <Field label="Search movements"><input className={inputClass} type="search" maxLength={100} value={filters.search}
          onChange={(e) => change('search', e.target.value)} /></Field>
        <Field label="Movement type"><select className={inputClass} value={filters.type} onChange={(e) => change('type', e.target.value)}>
          <option value="">All types</option>{types.map((type) => <option key={type}>{type}</option>)}</select></Field>
      </div>
      <details className="rounded-xl border border-mf-border">
        <summary className="cursor-pointer rounded-xl px-3 py-2 text-sm font-semibold">
          Advanced filters · {[filters.itemId, filters.batchId, filters.departmentId, filters.operationId, filters.from, filters.to].filter(Boolean).length} active
        </summary>
        <div className="grid items-start gap-3 border-t border-mf-border p-3 @xl:grid-cols-2 @4xl:grid-cols-3">
        <Field label="Department"><select className={inputClass} value={filters.departmentId} onChange={(e) => change('departmentId', e.target.value)}>
          <option value="">All departments</option>{departments.value?.data.map((row) => <option key={row._id} value={row._id}>{row.name}</option>)}</select></Field>
        <RecordPicker resource="items" label="Item" selected={item} onSelect={(row) => { setItem(row); change('itemId', row?._id ?? ''); }} request={request} revision={revision} />
        <RecordPicker resource="batches" label="Batch" selected={batch} onSelect={(row) => { setBatch(row); change('batchId', row?._id ?? ''); }} request={request} revision={revision} />
        {initial && (filters.itemId || filters.batchId) && <p className="text-sm text-mf-muted">Filtered to the selected historical record.</p>}
      </div>
      <form onSubmit={apply} className="grid items-end gap-2 @xl:grid-cols-2 @4xl:grid-cols-4">
        {[['operationId', 'Operation number'], ['from', 'From (UTC)'], ['to', 'To (UTC)']].map(([key, label]) =>
          <Field label={label} key={key}><input className={inputClass} type={key === 'operationId' ? 'text' : 'date'}
            value={dates[key]} onChange={(e) => setDates((old) => ({ ...old, [key]: e.target.value }))} /></Field>)}
        <Button type="submit">Apply filters</Button>
      </form>
      </details>
      {error && <p role="alert" className="text-sm text-mf-danger">{error}</p>}
      {departments.error && <p className="text-xs text-mf-muted">Department choices unavailable. Refresh to retry.</p>}
      <Button onClick={() => { setItem(null); setBatch(null); setDates({ from: '', to: '', operationId: '' }); setError(''); setFilters(blank); }}>
        Clear filters
      </Button>
      <ReadState result={data} label="stock movements" onRetry={() => setReload((n) => n + 1)}>
        {({ data: rows, pagination }) => rows.length ? <>
          <p className="text-xs text-mf-muted">Open a movement for its stock unit and additional batch details.</p>
          <table className="block w-full table-fixed text-left @4xl:table">
            <thead className="hidden bg-mf-soft text-xs @4xl:table-header-group"><tr>
              {['Movement', 'Operation', 'Type', 'Item / batch', 'Quantity / balance', 'Unit / acquisition value', 'Recorded'].map((label) =>
                <th className="p-2" scope="col" key={label}>{label}</th>)}</tr></thead>
            <tbody className="grid gap-2 @min-[34rem]:grid-cols-2 @4xl:table-row-group">
              {rows.map((row) => <Row key={row._id} row={row} onView={onView} />)}</tbody>
          </table>
          <Pager pagination={pagination} label="Stock movements" disabled={data.loading} onPage={(page) => change('page', page)} />
        </> : <Empty>No stock movements match these filters.</Empty>}
      </ReadState>
    </div>
  </section>;
}
