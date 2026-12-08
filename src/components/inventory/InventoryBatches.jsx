import { useCallback, useEffect, useState } from 'react';
import { Eye, RefreshCw, Search, } from 'lucide-react';
import InventoryActionMenu from './InventoryActionMenu.jsx';
import { Button, Empty, Field, Pager } from '../billing/BillingUi.jsx';
import { dateLabel, inputClass, useDebouncedValue } from '../billing/billingApi.js';
import { ReadState, Tag, surface } from './InventoryUi.jsx';
import { readInventoryPage, useInventoryRead } from './inventoryApi.js';
import { availabilityTones, defaultExpiryWindow, expiryTones, maxExpiryWindow, batchQuarantineBlocker } from './inventoryBatch.js';
import { quantity, valueLabel } from './inventoryFormat.js';
import RecordPicker from './InventoryRecordPicker.jsx';

const defaultFilters = { search: '', item: null, supplier: null, expiryStatus: '', availability: '', quarantined: '', page: 1 };
const cell = 'min-w-0 px-3 py-2.5 align-top [overflow-wrap:anywhere]';

function WindowFilter({ days, onChange }) {
  const [input, setInput] = useState(String(days));
  const [error, setError] = useState('');
  function apply(event) {
    event.preventDefault();
    const value = Number(input);
    if (!/^\d+$/.test(input) || value > maxExpiryWindow) {
      setError('Enter a whole number from 0 to 365.');
      return;
    }
    setError('');
    onChange(value);
  }
  return (
    <form onSubmit={apply} noValidate className="space-y-1.5">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Expiring-soon window (UTC days)" className="flex-1">
          <input className={inputClass} value={input} inputMode="numeric" maxLength={3}
            onChange={(event) => { setInput(event.target.value); setError(''); }} />
        </Field>
        <Button type="submit">Apply window</Button>
      </div>
      {error && <p role="alert" className="text-xs text-mf-danger">{error}</p>}
    </form>
  );
}

function BatchIdentity({ batch, onOpen }) {
  return (
    <div className="min-w-0">
      <p title={batch.item?.name} className="line-clamp-2 text-sm font-semibold [overflow-wrap:anywhere]">{batch.item?.name ?? 'Item unavailable'}</p>
      {batch.item?.sku && <p className="text-xs text-mf-muted [overflow-wrap:anywhere]">{batch.item.sku}</p>}
      <button type="button" title={batch.batchNumber} aria-label={'View batch ' + batch.batchNumber}
        onClick={() => onOpen('details', batch._id)}
        className="block max-w-full truncate rounded text-left text-xs font-semibold text-mf-accent hover:underline">
        {batch.batchNumber}
      </button>
      {batch.manufacturerLotNumber && <p className="text-xs text-mf-muted [overflow-wrap:anywhere]">Lot {batch.manufacturerLotNumber}</p>}
    </div>
  );
}

function BatchSupplier({ batch }) {
  return <>{batch.supplier?.name ?? 'Supplier unavailable'}
    {batch.supplier?.code && <p className="text-xs text-mf-muted [overflow-wrap:anywhere]">
      {batch.supplier.code}{batch.supplier.isArchived && ' · Archived'}
    </p>}</>;
}

function BatchActions({ batch, onOpen, onStock }) {
  const release = batch.isQuarantined === true;
  const actions = [];
  if (batch.item?.isArchived === false) actions.push({ label: 'Adjust ' + batch.batchNumber, run: () => onStock('adjust', batch) });
  if (typeof batch.item?.isArchived === 'boolean' && batch.onHandQuantity > 0) actions.push({ label: 'Dispose ' + batch.batchNumber, run: () => onStock('dispose', batch) });
  if (!batchQuarantineBlocker(batch)) actions.push({ label: (release ? 'Release ' : 'Quarantine ') + batch.batchNumber, run: () => onOpen(release ? 'release' : 'quarantine', batch._id) });
  return <div className="flex flex-nowrap items-start gap-1">
    <Button variant="quiet" className="size-8! min-h-8! min-w-8 shrink-0 p-1.5!" title="Inspect batch"
      aria-label={'Inspect ' + batch.batchNumber} onClick={() => onOpen('details', batch._id)}><Eye size={16} aria-hidden="true" /></Button>
    {actions.length > 0 && <InventoryActionMenu label={batch.batchNumber} actions={actions} />}
  </div>;
}

function BatchClassifications({ batch }) {
  return (
    <div className="space-y-1.5">
      <div><Tag tone={expiryTones[batch.expiryStatus]}>Expiry · {batch.expiryStatus}</Tag></div>
      <div><Tag tone={availabilityTones[batch.availability]}>Stock · {batch.availability}</Tag></div>
    </div>
  );
}

