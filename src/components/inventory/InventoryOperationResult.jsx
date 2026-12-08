import { useCallback, useState } from 'react';
import { Button, Identifier, InlineError, Modal } from '../billing/BillingUi.jsx';
import { DetailsGrid, Tag } from './InventoryUi.jsx';
import { quantity, recordedTime, valueLabel } from './inventoryFormat.js';
import { useInventoryRead } from './inventoryApi.js';

export default function InventoryOperationResult({ confirmation, request, onClose, fallback, history }) {
  const { response, cleared, item } = confirmation;
  const original = response.data;
  const [revision, setRevision] = useState(0);
  const load = useCallback(async (signal) => {
    const recorded = await request('operation', { identifier: original.operationNumber, signal });
    if (recorded.data._id !== original._id || recorded.data.recordedBy !== original.recordedBy) {
      throw new Error('The saved operation could not be verified.');
    }
    return recorded;
  }, [request, original._id, original.operationNumber, original.recordedBy]);
  const reread = useInventoryRead(load, original.operationNumber, revision, revision > 0);
  const operation = reread.value?.data ?? original;
  const { result } = operation;
  const unit = item?.stockUnit;
  const movement = confirmation.movement;
  const direction = operation.result.allocations[0].quantityAfter > operation.result.allocations[0].quantityBefore ? 'Increase' : 'Decrease';
  const type = operation.type === 'Adjustment' ? 'Adjustment ' + direction : operation.type;
  const title = history ? 'Stock operation details' : ({ Receipt: 'Stock receipt recorded', Issue: 'Stock issue recorded', Adjustment: 'Stock adjustment recorded', Disposal: 'Stock disposal recorded' })[operation.type];
  return (
    <Modal title={title} onClose={onClose} fallback={fallback}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <Identifier value={operation.operationNumber} label="Operation number" truncate={false} />
        <Tag tone="accent">{response.replayed ? 'Existing operation recovered' : type}</Tag>
      </div>
      {!cleared && <InlineError>The server confirmed this operation, but its recovery record could not be cleared. Reopen recovery to verify the same saved operation before starting another.</InlineError>}
      <DetailsGrid fields={[
        ['Operation type', type], ['Recorded administrator', movement?.currentAdministrator?.name ?? operation.recordedBy],
        ...(movement ? [['Reason', movement.reason || 'Not recorded'], ['Reference', movement.referenceNumber || 'Not recorded']] : []), ['Item', item?.name ?? operation.item], ['Recorded', recordedTime(operation.recordedAt)],
        ['Requested quantity', quantity(operation.requestedQuantity, unit)], ['Recorded quantity', quantity(result.allocatedQuantity, unit)],
        ['Total acquisition value', valueLabel(result.totalCostPaise)],
      ]} />
      <section aria-label="Recorded batch allocations" className="space-y-2">
        <h3 className="font-semibold">Recorded batch allocations</h3>
        <p className="text-xs text-mf-muted">Balances below describe this operation when it was recorded.</p>
        <ul className="space-y-2">
          {result.allocations.map((allocation) => (
            <li key={allocation.movementNumber} className="min-w-0 space-y-2 rounded-xl border border-mf-border p-3">
              <Identifier value={allocation.batchNumber} label="Batch number" truncate={false} />
              <Identifier value={allocation.movementNumber} label="Movement number" truncate={false} />
              <dl className="grid grid-cols-2 gap-2 text-xs [overflow-wrap:anywhere] sm:grid-cols-3">
                {[
                  ['Before', quantity(allocation.quantityBefore, unit)], ['Allocated', quantity(allocation.quantity, unit)],
                  ['After', quantity(allocation.quantityAfter, unit)], ['Unit acquisition cost', valueLabel(allocation.unitCostPaise)],
                  ['Allocation acquisition value', valueLabel(allocation.valuePaise)],
                ].map(([label, value]) => <div key={label}><dt className="text-mf-muted">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
              </dl>
            </li>
          ))}
        </ul>
      </section>
      {reread.error && <InlineError>{reread.error.message}</InlineError>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button disabled={revision > 0 && reread.loading} onClick={() => setRevision((value) => value + 1)}>Reload saved operation</Button>
        <Button variant="primary" onClick={onClose}>Done</Button>
      </div>
    </Modal>
  );
}
