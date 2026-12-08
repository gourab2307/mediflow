import { useCallback, useId, useState } from 'react';
import { LockKeyhole, RefreshCw } from 'lucide-react';
import { Button, Empty, InlineError, Modal, Pager, modalActions } from '../billing/BillingUi.jsx';
import { dateLabel, inputClass, useBillingAction } from '../billing/billingApi.js';
import { DetailsGrid, FieldError, ReadState, Tag } from './InventoryUi.jsx';
import { quantity, recordedTime, valuationNote, valueLabel } from './inventoryFormat.js';
import { itemCategories, itemDraft, itemFieldLimits, prepareItem } from './inventoryItemForm.js';
import { useInventoryRead } from './inventoryApi.js';

const dialogTitles = {
  create: 'Add inventory item', edit: 'Edit inventory item', details: 'Item details',
  archive: 'Archive inventory item', reactivate: 'Reactivate inventory item',
};

const success = {
  createItem: 'Inventory item created.',
  updateItem: 'Inventory item updated.',
  archiveItem: 'Inventory item archived.',
  reactivateItem: 'Inventory item reactivated.',
};

function ItemForm({ item, busy, error, disabled, onSubmit, onClose, onCheckSku }) {
  const [initial] = useState(() => itemDraft(item));
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState({});
  const [unchanged, setUnchanged] = useState(false);
  const id = useId();
  const editing = Boolean(item);
  const locked = editing && (item.stock.batchCount > 0 || error?.code === 'batchHistory');
  const editable = !(item?.isArchived || error?.code === 'archived');
  const canSubmit = !disabled && editable && !error?.uncertain;
  const skuError = errors.sku ?? (!editing && error?.code === 'duplicateSku' &&
    draft.sku.trim().toUpperCase() === error.submittedSku ? error.message : '');
  const fieldError = (key) => key === 'sku' ? skuError : errors[key];
  function change(key, value) {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => ({ ...previous, [key]: undefined }));
    setUnchanged(false);
  }
  function submit(event) {
    event.preventDefault();
    if (!canSubmit || busy) return;
    const result = prepareItem(draft, editing ? initial : null, locked);
    setErrors(result.errors);
    const first = Object.keys(result.errors)[0];
    if (first) {
      event.currentTarget.elements.namedItem(first)?.focus({ preventScroll: true });
      return;
    }
    if (!Object.keys(result.values).length) {
      setUnchanged(true);
      return;
    }
    onSubmit(editing ? 'updateItem' : 'createItem', result.values);
  }
  function props(key, required = false) {
    return {
      id: id + '-' + key, name: key, required, value: draft[key],
      className: inputClass + ' disabled:bg-mf-soft read-only:bg-mf-soft',
      'aria-invalid': fieldError(key) ? true : undefined,
      'aria-describedby': fieldError(key) ? id + '-' + key + '-error' : undefined,
      onChange: (event) => change(key, event.target.value),
    };
  }
  const textFields = [
    ['name', 'Item name', true], ['sku', editing ? 'SKU (fixed)' : 'SKU', true],
    ['stockUnit', 'Stock unit', true], ['manufacturer', 'Manufacturer', false],
  ];

  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      {!editing && <p className="rounded-xl bg-mf-accent-soft p-3 text-sm text-mf-accent">New items start with zero stock. A stock receipt records quantities and acquisition costs later.</p>}
      {locked && <p className="flex gap-2 rounded-xl bg-mf-soft p-3 text-sm text-mf-muted">
        <LockKeyhole size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
        Stock unit and expiry tracking are locked because this item has batch history, including depleted batches.
      </p>}
      {!editable && <InlineError>Reactivate this item before editing it.</InlineError>}
      {error && error.code !== 'duplicateSku' && error.code !== 'archived' && <InlineError>{error.message}</InlineError>}
      {error?.uncertain && !editing && (
        <div className="space-y-2 rounded-xl border border-mf-border bg-mf-warn-soft p-3 text-sm text-mf-warn">
          <p>Creation may have succeeded. Check the exact SKU <strong className="[overflow-wrap:anywhere]">{error.submittedSku}</strong> in All items before retrying.</p>
          <Button onClick={() => onCheckSku(error.submittedSku)}>Check SKU in directory</Button>
        </div>
      )}
      {error?.uncertain && editing && <p className="text-sm text-mf-warn">The update may have succeeded. Close this dialog and reopen the item to verify the saved values before retrying.</p>}
      <p className="text-xs text-mf-muted">Fields marked * are required.</p>
      <fieldset disabled={busy || !editable} className="grid min-w-0 gap-3 sm:grid-cols-2">
        {textFields.map(([key, label, required]) => (
          <div key={key} className="grid min-w-0 content-start gap-1.5">
            <label htmlFor={id + '-' + key} className="text-sm font-medium">{label}{required && ' *'}</label>
            <input {...props(key, required)} maxLength={itemFieldLimits[key]} readOnly={key === 'sku' && editing}
              disabled={key === 'stockUnit' && locked} autoComplete="off" spellCheck={key !== 'sku'}
              value={key === 'stockUnit' && locked ? item.stockUnit : draft[key]} />
            <FieldError id={id + '-' + key + '-error'}>{fieldError(key)}</FieldError>
          </div>
        ))}
        <div className="grid min-w-0 content-start gap-1.5">
          <label htmlFor={id + '-category'} className="text-sm font-medium">Category *</label>
          <select {...props('category', true)}>
            <option value="">Choose a category</option>
            {itemCategories.map((category) => <option key={category}>{category}</option>)}
          </select>
          <FieldError id={id + '-category-error'}>{errors.category}</FieldError>
        </div>
        <div className="grid min-w-0 content-start gap-1.5">
          <label htmlFor={id + '-reorderLevel'} className="text-sm font-medium">Reorder level *</label>
          <input {...props('reorderLevel', true)} inputMode="numeric" maxLength={16} autoComplete="off" />
          <FieldError id={id + '-reorderLevel-error'}>{errors.reorderLevel}</FieldError>
          <p className="text-xs text-mf-muted">Flag low stock when usable stock reaches this threshold.</p>
        </div>
        <div className="grid min-w-0 gap-1.5 sm:col-span-2">
          <label htmlFor={id + '-description'} className="text-sm font-medium">Description</label>
          <textarea {...props('description')} className={inputClass + ' resize-y'} rows={3} maxLength={itemFieldLimits.description} />
          <FieldError id={id + '-description-error'}>{errors.description}</FieldError>
        </div>
        <div className="min-w-0 rounded-xl border border-mf-border p-3 sm:col-span-2">
          <label className="flex items-start gap-2.5 text-sm font-medium">
            <input type="checkbox" name="tracksExpiry" className="mt-0.5 size-4 shrink-0 accent-mf-accent"
              checked={locked ? item.tracksExpiry === true : draft.tracksExpiry} disabled={locked}
              aria-describedby={id + '-expiry-help'} onChange={(event) => change('tracksExpiry', event.target.checked)} />
            Track batch expiry dates
          </label>
          <p id={id + '-expiry-help'} className="mt-1 text-xs leading-5 text-mf-muted">When enabled, each stock receipt needs an expiry date. Expired batches are unavailable for stock issues.</p>
        </div>
      </fieldset>
      {unchanged && <p role="status" className="text-sm text-mf-muted">There are no changes to save.</p>}
      <div className={modalActions}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy || !canSubmit}>
          {busy ? 'Saving…' : editing ? 'Save changes' : 'Create item'}
        </Button>
      </div>
    </form>
  );
}

