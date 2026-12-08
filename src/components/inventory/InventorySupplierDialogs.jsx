import { useCallback, useId, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, Empty, InlineError, Modal, Pager, modalActions } from '../billing/BillingUi.jsx';
import { dateLabel, inputClass, useBillingAction } from '../billing/billingApi.js';
import { DetailsGrid, FieldError, ReadState, Tag } from './InventoryUi.jsx';
import { quantity, recordedTime, valueLabel } from './inventoryFormat.js';
import { prepareSupplier, supplierDraft, supplierFields } from './inventorySupplierForm.js';
import { movementValue, useInventoryRead } from './inventoryApi.js';

const titles = { create: 'Add supplier', edit: 'Edit supplier', details: 'Supplier details', archive: 'Archive supplier', reactivate: 'Reactivate supplier' };
const success = {
  createSupplier: 'Supplier created.', updateSupplier: 'Supplier updated.',
  archiveSupplier: 'Supplier archived.', reactivateSupplier: 'Supplier reactivated.',
};

function SupplierForm({ supplier, busy, disabled, error, onSave, onClose, onCheckCode }) {
  const [initial] = useState(() => supplierDraft(supplier));
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState({});
  const [unchanged, setUnchanged] = useState(false);
  const id = useId();
  const editing = Boolean(supplier);
  const archived = supplier?.isArchived || error?.code === 'archived';
  const duplicate = error?.code === 'duplicateSupplierCode';

  function submit(event) {
    event.preventDefault();
    if (busy || disabled || archived || error?.uncertain) return;
    const result = prepareSupplier(draft, editing ? initial : null);
    setErrors(result.errors);
    const first = Object.keys(result.errors)[0];
    if (first) return event.currentTarget.elements.namedItem(first)?.focus({ preventScroll: true });
    if (!Object.keys(result.values).length) return setUnchanged(true);
    onSave(editing ? 'updateSupplier' : 'createSupplier', result.values);
  }

  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      {archived && <InlineError>Reactivate this supplier before editing it.</InlineError>}
      {error && !duplicate && error.code !== 'archived' && <InlineError>{error.message}</InlineError>}
      {error?.uncertain && (
        <div className="space-y-2 rounded-xl bg-mf-warn-soft p-3 text-sm text-mf-warn">
          {editing ? <p>The update may have succeeded. Reopen the supplier to verify the saved details before retrying.</p> : (
            <>
              <p>Creation may have succeeded. Check the exact code <strong className="[overflow-wrap:anywhere]">{error.submittedCode}</strong> in All suppliers before retrying.</p>
              <Button onClick={() => onCheckCode(error.submittedCode)}>Check code in directory</Button>
            </>
          )}
        </div>
      )}
      <p className="text-xs text-mf-muted">Fields marked * are required.</p>
      <fieldset disabled={busy || archived} className="grid min-w-0 gap-3 sm:grid-cols-2">
        {supplierFields.map(({ key, label, required, limit, type, multiline }) => {
          const fixed = editing && key === 'code';
          const message = errors[key] ?? (key === 'code' && duplicate && draft.code.trim().toUpperCase() === error.submittedCode ? error.message : '');
          const control = {
            id: id + '-' + key, name: key, required, maxLength: limit, value: draft[key],
            className: inputClass + (fixed ? ' bg-mf-soft' : ''),
            'aria-invalid': message ? true : undefined,
            'aria-describedby': message ? id + '-' + key + '-error' : undefined,
            onChange(event) {
              const value = event.target.value;
              setDraft((previous) => ({ ...previous, [key]: value }));
              setErrors((previous) => ({ ...previous, [key]: undefined }));
              setUnchanged(false);
            },
          };
          return (
            <div key={key} className={'grid min-w-0 content-start gap-1.5 ' + (multiline ? 'sm:col-span-2' : '')}>
              <label htmlFor={control.id} className="text-sm font-medium">{label}{fixed ? ' (fixed)' : required ? ' *' : ''}</label>
              {multiline ? <textarea {...control} rows={3} /> :
                <input {...control} type={type ?? 'text'} readOnly={fixed} autoComplete="off" spellCheck={key !== 'code' && key !== 'email'} />}
              <FieldError id={id + '-' + key + '-error'}>{message}</FieldError>
            </div>
          );
        })}
      </fieldset>
      {unchanged && <p role="status" className="text-sm text-mf-muted">There are no changes to save.</p>}
      <div className={modalActions}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy || disabled || archived || error?.uncertain}>
          {busy ? 'Saving…' : editing ? 'Save changes' : 'Create supplier'}
        </Button>
      </div>
    </form>
  );
}

