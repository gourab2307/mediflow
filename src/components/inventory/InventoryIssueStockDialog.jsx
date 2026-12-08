import { useCallback, useState } from 'react';
import { Button, Empty, Field } from '../billing/BillingUi.jsx';
import { inputClass } from '../billing/billingApi.js';
import { DetailsGrid, FieldError, ReadState } from './InventoryUi.jsx';
import { useInventoryRead } from './inventoryApi.js';
import { quantity } from './inventoryFormat.js';
import { stockQuantity } from './inventoryStockForm.js';

function UsableBatchSample({ item, request, revision }) {
  const [open, setOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const load = useCallback((signal) => request('itemBatches', {
    identifier: item?._id, params: { availability: 'Available', page: 1, limit: 5 }, signal,
  }), [item?._id, request]);
  const result = useInventoryRead(load, item?._id, revision + ':' + reload, open && Boolean(item?._id));
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)} className="rounded-xl border border-mf-border p-3">
      <summary className="cursor-pointer rounded text-sm font-semibold">Inspect currently usable batches</summary>
      {open && <div className="mt-2 space-y-2">
        <p className="text-xs text-mf-muted">Up to five recent available batches. Final allocations appear after the server records the issue.</p>
        <ReadState result={result} label="usable batches" onRetry={() => setReload((value) => value + 1)}>
          {({ data }) => data.length ? <ul className="space-y-1 text-sm [overflow-wrap:anywhere]">
            {data.map((batch) => <li key={batch._id}>{batch.batchNumber} · {quantity(batch.usableQuantity, item?.stockUnit)}</li>)}
          </ul> : <Empty>No available batches were returned.</Empty>}
        </ReadState>
      </div>}
    </details>
  );
}

export default function IssueFields({ item, request, revision, form, errors, onChange, onRefresh }) {
  const [retry, setRetry] = useState(0);
  const load = useCallback((signal) => request('departments', { signal }), [request]);
  const departments = useInventoryRead(load, 'stock-departments', revision + ':' + retry);
  const amount = stockQuantity(form.quantity);
  const usable = item?.stock.usableQuantity;
  const remaining = Number.isSafeInteger(usable) && amount !== null && usable >= amount ? usable - amount : null;
  const unit = item?.stockUnit;
  return (
    <>
      <Field label="Destination department (optional)">
        <select className={inputClass} value={form.departmentId} onChange={(event) => onChange('departmentId', event.target.value)}>
          <option value="">No department</option>
          {departments.value?.data.filter((row) => row.isActive === true).map((row) => <option key={row._id} value={row._id}>{row.name}</option>)}
        </select>
      </Field>
      <FieldError>{errors.departmentId}</FieldError>
      {departments.loading && <p role="status" className="text-xs text-mf-muted">Loading departments…</p>}
      {departments.error && <p className="text-sm text-mf-muted">Departments could not be loaded.{' '}
        <Button onClick={() => setRetry((value) => value + 1)}>Retry departments</Button></p>}
      {item && (
        <section aria-label="Current issue availability" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Current stock</h3><Button onClick={onRefresh}>Refresh availability</Button>
          </div>
          <DetailsGrid fields={[
            ['Physical', quantity(item.stock.physicalOnHandQuantity, unit)],
            ['Usable', quantity(usable, unit)], ['Unavailable', quantity(item.stock.unavailableQuantity, unit)],
            ['Estimated usable stock after issue', quantity(remaining, unit)],
          ]} />
          <UsableBatchSample item={item} request={request} revision={revision} />
        </section>
      )}
    </>
  );
}