function ItemBatchPreview({ itemId, unit, request, onInspectBatch }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const load = useCallback((signal) => request('itemBatches', { identifier: itemId, params: { page, limit: 5 }, signal }),
    [itemId, page, request]);
  const batches = useInventoryRead(load, page, revision);
  return (
    <section aria-label="Item batch history" className="space-y-2">
      <h3 className="font-semibold">Batch history</h3>
      <ReadState result={batches} label="item batches" onRetry={() => setRevision((value) => value + 1)}>
        {({ data, pagination }) => data.length ? (
          <>
            <ul className="divide-y divide-mf-border rounded-xl border border-mf-border">
              {data.map((batch) => (
                <li key={batch._id} className="flex min-w-0 flex-wrap justify-between gap-2 px-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <button type="button" onClick={() => onInspectBatch(batch._id)}
                      className="rounded text-left font-semibold text-mf-accent [overflow-wrap:anywhere] hover:underline">{batch.batchNumber}</button>
                    <p className="text-xs text-mf-muted [overflow-wrap:anywhere]">
                      {batch.supplier?.name && batch.supplier.name + ' · '}{quantity(batch.onHandQuantity, unit)} on hand
                      {batch.expiresOn && ' · Expires ' + dateLabel(batch.expiresOn)}
                    </p>
                  </div>
                  <Tag>{batch.availability}</Tag>
                </li>
              ))}
            </ul>
            <Pager pagination={pagination} onPage={setPage} disabled={batches.loading} label="Item batches" />
          </>
        ) : <Empty>No batches were found for this item.</Empty>}
      </ReadState>
    </section>
  );
}

