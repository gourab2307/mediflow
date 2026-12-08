import { useCallback, useState } from 'react';
import { Button, Identifier, Modal } from '../billing/BillingUi.jsx';
import { DetailsGrid, ReadState } from './InventoryUi.jsx';
import { movementValue, useInventoryRead } from './inventoryApi.js';
import InventoryOperationResult from './InventoryOperationResult.jsx';
import { quantity, recordedTime, valueLabel } from './inventoryFormat.js';

export default function InventoryMovementDialog({ movementId, request, fallback, onClose, onRecord, onOperation }) {
  const [revision, setRevision] = useState(0);
  const load = useCallback(async (signal) => {
    const { data: movement } = await request('movement', { identifier: movementId, signal });
    const optional = async (resource, identifier) => {
      if (!identifier) return null;
      try { return (await request(resource, { identifier, signal })).data; }
      catch (error) { if (signal.aborted || error.status === 401 || error.status === 403) throw error; return null; }
    };
    const [item, batch] = await Promise.all([optional('item', movement.itemId), optional('batch', movement.batchId)]);
    return { movement, item, batch };
  }, [request, movementId]);
  const result = useInventoryRead(load, movementId, revision);
  return <Modal title="Stock movement details" onClose={onClose} fallback={fallback}>
    <ReadState result={result} label="stock movement" onRetry={() => setRevision((n) => n + 1)}>
      {({ movement: row, item, batch }) => {
        const unit = item?.stockUnit ?? batch?.item?.stockUnit;
        return <>
          <Identifier value={row.movementNumber} label="Movement number" truncate={false} />
          <Identifier value={row.operationId} label="Operation number" truncate={false} />
          <DetailsGrid fields={[
            ['Type', row.type], ['Item / SKU', [row.currentItem?.name, row.currentItem?.sku].filter(Boolean).join(' · ') || 'Unavailable'],
            ['Batch', row.currentBatch?.batchNumber ?? row.batchId ?? 'Unavailable'], ['Manufacturer lot', batch?.manufacturerLotNumber ?? 'Not recorded'],
            ['Moved', quantity(row.quantity, unit)], ['Before', quantity(row.quantityBefore, unit)], ['After', quantity(row.quantityAfter, unit)],
            ['Historical unit cost', valueLabel(row.unitCostPaise)], ['Movement acquisition value', valueLabel(movementValue(row))],
            ['Reason', row.reason ?? 'Not recorded'], ['Reference', row.referenceNumber ?? 'Not recorded'],
            ['Department', row.currentDepartment?.name ?? 'Not recorded'], ['Recorded administrator', row.currentAdministrator?.name ?? row.recordedBy ?? 'Unavailable'],
            ['Recorded', recordedTime(row.recordedAt)],
          ]} />
          <p className="text-xs text-mf-muted">This movement represents one batch. The logical operation contains all its batch allocations.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => onOperation(row.operationId, item, row)}>View operation</Button>
            {item && <Button onClick={() => onRecord('item', item._id)}>View item</Button>}
            {batch && <Button onClick={() => onRecord('batch', batch._id)}>View batch</Button>}
          </div>
        </>;
      }}
    </ReadState>
  </Modal>;
}


export function InventoryHistoricalOperation({ operationId, request, item, movement, fallback, onClose }) {
  const [revision, setRevision] = useState(0);
  const load = useCallback((signal) => request('operation', { identifier: operationId, signal }), [request, operationId]);
  const result = useInventoryRead(load, operationId, revision);
  if (result.value) return <InventoryOperationResult history request={request} fallback={fallback} onClose={onClose}
    confirmation={{ response: result.value, item, movement, cleared: true }} />;
  return <Modal title="Stock operation details" fallback={fallback} onClose={onClose}>
    <ReadState result={result} label="stock operation" onRetry={() => setRevision((n) => n + 1)}>{() => null}</ReadState>
  </Modal>;
}
