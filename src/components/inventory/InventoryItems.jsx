import { useEffect, useState } from 'react';
import { Box, Eye, Package, Pencil, Pill, Plus, RefreshCw, RotateCcw, Search, Stethoscope } from 'lucide-react';
import { Button, Empty, Field, Pager } from '../billing/BillingUi.jsx';
import { inputClass } from '../billing/billingApi.js';
import { ReadState, Tag, surface } from './InventoryUi.jsx';
import { quantity, valuationNote, valueLabel } from './inventoryFormat.js';
import { itemCategories, itemSearchLimit, itemStockStatuses } from './inventoryItemForm.js';
import InventoryActionMenu from './InventoryActionMenu.jsx';
import { useInventoryDirectory } from './inventoryApi.js';

const categories = {
  Medicine: { icon: Pill, color: 'bg-mf-accent-soft text-mf-accent' },
  'Medical Equipment': { icon: Stethoscope, color: 'bg-mf-info-soft text-mf-info' },
  Consumable: { icon: Package, color: 'bg-mf-violet-soft text-mf-violet' },
  Other: { icon: Box, color: 'bg-mf-soft text-mf-muted' },
};

const stockTones = { 'In Stock': 'accent', 'Low Stock': 'warn', 'Out of Stock': 'danger' };
const lifecycleFilters = [['active', 'Active'], ['archived', 'Archived'], ['all', 'All items']];
const defaultFilters = { search: '', category: '', stockStatus: '', status: 'active', page: 1 };
const cell = 'min-w-0 px-3 py-2.5 align-top [overflow-wrap:anywhere]';

function ItemIdentity({ item, onDetails }) {
  const { icon: Icon, color } = categories[item.category] ?? categories.Other;
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <span className={'grid size-9 shrink-0 place-items-center rounded-xl ' + color}><Icon size={17} aria-hidden="true" /></span>
      <div className="min-w-0">
        <button type="button" onClick={onDetails} title={item.name} className="line-clamp-2 rounded text-left text-sm font-semibold leading-5 [overflow-wrap:anywhere] hover:text-mf-accent hover:underline">
          {item.name}
        </button>
        <p className="mt-0.5 text-xs leading-5 text-mf-muted [overflow-wrap:anywhere]">{item.sku}</p>
      </div>
    </div>
  );
}

function StockStatus({ item }) {
  const { stockStatus, invalidQuantityBatchCount, overflowingQuantityFields } = item.stock;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      <Tag tone={stockTones[stockStatus]}>{stockStatus}</Tag>
      {stockStatus !== 'Archived' && item.isArchived && <Tag>Archived record</Tag>}
      {!item.isArchived && <span className="text-xs text-mf-muted">Active record</span>}
      {invalidQuantityBatchCount > 0 && <span className="text-xs text-mf-warn">Stock data incomplete</span>}
      {!!overflowingQuantityFields?.length && <span className="text-xs text-mf-warn">Stock count exceeds limit</span>}
    </div>
  );
}

function ItemValue({ item }) {
  const { valuation } = item.stock;
  const note = valuationNote(valuation, 'physicalCostPaise');
  return <><span className="font-semibold tabular-nums [overflow-wrap:anywhere]">{valueLabel(valuation.physicalCostPaise)}</span>
    {note && <p className="mt-1 text-xs leading-4 text-mf-warn">{note}</p>}</>;
}