function ItemDetails({ item, request, onInspectBatch, onLedger }) {
  const { stock } = item;
  const { valuation } = stock;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="min-w-0 text-lg font-semibold [overflow-wrap:anywhere]">{item.name}</h3>
        <Tag tone={item.isArchived ? 'neutral' : 'accent'}>{item.isArchived ? 'Archived' : 'Active'}</Tag>
        {stock.stockStatus !== 'Archived' && <Tag>{stock.stockStatus}</Tag>}
      </div>
      <DetailsGrid fields={[
        ['SKU', item.sku], ['Category', item.category], ['Manufacturer', item.manufacturer || 'Not recorded'], ['Stock unit', item.stockUnit],
        ['Batch expiry tracking', typeof item.tracksExpiry === 'boolean' ? (item.tracksExpiry ? 'Enabled' : 'Disabled') : 'Unavailable'],
        ['Reorder level', quantity(item.reorderLevel, item.stockUnit)],
        ['Physical on hand', quantity(stock.physicalOnHandQuantity, item.stockUnit)],
        ['Usable stock', quantity(stock.usableQuantity, item.stockUnit)],
        ['Unavailable stock', quantity(stock.unavailableQuantity, item.stockUnit)],
        ['Historical batches', quantity(stock.batchCount)],
        ['Physical acquisition value', valueLabel(valuation.physicalCostPaise), valuationNote(valuation, 'physicalCostPaise')],
        ['Usable acquisition value', valueLabel(valuation.usableCostPaise), valuationNote(valuation, 'usableCostPaise')],
        ['Created', recordedTime(item.createdAt)], ['Last updated', recordedTime(item.updatedAt)],
        ...(item.isArchived ? [['Archived on', recordedTime(item.archivedAt)]] : []),
      ]} />
      {(stock.invalidQuantityBatchCount > 0 || stock.overflowingQuantityFields?.length > 0) && (
        <p className="rounded-xl bg-mf-warn-soft p-3 text-sm text-mf-warn">Some stock quantities are incomplete or exceed the supported range.</p>
      )}
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">Description</h3>
        <p className="whitespace-pre-wrap text-sm text-mf-muted [overflow-wrap:anywhere]">{item.description || 'No description recorded.'}</p>
      </div>
      <Button onClick={() => onLedger({ itemId: item._id })}>View item movements</Button>
      {stock.batchCount > 0 && <ItemBatchPreview itemId={item._id} unit={item.stockUnit} request={request} onInspectBatch={onInspectBatch} />}
    </div>
  );
}

