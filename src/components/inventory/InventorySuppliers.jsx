import { useCallback, useEffect, useState } from 'react';
import { Archive, Eye, Pencil, Plus, RefreshCw, RotateCcw, Search, Truck } from 'lucide-react';
import { Button, Empty, Field, Pager } from '../billing/BillingUi.jsx';
import { inputClass } from '../billing/billingApi.js';
import { ReadState, Tag, surface } from './InventoryUi.jsx';
import { quantity } from './inventoryFormat.js';
import { useInventoryDirectory, useInventoryRead } from './inventoryApi.js';

const defaults = { status: 'active', search: '', page: 1 };
const lifecycle = [['active', 'Active'], ['archived', 'Archived'], ['all', 'All suppliers']];
const cell = 'min-w-0 px-3 py-2.5 align-top [overflow-wrap:anywhere]';

function SupplierIdentity({ supplier, onOpen }) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-mf-accent-soft text-mf-accent"><Truck size={16} aria-hidden="true" /></span>
      <div className="min-w-0">
        <button type="button" onClick={() => onOpen('details', supplier._id)}
          className="rounded text-left text-sm font-semibold [overflow-wrap:anywhere] hover:text-mf-accent hover:underline">
          {supplier.name}
        </button>
        <p className="mt-0.5 text-xs font-normal text-mf-muted [overflow-wrap:anywhere]">{supplier.code}</p>
      </div>
    </div>
  );
}

function SupplierActions({ supplier, onOpen }) {
  const actions = supplier.isArchived ? [['details', 'View', Eye], ['reactivate', 'Reactivate', RotateCcw]]
    : [['details', 'View', Eye], ['edit', 'Edit', Pencil], ['archive', 'Archive', Archive]];
  return <div className="flex flex-nowrap items-start gap-1">
    {actions.map(([action, name, Icon]) => (
      <Button key={action} variant="quiet" className="size-8! min-h-8! min-w-8 shrink-0 p-1.5!" onClick={() => onOpen(action, supplier._id)}
        aria-label={name + ' supplier ' + supplier.code} title={name + ' supplier'}>
        <Icon size={16} aria-hidden="true" />
      </Button>
    ))}
  </div>;
}

function SupplierStatus({ supplier }) {
  return <Tag tone={supplier.isArchived ? 'neutral' : 'accent'}>{supplier.isArchived ? 'Archived' : 'Active'}</Tag>;
}

