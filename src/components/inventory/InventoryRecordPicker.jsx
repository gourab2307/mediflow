import { useCallback, useState } from 'react';
import { Button, Empty, Field, Pager } from '../billing/BillingUi.jsx';
import { inputClass, useDebouncedValue } from '../billing/billingApi.js';
import { ReadState } from './InventoryUi.jsx';
import { readInventoryPage, useInventoryRead } from './inventoryApi.js';

export default function RecordPicker({ resource, label, selected, onSelect, request, revision, activeOnly = false, required = false }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const settled = useDebouncedValue(search.trim());
  const load = useCallback((signal) => readInventoryPage(request, resource,
    { status: resource === 'batches' ? undefined : activeOnly ? 'active' : 'all', search: settled, page, limit: 5 }, signal), [request, resource, settled, page, activeOnly]);
  const result = useInventoryRead(load, JSON.stringify([revision, settled, page]), reload, open && settled === search.trim());
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="min-w-0 rounded-xl border border-mf-border">
      <summary className="cursor-pointer rounded-xl px-3 py-2 text-sm font-semibold [overflow-wrap:anywhere]">
        {label}{required && ' *'}{selected ? ' · ' + (selected.name ?? selected.batchNumber) : activeOnly ? ' · Choose ' + label.toLowerCase() : ' · All'}
      </summary>
      <div className="space-y-2 border-t border-mf-border p-2.5">
        <Field label={'Search ' + resource}>
          <input className={inputClass} type="search" maxLength={100} value={search} onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }} />
        </Field>
        {selected && <Button onClick={() => { onSelect(null); setOpen(false); }}>Clear {label.toLowerCase()} filter</Button>}
        {open && <ReadState result={result} label={resource} onRetry={() => setReload((value) => value + 1)}>
          {({ data, pagination }) => (data.length || pagination.totalPages > 1) ? (
            <>
              <ul className="space-y-0.5">
                {data.filter((row) => !activeOnly || row.isArchived === false).map((row) => <li key={row._id}>
                  <button type="button" aria-pressed={selected?._id === row._id}
                    onClick={() => { onSelect(row); setOpen(false); }}
                    className="w-full rounded-lg p-2 text-left text-sm [overflow-wrap:anywhere] hover:bg-mf-soft aria-pressed:bg-mf-accent-soft aria-pressed:text-mf-accent">
                    {row.name ?? row.batchNumber} <span className="text-xs text-mf-muted">{(row.sku ?? row.code ?? row.item?.sku) && '· ' + (row.sku ?? row.code ?? row.item?.sku)}{row.isArchived ? ' · Archived' : ''}</span>
                  </button>
                </li>)}
              </ul>
              <Pager pagination={pagination} onPage={setPage} disabled={result.loading} label={label + ' choices'} />
            </>
          ) : <Empty>No matching {resource}.</Empty>}
        </ReadState>}
      </div>
    </details>
  );
}