const batchTones = { Available: 'accent', Quarantined: 'violet', Expired: 'danger', Unavailable: 'warn' };

function ReceiptBatch({ batch, onInspectBatch }) {
  const unit = batch.item?.stockUnit;
  const inr = batch.currency === 'INR';
  const originalValue = inr ? movementValue({ quantity: batch.receivedQuantity, unitCostPaise: batch.unitCostPaise }) : null;
  return (
    <li className="min-w-0 space-y-2 rounded-xl border border-mf-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold [overflow-wrap:anywhere]">{batch.item?.name || 'Item name unavailable'}</p>
          <p className="text-xs leading-5 text-mf-muted [overflow-wrap:anywhere]">
            {batch.item?.sku && 'SKU ' + batch.item.sku + ' · '}
            <button type="button" onClick={() => onInspectBatch(batch._id)}
              className="rounded text-left font-semibold text-mf-accent [overflow-wrap:anywhere] hover:underline">Batch {batch.batchNumber}</button>
          </p>
          {batch.manufacturerLotNumber && <p className="text-xs text-mf-muted [overflow-wrap:anywhere]">Lot {batch.manufacturerLotNumber}</p>}
        </div>
        <Tag tone={batchTones[batch.availability]}>{batch.availability}</Tag>
      </div>
      <p className="text-xs leading-5 text-mf-muted [overflow-wrap:anywhere]">
        Received {recordedTime(batch.receivedAt)} · {batch.expiresOn ? 'Expiry ' + dateLabel(batch.expiresOn) + ' · ' : ''}{batch.expiryStatus}
      </p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl bg-mf-soft p-2.5 text-xs [overflow-wrap:anywhere] sm:grid-cols-3">
        {[
          ['Originally received', quantity(batch.receivedQuantity, unit)],
          ['Physical on hand', quantity(batch.onHandQuantity, unit)],
          ['Usable now', quantity(batch.usableQuantity, unit)],
          ['Original unit cost', valueLabel(inr ? batch.unitCostPaise : null)],
          ['Original receipt value', valueLabel(originalValue)],
          ['Remaining stock value', valueLabel(inr ? batch.remainingCostPaise : null)],
        ].map(([label, value]) => (
          <div key={label}><dt className="text-mf-muted">{label}</dt><dd className="mt-0.5 font-semibold tabular-nums">{value}</dd></div>
        ))}
      </dl>
    </li>
  );
}

function ReceiptHistory({ supplierId, request, onInspectBatch }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const load = useCallback((signal) => request('supplierBatches', { params: { supplierId, page, limit: 5 }, signal }),
    [request, supplierId, page]);
  const receipts = useInventoryRead(load, page, revision);
  return (
    <section aria-label="Supplier receipt history" className="space-y-2">
      <h3 className="font-semibold">Receipt history</h3>
      <p className="text-xs leading-5 text-mf-muted">Amounts are acquisition costs per batch. Remaining values reflect current physical stock.</p>
      <ReadState result={receipts} label="supplier receipt batches" onRetry={() => setRevision((value) => value + 1)}>
        {({ data, pagination }) => data.length ? (
          <>
            <ul className="space-y-2">{data.map((batch) => <ReceiptBatch key={batch._id} batch={batch} onInspectBatch={onInspectBatch} />)}</ul>
            <Pager pagination={pagination} onPage={setPage} disabled={receipts.loading} label="Supplier receipt batches" />
          </>
        ) : <Empty>No receipt batches are linked to this supplier.</Empty>}
      </ReadState>
    </section>
  );
}