function BatchAmounts({ batch }) {
  const unit = batch.item?.stockUnit;
  return (
    <dl className="space-y-0.5 text-xs tabular-nums">
      <div><dt className="inline text-mf-muted">Received </dt><dd className="inline">{quantity(batch.receivedQuantity, unit)}</dd></div>
      <div><dt className="inline text-mf-muted">Physical </dt><dd className="inline">{quantity(batch.onHandQuantity, unit)}</dd></div>
      <div><dt className="inline text-mf-muted">Usable </dt><dd className="inline font-semibold">{quantity(batch.usableQuantity, unit)}</dd></div>
    </dl>
  );
}

function BatchCosts({ batch }) {
  const inr = batch.currency === 'INR';
  return (
    <dl className="space-y-0.5 text-xs tabular-nums">
      <div><dt className="inline text-mf-muted">Per unit </dt><dd className="inline">{valueLabel(inr ? batch.unitCostPaise : null)}</dd></div>
      <div><dt className="inline text-mf-muted">Remaining </dt><dd className="inline font-semibold">{valueLabel(inr ? batch.remainingCostPaise : null)}</dd></div>
    </dl>
  );
}

function BatchResults({ rows, onOpen, onStock }) {
  return (
    <>
      <table className="hidden w-full table-fixed text-left text-sm @4xl:table">
        <caption className="sr-only">Inventory batch directory</caption>
        <thead className="bg-mf-soft text-xs text-mf-muted">
          <tr>{[
            ['Batch / item', 'w-[22%]'], ['Supplier', 'w-[13%]'], ['Quantities', 'w-[15%]'],
            ['Acquisition value', 'w-[14%]'], ['Expiry (UTC)', 'w-[11%]'], ['Classification', 'w-[17%]'], ['Actions', 'w-[8%]'],
          ].map(([label, width]) => <th scope="col" key={label} className={cell + ' ' + width}>{label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-mf-border">
          {rows.map((batch) => <tr key={batch._id} className="hover:bg-mf-soft/45">
            <th scope="row" className={cell + ' font-normal'}><BatchIdentity batch={batch} onOpen={onOpen} /></th>
            <td className={cell}><BatchSupplier batch={batch} /></td>
            <td className={cell}><BatchAmounts batch={batch} /></td>
            <td className={cell}><BatchCosts batch={batch} /></td>
            <td className={cell + ' text-xs'}>{batch.expiresOn ? dateLabel(batch.expiresOn) : '—'}</td>
            <td className={cell}><BatchClassifications batch={batch} /></td>
            <td className={cell}><BatchActions batch={batch} onOpen={onOpen} onStock={onStock} /></td>
          </tr>)}
        </tbody>
      </table>
      <ul className="grid gap-3 @min-[31rem]:grid-cols-2 @4xl:hidden">
        {rows.map((batch) => <li key={batch._id} className="min-w-0 space-y-2 rounded-xl border border-mf-border p-3">
          <BatchIdentity batch={batch} onOpen={onOpen} />
          <div className="text-xs text-mf-muted [overflow-wrap:anywhere]"><BatchSupplier batch={batch} />
            {batch.expiresOn && <p>Expiry {dateLabel(batch.expiresOn)} (UTC)</p>}
          </div>
          <BatchClassifications batch={batch} />
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-mf-soft p-2.5 [overflow-wrap:anywhere]">
            <BatchAmounts batch={batch} /><BatchCosts batch={batch} />
          </div>
          <BatchActions batch={batch} onOpen={onOpen} onStock={onStock} />
        </li>)}
      </ul>
    </>
  );
}

export default function InventoryBatches({ request, revision, onOpen, onStock, headingRef, days, setDays }) {
  const [filters, setFilters] = useState(defaultFilters);
  const [reload, setReload] = useState(0);
  const { search, item, supplier, expiryStatus, availability, quarantined, page } = filters;
  const itemId = item?._id;
  const supplierId = supplier?._id;
  const settled = useDebouncedValue(search.trim());
  const load = useCallback((signal) => readInventoryPage(request, itemId ? 'itemBatches' : 'batches',
    { search: settled, supplierId, expiryStatus, availability, quarantined, expiringSoonDays: days, page, limit: 10 },
    signal, itemId), [request, itemId, supplierId, settled, expiryStatus, availability, quarantined, days, page]);
  const result = useInventoryRead(load, JSON.stringify([revision, itemId, supplierId, settled, expiryStatus, availability, quarantined, days, page]),
    reload, settled === search.trim());
  const loadSummary = useCallback((signal) => request('summary', { params: { expiringSoonDays: days }, signal }), [request, days]);
  const summary = useInventoryRead(loadSummary, JSON.stringify([revision, days]), reload);
  const refresh = () => setReload((value) => value + 1);
  const change = (field, value) => setFilters((current) => ({ ...current, [field]: value, page: 1 }));
  const hasFilters = Boolean(search || item || supplier || expiryStatus || availability || quarantined);
  useEffect(() => { headingRef.current?.focus({ preventScroll: true }); }, [headingRef]);
  return (
    <section aria-labelledby="inventory-batches-heading" className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="inventory-batches-heading" tabIndex={-1} ref={headingRef} className="text-lg font-semibold tracking-tight">Inventory batches</h3>
          <p className="mt-1 text-sm text-mf-muted">Review receipt history, inspect expiry and availability, and manage quarantine.</p>
        </div>
        <Button onClick={refresh} disabled={result.loading || summary.loading}><RefreshCw size={15} aria-hidden="true" />Refresh</Button>
      </header>
      <div className={surface}>
        <div className="space-y-3 border-b border-mf-border p-3 @md:p-4">
          <p role="status" className="text-xs text-mf-muted">
            {summary.value ? <>All inventory · {quantity(summary.value.data.batchCount)} batches · {quantity(summary.value.data.stockedBatchCount)} with physical stock ·{' '}
              {quantity(summary.value.data.quarantinedBatchCount)} stocked and quarantined{summary.error && ' · Last known totals'}</> :
              summary.loading ? 'Loading batch totals…' : 'Batch totals unavailable'}
          </p>
          <div className="grid items-start gap-3 @xl:grid-cols-2 @4xl:grid-cols-3">
            <Field label="Search batches">
              <span className="relative block">
                <Search size={16} aria-hidden="true" className="pointer-events-none absolute inset-s-3 top-3 text-mf-muted" />
                <input type="search" value={search} maxLength={100} className={inputClass + ' ps-9'}
                  placeholder="Batch, lot, item name or SKU" onChange={(event) => change('search', event.target.value)} />
              </span>
            </Field>
            {[
              ['expiryStatus', 'Expiry classification', Object.keys(expiryTones), expiryStatus],
              ['availability', 'Availability', Object.keys(availabilityTones), availability],

            ].map(([key, label, options, value]) => (
              <Field key={key} label={label}>
                <select className={inputClass} value={value} onChange={(event) => change(key, event.target.value)}>
                  <option value="">All</option>
                  {options.map((option) => <option key={option} value={option}>
                    {option === 'true' ? 'Quarantined' : option === 'false' ? 'Released / not quarantined' : option}
                  </option>)}
                </select>
              </Field>
            ))}
          </div>
          <details className="rounded-xl border border-mf-border">
            <summary className="cursor-pointer rounded-xl px-3 py-2 text-sm font-semibold">
              Advanced filters · {[item, supplier, quarantined, days !== defaultExpiryWindow].filter(Boolean).length} active
            </summary>
            <div className="grid items-start gap-3 border-t border-mf-border p-3 @xl:grid-cols-2">
              <Field label="Quarantine state"><select className={inputClass} value={quarantined} onChange={(event) => change('quarantined', event.target.value)}>
                <option value="">All</option><option value="true">Quarantined</option><option value="false">Released / not quarantined</option>
              </select></Field>
            <div className="grid gap-2 @xl:grid-cols-2 @4xl:col-span-2">
              <RecordPicker resource="items" label="Item" selected={item} onSelect={(row) => change('item', row)} request={request} revision={revision} />
              <RecordPicker resource="suppliers" label="Supplier" selected={supplier} onSelect={(row) => change('supplier', row)} request={request} revision={revision} />
            </div>
            <WindowFilter key={days} days={days} onChange={(value) => { setDays(value); setFilters((current) => ({ ...current, page: 1 })); }} />
          </div>
          </details>
          <Button disabled={!hasFilters && days === defaultExpiryWindow} onClick={() => {
            setFilters(defaultFilters);
            setDays(defaultExpiryWindow);
          }}>Clear filters</Button>
        </div>
        <div className="p-3 @md:p-4">
          <ReadState result={result} label="inventory batches" onRetry={refresh}>
            {({ data, pagination }) => data.length ? (
              <>
                <BatchResults rows={data} onOpen={onOpen} onStock={onStock} />
                <Pager pagination={pagination} onPage={(next) => setFilters((current) => ({ ...current, page: next }))} disabled={result.loading} label="Inventory batches" />
              </>
            ) : <Empty>{hasFilters ? 'No batches match these filters.' : 'No inventory batches have been recorded.'}</Empty>}
          </ReadState>
        </div>
      </div>
    </section>
  );
}
