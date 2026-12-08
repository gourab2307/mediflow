import { useCallback, useId, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, Identifier, InlineError, Modal, modalActions } from '../billing/BillingUi.jsx';
import { dateLabel, inputClass, useBillingAction } from '../billing/billingApi.js';
import { DetailsGrid, FieldError, ReadState, Tag } from './InventoryUi.jsx';
import { movementValue, useInventoryRead } from './inventoryApi.js';
import { availabilityTones, batchQuarantineBlocker, expiryTones, quarantineReasonLimit, quarantineSnapshot } from './inventoryBatch.js';
import { quantity, recordedTime, unavailableQuantity, valueLabel } from './inventoryFormat.js';

function Classifications({ batch }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Tag tone={expiryTones[batch.expiryStatus]}>Expiry · {batch.expiryStatus}</Tag>
      <Tag tone={availabilityTones[batch.availability]}>Stock · {batch.availability}</Tag>
    </div>
  );
}

function BatchDetails({ batch, onOpenRecord, onAction, onStock, onLedger }) {
  const unit = batch.item?.stockUnit;
  const inr = batch.currency === 'INR';
  const held = batch.isQuarantined === true;
  const blocker = batchQuarantineBlocker(batch);
  const originalValue = inr ? movementValue({ quantity: batch.receivedQuantity, unitCostPaise: batch.unitCostPaise }) : null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold [overflow-wrap:anywhere]">{batch.item?.name ?? 'Item unavailable'}</h3>
          <Identifier value={batch.batchNumber} label="Batch number" truncate={false} />
        </div>
        <Classifications batch={batch} />
      </div>
      <section aria-label="Current stock" className="space-y-2">
        <h3 className="font-semibold">Current stock</h3>
        <DetailsGrid fields={[
          ['Physical on hand', quantity(batch.onHandQuantity, unit)],
          ['Usable stock', quantity(batch.usableQuantity, unit)],
          ['Unavailable stock', quantity(unavailableQuantity(batch.onHandQuantity, batch.usableQuantity), unit)],
          ['Remaining physical value', valueLabel(inr ? batch.remainingCostPaise : null)],
        ]} />
      </section>
      <DetailsGrid fields={[
        ['Manufacturer lot', batch.manufacturerLotNumber || 'Not recorded'],
        ['Item SKU', batch.item?.sku ?? 'Unavailable'],
        ['Category', batch.item?.category ?? 'Unavailable'],
        ['Stock unit', unit ?? 'Unavailable'],
        ['Supplier', batch.supplier?.name ?? 'Unavailable', batch.supplier?.isArchived ? 'Archived supplier' : undefined],
        ['Supplier code', batch.supplier?.code ?? 'Unavailable'],
        ['Manufactured (UTC)', batch.manufacturedOn ? dateLabel(batch.manufacturedOn) : 'Not recorded'],
        ['Expiry (UTC)', batch.expiresOn ? dateLabel(batch.expiresOn) : 'Not recorded'],
        ['Received', recordedTime(batch.receivedAt)],
        ...(batch.createdAt ? [['Created', recordedTime(batch.createdAt)]] : []),
        ...(batch.updatedAt ? [['Last updated', recordedTime(batch.updatedAt)]] : []),
      ]} />
      <section aria-label="Recorded receipt" className="space-y-2">
        <h3 className="font-semibold">Recorded receipt</h3>
        <DetailsGrid fields={[
          ['Originally received', quantity(batch.receivedQuantity, unit)],
          ['Unit acquisition cost', valueLabel(inr ? batch.unitCostPaise : null)],
          ['Original receipt value', valueLabel(originalValue)],
        ]} />
      </section>
      {held && <section aria-label="Current quarantine" className="space-y-2">
        <h3 className="font-semibold">Current quarantine</h3>
        <DetailsGrid fields={[
          ['Reason', batch.quarantineReason || 'Not recorded'],
          ['Quarantined on', recordedTime(batch.quarantinedAt)],
        ]} />
      </section>}
      {blocker && <p className="text-sm text-mf-muted">{blocker}</p>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onLedger({ batchId: batch._id })}>View batch movements</Button>
        {batch.item?.isArchived === false && <Button onClick={() => onStock('adjust', batch)}>Adjust stock</Button>}
        {typeof batch.item?.isArchived === 'boolean' && batch.onHandQuantity > 0 &&
          <Button onClick={() => onStock('dispose', batch)}>Dispose of stock</Button>}
        {batch.item?._id && <Button onClick={() => onOpenRecord('item', batch.item._id)}>View item</Button>}
        {batch.supplier?._id && <Button onClick={() => onOpenRecord('supplier', batch.supplier._id)}>View supplier</Button>}
        {!blocker && <Button variant="primary" onClick={() => onAction(held ? 'release' : 'quarantine')}>
          {held ? 'Release quarantine' : 'Quarantine batch'}
        </Button>}
      </div>
    </div>
  );
}

const titles = { details: 'Batch details', quarantine: 'Quarantine batch', release: 'Release batch from quarantine' };