function SupplierDetails({ supplier, request, onInspectBatch }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="min-w-0 text-lg font-semibold [overflow-wrap:anywhere]">{supplier.name}</h3>
        <Tag tone={supplier.isArchived ? 'neutral' : 'accent'}>{supplier.isArchived ? 'Archived' : 'Active'}</Tag>
      </div>
      <DetailsGrid fields={[
        ['Supplier code', supplier.code], ['Contact person', supplier.contactPerson || 'Not recorded'],
        ['Email', supplier.email || 'Not recorded'], ['Phone', supplier.phone || 'Not recorded'],
        ['Address', supplier.address || 'Not recorded'], ['Notes', supplier.notes || 'Not recorded'],
        ['Created', recordedTime(supplier.createdAt)], ['Last updated', recordedTime(supplier.updatedAt)],
        ...(supplier.isArchived ? [['Archived on', recordedTime(supplier.archivedAt)]] : []),
      ]} />
      <ReceiptHistory supplierId={supplier._id} request={request} onInspectBatch={onInspectBatch} />
    </div>
  );
}

function SupplierLifecycle({ action, supplier, busy, disabled, error, onSave, onCheck, onClose }) {
  const archiving = action === 'archive';
  const alreadyChanged = archiving === (supplier.isArchived === true);
  return (
    <div className="space-y-4">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className="font-semibold">{supplier.name}</p><p className="text-sm text-mf-muted">{supplier.code}</p>
      </div>
      <p className="text-sm leading-6 text-mf-muted">{archiving ?
        'Archiving blocks future receipts from this supplier and preserves historical batches and movements. Existing physical quantities, usable quantities and stock availability stay the same.' :
        'Reactivation allows new receipts from this supplier and preserves the existing code and receipt history.'}</p>
      {alreadyChanged && <p role="status" className="text-sm font-medium text-mf-text">{archiving ? 'This supplier is already archived.' : 'This supplier is already active.'}</p>}
      {error && <InlineError>{error.message}</InlineError>}
      {error?.uncertain && <p className="text-sm text-mf-warn">The change may have succeeded. Check the current supplier status before retrying.</p>}
      {error && <Button onClick={onCheck} disabled={busy || disabled}><RefreshCw size={15} aria-hidden="true" />Check current status</Button>}
      <div className={modalActions}>
        <Button onClick={onClose} disabled={busy}>{alreadyChanged ? 'Close' : 'Cancel'}</Button>
        {!alreadyChanged && <Button variant="primary" disabled={busy || disabled || error?.uncertain}
          onClick={() => onSave(archiving ? 'archiveSupplier' : 'reactivateSupplier')}>
          {busy ? 'Saving…' : archiving ? 'Archive supplier' : 'Reactivate supplier'}
        </Button>}
      </div>
    </div>
  );
}

export default function InventorySupplierDialog({ action, supplierId, request, fallback, onClose, onComplete, onRecheck, onCheckCode, onInspectBatch }) {
  const [error, setError] = useState(null);
  const [revision, setRevision] = useState(0);
  const { run, busy } = useBillingAction();
  const load = useCallback((signal) => request('supplier', { identifier: supplierId, signal }), [supplierId, request]);
  const detail = useInventoryRead(load, supplierId, revision, action !== 'create');
  const refresh = () => setRevision((value) => value + 1);

  function checkStatus() {
    setError(null);
    refresh();
    onRecheck();
  }

  function save(resource, body) {
    run(async (signal) => {
      setError(null);
      try {
        await request(resource, { identifier: supplierId, body, signal });
        if (!signal.aborted) onComplete(success[resource]);
      } catch (failure) {
        if (signal.aborted) return;
        setError({ message: failure.message, code: failure.code, uncertain: failure.uncertain, submittedCode: body?.code });
        if (action === 'edit' && failure.status === 409) refresh();
      }
    });
  }

  return (
    <Modal title={titles[action]} busy={busy} onClose={onClose} fallback={fallback}>
      {action === 'create' ? <SupplierForm busy={busy} error={error} onSave={save} onClose={onClose} onCheckCode={onCheckCode} /> : (
        <ReadState result={detail} label="supplier details" onRetry={refresh}>
          {({ data }) => {
            if (action === 'details') return <SupplierDetails supplier={data} request={request} onInspectBatch={onInspectBatch} />;
            const disabled = detail.loading || Boolean(detail.error);
            if (action === 'edit') return <SupplierForm supplier={data} busy={busy} disabled={disabled} error={error} onSave={save} onClose={onClose} />;
            return <SupplierLifecycle action={action} supplier={data} busy={busy} disabled={disabled} error={error}
              onSave={save} onCheck={checkStatus} onClose={onClose} />;
          }}
        </ReadState>
      )}
    </Modal>
  );
}