function SupplierTable({ rows, onOpen }) {
  return (
    <table className="hidden w-full table-fixed text-left text-sm @4xl:table">
      <caption className="sr-only">Inventory supplier directory</caption>
      <thead className="bg-mf-soft text-xs text-mf-muted">
        <tr>{[
          ['Supplier / code', 'w-[23%]'], ['Contact person', 'w-[14%]'], ['Email / phone', 'w-[23%]'],
          ['Address', 'w-[15%]'], ['Status', 'w-[9%]'], ['Actions', 'w-[16%]'],
        ].map(([title, width]) => <th key={title} scope="col" className={cell + ' ' + width}>{title}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-mf-border">
        {rows.map((supplier) => (
          <tr key={supplier._id} className="hover:bg-mf-soft/45">
            <th scope="row" className={cell}><SupplierIdentity supplier={supplier} onOpen={onOpen} /></th>
            <td className={cell}>{supplier.contactPerson || '—'}</td>
            <td className={cell}><p>{supplier.email || '—'}</p>{supplier.phone && <p className="mt-0.5 text-xs text-mf-muted">{supplier.phone}</p>}</td>
            <td className={cell}><p className="line-clamp-2" title={supplier.address}>{supplier.address || '—'}</p></td>
            <td className={cell}><SupplierStatus supplier={supplier} /></td>
            <td className={cell}><SupplierActions supplier={supplier} onOpen={onOpen} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SupplierCards({ rows, onOpen }) {
  return (
    <ul className="grid gap-3 @min-[31rem]:grid-cols-2 @4xl:hidden">
      {rows.map((supplier) => (
        <li key={supplier._id} className="min-w-0 rounded-xl border border-mf-border p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <SupplierIdentity supplier={supplier} onOpen={onOpen} />
            <SupplierStatus supplier={supplier} />
          </div>
          <dl className="my-2 space-y-1 rounded-xl bg-mf-soft p-2.5 text-sm [overflow-wrap:anywhere]">
            {[['Contact', supplier.contactPerson], ['Email', supplier.email], ['Phone', supplier.phone], ['Address', supplier.address]]
              .filter(([, value]) => value).map(([label, value]) => (
                <div key={label}><dt className="inline text-xs font-medium text-mf-muted">{label} </dt>
                  <dd className="inline">{value}</dd></div>
              ))}
            {!supplier.contactPerson && !supplier.email && !supplier.phone && !supplier.address &&
              <div><dt className="sr-only">Contact</dt><dd className="text-xs text-mf-muted">No contact information recorded.</dd></div>}
          </dl>
          <SupplierActions supplier={supplier} onOpen={onOpen} />
        </li>
      ))}
    </ul>
  );
}

export default function InventorySuppliers({ request, revision, initialSearch, onOpen, headingRef }) {
  const [filters, setFilters] = useState(() => initialSearch ? { ...defaults, search: initialSearch, status: 'all' } : defaults);
  const [reload, setReload] = useState(0);
  const search = filters.search.trim();
  const { result, searching } = useInventoryDirectory(request, 'suppliers', { ...filters, search }, revision, reload);
  const loadSummary = useCallback((signal) => request('summary', { signal }), [request]);
  const counters = useInventoryRead(loadSummary, revision, reload);
  const refresh = () => setReload((value) => value + 1);
  const change = (field, value) => setFilters((current) => ({ ...current, [field]: value, page: 1 }));
  useEffect(() => { if (initialSearch) headingRef.current?.focus({ preventScroll: true }); }, [headingRef, initialSearch]);

  return (
    <section aria-labelledby="inventory-suppliers-heading" className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="inventory-suppliers-heading" ref={headingRef} tabIndex={-1} className="text-lg font-semibold tracking-tight">Inventory suppliers</h3>
          <p className="mt-1 text-sm text-mf-muted">Manage supplier contacts and review the stock batches they supplied.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={refresh} disabled={result.loading || counters.loading}><RefreshCw size={15} aria-hidden="true" />Refresh</Button>
          <Button variant="primary" onClick={() => onOpen('create')}><Plus size={17} aria-hidden="true" />Add supplier</Button>
        </div>
      </header>
      <div className={surface}>
        <div className="space-y-3 border-b border-mf-border p-3 @md:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="group" aria-label="Supplier lifecycle filter" className="flex flex-nowrap items-start gap-1.5">
              {lifecycle.map(([key, label]) => (
                <Button key={key} aria-pressed={filters.status === key} variant={filters.status === key ? 'primary' : 'secondary'}
                  onClick={() => change('status', key)}>{label}</Button>
              ))}
            </div>
            <p role="status" className="text-xs text-mf-muted">
              {counters.value ? <>{quantity(counters.value.data.activeSupplierCount)} active · {quantity(counters.value.data.archivedSupplierCount)} archived
                {counters.error && ' · Last known totals'}</> : counters.loading ? 'Loading supplier totals…' : 'Supplier totals unavailable'}
            </p>
          </div>
          <div className="grid gap-3 @lg:grid-cols-[minmax(0,1fr)_auto] @lg:items-end">
            <Field label="Search suppliers">
              <span className="relative block">
                <Search size={16} aria-hidden="true" className="pointer-events-none absolute inset-s-3 top-3 text-mf-muted" />
                <input className={inputClass + ' ps-9'} type="search" value={filters.search} maxLength={100}
                  placeholder="Name, code, contact, email or phone" onChange={(event) => change('search', event.target.value)} />
              </span>
            </Field>
            <Button onClick={() => setFilters(defaults)} disabled={!search && filters.status === 'active'}
              className="justify-self-start">Clear filters</Button>
          </div>
        </div>
        <div className="p-3 @md:p-4">
          <ReadState result={result} label={searching ? 'matching suppliers' : 'inventory suppliers'} onRetry={refresh}>
            {({ data, pagination }) => data.length ? (
              <>
                <SupplierTable rows={data} onOpen={onOpen} />
                <SupplierCards rows={data} onOpen={onOpen} />
                <Pager pagination={pagination} label="Inventory suppliers" disabled={result.loading}
                  onPage={(page) => setFilters((current) => ({ ...current, page }))} />
              </>
            ) : <Empty>{search ? 'No suppliers match this search.' : filters.status === 'archived' ?
              'No archived suppliers.' : 'No suppliers in this view. Add a supplier to get started.'}</Empty>}
          </ReadState>
        </div>
      </div>
    </section>
  );
}