function LifecycleConfirmation({ action, item, busy, error, disabled, onSubmit, onReload, onClose }) {
  const archiving = action === 'archive';
  const physical = item.stock.physicalOnHandQuantity;
  const blocked = archiving && (physical > 0 || error?.code === 'physicalStock');
  const done = archiving ? item.isArchived === true : item.isArchived !== true;
  return (
    <div className="space-y-4">
      <div className="min-w-0">
        <p className="font-semibold [overflow-wrap:anywhere]">{item.name}</p>
        <p className="text-sm text-mf-muted [overflow-wrap:anywhere]">{item.sku}</p>
      </div>
      <p className="text-sm leading-6 text-mf-muted">{archiving ?
        'Archiving removes this item from the active directory and preserves its batches and movement history. All physical stock must be cleared first, including expired and quarantined units.' :
        'Reactivation returns this item to the active directory with the same SKU, batches and movement history.'}</p>
      {archiving && <p className={'rounded-xl p-3 text-sm [overflow-wrap:anywhere] ' + (blocked ? 'bg-mf-warn-soft text-mf-warn' : 'bg-mf-soft text-mf-muted')}>
        Physical stock · {quantity(physical, item.stockUnit)}
        {physical > 0 && ' · Clear stock before archiving.'}
        {physical === null && ' · The server will check for blocking batches.'}
      </p>}
      {done && <p className="text-sm text-mf-muted">{archiving ? 'This item is already archived.' : 'This item is already active.'}</p>}
      {error && <InlineError>{error.message}
        {error.blockerCount !== undefined && ' Blocking batches: ' + quantity(error.blockerCount) + '.'}
      </InlineError>}
      {error?.uncertain && <p className="text-sm text-mf-warn">The change may have succeeded. Check the current item status before retrying.</p>}
      {(archiving || error) && <Button onClick={onReload} disabled={busy || disabled}>
        <RefreshCw size={15} aria-hidden="true" />{archiving ? 'Check current stock' : 'Check current status'}
      </Button>}
      <div className={modalActions}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        {!done && <Button variant="primary" disabled={busy || disabled || blocked || error?.uncertain}
          onClick={() => onSubmit(archiving ? 'archiveItem' : 'reactivateItem')}>
          {busy ? 'Saving…' : archiving ? 'Archive item' : 'Reactivate item'}
        </Button>}
      </div>
    </div>
  );
}

export default function InventoryItemDialog({ action, itemId, request, onClose, onComplete, onCheckSku, fallback, onInspectBatch, onLedger }) {
  const [error, setError] = useState(null);
  const [revision, setRevision] = useState(0);
  const { run, busy } = useBillingAction();
  const load = useCallback((signal) => request('item', { identifier: itemId, signal }), [itemId, request]);
  const detail = useInventoryRead(load, itemId, revision, action !== 'create');
  function reload() {
    setError(null);
    setRevision((value) => value + 1);
  }
  function submit(resource, body) {
    run(async (signal) => {
      setError(null);
      try {
        await request(resource, { identifier: itemId, body, signal });
        if (!signal.aborted) onComplete(success[resource]);
      } catch (failure) {
        if (signal.aborted) return;
        setError({
          message: failure.message, code: failure.code, blockerCount: failure.blockerCount,
          uncertain: failure.uncertain, submittedSku: body?.sku,
        });
        if (action === 'edit' && failure.status === 409) setRevision((value) => value + 1);
      }
    });
  }
  return (
    <Modal title={dialogTitles[action]} busy={busy} onClose={onClose} fallback={fallback}>
      {action === 'create' ? <ItemForm busy={busy} error={error} onSubmit={submit} onClose={onClose} onCheckSku={onCheckSku} /> : (
        <ReadState result={detail} label="item details" onRetry={reload}>
          {({ data }) => {
            if (action === 'details') return <ItemDetails item={data} request={request} onInspectBatch={onInspectBatch} onLedger={onLedger} />;
            const disabled = detail.loading || Boolean(detail.error);
            if (action === 'edit') return <ItemForm item={data} disabled={disabled} busy={busy} error={error} onSubmit={submit} onClose={onClose} />;
            return <LifecycleConfirmation action={action} item={data} disabled={disabled} busy={busy} error={error}
              onSubmit={submit} onReload={reload} onClose={onClose} />;
          }}
        </ReadState>
      )}
    </Modal>
  );
}