export default function InventoryBatchDialog({ action, batchId, request, days, fallback, onClose, onComplete,
  onOpenRecord, onAction, onRecheck, onStock, onLedger }) {
  const [revision, setRevision] = useState(0);
  const [review, setReview] = useState(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [error, setError] = useState(null);
  const reasonId = useId();
  const { busy, run } = useBillingAction();
  const load = useCallback((signal) => request('batch', { identifier: batchId, params: { expiringSoonDays: days }, signal }),
    [request, batchId, days]);
  const detail = useInventoryRead(load, batchId, revision);
  const refresh = () => setRevision((value) => value + 1);
  const hold = action === 'quarantine';

  function recheck() {
    setError(null);
    setReview('Latest batch state');
    refresh();
    onRecheck();
  }

  function submit(event, current) {
    event.preventDefault();
    if (!reason.trim() || reason.length > quarantineReasonLimit) {
      setReasonError('Enter a reason of 1 to 500 characters.');
      event.currentTarget.elements.namedItem('reason')?.focus({ preventScroll: true });
      return;
    }
    if (busy || detail.loading || detail.error || error?.check || batchQuarantineBlocker(current) ||
      current.isQuarantined === hold || (!hold && current.isQuarantined !== true)) return;
    run(async (signal) => {
      setError(null);
      setReview(null);
      let sent = false;
      try {
        const latest = (await load(signal)).data;
        if (JSON.stringify(quarantineSnapshot(latest)) !== JSON.stringify(quarantineSnapshot(current))) {
          setError({ message: 'The batch changed since you opened this dialog. Check the latest state before continuing.', check: true });
          return;
        }
        sent = true;
        const { data } = await request(hold ? 'quarantineBatch' : 'releaseBatch', {
          identifier: batchId, body: { reason: reason.trim() }, signal,
        });
        if (signal.aborted) return;
        const status = hold ? 'Batch quarantined.' : 'Quarantine released.';
        onComplete(status + ' Availability: ' + data.availability + '. Usable: ' + quantity(data.usableQuantity, data.item?.stockUnit) + '.');
      } catch (failure) {
        if (signal.aborted) return;
        setError({
          message: failure.message,
          check: failure.status === 409 || (sent && failure.uncertain),
          uncertain: sent && failure.uncertain,
        });
      }
    });
  }

  return (
    <Modal title={titles[action]} busy={busy} onClose={onClose} fallback={fallback}>
      <ReadState result={detail} label="batch details" onRetry={refresh}>{({ data }) => {
        if (action === 'details') return <BatchDetails batch={data} onOpenRecord={onOpenRecord} onAction={onAction} onStock={onStock} onLedger={onLedger} />;
        const unit = data.item?.stockUnit;
        const alreadyChanged = data.isQuarantined === hold;
        const blocker = batchQuarantineBlocker(data) ||
          (!hold && data.isQuarantined !== true && !alreadyChanged ? 'The quarantine state needs review before release.' : '');
        const disabled = busy || detail.loading || Boolean(detail.error);
        return (
          <form onSubmit={(event) => submit(event, data)} className="space-y-4" noValidate>
            <p className="font-semibold [overflow-wrap:anywhere]">{data.batchNumber}</p>
            <p className="text-sm leading-6 text-mf-muted">{hold ?
              'Quarantine prevents normal stock issues. Physical quantities and physical acquisition value are unchanged.' :
              'Release removes the quarantine hold. Expiry and other availability rules still apply.'}</p>
            <Classifications batch={data} />
            <DetailsGrid fields={[
              ['Physical on hand', quantity(data.onHandQuantity, unit)],
              ['Usable stock', quantity(data.usableQuantity, unit)],
            ]} />
            {review && !detail.loading && !detail.error && <p role="status" className="text-sm text-mf-muted">{review}</p>}
            {alreadyChanged && <p role="status" className="text-sm font-semibold">{hold ? 'This batch is already quarantined.' : 'This batch is already released.'}</p>}
            {blocker && <InlineError>{blocker}</InlineError>}
            {error && <InlineError>{error.message}</InlineError>}
            {error?.uncertain && <p className="text-sm text-mf-warn">The request may have succeeded. Check the latest batch state before taking another action.</p>}
            {error?.check && <Button disabled={disabled} onClick={recheck}><RefreshCw size={15} aria-hidden="true" />Check current batch</Button>}
            {!alreadyChanged && !blocker && (
              <div className="grid gap-1.5">
                <label htmlFor={reasonId} className="text-sm font-semibold">Reason *</label>
                <textarea id={reasonId} name="reason" className={inputClass} rows={3} required maxLength={quarantineReasonLimit}
                  aria-invalid={reasonError ? true : undefined} aria-describedby={reasonId + '-help'}
                  disabled={busy} value={reason} onChange={(event) => { setReason(event.target.value); setReasonError(''); }} />
                <p id={reasonId + '-help'} className="text-xs text-mf-muted">Describe why you are changing quarantine. {reason.length} / {quarantineReasonLimit}</p>
                <FieldError id={reasonId + '-error'}>{reasonError}</FieldError>
              </div>
            )}
            <div className={modalActions}>
              <Button onClick={onClose} disabled={busy}>{alreadyChanged ? 'Close' : 'Cancel'}</Button>
              {!alreadyChanged && !blocker && <Button type="submit" variant="primary" disabled={disabled || error?.check}>
                {busy ? 'Saving…' : hold ? 'Quarantine batch' : 'Release quarantine'}
              </Button>}
            </div>
          </form>
        );
      }}</ReadState>
    </Modal>
  );
}