function RowActions({ item, onOpen, onStock }) {
  const actions = item.isArchived
    ? [['details', 'View', Eye], ['reactivate', 'Reactivate', RotateCcw]]
    : [['details', 'View', Eye], ['edit', 'Edit', Pencil]];
  return (
    <div className="flex flex-nowrap items-start gap-1">
      {actions.map(([action, name, Icon]) => (
        <Button key={action} variant={action === 'details' ? 'quiet' : 'secondary'} onClick={() => onOpen(action, item._id)}
          aria-label={name + ' ' + item.sku} title={name + ' ' + item.sku} className="size-8! min-h-8! min-w-8 shrink-0 p-1.5! text-xs">
          <Icon size={15} aria-hidden="true" /><span className="sr-only">{name}</span>
        </Button>
      ))}
      {item.isArchived === false && <InventoryActionMenu label={item.sku} actions={[
        { label: 'Receive stock for ' + item.sku, run: () => onStock('receive', item) },
        { label: 'Issue stock for ' + item.sku, run: () => onStock('issue', item) },
        { label: 'Archive ' + item.sku, run: () => onOpen('archive', item._id) },
      ]} />}
    </div>
  );
}

function ItemTable({ items, onOpen, onStock }) {
  return (
    <table className="hidden w-full table-fixed text-left text-sm @4xl:table">
      <caption className="sr-only">Inventory item directory</caption>
      <thead className="bg-mf-soft text-xs text-mf-muted">
        <tr>
          {[
            ['Item / SKU', 'w-[20%]'], ['Category / unit', 'w-[13%]'], ['Stock', 'w-[15%]'],
            ['Reorder level', 'w-[10%]'], ['Status', 'w-[12%]'], ['Physical value', 'w-[15%]'], ['Actions', 'w-[15%]'],
          ].map(([label, width]) => <th key={label} scope="col" className={cell + ' ' + width}>{label}</th>)}
        </tr>
      </thead>
      <tbody className="divide-y divide-mf-border">
        {items.map((item) => (
          <tr key={item._id} className="hover:bg-mf-soft/45">
            <th scope="row" className={cell}><ItemIdentity item={item} onDetails={() => onOpen('details', item._id)} /></th>
            <td className={cell}>{item.category}<p className="text-xs text-mf-muted">{item.stockUnit}</p></td>
            <td className={cell + ' tabular-nums'}>
              <p className="font-semibold">{quantity(item.stock.usableQuantity)} <span className="text-xs font-normal text-mf-muted">usable</span></p>
              <p>{quantity(item.stock.physicalOnHandQuantity)} <span className="text-xs text-mf-muted">physical</span></p>
              {item.stock.unavailableQuantity !== 0 &&
                <p>{quantity(item.stock.unavailableQuantity)} <span className="text-xs text-mf-muted">unavailable stock</span></p>}
            </td>
            <td className={cell + ' tabular-nums'}>{quantity(item.reorderLevel)}</td>
            <td className={cell}><StockStatus item={item} /></td>
            <td className={cell}><ItemValue item={item} /></td>
            <td className={cell}><RowActions item={item} onOpen={onOpen} onStock={onStock} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ItemCards({ items, onOpen, onStock }) {
  return (
    <ul className="grid gap-3 @min-[31rem]:grid-cols-2 @4xl:hidden">
      {items.map((item) => (
        <li key={item._id} className="min-w-0 rounded-xl border border-mf-border p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <ItemIdentity item={item} onDetails={() => onOpen('details', item._id)} />
            <StockStatus item={item} />
          </div>
          <p className="mt-2 text-xs text-mf-muted [overflow-wrap:anywhere]">{item.category} · Stock unit {item.stockUnit}</p>
          <dl className="mt-2 grid grid-cols-2 gap-x-2 gap-y-2 rounded-xl bg-mf-soft p-2.5 text-sm [overflow-wrap:anywhere]">
            {[['Physical', item.stock.physicalOnHandQuantity], ['Usable', item.stock.usableQuantity],
              ['Unavailable stock', item.stock.unavailableQuantity], ['Reorder level', item.reorderLevel]].map(([label, value]) => (
              <div key={label}><dt className="text-xs text-mf-muted">{label}</dt><dd className="font-semibold tabular-nums">{quantity(value)}</dd></div>
            ))}
            <div className="col-span-2"><dt className="text-xs text-mf-muted">Physical acquisition value</dt><dd><ItemValue item={item} /></dd></div>
          </dl>
          <div className="mt-2.5"><RowActions item={item} onOpen={onOpen} onStock={onStock} /></div>
        </li>
      ))}
    </ul>
  );
}

export default function InventoryItems({ request, revision, initialSearch, onOpen, onStock, headingRef }) {
  const [filters, setFilters] = useState(() => initialSearch
    ? { ...defaultFilters, search: initialSearch, status: 'all' } : defaultFilters);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (initialSearch) headingRef.current?.focus({ preventScroll: true });
  }, [headingRef, initialSearch]);
  const search = filters.search.trim();
  const { category, status, stockStatus } = filters;
  const { result, searching } = useInventoryDirectory(request, 'items', { ...filters, search }, revision, reload);
  const refresh = () => setReload((value) => value + 1);
  const change = (field, value) => setFilters((previous) => ({ ...previous, [field]: value, page: 1 }));
  const hasFilters = Boolean(search || category || stockStatus || status !== 'active');

  return (
    <section aria-labelledby="inventory-items-heading" className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="inventory-items-heading" ref={headingRef} tabIndex={-1} className="text-lg font-semibold tracking-tight">Inventory items</h3>
          <p className="mt-1 text-sm text-mf-muted">Manage item profiles, check usable stock and review historical batches.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={refresh} disabled={result.loading}><RefreshCw size={15} aria-hidden="true" />Refresh</Button>
          <Button variant="primary" onClick={() => onOpen('create')}><Plus size={17} aria-hidden="true" />Add item</Button>
        </div>
      </header>
      <div className={surface}>
        <div className="space-y-3 border-b border-mf-border p-3 @md:p-4">
          <div role="group" aria-label="Item lifecycle filter" className="flex flex-nowrap items-start gap-1">
            {lifecycleFilters.map(([key, label]) => (
              <Button key={key} aria-pressed={status === key} variant={status === key ? 'primary' : 'secondary'} onClick={() => change('status', key)}>{label}</Button>
            ))}
          </div>
          <div className="grid gap-3 @xl:grid-cols-2 @4xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto] @4xl:items-end">
            <Field label="Search items">
              <span className="relative block">
                <Search size={16} aria-hidden="true" className="pointer-events-none absolute inset-s-3 top-3 text-mf-muted" />
                <input className={inputClass + ' ps-9'} type="search" value={filters.search} maxLength={itemSearchLimit}
                  placeholder="Name, SKU or manufacturer" onChange={(event) => change('search', event.target.value)} />
              </span>
            </Field>
            <Field label="Category">
              <select className={inputClass} value={category} onChange={(event) => change('category', event.target.value)}>
                <option value="">All categories</option>
                {itemCategories.map((value) => <option key={value}>{value}</option>)}
              </select>
            </Field>
            <Field label="Stock status">
              <select className={inputClass} value={stockStatus} onChange={(event) => change('stockStatus', event.target.value)}>
                <option value="">All stock statuses</option>
                {itemStockStatuses.map((value) => <option key={value}>{value}</option>)}
              </select>
            </Field>
            <Button onClick={() => setFilters(defaultFilters)} disabled={!hasFilters} className="self-end justify-self-start">Clear filters</Button>
          </div>
        </div>
        <div className="p-3 @md:p-4">
          <ReadState result={result} label={searching ? 'matching items' : 'inventory items'} onRetry={refresh}>
            {({ data, pagination }) => data.length ? (
              <>
                <ItemTable items={data} onOpen={onOpen} onStock={onStock} />
                <ItemCards items={data} onOpen={onOpen} onStock={onStock} />
                <Pager pagination={pagination} onPage={(next) => setFilters((previous) => ({ ...previous, page: next }))}
                  disabled={result.loading} label="Inventory items" />
              </>
            ) : <Empty>{search || category || stockStatus ? 'No items match these filters.'
              : status === 'archived' ? 'No archived inventory items.' : 'No inventory items in this view. Add an item to get started.'}</Empty>}
          </ReadState>
        </div>
      </div>
    </section>
  );
}
